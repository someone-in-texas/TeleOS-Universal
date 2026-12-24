#include "report_filter.h"
#include <string.h>

static int digit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

size_t read_hex(const char *hex, unsigned char *result, size_t capacity)
{
    const size_t length = strlen(hex);
    if (!length || length % 2 || length / 2 > capacity) return 0;
    for (size_t i = 0; i < length; i += 2) {
        const int a = digit(hex[i]), b = digit(hex[i + 1]);
        if (a < 0 || b < 0) return 0;
        result[i / 2] = (unsigned char)(16 * a + b);
    }
    return length / 2;
}

/* Fixed-width big-endian numeric fields followed by the UTF-8 product.
 * In SDL, a zero VID or PID is a wildcard. Never request one. */
bool read_filter(const char *hex, UsbMatch *match)
{
    unsigned char data[488];
    const size_t length = read_hex(hex, data, sizeof(data));
    if (length <= 8) return false;
    match->vendor = (uint16_t)(256 * data[0] + data[1]);
    match->product = (uint16_t)(256 * data[2] + data[3]);
    match->usage = data[4];
    match->id = data[5];
    match->bytes = (uint16_t)(256 * data[6] + data[7]);
    for (size_t i = 8; i < length; ++i) {
        if (data[i] < 32 || data[i] == 127) return false;
        match->name[i - 8] = (char)data[i];
    }
    match->name[length - 8] = '\0';
    return match->vendor && match->product && (match->usage == 4 || match->usage == 5) &&
           match->bytes <= 512 && match->bytes > (match->id != 0);
}

typedef struct { unsigned page, size, count, id; } Globals;

static bool safe_usage(unsigned page, unsigned value)
{
    /* No keyboards, mice, consumer or system control collections. */
    if (page == 1) return (value >= 0x30 && value <= 0x48) || (value >= 0x90 && value <= 0x93);
    return page == 2 || page == 5 || page == 9;
}

bool accepts_descriptor(const UsbMatch *match, const uint8_t *data, size_t length)
{
    if (!length || length > 4096) return false;
    Globals g = {0}, stack[8];
    unsigned bits[256] = {0};
    unsigned depth = 0, pushed = 0, usage = 0, page = 0, usages = 0;
    unsigned range_page = 0, minimum = 0;
    bool numbered = false, application = false, safe = true, actual = false;
    for (size_t i = 0; i < length;) {
        const unsigned prefix = data[i++];
        unsigned bytes = prefix & 3u;
        if (bytes == 3) bytes = 4;
        if (prefix == 0xfe || bytes > length - i) return false;
        uint32_t value = 0;
        for (unsigned j = 0; j < bytes; ++j) value |= (uint32_t)data[i++] << (8 * j);
        switch (prefix & 0xfcu) {
        case 0x04: /* Usage Page */
            if (!value || value > 65535) return false;
            g.page = value;
            continue;
        case 0x14: case 0x24: case 0x34: case 0x44: case 0x54: case 0x64:
            continue; /* Logical and physical limits and units. */
        case 0x74: /* Report Size */
            if (!value || value > 4096) return false;
            g.size = value;
            continue;
        case 0x84: /* Report ID */
            if (bytes != 1 || !value || bits[0]) return false;
            numbered = true;
            g.id = value;
            continue;
        case 0x94: /* Report Count */
            if (!value || value > 4096) return false;
            g.count = value;
            continue;
        case 0xa4:
            if (bytes || pushed == 8) return false;
            stack[pushed++] = g;
            continue;
        case 0xb4:
            if (bytes || !pushed) return false;
            g = stack[--pushed];
            continue;
        case 0x08: case 0x18: case 0x28: /* Usage or usage range */
            if (!bytes || bytes > 2 || !g.page || (!depth && (prefix & 0xfcu) != 0x08)) return false;
            page = g.page;
            usage = value;
            if ((prefix & 0xfcu) == 0x18) {
                if (range_page) return false;
                range_page = page;
                minimum = usage;
            } else if ((prefix & 0xfcu) == 0x28) {
                if (range_page != page || minimum > usage) return false;
                if (page == 1 && minimum <= 0x48 && usage >= 0x90) safe = false;
                range_page = 0;
            }
            ++usages;
            if (!safe_usage(page, usage)) safe = false;
            continue;
        case 0xa0: /* Collection */
            if (bytes != 1 || depth >= 16) return false;
            if (!depth) {
                if (application || value != 1 || usages != 1 || page != 1 || usage != match->usage) return false;
                application = true;
            } else {
                /* A physical Pointer grouping inside a pad is common. */
                const bool axes = !value && usages == 1 && page == 1 && usage == 1;
                if (value == 1 || value > 6 || (!safe && !axes)) return false;
            }
            ++depth;
            break;
        case 0xc0:
            if (bytes || !depth) return false;
            --depth;
            if (!depth && i != length) return false;
            break;
        case 0x80: /* Input */
            if (!bytes || !depth || !g.count || !g.size || (numbered && !g.id)) return false;
            if (!(value & 1)) {
                if (!usages || !safe) return false;
                if (g.id == match->id) actual = true;
            }
            if (g.size > (4096u - bits[g.id]) / g.count) return false;
            bits[g.id] += g.size * g.count;
            break;
        case 0x90: case 0xb0: /* Ignore output and feature definitions. */
            if (!bytes || !depth) return false;
            break;
        default:
            return false;
        }
        if (range_page) return false;
        usages = 0;
        safe = true;
    }
    if (depth || pushed || !actual || !application || numbered != (match->id != 0)) return false;
    return (bits[match->id] + 7) / 8 + (numbered ? 1u : 0u) == match->bytes;
}
