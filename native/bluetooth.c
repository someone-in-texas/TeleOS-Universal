// Optional, one-request controller helper. No service starts until a private
// pipe requests a list, a checked change, or discovery on Apple platforms.
// Identity and names stay on the pipe. Never log input or host errors.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static bool gamepad(unsigned code) {
    return code <= 0xffffff && ((code & 0x1ffc) == 0x0504 || (code & 0x1ffc) == 0x0508);
}

static bool listing;
static char command[128];
static int count;

static bool report(const char *key, unsigned code, bool connected, const char *name) {
    if (++count > 32) return false;
    printf("P %s %06X %d ", key, code, connected);
    if (name && strlen(name) <= 1024) {
        const unsigned char *p = (const unsigned char *)name;
        while (*p) printf("%02X", (unsigned)*p++);
    }
    return puts("") >= 0;
}

#if !defined(_WIN32)
// Compare against a command constructed from a live, eligible device. Do
// not interpret any supplied address as a path, object or command argument.
static bool selected(const char *key, unsigned code, bool connected) {
    char expected[128];
    int n = snprintf(expected, sizeof expected, "B1 set %s %06X %d\n", key, code, connected);
    return n > 0 && (size_t)n < sizeof expected && strcmp(command, expected) == 0;
}

static bool outcome(bool ok) {
    return puts(ok ? "OK" : "UNCHANGED") >= 0;
}
#endif

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <bluetoothapis.h>

// Only cached authenticated Classic devices. Keep connection management
// in Windows Settings. This path never starts an inquiry.
static bool devices(void) {
    if (!listing) return false;
    BLUETOOTH_DEVICE_SEARCH_PARAMS params = {0};
    params.dwSize = (DWORD)sizeof params;
    params.fReturnAuthenticated = TRUE;
    params.fReturnRemembered = TRUE;
    params.fReturnConnected = TRUE;
    BLUETOOTH_DEVICE_INFO device = {0};
    device.dwSize = (DWORD)sizeof device;
    HBLUETOOTH_DEVICE_FIND search = BluetoothFindFirstDevice(&params, &device);
    if (!search) return GetLastError() == ERROR_NO_MORE_ITEMS;
    bool ok = true;
    do {
        if (!device.fAuthenticated || !gamepad(device.ulClassofDevice)) continue;
        char key[17], name[BLUETOOTH_MAX_NAME_SIZE * 4];
        if (snprintf(key, sizeof key, "%012llX", (unsigned long long)device.Address.ullLong) != 12) continue;
        device.szName[BLUETOOTH_MAX_NAME_SIZE - 1] = 0;
        if (!WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, device.szName, -1,
                                 name, (int)sizeof name, NULL, NULL)) name[0] = 0;
        if (!report(key, device.ulClassofDevice, device.fConnected != FALSE, name)) {
            ok = false;
            break;
        }
    } while (BluetoothFindNextDevice(search, &device));
    ok = ok && GetLastError() == ERROR_NO_MORE_ITEMS;
    return BluetoothFindDeviceClose(search) && ok;
}

#elif defined(__APPLE__) && !defined(TELEOS_TEST_BLUEZ)
#import <Foundation/Foundation.h>
#import <GameController/GameController.h>
#import <IOBluetooth/IOBluetooth.h>
#include <poll.h>
#include <stdatomic.h>

static bool discover(void) {
    __block atomic_bool finished = false;
    struct pollfd owner = { .fd = 0, .events = POLLIN };
    double deadline = NSProcessInfo.processInfo.systemUptime + 25;
    [GCController startWirelessControllerDiscoveryWithCompletionHandler:^{
        atomic_store(&finished, true);
    }];
    while (!atomic_load(&finished) && NSProcessInfo.processInfo.systemUptime < deadline &&
           poll(&owner, 1, 0) == 0) {
        @autoreleasepool {
            [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.04]];
        }
    }
    [GCController stopWirelessControllerDiscovery];
    return puts("DONE") >= 0;
}

static bool devices(void) {
    NSArray *all = [IOBluetoothDevice pairedDevices];
    if (!all) return false;
    for (IOBluetoothDevice *pad in all) {
        if (![pad isKindOfClass:IOBluetoothDevice.class] || ![pad isPaired] || !gamepad(pad.classOfDevice)) continue;
        const BluetoothDeviceAddress *address = [pad getAddress];
        if (!address) continue;
        char key[13];
        for (int i = 0; i < 6; i++) snprintf(key + i * 2, 3, "%02X", (unsigned)address->data[i]);
        unsigned code = pad.classOfDevice;
        bool connected = [pad isConnected];
        if (listing) {
            if (!report(key, code, connected, pad.name.UTF8String)) return false;
        } else if (selected(key, code, connected)) {
            if (![pad isPaired] || [pad isConnected] != connected || pad.classOfDevice != code) return outcome(false);
            IOReturn result = connected ? [pad closeConnection] : [pad openConnection];
            return outcome(result == kIOReturnSuccess);
        }
    }
    return listing || outcome(false);
}

#elif defined(__linux__) || defined(TELEOS_TEST_BLUEZ)
// The sd-bus ABI is optional. Ask BlueZ for object paths on the system bus,
// then read Device1 on direct device nodes only. None of the property values
// can choose a destination, interface or method.
typedef struct sd_bus sd_bus;
typedef struct sd_bus_error sd_bus_error;
typedef struct sd_bus_message sd_bus_message;
static struct {
    int (*open_system)(sd_bus **);
    sd_bus *(*unref)(sd_bus *);
    int (*call_method)(sd_bus *, const char *, const char *, const char *, const char *,
                       sd_bus_error *, sd_bus_message **, const char *, ...);
    int (*get_property_trivial)(sd_bus *, const char *, const char *, const char *, const char *,
                                sd_bus_error *, char, void *);
    int (*get_property_string)(sd_bus *, const char *, const char *, const char *, const char *,
                               sd_bus_error *, char **);
    int (*message_enter_container)(sd_bus_message *, char, const char *);
    int (*message_exit_container)(sd_bus_message *);
    int (*message_read_basic)(sd_bus_message *, char, void *);
    int (*message_skip)(sd_bus_message *, const char *);
    sd_bus_message *(*message_unref)(sd_bus_message *);
} api;

#ifdef TELEOS_TEST_BLUEZ
static bool bindings(void);
#else
#include <dlfcn.h>
static bool bindings(void) {
    void *library = dlopen("libsystemd.so.0", RTLD_NOW | RTLD_LOCAL);
    if (!library) return false;
#define BIND(name) do { if (!(api.name = dlsym(library, "sd_bus_" #name))) return false; } while (0)
    BIND(open_system);
    BIND(unref);
    BIND(call_method);
    BIND(get_property_trivial);
    BIND(get_property_string);
    BIND(message_enter_container);
    BIND(message_exit_container);
    BIND(message_read_basic);
    BIND(message_skip);
    BIND(message_unref);
#undef BIND
    return true;
}
#endif

static bool devicePath(const char *key) {
    static const char prefix[] = "/org/bluez/hci";
    if (strncmp(key, prefix, sizeof prefix - 1)) return false;
    const char *p = key + sizeof prefix - 1;
    size_t n = strspn(p, "0123456789");
    if (!n || n > 5 || strncmp(p + n, "/dev_", 5)) return false;
    p += n + 5;
    if (strlen(p) != 17) return false;
    for (int i = 0; i < 17; i++) {
        if (i % 3 == 2 ? p[i] != '_' : !strchr("0123456789ABCDEF", p[i])) return false;
    }
    return true;
}

static const char service[] = "org.bluez", device[] = "org.bluez.Device1";

static bool property(sd_bus *bus, const char *key, const char *name, char type, void *result) {
    return api.get_property_trivial(bus, service, key, device, name, NULL, type, result) >= 0;
}

static bool scan(sd_bus *bus, sd_bus_message *reply) {
    if (api.message_enter_container(reply, 'a', "{oa{sa{sv}}}") != 1) return false;
    int found, seen = 0;
    while ((found = api.message_enter_container(reply, 'e', "oa{sa{sv}}")) == 1) {
        const char *key;
        if (api.message_read_basic(reply, 'o', &key) != 1 ||
            api.message_skip(reply, "a{sa{sv}}") < 0 ||
            api.message_exit_container(reply) != 1) return false;
        if (!devicePath(key)) continue;
        if (++seen > 128) return false;
        uint32_t code;
        int paired, connected;
        if (!property(bus, key, "Class", 'u', &code) || !gamepad(code) ||
            !property(bus, key, "Paired", 'b', &paired) || !paired) continue;
        if (!property(bus, key, "Connected", 'b', &connected)) return false;
        if (listing) {
            char *alias = NULL;
            api.get_property_string(bus, service, key, device, "Alias", NULL, &alias);
            bool ok = report(key, code, connected != 0, alias);
            free(alias);
            if (!ok) return false;
        } else if (selected(key, code, connected != 0)) {
            if (!property(bus, key, "Paired", 'b', &paired) || !paired ||
                !property(bus, key, "Class", 'u', &code) || !gamepad(code) ||
                !property(bus, key, "Connected", 'b', &connected) ||
                !selected(key, code, connected != 0)) return outcome(false);
            const char *action = connected ? "Disconnect" : "Connect";
            return outcome(api.call_method(bus, service, key, device, action, NULL, NULL, "") >= 0);
        }
    }
    if (found != 0 || api.message_exit_container(reply) != 1) return false;
    return listing || outcome(false);
}

static bool devices(void) {
    sd_bus *bus = NULL;
    sd_bus_message *reply = NULL;
    if (!bindings() || api.open_system(&bus) < 0) return false;
    bool ok = api.call_method(bus, service, "/", "org.freedesktop.DBus.ObjectManager",
                              "GetManagedObjects", NULL, &reply, "") >= 0 && scan(bus, reply);
    api.message_unref(reply);
    api.unref(bus);
    return ok;
}

#else
#error Unsupported platform
#endif

static int run(void) {
    if (!fgets(command, sizeof command, stdin)) return 1;
    bool find = !strcmp(command, "B1 find\n");
    listing = !strcmp(command, "B1 list\n");
    if (!listing && !find && strncmp(command, "B1 set ", 7)) return 1;
    if (!find && (getchar() != EOF || ferror(stdin))) return 1;
    puts("B1");
#if defined(__APPLE__) && !defined(TELEOS_TEST_BLUEZ)
    if (!(find ? discover() : devices())) return 1;
#else
    if (find || !devices()) return 1;
#endif
    return puts("END") < 0 || fflush(stdout) || ferror(stdout);
}

#ifndef TELEOS_TEST_BLUEZ
int main(int argc, char **argv) {
    (void)argv;
    if (argc != 1) return 1;
#if defined(__APPLE__)
    @autoreleasepool { return run(); }
#else
    return run();
#endif
}
#endif
