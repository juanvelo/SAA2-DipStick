/**
  * @file     coax_test.h
  * @brief    Pantalla 07 Prueba Coax (Coax Test) en 320x240 horizontal (100% espanol ASCII).
  *           Dos modos 1-puerto (Puerto 1 / S11, usando las 6 ranuras OSL en Flash):
  *           - PERDIDA: prueba de perdida/calidad en 14, 50, 146, 435 MHz y banda activa
  *             (perdida en dB, % potencia entregada a la antena, veredicto BUENO/REGULAR/MALO).
  *           - Z0 O/S : impedancia caracteristica Z0 = sqrt(|Z_open| * |Z_short|) en 2 pasos
  *             (extremo ABIERTO -> extremo CORTO), port exacto de dt_coaxtest_open/z0.
  */

#ifndef __COAX_TEST_H
#define __COAX_TEST_H

#include <stdint.h>
#include "input.h"

typedef enum
{
  COAX_ACT_NONE = 0,
  COAX_ACT_EXIT_MENU
} coax_act_t;

/**
  * @brief  Entra a la pantalla 07 Prueba Coax para la banda activa y dibuja la interfaz.
  */
void coax_test_enter(uint8_t active_band_idx, uint32_t now_ms);

/**
  * @brief  Procesa eventos de entrada (botones + tactil) en 07 Prueba Coax.
  */
coax_act_t coax_test_handle(input_event_t ev, uint8_t active_band_idx,
                            uint32_t now_ms, void (*delay_fn)(uint32_t));

#endif /* __COAX_TEST_H */
