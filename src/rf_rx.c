/**
  * @file     rf_rx.c
  * @brief    Receptor RF dual-sintetizador (Si5351A + ADF4350 TX/RX) y demodulador
  *           IF (12 kHz) en PA0 (ADC1_IN0) para Zeenko SAA-2.
  *
  *           Muestreo exacto sobre AT32F403A (APB2 = 120 MHz):
  *           - ADCCLK = APB2 / 16 = 7.5 MHz (CRM_ADC_DIV_16)
  *           - Tiempo de conversion = 7.5 + 12.5 = 20 ciclos -> fs = 375,000 Hz
  *           - Ventana de captura = 500 muestras (1.333 ms) = 16 ciclos exactos de 12 kHz.
  */

#include "rf_rx.h"
#include "si5351.h"
#include "adf4350.h"
#include "at32f403a_407.h"
#include <math.h>

#define RF_LUT_LEN          125U   /* 4 ciclos exactos de 12 kHz a 375 kSPS (0.333 ms) */
#define RF_RING_LEN         250U   /* Doble buffer ping-pong: 2 x 125 muestras (500 B) */
#define RF_SETTLE_BLOCKS    3U     /* 375 muestras (1.000 ms = 12 ciclos IF) tras switch */
#define RF_MEAS_BLOCKS      4U     /* 500 muestras (1.333 ms = 16 ciclos IF) por medida */
#define RF_TWO_PI_F         6.28318530718f

static volatile uint16_t g_adc_buf[RF_RING_LEN];
static float             g_cos_lut[RF_LUT_LEN];
static float             g_sin_lut[RF_LUT_LEN];
static uint8_t           g_using_adf      = 0xFFU; /* 0 = Si5351A, 1 = ADF4350, 0xFF = sin inicializar */
static uint8_t           g_cur_gain       = 0xFFU;
static uint8_t           g_synth_switched = 0U;

/* Retardo ocupado calibrado (~1 ms por unidad a 120 MHz) para enganche de PLL tras cruce 140 MHz */
static void rf_rx_delay_ms_busy(uint32_t ms)
{
  for (uint32_t m = 0U; m < ms; m++)
  {
    for (volatile uint32_t i = 0U; i < 24000U; i++)
    {
      __NOP();
    }
  }
}

static void rf_switches_hw_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_GPIOB_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_GPIOC_PERIPH_CLOCK, TRUE);

  /* Estados iniciales seguros: Si5351 LF seleccionado, REFL Puerto 1 normal, BBGAIN = 0 */
  gpio_bits_set(GPIOA, GPIO_PINS_8 | GPIO_PINS_10);
  gpio_bits_reset(GPIOA, GPIO_PINS_5 | GPIO_PINS_9);
  gpio_bits_reset(GPIOB, GPIO_PINS_14 | GPIO_PINS_15);
  gpio_bits_reset(GPIOC, GPIO_PINS_13 | GPIO_PINS_14);

  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_mode           = GPIO_MODE_OUTPUT;
  gpio_init_struct.gpio_out_type       = GPIO_OUTPUT_PUSH_PULL;
  gpio_init_struct.gpio_pull           = GPIO_PULL_NONE;
  gpio_init_struct.gpio_drive_strength = GPIO_DRIVE_STRENGTH_STRONGER;

  /* PA5/PA10 (SYNTH SW), PA8/PA9 (REFL/RECV SW) */
  gpio_init_struct.gpio_pins = GPIO_PINS_5 | GPIO_PINS_8 | GPIO_PINS_9 | GPIO_PINS_10;
  gpio_init(GPIOA, &gpio_init_struct);

  /* PB14/PB15 (BBGAIN[1:0]) */
  gpio_init_struct.gpio_pins = GPIO_PINS_14 | GPIO_PINS_15;
  gpio_init(GPIOB, &gpio_init_struct);

  /* PC13/PC14 (ECAL[0:1]) */
  gpio_init_struct.gpio_pins = GPIO_PINS_13 | GPIO_PINS_14;
  gpio_init(GPIOC, &gpio_init_struct);
}

static void adc1_dma1_init(void)
{
  gpio_init_type gpio_init_struct;
  adc_base_config_type adc_base_struct;

  crm_periph_clock_enable(CRM_GPIOA_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_ADC1_PERIPH_CLOCK, TRUE);
  crm_periph_clock_enable(CRM_DMA1_PERIPH_CLOCK, TRUE);

  /* ADCCLK = APB2 (120 MHz) / 16 = 7.5 MHz -> 20 ciclos = 375 kSPS */
  crm_adc_clock_div_set(CRM_ADC_DIV_16);

  /* PA0 como entrada analogica (ADC1_IN0) */
  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins = GPIO_PINS_0;
  gpio_init_struct.gpio_mode = GPIO_MODE_ANALOG;
  gpio_init(GPIOA, &gpio_init_struct);

  /* Configura ADC1 en modo independiente y conversion continua sobre canal 0 */
  adc_reset(ADC1);
  adc_combine_mode_select(ADC_INDEPENDENT_MODE);

  adc_base_default_para_init(&adc_base_struct);
  adc_base_struct.sequence_mode           = FALSE;
  adc_base_struct.repeat_mode             = TRUE;
  adc_base_struct.data_align              = ADC_RIGHT_ALIGNMENT;
  adc_base_struct.ordinary_channel_length = 1U;
  adc_base_config(ADC1, &adc_base_struct);

  adc_ordinary_channel_set(ADC1, ADC_CHANNEL_0, 1U, ADC_SAMPLETIME_7_5);
  adc_ordinary_conversion_trigger_set(ADC1, ADC12_ORDINARY_TRIG_SOFTWARE, TRUE);
  adc_dma_mode_enable(ADC1, TRUE);

  /* Enciende ADC1 y ejecuta calibracion de hardware */
  adc_enable(ADC1, TRUE);
  for (volatile uint32_t d = 0; d < 2000U; d++)
  {
    __NOP();
  }

  adc_calibration_init(ADC1);
  while (adc_calibration_init_status_get(ADC1) == SET)
  {
  }
  adc_calibration_start(ADC1);
  while (adc_calibration_status_get(ADC1) == SET)
  {
  }

  /* Inicia conversion continua de ADC1 una sola vez */
  adc_ordinary_software_trigger_enable(ADC1, TRUE);
}

static void build_iq_lut(void)
{
  for (uint32_t i = 0; i < RF_LUT_LEN; i++)
  {
    float phase = (RF_TWO_PI_F * 4.0f * (float)i) / (float)RF_LUT_LEN;
    g_cos_lut[i] = cosf(phase);
    g_sin_lut[i] = sinf(phase);
  }
}

uint8_t rf_rx_init(void)
{
  g_using_adf      = 0xFFU;
  g_cur_gain       = 0xFFU;
  g_synth_switched = 0U;

  rf_switches_hw_init();
  adc1_dma1_init();
  build_iq_lut();

  /* Inicializa ADF4350 en power-down y Si5351A listo */
  adf4350_init();
  uint8_t ok = si5351_init();

  rf_rx_set_gain(0U);
  rf_rx_set_path(RF_PATH_REFL);

  return ok;
}

void rf_rx_set_path(rf_rx_path_t path)
{
  switch (path)
  {
    case RF_PATH_REFL:
      /* Puerto 1 SMA reflexion (Estado 1: 0x01) */
      gpio_bits_set(GPIOA, GPIO_PINS_8);
      gpio_bits_reset(GPIOA, GPIO_PINS_9);
      gpio_bits_reset(GPIOC, GPIO_PINS_13 | GPIO_PINS_14);
      break;

    case RF_PATH_ECAL_OPEN:
      /* Referencia interna OPEN (Estado 0: 0x09) */
      gpio_bits_set(GPIOA, GPIO_PINS_8);
      gpio_bits_reset(GPIOA, GPIO_PINS_9);
      gpio_bits_reset(GPIOC, GPIO_PINS_13);
      gpio_bits_set(GPIOC, GPIO_PINS_14);
      break;

    case RF_PATH_ECAL_LOAD:
      /* Referencia interna LOAD 50 ohm */
      gpio_bits_set(GPIOA, GPIO_PINS_8);
      gpio_bits_reset(GPIOA, GPIO_PINS_9);
      gpio_bits_set(GPIOC, GPIO_PINS_13);
      gpio_bits_reset(GPIOC, GPIO_PINS_14);
      break;

    case RF_PATH_ECAL_SHORT:
      /* Referencia interna SHORT */
      gpio_bits_set(GPIOA, GPIO_PINS_8);
      gpio_bits_reset(GPIOA, GPIO_PINS_9);
      gpio_bits_set(GPIOC, GPIO_PINS_13 | GPIO_PINS_14);
      break;

    case RF_PATH_THRU:
      /* Puerto 2 THRU (Estado 2: 0x02) */
      gpio_bits_reset(GPIOA, GPIO_PINS_8);
      gpio_bits_set(GPIOA, GPIO_PINS_9);
      gpio_bits_reset(GPIOC, GPIO_PINS_13 | GPIO_PINS_14);
      break;
  }
}

void rf_rx_set_gain(uint8_t gain)
{
  gain &= 3U;
  if (gain == g_cur_gain)
  {
    return;
  }
  g_cur_gain = gain;

  /* PB15 = BBGAIN[0] (bit 0), PB14 = BBGAIN[1] (bit 1) */
  if ((gain & 1U) != 0U)
  {
    gpio_bits_set(GPIOB, GPIO_PINS_15);
  }
  else
  {
    gpio_bits_reset(GPIOB, GPIO_PINS_15);
  }

  if ((gain & 2U) != 0U)
  {
    gpio_bits_set(GPIOB, GPIO_PINS_14);
  }
  else
  {
    gpio_bits_reset(GPIOB, GPIO_PINS_14);
  }
}

uint8_t rf_rx_is_adf_active(void)
{
  return (g_using_adf == 1U) ? 1U : 0U;
}

uint8_t rf_rx_synth_just_switched(void)
{
  return g_synth_switched;
}

uint32_t rf_rx_recommended_settle_ms(uint8_t is_first_point)
{
  if (g_using_adf == 1U)
  {
    if (g_synth_switched != 0U || is_first_point != 0U)
    {
      return 12U;
    }
    return 4U;
  }
  return (g_synth_switched != 0U) ? 4U : 2U;
}

uint8_t rf_rx_set_freq(uint32_t freq_hz)
{
  g_synth_switched = 0U;

  if (freq_hz >= RF_RX_ADF_CROSSOVER_HZ)
  {
    /* Banda VHF/UHF/SHF >= 140 MHz: usar ADF4350 TX y RX */
    uint8_t entering_adf = (g_using_adf != 1U) ? 1U : 0U;
    if (entering_adf != 0U)
    {
      /* Apagar CLK0/CLK2 del Si5351A para evitar espurios */
      (void)si5351_set_rx_tx_enable(0U);

      /* Switches RF hacia ADF4350 (FUN_080041a8: PA5=1, PA10=0) */
      gpio_bits_set(GPIOA, GPIO_PINS_5);
      gpio_bits_reset(GPIOA, GPIO_PINS_10);
      g_using_adf      = 1U;
      g_synth_switched = 1U;
    }

    /* Ganancia de banda base automatica (igual que measurementGetDefaultGain) */
    uint8_t target_gain = (freq_hz > 2500000000UL) ? 2U : 1U;
    rf_rx_set_gain(target_gain);

    /* Sintoniza ADF4350 TX = f_TX y RX = f_TX + 12 kHz compartiendo divisor RF y DBR */
    adf4350_set_freq_pair(freq_hz, RF_RX_IF_FREQ_HZ, ADF4350_PWR_TX_DEF, ADF4350_PWR_RX_DEF);

    /* Garantiza estabilizacion de PLL ADF4350 (12 ms) en cualquier transicion
       Si5351A -> ADF4350, incluso a mitad de barrido cruzando 140 MHz */
    if (entering_adf != 0U)
    {
      rf_rx_delay_ms_busy(12U);
    }
    return 1U;
  }
  else
  {
    /* Banda LF/HF/VHF baja < 140 MHz: usar Si5351A CLK2 (TX) y CLK0 (LO) */
    if (g_using_adf != 0U)
    {
      /* Apagar ambos ADF4350 */
      adf4350_powerdown_all();

      /* Switches RF hacia Si5351A (FUN_080041bc: PA5=0, PA10=1) */
      gpio_bits_reset(GPIOA, GPIO_PINS_5);
      gpio_bits_set(GPIOA, GPIO_PINS_10);
      g_using_adf      = 0U;
      g_synth_switched = 1U;
    }

    rf_rx_set_gain(0U);

    if (!si5351_set_freq_rx_tx(freq_hz, freq_hz + RF_RX_IF_FREQ_HZ))
    {
      return 0U;
    }
    return si5351_set_rx_tx_enable(1U);
  }
}

static void dma_start_circular(void)
{
  dma_init_type dma_init_struct;

  dma_channel_enable(DMA1_CHANNEL1, FALSE);
  dma_reset(DMA1_CHANNEL1);
  dma_flag_clear(DMA1_GL1_FLAG);

  dma_default_para_init(&dma_init_struct);
  dma_init_struct.buffer_size           = RF_RING_LEN;
  dma_init_struct.direction             = DMA_DIR_PERIPHERAL_TO_MEMORY;
  dma_init_struct.memory_base_addr      = (uint32_t)g_adc_buf;
  dma_init_struct.memory_data_width     = DMA_MEMORY_DATA_WIDTH_HALFWORD;
  dma_init_struct.memory_inc_enable     = TRUE;
  dma_init_struct.peripheral_base_addr  = (uint32_t)&ADC1->odt;
  dma_init_struct.peripheral_data_width = DMA_PERIPHERAL_DATA_WIDTH_HALFWORD;
  dma_init_struct.peripheral_inc_enable = FALSE;
  dma_init_struct.priority              = DMA_PRIORITY_HIGH;
  dma_init_struct.loop_mode_enable      = TRUE;
  dma_init(DMA1_CHANNEL1, &dma_init_struct);

  dma_channel_enable(DMA1_CHANNEL1, TRUE);
}

/* Espera la siguiente mitad de 125 muestras (4 ciclos exactos de 12 kHz) */
static const volatile uint16_t *dma_wait_next_half(uint8_t *half_idx)
{
  const volatile uint16_t *ptr;

  if (*half_idx == 0U)
  {
    while (dma_flag_get(DMA1_HDT1_FLAG) == RESET)
    {
    }
    dma_flag_clear(DMA1_HDT1_FLAG);
    ptr = &g_adc_buf[0];
    *half_idx = 1U;
  }
  else
  {
    while (dma_flag_get(DMA1_FDT1_FLAG) == RESET)
    {
    }
    dma_flag_clear(DMA1_FDT1_FLAG);
    ptr = &g_adc_buf[RF_LUT_LEN];
    *half_idx = 0U;
  }

  return ptr;
}

/* Demodula un bloque exacto de 125 muestras (4 ciclos IF) acumulando I y Q.
 * Con LO = f_TX + 12 kHz (inyeccion por lado alto), cos(w_IF*t - theta_RF) tiene
 * componente +sin(theta_RF)*sin(w_IF*t), por lo que I = sum(x*cos), Q = +sum(x*sin)
 * entrega la fase RF fisica con signo positivo. */
static void demod_block_accum(const volatile uint16_t *blk, float *acc_i, float *acc_q)
{
  uint32_t sum = 0U;
  for (uint32_t i = 0U; i < RF_LUT_LEN; i++)
  {
    sum += (uint32_t)(blk[i] & 0x0FFFU);
  }
  float dc = (float)sum * (1.0f / (float)RF_LUT_LEN);

  float bi = 0.0f;
  float bq = 0.0f;
  for (uint32_t i = 0U; i < RF_LUT_LEN; i++)
  {
    float x = (float)(blk[i] & 0x0FFFU) - dc;
    bi += x * g_cos_lut[i];
    bq += x * g_sin_lut[i];
  }
  *acc_i += bi;
  *acc_q += bq;
}

void rf_rx_measure(rf_rx_result_t *out, uint8_t averages)
{
  if (out == 0)
  {
    return;
  }
  if (averages == 0U)
  {
    averages = 1U;
  }

  float    sum_iq = 0.0f;
  uint32_t sum_pp = 0U;
  uint32_t sum_dc = 0U;
  const float scale = 2.0f / (float)(RF_MEAS_BLOCKS * RF_LUT_LEN);

  dma_start_circular();
  uint8_t half_idx = 0U;

  for (uint8_t avg = 0U; avg < averages; avg++)
  {
    float    acc_i = 0.0f;
    float    acc_q = 0.0f;
    uint32_t sum   = 0U;
    uint16_t vmin  = 4095U;
    uint16_t vmax  = 0U;

    for (uint32_t b = 0U; b < RF_MEAS_BLOCKS; b++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      for (uint32_t i = 0U; i < RF_LUT_LEN; i++)
      {
        uint16_t s = blk[i] & 0x0FFFU;
        sum += s;
        if (s < vmin) { vmin = s; }
        if (s > vmax) { vmax = s; }
      }
      demod_block_accum(blk, &acc_i, &acc_q);
    }

    sum_iq += scale * sqrtf(acc_i * acc_i + acc_q * acc_q);
    sum_pp += (uint32_t)(vmax - vmin);
    sum_dc += (uint32_t)(sum / (RF_MEAS_BLOCKS * RF_LUT_LEN));
  }

  dma_channel_enable(DMA1_CHANNEL1, FALSE);

  float iq_avg = sum_iq / (float)averages;
  if (iq_avg > 2048.0f)
  {
    iq_avg = 2048.0f;
  }
  out->iq_mag = (uint16_t)(iq_avg + 0.5f);
  out->adc_pp = (uint16_t)(sum_pp / averages);
  out->adc_dc = (uint16_t)(sum_dc / averages);
}

void rf_rx_measure_s11(rf_rx_s11_t *out, uint8_t averages)
{
  if (out == 0)
  {
    return;
  }
  if (averages == 0U)
  {
    averages = 1U;
  }

  float sum_re   = 0.0f;
  float sum_im   = 0.0f;
  float sum_ref  = 0.0f;
  float sum_refl = 0.0f;
  const float scale = 2.0f / (float)(RF_MEAS_BLOCKS * RF_LUT_LEN);

  /* Inicia en referencia interna ECAL_OPEN con DMA circular ininterrumpido */
  rf_rx_set_path(RF_PATH_ECAL_OPEN);
  dma_start_circular();
  uint8_t half_idx = 0U;

  for (uint8_t avg = 0U; avg < averages; avg++)
  {
    if (avg > 0U)
    {
      rf_rx_set_path(RF_PATH_ECAL_OPEN);
    }

    /* 1. Estabilizacion de switch y filtro banda base en ECAL_OPEN (3 x 125 = 1.000 ms) */
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }

    /* 2. Integracion coherente de la referencia Z_ref (4 x 125 = 500 muestras = 1.333 ms) */
    float ref_i = 0.0f;
    float ref_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &ref_i, &ref_q);
    }

    /* 3. Conmuta a Puerto 1 REFL SIN detener ADC ni DMA: la fase de 12 kHz se preserva */
    rf_rx_set_path(RF_PATH_REFL);

    /* 4. Descarta exactamente 3 bloques (375 muestras = 12 ciclos exactos de 12 kHz) */
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }

    /* 5. Integracion coherente de Puerto 1 Z_refl (4 x 125 = 500 muestras = 1.333 ms) */
    float refl_i = 0.0f;
    float refl_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &refl_i, &refl_q);
    }

    /* 6. Cociente complejo M = Z_refl / Z_ref (cancela la fase aleatoria TX-LO) */
    float denom = ref_i * ref_i + ref_q * ref_q;
    if (denom > 1.0f)
    {
      float inv_d = 1.0f / denom;
      sum_re += (refl_i * ref_i + refl_q * ref_q) * inv_d;
      sum_im += (refl_q * ref_i - refl_i * ref_q) * inv_d;
    }

    sum_ref  += scale * sqrtf(denom);
    sum_refl += scale * sqrtf(refl_i * refl_i + refl_q * refl_q);
  }

  dma_channel_enable(DMA1_CHANNEL1, FALSE);

  float inv_avg = 1.0f / (float)averages;
  out->re = sum_re * inv_avg;
  out->im = sum_im * inv_avg;

  float ref_m  = sum_ref * inv_avg;
  float refl_m = sum_refl * inv_avg;
  if (ref_m > 2048.0f)  { ref_m = 2048.0f; }
  if (refl_m > 2048.0f) { refl_m = 2048.0f; }
  out->ref_mag  = (uint16_t)(ref_m + 0.5f);
  out->refl_mag = (uint16_t)(refl_m + 0.5f);
}

void rf_rx_measure_s21(rf_rx_s21_t *out, uint8_t averages)
{
  if (out == 0)
  {
    return;
  }
  if (averages == 0U)
  {
    averages = 1U;
  }

  float sum_re   = 0.0f;
  float sum_im   = 0.0f;
  float sum_ref  = 0.0f;
  float sum_thru = 0.0f;
  const float scale = 2.0f / (float)(RF_MEAS_BLOCKS * RF_LUT_LEN);

  /* Inicia en referencia interna ECAL_OPEN con DMA1_Ch1 circular continuo */
  rf_rx_set_path(RF_PATH_ECAL_OPEN);
  dma_start_circular();
  uint8_t half_idx = 0U;

  for (uint8_t avg = 0U; avg < averages; avg++)
  {
    if (avg > 0U)
    {
      rf_rx_set_path(RF_PATH_ECAL_OPEN);
    }

    /* 1. Estabilizacion de switch y filtro banda base en ECAL_OPEN (3 x 125 = 1.000 ms) */
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }

    /* 2. Integracion coherente de la referencia Z_ref (4 x 125 = 500 muestras = 1.333 ms) */
    float ref_i = 0.0f;
    float ref_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &ref_i, &ref_q);
    }

    /* 3. Conmuta a Puerto 2 THRU (PA8=0, PA9=1, PC13=0, PC14=0) SIN detener ADC ni DMA */
    rf_rx_set_path(RF_PATH_THRU);

    /* 4. Descarta exactamente 3 bloques (375 muestras = 12 ciclos exactos de 12 kHz) */
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }

    /* 5. Integracion coherente de Puerto 2 Z_thru (4 x 125 = 500 muestras = 1.333 ms) */
    float thru_i = 0.0f;
    float thru_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &thru_i, &thru_q);
    }

    /* 6. Cociente complejo M21 = Z_thru / Z_ref con proteccion |Z_ref|^2 < 1e-12 */
    float denom = ref_i * ref_i + ref_q * ref_q;
    if (denom >= 1e-12f)
    {
      float inv_d = 1.0f / denom;
      sum_re += (thru_i * ref_i + thru_q * ref_q) * inv_d;
      sum_im += (thru_q * ref_i - thru_i * ref_q) * inv_d;
    }

    sum_ref  += scale * sqrtf(denom);
    sum_thru += scale * sqrtf(thru_i * thru_i + thru_q * thru_q);
  }

  dma_channel_enable(DMA1_CHANNEL1, FALSE);

  float inv_avg = 1.0f / (float)averages;
  out->re = sum_re * inv_avg;
  out->im = sum_im * inv_avg;

  float ref_m  = sum_ref * inv_avg;
  float thru_m = sum_thru * inv_avg;
  if (ref_m > 2048.0f)  { ref_m = 2048.0f; }
  if (thru_m > 2048.0f) { thru_m = 2048.0f; }
  out->ref_mag  = (uint16_t)(ref_m + 0.5f);
  out->thru_mag = (uint16_t)(thru_m + 0.5f);
}

void rf_rx_measure_s11_s21(rf_rx_s11_t *s11_out, rf_rx_s21_t *s21_out, uint8_t averages)
{
  if (s11_out == 0 && s21_out == 0)
  {
    return;
  }
  if (averages == 0U)
  {
    averages = 1U;
  }

  float sum_re11 = 0.0f;
  float sum_im11 = 0.0f;
  float sum_re21 = 0.0f;
  float sum_im21 = 0.0f;
  float sum_ref  = 0.0f;
  float sum_refl = 0.0f;
  float sum_thru = 0.0f;
  const float scale = 2.0f / (float)(RF_MEAS_BLOCKS * RF_LUT_LEN);

  /* Unica rafaga DMA1_Ch1 circular continua: 21 bloques por promedio (7.000 ms) */
  rf_rx_set_path(RF_PATH_ECAL_OPEN);
  dma_start_circular();
  uint8_t half_idx = 0U;

  for (uint8_t avg = 0U; avg < averages; avg++)
  {
    if (avg > 0U)
    {
      rf_rx_set_path(RF_PATH_ECAL_OPEN);
    }

    /* 1. ECAL_OPEN (3 bloques settle + 4 bloques medida -> Z_ref) */
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }
    float ref_i = 0.0f;
    float ref_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &ref_i, &ref_q);
    }

    /* 2. Conmuta a Puerto 1 REFL sin detener ADC ni DMA (3 settle + 4 medida -> Z_refl) */
    rf_rx_set_path(RF_PATH_REFL);
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }
    float refl_i = 0.0f;
    float refl_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &refl_i, &refl_q);
    }

    /* 3. Conmuta a Puerto 2 THRU sin detener ADC ni DMA (3 settle + 4 medida -> Z_thru) */
    rf_rx_set_path(RF_PATH_THRU);
    for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
    {
      (void)dma_wait_next_half(&half_idx);
    }
    float thru_i = 0.0f;
    float thru_q = 0.0f;
    for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
    {
      const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
      demod_block_accum(blk, &thru_i, &thru_q);
    }

    /* 4. Cocientes complejos M11 = Z_refl / Z_ref y M21 = Z_thru / Z_ref */
    float denom = ref_i * ref_i + ref_q * ref_q;
    if (denom >= 1e-12f)
    {
      float inv_d = 1.0f / denom;
      sum_re11 += (refl_i * ref_i + refl_q * ref_q) * inv_d;
      sum_im11 += (refl_q * ref_i - refl_i * ref_q) * inv_d;
      sum_re21 += (thru_i * ref_i + thru_q * ref_q) * inv_d;
      sum_im21 += (thru_q * ref_i - thru_i * ref_q) * inv_d;
    }

    sum_ref  += scale * sqrtf(denom);
    sum_refl += scale * sqrtf(refl_i * refl_i + refl_q * refl_q);
    sum_thru += scale * sqrtf(thru_i * thru_i + thru_q * thru_q);
  }

  dma_channel_enable(DMA1_CHANNEL1, FALSE);

  float inv_avg = 1.0f / (float)averages;
  float ref_m   = sum_ref * inv_avg;
  if (ref_m > 2048.0f) { ref_m = 2048.0f; }

  if (s11_out != 0)
  {
    float refl_m = sum_refl * inv_avg;
    if (refl_m > 2048.0f) { refl_m = 2048.0f; }
    s11_out->re       = sum_re11 * inv_avg;
    s11_out->im       = sum_im11 * inv_avg;
    s11_out->ref_mag  = (uint16_t)(ref_m + 0.5f);
    s11_out->refl_mag = (uint16_t)(refl_m + 0.5f);
  }

  if (s21_out != 0)
  {
    float thru_m = sum_thru * inv_avg;
    if (thru_m > 2048.0f) { thru_m = 2048.0f; }
    s21_out->re       = sum_re21 * inv_avg;
    s21_out->im       = sum_im21 * inv_avg;
    s21_out->ref_mag  = (uint16_t)(ref_m + 0.5f);
    s21_out->thru_mag = (uint16_t)(thru_m + 0.5f);
  }
}

static int32_t rf_rx_scale_iq_to_i32(float v)
{
  /* Escala fija x64: preserva ~22-25 bits de rango dinamico en int32_t sin riesgo de overflow
     (maximo teorico de 500 muestras 12-bit = 1.024e6 -> x64 = 6.55e7 << INT32_MAX) */
  float s = v * 64.0f;
  if (s > 1073741824.0f)  { return 1073741824L; }
  if (s < -1073741824.0f) { return -1073741824L; }
  return (s >= 0.0f) ? (int32_t)(s + 0.5f) : (int32_t)(s - 0.5f);
}

void rf_rx_measure_raw_v2(rf_rx_raw_v2_t *out)
{
  if (out == 0)
  {
    return;
  }

  /* Unica rafaga DMA1_Ch1 circular continua: 21 bloques = 7.000 ms coherentes en fase */
  rf_rx_set_path(RF_PATH_ECAL_OPEN);
  dma_start_circular();
  uint8_t half_idx = 0U;

  /* 1. ECAL_OPEN -> fwd0 (referencia interna) */
  for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
  {
    (void)dma_wait_next_half(&half_idx);
  }
  float ref_i = 0.0f;
  float ref_q = 0.0f;
  for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
  {
    const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
    demod_block_accum(blk, &ref_i, &ref_q);
  }

  /* 2. REFL -> rev0 (reflexion Puerto 1) sin detener ADC ni DMA */
  rf_rx_set_path(RF_PATH_REFL);
  for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
  {
    (void)dma_wait_next_half(&half_idx);
  }
  float refl_i = 0.0f;
  float refl_q = 0.0f;
  for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
  {
    const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
    demod_block_accum(blk, &refl_i, &refl_q);
  }

  /* 3. THRU -> rev1 (transmision Puerto 2) sin detener ADC ni DMA */
  rf_rx_set_path(RF_PATH_THRU);
  for (uint32_t k = 0U; k < RF_SETTLE_BLOCKS; k++)
  {
    (void)dma_wait_next_half(&half_idx);
  }
  float thru_i = 0.0f;
  float thru_q = 0.0f;
  for (uint32_t k = 0U; k < RF_MEAS_BLOCKS; k++)
  {
    const volatile uint16_t *blk = dma_wait_next_half(&half_idx);
    demod_block_accum(blk, &thru_i, &thru_q);
  }

  dma_channel_enable(DMA1_CHANNEL1, FALSE);

  out->fwd0_re = rf_rx_scale_iq_to_i32(ref_i);
  out->fwd0_im = rf_rx_scale_iq_to_i32(ref_q);
  out->rev0_re = rf_rx_scale_iq_to_i32(refl_i);
  out->rev0_im = rf_rx_scale_iq_to_i32(refl_q);
  out->rev1_re = rf_rx_scale_iq_to_i32(thru_i);
  out->rev1_im = rf_rx_scale_iq_to_i32(thru_q);

  /* Proteccion contra division por cero en el host (rev0/fwd0, rev1/fwd0) */
  if (out->fwd0_re == 0L && out->fwd0_im == 0L)
  {
    out->fwd0_re = 1L;
  }
}
