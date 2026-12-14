/**
  * @file     bands.c
  * @brief    Tablas oficiales de DipStick (dt_bands[24], dt_edge_ov[], dt_mode_hz[3][24][5])
  *           en Flash (.rodata) y seleccion/interpolacion automatica de calibracion OSL.
  */

#include "bands.h"
#include "lang.h"
#include "cal_osl.h"
#include "flash_store.h"

/* 24 bandas exactas de dt_analyzer.c (seccion 16.2 del manual DT-1.13, base Region 2 UIT) */
static const band_base_t g_dt_bands[BAND_COUNT] = {
  /* Categoria 0: HF (0..9) */
  { "160m",      1800000UL,    2000000UL, BAND_CAT_HF,      0U },
  { "80m",       3500000UL,    4000000UL, BAND_CAT_HF,      0U },
  { "60m",       5330500UL,    5406500UL, BAND_CAT_HF,      0U },
  { "40m",       7000000UL,    7300000UL, BAND_CAT_HF,      0U },
  { "30m",      10100000UL,   10150000UL, BAND_CAT_HF,      0U },
  { "20m",      14000000UL,   14350000UL, BAND_CAT_HF,      0U },
  { "17m",      18068000UL,   18168000UL, BAND_CAT_HF,      0U },
  { "15m",      21000000UL,   21450000UL, BAND_CAT_HF,      0U },
  { "12m",      24890000UL,   24990000UL, BAND_CAT_HF,      0U },
  { "10m",      28000000UL,   29700000UL, BAND_CAT_HF,      0U },

  /* Categoria 1: VHF/UHF (10..15) */
  { "6m",       50000000UL,   54000000UL, BAND_CAT_VHF_UHF, 1U },
  { "2m",      144000000UL,  148000000UL, BAND_CAT_VHF_UHF, 2U },
  { "1.25m",   222000000UL,  225000000UL, BAND_CAT_VHF_UHF, 2U },
  { "70cm",    420000000UL,  450000000UL, BAND_CAT_VHF_UHF, 3U },
  { "33cm",    902000000UL,  928000000UL, BAND_CAT_VHF_UHF, 4U },
  { "23cm",   1240000000UL, 1300000000UL, BAND_CAT_VHF_UHF, 4U },

  /* Categoria 2: LoRa / ISM (16..18) */
  { "LoRa 433", 433050000UL, 434790000UL, BAND_CAT_LORA,    3U },
  { "LoRa 868", 863000000UL, 870000000UL, BAND_CAT_LORA,    4U },
  { "LoRa 915", 902000000UL, 928000000UL, BAND_CAT_LORA,    4U },

  /* Categoria 3: Otros servicios (19..23) */
  { "Aerea",   118000000UL,  137000000UL, BAND_CAT_OTHER,   1U },
  { "MURS",    151820000UL,  154600000UL, BAND_CAT_OTHER,   2U },
  { "Marina",  156000000UL,  162025000UL, BAND_CAT_OTHER,   2U },
  { "GMRS/FRS",462550000UL,  467725000UL, BAND_CAT_OTHER,   3U },
  { "CB",       26965000UL,   27405000UL, BAND_CAT_OTHER,   0U }
};

/* Sobrescritura de bordes para Region 1 y Region 3 (identico a dt_edge_ov[] en dt_analyzer.c) */
typedef struct
{
  uint8_t  band;
  uint8_t  region;
  uint32_t lo;
  uint32_t hi;
} band_edge_ov_t;

static const band_edge_ov_t g_dt_edge_ov[] = {
  {  0U, ITU_R1,   1810000UL,   2000000UL }, /* 160m */
  {  1U, ITU_R1,   3500000UL,   3800000UL }, /* 80m  */
  {  2U, ITU_R1,   5258500UL,   5406500UL }, /* 60m  */
  {  3U, ITU_R1,   7000000UL,   7200000UL }, /* 40m  */
  { 10U, ITU_R1,  50000000UL,  52000000UL }, /* 6m   */
  { 11U, ITU_R1, 144000000UL, 146000000UL }, /* 2m   */
  { 13U, ITU_R1, 430000000UL, 440000000UL }, /* 70cm */
  {  1U, ITU_R3,   3500000UL,   3900000UL }, /* 80m  */
  {  3U, ITU_R3,   7000000UL,   7200000UL }, /* 40m  */
  { 13U, ITU_R3, 420000000UL, 440000000UL }  /* 70cm */
};

/* Objetivos por modo operativo y Region UIT (exacto de dt_mode_hz[3][24][5] en Flash) */
static const uint32_t g_dt_mode_hz[3][BAND_COUNT][BAND_MODE_COUNT - 1U] = {
  { /* Region 1 (Europa / Africa) */
    /*             CW          DIGITAL       SSB           AM           FM */
    /* 160m  */ {   1824000UL,   1839000UL,   1921500UL,   1855000UL,          0UL },
    /* 80m   */ {   3535000UL,   3585000UL,   3700000UL,         0UL,          0UL },
    /* 60m   */ {   5360500UL,   5360500UL,   5359000UL,         0UL,          0UL },
    /* 40m   */ {   7020000UL,   7074000UL,   7125000UL,         0UL,          0UL },
    /* 30m   */ {  10115000UL,  10140000UL,         0UL,         0UL,          0UL },
    /* 20m   */ {  14035000UL,  14084500UL,  14231000UL,  14286000UL,          0UL },
    /* 17m   */ {  18084000UL,  18105000UL,  18139000UL,         0UL,          0UL },
    /* 15m   */ {  21035000UL,  21090000UL,  21300500UL,         0UL,          0UL },
    /* 12m   */ {  24905000UL,  24925000UL,  24960000UL,         0UL,          0UL },
    /* 10m   */ {  28035000UL,  28110000UL,  28660000UL,  29100000UL,   29600000UL },
    /* 6m    */ {  50050000UL,  50300000UL,  50200000UL,         0UL,   51510000UL },
    /* 2m    */ { 144075000UL, 144900000UL, 144300000UL,         0UL,  145500000UL },
    /* 1.25m */ { 222075000UL, 223580000UL, 222100000UL,         0UL,  223500000UL },
    /* 70cm  */ { 432085000UL,         0UL, 432200000UL,         0UL,  433500000UL },
    /* 33cm  */ { 902100000UL,         0UL, 902100000UL,         0UL,  927500000UL },
    /* 23cm  */ {1296100000UL,         0UL,1296100000UL,         0UL, 1294500000UL },
    /* LoRa433*/{         0UL, 433920000UL,         0UL,         0UL,          0UL },
    /* LoRa868*/{         0UL, 866500000UL,         0UL,         0UL,          0UL },
    /* LoRa915*/{         0UL, 915000000UL,         0UL,         0UL,          0UL },
    /* Air   */ {         0UL,         0UL,         0UL, 127500000UL,          0UL },
    /* MURS  */ {         0UL,         0UL,         0UL,         0UL,  153210000UL },
    /* Marine*/ {         0UL,         0UL,         0UL,         0UL,  159012500UL },
    /* GMRS  */ {         0UL,         0UL,         0UL,         0UL,  465137500UL },
    /* CB    */ {         0UL,         0UL,  27385000UL,  27185000UL,          0UL }
  },
  { /* Region 2 (Americas) */
    /* 160m  */ {   1821500UL,   1805000UL,   1921500UL,   1885000UL,          0UL },
    /* 80m   */ {   3535000UL,   3585000UL,   3800000UL,   3885000UL,          0UL },
    /* 60m   */ {   5360500UL,   5360500UL,   5359000UL,         0UL,          0UL },
    /* 40m   */ {   7035000UL,   7097500UL,   7212500UL,   7290000UL,          0UL },
    /* 30m   */ {  10115000UL,  10140000UL,         0UL,         0UL,          0UL },
    /* 20m   */ {  14035000UL,  14082500UL,  14250000UL,  14286000UL,          0UL },
    /* 17m   */ {  18084000UL,  18105000UL,  18139000UL,         0UL,          0UL },
    /* 15m   */ {  21035000UL,  21090000UL,  21325000UL,         0UL,          0UL },
    /* 12m   */ {  24905000UL,  24925000UL,  24960000UL,         0UL,          0UL },
    /* 10m   */ {  28035000UL,  28110000UL,  28650000UL,  29100000UL,   29600000UL },
    /* 6m    */ {  50050000UL,  50700000UL,  50200000UL,         0UL,   52525000UL },
    /* 2m    */ { 144050000UL, 145000000UL, 144200000UL,         0UL,  146520000UL },
    /* 1.25m */ { 222075000UL, 223580000UL, 222100000UL,         0UL,  223500000UL },
    /* 70cm  */ { 432085000UL,         0UL, 432100000UL,         0UL,  446000000UL },
    /* 33cm  */ { 902100000UL,         0UL, 902100000UL,         0UL,  927500000UL },
    /* 23cm  */ {1296100000UL,         0UL,1296100000UL,         0UL, 1294500000UL },
    /* LoRa433*/{         0UL, 433920000UL,         0UL,         0UL,          0UL },
    /* LoRa868*/{         0UL, 866500000UL,         0UL,         0UL,          0UL },
    /* LoRa915*/{         0UL, 915000000UL,         0UL,         0UL,          0UL },
    /* Air   */ {         0UL,         0UL,         0UL, 127500000UL,          0UL },
    /* MURS  */ {         0UL,         0UL,         0UL,         0UL,  153210000UL },
    /* Marine*/ {         0UL,         0UL,         0UL,         0UL,  159012500UL },
    /* GMRS  */ {         0UL,         0UL,         0UL,         0UL,  465137500UL },
    /* CB    */ {         0UL,         0UL,  27385000UL,  27185000UL,          0UL }
  },
  { /* Region 3 (Asia-Pacifico) */
    /* 160m  */ {   1815000UL,   1835000UL,   1920000UL,   1855000UL,          0UL },
    /* 80m   */ {   3517500UL,   3573000UL,   3750000UL,         0UL,          0UL },
    /* 60m   */ {   5360500UL,   5360500UL,   5359000UL,         0UL,          0UL },
    /* 40m   */ {   7015000UL,   7074000UL,   7130000UL,         0UL,          0UL },
    /* 30m   */ {  10120000UL,  10140000UL,         0UL,         0UL,          0UL },
    /* 20m   */ {  14035000UL,  14090000UL,  14231000UL,  14286000UL,          0UL },
    /* 17m   */ {  18084000UL,  18105000UL,  18139000UL,         0UL,          0UL },
    /* 15m   */ {  21035000UL,  21090000UL,  21300500UL,         0UL,          0UL },
    /* 12m   */ {  24905000UL,  24925000UL,  24960000UL,         0UL,          0UL },
    /* 10m   */ {  28035000UL,  28110000UL,  28660000UL,  29100000UL,   29600000UL },
    /* 6m    */ {  50050000UL,  50300000UL,  50200000UL,         0UL,   52525000UL },
    /* 2m    */ { 144050000UL, 144900000UL, 144200000UL,         0UL,  146520000UL },
    /* 1.25m */ { 222075000UL, 223580000UL, 222100000UL,         0UL,  223500000UL },
    /* 70cm  */ { 432085000UL,         0UL, 432100000UL,         0UL,  433500000UL },
    /* 33cm  */ { 902100000UL,         0UL, 902100000UL,         0UL,  927500000UL },
    /* 23cm  */ {1296100000UL,         0UL,1296100000UL,         0UL, 1294500000UL },
    /* LoRa433*/{         0UL, 433920000UL,         0UL,         0UL,          0UL },
    /* LoRa868*/{         0UL, 866500000UL,         0UL,         0UL,          0UL },
    /* LoRa915*/{         0UL, 915000000UL,         0UL,         0UL,          0UL },
    /* Air   */ {         0UL,         0UL,         0UL, 127500000UL,          0UL },
    /* MURS  */ {         0UL,         0UL,         0UL,         0UL,  153210000UL },
    /* Marine*/ {         0UL,         0UL,         0UL,         0UL,  159012500UL },
    /* GMRS  */ {         0UL,         0UL,         0UL,         0UL,  465137500UL },
    /* CB    */ {         0UL,         0UL,  27385000UL,  27185000UL,          0UL }
  }
};

/* 6 presets contiguos 50 kHz - 3.0 GHz sin huecos, sin solapamientos y sin cruzar 140 MHz
   (etiqueta exacta = rango real guardado en Flash 0x08039000..0x0803EFFF) */
static const cal_preset_t g_cal_presets[BAND_CAL_PRESETS] = {
  { "R0: 50k-31M",       50000UL,   31000000UL, 0U },
  { "R1: 31-139.9M",  31000000UL,  139900000UL, 1U },
  { "R2: 140-300M",  140000000UL,  300000000UL, 2U },
  { "R3: 300-600M",  300000000UL,  600000000UL, 3U },
  { "R4: 600-1.5G",  600000000UL, 1500000000UL, 4U },
  { "R5: 1.5-3.0G", 1500000000UL, 3000000000UL, 5U }
};

static const char *const g_cat_names[BAND_CAT_COUNT] = {
  "HF", "VHF/UHF", "LoRa/ISM", "OTROS"
};
static const uint8_t g_cat_first[BAND_CAT_COUNT] = { 0U, 10U, 16U, 19U };
static const uint8_t g_cat_count[BAND_CAT_COUNT] = { 10U, 6U,  3U,  5U };

static const char *const g_mode_names[BAND_MODE_COUNT] = {
  "BANDA", "CW", "DIGI", "SSB", "AM", "FM"
};

static uint8_t g_itu_region = ITU_R2;

uint8_t bands_get_itu(void)
{
  return g_itu_region;
}

void bands_set_itu(uint8_t region)
{
  if (region >= ITU_R1 && region <= ITU_R3)
  {
    g_itu_region = region;
  }
}

const char *bands_itu_name(uint8_t region)
{
  if (region == ITU_R1) { return "Region 1"; }
  if (region == ITU_R3) { return "Region 3"; }
  return "Region 2";
}

const char *bands_name(uint8_t band_idx)
{
  if (band_idx >= BAND_COUNT) { band_idx = 0U; }
  if (band_idx == 19U) { return TR(STR_BAND_AIRBAND); }
  if (band_idx == 21U) { return TR(STR_BAND_MARINE); }
  return g_dt_bands[band_idx].name;
}

uint8_t bands_category(uint8_t band_idx)
{
  if (band_idx >= BAND_COUNT) { band_idx = 0U; }
  return g_dt_bands[band_idx].category;
}

uint8_t bands_cal_slot_hint(uint8_t band_idx)
{
  if (band_idx >= BAND_COUNT) { band_idx = 0U; }
  return g_dt_bands[band_idx].cal_slot;
}

uint32_t bands_lo(uint8_t band_idx)
{
  if (band_idx >= BAND_COUNT) { return 0UL; }
  for (uint32_t i = 0U; i < (sizeof(g_dt_edge_ov) / sizeof(g_dt_edge_ov[0])); i++)
  {
    if (g_dt_edge_ov[i].band == band_idx && g_dt_edge_ov[i].region == g_itu_region)
    {
      return g_dt_edge_ov[i].lo;
    }
  }
  return g_dt_bands[band_idx].lo;
}

uint32_t bands_hi(uint8_t band_idx)
{
  if (band_idx >= BAND_COUNT) { return 0UL; }
  for (uint32_t i = 0U; i < (sizeof(g_dt_edge_ov) / sizeof(g_dt_edge_ov[0])); i++)
  {
    if (g_dt_edge_ov[i].band == band_idx && g_dt_edge_ov[i].region == g_itu_region)
    {
      return g_dt_edge_ov[i].hi;
    }
  }
  return g_dt_bands[band_idx].hi;
}

uint32_t bands_center(uint8_t band_idx)
{
  uint32_t lo = bands_lo(band_idx);
  uint32_t hi = bands_hi(band_idx);
  return lo + (hi - lo) / 2UL;
}

uint32_t bands_sweep_lo(uint8_t band_idx)
{
  uint32_t lo     = bands_lo(band_idx);
  uint32_t hi     = bands_hi(band_idx);
  uint32_t margin = (hi - lo) / 2UL;
  uint32_t res    = (lo > margin + 50000UL) ? (lo - margin) : 50000UL;

  /* Evita que una banda >= 140 MHz cruce hacia abajo al Si5351A en el margen de barrido */
  if (lo >= 140000000UL && res < 140000000UL)
  {
    res = 140000000UL;
  }
  return res;
}

uint32_t bands_sweep_hi(uint8_t band_idx)
{
  uint32_t lo     = bands_lo(band_idx);
  uint32_t hi     = bands_hi(band_idx);
  uint32_t margin = (hi - lo) / 2UL;
  uint32_t res    = (hi <= 3000000000UL - margin) ? (hi + margin) : 3000000000UL;

  /* Evita que una banda < 140 MHz (ej. Airband) cruce al ADF4350 en el margen de barrido */
  if (hi < 140000000UL && res > 139900000UL)
  {
    res = 139900000UL;
  }
  return res;
}

const char *bands_cat_name(uint8_t cat)
{
  if (cat >= BAND_CAT_COUNT) { cat = 0U; }
  if (cat == BAND_CAT_OTHER) { return TR(STR_CAT_OTHER); }
  return g_cat_names[cat];
}

void bands_cat_range(uint8_t cat, uint8_t *first_idx, uint8_t *count)
{
  if (cat >= BAND_CAT_COUNT) { cat = 0U; }
  if (first_idx != 0) { *first_idx = g_cat_first[cat]; }
  if (count != 0)     { *count     = g_cat_count[cat]; }
}

const char *bands_mode_name(uint8_t mode)
{
  if (mode >= BAND_MODE_COUNT) { mode = MODE_BAND; }
  if (mode == MODE_BAND) { return TR(STR_MODE_BAND); }
  return g_mode_names[mode];
}

uint32_t bands_mode_target(uint8_t band_idx, uint8_t mode)
{
  if (band_idx >= BAND_COUNT) { return 0UL; }
  if (mode == MODE_BAND || mode >= BAND_MODE_COUNT)
  {
    return bands_center(band_idx);
  }
  uint8_t r_idx = (g_itu_region == ITU_R1) ? 0U : ((g_itu_region == ITU_R3) ? 2U : 1U);
  return g_dt_mode_hz[r_idx][band_idx][mode - 1U];
}

uint8_t bands_mode_cycle(uint8_t band_idx, uint8_t cur_mode, int8_t dir)
{
  int8_t m = (int8_t)cur_mode;
  for (uint8_t i = 0U; i < BAND_MODE_COUNT; i++)
  {
    m = (int8_t)(m + ((dir >= 0) ? 1 : -1));
    if (m >= (int8_t)BAND_MODE_COUNT) { m = 0; }
    if (m < 0)                        { m = (int8_t)(BAND_MODE_COUNT - 1U); }
    if (bands_mode_target(band_idx, (uint8_t)m) != 0UL)
    {
      return (uint8_t)m;
    }
  }
  return MODE_BAND;
}

const cal_preset_t *bands_cal_preset(uint8_t idx)
{
  if (idx >= BAND_CAL_PRESETS) { idx = 0U; }
  return &g_cal_presets[idx];
}

int8_t bands_load_cal_for_band(uint8_t band_idx)
{
  int8_t slot = flash_store_load_best_for_range(band_idx,
                                                bands_sweep_lo(band_idx),
                                                bands_sweep_hi(band_idx),
                                                bands_lo(band_idx),
                                                bands_hi(band_idx));
  if (slot < 0)
  {
    cal_osl_clear();
  }
  return slot;
}

uint8_t bands_find_startup_band(void)
{
  /* Prioriza bandas de uso frecuente si ya tienen calibracion en Flash */
  static const uint8_t preferred[] = { 11U, 13U, 5U, 3U, 9U, 10U };

  for (uint32_t k = 0U; k < (sizeof(preferred) / sizeof(preferred[0])); k++)
  {
    uint8_t b = preferred[k];
    if (bands_load_cal_for_band(b) >= 0)
    {
      return b;
    }
  }

  for (uint8_t b = 0U; b < BAND_COUNT; b++)
  {
    if (bands_load_cal_for_band(b) >= 0)
    {
      return b;
    }
  }

  cal_osl_clear();
  return 11U; /* 2m por defecto si toda la Flash esta virgen */
}
