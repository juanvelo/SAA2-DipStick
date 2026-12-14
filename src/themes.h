/**
  * @file     themes.h
  * @brief    Los 5 temas de color oficiales de DipStick (dt_screens.c) en RGB565
  *           almacenados en Flash (.rodata): DT, NIGHT, DAY, PHOSPHOR y CB SAFE.
  */

#ifndef __THEMES_H
#define __THEMES_H

#include <stdint.h>

#define DT_RGB565(r, g, b) \
  ((uint16_t)((((uint16_t)(r) & 0xF8U) << 8) | (((uint16_t)(g) & 0xFCU) << 3) | ((uint16_t)(b) >> 3)))

#define DT_THEME_COUNT  5U

typedef enum
{
  THEME_DT       = 0,
  THEME_NIGHT    = 1,
  THEME_DAY      = 2,
  THEME_PHOSPHOR = 3,
  THEME_CB_SAFE  = 4
} dt_theme_id_t;

typedef struct
{
  const char *name;
  uint16_t    bg;
  uint16_t    panel;
  uint16_t    text;
  uint16_t    strong;
  uint16_t    muted;
  uint16_t    para;
  uint16_t    border;
  uint16_t    rule;
  uint16_t    accent;
  uint16_t    accent_text;
  uint16_t    on_accent;
  uint16_t    good;
  uint16_t    warn;
  uint16_t    trace_color;
  uint16_t    band_fill;
  uint16_t    two_line;
} dt_theme_t;

extern const dt_theme_t g_dt_themes[DT_THEME_COUNT];

const dt_theme_t *theme_current(void);
const char       *theme_name(uint8_t theme_id);
uint8_t           theme_get_id(void);
void              theme_set(uint8_t theme_id);

#endif /* __THEMES_H */
