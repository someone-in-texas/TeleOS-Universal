// Mock the narrow sd-bus table. This translation unit has no bus bindings.
#define TELEOS_TEST_BLUEZ 1
#include "../native/bluetooth.c"
#include <assert.h>

#define PAD "/org/bluez/hci0/dev_02_00_00_00_00_01"
#define STICK "/org/bluez/hci1/dev_02_00_00_00_00_01"
static const char *paths[] = {
    "/", "/org/bluez/hci0", PAD "/service0", PAD "/..", "/org/bluez/hciA/dev_02_00_00_00_00_01",
    "/org/bluez/hci0/dev_02:00:00:00:00:01", "/org/bluez/hci0/dev_02_00_00_00_00_02",
    "/org/bluez/hci0/dev_02_00_00_00_00_03", "/org/bluez/hci0/dev_02_00_00_00_00_04", PAD, STICK
};
static const char *mode;
static int changes, aliases, reads[12], paired[12];
static size_t indexOfPath;
static struct sd_bus { int value; } dummy;
static struct sd_bus_message { int value; } message;

static int connectBus(sd_bus **bus) {
    *bus = &dummy;
    return strcmp(mode, "denied") ? 0 : -1;
}

static sd_bus *releaseBus(sd_bus *bus) {
    assert(bus == &dummy);
    return NULL;
}

static sd_bus_message *releaseMessage(sd_bus_message *reply) {
    assert(reply == &message);
    return NULL;
}

static int invoke(sd_bus *bus, const char *destination, const char *key, const char *iface,
                  const char *member, sd_bus_error *error, sd_bus_message **reply, const char *types, ...) {
    assert(bus == &dummy && !strcmp(destination, "org.bluez") && !error && !strcmp(types, ""));
    if (reply) {
        assert(!strcmp(member, "GetManagedObjects") && !strcmp(key, "/"));
        assert(!strcmp(iface, "org.freedesktop.DBus.ObjectManager"));
        *reply = &message;
        return 1;
    }
    assert(!strcmp(iface, "org.bluez.Device1"));
    assert((!strcmp(key, PAD) && !strcmp(member, "Connect")) ||
           (!strcmp(key, STICK) && !strcmp(member, "Disconnect")));
    assert(!changes++ && !listing && reads[indexOfPath] == 2 && paired[indexOfPath] == 2);
    assert(!strcmp(mode, "change") || !strcmp(mode, "refused"));
    return strcmp(mode, "refused") ? 0 : -1;
}

static int enter(sd_bus_message *reply, char type, const char *contents) {
    assert(reply == &message);
    if (type == 'a') {
        assert(!strcmp(contents, "{oa{sa{sv}}}"));
        return 1;
    }
    assert(type == 'e' && !strcmp(contents, "oa{sa{sv}}"));
    if (!strcmp(mode, "malformed")) return -1;
    return indexOfPath < sizeof paths / sizeof paths[0];
}

static int leave(sd_bus_message *reply) {
    assert(reply == &message);
    return 1;
}

static int path(sd_bus_message *reply, char type, void *result) {
    assert(reply == &message && type == 'o');
    *(const char **)result = paths[indexOfPath++];
    return 1;
}

static int skip(sd_bus_message *reply, const char *type) {
    assert(reply == &message && !strcmp(type, "a{sa{sv}}"));
    return 0;
}

static int value(sd_bus *bus, const char *destination, const char *key, const char *iface,
                 const char *member, sd_bus_error *error, char type, void *result) {
    assert(bus == &dummy && !strcmp(destination, "org.bluez") && !error);
    assert(!strcmp(iface, "org.bluez.Device1") && indexOfPath >= 7 && key == paths[indexOfPath - 1]);
    if (!strcmp(member, "Class")) {
        assert(type == 'u');
        if (indexOfPath == 7) return -1;
        reads[indexOfPath]++;
        *(uint32_t *)result = indexOfPath == 8 ? 0x544 :
            !strcmp(key, STICK) || (reads[indexOfPath] == 2 && !strcmp(mode, "replaced")) ? 0x2504 : 0x508;
        return 0;
    }
    assert(type == 'b' && indexOfPath >= 9);
    if (!strcmp(member, "Paired")) {
        paired[indexOfPath]++;
        *(int *)result = indexOfPath != 9 && !(paired[indexOfPath] == 2 && !strcmp(mode, "unpaired"));
        return 0;
    }
    assert(!strcmp(member, "Connected") && indexOfPath >= 10);
    *(int *)result = !strcmp(key, STICK) || (reads[indexOfPath] == 2 && !strcmp(mode, "connected"));
    return 1;
}

static int name(sd_bus *bus, const char *destination, const char *key, const char *iface,
                const char *member, sd_bus_error *error, char **result) {
    assert(bus == &dummy && !strcmp(destination, "org.bluez") && !error && listing);
    assert(!strcmp(iface, "org.bluez.Device1") && !strcmp(member, "Alias") && indexOfPath >= 10);
    aliases++;
    if (!strcmp(key, STICK)) return -1;
    *result = malloc(5);
    assert(*result);
    memcpy(*result, "Pad\n", 5);
    return 0;
}

static bool bindings(void) {
    api.open_system = connectBus;
    api.unref = releaseBus;
    api.call_method = invoke;
    api.message_unref = releaseMessage;
    api.message_enter_container = enter;
    api.message_exit_container = leave;
    api.message_read_basic = path;
    api.message_skip = skip;
    api.get_property_trivial = value;
    api.get_property_string = name;
    return true;
}

int main(int argc, char **argv) {
    assert(argc == 2);
    mode = argv[1];
    int status = run();
    assert(changes == (!strcmp(mode, "change") || !strcmp(mode, "refused")));
    assert(aliases == (!strcmp(mode, "list") ? 2 : 0));
    return status;
}
