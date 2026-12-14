/**
  * @file     settings.h
  * @brief    Ajustes persistentes de usuario en Flash (0x0803F000, 1 sector de 2 KB)
  *           y pantalla 08 Ajustes + subpantalla Acerca de (100% espanol ASCII).
  */

#ifndef __SETTINGS_H
#define __SETTINGS_H

#include <stdint.h>
#include "input.h"

#define SETTINGS_FLASH_ADDR   0x0803F000UL
#define SETTINGS_MAGIC        0x44544346UL /* "DTCF" */
#define SETTINGS_VERSION      2UL

#define SETTINGS_ROW_COUNT    6U

typedef struct __attribute__((aligned(4)))
{
  uint32_t magic;
  uint32_t version;
  uint8_t  theme_id;     /* 0..4: DT, NIGHT, DAY, PHOSPHOR, CB SAFE */
  uint8_t  itu_region;   /* 1, 2 (defecto), 3 */
  uint8_t  ref_z0;       /* 50 (defecto) o 75 */
  uint8_t  invert_lr;    /* 0 = Normal, 1 = Inverted */
  uint8_t  language;     /* 0 = LANG_EN (defecto), 1 = LANG_ES */
  uint8_t  reserved[3];  /* 0, relleno deterministico para CRC32 */
  uint32_t crc32;
} app_settings_t;

typedef enum
{
  SETTINGS_ACT_NONE = 0,
  SETTINGS_ACT_EXIT_MENU,
  SETTINGS_ACT_ITU_CHANGED
} settings_act_t;

/**
  * @brief  Carga los ajustes desde Flash 0x0803F000 (o aplica valores por defecto
  *         si la pagina esta virgen/invalida) y actualiza tema, UIT, Z0 y L/R.
  */
void settings_init(void);

/**
  * @brief  Devuelve puntero de solo lectura a los ajustes activos en RAM.
  */
const app_settings_t *settings_get(void);

/**
  * @brief  Prepara y dibuja la pantalla 08 Ajustes desde la fila 0.
  */
void settings_screen_enter(uint8_t band_idx, uint8_t cal_ok);

/**
  * @brief  Procesa un evento de entrada en 08 Ajustes / Acerca de y redibuja si cambia.
  */
settings_act_t settings_screen_handle(input_event_t ev, uint8_t band_idx, uint8_t cal_ok);

#endif /* __SETTINGS_H */
