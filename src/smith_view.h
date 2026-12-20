/**
  * @file     smith_view.h
  * @brief    Vista de Carta de Smith (radio 82 px, 320x240 RGB565) con rejilla
  *           analitica recortada al circulo unitario y refresco sin parpadeo.
  */

#ifndef __SMITH_VIEW_H
#define __SMITH_VIEW_H

#include <stdint.h>
#include "cal_osl.h"

#ifdef TARGET_SAA2N
#define SMITH_CX   240
#define SMITH_CY   171
#define SMITH_R    108
#else
#define SMITH_CX   160
#define SMITH_CY   130
#define SMITH_R    78
#endif

/**
  * @brief  Dibuja la rejilla completa de la Carta de Smith (circulo unitario, eje X=0,
  *         circulos r = 0.5, 1.0, 2.0, arcos x = +1, -1, mira central 50 ohm y etiquetas).
  */
void smith_draw_grid(void);

/**
  * @brief  Proyecta Gamma = gr + j*gi a coordenadas de pantalla (x, y) dentro del
  *         circulo unitario (acotando |Gamma| <= 0.99 manteniendo la fase exacta).
  */
void smith_gamma_to_xy(cal_cpx_t gamma, uint16_t *x_out, uint16_t *y_out);

/**
  * @brief  Borra un segmento previo de la traza restaurando exactamente los pixeles
  *         de la rejilla de Smith (cero parpadeo).
  */
void smith_erase_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1);

/**
  * @brief  Dibuja un segmento de la traza compleja dentro del circulo unitario.
  */
void smith_draw_segment(int16_t x0, int16_t y0, int16_t x1, int16_t y1, uint16_t color);

/**
  * @brief  Dibuja (draw=1) o borra (draw=0) el marcador 5x5 con el color indicado
  *         (ej. RGB565_CYAN para AUTO [MIN], RGB565_MAGENTA para MANUAL [MAN]).
  */
void smith_draw_marker(uint16_t cx, uint16_t cy, uint8_t draw, uint16_t color);

/**
  * @brief  Devuelve 1 si el punto tactil (x, y) cae dentro del circulo de Smith
  *         (con un pequeno margen de 6 px en el borde para comodidad tactil).
  */
uint8_t smith_point_in_circle(uint16_t x, uint16_t y);

#endif /* __SMITH_VIEW_H */
