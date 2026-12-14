/**
  * @file     bands.h
  * @brief    Catalogo oficial de 24 bandas DipStick (dt_analyzer.c), bordes por
  *           Region UIT (R1/R2/R3), objetivos por modo (BAND/CW/DIGITAL/SSB/AM/FM)
  *           y mapeo/interpolacion inteligente sobre las 6 ranuras Flash OSL.
  */

#ifndef __BANDS_H
#define __BANDS_H

#include <stdint.h>

#define BAND_COUNT          24U
#define BAND_CAT_COUNT      4U
#define BAND_MODE_COUNT     6U
#define BAND_CAL_PRESETS    6U

typedef enum
{
  BAND_CAT_HF      = 0,  /* 160m .. 10m (10 bandas) */
  BAND_CAT_VHF_UHF = 1,  /* 6m .. 23cm  (6 bandas)  */
  BAND_CAT_LORA    = 2,  /* LoRa 433/868/915 (3)    */
  BAND_CAT_OTHER   = 3   /* Airband, MURS, Marine, GMRS/FRS, CB (5) */
} band_cat_t;

typedef enum
{
  ITU_R1 = 1,
  ITU_R2 = 2,
  ITU_R3 = 3
} itu_region_t;

typedef enum
{
  MODE_BAND    = 0,
  MODE_CW      = 1,
  MODE_DIGITAL = 2,
  MODE_SSB     = 3,
  MODE_AM      = 4,
  MODE_FM      = 5
} op_mode_t;

typedef struct
{
  const char *name;      /* Nombre DipStick ("160m", "2m", "LoRa 433", etc.) */
  uint32_t    lo;        /* Limite inferior base Region 2 UIT (Hz) */
  uint32_t    hi;        /* Limite superior base Region 2 UIT (Hz) */
  uint8_t     category;  /* band_cat_t */
  uint8_t     cal_slot;  /* Ranura Flash sugerida (0..5) al calibrar esta banda */
} band_base_t;

typedef struct
{
  const char *name;      /* Nombre del rango amplio de calibracion */
  uint32_t    f_start;
  uint32_t    f_stop;
  uint8_t     slot;      /* Ranura Flash 0..5 */
} cal_preset_t;

/* Region UIT activa (por defecto Region 2) */
uint8_t           bands_get_itu(void);
void              bands_set_itu(uint8_t region);
const char       *bands_itu_name(uint8_t region);

/* Acceso a las 24 bandas y categorias */
const char       *bands_name(uint8_t band_idx);
uint8_t           bands_category(uint8_t band_idx);
uint8_t           bands_cal_slot_hint(uint8_t band_idx);
uint32_t          bands_lo(uint8_t band_idx);
uint32_t          bands_hi(uint8_t band_idx);
uint32_t          bands_center(uint8_t band_idx);
uint32_t          bands_sweep_lo(uint8_t band_idx);
uint32_t          bands_sweep_hi(uint8_t band_idx);

const char       *bands_cat_name(uint8_t cat);
void              bands_cat_range(uint8_t cat, uint8_t *first_idx, uint8_t *count);

/* Modos operativos (BAND, CW, DIGITAL, SSB, AM, FM) */
const char       *bands_mode_name(uint8_t mode);
uint32_t          bands_mode_target(uint8_t band_idx, uint8_t mode);
uint8_t           bands_mode_cycle(uint8_t band_idx, uint8_t cur_mode, int8_t dir);

/* Presets de calibracion de rango amplio (6 ranuras Flash) */
const cal_preset_t *bands_cal_preset(uint8_t idx);

/* Carga o interpolacion inteligente de calibracion OSL desde las 6 ranuras Flash */
int8_t            bands_load_cal_for_band(uint8_t band_idx);
uint8_t           bands_find_startup_band(void);

#endif /* __BANDS_H */
