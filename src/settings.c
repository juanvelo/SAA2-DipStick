/**
  * @file     settings.c
  * @brief    Persistencia de ajustes en pagina Flash 0x0803F000 (2 KB, CRC32) y
  *           renderizador/controlador de la pantalla 08 Settings / Ajustes + About.
  */

#include "settings.h"
#include "lang.h"
#include "themes.h"
#include "bands.h"
#include "cal_osl.h"
#include "ui_menu.h"
#include "ili9341.h"
#include "at32f403a_407.h"
#include <stddef.h>
#include <string.h>

typedef struct __attribute__((aligned(4)))
{
  uint32_t magic;
  uint32_t version;
  uint8_t  theme_id;
  uint8_t  itu_region;
  uint8_t  ref_z0;
  uint8_t  invert_lr;
  uint32_t crc32;
} app_settings_v1_t;

_Static_assert((sizeof(app_settings_t) % 4U) == 0U, "app_settings_t debe ser multiplo de 4 bytes");
_Static_assert(sizeof(app_settings_t) <= 2048U,     "app_settings_t excede 1 sector de 2 KB");

static app_settings_t g_cfg;
static uint8_t        g_sel_row      = 0U;
static uint8_t        g_in_about     = 0U;
static int8_t         g_save_status  = 0; /* 0 = neutro, 1 = guardado OK, -1 = error Flash */

/* CRC32 IEEE 802.3 (mismo polinomio que flash_store.c, 0 bytes de RAM) */
static uint32_t cfg_crc32_bytes(const void *ptr, uint32_t len)
{
  const uint8_t *data = (const uint8_t *)ptr;
  uint32_t crc = 0xFFFFFFFFUL;
  for (uint32_t i = 0U; i < len; i++)
  {
    crc ^= (uint32_t)data[i];
    for (uint8_t b = 0U; b < 8U; b++)
    {
      if ((crc & 1U) != 0U) { crc = (crc >> 1) ^ 0xEDB88320UL; }
      else                  { crc >>= 1; }
    }
  }
  return crc ^ 0xFFFFFFFFUL;
}

static uint32_t cfg_crc32(const app_settings_t *cfg)
{
  return cfg_crc32_bytes(cfg, (uint32_t)offsetof(app_settings_t, crc32));
}

static void settings_apply_runtime(void)
{
  lang_set((LangId)g_cfg.language);
  theme_set(g_cfg.theme_id);
  bands_set_itu(g_cfg.itu_region);
  cal_set_ref_z0(g_cfg.ref_z0);
  input_set_invert_lr(g_cfg.invert_lr);
}

static void settings_load_defaults(void)
{
  memset(&g_cfg, 0, sizeof(g_cfg));
  g_cfg.magic      = SETTINGS_MAGIC;
  g_cfg.version    = SETTINGS_VERSION;
  g_cfg.theme_id   = THEME_DT;
  g_cfg.itu_region = ITU_R2;
  g_cfg.ref_z0     = 50U;
  g_cfg.invert_lr  = 0U;
  g_cfg.language   = (uint8_t)LANG_EN;
  g_cfg.crc32      = cfg_crc32(&g_cfg);
}

static uint8_t settings_save_flash(void)
{
  g_cfg.magic       = SETTINGS_MAGIC;
  g_cfg.version     = SETTINGS_VERSION;
  g_cfg.reserved[0] = 0U;
  g_cfg.reserved[1] = 0U;
  g_cfg.reserved[2] = 0U;
  g_cfg.crc32       = cfg_crc32(&g_cfg);

  dma_channel_enable(DMA1_CHANNEL1, FALSE);
  __disable_irq();

  flash_unlock();
  flash_flag_clear(FLASH_ODF_FLAG | FLASH_PRGMERR_FLAG | FLASH_EPPERR_FLAG);

  flash_status_type st = flash_sector_erase(SETTINGS_FLASH_ADDR);
  if (st == FLASH_OPERATE_DONE)
  {
    const uint8_t *src = (const uint8_t *)&g_cfg;
    for (uint32_t off = 0U; off < sizeof(app_settings_t); off += 4U)
    {
      uint32_t word = 0U;
      memcpy(&word, src + off, sizeof(word));
      st = flash_word_program(SETTINGS_FLASH_ADDR + off, word);
      if (st != FLASH_OPERATE_DONE)
      {
        break;
      }
    }
  }

  flash_lock();
  __DSB();
  __ISB();
  __enable_irq();

  if (st != FLASH_OPERATE_DONE)
  {
    return 0U;
  }

  const app_settings_t *rec = (const app_settings_t *)SETTINGS_FLASH_ADDR;
  if (memcmp(rec, &g_cfg, sizeof(app_settings_t)) != 0)
  {
    return 0U;
  }
  return (cfg_crc32(rec) == rec->crc32) ? 1U : 0U;
}

void settings_init(void)
{
  const app_settings_t    *rec   = (const app_settings_t *)SETTINGS_FLASH_ADDR;
  const app_settings_v1_t *rec1  = (const app_settings_v1_t *)SETTINGS_FLASH_ADDR;

  if (rec->magic   == SETTINGS_MAGIC   &&
      rec->version == SETTINGS_VERSION &&
      rec->theme_id < DT_THEME_COUNT   &&
      (rec->itu_region >= ITU_R1 && rec->itu_region <= ITU_R3) &&
      (rec->ref_z0 == 50U || rec->ref_z0 == 75U) &&
      rec->invert_lr <= 1U &&
      rec->language < (uint8_t)LANG_COUNT &&
      cfg_crc32(rec) == rec->crc32)
  {
    memcpy(&g_cfg, rec, sizeof(app_settings_t));
  }
  else if (rec1->magic   == SETTINGS_MAGIC &&
           rec1->version == 1UL            &&
           rec1->theme_id < DT_THEME_COUNT &&
           (rec1->itu_region >= ITU_R1 && rec1->itu_region <= ITU_R3) &&
           (rec1->ref_z0 == 50U || rec1->ref_z0 == 75U) &&
           rec1->invert_lr <= 1U &&
           cfg_crc32_bytes(rec1, (uint32_t)offsetof(app_settings_v1_t, crc32)) == rec1->crc32)
  {
    /* Migracion desde v1: conserva ajustes previos y activa ingles por defecto */
    settings_load_defaults();
    g_cfg.theme_id   = rec1->theme_id;
    g_cfg.itu_region = rec1->itu_region;
    g_cfg.ref_z0     = rec1->ref_z0;
    g_cfg.invert_lr  = rec1->invert_lr;
    g_cfg.language   = (uint8_t)LANG_EN;
    g_cfg.crc32      = cfg_crc32(&g_cfg);
  }
  else
  {
    settings_load_defaults();
  }
  settings_apply_runtime();
}

const app_settings_t *settings_get(void)
{
  return &g_cfg;
}

/* ==================== Dibujo de 08 Settings y About (320x240 / 480x320) ==================== */

#ifdef TARGET_SAA2N
#define SET_LIST_Y      28U
#define SET_ROW_H       36U
#define SET_NOTE1_Y     252U
#define SET_NOTE2_Y     268U
#else
#define SET_LIST_Y      22U
#define SET_ROW_H       26U
#define SET_NOTE1_Y     183U
#define SET_NOTE2_Y     197U
#endif

static uint16_t s_strlen(const char *s)
{
  uint16_t n = 0U;
  while (s[n] != '\0') { n++; }
  return n;
}

static void settings_draw_list(uint8_t band_idx, uint8_t cal_ok)
{
  static const StrId label_ids[SETTINGS_ROW_COUNT] = {
    STR_SET_LANG,
    STR_SET_THEME,
    STR_SET_ITU,
    STR_SET_REF,
    STR_SET_LR,
    STR_SET_ABOUT
  };

  const dt_theme_t *T = theme_current();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_SETTINGS), bands_name(band_idx), cal_ok, 0U);

  const char *vals[SETTINGS_ROW_COUNT];
  vals[0] = TR(STR_LANG_NAME);
  vals[1] = theme_name(g_cfg.theme_id);
  vals[2] = bands_itu_name(g_cfg.itu_region);
  vals[3] = (g_cfg.ref_z0 == 75U) ? "75 Ohm" : "50 Ohm";
  vals[4] = (g_cfg.invert_lr != 0U) ? TR(STR_VAL_INVERTED) : TR(STR_VAL_NORMAL);
  vals[5] = TR(STR_VAL_VIEW_INFO);

  const uint16_t ty_off = (uint16_t)((SET_ROW_H - 8U) / 2U);
  for (uint8_t r = 0U; r < SETTINGS_ROW_COUNT; r++)
  {
    uint16_t y      = (uint16_t)(SET_LIST_Y + r * SET_ROW_H);
    uint8_t  is_sel = (r == g_sel_row) ? 1U : 0U;
    uint16_t bg     = is_sel ? T->panel : T->bg;

    ili9341_fill_rect(0U, y, LCD_WIDTH, (uint16_t)(SET_ROW_H - 1U), bg);
    ili9341_fill_rect(0U, (uint16_t)(y + SET_ROW_H - 1U), LCD_WIDTH, 1U, T->rule);
    if (is_sel)
    {
      ili9341_fill_rect(0U, y, 5U, (uint16_t)(SET_ROW_H - 1U), T->accent);
    }

    ili9341_draw_string(14U, (uint16_t)(y + ty_off), TR(label_ids[r]),
                        is_sel ? T->strong : T->text, bg, 1U);

    uint16_t vw = (uint16_t)(s_strlen(vals[r]) * 8U);
    uint16_t vx = (uint16_t)(LCD_WIDTH - 14U - vw);
    uint16_t vc = (r == 5U) ? T->muted : (is_sel ? T->accent_text : T->strong);
    ili9341_draw_string(vx, (uint16_t)(y + ty_off), vals[r], vc, bg, 1U);
  }

  /* Nota inferior contextual */
  if (g_save_status > 0)
  {
    ili9341_draw_string(14U, SET_NOTE1_Y, TR(STR_SET_SAVED), T->good, T->bg, 1U);
  }
  else if (g_save_status < 0)
  {
    ili9341_draw_string(14U, SET_NOTE1_Y, TR(STR_SET_SAVE_ERR), T->warn, T->bg, 1U);
  }
  else
  {
    ili9341_draw_string(14U, SET_NOTE1_Y, TR(STR_SET_HINT), T->muted, T->bg, 1U);
  }
  ili9341_draw_string(14U, SET_NOTE2_Y, TR(STR_SET_CAL_NOTE), T->muted, T->bg, 1U);

  ui_dt_soft_keys("  ^  ", "  v  ", TR(STR_SK_CHANGE), TR(STR_SK_MENU), 2U);
}

static void settings_draw_about(uint8_t band_idx, uint8_t cal_ok)
{
  const dt_theme_t *T = theme_current();
  ili9341_fill_screen(T->bg);
  ui_dt_status_bar(TR(STR_HDR_ABOUT), bands_name(band_idx), cal_ok, 0U);

#ifdef TARGET_SAA2N
  /* Insignia DT + titulo (480x320) */
  ili9341_fill_rect(18U, 34U, 54U, 58U, T->accent);
  ili9341_draw_string(29U, 55U, "DT", T->on_accent, T->accent, 2U);

  ili9341_draw_string(86U, 32U, "SAA2-DipStick",           T->strong,      T->bg, 2U);
  ili9341_draw_string(86U, 56U, TR(STR_ABT_VERSION),       T->accent_text, T->bg, 1U);
  ili9341_draw_string(86U, 70U, TR(STR_ABT_AUTHOR),        T->strong,      T->bg, 1U);
  ili9341_draw_string(86U, 84U, "Zeenko SAA-2N AT32F403A", T->muted,       T->bg, 1U);

  ili9341_fill_rect(16U, 104U, (uint16_t)(LCD_WIDTH - 32U), 1U, T->border);

  ili9341_draw_string(18U, 116U, TR(STR_ABT_GPL),       T->text, T->bg, 1U);
  ili9341_draw_string(18U, 134U, TR(STR_ABT_BASED1),    T->para, T->bg, 1U);
  ili9341_draw_string(18U, 148U, TR(STR_ABT_BASED2),    T->para, T->bg, 1U);
  ili9341_draw_string(18U, 162U, "(edy555 / DiSlord).", T->para, T->bg, 1U);

  ili9341_fill_rect(16U, 180U, (uint16_t)(LCD_WIDTH - 32U), 1U, T->rule);

  ili9341_draw_string(18U, 192U, TR(STR_ABT_DRIVERS),                   T->muted, T->bg, 1U);
  ili9341_draw_string(18U, 208U, "Si5351A (<140M) + ADF4350 (140M-3G)", T->text,  T->bg, 1U);
  ili9341_draw_string(18U, 224U, TR(STR_ABT_STORAGE),                   T->muted, T->bg, 1U);

  ili9341_fill_rect(16U, 244U, (uint16_t)(LCD_WIDTH - 32U), 1U, T->rule);
  const char *url = TR(STR_ABT_URL);
  uint16_t uw = (uint16_t)(s_strlen(url) * 8U);
  ili9341_draw_string((uint16_t)((LCD_WIDTH - uw) / 2U), 258U, url, T->accent_text, T->bg, 1U);
#else
  /* Insignia DT + titulo (320x240) */
  ili9341_fill_rect(14U, 26U, 44U, 48U, T->accent);
  ili9341_draw_string(20U, 42U, "DT", T->on_accent, T->accent, 2U);

  ili9341_draw_string(70U, 24U, "SAA2-DipStick",          T->strong,      T->bg, 2U);
  ili9341_draw_string(70U, 44U, TR(STR_ABT_VERSION),      T->accent_text, T->bg, 1U);
  ili9341_draw_string(70U, 56U, TR(STR_ABT_AUTHOR),       T->strong,      T->bg, 1U);
  ili9341_draw_string(70U, 68U, "Zeenko SAA-2 AT32F403A", T->muted,       T->bg, 1U);

  ili9341_fill_rect(12U, 82U, 296U, 1U, T->border);

  ili9341_draw_string(14U,  90U, TR(STR_ABT_GPL),       T->text, T->bg, 1U);
  ili9341_draw_string(14U, 104U, TR(STR_ABT_BASED1),    T->para, T->bg, 1U);
  ili9341_draw_string(14U, 116U, TR(STR_ABT_BASED2),    T->para, T->bg, 1U);
  ili9341_draw_string(14U, 128U, "(edy555 / DiSlord).", T->para, T->bg, 1U);

  ili9341_fill_rect(12U, 142U, 296U, 1U, T->rule);

  ili9341_draw_string(14U, 150U, TR(STR_ABT_DRIVERS),                   T->muted, T->bg, 1U);
  ili9341_draw_string(14U, 162U, "Si5351A (<140M) + ADF4350 (140M-3G)", T->text,  T->bg, 1U);
  ili9341_draw_string(14U, 174U, TR(STR_ABT_STORAGE),                   T->muted, T->bg, 1U);

  ili9341_fill_rect(12U, 188U, 296U, 1U, T->rule);
  ili9341_draw_string(28U, 196U, TR(STR_ABT_URL), T->accent_text, T->bg, 1U);
#endif

  ui_dt_soft_keys("     ", "     ", "     ", TR(STR_SK_BACK), 3U);
}

void settings_screen_enter(uint8_t band_idx, uint8_t cal_ok)
{
  g_sel_row     = 0U;
  g_in_about    = 0U;
  g_save_status = 0;
  settings_draw_list(band_idx, cal_ok);
}

static settings_act_t settings_activate_row(uint8_t row, uint8_t band_idx, uint8_t cal_ok)
{
  settings_act_t act = SETTINGS_ACT_NONE;

  if (row == 5U)
  {
    g_in_about = 1U;
    settings_draw_about(band_idx, cal_ok);
    return SETTINGS_ACT_NONE;
  }

  switch (row)
  {
    case 0U:
      g_cfg.language = (g_cfg.language == (uint8_t)LANG_EN) ? (uint8_t)LANG_ES : (uint8_t)LANG_EN;
      break;
    case 1U:
      g_cfg.theme_id = (uint8_t)((g_cfg.theme_id + 1U) % DT_THEME_COUNT);
      break;
    case 2U:
      g_cfg.itu_region = (g_cfg.itu_region >= ITU_R3) ? ITU_R1 : (uint8_t)(g_cfg.itu_region + 1U);
      act = SETTINGS_ACT_ITU_CHANGED;
      break;
    case 3U:
      g_cfg.ref_z0 = (g_cfg.ref_z0 == 50U) ? 75U : 50U;
      break;
    case 4U:
      g_cfg.invert_lr = (uint8_t)(!g_cfg.invert_lr);
      break;
    default:
      break;
  }

  settings_apply_runtime();
  g_save_status = settings_save_flash() ? 1 : -1;
  settings_draw_list(band_idx, cal_ok);
  return act;
}

settings_act_t settings_screen_handle(input_event_t ev, uint8_t band_idx, uint8_t cal_ok)
{
  if (g_in_about != 0U)
  {
    if (ev.type == IN_BACK || ev.type == IN_CLICK ||
        (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
    {
      g_in_about = 0U;
      settings_draw_list(band_idx, cal_ok);
    }
    return SETTINGS_ACT_NONE;
  }

  if (ev.type == IN_BACK || (ev.type == IN_SOFTKEY && ev.key_idx == 3U))
  {
    return SETTINGS_ACT_EXIT_MENU;
  }

  if (ev.type == IN_PREV || (ev.type == IN_SOFTKEY && ev.key_idx == 0U))
  {
    g_sel_row = (g_sel_row == 0U) ? (uint8_t)(SETTINGS_ROW_COUNT - 1U) : (uint8_t)(g_sel_row - 1U);
    settings_draw_list(band_idx, cal_ok);
    return SETTINGS_ACT_NONE;
  }

  if (ev.type == IN_NEXT || (ev.type == IN_SOFTKEY && ev.key_idx == 1U))
  {
    g_sel_row = (uint8_t)((g_sel_row + 1U) % SETTINGS_ROW_COUNT);
    settings_draw_list(band_idx, cal_ok);
    return SETTINGS_ACT_NONE;
  }

  if (ev.type == IN_CLICK || (ev.type == IN_SOFTKEY && ev.key_idx == 2U))
  {
    return settings_activate_row(g_sel_row, band_idx, cal_ok);
  }

  if (ev.type == IN_TAP)
  {
    if (ev.y >= SET_LIST_Y && ev.y < (uint16_t)(SET_LIST_Y + SETTINGS_ROW_COUNT * SET_ROW_H))
    {
      uint8_t row = (uint8_t)((ev.y - SET_LIST_Y) / SET_ROW_H);
      g_sel_row = row;
      return settings_activate_row(row, band_idx, cal_ok);
    }
  }

  return SETTINGS_ACT_NONE;
}
