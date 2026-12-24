// Read only the system power supply and an internal battery. No arguments,
// identifiers, device names, state changes or background worker.
#ifdef __linux__
#define _POSIX_C_SOURCE 200809L
#endif
#include <stdio.h>
#include <string.h>

enum supply { UNKNOWN, EXTERNAL, ON_BATTERY };
enum source { ABSENT, UNAVAILABLE, INTERNAL };

struct power {
    enum supply supply;
    enum source source;
    int current;
    int maximum;
    int charging;
};

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <powrprof.h>

static void sample(struct power *out)
{
    SYSTEM_POWER_STATUS status;
    SYSTEM_POWER_CAPABILITIES caps;
    if (!GetSystemPowerStatus(&status) || status.ACLineStatus > 1) return;
    out->supply = status.ACLineStatus ? EXTERNAL : ON_BATTERY;
    if (!GetPwrCapabilities(&caps) || status.BatteryFlag == 255) {
        out->source = UNAVAILABLE;
        return;
    }
    // Windows reports an aggregate. Do not display that percentage when
    // an attached UPS could have contributed to it.
    if (caps.UpsPresent || caps.BatteriesAreShortTerm || !caps.SystemBatteriesPresent ||
        (status.BatteryFlag & 128)) return;
    out->source = INTERNAL;
    out->current = status.BatteryLifePercent <= 100 ? (int)status.BatteryLifePercent : -1;
    out->maximum = 100;
    out->charging = (status.BatteryFlag & 8) != 0;
}

#elif defined(__APPLE__) && !defined(TELEOS_TEST_SUPPLIES)
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/ps/IOPowerSources.h>
#include <IOKit/ps/IOPSKeys.h>

static int capacity(CFDictionaryRef entry, CFStringRef key)
{
    CFNumberRef value = CFDictionaryGetValue(entry, key);
    int amount = 0;
    if (!value || CFGetTypeID(value) != CFNumberGetTypeID() ||
        !CFNumberGetValue(value, kCFNumberIntType, &amount) || amount < 0) return -1;
    return amount;
}

static void sample(struct power *out)
{
    CFTypeRef info = IOPSCopyPowerSourcesInfo();
    if (!info) return;
    CFStringRef supply = IOPSGetProvidingPowerSourceType(info);
    if (supply && (CFEqual(supply, CFSTR(kIOPMACPowerKey)) || CFEqual(supply, CFSTR(kIOPMUPSPowerKey))))
        out->supply = EXTERNAL;
    else if (supply && CFEqual(supply, CFSTR(kIOPMBatteryPowerKey)))
        out->supply = ON_BATTERY;
    CFArrayRef entries = IOPSCopyPowerSourcesList(info);
    if (!entries || CFArrayGetCount(entries) > 64) {
        out->source = UNAVAILABLE;
    } else {
        for (CFIndex i = 0; i < CFArrayGetCount(entries); i++) {
            CFTypeRef item = CFArrayGetValueAtIndex(entries, i);
            CFDictionaryRef entry = IOPSGetPowerSourceDescription(info, item);
            CFStringRef type = entry ? CFDictionaryGetValue(entry, CFSTR(kIOPSTypeKey)) : NULL;
            if (type && CFEqual(type, CFSTR(kIOPSUPSType))) continue;
            if (!type || !CFEqual(type, CFSTR(kIOPSInternalBatteryType)) ||
                CFDictionaryGetValue(entry, CFSTR(kIOPSIsPresentKey)) != kCFBooleanTrue) {
                out->source = UNAVAILABLE;
                continue;
            }
            out->source = INTERNAL;
            out->current = capacity(entry, CFSTR(kIOPSCurrentCapacityKey));
            out->maximum = capacity(entry, CFSTR(kIOPSMaxCapacityKey));
            out->charging = CFDictionaryGetValue(entry, CFSTR(kIOPSIsChargingKey)) == kCFBooleanTrue;
            break;
        }
    }
    if (entries) CFRelease(entries);
    CFRelease(info);
}

#elif defined(__linux__) || defined(TELEOS_TEST_SUPPLIES)
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <unistd.h>

#ifdef TELEOS_TEST_SUPPLIES
#define SUPPLIES "./power_supply"
#else
#define SUPPLIES "/sys/class/power_supply"
#endif

// 1 = complete text, 0 = absent property, -1 = failed read. Never
// inspect an identifier, environment variable or user-supplied path.
static int attribute(int dir, const char *name, char value[64])
{
    value[0] = 0;
    int fd = openat(dir, name, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return errno == ENOENT ? 0 : -1;
    ssize_t n = read(fd, value, 64);
    int result = close(fd);
    if (result || n < 2 || n >= 64 || value[n-1] != '\n' || memchr(value, 0, (size_t)n)) {
        value[0] = 0;
        return -1;
    }
    value[n-1] = 0;
    return 1;
}

static int percent(const char *text)
{
    size_t n = strlen(text);
    if (!n || n > 3 || strspn(text, "0123456789") != n) return -1;
    int value = atoi(text);
    return value > 100 ? -1 : value;
}

static int system_pack(const char *name)
{
    if (strncmp(name, "BAT", 3) && strncmp(name, "CMB", 3)) return 0;
    return name[3] && strspn(name + 3, "0123456789") == strlen(name + 3);
}

struct inventory {
    struct power first;
    char name[256];
    int failed, online;
};

static void inspect(struct inventory *found, int dir, const char *name)
{
    char type[64], scope[64], value[64];
    int scoped = attribute(dir, "scope", scope);
    if (scoped == 1 && !strcmp(scope, "Device")) return;
    if (scoped < 0 || attribute(dir, "type", type) != 1) {
        found->failed = 1;
        return;
    }
    if (strcmp(type, "Battery")) {
        if (!strcmp(type, "Mains") || !strcmp(type, "Wireless") || !strncmp(type, "USB", 3) ||
            !strcmp(type, "UPS")) {
            if (attribute(dir, "online", value) == 1 && !strcmp(value, "1")) found->online = 1;
        }
        return;
    }
    if ((scoped && strcmp(scope, "System")) || (!scoped && !system_pack(name))) return;
    int present = attribute(dir, "present", value);
    if (present == 1 && !strcmp(value, "0")) return;
    if (present < 0 || (present && strcmp(value, "1")) || strlen(name) >= sizeof(found->name)) {
        found->failed = 1;
        return;
    }
    if (found->name[0] && strcmp(name, found->name) >= 0) return;
    strcpy(found->name, name);
    struct power *first = &found->first;
    first->source = INTERNAL;
    first->current = attribute(dir, "capacity", value) == 1 ? percent(value) : -1;
    first->maximum = 100;
    attribute(dir, "status", value);
    first->charging = !strcmp(value, "Charging");
    if (first->charging) first->supply = EXTERNAL;
    else if (!strcmp(value, "Discharging")) first->supply = ON_BATTERY;
    else first->supply = UNKNOWN;
}

static void sample(struct power *out)
{
    DIR *dir = opendir(SUPPLIES);
    if (!dir) return;
    struct inventory found = {0};
    unsigned count = 0;
    for (;;) {
        errno = 0;
        struct dirent *item = readdir(dir);
        if (!item) {
            if (errno) found.failed = 1;
            break;
        }
        if (item->d_name[0] == '.') continue;
        if (++count > 64) {
            closedir(dir);
            return;
        }
        // Class entries in sysfs are links maintained by the kernel.
        int fd = openat(dirfd(dir), item->d_name, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
        if (fd == -1) {
            found.failed = 1;
            continue;
        }
        inspect(&found, fd, item->d_name);
        if (close(fd)) found.failed = 1;
    }
    if (closedir(dir)) return;
    if (found.name[0]) *out = found.first;
    else if (found.failed) out->source = UNAVAILABLE;
    else out->supply = EXTERNAL;
    if (found.online) out->supply = EXTERNAL;
}
#else
#error Unsupported power source
#endif

int main(int argc, char **argv)
{
    (void)argv;
    if (argc != 1) return 2;
    struct power value = {UNKNOWN, ABSENT, -1, -1, 0};
    sample(&value);
    const char *supply = value.supply == EXTERNAL ? "ac" : value.supply == ON_BATTERY ? "dc" : "unknown";
    const char *source = value.source == INTERNAL ? "internal" : value.source == ABSENT ? "absent" : "unavailable";
    return printf("P1 %s %s %d %d %d\n", supply, source, value.current, value.maximum, value.charging) < 0;
}
