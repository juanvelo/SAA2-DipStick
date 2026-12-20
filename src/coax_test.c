/**
  * @file     coax_test.c
  * @brief    Implementacion de 07 Prueba Coax:
  *           - Modo PERDIDA (1-puerto, extremo ABIERTO): evalua perdida de ida (dB),
  *             % potencia entregada a la antena y veredicto BUENO / REGULAR / MALO
  *             en 14 MHz, 50 MHz, 146 MHz, 435 MHz y la banda activa.
  *           - Modo Z0 O/S (1-puerto, 2 pasos ABIERTO + CORTO): calcula Z0 real del
  *             coaxial (50 vs 75 Ohm) sin conocer longitud ni VF (dt_analyzer.c).
  */

#include "coax_test.h"
#include "lang.h"
#include "themes.h"
#include "bands.h"
#include "ui_menu.h"
#include "ili9341.h"
#include "rf_rx.h"
#include "cal_osl.h"
#include "flash_store.h"
#include <math.h>

#define CX_PI_F         3.14159265359f
#define CX_TWO_PI_F     6.28318530718f
#define CX_ROWS         5U  /* 14, 50, 146, 435 MHz + banda activa */

typedef enum
{
  CX_MODE_LOSS = 0, /* Perdida dB + % potencia + BUENO/REGULAR/MALO (1 paso ABIERTO) */
  CX_MODE_Z0   = 1  /* Impedancia Z0 = sqrt(|Zo|*|Zs|) (2 pasos ABIERTO -> CORTO) */
} cx_mode_t;

static const uint32_t g_cx_fixed_hz[4] = {
  14000000UL, 50000000UL, 146000000UL, 435000000UL
};

static const char *const g_cx_fixed_lbl[4] = {
  "14 MHz ", "50 MHz ", "146 MHz", "435 MHz"
};

/* Estado compacto (~470 bytes RAM estatica total, incluyendo buffer 101x2 int16 = 404 B) */
static cx_mode_t g_cx_mode      = CX_MODE_LOSS;
static uint8_t   g_cx_band_idx  = 11U;
static uint8_t   g_cx_sel_row   = 4U; /* Resalta banda activa por defecto */
static uint8_t   g_cx_has_cal   = 0U;
static uint8_t   g_cx_loaded    = 0U;
static uint8_t   g_cx_measured  = 0U;
static float     g_cx_loss[CX_ROWS] = { -1.0f, -1.0f, -1.0f, -1.0f, -1.0f };

/* Estado especifico de Modo Z0 O/S (port de dt_coaxtest_open / dt_coaxtest_z0) */
static int16_t   g_open_g[CAL_OSL_MAX_POINTS][2]; /* 404 bytes */
static int8_t    g_z0_slot      = -1;
static uint8_t   g_z0_step      = 0U; /* 0 = esperar OPEN, 1 = esperar SHORT, 2 = resultado */
static uint8_t   g_z0_err       = 0U; /* 1=nocal, 2=loaded, 3=shorted_on_open, 4=noshort */
static float     g_z0_ohm       = 0.0f;
static float     g_z0_delay_ns  = 0.0f;

/* ==================== Helpers de formato ASCII puro ==================== */

static uint32_t x_str(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t x_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
{
  char tmp[12];
  uint32_t n = 0U;
  do
  {
    tmp[n++] = (char)('0' + (v % 10UL));
    v /= 10UL;
  } while (v != 0UL && n < 12U);

  while (n > 0U && pos + 1U < cap)
  {
    dst[pos++] = tmp[--n];
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t x_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = x_uint(dst, pos, cap, scaled / scale);
  if (dec > 0U && pos + 1U < cap)
  {
    dst[pos++] = '.';
    uint32_t frac = scaled % scale;
    for (uint32_t d = scale / 10UL; d > 0UL && pos + 1U < cap; d /= 10UL)
    {
      dst[pos++] = (char)('0' + ((frac / d) % 10UL));
    }
  }
  dst[pos] = '\0';
  return pos;
}

static void x_pad(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

static float cx_wrap_pi(float a)
{
  while (a >  CX_PI_F) { a -= CX_TWO_PI_F; }
  while (a < -CX_PI_F) { a += CX_TWO_PI_F; }
  return a;
}

static uint8_t cx_any_slot_valid(void)
{
  for (uint8_t s = 0U; s < FLASH_STORE_NUM_SLOTS; s++)
  {
    if (flash_store_get_slot_info(s, 0, 0))
    {
      return 1U;
    }
  }
  return 0U;
}

static uint32_t cx_row_freq(uint8_t row)
{
  if (row < 4U) { return g_cx_fixed_hz[row]; }
  return bands_center(g_cx_band_idx);
}

static uint32_t cx_loss_to_pct(float db)
{
  if (db <= 0.0f) { return 100UL; }
  if (db >= 30.0f){ return 0UL;   }
  float pct = 100.0f * powf(10.0f, -db * 0.1f);
  if (pct > 100.0f) { pct = 100.0f; }
  if (pct < 0.0f)   { pct = 0.0f;   }
  return (uint32_t)(pct + 0.5f);
}

/* ==================== Geometria de 07 Prueba Coax (320x240 / 480x320) ==================== */

#ifdef TARGET_SAA2N
#define CX_BODY_Y       DT_STATUS_H
#define CX_BODY_H       192U
#define CX_LEFT_W       200U
#define CX_LPAD_X       14U
#define CX_RIGHT_X      212U
#define CX_VAL_OFF_X    120U
#define CX_LIST_Y       26U
#define CX_ROW_H        37U
#define CX_HDR_Y        30U
#define CX_BIG_Y        52U
#define CX_DB_X         118U
#define CX_DB_Y         66U
#define CX_VERD_Y       96U
#define CX_RULE_Y       136U
#define CX_PWR1_Y       150U
#define CX_PWR2_Y       172U
#define CX_SEP_Y        216U
#define CX_HELP1_Y      228U
#define CX_HELP2_Y      248U
#define CX_PROG_LBL_Y   226U
#define CX_PROG_X       16U
#define CX_PROG_Y       244U
#define CX_PROG_W       448U
#define CX_PROG_H       22U
#define CX_Z0_CARD_H    110U
#define CX_Z0_Y1        32U
#define CX_Z0_Y2        58U
#define CX_Z0_Y3        100U
#define CX_Z0_MID1_Y    150U
#define CX_Z0_MID2_Y    174U
#else
#define CX_BODY_Y       20U
#define CX_BODY_H       144U
#define CX_LEFT_W       134U
#define CX_LPAD_X       10U
#define CX_RIGHT_X      140U
#define CX_VAL_OFF_X    74U
#define CX_LIST_Y       22U
#define CX_ROW_H        28U
#define CX_HDR_Y        24U
#define CX_BIG_Y        38U
#define CX_DB_X         110U
#define CX_DB_Y         52U
#define CX_VERD_Y       72U
#define CX_RULE_Y       104U
#define CX_PWR1_Y       114U
#define CX_PWR2_Y       130U
#define CX_SEP_Y        164U
#define CX_HELP1_Y      172U
#define CX_HELP2_Y      188U
#define CX_PROG_LBL_Y   168U
#define CX_PROG_X       10U
#define CX_PROG_Y       184U
#define CX_PROG_W       300U
#define CX_PROG_H       18U
#define CX_Z0_CARD_H    84U
#define CX_Z0_Y1        26U
#define CX_Z0_Y2        46U
#define CX_Z0_Y3        76U
#define CX_Z0_MID1_Y    118U
#define CX_Z0_MID2_Y    136U
#endif

static void cx_draw_progress(uint32_t cur, uint32_t total, const char *label)
{
  const dt_theme_t *T = theme_current();
  const uint16_t inner_w = (uint16_t)(CX_PROG_W - 4U);
  const uint16_t inner_h = (uint16_t)(CX_PROG_H - 4U);

  ili9341_draw_string(CX_PROG_X, CX_PROG_LBL_Y, label, T->accent_text, T->bg, 1U);
  ili9341_draw_rect(CX_PROG_X, CX_PROG_Y, CX_PROG_W, CX_PROG_H, T->accent);
  uint16_t fill = (total > 0U) ? (uint16_t)((cur * inner_w) / total) : 0U;
  if (fill > inner_w) { fill = inner_w; }
  if (fill > 0U)
  {
    ili9341_fill_rect((uint16_t)(CX_PROG_X + 2U), (uint16_t)(CX_PROG_Y + 2U), fill, inner_h, T->good);
  }
  if (fill < inner_w)
  {
    ili9341_fill_rect((uint16_t)(CX_PROG_X + 2U + fill), (uint16_t)(CX_PROG_Y + 2U),
                      (uint16_t)(inner_w - fill), inner_h, T->bg);
  }
}

/* ==================== Dibujo de Modo 1: PERDIDA / CALIDAD ==================== */

static void cx_draw_loss_view(void)
{
  const dt_theme_t *T = theme_current();
  char buf[26];
  uint32_t p;

  g_cx_has_cal = cx_any_slot_valid();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_COAX_TEST), TR(STR_CX_TAG_LOSS), g_cx_has_cal, 0U);

  /* ---- Mitad izquierda: Veredicto grande de la fila seleccionada ---- */
  ili9341_fill_rect(0U, CX_BODY_Y, CX_LEFT_W, CX_BODY_H, T->panel);
  ili9341_fill_rect(0U, CX_BODY_Y, 4U, CX_BODY_H, T->accent);
  ili9341_fill_rect(CX_LEFT_W, CX_BODY_Y, 1U, CX_BODY_H, T->border);

  float sel_db = g_cx_loss[g_cx_sel_row];

  /* Etiqueta superior de la fila inspeccionada */
  if (g_cx_sel_row < 4U)
  {
    p = x_str(buf, 0U, sizeof(buf), TR(STR_CX_LOSS_PFX));
    p = x_str(buf, p, sizeof(buf), g_cx_fixed_lbl[g_cx_sel_row]);
  }
  else
  {
    p = x_str(buf, 0U, sizeof(buf), TR(STR_CX_BAND_PFX));
    p = x_str(buf, p, sizeof(buf), bands_name(g_cx_band_idx));
  }
  x_pad(buf, p, 15U);
  ili9341_draw_string(CX_LPAD_X, CX_HDR_Y, buf, T->muted, T->panel, 1U);

  if (g_cx_loaded)
  {
    ili9341_draw_string(CX_LPAD_X, CX_BIG_Y,  "----",                 T->warn, T->panel, 3U);
    ili9341_draw_string(CX_LPAD_X, CX_VERD_Y, TR(STR_CAB_LOAD50_2X),  T->warn, T->panel, 2U);
    ili9341_fill_rect(8U, CX_RULE_Y, (uint16_t)(CX_LEFT_W - 16U), 1U, T->rule);
    ili9341_draw_string(CX_LPAD_X, CX_PWR1_Y, TR(STR_CX_RM_ANT1),     T->warn,  T->panel, 1U);
    ili9341_draw_string(CX_LPAD_X, CX_PWR2_Y, TR(STR_CX_RM_ANT2),     T->muted, T->panel, 1U);
  }
  else if (g_cx_measured && sel_db >= 0.0f)
  {
    p = x_fixed(buf, 0U, sizeof(buf), sel_db, (sel_db < 10.0f) ? 2U : 1U);
    x_pad(buf, p, 4U);
    ili9341_draw_string(CX_LPAD_X, CX_BIG_Y, buf, T->strong, T->panel, 3U);
    ili9341_draw_string(CX_DB_X,   CX_DB_Y,  "dB", T->muted, T->panel, 1U);

    const char *verd;
    uint16_t    vcol;
    if (sel_db <= 1.5f)      { verd = TR(STR_CX_GOOD_2X); vcol = T->good; }
    else if (sel_db <= 3.0f) { verd = TR(STR_CX_FAIR_2X); vcol = T->accent_text; }
    else                     { verd = TR(STR_CX_POOR_2X); vcol = T->warn; }
    ili9341_draw_string(CX_LPAD_X, CX_VERD_Y, verd, vcol, T->panel, 2U);

    ili9341_fill_rect(8U, CX_RULE_Y, (uint16_t)(CX_LEFT_W - 16U), 1U, T->rule);

    uint32_t pct = cx_loss_to_pct(sel_db);
    p = x_str(buf, 0U, sizeof(buf), TR(STR_CX_ANT_PWR));
    p = x_uint(buf, p, sizeof(buf), pct);
    p = x_str(buf, p, sizeof(buf), "%");
    x_pad(buf, p, 15U);
    ili9341_draw_string(CX_LPAD_X, CX_PWR1_Y, buf, vcol, T->panel, 1U);

    uint32_t lost = (pct <= 100UL) ? (100UL - pct) : 0UL;
    p = x_str(buf, 0U, sizeof(buf), TR(STR_CX_LOST_PWR));
    p = x_uint(buf, p, sizeof(buf), lost);
    p = x_str(buf, p, sizeof(buf), "%");
    x_pad(buf, p, 15U);
    ili9341_draw_string(CX_LPAD_X, CX_PWR2_Y, buf, T->muted, T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(CX_LPAD_X, CX_BIG_Y,  "----", T->muted, T->panel, 3U);
    ili9341_draw_string(CX_LPAD_X, CX_VERD_Y, g_cx_measured ? TR(STR_CX_NOCAL_2X) : TR(STR_CAB_READY_2X),
                        g_cx_measured ? T->warn : T->muted, T->panel, 2U);
    ili9341_fill_rect(8U, CX_RULE_Y, (uint16_t)(CX_LEFT_W - 16U), 1U, T->rule);
    ili9341_draw_string(CX_LPAD_X, CX_PWR1_Y, TR(STR_CX_1PORT),    T->text,  T->panel, 1U);
    ili9341_draw_string(CX_LPAD_X, CX_PWR2_Y, TR(STR_CX_FAR_OPEN), T->muted, T->panel, 1U);
  }

  /* ---- Mitad derecha: Tabla de perdida dB + % potencia (5 filas) ---- */
  const uint16_t ty_off = (uint16_t)((CX_ROW_H - 8U) / 2U);
  for (uint8_t r = 0U; r < CX_ROWS; r++)
  {
    uint16_t ry     = (uint16_t)(CX_LIST_Y + r * CX_ROW_H);
    uint8_t  is_sel = (r == g_cx_sel_row) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->panel : T->bg;

    ili9341_fill_rect((uint16_t)(CX_LEFT_W + 1U), ry,
                      (uint16_t)(LCD_WIDTH - CX_LEFT_W - 1U), (uint16_t)(CX_ROW_H - 1U), bg);
    ili9341_fill_rect((uint16_t)(CX_LEFT_W + 1U), (uint16_t)(ry + CX_ROW_H - 1U),
                      (uint16_t)(LCD_WIDTH - CX_LEFT_W - 1U), 1U, T->rule);
    if (is_sel)
    {
      ili9341_fill_rect((uint16_t)(CX_LEFT_W + 1U), ry, 4U, (uint16_t)(CX_ROW_H - 1U), T->accent);
    }

    char rlbl[10];
    if (r < 4U)
    {
      p = x_str(rlbl, 0U, sizeof(rlbl), g_cx_fixed_lbl[r]);
    }
    else
    {
      p = x_str(rlbl, 0U, sizeof(rlbl), "B:");
      p = x_str(rlbl, p, sizeof(rlbl), bands_name(g_cx_band_idx));
    }
    x_pad(rlbl, p, 8U);
    ili9341_draw_string((uint16_t)(CX_RIGHT_X + 2U), (uint16_t)(ry + ty_off), rlbl,
                        is_sel ? T->accent_text : T->strong, bg, 1U);

    if (!g_cx_loaded && g_cx_loss[r] >= 0.0f)
    {
      float db = g_cx_loss[r];
      uint32_t pct = cx_loss_to_pct(db);
      p = x_fixed(buf, 0U, sizeof(buf), db, (db < 10.0f) ? 2U : 1U);
      p = x_str(buf, p, sizeof(buf), "dB ");
      if (pct < 100UL) { p = x_str(buf, p, sizeof(buf), " "); }
      if (pct < 10UL)  { p = x_str(buf, p, sizeof(buf), " "); }
      p = x_uint(buf, p, sizeof(buf), pct);
      p = x_str(buf, p, sizeof(buf), "%");
      x_pad(buf, p, 12U);

      uint16_t vc = (db <= 1.5f) ? T->good : ((db <= 3.0f) ? T->text : T->warn);
      ili9341_draw_string((uint16_t)(CX_RIGHT_X + CX_VAL_OFF_X), (uint16_t)(ry + ty_off), buf, vc, bg, 1U);
    }
    else
    {
      ili9341_draw_string((uint16_t)(CX_RIGHT_X + CX_VAL_OFF_X), (uint16_t)(ry + ty_off),
                          "---         ", T->muted, bg, 1U);
    }
  }

  /* ---- Franja inferior de instrucciones ---- */
  ili9341_fill_rect(0U, CX_SEP_Y, LCD_WIDTH, 1U, T->border);
  if (!g_cx_has_cal)
  {
    ili9341_draw_string(CX_LPAD_X, CX_HELP1_Y, TR(STR_CAB_NOCAL1),   T->warn,  T->bg, 1U);
    ili9341_draw_string(CX_LPAD_X, CX_HELP2_Y, TR(STR_CX_NOCAL_CAL), T->muted, T->bg, 1U);
  }
  else
  {
    ili9341_draw_string(CX_LPAD_X, CX_HELP1_Y, TR(STR_CX_HELP_LOSS1), T->para,  T->bg, 1U);
    ili9341_draw_string(CX_LPAD_X, CX_HELP2_Y, TR(STR_CX_HELP_LOSS2), T->muted, T->bg, 1U);
  }

  input_set_softkey_count(4U);
  ui_dt_soft_keys(TR(STR_SK_MODE), TR(STR_SK_ROW), TR(STR_SK_MEAS), TR(STR_SK_MENU), 2U);
}

/* ==================== Dibujo de Modo 2: Z0 O/S (50 vs 75 Ohm) ==================== */

static void cx_draw_z0_view(void)
{
  const dt_theme_t *T = theme_current();
  char buf[34];
  uint32_t p;

  g_cx_has_cal = cx_any_slot_valid();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_COAX_TEST), "Z0 O/S", g_cx_has_cal, 0U);

  /* Tarjeta superior */
  ili9341_fill_rect(0U, CX_BODY_Y, LCD_WIDTH, CX_Z0_CARD_H, T->panel);
  ili9341_fill_rect(0U, CX_BODY_Y, 4U, CX_Z0_CARD_H, T->accent);
  ili9341_fill_rect(0U, (uint16_t)(CX_BODY_Y + CX_Z0_CARD_H), LCD_WIDTH, 1U, T->border);

  if (g_z0_step == 0U)
  {
    ili9341_draw_string(14U, CX_Z0_Y1, TR(STR_CX_STEP1_HDR),   T->muted,       T->panel, 1U);
    ili9341_draw_string(14U, CX_Z0_Y2, TR(STR_CX_FAR_OPEN_2X), T->accent_text, T->panel, 2U);
    ili9341_draw_string(14U, CX_Z0_Y3, TR(STR_CX_STEP1_DESC),  T->text,        T->panel, 1U);
  }
  else if (g_z0_step == 1U)
  {
    ili9341_draw_string(14U, CX_Z0_Y1, TR(STR_CX_STEP2_HDR),    T->muted,       T->panel, 1U);
    ili9341_draw_string(14U, CX_Z0_Y2, TR(STR_CX_FAR_SHORT_2X), T->accent_text, T->panel, 2U);
    ili9341_draw_string(14U, CX_Z0_Y3, TR(STR_CX_STEP2_DESC),   T->text,        T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(14U, CX_Z0_Y1, TR(STR_CX_Z0_HDR), T->muted, T->panel, 1U);
    if (g_z0_ohm > 5.0f && g_z0_ohm < 999.0f)
    {
      p = x_fixed(buf, 0U, sizeof(buf), g_z0_ohm, (g_z0_ohm < 100.0f) ? 1U : 0U);
      p = x_str(buf, p, sizeof(buf), " Ohm");
      ili9341_draw_string(14U, CX_Z0_Y2, buf, T->strong, T->panel, 3U);

      const char *cls = TR(STR_CX_Z0_SPECIAL);
      uint16_t    cc  = T->accent_text;
      if (g_z0_ohm >= 43.0f && g_z0_ohm <= 57.0f)      { cls = TR(STR_CX_Z0_50); cc = T->good; }
      else if (g_z0_ohm >= 67.0f && g_z0_ohm <= 83.0f) { cls = TR(STR_CX_Z0_75); cc = T->good; }
      ili9341_draw_string(14U, (uint16_t)(CX_Z0_Y3 + 6U), cls, cc, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(14U, CX_Z0_Y2, TR(STR_CX_NO_READ),    T->warn,  T->panel, 2U);
      ili9341_draw_string(14U, CX_Z0_Y3, TR(STR_CX_USE_LONGER), T->muted, T->panel, 1U);
    }
  }

  /* Area media de informacion / error */
  if (g_z0_err != 0U)
  {
    const char *emsg = TR(STR_CX_ERR_GEN);
    if (g_z0_err == 1U)      { emsg = TR(STR_CX_ERR_NOCAL); }
    else if (g_z0_err == 2U) { emsg = TR(STR_CX_ERR_LOADED); }
    else if (g_z0_err == 3U) { emsg = TR(STR_CX_ERR_SHORT_ON_OPEN); }
    else if (g_z0_err == 4U) { emsg = TR(STR_CX_ERR_NOSHORT); }
    ili9341_draw_string(14U, CX_Z0_MID1_Y, emsg, T->warn, T->bg, 1U);
  }
  else if (g_z0_step == 2U)
  {
    p = x_str(buf, 0U, sizeof(buf), TR(STR_CX_DELAY_PFX));
    p = x_fixed(buf, p, sizeof(buf), g_z0_delay_ns, 1U);
    p = x_str(buf, p, sizeof(buf), " ns");
    ili9341_draw_string(14U, CX_Z0_MID1_Y, buf, T->text, T->bg, 1U);
    ili9341_draw_string(14U, CX_Z0_MID2_Y, "Formula: Z0 = sqrt(|Z_open|*|Z_short|)", T->muted, T->bg, 1U);
  }
  else
  {
    ili9341_draw_string(14U, CX_Z0_MID1_Y, TR(STR_CX_Z0_DESC1), T->para,  T->bg, 1U);
    ili9341_draw_string(14U, CX_Z0_MID2_Y, TR(STR_CX_Z0_DESC2), T->muted, T->bg, 1U);
  }

  ili9341_fill_rect(0U, CX_SEP_Y, LCD_WIDTH, 1U, T->border);
  ili9341_draw_string(CX_LPAD_X, CX_HELP1_Y, TR(STR_CX_Z0_HELP1), T->para,  T->bg, 1U);
  ili9341_draw_string(CX_LPAD_X, CX_HELP2_Y, TR(STR_CX_Z0_HELP2), T->muted, T->bg, 1U);

  input_set_softkey_count(4U);
  ui_dt_soft_keys(TR(STR_SK_MODE), TR(STR_SK_RESET), TR(STR_SK_MEAS), TR(STR_SK_MENU), 2U);
}

static void cx_draw(void)
{
  if (g_cx_mode == CX_MODE_LOSS) { cx_draw_loss_view(); }
  else                           { cx_draw_z0_view();   }
}

/* ==================== Medicion Modo 1: PERDIDA ==================== */

static void cx_run_loss_measurement(void (*delay_fn)(uint32_t))
{
  /* Busca las ranuras Flash necesarias para cubrir las 5 frecuencias (sin repetir ranura) */
  uint8_t slot_used[FLASH_STORE_NUM_SLOTS] = { 0U, 0U, 0U, 0U, 0U, 0U };
  uint8_t sweep_slots[FLASH_STORE_NUM_SLOTS];
  uint8_t n_sweeps = 0U;

  for (uint8_t r = 0U; r < CX_ROWS; r++)
  {
    uint32_t f = cx_row_freq(r);
    int8_t best_s = -1;
    uint32_t best_span = 0xFFFFFFFFUL;
    for (uint8_t s = 0U; s < FLASH_STORE_NUM_SLOTS; s++)
    {
      uint32_t fs = 0UL, fe = 0UL;
      if (!flash_store_get_slot_info(s, &fs, &fe)) { continue; }
      if (f >= fs && f <= fe && (fe - fs) < best_span)
      {
        best_span = fe - fs;
        best_s    = (int8_t)s;
      }
    }
    if (best_s >= 0 && slot_used[(uint8_t)best_s] == 0U)
    {
      slot_used[(uint8_t)best_s] = 1U;
      sweep_slots[n_sweeps++]    = (uint8_t)best_s;
    }
  }

  for (uint8_t r = 0U; r < CX_ROWS; r++) { g_cx_loss[r] = -1.0f; }
  g_cx_loaded   = 0U;
  g_cx_measured = 0U;

  if (n_sweeps == 0U)
  {
    cx_draw_loss_view();
    return;
  }

  const dt_theme_t *T = theme_current();
  ili9341_fill_rect(0U, (uint16_t)(CX_SEP_Y + 1U), LCD_WIDTH,
                    (uint16_t)(DT_KEYS_Y - CX_SEP_Y - 2U), T->bg);

  uint32_t total_pts = (uint32_t)n_sweeps * CAL_OSL_MAX_POINTS;
  uint32_t done_pts  = 0U;
  uint8_t  any_loaded = 0U;

  for (uint8_t sw = 0U; sw < n_sweeps; sw++)
  {
    uint8_t  slot    = sweep_slots[sw];
    uint32_t f_start = 0UL, f_stop = 0UL;
    const cal_osl_term_t *terms = flash_store_get_slot_terms(slot, &f_start, &f_stop);
    if (terms == 0 || f_stop <= f_start) { continue; }

    int32_t r_idx[CX_ROWS];
    float   r_sum[CX_ROWS] = { 0.0f, 0.0f, 0.0f, 0.0f, 0.0f };
    uint8_t r_cnt[CX_ROWS] = { 0U, 0U, 0U, 0U, 0U };

    for (uint8_t r = 0U; r < CX_ROWS; r++)
    {
      uint32_t f = cx_row_freq(r);
      if (f >= f_start && f <= f_stop)
      {
        r_idx[r] = (int32_t)(((uint64_t)(f - f_start) * (CAL_OSL_MAX_POINTS - 1U) +
                              (f_stop - f_start) / 2UL) / (f_stop - f_start));
      }
      else
      {
        r_idx[r] = -100;
      }
    }

    float mag_all = 0.0f;
    char plbl[28];
    uint32_t pp = x_str(plbl, 0U, sizeof(plbl), TR(STR_CX_PROG_SLOT));
    if (pp + 1U < sizeof(plbl)) { plbl[pp++] = (char)('0' + slot); plbl[pp] = '\0'; }
    pp = x_str(plbl, pp, sizeof(plbl), "...");
    x_pad(plbl, pp, 24U);

    for (uint32_t i = 0U; i < CAL_OSL_MAX_POINTS; i++)
    {
      uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (CAL_OSL_MAX_POINTS - 1U));
      (void)rf_rx_set_freq(freq_hz);
      delay_fn((i == 0U && rf_rx_is_adf_active()) ? 10U : (rf_rx_is_adf_active() ? 4U : 2U));

      rf_rx_s11_t s11;
      rf_rx_measure_s11(&s11, 2U);

      cal_cpx_t m_raw = { s11.re, s11.im };
      cal_cpx_t g     = cal_osl_apply_term(&terms[i], m_raw);
      float     mag   = sqrtf(g.re * g.re + g.im * g.im);
      mag_all += mag;

      for (uint8_t r = 0U; r < CX_ROWS; r++)
      {
        int32_t di = (int32_t)i - r_idx[r];
        if (di >= -2 && di <= 2)
        {
          r_sum[r] += mag;
          r_cnt[r]++;
        }
      }

      if ((i & 3U) == 0U || i == (CAL_OSL_MAX_POINTS - 1U))
      {
        cx_draw_progress(done_pts + i + 1U, total_pts, plbl);
      }
    }
    done_pts += CAL_OSL_MAX_POINTS;

    if ((mag_all / (float)CAL_OSL_MAX_POINTS) < 0.30f)
    {
      any_loaded = 1U;
    }
    else
    {
      for (uint8_t r = 0U; r < CX_ROWS; r++)
      {
        if (r_cnt[r] > 0U)
        {
          float m = r_sum[r] / (float)r_cnt[r];
          if (m > 1.0f)  { m = 1.0f;  }
          if (m < 1e-4f) { m = 1e-4f; }
          float db = -10.0f * log10f(m);
          if (db < 0.0f) { db = 0.0f; }
          g_cx_loss[r] = db;
        }
      }
    }
  }

  g_cx_loaded   = any_loaded;
  g_cx_measured = 1U;

  /* Si la fila seleccionada no tiene CAL pero otra si, salta a la primera valida */
  if (!g_cx_loaded && g_cx_loss[g_cx_sel_row] < 0.0f)
  {
    for (uint8_t r = 0U; r < CX_ROWS; r++)
    {
      if (g_cx_loss[r] >= 0.0f) { g_cx_sel_row = r; break; }
    }
  }

  cx_draw_loss_view();
}

/* ==================== Medicion Modo 2: Z0 O/S (dt_analyzer.c) ==================== */

static int8_t cx_pick_z0_slot(void)
{
  /* Prefiere HF (1-30 MHz) por mayor tolerancia de longitud, luego VHF/UHF */
  int8_t s_hf = -1, s_any = -1;
  uint32_t best_hf = 0xFFFFFFFFUL;

  for (uint8_t s = 0U; s < FLASH_STORE_NUM_SLOTS; s++)
  {
    uint32_t fs = 0UL, fe = 0UL;
    if (!flash_store_get_slot_info(s, &fs, &fe)) { continue; }
    if (s_any < 0) { s_any = (int8_t)s; }
    if (fs <= 10000000UL && fe >= 25000000UL && (fe - fs) < best_hf)
    {
      best_hf = fe - fs;
      s_hf    = (int8_t)s;
    }
  }
  return (s_hf >= 0) ? s_hf : s_any;
}

static void cx_g2z50(float gr, float gi, float *zr, float *zi)
{
  float dr = 1.0f - gr;
  float d  = dr * dr + gi * gi;
  if (d < 1e-9f) { d = 1e-9f; }
  float nr = 1.0f + gr;
  *zr = 50.0f * (nr * dr - gi * gi) / d;
  *zi = 50.0f * (gi * dr + nr * gi) / d;
}

static void cx_run_z0_step(void (*delay_fn)(uint32_t))
{
  const dt_theme_t *T = theme_current();
  g_z0_err = 0U;

  if (g_z0_step == 2U)
  {
    g_z0_step = 0U;
    cx_draw_z0_view();
    return;
  }

  if (g_z0_step == 0U)
  {
    g_z0_slot = cx_pick_z0_slot();
    if (g_z0_slot < 0)
    {
      g_z0_err = 1U;
      cx_draw_z0_view();
      return;
    }
  }

  uint32_t f_start = 0UL, f_stop = 0UL;
  const cal_osl_term_t *terms = flash_store_get_slot_terms((uint8_t)g_z0_slot, &f_start, &f_stop);
  if (terms == 0 || f_stop <= f_start)
  {
    g_z0_err = 1U;
    cx_draw_z0_view();
    return;
  }

  ili9341_fill_rect(0U, (uint16_t)(CX_SEP_Y + 1U), LCD_WIDTH,
                    (uint16_t)(DT_KEYS_Y - CX_SEP_Y - 2U), T->bg);
  const char *plbl = (g_z0_step == 0U) ? TR(STR_CX_PROG_OPEN) : TR(STR_CX_PROG_SHORT);

  float prev = 0.0f, unw = 0.0f;
  float sx = 0.0f, sy = 0.0f, sxx = 0.0f, sxy = 0.0f;
  float mag_sum = 0.0f;
  float z0_sum  = 0.0f;
  uint32_t z0_cnt = 0U;

  for (uint32_t i = 0U; i < CAL_OSL_MAX_POINTS; i++)
  {
    uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (CAL_OSL_MAX_POINTS - 1U));
    (void)rf_rx_set_freq(freq_hz);
    delay_fn((i == 0U && rf_rx_is_adf_active()) ? 10U : (rf_rx_is_adf_active() ? 4U : 2U));

    rf_rx_s11_t s11;
    rf_rx_measure_s11(&s11, 2U);

    cal_cpx_t m_raw = { s11.re, s11.im };
    cal_cpx_t g     = cal_osl_apply_term(&terms[i], m_raw);

    float ph  = atan2f(g.im, g.re);
    float mag = sqrtf(g.re * g.re + g.im * g.im);
    if (i > 0U) { unw += cx_wrap_pi(ph - prev); }
    else        { unw  = ph; }
    prev = ph;

    float xm = (float)freq_hz * 1e-6f;
    sx  += xm;
    sy  += unw;
    sxx += xm * xm;
    sxy += xm * unw;
    mag_sum += mag;

    if (g_z0_step == 0U)
    {
      float vr = g.re, vi = g.im;
      if (vr >  1.0f) { vr =  1.0f; }
      if (vr < -1.0f) { vr = -1.0f; }
      if (vi >  1.0f) { vi =  1.0f; }
      if (vi < -1.0f) { vi = -1.0f; }
      g_open_g[i][0] = (int16_t)(vr * 32000.0f);
      g_open_g[i][1] = (int16_t)(vi * 32000.0f);
    }
    else
    {
      float or_, oi, sr, si;
      cx_g2z50((float)g_open_g[i][0] / 32000.0f, (float)g_open_g[i][1] / 32000.0f, &or_, &oi);
      cx_g2z50(g.re, g.im, &sr, &si);
      float mo = sqrtf(or_ * or_ + oi * oi);
      float ms = sqrtf(sr * sr + si * si);
      if (mo >= 1e-3f && ms >= 0.1f * mo && ms <= 10.0f * mo)
      {
        z0_sum += sqrtf(mo * ms);
        z0_cnt++;
      }
    }

    if ((i & 3U) == 0U || i == (CAL_OSL_MAX_POINTS - 1U))
    {
      cx_draw_progress(i + 1U, CAL_OSL_MAX_POINTS, plbl);
    }
  }

  float mag_avg = mag_sum / (float)CAL_OSL_MAX_POINTS;
  float den     = (float)CAL_OSL_MAX_POINTS * sxx - sx * sx;
  float slope   = (den > 1e-6f) ? (((float)CAL_OSL_MAX_POINTS * sxy - sx * sy) / den) : 0.0f;
  float icpt    = (sy - slope * sx) / (float)CAL_OSL_MAX_POINTS;
  float e       = cx_wrap_pi(icpt);
  uint8_t is_short = (e > (CX_PI_F * 0.5f) || e < -(CX_PI_F * 0.5f)) ? 1U : 0U;

  if (mag_avg < 0.30f)
  {
    g_z0_err = 2U; /* Extremo cargado */
  }
  else if (g_z0_step == 0U)
  {
    if (is_short)
    {
      g_z0_err = 3U; /* Debia estar abierto y leyo corto */
    }
    else
    {
      float delay_s = (-slope / CX_TWO_PI_F) * 1e-6f;
      g_z0_delay_ns = (delay_s > 0.0f) ? (delay_s * 0.5e9f) : 0.0f;
      g_z0_step     = 1U;
    }
  }
  else
  {
    if (!is_short)
    {
      g_z0_err = 4U; /* No se detecto corto */
    }
    else
    {
      g_z0_ohm  = (z0_cnt >= 5U) ? (z0_sum / (float)z0_cnt) : 0.0f;
      g_z0_step = 2U;
    }
  }

  cx_draw_z0_view();
}

/* ==================== API publica ==================== */

void coax_test_enter(uint8_t active_band_idx, uint32_t now_ms)
{
  g_cx_band_idx = active_band_idx;
  g_z0_err      = 0U;
  input_set_drag_mode(0U);
  input_set_softkey_count(4U);
  input_screen_lockout(now_ms, 220U);
  cx_draw();
}

coax_act_t coax_test_handle(input_event_t ev, uint8_t active_band_idx,
                            uint32_t now_ms, void (*delay_fn)(uint32_t))
{
  g_cx_band_idx = active_band_idx;

  if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
  {
    return COAX_ACT_EXIT_MENU;
  }

  /* Softkey 0: alternar MODO (PERDIDA <-> Z0 O/S) */
  if (ev.type == IN_SOFTKEY && ev.key_idx == 0U)
  {
    g_cx_mode = (g_cx_mode == CX_MODE_LOSS) ? CX_MODE_Z0 : CX_MODE_LOSS;
    g_z0_err  = 0U;
    input_screen_lockout(now_ms, 220U);
    cx_draw();
    return COAX_ACT_NONE;
  }

  /* Softkey 2 o CENTER corto: MEDIR */
  if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
  {
    if (g_cx_mode == CX_MODE_LOSS) { cx_run_loss_measurement(delay_fn); }
    else                           { cx_run_z0_step(delay_fn);          }
    input_screen_lockout(now_ms, 220U);
    return COAX_ACT_NONE;
  }

  if (g_cx_mode == CX_MODE_LOSS)
  {
    if (ev.type == IN_PREV)
    {
      g_cx_sel_row = (g_cx_sel_row == 0U) ? (uint8_t)(CX_ROWS - 1U) : (uint8_t)(g_cx_sel_row - 1U);
      cx_draw_loss_view();
      return COAX_ACT_NONE;
    }
    if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
    {
      g_cx_sel_row = (uint8_t)((g_cx_sel_row + 1U) % CX_ROWS);
      cx_draw_loss_view();
      return COAX_ACT_NONE;
    }
    if (ev.type == IN_TAP)
    {
      if (ev.x > CX_LEFT_W && ev.y >= CX_LIST_Y && ev.y < (uint16_t)(CX_LIST_Y + CX_ROWS * CX_ROW_H))
      {
        g_cx_sel_row = (uint8_t)((ev.y - CX_LIST_Y) / CX_ROW_H);
        cx_draw_loss_view();
      }
    }
  }
  else
  {
    /* En Z0 O/S: Softkey 1 o LEFT/RIGHT reinician el asistente al Paso 1 */
    if (ev.type == IN_PREV || ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
    {
      g_z0_step = 0U;
      g_z0_err  = 0U;
      cx_draw_z0_view();
      return COAX_ACT_NONE;
    }
  }

  return COAX_ACT_NONE;
}
