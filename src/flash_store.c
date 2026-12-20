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

typedef struct __attribute__((aligned(4)))
{
  uint32_t  magic;
  uint32_t  version;
  uint32_t  range_idx;
  uint32_t  f_start;
  uint32_t  f_stop;
  uint32_t  num_points;
  uint32_t  s21_flags;                      /* CAL_S21_FLAG_THRU | CAL_S21_FLAG_ISOLN */
  cal_cpx_t e_t[CAL_S21_MAX_POINTS];        /* 101 * 8 B = 808 B */
  cal_cpx_t e_x[CAL_S21_MAX_POINTS];        /* 101 * 8 B = 808 B */
  uint32_t  crc32;                          /* CRC32 IEEE 802.3 sobre los 1644 B previos */
} flash_s21_record_t;

_Static_assert((sizeof(flash_s21_record_t) % 4U) == 0U,
               "flash_s21_record_t debe ser multiplo exacto de 4 bytes");
_Static_assert(sizeof(flash_s21_record_t) <= 2048U,
               "flash_s21_record_t exceeds 2KB sector");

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

/* ==================== Persistencia S21 en S21_FLASH (0x08036000 - 0x08038FFF) ==================== */

static uint32_t crc32_compute_s21_record(const flash_s21_record_t *rec)
{
  uint32_t crc = 0xFFFFFFFFUL;
  crc = crc32_update(crc, (const uint8_t *)rec, (uint32_t)offsetof(flash_s21_record_t, crc32));
  return crc ^ 0xFFFFFFFFUL;
}

static uint8_t flash_s21_integrity_ok(uint8_t slot)
{
  if (slot >= FLASH_S21_SLOTS)
  {
    return 0U;
  }

  const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR(slot);
  if (rec->magic      != FLASH_S21_MAGIC    ||
      rec->version    != FLASH_S21_VERSION  ||
      rec->range_idx  != (uint32_t)slot     ||
      rec->num_points != CAL_S21_MAX_POINTS ||
      rec->f_stop     <= rec->f_start       ||
      (rec->s21_flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return 0U;
  }

  return (crc32_compute_s21_record(rec) == rec->crc32) ? 1U : 0U;
}

static flash_status_type program_zero_words(uint32_t dst_addr, uint32_t byte_len)
{
  for (uint32_t off = 0U; off < byte_len; off += 4U)
  {
    flash_status_type st = flash_word_program(dst_addr + off, 0UL);
    if (st != FLASH_OPERATE_DONE)
    {
      return st;
    }
  }
  return FLASH_OPERATE_DONE;
}

uint8_t flash_store_save_s21(uint8_t slot, uint32_t f_start, uint32_t f_stop,
                             uint32_t num_points, uint32_t s21_flags,
                             const cal_cpx_t *e_t, const cal_cpx_t *e_x)
{
  if (slot >= FLASH_S21_SLOTS || e_t == 0 || num_points != CAL_S21_MAX_POINTS ||
      f_stop <= f_start || (s21_flags & CAL_S21_FLAG_THRU) == 0UL)
  {
    return 0U;
  }

  const uint32_t slot_addr = S21_SLOT_ADDR(slot);
  const uint32_t s21_end   = FLASH_S21_BASE + ((uint32_t)FLASH_S21_SLOTS * FLASH_S21_SLOT_SIZE);
  if (slot_addr < FLASH_S21_BASE || (slot_addr + FLASH_S21_SLOT_SIZE) > s21_end)
  {
    return 0U;
  }

  /* Normaliza banderas: si e_x == NULL o ISOLN no pedido, graba E_X en cero deterministico */
  uint32_t clean_flags = CAL_S21_FLAG_THRU;
  uint8_t  has_isoln   = ((s21_flags & CAL_S21_FLAG_ISOLN) != 0UL && e_x != 0) ? 1U : 0U;
  if (has_isoln != 0U)
  {
    clean_flags |= CAL_S21_FLAG_ISOLN;
  }

  const uint32_t vec_bytes = (uint32_t)(CAL_S21_MAX_POINTS * sizeof(cal_cpx_t)); /* 808 B */

  uint32_t header[7];
  header[0] = FLASH_S21_MAGIC;
  header[1] = FLASH_S21_VERSION;
  header[2] = (uint32_t)slot;
  header[3] = f_start;
  header[4] = f_stop;
  header[5] = num_points;
  header[6] = clean_flags;

  /* Calcula CRC32 sin reservar copias grandes en stack */
  uint32_t crc = 0xFFFFFFFFUL;
  crc = crc32_update(crc, (const uint8_t *)header, (uint32_t)sizeof(header));
  crc = crc32_update(crc, (const uint8_t *)e_t, vec_bytes);
  if (has_isoln != 0U)
  {
    crc = crc32_update(crc, (const uint8_t *)e_x, vec_bytes);
  }
  else
  {
    const uint8_t zero4[4] = { 0U, 0U, 0U, 0U };
    for (uint32_t off = 0U; off < vec_bytes; off += 4U)
    {
      crc = crc32_update(crc, zero4, 4U);
    }
  }
  crc ^= 0xFFFFFFFFUL;

  /* Detiene DMA1_Ch1 e interrupciones durante borrado/programacion del sector de 2 KB */
  dma_channel_enable(DMA1_CHANNEL1, FALSE);
  __disable_irq();

  flash_unlock();
  flash_flag_clear(FLASH_ODF_FLAG | FLASH_PRGMERR_FLAG | FLASH_EPPERR_FLAG);

  /* 1. Borra UNICAMENTE el sector de 2 KB perteneciente a esta ranura en S21_FLASH */
  flash_status_type st = flash_sector_erase(slot_addr);

  /* 2. Programa cabecera + flags + E_T[101] + E_X[101] + CRC32 palabra por palabra */
  if (st == FLASH_OPERATE_DONE)
  {
    st = program_words_from_bytes(slot_addr, header, (uint32_t)sizeof(header));
  }
  if (st == FLASH_OPERATE_DONE)
  {
    st = program_words_from_bytes(slot_addr + (uint32_t)offsetof(flash_s21_record_t, e_t),
                                  e_t, vec_bytes);
  }
  if (st == FLASH_OPERATE_DONE)
  {
    uint32_t ex_addr = slot_addr + (uint32_t)offsetof(flash_s21_record_t, e_x);
    if (has_isoln != 0U)
    {
      st = program_words_from_bytes(ex_addr, e_x, vec_bytes);
    }
    else
    {
      st = program_zero_words(ex_addr, vec_bytes);
    }
  }
  if (st == FLASH_OPERATE_DONE)
  {
    st = flash_word_program(slot_addr + (uint32_t)offsetof(flash_s21_record_t, crc32), crc);
  }

  flash_lock();
  __DSB();
  __ISB();
  __enable_irq();

  if (st != FLASH_OPERATE_DONE)
  {
    return 0U;
  }

  /* 3. Verificacion estricta leyendo de vuelta desde S21_FLASH */
  const flash_s21_record_t *rec = (const flash_s21_record_t *)slot_addr;
  if (rec->magic      != FLASH_S21_MAGIC   ||
      rec->version    != FLASH_S21_VERSION ||
      rec->range_idx  != (uint32_t)slot    ||
      rec->f_start    != f_start           ||
      rec->f_stop     != f_stop            ||
      rec->num_points != num_points        ||
      rec->s21_flags  != clean_flags       ||
      rec->crc32      != crc)
  {
    return 0U;
  }

  if (memcmp(rec->e_t, e_t, vec_bytes) != 0)
  {
    return 0U;
  }
  if (has_isoln != 0U)
  {
    if (memcmp(rec->e_x, e_x, vec_bytes) != 0)
    {
      return 0U;
    }
  }

  if (crc32_compute_s21_record(rec) != rec->crc32)
  {
    return 0U;
  }

  return 1U;
}

uint32_t flash_store_get_s21_flags(uint8_t slot)
{
  if (!flash_s21_integrity_ok(slot))
  {
    return 0UL;
  }
  const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR(slot);
  return rec->s21_flags;
}

uint8_t flash_store_get_s21_slot_info(uint8_t slot, uint32_t *f_start_out,
                                      uint32_t *f_stop_out, uint32_t *flags_out)
{
  if (!flash_s21_integrity_ok(slot))
  {
    return 0U;
  }
  const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR(slot);
  if (f_start_out != 0) { *f_start_out = rec->f_start;   }
  if (f_stop_out  != 0) { *f_stop_out  = rec->f_stop;    }
  if (flags_out   != 0) { *flags_out   = rec->s21_flags; }
  return 1U;
}

uint8_t flash_store_load_s21(uint8_t slot, uint32_t f_start, uint32_t f_stop)
{
  if (!flash_s21_integrity_ok(slot))
  {
    return 0U;
  }
  const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR(slot);
  if (rec->f_start != f_start || rec->f_stop != f_stop)
  {
    return 0U;
  }

  const cal_cpx_t *ex_ptr = ((rec->s21_flags & CAL_S21_FLAG_ISOLN) != 0UL) ? rec->e_x : 0;
  return cal_s21_load_tables(slot, rec->num_points, rec->s21_flags, rec->e_t, ex_ptr);
}

int8_t flash_store_get_s21_term_at_freq(uint32_t freq_hz, cal_s21_term_t *term_out)
{
  if (term_out == 0)
  {
    return -1;
  }

  int8_t   best_slot = -1;
  uint32_t best_span = 0xFFFFFFFFUL;
  uint8_t  target_hi = (freq_hz >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;

  for (uint8_t s = 0U; s < FLASH_S21_SLOTS; s++)
  {
    if (!flash_s21_integrity_ok(s))
    {
      continue;
    }
    const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR(s);
    if (freq_hz < rec->f_start || freq_hz > rec->f_stop)
    {
      continue;
    }
    /* Prioriza ranuras puras de un solo lado de 140 MHz; evita mezclar Si5351A y ADF4350 */
    uint8_t rec_lo_hi = (rec->f_start >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;
    uint8_t rec_hi_hi = (rec->f_stop  >= CAL_S21_CROSSOVER_HZ) ? 1U : 0U;
    if (rec_lo_hi != target_hi || rec_hi_hi != target_hi)
    {
      continue;
    }

    uint32_t span = rec->f_stop - rec->f_start;
    if (best_slot < 0 || span < best_span)
    {
      best_slot = (int8_t)s;
      best_span = span;
    }
  }

  if (best_slot < 0)
  {
    return -1;
  }

  const flash_s21_record_t *rec = (const flash_s21_record_t *)S21_SLOT_ADDR((uint8_t)best_slot);
  const cal_cpx_t *ex_ptr = ((rec->s21_flags & CAL_S21_FLAG_ISOLN) != 0UL) ? rec->e_x : 0;
  if (!cal_s21_interp_terms(rec->f_start, rec->f_stop, rec->num_points,
                            rec->s21_flags, rec->e_t, ex_ptr, freq_hz, term_out))
  {
    return -1;
  }

  return best_slot;
}
