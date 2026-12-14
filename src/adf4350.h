/**
  * @file     adf4350.h
  * @brief    Driver ADF4350 TX/RX por Soft-SPI de 32 bits (PA2=CLK, PA3=MOSI,
  *           PA1=TX_LE, PA4=RX_LE) para Zeenko SAA-2 (140 MHz .. 3 GHz).
  */

#ifndef __ADF4350_H
#define __ADF4350_H

#include <stdint.h>

#define ADF4350_DEV_TX       0U
#define ADF4350_DEV_RX       1U

#define ADF4350_REF_HZ       24000000UL
#define ADF4350_FREQ_MIN_HZ  137500000UL
#define ADF4350_FREQ_MAX_HZ  3000000000UL

/* Niveles de potencia RF (bits [4:3] de R4): 0=-4dBm, 1=-1dBm, 2=+2dBm, 3=+5dBm */
#define ADF4350_PWR_TX_DEF   3U
#define ADF4350_PWR_RX_DEF   0U

/**
  * @brief  Inicializa los pines Soft-SPI (PA1, PA2, PA3, PA4) y deja ambos
  *         sintetizadores en reposo (power-down).
  */
void adf4350_init(void);

/**
  * @brief  Enciende y sintoniza un ADF4350 (TX o RX) a la frecuencia indicada.
  * @param  dev      ADF4350_DEV_TX (PA1) o ADF4350_DEV_RX (PA4).
  * @param  freq_hz  Frecuencia deseada en Hz (137.5 MHz .. 3 GHz).
  * @param  rf_power Potencia RF (0..3).
  */
void adf4350_set_freq(uint8_t dev, uint32_t freq_hz, uint8_t rf_power);

/**
  * @brief  Sintoniza simultaneamente TX (freq_hz) y RX (freq_hz + if_hz) compartiendo
  *         el mismo divisor RF y DBR (identico a SAA2_original.bin), evitando divisiones
  *         de PFD/prescaler en fronteras como 147.500 MHz (dentro de 2m) o 275/550 MHz.
  */
void adf4350_set_freq_pair(uint32_t freq_hz, uint32_t if_hz, uint8_t tx_power, uint8_t rx_power);

/**
  * @brief  Pone ambos ADF4350 (TX y RX) en modo power-down (bit 5 de R2 = 1)
  *         para evitar fugas cuando opera el Si5351A (< 140 MHz).
  */
void adf4350_powerdown_all(void);

#endif /* __ADF4350_H */
