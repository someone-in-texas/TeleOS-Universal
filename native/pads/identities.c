/* One-shot profile authoring aid. Never open a controller, poll buttons,
 * read reports or forward paths and serial numbers. Send names as bounded
 * UTF-8 hex. The host checks and escapes them for the XML examples. */
#include <SDL3/SDL.h>
#include <stdio.h>
#include <string.h>

enum { MAX_ROWS = 32, NAME_LIMIT = 480 };

static void field(const char *text)
{
    if (!text || !*text || strlen(text) > NAME_LIMIT) {
        putchar('-');
        return;
    }
    const unsigned char *p = (const unsigned char *)text;
    while (*p) printf("%02x", (unsigned)*p++);
}

static void identity(const SDL_hid_device_info *info)
{
    const char *bus = info->bus_type == SDL_HID_API_BUS_USB ? "usb" :
                      info->bus_type == SDL_HID_API_BUS_BLUETOOTH ? "bluetooth" : "unknown";
    char *name = NULL;
    if (info->product_string && SDL_wcslen(info->product_string) <= 240)
        name = SDL_iconv_wchar_utf8(info->product_string);
    printf("hid %04x %04x %s %u ", (unsigned)info->vendor_id, (unsigned)info->product_id,
           bus, (unsigned)info->usage);
    field(name);
    putchar('\n');
    SDL_free(name);
}

static bool devices(bool *limited)
{
#ifdef VIRTUAL_ONLY
    SDL_hid_device_info demo;
    SDL_zero(demo);
    demo.vendor_id = 0xf00d;
    demo.product_id = 0x0007;
    demo.product_string = L"Demo \"Pad\" & <Stick>";
    demo.usage_page = 1;
    demo.usage = 5;
    demo.bus_type = SDL_HID_API_BUS_USB;
    SDL_hid_device_info other = demo;
    other.product_string = L"Practice Stick";
    other.usage = 4;
    other.bus_type = SDL_HID_API_BUS_BLUETOOTH;
    SDL_hid_device_info keyboard = demo;
    keyboard.usage = 6;
    keyboard.product_string = L"Excluded keyboard";
    demo.next = &keyboard;
    keyboard.next = &other;
    SDL_hid_device_info *list = &demo;
#else
    if (SDL_hid_init() < 0) return false;
    SDL_hid_device_info *list = SDL_hid_enumerate(0, 0);
#endif
    int count = 0;
    for (const SDL_hid_device_info *info = list; info; info = info->next) {
        if (info->usage_page != 1 || (info->usage != 4 && info->usage != 5)) continue;
        if (count++ == MAX_ROWS) {
            *limited = true;
            break;
        }
        identity(info);
    }
#ifndef VIRTUAL_ONLY
    SDL_hid_free_enumeration(list);
    SDL_hid_exit();
#endif
    return true;
}

int list_controllers(const char *mode)
{
    int size = 0;
    SDL_JoystickID *ids = SDL_GetGamepads(&size);
    if (!ids) return 1;
    bool limited = size > MAX_ROWS;
    printf("controllers 1 %s %d.%d.%d\n", mode, SDL_MAJOR_VERSION, SDL_MINOR_VERSION, SDL_MICRO_VERSION);
    for (int i = 0; i < size && i < MAX_ROWS; ++i) {
        printf("pad ");
        field(SDL_GetJoystickNameForID(ids[i]));
        putchar(' ');
        field(SDL_GetGamepadNameForID(ids[i]));
        putchar('\n');
    }
    SDL_free(ids);
    const bool available = devices(&limited);
    printf("end %d %d\n", (int)available, (int)limited);
    return fflush(stdout) == 0 ? 0 : 1;
}
