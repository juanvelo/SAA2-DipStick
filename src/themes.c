/**
  * @file     themes.c
  * @brief    Definicion en Flash (.rodata) de los 5 temas oficiales de DipStick.
  */

#include "themes.h"
#include "lang.h"

const dt_theme_t g_dt_themes[DT_THEME_COUNT] = {
  {
    "DT",
    DT_RGB565(0, 0, 0),       DT_RGB565(26, 26, 26),   DT_RGB565(232, 232, 232), DT_RGB565(255, 255, 255),
    DT_RGB565(140, 140, 140), DT_RGB565(207, 207, 207),DT_RGB565(90, 90, 90),    DT_RGB565(38, 38, 38),
    DT_RGB565(255, 208, 0),   DT_RGB565(255, 208, 0),  DT_RGB565(0, 0, 0),       DT_RGB565(46, 224, 127),
    DT_RGB565(255, 158, 27),  DT_RGB565(255, 208, 0),  DT_RGB565(34, 34, 14),    DT_RGB565(47, 122, 85)
  },
  {
    "NOCHE",
    DT_RGB565(0, 0, 0),       DT_RGB565(22, 4, 4),     DT_RGB565(200, 70, 58),   DT_RGB565(255, 90, 74),
    DT_RGB565(122, 42, 34),   DT_RGB565(166, 58, 48),  DT_RGB565(74, 20, 16),    DT_RGB565(34, 8, 6),
    DT_RGB565(200, 40, 28),   DT_RGB565(255, 106, 85), DT_RGB565(0, 0, 0),       DT_RGB565(255, 138, 112),
    DT_RGB565(255, 106, 85),  DT_RGB565(255, 90, 74),  DT_RGB565(24, 6, 4),      DT_RGB565(90, 26, 20)
  },
  {
    "DIA",
    DT_RGB565(255, 255, 255), DT_RGB565(241, 238, 228),DT_RGB565(26, 26, 26),    DT_RGB565(0, 0, 0),
    DT_RGB565(94, 94, 94),    DT_RGB565(42, 42, 42),   DT_RGB565(138, 138, 138), DT_RGB565(214, 210, 198),
    DT_RGB565(20, 70, 184),   DT_RGB565(20, 70, 184),  DT_RGB565(255, 255, 255), DT_RGB565(11, 122, 59),
    DT_RGB565(184, 80, 0),    DT_RGB565(20, 70, 184),  DT_RGB565(227, 234, 248), DT_RGB565(74, 154, 108)
  },
  {
    "FOSFORO",
    DT_RGB565(2, 10, 4),      DT_RGB565(10, 31, 15),   DT_RGB565(108, 240, 140), DT_RGB565(184, 255, 200),
    DT_RGB565(47, 122, 69),   DT_RGB565(88, 200, 116), DT_RGB565(31, 90, 48),    DT_RGB565(14, 42, 22),
    DT_RGB565(51, 255, 102),  DT_RGB565(51, 255, 102), DT_RGB565(2, 16, 6),      DT_RGB565(184, 255, 200),
    DT_RGB565(51, 255, 102),  DT_RGB565(51, 255, 102), DT_RGB565(8, 28, 14),     DT_RGB565(31, 90, 48)
  },
  {
    "DALTONICO",
    DT_RGB565(0, 0, 0),       DT_RGB565(20, 26, 36),   DT_RGB565(232, 232, 232), DT_RGB565(255, 255, 255),
    DT_RGB565(140, 148, 158), DT_RGB565(207, 211, 216),DT_RGB565(86, 96, 108),   DT_RGB565(35, 42, 51),
    DT_RGB565(255, 158, 27),  DT_RGB565(255, 179, 71), DT_RGB565(0, 0, 0),       DT_RGB565(77, 163, 255),
    DT_RGB565(255, 158, 27),  DT_RGB565(255, 158, 27), DT_RGB565(26, 20, 10),    DT_RGB565(44, 92, 140)
  }
};

static uint8_t g_theme_id = THEME_DT;

const dt_theme_t *theme_current(void)
{
  return &g_dt_themes[g_theme_id];
}

const char *theme_name(uint8_t theme_id)
{
  static const StrId ids[DT_THEME_COUNT] = {
    STR_THEME_DT,
    STR_THEME_NIGHT,
    STR_THEME_DAY,
    STR_THEME_PHOSPHOR,
    STR_THEME_CB_SAFE
  };
  if (theme_id >= DT_THEME_COUNT) { theme_id = THEME_DT; }
  return TR(ids[theme_id]);
}

uint8_t theme_get_id(void)
{
  return g_theme_id;
}

void theme_set(uint8_t theme_id)
{
  if (theme_id < DT_THEME_COUNT)
  {
    g_theme_id = theme_id;
  }
}
