/**
  * @file     antenna_check.h
  * @brief    Pantalla Antenna Check (DipStick DT-1.13) adaptada a 320x240 horizontal:
  *           - Mitad izquierda: SWR AT TARGET gigante, calificacion GOOD/OK/HIGH/FLAT
  *             con 5 cuadrados/estrellas y guia SHORTEN / LENGTHEN % / ON TARGET.
  *           - Mitad derecha: BEST SWR, Z AT TARGET, 2:1 WIDTH, BAND EDGES y TARGET/MODE.
  *           - Franja inferior: mini-grafica SWR con banda sombreada, linea punteada 2:1,
  *             cursor TARGET y linea vertical en f_dip + soft keys [<] [BAND] [>] [MENU].
  */

#ifndef __ANTENNA_CHECK_H
#define __ANTENNA_CHECK_H

#include <stdint.h>
#include "cal_osl.h"

#ifdef TARGET_SAA2N
#define AC_GRAPH_X       12U
#define AC_GRAPH_Y       194U
#define AC_GRAPH_W       456U
#define AC_GRAPH_H       74U
#else
#define AC_GRAPH_X       8U
#define AC_GRAPH_Y       145U
#define AC_GRAPH_W       304U
#define AC_GRAPH_H       55U
#endif

typedef struct
{
  uint32_t  f_dip;
  uint32_t  bw_hz;
  float     swr_min;
  float     swr_target;
  float     swr_edge_lo;
  float     swr_edge_hi;
  cal_imp_t z_target;
  uint8_t   stars;
  uint8_t   is_open;
  uint8_t   is_flat;
  uint8_t   dip_below;
  uint8_t   dip_above;
  uint8_t   bw_valid;
  uint8_t   bw_clipped;
} ac_analysis_t;

void    antenna_check_draw_static(uint8_t band_idx, uint8_t mode, uint32_t target_hz,
                                  uint8_t cal_ok, uint8_t hold);

void    antenna_check_update(uint8_t band_idx, uint8_t mode, uint32_t target_hz,
                             const float *vswr_arr, const cal_cpx_t *gamma_arr,
                             uint32_t num_points, uint8_t cal_ok);

uint8_t antenna_check_hit_mode_row(uint16_t x, uint16_t y);
uint8_t antenna_check_hit_graph(uint8_t band_idx, uint16_t x, uint16_t y, uint32_t *freq_out);

#endif /* __ANTENNA_CHECK_H */
