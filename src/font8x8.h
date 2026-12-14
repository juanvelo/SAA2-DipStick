/**
  * @file     font8x8.h
  * @brief    Fuente bitmap ASCII 8x8 (0x20..0x7E, MSB = pixel izquierdo).
  */

#ifndef __FONT8X8_H
#define __FONT8X8_H

#include <stdint.h>

#define FONT8X8_FIRST_CHAR  0x20U
#define FONT8X8_LAST_CHAR   0x7EU

const uint8_t *font8x8_get_glyph(char c);

#endif /* __FONT8X8_H */
