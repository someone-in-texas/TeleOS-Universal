/* A separate, input-only process. Its one filter is explicit and immutable.
 * No gamepad subsystem, outputs, writes, user-supplied paths or file access.
 * The virtual build has no physical input path. */
#include "report_filter.h"
#include <SDL3/SDL.h>
#include <limits.h>
#include <stdio.h>
#include <string.h>

enum { CAPACITY = 16, MAX_COMMAND = 9216 };

typedef struct {
    unsigned key;
    int token;
#ifndef VIRTUAL_ONLY
    SDL_hid_device *device;
    bool present;
#endif
} Connection;

static UsbMatch filter;
static Connection active[CAPACITY];
static int next_token = 1;

/* Bluetooth input has a separate startup mode and two fixed identities.
 * SDL groups Bluetooth and LE. A match here never grants output access.
 * Compare the entire layout against the pinned SwitchPad descriptor. */
static const char layout[] =
    "05010905a1010601ff852109217508953081028530093075089530810285310931750896690181028532093275"
    "0896690181028533093375089669018102853f0509190129101500250175019510810205010939150025077504"
    "9501814205097504950181010501093009310933093416000027ffff00007510950481020601ff850109017508"
    "95309102851009107508953091028511091175089530910285120912750895309102c0";
static unsigned char expected[170];
static bool switch_input;

static bool configure(const char *line)
{
    if (!switch_input) return !strncmp(line, "usb ", 4) && read_filter(line + 4, &filter);
    static const UsbMatch pro = { 0x057e, 0x2009, 0, 5, 0, "Pro Controller" };
    static const UsbMatch hori = { 0x0f0d, 0x00f6, 0, 5, 0, "Lic Pro Controller" };
    if (!strcmp(line, "switch-pro")) filter = pro;
    else if (!strcmp(line, "horipad")) filter = hori;
    else return false;
    return read_hex(layout, expected, sizeof(expected)) == sizeof(expected);
}

static bool accepts_layout(const unsigned char *data, size_t count)
{
    if (switch_input) return count == sizeof(expected) && !memcmp(data, expected, count);
    return accepts_descriptor(&filter, data, count);
}

static bool match_fields(uint16_t vendor, uint16_t product, unsigned page, unsigned usage,
                         SDL_hid_bus_type bus, const char *name)
{
    const SDL_hid_bus_type transport = switch_input ? SDL_HID_API_BUS_BLUETOOTH : SDL_HID_API_BUS_USB;
    return bus == transport && vendor == filter.vendor && product == filter.product &&
           page == 1 && usage == filter.usage && name && !strcmp(name, filter.name);
}

static void publish(Connection *item, unsigned key)
{
    item->key = key;
    item->token = next_token++;
    if (switch_input) printf("open %d %u %s\n", item->token, key, layout);
    else printf("open %d %u\n", item->token, key);
}

static void remove_device(Connection *item)
{
#ifndef VIRTUAL_ONLY
    SDL_hid_close(item->device);
#endif
    printf("close %d\n", item->token);
    memset(item, 0, sizeof(*item));
}

static void sample(Connection *item, const unsigned char *bytes, size_t count)
{
    if (switch_input) {
        /* No subcommand replies, motion samples, timers or device information.
         * Keep the fixed input layout with unused bytes set to zero. */
        if (!((count == 12 && bytes[0] == 0x3f) || (count == 49 && bytes[0] == 0x30))) return;
    } else if (count != filter.bytes || (filter.id && bytes[0] != filter.id)) return;
    static const char chars[] = "0123456789abcdef";
    char hex[1025];
    for (size_t i = 0; i < count; ++i) {
        const bool omit = switch_input && count == 49 && (i == 1 || i >= 12);
        const unsigned char byte = omit ? 0 : bytes[i];
        hex[i * 2] = chars[byte >> 4];
        hex[i * 2 + 1] = chars[byte & 15];
    }
    hex[2 * count] = '\0';
    printf("input %d %s\n", item->token, hex);
}

#ifdef VIRTUAL_ONLY
#define MODE "virtual"

/* The fixture supplies a slot, profile identity and synthetic descriptor.
 * No report injection commands exist in the device build. */
static bool command(char *line)
{
    if (strlen(line) < 2) return false;
    const unsigned key = (unsigned)(line[1] - 'a');
    if (key >= CAPACITY) return false;
    Connection *item = &active[key];
    if (*line == '-' && !line[2] && item->token) {
        remove_device(item);
        return true;
    }
    if (line[2] != ' ') return false;
    if (*line == '=' && item->token) {
        unsigned char data[513];
        const size_t count = read_hex(line + 3, data, sizeof(data));
        if (!count) return false;
        sample(item, data, count);
        return true;
    }
    if (*line != '+' || item->token || next_token == INT_MAX) return false;
    char *descriptor = strchr(line + 3, ' ');
    if (!descriptor) return false;
    *descriptor++ = '\0';
    UsbMatch identity;
    const bool bluetooth = !strncmp(line + 3, "bt:", 3);
    if (!read_filter(line + (bluetooth ? 6 : 3), &identity) ||
        !match_fields(identity.vendor, identity.product, 1, identity.usage,
                      bluetooth ? SDL_HID_API_BUS_BLUETOOTH : SDL_HID_API_BUS_USB, identity.name)) return false;
    unsigned char data[4096];
    const size_t count = read_hex(descriptor, data, sizeof(data));
    if (!accepts_layout(data, count)) return false;
    publish(item, key + 1);
    return true;
}

#else
#define MODE "devices"

/* Opaque reconnection hints only. Never send a path or serial number. */
static char *paths[64];

static bool matches(const SDL_hid_device_info *info)
{
    if (!info || !info->path || !*info->path || !info->product_string ||
        SDL_wcslen(info->product_string) > 240) return false;
    char *name = SDL_iconv_wchar_utf8(info->product_string);
    const bool result = match_fields(info->vendor_id, info->product_id, info->usage_page,
                                     info->usage, info->bus_type, name);
    SDL_free(name);
    return result;
}

static void discover(void)
{
    for (size_t i = 0; i < CAPACITY; ++i) active[i].present = false;
    SDL_hid_device_info *list = SDL_hid_enumerate(filter.vendor, filter.product);
    for (const SDL_hid_device_info *info = list; info; info = info->next) {
        if (!matches(info) || next_token == INT_MAX || strlen(info->path) > 4096) continue;
        unsigned path = 0;
        while (path < SDL_arraysize(paths) && paths[path] && strcmp(paths[path], info->path)) ++path;
        if (path == SDL_arraysize(paths)) continue;
        if (!paths[path]) paths[path] = SDL_strdup(info->path);
        if (!paths[path]) continue;
        Connection *vacant = NULL;
        for (size_t i = 0; i < CAPACITY; ++i) {
            if (active[i].key == path + 1) {
                active[i].present = true;
                vacant = NULL;
                break;
            }
            if (!vacant && !active[i].token) vacant = &active[i];
        }
        if (!vacant) continue;
        SDL_hid_device *device = SDL_hid_open_path(info->path);
        if (!device) continue;
        const SDL_hid_device_info *actual = SDL_hid_get_device_info(device);
        unsigned char descriptor[4097];
        const bool same = matches(actual) && !strcmp(actual->path, info->path);
        const int count = same ? SDL_hid_get_report_descriptor(device, descriptor, sizeof(descriptor)) : -1;
        if (count <= 0 || !accepts_layout(descriptor, (size_t)count)) {
            SDL_hid_close(device);
            continue;
        }
        vacant->device = device;
        vacant->present = true;
        publish(vacant, path + 1);
    }
    SDL_hid_free_enumeration(list);
    for (size_t i = 0; i < CAPACITY; ++i) {
        if (active[i].token && !active[i].present) remove_device(&active[i]);
    }
}

static void update(void)
{
    static Uint64 check_at, refresh_at;
    static Uint32 last_change;
    const Uint64 now = SDL_GetTicks();
    if (now >= check_at) {
        const Uint32 current = SDL_hid_device_change_count();
        if (current != last_change || now >= refresh_at) {
            last_change = current;
            refresh_at = now + (current ? 10000 : 2000);
            discover();
        }
        check_at = now + 350;
    }
    for (size_t i = 0; i < CAPACITY; ++i) {
        /* Read one extra byte so a longer report can never be truncated
         * into a valid one. Drain a bounded batch without blocking. */
        unsigned char data[513];
        for (unsigned j = 0; active[i].token && j < 8; ++j) {
            const int count = SDL_hid_read_timeout(active[i].device, data, sizeof(data), 0);
            if (count < 0) {
                remove_device(&active[i]);
                refresh_at = now;
                break;
            }
            if (!count) break;
            sample(&active[i], data, (size_t)count);
        }
    }
}
#endif

int run_reports(int (*input)(char *, int), bool wireless)
{
    char line[MAX_COMMAND], bytes[512];
    switch_input = wireless;
    size_t used = 0;
    bool ready = false;
    int result = 3;
    while (fflush(stdout) == 0) {
        int length = input(bytes, (int)sizeof(bytes));
        if (!length) {
            if (ready && !used) result = 0;
            break;
        }
        for (int i = 0; i < length; ++i) {
            if (bytes[i] != '\n') {
                if (used + 1 >= sizeof(line) || bytes[i] < 32 || bytes[i] > 126) goto done;
                line[used++] = bytes[i];
                continue;
            }
            line[used] = '\0';
            used = 0;
            if (!ready) {
                if (!configure(line)) goto done;
#ifndef VIRTUAL_ONLY
                if (!SDL_SetHint(SDL_HINT_HIDAPI_ENUMERATE_ONLY_CONTROLLERS, "1") ||
                    SDL_hid_init() < 0) goto done;
#endif
                ready = true;
                printf("%s 1 " MODE " %d.%d.%d\n", wireless ? line : "reports",
                       SDL_MAJOR_VERSION, SDL_MINOR_VERSION, SDL_MICRO_VERSION);
            } else {
#ifdef VIRTUAL_ONLY
                if (!command(line)) goto done;
#else
                goto done;
#endif
            }
        }
#ifndef VIRTUAL_ONLY
        if (ready) update();
#endif
        if (length < 0) SDL_Delay(2);
    }
done:
    for (size_t i = 0; i < CAPACITY; ++i) if (active[i].token) remove_device(&active[i]);
#ifndef VIRTUAL_ONLY
    for (size_t i = 0; i < SDL_arraysize(paths); ++i) SDL_free(paths[i]);
    if (ready) SDL_hid_exit();
#endif
    return result;
}
