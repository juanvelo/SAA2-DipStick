/**
  * @file     flash_store.c
  * @brief    Persistencia multi-ranura (6 x 4 KB en 0x08039000..0x0803EFFF) de
  *           calibracion OSL en Flash interna del AT32F403A con verificacion CRC32.
  */

#include "flash_store.h"
#include "at32f403a_407.h"
#include <math.h>
#include <stddef.h>
#include <string.h>

#define FLASH_PI_F      3.14159265359f
#define FLASH_TWO_PI_F  6.28318530718f

static int8_t g_active_cal_slot = -1;

typedef struct __attribute__((aligned(4)))
{
  uint32_t       magic;
  uint32_t       version;
  uint32_t       range_idx;
  uint32_t       f_start;
  uint32_t       f_stop;
  uint32_t       num_points;
  cal_osl_term_t terms[CAL_OSL_MAX_POINTS]; /* 101 * 24 B = 2424 B */
  uint32_t       crc32;                     /* CRC32 IEEE 802.3 de los 2448 B previos */
} flash_cal_record_t;

_Static_assert((sizeof(flash_cal_record_t) % 4U) == 0U,
               "flash_cal_record_t debe ser multiplo exacto de 4 bytes");
_Static_assert(sizeof(flash_cal_record_t) <= FLASH_STORE_SLOT_SIZE,
               "flash_cal_record_t excede los 4 KB de una ranura");

/* CRC32 estandar IEEE 802.3 (polinomio reflejado 0xEDB88320, 0 bytes de RAM) */
static uint32_t crc32_update(uint32_t crc, const uint8_t *data, uint32_t len)
{
  for (uint32_t i = 0U; i < len; i++)
  {
    crc ^= (uint32_t)data[i];
    for (uint8_t b = 0U; b < 8U; b++)
    {
      if ((crc & 1U) != 0U)
      {
        crc = (crc >> 1) ^ 0xEDB88320UL;
      }
      else
      {
        crc >>= 1;
      }
    }
  }
  return crc;
}

static uint32_t crc32_compute_flash_record(const flash_cal_record_t *rec)
{
  uint32_t crc = 0xFFFFFFFFUL;
  crc = crc32_update(crc, (const uint8_t *)rec, (uint32_t)offsetof(flash_cal_record_t, crc32));
  return crc ^ 0xFFFFFFFFUL;
}

static flash_status_type program_words_from_bytes(uint32_t dst_addr, const void *src, uint32_t byte_len)
{
  const uint8_t *p = (const uint8_t *)src;
  for (uint32_t off = 0U; off < byte_len; off += 4U)
  {
    uint32_t word = 0U;
    memcpy(&word, p + off, sizeof(word));
    flash_status_type st = flash_word_program(dst_addr + off, word);
    if (st != FLASH_OPERATE_DONE)
    {
      return st;
    }
  }
  return FLASH_OPERATE_DONE;
}

uint8_t flash_store_save_slot(uint8_t slot, uint32_t f_start, uint32_t f_stop,
                              uint32_t num_points, const cal_osl_term_t *terms)
{
  if (slot >= FLASH_STORE_NUM_SLOTS || terms == 0 || num_points != CAL_OSL_MAX_POINTS)
  {
    return 0U;
  }

  const uint32_t slot_addr   = CAL_SLOT_ADDR(slot);
  const uint32_t terms_bytes = (uint32_t)(CAL_OSL_MAX_POINTS * sizeof(cal_osl_term_t));

  /* Cabecera de 6 palabras (24 bytes) alineada a 32 bits */
  uint32_t header[6];
  header[0] = FLASH_STORE_MAGIC;
  header[1] = FLASH_STORE_VERSION;
  header[2] = (uint32_t)slot;
  header[3] = f_start;
  header[4] = f_stop;
  header[5] = num_points;

  /* Calcula CRC32 sobre cabecera + 101 coeficientes */
  uint32_t crc = 0xFFFFFFFFUL;
  crc = crc32_update(crc, (const uint8_t *)header, (uint32_t)sizeof(header));
  crc = crc32_update(crc, (const uint8_t *)terms, terms_bytes);
  crc ^= 0xFFFFFFFFUL;

  /* Detiene DMA1_Ch1 e interrupciones durante borrado/programacion de Flash */
  dma_channel_enable(DMA1_CHANNEL1, FALSE);
  __disable_irq();

  flash_unlock();
  flash_flag_clear(FLASH_ODF_FLAG | FLASH_PRGMERR_FLAG | FLASH_EPPERR_FLAG);

  flash_status_type st = FLASH_OPERATE_DONE;

  /* 1. Borra UNICAMENTE los 2 sectores de 2 KB pertenecientes a esta ranura */
  for (uint32_t s = 0U; s < FLASH_STORE_SECTORS_SLOT; s++)
  {
    uint32_t sec_addr = slot_addr + s * FLASH_STORE_SECTOR_SIZE;
    st = flash_sector_erase(sec_addr);
    if (st != FLASH_OPERATE_DONE)
    {
      break;
    }
  }

  /* 2. Programa palabra por palabra: cabecera, 101 coeficientes y CRC32 */
  if (st == FLASH_OPERATE_DONE)
  {
    st = program_words_from_bytes(slot_addr, header, (uint32_t)sizeof(header));
  }
  if (st == FLASH_OPERATE_DONE)
  {
    st = program_words_from_bytes(slot_addr + (uint32_t)offsetof(flash_cal_record_t, terms),
                                  terms, terms_bytes);
  }
  if (st == FLASH_OPERATE_DONE)
  {
    st = flash_word_program(slot_addr + (uint32_t)offsetof(flash_cal_record_t, crc32), crc);
  }

  flash_lock();
  __DSB();
  __ISB();
  __enable_irq();

  if (st != FLASH_OPERATE_DONE)
  {
    return 0U;
  }

  /* 3. Verificacion estricta leyendo de vuelta desde la ranura en Flash */
  const flash_cal_record_t *rec = (const flash_cal_record_t *)slot_addr;
  if (rec->magic      != FLASH_STORE_MAGIC   ||
      rec->version    != FLASH_STORE_VERSION ||
      rec->range_idx  != (uint32_t)slot      ||
      rec->f_start    != f_start             ||
      rec->f_stop     != f_stop              ||
      rec->num_points != num_points          ||
      rec->crc32      != crc)
  {
    return 0U;
  }

  if (memcmp(rec->terms, terms, terms_bytes) != 0)
  {
    return 0U;
  }

  if (crc32_compute_flash_record(rec) != rec->crc32)
  {
    return 0U;
  }

  return 1U;
}

uint8_t flash_store_slot_is_valid(uint8_t slot, uint32_t f_start, uint32_t f_stop)
{
  if (slot >= FLASH_STORE_NUM_SLOTS)
  {
    return 0U;
  }

  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(slot);
  if (rec->magic      != FLASH_STORE_MAGIC   ||
      rec->version    != FLASH_STORE_VERSION ||
      rec->range_idx  != (uint32_t)slot      ||
      rec->f_start    != f_start             ||
      rec->f_stop     != f_stop              ||
      rec->num_points != CAL_OSL_MAX_POINTS)
  {
    return 0U;
  }

  if (crc32_compute_flash_record(rec) != rec->crc32)
  {
    return 0U;
  }

  return 1U;
}

uint8_t flash_store_load_slot(uint8_t slot, uint32_t f_start, uint32_t f_stop)
{
  if (!flash_store_slot_is_valid(slot, f_start, f_stop))
  {
    return 0U;
  }

  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(slot);
  return cal_osl_load_terms(slot, rec->num_points, rec->terms);
}

static uint8_t flash_slot_integrity_ok(uint8_t slot)
{
  if (slot >= FLASH_STORE_NUM_SLOTS)
  {
    return 0U;
  }
  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(slot);
  if (rec->magic      != FLASH_STORE_MAGIC   ||
      rec->version    != FLASH_STORE_VERSION ||
      rec->num_points != CAL_OSL_MAX_POINTS  ||
      rec->f_stop     <= rec->f_start)
  {
    return 0U;
  }
  return (crc32_compute_flash_record(rec) == rec->crc32) ? 1U : 0U;
}

uint8_t flash_store_get_slot_info(uint8_t slot, uint32_t *f_start_out, uint32_t *f_stop_out)
{
  if (!flash_slot_integrity_ok(slot))
  {
    return 0U;
  }
  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(slot);
  if (f_start_out != 0) { *f_start_out = rec->f_start; }
  if (f_stop_out  != 0) { *f_stop_out  = rec->f_stop;  }
  return 1U;
}

static int8_t find_best_covering_slot(uint32_t req_lo, uint32_t req_hi)
{
  int8_t   best_slot = -1;
  uint32_t best_span = 0xFFFFFFFFUL;

  for (uint8_t s = 0U; s < FLASH_STORE_NUM_SLOTS; s++)
  {
    if (!flash_slot_integrity_ok(s))
    {
      continue;
    }
    const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(s);
    if (rec->f_start <= req_lo && rec->f_stop >= req_hi)
    {
      uint32_t span = rec->f_stop - rec->f_start;
      if (best_slot < 0 || span < best_span)
      {
        best_slot = (int8_t)s;
        best_span = span;
      }
    }
  }
  return best_slot;
}

static inline cal_cpx_t cpx_lerp(cal_cpx_t a, cal_cpx_t b, float t)
{
  float u = 1.0f - t;
  cal_cpx_t r = { a.re * u + b.re * t, a.im * u + b.im * t };
  return r;
}

/* Interpolacion polar (magnitud + fase desenvuelta por el arco mas corto [-pi, +pi])
   para e_track: preserva |e_track| y el angulo de fase sin acortar cuerdas en ranuras anchas. */
static cal_cpx_t cpx_lerp_polar(cal_cpx_t a, cal_cpx_t b, float t)
{
  if (t <= 0.0f) { return a; }
  if (t >= 1.0f) { return b; }

  float ma = sqrtf(a.re * a.re + a.im * a.im);
  float mb = sqrtf(b.re * b.re + b.im * b.im);
  if (ma < 1e-5f || mb < 1e-5f)
  {
    return cpx_lerp(a, b, t);
  }

  float pa = atan2f(a.im, a.re);
  float pb = atan2f(b.im, b.re);
  float dp = pb - pa;
  if (dp > FLASH_PI_F)       { dp -= FLASH_TWO_PI_F; }
  else if (dp < -FLASH_PI_F) { dp += FLASH_TWO_PI_F; }

  float mag = ma + (mb - ma) * t;
  float ang = pa + dp * t;
  cal_cpx_t r = { mag * cosf(ang), mag * sinf(ang) };
  return r;
}

static void interp_term_from_rec(const flash_cal_record_t *rec, uint32_t freq_hz, cal_osl_term_t *out)
{
  uint32_t f = freq_hz;
  if (f < rec->f_start) { f = rec->f_start; }
  if (f > rec->f_stop)  { f = rec->f_stop; }

  const uint32_t n_src = rec->num_points;
  /* Precision double para evitar errores de redondeo de 24 bits en rangos amplios (hasta 3 GHz) */
  double pos = ((double)(f - rec->f_start) * (double)(n_src - 1U)) /
               (double)(rec->f_stop - rec->f_start);
  if (pos < 0.0) { pos = 0.0; }

  uint32_t a = (uint32_t)pos;
  if (a >= n_src) { a = n_src - 1U; }
  uint32_t b = (a + 1U < n_src) ? (a + 1U) : a;
  float t = (float)(pos - (double)a);
  if (t < 0.0f) { t = 0.0f; }
  if (t > 1.0f) { t = 1.0f; }

  out->e00     = cpx_lerp(rec->terms[a].e00,           rec->terms[b].e00,     t);
  out->e11     = cpx_lerp(rec->terms[a].e11,           rec->terms[b].e11,     t);
  out->e_track = cpx_lerp_polar(rec->terms[a].e_track, rec->terms[b].e_track, t);
}

int8_t flash_store_get_active_slot(void)
{
  return g_active_cal_slot;
}

const cal_osl_term_t *flash_store_get_slot_terms(uint8_t slot, uint32_t *f_start_out, uint32_t *f_stop_out)
{
  if (!flash_slot_integrity_ok(slot))
  {
    return 0;
  }
  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR(slot);
  if (f_start_out != 0) { *f_start_out = rec->f_start; }
  if (f_stop_out  != 0) { *f_stop_out  = rec->f_stop;  }
  return rec->terms;
}

uint8_t flash_store_has_cal_for_range(uint32_t band_lo, uint32_t band_hi)
{
  return (find_best_covering_slot(band_lo, band_hi) >= 0) ? 1U : 0U;
}

int8_t flash_store_load_best_for_range(uint8_t band_id,
                                       uint32_t sweep_lo, uint32_t sweep_hi,
                                       uint32_t band_lo,  uint32_t band_hi)
{
  if (sweep_hi <= sweep_lo)
  {
    g_active_cal_slot = -1;
    return -1;
  }

  int8_t slot = find_best_covering_slot(sweep_lo, sweep_hi);
  if (slot < 0)
  {
    slot = find_best_covering_slot(band_lo, band_hi);
  }
  if (slot < 0)
  {
    g_active_cal_slot = -1;
    return -1;
  }

  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR((uint8_t)slot);

  /* Carga directa 1:1 si los limites coinciden exactamente */
  if (rec->f_start == sweep_lo && rec->f_stop == sweep_hi)
  {
    (void)cal_osl_load_terms(band_id, rec->num_points, rec->terms);
    g_active_cal_slot = slot;
    return slot;
  }

  /* Interpolacion polar de alta precision sobre los 101 puntos del barrido actual */
  for (uint32_t i = 0U; i < CAL_OSL_MAX_POINTS; i++)
  {
    uint32_t f = sweep_lo + (uint32_t)(((uint64_t)(sweep_hi - sweep_lo) * i) / (CAL_OSL_MAX_POINTS - 1U));
    cal_osl_term_t interp;
    interp_term_from_rec(rec, f, &interp);
    cal_osl_set_term(i, interp);
  }

  cal_osl_activate_loaded(band_id, CAL_OSL_MAX_POINTS);
  g_active_cal_slot = slot;
  return slot;
}

int8_t flash_store_get_term_at_freq(uint32_t freq_hz, cal_osl_term_t *term_out)
{
  if (term_out == 0)
  {
    return -1;
  }

  int8_t slot = find_best_covering_slot(freq_hz, freq_hz);
  if (slot < 0)
  {
    return -1;
  }

  const flash_cal_record_t *rec = (const flash_cal_record_t *)CAL_SLOT_ADDR((uint8_t)slot);
  interp_term_from_rec(rec, freq_hz, term_out);
  return slot;
}
