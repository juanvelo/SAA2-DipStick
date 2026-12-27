/**
  * @file     rf_rx.h
  * @brief    Receptor RF dual-sintetizador (Si5351A < 140 MHz, ADF4350 >= 140 MHz)
  *           con IF 12 kHz + ADC1 en PA0 + DMA1_Ch1 + demodulacion I/Q.
  */

#ifndef __RF_RX_H
#define __RF_RX_H

#include <stdint.h>

#define RF_RX_IF_FREQ_HZ        12000UL
#define RF_RX_ADF_CROSSOVER_HZ  140000000UL

typedef enum
{
  RF_PATH_REFL = 0,       /* Reflexion en Puerto 1 SMA (PA8=1, PA9=0, PC13=0, PC14=0) */
  RF_PATH_ECAL_OPEN,      /* Referencia interna OPEN   (PA8=1, PA9=0, PC13=0, PC14=1) */
  RF_PATH_ECAL_LOAD,      /* Referencia interna 50 ohm (PA8=1, PA9=0, PC13=1, PC14=0) */
  RF_PATH_ECAL_SHORT,     /* Referencia interna SHORT  (PA8=1, PA9=0, PC13=1, PC14=1) */
  RF_PATH_THRU            /* Puerto 2 THRU             (PA8=0, PA9=1, PC13=0, PC14=0) */
} rf_rx_path_t;

typedef struct
{
  uint16_t iq_mag;        /* Amplitud pico coherente a 12 kHz (cuentas ADC, 0..2048) */
  uint16_t adc_pp;        /* Amplitud pico-a-pico cruda en PA0 (max - min, 0..4095)  */
  uint16_t adc_dc;        /* Nivel DC promedio en PA0 (esperado ~2048)               */
} rf_rx_result_t;

typedef struct
{
  float    re;            /* Parte real de M = Z_refl / Z_ref (coherente en fase)    */
  float    im;            /* Parte imaginaria de M = Z_refl / Z_ref                  */
  uint16_t ref_mag;       /* Amplitud I/Q de la referencia interna ECAL_OPEN         */
  uint16_t refl_mag;      /* Amplitud I/Q de la reflexion en Puerto 1 (REFL)         */
} rf_rx_s11_t;

typedef struct
{
  float    re;            /* Parte real de M21 = Z_thru / Z_ref (coherente en fase)  */
  float    im;            /* Parte imaginaria de M21 = Z_thru / Z_ref                */
  uint16_t ref_mag;       /* Amplitud I/Q de la referencia interna ECAL_OPEN         */
  uint16_t thru_mag;      /* Amplitud I/Q de la transmision en Puerto 2 (THRU)       */
} rf_rx_s21_t;

typedef struct
{
  int32_t  fwd0_re;       /* Acumulador I crudo coherente ECAL_OPEN (referencia)     */
  int32_t  fwd0_im;       /* Acumulador Q crudo coherente ECAL_OPEN                  */
  int32_t  rev0_re;       /* Acumulador I crudo coherente Puerto 1 REFL (S11)        */
  int32_t  rev0_im;       /* Acumulador Q crudo coherente Puerto 1 REFL              */
  int32_t  rev1_re;       /* Acumulador I crudo coherente Puerto 2 THRU (S21)        */
  int32_t  rev1_im;       /* Acumulador Q crudo coherente Puerto 2 THRU              */
} rf_rx_raw_v2_t;

/**
  * @brief  Inicializa switches RF, BBGAIN (PB15/PB14), ADC1 (PA0) calibrado,
  *         DMA1_Ch1, tabla sen/cos de 12 kHz, ADF4350 TX/RX y Si5351A.
  * @retval 1 si el Si5351A respondio ACK, 0 si hubo NACK.
  */
uint8_t rf_rx_init(void);

/**
  * @brief  Selecciona la ruta de los switches de medicion (REFL, ECAL, THRU).
  *         No altera PA5/PA10 (manejados automaticamente por rf_rx_set_freq).
  */
void rf_rx_set_path(rf_rx_path_t path);

/**
  * @brief  Ajusta manualmente la ganancia de banda base (0..3 -> PB15=bit0, PB14=bit1).
  */
void rf_rx_set_gain(uint8_t gain);

/**
  * @brief  Sintoniza automaticamente Si5351A (< 140 MHz) o ADF4350 (>= 140 MHz)
  *         con TX = freq_hz y LO = freq_hz + 12 kHz, conmutando PA5/PA10,
  *         apagando el sintetizador inactivo y ajustando BBGAIN segun banda.
  * @retval 1 si la comunicacion fue exitosa (ACK en Si5351A), 0 si hubo error I2C.
  */
uint8_t rf_rx_set_freq(uint32_t freq_hz);

/**
  * @brief  Devuelve 1 si actualmente esta activo el ADF4350 (>= 140 MHz), 0 si Si5351A.
  */
uint8_t rf_rx_is_adf_active(void);

/**
  * @brief  Devuelve 1 si la ultima llamada a rf_rx_set_freq() conmuto de sintetizador
  *         (ej. cruce 140 MHz Si5351A -> ADF4350 a mitad de barrido).
  */
uint8_t rf_rx_synth_just_switched(void);

/**
  * @brief  Tiempo recomendado de estabilizacion (ms) tras rf_rx_set_freq(),
  *         asegurando 12 ms en cualquier transicion Si5351A -> ADF4350.
  */
uint32_t rf_rx_recommended_settle_ms(uint8_t is_first_point);

/**
  * @brief  Captura muestras de la senal IF (12 kHz) en PA0 por ADC1+DMA1_Ch1 y calcula
  *         la magnitud I/Q coherente, el pico-a-pico crudo y el nivel DC.
  */
void rf_rx_measure(rf_rx_result_t *out, uint8_t averages);

/**
  * @brief  Mide la reflexion compleja S11 cruda (M = Z_refl / Z_ref) manteniendo
  *         coherencia exacta de fase de la IF (12 kHz) mediante DMA1_Ch1 circular
  *         continuo en ping-pong (2 x 125 muestras = 4 ciclos exactos por mitad)
  *         entre RF_PATH_ECAL_OPEN y RF_PATH_REFL.
  * @param  out       Vector complejo M promediado y amplitudes de diagnostico.
  * @param  averages  Numero de pares coherentes (REF+REFL) a promediar (>= 1).
  */
void rf_rx_measure_s11(rf_rx_s11_t *out, uint8_t averages);

/**
  * @brief  Mide la transmision compleja S21 cruda (M21 = Z_thru / Z_ref) manteniendo
  *         coherencia exacta de fase de la IF (12 kHz) mediante DMA1_Ch1 circular
  *         continuo en ping-pong (2 x 125 muestras = 4 ciclos exactos por mitad)
  *         entre RF_PATH_ECAL_OPEN y RF_PATH_THRU (Puerto 2: PA8=0, PA9=1, PC13=0, PC14=0).
  * @param  out       Vector complejo M21 promediado y amplitudes de referencia/thru.
  * @param  averages  Numero de pares coherentes (REF+THRU) a promediar (>= 1).
  */
void rf_rx_measure_s21(rf_rx_s21_t *out, uint8_t averages);

/**
  * @brief  Mide simultaneamente S11 (Puerto 1 REFL) y S21 (Puerto 2 THRU) en una
  *         unica rafaga DMA1_Ch1 circular continua (21 bloques = 7.000 ms por promedio):
  *         ECAL_OPEN (3+4) -> REFL (3+4) -> THRU (3+4), reutilizando el mismo Z_ref.
  * @param  s11_out   Vector complejo M11 = Z_refl / Z_ref (puede ser NULL).
  * @param  s21_out   Vector complejo M21 = Z_thru / Z_ref (puede ser NULL).
  * @param  averages  Numero de tripletas coherentes a promediar (>= 1).
  */
void rf_rx_measure_s11_s21(rf_rx_s11_t *s11_out, rf_rx_s21_t *s21_out, uint8_t averages);

/**
  * @brief  Captura directa en una sola rafaga DMA1_Ch1 circular continua (21 bloques = 7 ms)
  *         de los acumuladores IQ crudos coherentes (ECAL_OPEN -> REFL -> THRU) escalados
  *         de forma segura a int32_t para el FIFO binario NanoVNA V2 (registro 0x30).
  *         Cero buffers adicionales en RAM.
  */
void rf_rx_measure_raw_v2(rf_rx_raw_v2_t *out);

#endif /* __RF_RX_H */
