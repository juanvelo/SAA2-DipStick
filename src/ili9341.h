/**
  * @file     ili9341.h
  * @brief    Driver ILI9341 (320x240 RGB565) por SPI1 para Zeenko SAA-2.
  */

#ifndef __ILI9341_H
#define __ILI9341_H

#include <stdint.h>

#ifdef TARGET_SAA2N
#define LCD_WIDTH          480U
#define LCD_HEIGHT         320U
#else
#define LCD_WIDTH          320U
#define LCD_HEIGHT         240U
#endif

/* Colores RGB565 */
#define RGB565_BLACK       0x0000U
#define RGB565_NAVY        0x000FU
#define RGB565_BLUE        0x001FU
#define RGB565_DARKGRAY    0x3186U
#define RGB565_GRID        0x2104U
#define RGB565_GRAY        0x7BEFU
#define RGB565_RED         0xF800U
#define RGB565_DARKGREEN   0x03E0U
#define RGB565_GREEN       0x07E0U
#define RGB565_CYAN        0x07FFU
#define RGB565_MAGENTA     0xF81FU
#define RGB565_YELLOW      0xFFE0U
#define RGB565_WHITE       0xFFFFU

void ili9341_init(void (*delay_ms_fn)(uint32_t ms));
void ili9341_draw_pixel(uint16_t x, uint16_t y, uint16_t color);
void ili9341_draw_line(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color);
void ili9341_fill_rect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t color);
void ili9341_draw_rect(uint16_t x, uint16_t y, uint16_t w, uint16_t h, uint16_t color);
void ili9341_fill_screen(uint16_t color);
void ili9341_draw_char(uint16_t x, uint16_t y, char c, uint16_t fg, uint16_t bg, uint8_t scale);
void ili9341_draw_string(uint16_t x, uint16_t y, const char *str, uint16_t fg, uint16_t bg, uint8_t scale);

#endif /* __ILI9341_H */
