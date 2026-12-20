/**
  * @file     ui_menu.h
  * @brief    Primitives visuales DipStick (barra superior DT 20 px, 4 soft keys 26 px),
  *           Menu Principal en cuadricula 2x4, Selector de 24 bandas y Selector de rango CAL.
  */

#ifndef __UI_MENU_H
#define __UI_MENU_H

#include <stdint.h>
#include "ili9341.h"

#ifdef TARGET_SAA2N
#define DT_STATUS_H         24U
#define DT_KEYS_H           34U
#else
#define DT_STATUS_H         20U
#define DT_KEYS_H           26U
#endif
#define DT_KEYS_Y           (LCD_HEIGHT - DT_KEYS_H)

#define MENU_TOTAL_ITEMS    9U

typedef enum
{
  MENU_ANTENNA_CHECK = 0,
  MENU_SWR_CHART     = 1,
  MENU_SMITH_CHART   = 2,
  MENU_CALIBRATE     = 3,
  MENU_TUNE_MODE     = 4,
  MENU_CABLE_CHECK   = 5,
  MENU_COAX_TEST     = 6,
  MENU_SETTINGS      = 7,
  MENU_S21_FILTER    = 8
} menu_item_t;

/* ==================== Componentes compartidos DipStick ==================== */

void    ui_dt_status_bar(const char *title, const char *band_name, uint8_t cal_ok, uint8_t hold);
void    ui_dt_heartbeat(uint8_t on);
void    ui_dt_soft_keys(const char *k0, const char *k1, const char *k2, const char *k3, uint8_t accent_idx);
int8_t  ui_dt_soft_key_at(uint16_t x, uint16_t y);
void    ui_dt_soft_keys5(const char *k0, const char *k1, const char *k2,
                         const char *k3, const char *k4, uint8_t accent_idx);
int8_t  ui_dt_soft_key5_at(uint16_t x, uint16_t y);

/* ==================== Menu Principal (2 columnas x 4 filas) ==================== */

uint8_t ui_menu_is_enabled(uint8_t idx);
void    ui_menu_draw(uint8_t sel_idx, uint8_t band_idx, uint8_t cal_ok);
int8_t  ui_menu_hit_tile(uint16_t x, uint16_t y);

/* ==================== Selector de 24 Bandas (4 categorias) ==================== */

void   ui_band_picker_draw(uint8_t cat, uint8_t sel_band_idx, uint8_t active_band_idx, uint8_t cal_ok);
int8_t ui_band_picker_hit_cat(uint16_t x, uint16_t y);
int8_t ui_band_picker_hit_band(uint8_t cat, uint16_t x, uint16_t y);

/* ==================== Selector de rango para Calibrate (7 opciones) ==================== */

void   ui_cal_setup_draw(uint8_t sel_idx, uint8_t active_band_idx, uint8_t cal_ok);
int8_t ui_cal_setup_hit_row(uint16_t x, uint16_t y);

#endif /* __UI_MENU_H */
