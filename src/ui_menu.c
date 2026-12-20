/**
  * @file     ui_menu.c
  * @brief    Implementacion de barra superior DT (20 px), 4 soft keys tactiles (26 px),
  *           Menu Principal 2x4, Selector de 24 bandas y selector de ranura CAL OSL.
  */

#include "ui_menu.h"
#include "lang.h"
#include "themes.h"
#include "bands.h"
#include "flash_store.h"
#include "ili9341.h"

static uint16_t str_len_u16(const char *s)
{
  uint16_t n = 0U;
  if (s == 0) { return 0U; }
  while (s[n] != '\0') { n++; }
  return n;
}

#ifdef TARGET_SAA2N
#define DT_STATUS_TY        8U
#else
#define DT_STATUS_TY        6U
#endif

void ui_dt_heartbeat(uint8_t on)
{
  const dt_theme_t *T = theme_current();
  ili9341_fill_rect((uint16_t)(LCD_WIDTH - 9U), (uint16_t)((DT_STATUS_H - 6U) / 2U),
                    6U, 6U, on ? T->good : T->border);
}

void ui_dt_status_bar(const char *title, const char *band_name, uint8_t cal_ok, uint8_t hold)
{
  const dt_theme_t *T = theme_current();

  ili9341_fill_rect(0U, 0U, LCD_WIDTH, (uint16_t)(DT_STATUS_H - 1U), T->bg);
  ili9341_fill_rect(0U, (uint16_t)(DT_STATUS_H - 1U), LCD_WIDTH, 1U, T->border);

  /* Insignia amarilla "DT" */
  ili9341_fill_rect(0U, 0U, 24U, (uint16_t)(DT_STATUS_H - 1U), T->accent);
  ili9341_draw_string(4U, DT_STATUS_TY, "DT", T->on_accent, T->accent, 1U);

  /* Titulo */
  uint16_t title_end = 28U;
  if (title != 0)
  {
    ili9341_draw_string(28U, DT_STATUS_TY, title, T->accent_text, T->bg, 1U);
    title_end = (uint16_t)(28U + str_len_u16(title) * 8U + 4U);
  }

  /* Celdas alineadas desde la derecha (latido en x=LCD_WIDTH-9) */
  uint16_t right = (uint16_t)(LCD_WIDTH - 13U);
  ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);

  /* CAL R0..R5 / CAL OK / NO CAL */
  char cal_buf[8] = "CAL OK";
  const char *cal_str = TR(STR_NO_CAL);
  if (cal_ok)
  {
    uint8_t band_is_slot = (band_name != 0 && band_name[0] == 'R' &&
                            band_name[1] >= '0' && band_name[1] <= '5' &&
                            band_name[2] == '\0') ? 1U : 0U;
    int8_t sl = flash_store_get_active_slot();
    if (!band_is_slot && sl >= 0 && sl < (int8_t)FLASH_STORE_NUM_SLOTS)
    {
      cal_buf[4] = 'R';
      cal_buf[5] = (char)('0' + (uint8_t)sl);
      cal_buf[6] = '\0';
    }
    cal_str = cal_buf;
  }
  uint16_t cal_w = (uint16_t)(str_len_u16(cal_str) * 8U + 8U);
  right = (uint16_t)(right - cal_w);
  ili9341_draw_string((uint16_t)(right + 4U), DT_STATUS_TY, cal_str,
                      cal_ok ? T->good : T->warn, T->bg, 1U);
  ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);

  /* Indicador opcional HOLD / PAUSA */
  if (hold)
  {
    const char *hstr = TR(STR_HOLD_BAR);
    uint16_t hw = (uint16_t)(str_len_u16(hstr) * 8U + 6U);
    if (right > (uint16_t)(title_end + hw))
    {
      right = (uint16_t)(right - hw);
      ili9341_draw_string((uint16_t)(right + 3U), DT_STATUS_TY, hstr, T->warn, T->bg, 1U);
      ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);
    }
  }

  /* Banda activa */
  if (band_name != 0)
  {
    uint16_t len = str_len_u16(band_name);
    uint16_t bw  = (uint16_t)(len * 8U + 8U);
    if (right > (uint16_t)(title_end + bw))
    {
      right = (uint16_t)(right - bw);
      ili9341_draw_string((uint16_t)(right + 4U), DT_STATUS_TY, band_name, T->strong, T->bg, 1U);
      ili9341_fill_rect(right, 0U, 1U, (uint16_t)(DT_STATUS_H - 1U), T->border);
    }
  }

  ui_dt_heartbeat(1U);
}

void ui_dt_soft_keys(const char *k0, const char *k1, const char *k2, const char *k3, uint8_t accent_idx)
{
  const dt_theme_t *T = theme_current();
  const char *labels[4] = { k0, k1, k2, k3 };
  const uint16_t cell_w = (uint16_t)(LCD_WIDTH / 4U);

  ili9341_fill_rect(0U, DT_KEYS_Y, LCD_WIDTH, DT_KEYS_H, T->bg);
  ili9341_fill_rect(0U, DT_KEYS_Y, LCD_WIDTH, 1U, T->accent);

  for (uint8_t i = 0U; i < 4U; i++)
  {
    uint16_t x  = (uint16_t)(i * cell_w);
    uint16_t bx = (uint16_t)(x + 2U);
    uint16_t bw = (uint16_t)(cell_w - 4U);
    uint16_t by = (uint16_t)(DT_KEYS_Y + 3U);
    uint16_t bh = (uint16_t)(DT_KEYS_H - 5U);

    uint8_t  is_acc = (i == accent_idx) ? 1U : 0U;
    uint16_t bg     = is_acc ? T->accent    : T->panel;
    uint16_t fg     = is_acc ? T->on_accent : T->accent_text;

    ili9341_fill_rect(bx, by, bw, bh, bg);
    if (!is_acc)
    {
      ili9341_draw_rect(bx, by, bw, bh, T->border);
    }

    if (labels[i] != 0)
    {
      uint16_t tw = (uint16_t)(str_len_u16(labels[i]) * 8U);
      uint16_t tx = (tw < bw) ? (uint16_t)(bx + (bw - tw) / 2U) : (uint16_t)(bx + 2U);
      uint16_t ty = (uint16_t)(by + (bh - 8U) / 2U);
      ili9341_draw_string(tx, ty, labels[i], fg, bg, 1U);
    }
  }
}

int8_t ui_dt_soft_key_at(uint16_t x, uint16_t y)
{
  if (y < DT_KEYS_Y || x >= LCD_WIDTH)
  {
    return -1;
  }
  int8_t k = (int8_t)(x / (LCD_WIDTH / 4U));
  return (k > 3) ? 3 : k;
}

void ui_dt_soft_keys5(const char *k0, const char *k1, const char *k2,
                      const char *k3, const char *k4, uint8_t accent_idx)
{
  const dt_theme_t *T = theme_current();
  const char *labels[5] = { k0, k1, k2, k3, k4 };
  const uint16_t cell_w = (uint16_t)(LCD_WIDTH / 5U);

  ili9341_fill_rect(0U, DT_KEYS_Y, LCD_WIDTH, DT_KEYS_H, T->bg);
  ili9341_fill_rect(0U, DT_KEYS_Y, LCD_WIDTH, 1U, T->accent);

  for (uint8_t i = 0U; i < 5U; i++)
  {
    uint16_t x  = (uint16_t)(i * cell_w);
    uint16_t bx = (uint16_t)(x + 2U);
    uint16_t bw = (uint16_t)(cell_w - 4U);
    uint16_t by = (uint16_t)(DT_KEYS_Y + 3U);
    uint16_t bh = (uint16_t)(DT_KEYS_H - 5U);

    uint8_t  is_acc = (i == accent_idx) ? 1U : 0U;
    uint16_t bg     = is_acc ? T->accent    : T->panel;
    uint16_t fg     = is_acc ? T->on_accent : T->accent_text;

    ili9341_fill_rect(bx, by, bw, bh, bg);
    if (!is_acc)
    {
      ili9341_draw_rect(bx, by, bw, bh, T->border);
    }

    if (labels[i] != 0)
    {
      uint16_t tw = (uint16_t)(str_len_u16(labels[i]) * 8U);
      uint16_t tx = (tw < bw) ? (uint16_t)(bx + (bw - tw) / 2U) : (uint16_t)(bx + 2U);
      uint16_t ty = (uint16_t)(by + (bh - 8U) / 2U);
      ili9341_draw_string(tx, ty, labels[i], fg, bg, 1U);
    }
  }
}

int8_t ui_dt_soft_key5_at(uint16_t x, uint16_t y)
{
  if (y < DT_KEYS_Y || x >= LCD_WIDTH)
  {
    return -1;
  }
  int8_t k = (int8_t)(x / (LCD_WIDTH / 5U));
  return (k > 4) ? 4 : k;
}

/* ==================== Menu Principal (2 columnas x 5 filas) ==================== */

uint8_t ui_menu_is_enabled(uint8_t idx)
{
  return (idx < MENU_TOTAL_ITEMS) ? 1U : 0U;
}

#ifdef TARGET_SAA2N
#define MN_X0       8U
#define MN_Y0       28U
#define MN_TILE_W   228U
#define MN_TILE_H   47U
#define MN_GAP_X    8U
#define MN_GAP_Y    4U
#else
#define MN_X0       4U
#define MN_Y0       23U
#define MN_TILE_W   154U
#define MN_TILE_H   35U
#define MN_GAP_X    4U
#define MN_GAP_Y    3U
#endif

void ui_menu_draw(uint8_t sel_idx, uint8_t band_idx, uint8_t cal_ok)
{
  static const char *const m_nums[MENU_TOTAL_ITEMS] = {
    "01", "02", "03", "04", "05", "06", "07", "08", "09"
  };
  static const StrId m_title_ids[MENU_TOTAL_ITEMS] = {
    STR_MN_ANTENNA,
    STR_MN_SWR_CHART,
    STR_MN_SMITH_CHART,
    STR_MN_CALIBRATE,
    STR_MN_TUNE_MODE,
    STR_MN_CABLE,
    STR_MN_COAX_TEST,
    STR_MN_SETTINGS,
    STR_MN_S21_FILTER
  };

  const dt_theme_t *T = theme_current();
  const char *bname   = bands_name(band_idx);

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_MAIN_MENU), bname, cal_ok, 0U);

  for (uint8_t i = 0U; i < MENU_TOTAL_ITEMS; i++)
  {
    uint8_t  col    = (uint8_t)(i % 2U);
    uint8_t  row    = (uint8_t)(i / 2U);
    uint16_t tx     = (uint16_t)(MN_X0 + col * (MN_TILE_W + MN_GAP_X));
    uint16_t ty     = (uint16_t)(MN_Y0 + row * (MN_TILE_H + MN_GAP_Y));
    uint8_t  is_sel = (i == sel_idx) ? 1U : 0U;
    uint8_t  is_dim = (ui_menu_is_enabled(i) == 0U) ? 1U : 0U;

    uint16_t bg     = is_sel ? T->panel  : T->bg;
    uint16_t border = is_sel ? T->accent : (is_dim ? T->rule : T->border);

    ili9341_fill_rect(tx, ty, MN_TILE_W, MN_TILE_H, bg);
    ili9341_draw_rect(tx, ty, MN_TILE_W, MN_TILE_H, border);
    if (is_sel)
    {
      ili9341_fill_rect(tx, ty, 4U, MN_TILE_H, T->accent);
    }

    uint16_t num_col = is_dim ? T->border : (is_sel ? T->accent_text : T->muted);
    uint16_t ttl_col = is_dim ? T->border : (is_sel ? T->accent_text : T->strong);

#ifdef TARGET_SAA2N
    ili9341_draw_string((uint16_t)(tx + 10U), (uint16_t)(ty + 15U), m_nums[i],          num_col, bg, 2U);
    ili9341_draw_string((uint16_t)(tx + 50U), (uint16_t)(ty + 10U), TR(m_title_ids[i]), ttl_col, bg, 1U);
#else
    ili9341_draw_string((uint16_t)(tx + 8U),  (uint16_t)(ty + 5U),  m_nums[i],          num_col, bg, 1U);
    ili9341_draw_string((uint16_t)(tx + 28U), (uint16_t)(ty + 5U),  TR(m_title_ids[i]), ttl_col, bg, 1U);
#endif

    const char *sub = "";
    uint16_t    sc  = T->muted;
    switch (i)
    {
      case MENU_ANTENNA_CHECK:
        sub = bname;
        sc  = is_sel ? T->strong : T->accent_text;
        break;
      case MENU_SWR_CHART:
        sub = "1.0 - 5.0";
        sc  = T->muted;
        break;
      case MENU_SMITH_CHART:
        sub = "Z = R +/- jX";
        sc  = T->muted;
        break;
      case MENU_CALIBRATE:
        sub = cal_ok ? "CAL OK" : TR(STR_NO_CAL);
        sc  = cal_ok ? T->good : T->warn;
        break;
      case MENU_TUNE_MODE:
        sub = TR(STR_MN_SUB_TUNE);
        sc  = T->muted;
        break;
      case MENU_CABLE_CHECK:
        sub = TR(STR_MN_SUB_CABLE);
        sc  = T->muted;
        break;
      case MENU_COAX_TEST:
        sub = TR(STR_MN_SUB_COAX);
        sc  = T->muted;
        break;
      case MENU_SETTINGS:
        sub = TR(STR_MN_SUB_SETTINGS);
        sc  = T->muted;
        break;
      case MENU_S21_FILTER:
        sub = TR(STR_MN_SUB_S21);
        sc  = T->muted;
        break;
      default:
        break;
    }

#ifdef TARGET_SAA2N
    ili9341_draw_string((uint16_t)(tx + 50U), (uint16_t)(ty + 28U), sub, sc, bg, 1U);
#else
    ili9341_draw_string((uint16_t)(tx + 28U), (uint16_t)(ty + 20U), sub, sc, bg, 1U);
#endif
  }

  ui_dt_soft_keys("  <  ", TR(STR_SK_BAND), "  >  ", TR(STR_SK_OPEN), 3U);
}

int8_t ui_menu_hit_tile(uint16_t x, uint16_t y)
{
  if (y < MN_Y0 || y >= DT_KEYS_Y)
  {
    return -1;
  }

  for (uint8_t i = 0U; i < MENU_TOTAL_ITEMS; i++)
  {
    uint8_t  col = (uint8_t)(i % 2U);
    uint8_t  row = (uint8_t)(i / 2U);
    uint16_t tx  = (uint16_t)(MN_X0 + col * (MN_TILE_W + MN_GAP_X));
    uint16_t ty  = (uint16_t)(MN_Y0 + row * (MN_TILE_H + MN_GAP_Y));

    if (x >= tx && x < (uint16_t)(tx + MN_TILE_W) &&
        y >= ty && y < (uint16_t)(ty + MN_TILE_H))
    {
      return (int8_t)i;
    }
  }
  return -1;
}

/* ==================== Selector de 24 Bandas ==================== */

#ifdef TARGET_SAA2N
#define BP_TABS_Y       28U
#define BP_TABS_H       28U
#define BP_GRID_Y       62U
#define BP_CELL_W       228U
#define BP_CELL_H       40U
#define BP_CELL_GAP_X   8U
#define BP_CELL_GAP_Y   5U
#define BP_GRID_X0      8U
#else
#define BP_TABS_Y       22U
#define BP_TABS_H       22U
#define BP_GRID_Y       48U
#define BP_CELL_W       152U
#define BP_CELL_H       30U
#define BP_CELL_GAP_X   6U
#define BP_CELL_GAP_Y   3U
#define BP_GRID_X0      5U
#endif

static uint32_t fmt_append_u32(char *out, uint32_t p, uint32_t v)
{
  char tmp[10];
  uint32_t n = 0U;
  do
  {
    tmp[n++] = (char)('0' + (v % 10UL));
    v /= 10UL;
  } while (v != 0UL && n < 10U);
  while (n > 0U)
  {
    out[p++] = tmp[--n];
  }
  return p;
}

static char freq_short_unit(uint32_t f_hz)
{
  if (f_hz < 1000000UL)
  {
    return 'k';
  }
  if (f_hz >= 1000000000UL && (f_hz % 100000000UL) == 0UL)
  {
    return 'G';
  }
  return 'M';
}

static uint32_t fmt_freq_part(char *out, uint32_t p, uint32_t f_hz, char unit, uint8_t emit_unit)
{
  if (unit == 'k')
  {
    uint32_t khz = (f_hz + 500UL) / 1000UL;
    p = fmt_append_u32(out, p, khz);
  }
  else if (unit == 'G')
  {
    uint32_t g10 = (f_hz + 50000000UL) / 100000000UL;
    p = fmt_append_u32(out, p, g10 / 10UL);
    out[p++] = '.';
    out[p++] = (char)('0' + (g10 % 10UL));
  }
  else
  {
    uint32_t m10 = (f_hz + 50000UL) / 100000UL;
    uint32_t w   = m10 / 10UL;
    uint32_t d   = m10 % 10UL;
    p = fmt_append_u32(out, p, w);
    if (d != 0UL || w < 10UL)
    {
      out[p++] = '.';
      out[p++] = (char)('0' + d);
    }
  }
  if (emit_unit != 0U)
  {
    out[p++] = unit;
  }
  return p;
}

static void fmt_band_range_short(char *out, uint32_t f_lo, uint32_t f_hi)
{
  char u_lo = freq_short_unit(f_lo);
  char u_hi = freq_short_unit(f_hi);
  uint32_t p = 0U;

  p = fmt_freq_part(out, p, f_lo, u_lo, (u_lo != u_hi) ? 1U : 0U);
  out[p++] = '-';
  p = fmt_freq_part(out, p, f_hi, u_hi, 1U);
  out[p] = '\0';
}

void ui_band_picker_draw(uint8_t cat, uint8_t sel_band_idx, uint8_t active_band_idx, uint8_t cal_ok)
{
  const dt_theme_t *T = theme_current();

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_SELECT_BAND), bands_name(active_band_idx), cal_ok, 0U);

  /* 4 pestanas de categoria */
  const uint16_t tab_cell = (uint16_t)(LCD_WIDTH / 4U);
  for (uint8_t c = 0U; c < BAND_CAT_COUNT; c++)
  {
    uint16_t tx     = (uint16_t)(c * tab_cell + 2U);
    uint16_t tw     = (uint16_t)(tab_cell - 4U);
    uint8_t  is_cur = (c == cat) ? 1U : 0U;
    uint16_t bg     = is_cur ? T->accent    : T->panel;
    uint16_t fg     = is_cur ? T->on_accent : T->text;
    const char *cn  = bands_cat_name(c);
    uint16_t nw     = (uint16_t)(str_len_u16(cn) * 8U);

    ili9341_fill_rect(tx, BP_TABS_Y, tw, BP_TABS_H, bg);
    if (!is_cur)
    {
      ili9341_draw_rect(tx, BP_TABS_Y, tw, BP_TABS_H, T->border);
    }
    ili9341_draw_string((uint16_t)(tx + (tw - nw) / 2U),
                        (uint16_t)(BP_TABS_Y + (BP_TABS_H - 8U) / 2U), cn, fg, bg, 1U);
  }

  /* Cuadricula de bandas (2 columnas x hasta 5 filas) */
  uint8_t first_idx = 0U;
  uint8_t count     = 0U;
  bands_cat_range(cat, &first_idx, &count);

  for (uint8_t i = 0U; i < count; i++)
  {
    uint8_t  b_idx  = (uint8_t)(first_idx + i);
    uint8_t  col    = (uint8_t)(i % 2U);
    uint8_t  row    = (uint8_t)(i / 2U);
    uint16_t cx     = (uint16_t)(BP_GRID_X0 + col * (BP_CELL_W + BP_CELL_GAP_X));
    uint16_t cy     = (uint16_t)(BP_GRID_Y  + row * (BP_CELL_H + BP_CELL_GAP_Y));

    uint8_t  is_sel  = (b_idx == sel_band_idx) ? 1U : 0U;
    uint8_t  has_cal = flash_store_has_cal_for_range(bands_lo(b_idx), bands_hi(b_idx));
    uint16_t bg      = is_sel ? T->panel  : T->bg;
    uint16_t border  = is_sel ? T->accent : T->border;

    ili9341_fill_rect(cx, cy, BP_CELL_W, BP_CELL_H, bg);
    ili9341_draw_rect(cx, cy, BP_CELL_W, BP_CELL_H, border);
    if (is_sel)
    {
      ili9341_fill_rect(cx, cy, 4U, BP_CELL_H, T->accent);
    }

#ifdef TARGET_SAA2N
    ili9341_draw_string((uint16_t)(cx + 12U), (uint16_t)(cy + 8U), bands_name(b_idx),
                        is_sel ? T->accent_text : T->strong, bg, 1U);

    char rbuf[18];
    fmt_band_range_short(rbuf, bands_lo(b_idx), bands_hi(b_idx));
    ili9341_draw_string((uint16_t)(cx + 12U), (uint16_t)(cy + 23U), rbuf, T->muted, bg, 1U);

    if (has_cal)
    {
      ili9341_draw_string((uint16_t)(cx + BP_CELL_W - 34U), (uint16_t)(cy + 8U),
                          "CAL", T->good, bg, 1U);
    }
#else
    ili9341_draw_string((uint16_t)(cx + 8U), (uint16_t)(cy + 5U), bands_name(b_idx),
                        is_sel ? T->accent_text : T->strong, bg, 1U);

    char rbuf[18];
    fmt_band_range_short(rbuf, bands_lo(b_idx), bands_hi(b_idx));
    ili9341_draw_string((uint16_t)(cx + 8U), (uint16_t)(cy + 17U), rbuf, T->muted, bg, 1U);

    if (has_cal)
    {
      ili9341_draw_string((uint16_t)(cx + BP_CELL_W - 28U), (uint16_t)(cy + 5U),
                          "CAL", T->good, bg, 1U);
    }
#endif
  }

  ui_dt_soft_keys(" CAT ", "  <  ", "  >  ", " OK  ", 3U);
}

int8_t ui_band_picker_hit_cat(uint16_t x, uint16_t y)
{
  if (y < BP_TABS_Y || y >= (uint16_t)(BP_TABS_Y + BP_TABS_H) || x >= LCD_WIDTH)
  {
    return -1;
  }
  int8_t c = (int8_t)(x / (LCD_WIDTH / 4U));
  return (c > 3) ? 3 : c;
}

int8_t ui_band_picker_hit_band(uint8_t cat, uint16_t x, uint16_t y)
{
  if (y < BP_GRID_Y || y >= DT_KEYS_Y || x < BP_GRID_X0)
  {
    return -1;
  }

  uint8_t first_idx = 0U;
  uint8_t count     = 0U;
  bands_cat_range(cat, &first_idx, &count);

  for (uint8_t i = 0U; i < count; i++)
  {
    uint8_t  col = (uint8_t)(i % 2U);
    uint8_t  row = (uint8_t)(i / 2U);
    uint16_t cx  = (uint16_t)(BP_GRID_X0 + col * (BP_CELL_W + BP_CELL_GAP_X));
    uint16_t cy  = (uint16_t)(BP_GRID_Y  + row * (BP_CELL_H + BP_CELL_GAP_Y));

    if (x >= cx && x < (uint16_t)(cx + BP_CELL_W) &&
        y >= cy && y < (uint16_t)(cy + BP_CELL_H))
    {
      return (int8_t)i;
    }
  }
  return -1;
}

/* ==================== Selector de rango para Calibrate (7 filas) ==================== */

#ifdef TARGET_SAA2N
#define CS_LIST_Y     28U
#define CS_ROW_H      36U
#else
#define CS_LIST_Y     23U
#define CS_ROW_H      26U
#endif
#define CS_TOTAL_ROWS (1U + BAND_CAL_PRESETS) /* 0 = banda activa, 1..6 = ranuras amplias */

void ui_cal_setup_draw(uint8_t sel_idx, uint8_t active_band_idx, uint8_t cal_ok)
{
  const dt_theme_t *T = theme_current();
  const uint16_t ty_off = (uint16_t)((CS_ROW_H - 8U) / 2U);

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_CALIBRATE), bands_name(active_band_idx), cal_ok, 0U);

  for (uint8_t r = 0U; r < CS_TOTAL_ROWS; r++)
  {
    uint16_t y      = (uint16_t)(CS_LIST_Y + r * CS_ROW_H);
    uint8_t  is_sel = (r == sel_idx) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->panel : T->bg;

    ili9341_fill_rect(0U, y, LCD_WIDTH, (uint16_t)(CS_ROW_H - 1U), bg);
    ili9341_fill_rect(0U, (uint16_t)(y + CS_ROW_H - 1U), LCD_WIDTH, 1U, T->rule);
    if (is_sel)
    {
      ili9341_fill_rect(0U, y, 5U, (uint16_t)(CS_ROW_H - 1U), T->accent);
    }

    uint16_t fg = is_sel ? T->accent_text : T->text;

    if (r == 0U)
    {
      char lbl[32];
      const char *pfx = TR(STR_CAL_ACTIVE_BAND);
      const char *bn  = bands_name(active_band_idx);
      uint32_t p = 0U;
      while (*pfx != '\0' && p < 24U) { lbl[p++] = *pfx++; }
      while (*bn  != '\0' && p < 28U) { lbl[p++] = *bn++; }
      lbl[p] = '\0';

      ili9341_draw_string(12U, (uint16_t)(y + ty_off), lbl, fg, bg, 1U);

      char sl[12];
      const char *sp = TR(STR_CAL_SLOT_PFX);
      uint32_t q = 0U;
      while (*sp != '\0' && q < 9U) { sl[q++] = *sp++; }
      sl[q++] = (char)('0' + bands_cal_slot_hint(active_band_idx));
      sl[q]   = '\0';
      uint16_t sw = (uint16_t)(q * 8U);
      ili9341_draw_string((uint16_t)(LCD_WIDTH - 8U - sw), (uint16_t)(y + ty_off), sl, T->muted, bg, 1U);
    }
    else
    {
      const cal_preset_t *cp = bands_cal_preset((uint8_t)(r - 1U));
      ili9341_draw_string(12U, (uint16_t)(y + ty_off), cp->name, fg, bg, 1U);

      uint32_t fs = 0UL, fe = 0UL;
      uint8_t  has    = flash_store_get_slot_info(cp->slot, &fs, &fe);
      uint32_t s21_fl = flash_store_get_s21_flags(cp->slot);

      uint16_t right_x = (uint16_t)(LCD_WIDTH - 6U);
      if ((s21_fl & CAL_S21_FLAG_THRU) != 0UL)
      {
        const char *s21_b = ((s21_fl & CAL_S21_FLAG_ISOLN) != 0UL) ? "+TI" : "+T";
        uint16_t bw = (uint16_t)(str_len_u16(s21_b) * 8U);
        right_x = (uint16_t)(right_x - bw);
        ili9341_draw_string(right_x, (uint16_t)(y + ty_off), s21_b, T->accent_text, bg, 1U);
        right_x = (uint16_t)(right_x - 6U);
      }

      if (has)
      {
        char rbuf[20];
        fmt_band_range_short(rbuf, fs, fe);
        uint8_t  exact = (fs == cp->f_start && fe == cp->f_stop) ? 1U : 0U;
        uint16_t rw    = (uint16_t)(str_len_u16(rbuf) * 8U);
        ili9341_draw_string((uint16_t)(right_x - rw), (uint16_t)(y + ty_off),
                            rbuf, exact ? T->good : T->warn, bg, 1U);
      }
      else
      {
        const char *emp = TR(STR_CAL_EMPTY);
        uint16_t ew = (uint16_t)(str_len_u16(emp) * 8U);
        ili9341_draw_string((uint16_t)(right_x - ew), (uint16_t)(y + ty_off), emp, T->muted, bg, 1U);
      }
    }
  }

  ui_dt_soft_keys5("  ^  ", "  v  ", " OSL ", " S21 ", TR(STR_SK_MENU), 2U);
}

int8_t ui_cal_setup_hit_row(uint16_t x, uint16_t y)
{
  (void)x;
  if (y < CS_LIST_Y || y >= (uint16_t)(CS_LIST_Y + CS_TOTAL_ROWS * CS_ROW_H))
  {
    return -1;
  }
  return (int8_t)((y - CS_LIST_Y) / CS_ROW_H);
}
