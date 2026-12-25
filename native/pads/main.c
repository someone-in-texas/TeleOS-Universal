/* Optional SDL gamepad service. Only the host speaks this protocol.
 * The report readers and identity listing have separate entry points. */
#define SDL_MAIN_HANDLED
#include "report_filter.h"
#include <SDL3/SDL.h>
#include <SDL3/SDL_main.h>
#include <limits.h>
#include <stdio.h>
#include <string.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <unistd.h>
#endif

enum { LIMIT = 16, AXES = 6, BUTTONS = 16, MAX_LINE = 1024, RULES = 256, NAME_BYTES = 480 };
int list_controllers(const char *mode);
typedef struct {
    SDL_Gamepad *gamepad;
    SDL_JoystickID id;
    int token, key;
    bool flip, rumble, sampled;
    int values[1 + AXES], power, percent;
    Uint64 next_power;
} Pad;

static Pad pads[LIMIT];
static int next_token = 1;

/* Match ordered, input-only profile aliases inside the service. A match is
 * never evidence of a specific hardware model or actuator. Only the ordinal
 * goes back to the parent. No files, shell expansion or command line names. */
typedef struct { char name[NAME_BYTES + 1]; bool vendor; } Rule;
static Rule rules[RULES];
static int rule_count;
static bool configured;

static int digit(char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static bool configure(const char *line)
{
    if (strcmp(line, "begin") == 0) {
        configured = true;
        return true;
    }
    if (rule_count == RULES || (line[0] != 'v' && line[0] != 'c') || line[1] != ' ') return false;
    Rule *rule = &rules[rule_count];
    rule->vendor = line[0] == 'v';
    const char *hex = line + 2;
    const size_t length = strlen(hex);
    if (!length || length % 2 || length > 2 * NAME_BYTES) return false;
    for (size_t i = 0; i < length; i += 2) {
        int a = digit(hex[i]), b = digit(hex[i + 1]);
        if (a < 0 || b < 0) return false;
        int byte = 16 * a + b;
        if (byte < 32 || byte == 127) return false;
        rule->name[i / 2] = (char)byte;
    }
    ++rule_count;
    return true;
}

static int match(SDL_Gamepad *gamepad)
{
    const char *vendor = SDL_GetJoystickName(SDL_GetGamepadJoystick(gamepad));
    const char *category = SDL_GetGamepadName(gamepad);
    for (int i = 0; i < rule_count; ++i) {
        const char *name = rules[i].vendor ? vendor : category;
        if (name && strcmp(rules[i].name, name) == 0) return i + 1;
    }
    return 0;
}

#ifdef VIRTUAL_ONLY
#define MODE "virtual"
typedef struct { SDL_JoystickID id; int key; bool flip; } Fixture;
static Fixture fixtures[LIMIT];

static bool SDLCALL motor(void *data, Uint16 low, Uint16 high)
{
    Fixture *fixture = data;
    printf("motor %d %u %u\n", fixture->key, (unsigned)low, (unsigned)high);
    return true;
}

static bool attach(Fixture *fixture, int key, int flip)
{
    if (fixture->id || (flip != 0 && flip != 1)) return false;
    fixture->key = key;
    fixture->flip = flip == 1;
    SDL_VirtualJoystickDesc desc;
    SDL_INIT_INTERFACE(&desc);
    desc.type = SDL_JOYSTICK_TYPE_GAMEPAD;
    desc.name = "TeleOS Test Controller";
    desc.naxes = AXES;
    desc.nbuttons = BUTTONS;
    desc.userdata = fixture;
    desc.Rumble = motor;
    fixture->id = SDL_AttachVirtualJoystick(&desc);
    return fixture->id != 0;
}

static bool simulate(Fixture *fixture, const int *v)
{
    SDL_Joystick *joystick = SDL_GetJoystickFromID(fixture->id);
    if (!joystick || !SDL_IsJoystickVirtual(fixture->id) || v[0] < 0 || v[0] > 65535) return false;
    for (int i = 0; i < AXES; ++i)
        if (v[1 + i] < -32768 || v[1 + i] > 32767) return false;
    for (int i = 0; i < BUTTONS; ++i)
        if (!SDL_SetJoystickVirtualButton(joystick, i, (v[0] & (1 << i)) != 0)) return false;
    for (int i = 0; i < AXES; ++i)
        if (!SDL_SetJoystickVirtualAxis(joystick, i, (Sint16)v[1 + i])) return false;
    return true;
}

static void identify(Pad *pad)
{
    for (int i = 0; i < LIMIT; ++i) {
        if (fixtures[i].id == pad->id) {
            pad->key = fixtures[i].key;
            pad->flip = fixtures[i].flip;
        }
    }
}
#else
#define MODE "devices"
/* A small in-memory reconnect cache. No path leaves this process. If there
 * is no path, preserve identity only for this connection. */
static char *paths[64];

static void identify(Pad *pad)
{
    SDL_GamepadType type = SDL_GetGamepadType(pad->gamepad);
    pad->flip = type == SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_PRO ||
        type == SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_LEFT ||
        type == SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_RIGHT ||
        type == SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_PAIR;
    const char *path = SDL_GetGamepadPath(pad->gamepad);
    if (!path || !*path || strlen(path) > 1024) return;
    for (size_t i = 0; i < SDL_arraysize(paths); ++i) {
        if (!paths[i]) paths[i] = SDL_strdup(path);
        if (paths[i] && strcmp(paths[i], path) == 0) {
            pad->key = (int)i + 1;
            return;
        }
    }
}
#endif

static void add_pad(SDL_JoystickID id)
{
    Pad *pad = NULL;
    for (int i = 0; i < LIMIT; ++i) {
        if (pads[i].id == id) return;
        if (!pad && !pads[i].id) pad = &pads[i];
    }
    if (!pad || !id || next_token == INT_MAX) return;
#ifdef VIRTUAL_ONLY
    if (!SDL_IsJoystickVirtual(id)) return;
#endif
    SDL_Gamepad *gamepad = SDL_OpenGamepad(id);
    if (!gamepad) return;
    memset(pad, 0, sizeof(*pad));
    pad->gamepad = gamepad;
    pad->id = id;
    pad->token = next_token++;
    identify(pad);
    pad->rumble = SDL_GetBooleanProperty(SDL_GetGamepadProperties(gamepad),
                                        SDL_PROP_GAMEPAD_CAP_RUMBLE_BOOLEAN, false);
    printf("add %d %d %d %d %d\n", pad->token, pad->key, pad->flip, pad->rumble, match(gamepad));
}

static void drop_pad(Pad *pad)
{
    if (pad->rumble && SDL_GamepadConnected(pad->gamepad))
        SDL_RumbleGamepad(pad->gamepad, 0, 0, 0);
    SDL_CloseGamepad(pad->gamepad);
    printf("drop %d\n", pad->token);
    memset(pad, 0, sizeof(*pad));
}

static void sample(Pad *pad, Uint64 now)
{
    int state[1 + AXES] = { 0 };
    SDL_Gamepad *gamepad = pad->gamepad;
    if (!SDL_GamepadConnected(gamepad)) {
        drop_pad(pad);
        return;
    }
    for (int i = 0; i < BUTTONS; ++i)
        if (SDL_GetGamepadButton(gamepad, (SDL_GamepadButton)i)) state[0] |= 1 << i;
    for (int i = 0; i < AXES; ++i)
        state[1 + i] = SDL_GetGamepadAxis(gamepad, (SDL_GamepadAxis)i);
    if (!pad->sampled || memcmp(state, pad->values, sizeof(state)) != 0) {
        memcpy(pad->values, state, sizeof(state));
        printf("state %d %d %d %d %d %d %d %d\n", pad->token, state[0], state[1],
               state[2], state[3], state[4], state[5], state[6]);
    }
    if (now >= pad->next_power) {
        int percent = -1;
        int power = (int)SDL_GetGamepadPowerInfo(gamepad, &percent);
        if (power < 0 || power > 4) power = 0;
        if (percent < 0 || percent > 100 || power == 0 || power == 2) percent = -1;
        if (!pad->sampled || power != pad->power || percent != pad->percent)
            printf("power %d %d %d\n", pad->token, power, percent);
        pad->next_power = now + 5000;
        pad->power = power;
        pad->percent = percent;
    }
    pad->sampled = true;
}

static bool feedback(const int *v)
{
    const int token = v[0], serial = v[1], low = v[2], high = v[3], ms = v[4];
    if (token <= 0 || serial <= 0 || low < 0 || high < 0 || low > 65535 || high > 65535 ||
        ms < 0 || ms > 5000 || (ms == 0 && (low || high))) return false;
    bool ok = false;
    for (int i = 0; i < LIMIT; ++i) {
        Pad *pad = &pads[i];
        if (pad->token == token && pad->rumble && SDL_GamepadConnected(pad->gamepad)) {
            ok = SDL_RumbleGamepad(pad->gamepad, (Uint16)low, (Uint16)high, (Uint32)ms);
            break;
        }
    }
    printf("ack %d %d %d\n", token, serial, ok);
    return true;
}

static bool command(char *verb)
{
    int values[8], count = 0;
    char *p = strchr(verb, ' ');
    if (!p) return false;
    *p = '\0';
    while (*++p) {
        if (count >= 8) return false;
        bool negative = *p == '-';
        if (negative) ++p;
        if (*p < '0' || *p > '9') return false;
        int n = 0;
        while (*p >= '0' && *p <= '9') {
            int digit = *p++ - '0';
            if (n > (INT_MAX - digit) / 10) return false;
            n = n * 10 + digit;
        }
        values[count++] = negative ? -n : n;
        if (!*p) break;
        if (*p != ' ' || !p[1]) return false;
    }
    if (count == 5 && strcmp(verb, "rumble") == 0) return feedback(values);
#ifdef VIRTUAL_ONLY
    if (!count || values[0] < 1 || values[0] > LIMIT) return false;
    Fixture *fixture = &fixtures[values[0] - 1];
    if (count == 2 && strcmp(verb, "attach") == 0) return attach(fixture, values[0], values[1]);
    if (count == 8 && strcmp(verb, "set") == 0) return simulate(fixture, values + 1);
    if (count == 1 && strcmp(verb, "detach") == 0 && fixture->id) {
        if (!SDL_DetachVirtualJoystick(fixture->id)) return false;
        fixture->id = 0;
        return true;
    }
#endif
    return false;
}

/* stdin is the parent's anonymous pipe. Poll without a worker or a
 * blocking line read so device removal and rumble expiry keep running. */
static int input(char *bytes, int size)
{
#ifdef _WIN32
    DWORD available = 0;
    if (!PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE), NULL, 0, NULL, &available, NULL)) return 0;
    return available ? _read(0, bytes, SDL_min(available, (DWORD)size)) : -1;
#else
    struct pollfd fd = { .fd = STDIN_FILENO, .events = POLLIN };
    const int ready = poll(&fd, 1, 0);
    if (ready < 0 && errno != EINTR) return 0;
    if (ready <= 0) return -1;
    const int length = (int)read(STDIN_FILENO, bytes, (size_t)size);
    return length < 0 && errno != EINTR ? 0 : length;
#endif
}

static void update(void)
{
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        if (event.type == SDL_EVENT_GAMEPAD_ADDED) add_pad(event.gdevice.which);
        if (event.type == SDL_EVENT_GAMEPAD_REMOVED) {
            for (int i = 0; i < LIMIT; ++i)
                if (pads[i].id == event.gdevice.which) drop_pad(&pads[i]);
        }
    }
    Uint64 now = SDL_GetTicks();
    for (int i = 0; i < LIMIT; ++i) if (pads[i].id) sample(&pads[i], now);
}

static int pump(void)
{
    char line[MAX_LINE], bytes[512];
    size_t used = 0;
    while (fflush(stdout) == 0) {
        int length = input(bytes, (int)sizeof(bytes));
        if (!length) break;
        for (int i = 0; i < length; ++i) {
            if (bytes[i] == '\n') {
                line[used] = '\0';
                if (!configured) {
                    if (!configure(line)) return 3;
                    used = 0;
                    if (configured) {
                        printf("ready 2 " MODE " %d.%d.%d %d\n", SDL_MAJOR_VERSION, SDL_MINOR_VERSION,
                               SDL_MICRO_VERSION, rule_count);
                    }
                    continue;
                }
                if (used >= 128 || !command(line)) return 3;
                used = 0;
#ifdef VIRTUAL_ONLY
                // A single pipe read can contain attach, press and release.
                // Process each transition before reading the next command.
                update();
#endif
            } else {
                if (used + 1 >= sizeof(line) || bytes[i] < 32 || bytes[i] > 126) return 3;
                line[used++] = bytes[i];
            }
        }
        if (configured) update();
        if (fflush(stdout) != 0) break;
        if (length < 0 || configured) SDL_Delay(4);
    }
    return !configured || used ? 3 : 0;
}

int main(int argc, char **argv)
{
    if (argc != 2) return 2;
    const bool reports = !strcmp(argv[1], "--" MODE "-reports");
    const bool wireless = !strcmp(argv[1], "--" MODE "-switch");
    const bool list = !strcmp(argv[1], "--" MODE "-list");
    if (!reports && !wireless && !list && strcmp(argv[1], "--" MODE) != 0) return 2;
#ifdef _WIN32
    if (_setmode(0, _O_BINARY) == -1 || _setmode(1, _O_BINARY) == -1) return 1;
#else
    signal(SIGPIPE, SIG_IGN);
#endif
    SDL_SetMainReady();
    if (reports || wireless) return run_reports(input, wireless);
    if (list) {
        if (!SDL_SetHint(SDL_HINT_HIDAPI_ENUMERATE_ONLY_CONTROLLERS, "1") ||
            !SDL_Init(SDL_INIT_GAMEPAD)) return 1;
#ifdef VIRTUAL_ONLY
        if (!attach(&fixtures[0], 1, 0)) return 1;
#endif
        const int result = list_controllers(MODE);
        SDL_Quit();
        return result;
    }
    SDL_SetHint(SDL_HINT_JOYSTICK_ALLOW_BACKGROUND_EVENTS, "1");
    if (!SDL_Init(SDL_INIT_GAMEPAD)) return 1;
    int result = pump();
    for (int i = 0; i < LIMIT; ++i) if (pads[i].id) drop_pad(&pads[i]);
#ifndef VIRTUAL_ONLY
    for (size_t i = 0; i < SDL_arraysize(paths); ++i) SDL_free(paths[i]);
#endif
    SDL_Quit();
    return result;
}
