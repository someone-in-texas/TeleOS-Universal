/* Restricted USB input profile. Accept one gamepad/joystick application
 * collection and exactly the selected input Report ID and byte count.
 * See USB HID 1.11, sections 6.2.2 and 8. No output or feature commands. */
#ifndef TELEOS_REPORT_FILTER_H
#define TELEOS_REPORT_FILTER_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint16_t vendor, product, bytes;
    uint8_t usage, id;
    char name[481];
} UsbMatch;

size_t read_hex(const char *hex, unsigned char *result, size_t capacity);
bool read_filter(const char *hex, UsbMatch *match);
bool accepts_descriptor(const UsbMatch *match, const uint8_t *data, size_t length);
int run_reports(int (*input)(char *, int), bool wireless);

#endif
