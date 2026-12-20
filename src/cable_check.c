/**
  * @file     cable_check.c
  * @brief    Implementacion de 06 Cable (longitud por pendiente de fase desenvuelta,
  *           deteccion ABIERTO/CORTO/CARGA 50/MUY LARGO, perdida de ida RL/2 en dB
  *           y selector de presets VF + ajuste fino 0.50-0.99).
  */

#include "cable_check.h"
#include "lang.h"
#include "themes.h"
#include "ui_menu.h"
#include "ili9341.h"
#include "rf_rx.h"
#include "cal_osl.h"
#include "flash_store.h"
#include <math.h>

#define CAB_PI_F            3.14159265359f
#define CAB_TWO_PI_F        6.28318530718f
#define CAB_C_MPS           299792458.0f
#define CAB_FT_PER_M        3.2808399f

#define CAB_FLAG_VALID      0x01U
#define CAB_FLAG_SHORT      0x02U
#define CAB_FLAG_LOADED     0x04U
#define CAB_FLAG_ALIAS      0x08U

#define CAB_PRESET_COUNT    6U /* 5 cables comunes + Manual */
#define CAB_LOSS_FREQS      4U /* 14, 28, 146, 435 MHz */

typedef struct
{
  const char *name;
  uint8_t     vf_hh; /* Factor de velocidad x 100 (0 = usa g_custom_vf_hh) */
} cab_preset_t;

/* Presets en Flash (.rodata) */
static const cab_preset_t g_cab_presets[CAB_PRESET_COUNT] = {
  { "RG-58",   66U },
  { "RG-213",  66U },
  { "RG-316",  70U },
  { "RG-6",    82U },
  { "LMR-400", 85U },
  { "Manual",   0U }
};

static const uint32_t g_loss_hz[CAB_LOSS_FREQS] = {
  14000000UL, 28000000UL, 146000000UL, 435000000UL
};

static const StrId g_loss_label_ids[CAB_LOSS_FREQS] = {
  STR_CAB_LOSS_14,
  STR_CAB_LOSS_28,
  STR_CAB_LOSS_146,
  STR_CAB_LOSS_435
};

typedef struct
{
  uint8_t flags;
  float   delay_s;  /* Retardo ida y vuelta (segundos) */
} cab_sweep_res_t;

/* Estado compacto (~48 bytes RAM estatica) */
static uint8_t         g_preset_idx    = 0U;   /* RG-58 por defecto */
static uint8_t         g_custom_vf_hh  = 66U;  /* 50..99 (0.50..0.99) */
static uint8_t         g_use_feet      = 0U;   /* 0 = metros, 1 = pies */
static uint8_t         g_in_vf_picker  = 0U;
static uint8_t         g_vf_sel        = 0U;
static uint8_t         g_has_cal       = 0U;
static uint8_t         g_no_cal_err    = 0U;
static cab_sweep_res_t g_res           = { 0U, 0.0f };
static float           g_loss_db[CAB_LOSS_FREQS] = { -1.0f, -1.0f, -1.0f, -1.0f };

/* ==================== Helpers de formato ASCII puro ==================== */

static uint32_t c_str(char *dst, uint32_t pos, uint32_t cap, const char *s)
{
  while (*s != '\0' && pos + 1U < cap)
  {
    dst[pos++] = *s++;
  }
  dst[pos] = '\0';
  return pos;
}

static uint32_t c_uint(char *dst, uint32_t pos, uint32_t cap, uint32_t v)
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

static uint32_t c_fixed(char *dst, uint32_t pos, uint32_t cap, float v, uint8_t dec)
{
  if (v < 0.0f)
  {
    if (pos + 1U < cap) { dst[pos++] = '-'; }
    v = -v;
  }
  uint32_t scale = 1UL;
  for (uint8_t i = 0U; i < dec; i++) { scale *= 10UL; }
  uint32_t scaled = (uint32_t)(v * (float)scale + 0.5f);
  pos = c_uint(dst, pos, cap, scaled / scale);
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

static void c_pad(char *buf, uint32_t pos, uint32_t width)
{
  while (pos < width) { buf[pos++] = ' '; }
  buf[width] = '\0';
}

static uint8_t cab_active_vf_hh(void)
{
  if (g_preset_idx < CAB_PRESET_COUNT && g_cab_presets[g_preset_idx].vf_hh != 0U)
  {
    return g_cab_presets[g_preset_idx].vf_hh;
  }
  return g_custom_vf_hh;
}

static float cab_active_vf(void)
{
  return (float)cab_active_vf_hh() * 0.01f;
}

static float wrap_pi(float a)
{
  while (a >  CAB_PI_F) { a -= CAB_TWO_PI_F; }
  while (a < -CAB_PI_F) { a += CAB_TWO_PI_F; }
  return a;
}

static uint8_t cab_any_slot_valid(void)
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

/* ==================== Dibujo de pantalla principal 06 Cable (320x240 / 480x320) ==================== */

#ifdef TARGET_SAA2N
#define CB_BODY_Y       DT_STATUS_H
#define CB_BODY_H       192U
#define CB_LEFT_W       210U
#define CB_LPAD_X       14U
#define CB_RIGHT_X      220U
#define CB_ROW_H        32U
#define CB_ROW_LBL_OFF  4U
#define CB_ROW_VAL_OFF  17U
#define CB_HDR_Y        30U
#define CB_VAL_Y        48U
#define CB_UNIT_Y       84U
#define CB_VERD_Y       106U
#define CB_RULE_Y       142U
#define CB_DLY_Y        156U
#define CB_HINT_Y       178U
#define CB_SEP_Y        216U
#define CB_HELP1_Y      228U
#define CB_HELP2_Y      248U
#define CB_PROG_LBL_Y   226U
#define CB_PROG_X       16U
#define CB_PROG_Y       244U
#define CB_PROG_W       448U
#define CB_PROG_H       22U
#define VF_LIST_Y       28U
#define VF_ROW_H        38U
#define VF_VAL_X        290U
#define VF_SPLIT_X      340U
#define VF_HELP_Y       264U
#else
#define CB_BODY_Y       20U
#define CB_BODY_H       144U
#define CB_LEFT_W       144U
#define CB_LPAD_X       10U
#define CB_RIGHT_X      150U
#define CB_ROW_H        24U
#define CB_ROW_LBL_OFF  2U
#define CB_ROW_VAL_OFF  12U
#define CB_HDR_Y        24U
#define CB_VAL_Y        38U
#define CB_UNIT_Y       66U
#define CB_VERD_Y       82U
#define CB_RULE_Y       108U
#define CB_DLY_Y        118U
#define CB_HINT_Y       136U
#define CB_SEP_Y        164U
#define CB_HELP1_Y      172U
#define CB_HELP2_Y      188U
#define CB_PROG_LBL_Y   168U
#define CB_PROG_X       10U
#define CB_PROG_Y       184U
#define CB_PROG_W       300U
#define CB_PROG_H       18U
#define VF_LIST_Y       24U
#define VF_ROW_H        28U
#define VF_VAL_X        190U
#define VF_SPLIT_X      245U
#define VF_HELP_Y       196U
#endif

static void cab_draw_progress(uint32_t cur, uint32_t total, const char *label)
{
  const dt_theme_t *T = theme_current();
  const uint16_t inner_w = (uint16_t)(CB_PROG_W - 4U);
  const uint16_t inner_h = (uint16_t)(CB_PROG_H - 4U);

  ili9341_draw_string(CB_PROG_X, CB_PROG_LBL_Y, label, T->accent_text, T->bg, 1U);
  ili9341_draw_rect(CB_PROG_X, CB_PROG_Y, CB_PROG_W, CB_PROG_H, T->accent);
  uint16_t fill = (total > 0U) ? (uint16_t)((cur * inner_w) / total) : 0U;
  if (fill > inner_w) { fill = inner_w; }
  if (fill > 0U)
  {
    ili9341_fill_rect((uint16_t)(CB_PROG_X + 2U), (uint16_t)(CB_PROG_Y + 2U), fill, inner_h, T->good);
  }
  if (fill < inner_w)
  {
    ili9341_fill_rect((uint16_t)(CB_PROG_X + 2U + fill), (uint16_t)(CB_PROG_Y + 2U),
                      (uint16_t)(inner_w - fill), inner_h, T->bg);
  }
}

static void cab_draw_main(void)
{
  const dt_theme_t *T = theme_current();
  char buf[28];
  uint32_t p;

  g_has_cal = cab_any_slot_valid();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_CABLE), g_cab_presets[g_preset_idx].name, g_has_cal, 0U);

  /* ---- Mitad izquierda: Longitud grande, estado y retardo ---- */
  ili9341_fill_rect(0U, CB_BODY_Y, CB_LEFT_W, CB_BODY_H, T->panel);
  ili9341_fill_rect(0U, CB_BODY_Y, 4U, CB_BODY_H, T->accent);
  ili9341_fill_rect(CB_LEFT_W, CB_BODY_Y, 1U, CB_BODY_H, T->border);

  uint8_t ok      = ((g_res.flags & CAB_FLAG_VALID) != 0U &&
                     (g_res.flags & CAB_FLAG_LOADED) == 0U &&
                     (g_res.flags & CAB_FLAG_ALIAS) == 0U) ? 1U : 0U;
  uint8_t shorted = ((g_res.flags & CAB_FLAG_SHORT) != 0U) ? 1U : 0U;
  uint8_t loaded  = ((g_res.flags & CAB_FLAG_LOADED) != 0U) ? 1U : 0U;
  uint8_t alias   = ((g_res.flags & CAB_FLAG_ALIAS) != 0U) ? 1U : 0U;

  ili9341_draw_string(CB_LPAD_X, CB_HDR_Y, (ok && shorted) ? TR(STR_CAB_DIST_SHORT) : TR(STR_CAB_LENGTH),
                      T->muted, T->panel, 1U);

  if (ok)
  {
    float len_m = CAB_C_MPS * cab_active_vf() * g_res.delay_s * 0.5f;
    float primary = g_use_feet ? (len_m * CAB_FT_PER_M) : len_m;
    float second  = g_use_feet ? len_m : (len_m * CAB_FT_PER_M);

    uint8_t dec = (primary < 10.0f) ? 2U : ((primary < 100.0f) ? 1U : 0U);
    p = c_fixed(buf, 0U, sizeof(buf), primary, dec);
    c_pad(buf, p, 5U);
    ili9341_draw_string(CB_LPAD_X, CB_VAL_Y, buf, T->strong, T->panel, 3U);

    /* Unidad primaria + conversion secundaria */
    p = c_str(buf, 0U, sizeof(buf), g_use_feet ? "ft  (" : "m   (");
    p = c_fixed(buf, p, sizeof(buf), second, (second < 10.0f) ? 2U : 1U);
    p = c_str(buf, p, sizeof(buf), g_use_feet ? " m)" : " ft)");
    c_pad(buf, p, 16U);
    ili9341_draw_string(CB_LPAD_X, CB_UNIT_Y, buf, T->accent_text, T->panel, 1U);

    /* Veredicto del extremo */
    ili9341_draw_string(CB_LPAD_X, CB_VERD_Y, shorted ? TR(STR_CAB_SHORT_2X) : TR(STR_CAB_OPEN_2X),
                        shorted ? T->warn : T->good, T->panel, 2U);

    ili9341_fill_rect(8U, CB_RULE_Y, (uint16_t)(CB_LEFT_W - 16U), 1U, T->rule);

    p = c_str(buf, 0U, sizeof(buf), TR(STR_CAB_DLY_PFX));
    p = c_fixed(buf, p, sizeof(buf), g_res.delay_s * 0.5e9f, 1U);
    p = c_str(buf, p, sizeof(buf), " ns");
    c_pad(buf, p, 16U);
    ili9341_draw_string(CB_LPAD_X, CB_DLY_Y, buf, T->text, T->panel, 1U);

    ili9341_draw_string(CB_LPAD_X, CB_HINT_Y, shorted ? TR(STR_CAB_FAULT_HINT) : TR(STR_CAB_OPEN_OK),
                        shorted ? T->warn : T->muted, T->panel, 1U);
  }
  else
  {
    ili9341_draw_string(CB_LPAD_X, CB_VAL_Y, "----", T->muted, T->panel, 3U);
    if (loaded)
    {
      ili9341_draw_string(CB_LPAD_X, CB_VERD_Y, TR(STR_CAB_LOAD50_2X), T->warn, T->panel, 2U);
      ili9341_fill_rect(8U, CB_RULE_Y, (uint16_t)(CB_LEFT_W - 16U), 1U, T->rule);
      ili9341_draw_string(CB_LPAD_X, CB_DLY_Y,  TR(STR_CAB_ANT_LOAD1), T->warn,  T->panel, 1U);
      ili9341_draw_string(CB_LPAD_X, CB_HINT_Y, TR(STR_CAB_ANT_LOAD2), T->muted, T->panel, 1U);
    }
    else if (alias)
    {
      ili9341_draw_string(CB_LPAD_X, CB_VERD_Y, TR(STR_CAB_LONG_2X), T->warn, T->panel, 2U);
      ili9341_fill_rect(8U, CB_RULE_Y, (uint16_t)(CB_LEFT_W - 16U), 1U, T->rule);
      ili9341_draw_string(CB_LPAD_X, CB_DLY_Y,  TR(STR_CAB_ALIAS1), T->warn,  T->panel, 1U);
      ili9341_draw_string(CB_LPAD_X, CB_HINT_Y, TR(STR_CAB_ALIAS2), T->muted, T->panel, 1U);
    }
    else
    {
      ili9341_draw_string(CB_LPAD_X, CB_VERD_Y, TR(STR_CAB_READY_2X), T->muted, T->panel, 2U);
      ili9341_fill_rect(8U, CB_RULE_Y, (uint16_t)(CB_LEFT_W - 16U), 1U, T->rule);
      ili9341_draw_string(CB_LPAD_X, CB_DLY_Y,  TR(STR_CAB_CONN1), T->text,  T->panel, 1U);
      ili9341_draw_string(CB_LPAD_X, CB_HINT_Y, TR(STR_CAB_CONN2), T->muted, T->panel, 1U);
    }
  }

  /* ---- Mitad derecha: VF + Extremo + 4 perdidas ---- */
  for (uint8_t r = 0U; r < 6U; r++)
  {
    uint16_t ry = (uint16_t)(CB_BODY_Y + r * CB_ROW_H);
    const char *lbl;
    if (r == 0U)      { lbl = TR(STR_CAB_LBL_VF); }
    else if (r == 1U) { lbl = TR(STR_CAB_LBL_FAR_END); }
    else              { lbl = TR(g_loss_label_ids[r - 2U]); }

    ili9341_draw_string(CB_RIGHT_X, (uint16_t)(ry + CB_ROW_LBL_OFF), lbl, T->muted, T->bg, 1U);
    ili9341_fill_rect((uint16_t)(CB_LEFT_W + 1U), (uint16_t)(ry + CB_ROW_H - 1U),
                      (uint16_t)(LCD_WIDTH - CB_LEFT_W - 1U), 1U, T->rule);
  }
  ili9341_draw_rect((uint16_t)(CB_LEFT_W + 2U), (uint16_t)(CB_BODY_Y + 1U),
                    (uint16_t)(LCD_WIDTH - CB_LEFT_W - 4U), (uint16_t)(CB_ROW_H - 2U), T->accent);

  /* Fila 0: Coax + VF */
  p = c_str(buf, 0U, sizeof(buf), g_cab_presets[g_preset_idx].name);
  p = c_str(buf, p, sizeof(buf), "  VF ");
  p = c_fixed(buf, p, sizeof(buf), cab_active_vf(), 2U);
  c_pad(buf, p, 20U);
  ili9341_draw_string(CB_RIGHT_X, (uint16_t)(CB_BODY_Y + CB_ROW_VAL_OFF), buf, T->accent_text, T->bg, 1U);

  /* Fila 1: Estado del extremo */
  const char *end_str = "---";
  uint16_t    end_col = T->muted;
  if (ok)          { end_str = shorted ? TR(STR_CAB_END_SHORT) : TR(STR_CAB_END_OPEN); end_col = shorted ? T->warn : T->good; }
  else if (loaded) { end_str = TR(STR_CAB_END_LOADED); end_col = T->warn; }
  else if (alias)  { end_str = TR(STR_CAB_END_ALIAS);  end_col = T->warn; }
  p = c_str(buf, 0U, sizeof(buf), end_str);
  c_pad(buf, p, 20U);
  ili9341_draw_string(CB_RIGHT_X, (uint16_t)(CB_BODY_Y + CB_ROW_H + CB_ROW_VAL_OFF), buf, end_col, T->bg, 1U);

  /* Filas 2..5: Perdida de ida (RL/2) en 14, 28, 146, 435 MHz */
  for (uint8_t k = 0U; k < CAB_LOSS_FREQS; k++)
  {
    uint16_t vy = (uint16_t)(CB_BODY_Y + (2U + k) * CB_ROW_H + CB_ROW_VAL_OFF);
    if (!loaded && g_loss_db[k] >= 0.0f)
    {
      p = c_fixed(buf, 0U, sizeof(buf), g_loss_db[k], 2U);
      p = c_str(buf, p, sizeof(buf), TR(STR_CAB_DB_ONEWAY));
      c_pad(buf, p, 20U);
      uint16_t lc = (g_loss_db[k] <= 1.5f) ? T->good : ((g_loss_db[k] <= 3.0f) ? T->text : T->warn);
      ili9341_draw_string(CB_RIGHT_X, vy, buf, lc, T->bg, 1U);
    }
    else
    {
      ili9341_draw_string(CB_RIGHT_X, vy, "---                 ", T->muted, T->bg, 1U);
    }
  }

  /* ---- Franja inferior de ayuda / estado ---- */
  ili9341_fill_rect(0U, CB_SEP_Y, LCD_WIDTH, 1U, T->border);
  if (g_no_cal_err || !g_has_cal)
  {
    ili9341_draw_string(CB_LPAD_X, CB_HELP1_Y, TR(STR_CAB_NOCAL1), T->warn,  T->bg, 1U);
    ili9341_draw_string(CB_LPAD_X, CB_HELP2_Y, TR(STR_CAB_NOCAL2), T->muted, T->bg, 1U);
  }
  else if (loaded)
  {
    ili9341_draw_string(CB_LPAD_X, CB_HELP1_Y, TR(STR_CAB_LOADED1), T->warn,  T->bg, 1U);
    ili9341_draw_string(CB_LPAD_X, CB_HELP2_Y, TR(STR_CAB_LOADED2), T->muted, T->bg, 1U);
  }
  else
  {
    ili9341_draw_string(CB_LPAD_X, CB_HELP1_Y, TR(STR_CAB_HELP1), T->para,  T->bg, 1U);
    ili9341_draw_string(CB_LPAD_X, CB_HELP2_Y, TR(STR_CAB_HELP2), T->muted, T->bg, 1U);
  }

  input_set_softkey_count(4U);
  ui_dt_soft_keys(" VF  ", TR(STR_SK_MEAS), g_use_feet ? "  m  " : " ft  ", TR(STR_SK_MENU), 1U);
}

/* ==================== Sub-pantalla Selector de VF / Ajuste fino ==================== */

static void cab_draw_vf_picker(void)
{
  const dt_theme_t *T = theme_current();
  const uint16_t ty_off = (uint16_t)((VF_ROW_H - 8U) / 2U);
  char buf[24];

  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_VF_PICKER), "VF", g_has_cal, 0U);

  for (uint8_t r = 0U; r < CAB_PRESET_COUNT; r++)
  {
    uint16_t y      = (uint16_t)(VF_LIST_Y + r * VF_ROW_H);
    uint8_t  is_sel = (r == g_vf_sel) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->panel : T->bg;

    ili9341_fill_rect(0U, y, LCD_WIDTH, (uint16_t)(VF_ROW_H - 1U), bg);
    ili9341_fill_rect(0U, (uint16_t)(y + VF_ROW_H - 1U), LCD_WIDTH, 1U, T->rule);
    if (is_sel)
    {
      ili9341_fill_rect(0U, y, 5U, (uint16_t)(VF_ROW_H - 1U), T->accent);
    }

    ili9341_draw_string(14U, (uint16_t)(y + ty_off), g_cab_presets[r].name,
                        is_sel ? T->accent_text : T->strong, bg, 1U);

    uint8_t vf_hh = (g_cab_presets[r].vf_hh != 0U) ? g_cab_presets[r].vf_hh : g_custom_vf_hh;
    uint32_t p = c_str(buf, 0U, sizeof(buf), "VF ");
    p = c_fixed(buf, p, sizeof(buf), (float)vf_hh * 0.01f, 2U);
    if (r == (CAB_PRESET_COUNT - 1U))
    {
      p = c_str(buf, p, sizeof(buf), "  [-/+]");
    }
    ili9341_draw_string(VF_VAL_X, (uint16_t)(y + ty_off), buf,
                        is_sel ? T->strong : T->muted, bg, 1U);
  }

  ili9341_draw_string(14U, VF_HELP_Y, TR(STR_CAB_VF_HELP), T->muted, T->bg, 1U);
  input_set_softkey_count(4U);
  if (g_vf_sel == (CAB_PRESET_COUNT - 1U))
  {
    ui_dt_soft_keys(" -01 ", " +01 ", " OK  ", TR(STR_SK_BACK), 2U);
  }
  else
  {
    ui_dt_soft_keys("  ^  ", "  v  ", " OK  ", TR(STR_SK_BACK), 2U);
  }
}

/* ==================== Medicion 1-puerto en ranuras Flash ==================== */

static void cab_sweep_slot(uint8_t slot, void (*delay_fn)(uint32_t),
                           uint32_t prog_off, uint32_t prog_tot, const char *prog_lbl,
                           cab_sweep_res_t *out_res, uint8_t update_losses)
{
  out_res->flags   = 0U;
  out_res->delay_s = 0.0f;

  uint32_t f_start = 0UL, f_stop = 0UL;
  const cal_osl_term_t *terms = flash_store_get_slot_terms(slot, &f_start, &f_stop);
  if (terms == 0 || f_stop <= f_start)
  {
    return;
  }

  const uint32_t n = CAL_OSL_MAX_POINTS;
  float prev = 0.0f, unw = 0.0f;
  float sx = 0.0f, sy = 0.0f, sxx = 0.0f, sxy = 0.0f;
  float mag_sum = 0.0f, maxstep = 0.0f;

  /* Acumuladores locales de |Gamma| alrededor de las 4 frecuencias de perdida */
  float   l_sum[CAB_LOSS_FREQS] = { 0.0f, 0.0f, 0.0f, 0.0f };
  uint8_t l_cnt[CAB_LOSS_FREQS] = { 0U, 0U, 0U, 0U };
  int32_t l_idx[CAB_LOSS_FREQS];

  for (uint8_t k = 0U; k < CAB_LOSS_FREQS; k++)
  {
    if (g_loss_hz[k] >= f_start && g_loss_hz[k] <= f_stop)
    {
      l_idx[k] = (int32_t)(((uint64_t)(g_loss_hz[k] - f_start) * (n - 1U) + (f_stop - f_start) / 2UL) /
                           (f_stop - f_start));
    }
    else
    {
      l_idx[k] = -100;
    }
  }

  for (uint32_t i = 0U; i < n; i++)
  {
    uint32_t freq_hz = f_start + (uint32_t)(((uint64_t)(f_stop - f_start) * i) / (n - 1U));
    (void)rf_rx_set_freq(freq_hz);
    delay_fn((i == 0U && rf_rx_is_adf_active()) ? 10U : (rf_rx_is_adf_active() ? 4U : 2U));

    rf_rx_s11_t s11;
    rf_rx_measure_s11(&s11, 2U);

    cal_cpx_t m_raw = { s11.re, s11.im };
    cal_cpx_t g     = cal_osl_apply_term(&terms[i], m_raw);

    float ph  = atan2f(g.im, g.re);
    float mag = sqrtf(g.re * g.re + g.im * g.im);
    if (i > 0U)
    {
      float d  = wrap_pi(ph - prev);
      float ad = (d < 0.0f) ? -d : d;
      if (ad > maxstep) { maxstep = ad; }
      unw += d;
    }
    else
    {
      unw = ph;
    }
    prev = ph;

    float xm = (float)freq_hz * 1e-6f;
    sx  += xm;
    sy  += unw;
    sxx += xm * xm;
    sxy += xm * unw;
    mag_sum += mag;

    if (update_losses)
    {
      for (uint8_t k = 0U; k < CAB_LOSS_FREQS; k++)
      {
        int32_t di = (int32_t)i - l_idx[k];
        if (di >= -2 && di <= 2)
        {
          l_sum[k] += mag;
          l_cnt[k]++;
        }
      }
    }

    if ((i & 3U) == 0U || i == (n - 1U))
    {
      cab_draw_progress(prog_off + i + 1U, prog_tot, prog_lbl);
    }
  }

  float mag_avg = mag_sum / (float)n;
  float den     = (float)n * sxx - sx * sx;
  if (den <= 1e-6f)
  {
    return;
  }

  float slope = ((float)n * sxy - sx * sy) / den; /* rad / MHz */
  float icpt  = (sy - slope * sx) / (float)n;     /* fase a 0 Hz */

  out_res->flags = CAB_FLAG_VALID;
  if (mag_avg < 0.30f)                  { out_res->flags |= CAB_FLAG_LOADED; }
  if (maxstep > (0.75f * CAB_PI_F))     { out_res->flags |= CAB_FLAG_ALIAS;  }
  float e = wrap_pi(icpt);
  if (e > (CAB_PI_F * 0.5f) || e < -(CAB_PI_F * 0.5f))
  {
    out_res->flags |= CAB_FLAG_SHORT;
  }

  out_res->delay_s = (-slope / CAB_TWO_PI_F) * 1e-6f;
  if (out_res->delay_s < 0.0f) { out_res->delay_s = 0.0f; }

  /* Perdida de ida RL/2 = -10 * log10(|Gamma|) si el extremo no esta cargado */
  if (update_losses && (out_res->flags & CAB_FLAG_LOADED) == 0U)
  {
    for (uint8_t k = 0U; k < CAB_LOSS_FREQS; k++)
    {
      if (l_cnt[k] > 0U)
      {
        float m = l_sum[k] / (float)l_cnt[k];
        if (m > 1.0f)   { m = 1.0f; }
        if (m < 1e-4f)  { m = 1e-4f; }
        float db = -10.0f * log10f(m);
        if (db < 0.0f) { db = 0.0f; }
        g_loss_db[k] = db;
      }
    }
  }
}

static void cab_run_measurement(void (*delay_fn)(uint32_t))
{
  /* Selecciona hasta 3 ranuras calibradas complementarias: HF (cables largos),
     VHF (cables cortos + 146 MHz) y UHF (435 MHz) */
  int8_t s_hf  = -1;
  int8_t s_vhf = -1;
  int8_t s_uhf = -1;
  int8_t s_any = -1;
  uint32_t best_hf_span = 0xFFFFFFFFUL;
  uint32_t best_vhf_span = 0xFFFFFFFFUL;
  uint32_t best_uhf_span = 0xFFFFFFFFUL;

  for (uint8_t s = 0U; s < FLASH_STORE_NUM_SLOTS; s++)
  {
    uint32_t fs = 0UL, fe = 0UL;
    if (!flash_store_get_slot_info(s, &fs, &fe))
    {
      continue;
    }
    uint32_t span = fe - fs;
    if (s_any < 0) { s_any = (int8_t)s; }

    if (fs <= 14000000UL && fe >= 28000000UL && span < best_hf_span)
    {
      s_hf = (int8_t)s;
      best_hf_span = span;
    }
    if (fs <= 146000000UL && fe >= 146000000UL && span < best_vhf_span)
    {
      s_vhf = (int8_t)s;
      best_vhf_span = span;
    }
    if (fs <= 435000000UL && fe >= 435000000UL && span < best_uhf_span)
    {
      s_uhf = (int8_t)s;
      best_uhf_span = span;
    }
  }

  /* Evita duplicar barridos sobre la misma ranura */
  if (s_vhf == s_hf) { s_vhf = -1; }
  if (s_uhf == s_hf || s_uhf == s_vhf) { s_uhf = -1; }

  /* Si ninguna ranura coincide con 14/146/435 pero existe alguna valida, usala */
  if (s_hf < 0 && s_vhf < 0 && s_uhf < 0)
  {
    s_hf = s_any;
  }

  g_res.flags   = 0U;
  g_res.delay_s = 0.0f;
  for (uint8_t k = 0U; k < CAB_LOSS_FREQS; k++) { g_loss_db[k] = -1.0f; }

  uint8_t sweeps = (uint8_t)((s_hf >= 0 ? 1U : 0U) + (s_vhf >= 0 ? 1U : 0U) + (s_uhf >= 0 ? 1U : 0U));
  if (sweeps == 0U)
  {
    g_no_cal_err = 1U;
    cab_draw_main();
    return;
  }

  g_no_cal_err = 0U;
  const dt_theme_t *T = theme_current();
  ili9341_fill_rect(0U, (uint16_t)(CB_SEP_Y + 1U), LCD_WIDTH,
                    (uint16_t)(DT_KEYS_Y - CB_SEP_Y - 2U), T->bg);

  uint32_t total_pts = (uint32_t)sweeps * CAL_OSL_MAX_POINTS;
  uint32_t done_pts  = 0U;

  cab_sweep_res_t r_hf  = { 0U, 0.0f };
  cab_sweep_res_t r_vhf = { 0U, 0.0f };
  cab_sweep_res_t r_uhf = { 0U, 0.0f };

  if (s_hf >= 0)
  {
    cab_sweep_slot((uint8_t)s_hf, delay_fn, done_pts, total_pts, TR(STR_CAB_PROG_HF), &r_hf, 1U);
    done_pts += CAL_OSL_MAX_POINTS;
  }
  if (s_vhf >= 0)
  {
    cab_sweep_slot((uint8_t)s_vhf, delay_fn, done_pts, total_pts, TR(STR_CAB_PROG_VHF), &r_vhf, 1U);
    done_pts += CAL_OSL_MAX_POINTS;
  }
  if (s_uhf >= 0)
  {
    cab_sweep_slot((uint8_t)s_uhf, delay_fn, done_pts, total_pts, TR(STR_CAB_PROG_UHF), &r_uhf, 1U);
    done_pts += CAL_OSL_MAX_POINTS;
  }

  /* Seleccion inteligente igual que dt_cable_measure():
     cables cortos (< 12 m): VHF tiene mayor giro de fase -> mas precision;
     cables largos: HF evita aliasing de fase. */
  uint8_t hf_ok  = ((r_hf.flags  & CAB_FLAG_VALID) != 0U && (r_hf.flags  & CAB_FLAG_ALIAS) == 0U) ? 1U : 0U;
  uint8_t vhf_ok = ((r_vhf.flags & CAB_FLAG_VALID) != 0U && (r_vhf.flags & CAB_FLAG_ALIAS) == 0U) ? 1U : 0U;
  uint8_t uhf_ok = ((r_uhf.flags & CAB_FLAG_VALID) != 0U && (r_uhf.flags & CAB_FLAG_ALIAS) == 0U) ? 1U : 0U;
  float   len_hf = CAB_C_MPS * 0.66f * r_hf.delay_s * 0.5f;

  if (vhf_ok && (!hf_ok || len_hf < 12.0f)) { g_res = r_vhf; }
  else if (hf_ok)                           { g_res = r_hf;  }
  else if (uhf_ok)                          { g_res = r_uhf; }
  else if (r_hf.flags  != 0U)               { g_res = r_hf;  }
  else if (r_vhf.flags != 0U)               { g_res = r_vhf; }
  else                                      { g_res = r_uhf; }

  cab_draw_main();
}

/* ==================== API publica ==================== */

void cable_check_set_custom_vf(uint8_t vf_hundredths)
{
  if (vf_hundredths < 50U) { vf_hundredths = 50U; }
  if (vf_hundredths > 99U) { vf_hundredths = 99U; }
  g_custom_vf_hh = vf_hundredths;
  g_preset_idx   = (uint8_t)(CAB_PRESET_COUNT - 1U); /* Manual */
}

void cable_check_enter(uint32_t now_ms)
{
  g_in_vf_picker = 0U;
  g_no_cal_err   = 0U;
  input_set_drag_mode(0U);
  input_set_softkey_count(4U);
  input_screen_lockout(now_ms, 220U);
  cab_draw_main();
}

cable_act_t cable_check_handle(input_event_t ev, uint32_t now_ms, void (*delay_fn)(uint32_t))
{
  /* ---------- 1. Sub-pantalla selector de VF ---------- */
  if (g_in_vf_picker != 0U)
  {
    if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
    {
      g_in_vf_picker = 0U;
      input_screen_lockout(now_ms, 220U);
      cab_draw_main();
      return CABLE_ACT_NONE;
    }

    if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
    {
      g_preset_idx   = g_vf_sel;
      g_in_vf_picker = 0U;
      input_screen_lockout(now_ms, 220U);
      cab_draw_main();
      return CABLE_ACT_NONE;
    }

    /* En fila Manual, softkeys 0/1 ajustan VF en +/-0.01; botones L/R navegan lista */
    if (g_vf_sel == (CAB_PRESET_COUNT - 1U) && ev.type == IN_SOFTKEY && ev.key_idx == 0U)
    {
      if (g_custom_vf_hh > 50U) { g_custom_vf_hh--; }
      cab_draw_vf_picker();
      return CABLE_ACT_NONE;
    }
    if (g_vf_sel == (CAB_PRESET_COUNT - 1U) && ev.type == IN_SOFTKEY && ev.key_idx == 1U)
    {
      if (g_custom_vf_hh < 99U) { g_custom_vf_hh++; }
      cab_draw_vf_picker();
      return CABLE_ACT_NONE;
    }

    if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
    {
      g_vf_sel = (g_vf_sel == 0U) ? (uint8_t)(CAB_PRESET_COUNT - 1U) : (uint8_t)(g_vf_sel - 1U);
      cab_draw_vf_picker();
      return CABLE_ACT_NONE;
    }
    if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
    {
      g_vf_sel = (uint8_t)((g_vf_sel + 1U) % CAB_PRESET_COUNT);
      cab_draw_vf_picker();
      return CABLE_ACT_NONE;
    }

    if (ev.type == IN_TAP)
    {
      if (ev.y >= VF_LIST_Y && ev.y < (uint16_t)(VF_LIST_Y + CAB_PRESET_COUNT * VF_ROW_H))
      {
        uint8_t row = (uint8_t)((ev.y - VF_LIST_Y) / VF_ROW_H);
        if (row == (CAB_PRESET_COUNT - 1U))
        {
          if (g_vf_sel == row)
          {
            /* Toque en mitad izquierda/derecha de Manual ajusta -/+0.01 */
            if (ev.x < VF_SPLIT_X && g_custom_vf_hh > 50U)      { g_custom_vf_hh--; }
            else if (ev.x >= VF_SPLIT_X && g_custom_vf_hh < 99U){ g_custom_vf_hh++; }
          }
          g_vf_sel = row;
          cab_draw_vf_picker();
        }
        else
        {
          g_preset_idx   = row;
          g_in_vf_picker = 0U;
          input_screen_lockout(now_ms, 220U);
          cab_draw_main();
        }
      }
    }
    return CABLE_ACT_NONE;
  }

  /* ---------- 2. Pantalla principal 06 Cable ---------- */
  if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
  {
    return CABLE_ACT_EXIT_MENU;
  }

  if (ev.type == IN_SOFTKEY && ev.key_idx == 0U)
  {
    g_vf_sel       = g_preset_idx;
    g_in_vf_picker = 1U;
    input_screen_lockout(now_ms, 220U);
    cab_draw_vf_picker();
    return CABLE_ACT_NONE;
  }

  if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
  {
    cab_run_measurement(delay_fn);
    input_screen_lockout(now_ms, 220U);
    return CABLE_ACT_NONE;
  }

  if (ev.type == IN_SOFTKEY && ev.key_idx == 2U)
  {
    g_use_feet = (uint8_t)(!g_use_feet);
    cab_draw_main();
    return CABLE_ACT_NONE;
  }

  /* LEFT / RIGHT en pantalla principal ajustan rapido el preset VF (o +/-0.01 si esta en Manual) */
  if (ev.type == IN_PREV)
  {
    if (g_preset_idx == (CAB_PRESET_COUNT - 1U))
    {
      uint8_t step = (ev.repeat > 0U) ? ev.repeat : 1U;
      g_custom_vf_hh = (g_custom_vf_hh > (uint8_t)(50U + step)) ? (uint8_t)(g_custom_vf_hh - step) : 50U;
    }
    else
    {
      g_preset_idx = (g_preset_idx == 0U) ? (uint8_t)(CAB_PRESET_COUNT - 1U) : (uint8_t)(g_preset_idx - 1U);
    }
    cab_draw_main();
    return CABLE_ACT_NONE;
  }
  if (ev.type == IN_NEXT)
  {
    if (g_preset_idx == (CAB_PRESET_COUNT - 1U))
    {
      uint8_t step = (ev.repeat > 0U) ? ev.repeat : 1U;
      g_custom_vf_hh = ((uint16_t)g_custom_vf_hh + step < 99U) ? (uint8_t)(g_custom_vf_hh + step) : 99U;
    }
    else
    {
      g_preset_idx = (uint8_t)((g_preset_idx + 1U) % CAB_PRESET_COUNT);
    }
    cab_draw_main();
    return CABLE_ACT_NONE;
  }

  if (ev.type == IN_TAP)
  {
    /* Tocar fila COAX/VF abre el selector */
    if (ev.x > CB_LEFT_W && ev.y >= CB_BODY_Y && ev.y < (uint16_t)(CB_BODY_Y + CB_ROW_H))
    {
      g_vf_sel       = g_preset_idx;
      g_in_vf_picker = 1U;
      input_screen_lockout(now_ms, 220U);
      cab_draw_vf_picker();
      return CABLE_ACT_NONE;
    }
    /* Tocar mitad izquierda alterna m / ft */
    if (ev.x <= CB_LEFT_W && ev.y >= 20U && ev.y < 164U)
    {
      g_use_feet = (uint8_t)(!g_use_feet);
      cab_draw_main();
      return CABLE_ACT_NONE;
    }
  }

  return CABLE_ACT_NONE;
}
