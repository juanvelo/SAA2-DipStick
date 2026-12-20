/**
  * @file     input.c
  * @brief    Implementacion de la capa de entrada unificada (botones + XPT2046).
  */

#include "input.h"
#include "touch.h"
#include "ui_menu.h"
#include "at32f403a_407.h"

/* Orientacion 180 deg (SMA arriba): LEFT = PB13, CENTER = PB12, RIGHT = PB11 */
#define BTN_PORT             GPIOB
#define BTN_LEFT_PIN         GPIO_PINS_13
#define BTN_CENTER_PIN       GPIO_PINS_12
#define BTN_RIGHT_PIN        GPIO_PINS_11

#define BTN_MASK_LEFT        (1U << 0)
#define BTN_MASK_CENTER      (1U << 1)
#define BTN_MASK_RIGHT       (1U << 2)

#define BTN_DEBOUNCE_MS      20U
#define BTN_LONG_BACK_MS     800U
#define BTN_REP_DELAY_MS     400U
#define BTN_REP_SLOW_MS      120U
#define BTN_REP_FAST_MS      60U

#define TOUCH_DRAG_MS        45U
#define TOUCH_TAP_DEBOUNCE   180U

static uint8_t  g_btn_stable       = 0U;
static uint8_t  g_btn_last_raw     = 0U;
static uint32_t g_btn_deb_ms       = 0U;

static uint32_t g_center_press_ms  = 0U;
static uint8_t  g_center_back_sent = 0U;

static uint8_t  g_rep_dir          = 0U; /* 1 = PREV, 2 = NEXT */
static uint32_t g_rep_start_ms     = 0U;
static uint32_t g_rep_last_ms      = 0U;
static uint16_t g_rep_count        = 0U;

static uint8_t  g_touch_was_down   = 0U;
static uint8_t  g_touch_need_up    = 0U;
static uint8_t  g_drag_enabled     = 0U;
static uint8_t  g_invert_lr        = 0U;
static uint8_t  g_softkey_count    = 4U;
static uint32_t g_touch_lock_until = 0U;
static uint32_t g_touch_last_ms    = 0U;

static uint8_t read_buttons_raw(void)
{
  uint8_t s = 0U;
  uint8_t l_pressed = (gpio_input_data_bit_read(BTN_PORT, BTN_LEFT_PIN) == RESET) ? 1U : 0U;
  uint8_t r_pressed = (gpio_input_data_bit_read(BTN_PORT, BTN_RIGHT_PIN) == RESET) ? 1U : 0U;
  if (g_invert_lr != 0U)
  {
    uint8_t tmp = l_pressed;
    l_pressed   = r_pressed;
    r_pressed   = tmp;
  }
  if (l_pressed != 0U)                                             { s |= BTN_MASK_LEFT;   }
  if (gpio_input_data_bit_read(BTN_PORT, BTN_CENTER_PIN) == RESET) { s |= BTN_MASK_CENTER; }
  if (r_pressed != 0U)                                             { s |= BTN_MASK_RIGHT;  }
  return s;
}

void input_init(void)
{
  gpio_init_type gpio_init_struct;

  crm_periph_clock_enable(CRM_GPIOB_PERIPH_CLOCK, TRUE);

  gpio_default_para_init(&gpio_init_struct);
  gpio_init_struct.gpio_pins = BTN_LEFT_PIN | BTN_CENTER_PIN | BTN_RIGHT_PIN;
  gpio_init_struct.gpio_mode = GPIO_MODE_INPUT;
  gpio_init_struct.gpio_pull = GPIO_PULL_UP;
  gpio_init(BTN_PORT, &gpio_init_struct);
}

void input_screen_lockout(uint32_t now_ms, uint32_t lock_ms)
{
  g_touch_lock_until = now_ms + lock_ms;
  g_touch_need_up    = 1U;
  g_rep_dir          = 0U;
}

void input_set_drag_mode(uint8_t enable_drag)
{
  g_drag_enabled = (enable_drag != 0U) ? 1U : 0U;
}

void input_set_invert_lr(uint8_t invert)
{
  g_invert_lr = (invert != 0U) ? 1U : 0U;
}

void input_set_softkey_count(uint8_t count)
{
  g_softkey_count = (count == 5U) ? 5U : 4U;
}

void input_wait_idle(uint32_t (*millis_fn)(void))
{
  uint32_t idle_start = millis_fn();
  while (1)
  {
    if (read_buttons_raw() != 0U || touch_is_pressed())
    {
      idle_start = millis_fn();
    }
    else if ((uint32_t)(millis_fn() - idle_start) >= 35U)
    {
      break;
    }
  }
  uint32_t now = millis_fn();
  g_btn_stable       = 0U;
  g_btn_last_raw     = 0U;
  g_btn_deb_ms       = now;
  g_center_back_sent = 0U;
  g_rep_dir          = 0U;
  g_touch_was_down   = 0U;
  g_touch_need_up    = 0U;
  g_touch_last_ms    = now;
}

input_event_t input_poll(uint32_t now_ms)
{
  input_event_t ev;
  ev.type    = IN_NONE;
  ev.x       = 0U;
  ev.y       = 0U;
  ev.key_idx = 0U;
  ev.repeat  = 1U;

  /* ---------- 1. Botones fisicos (PB13 LEFT, PB12 CENTER, PB11 RIGHT) ---------- */
  uint8_t raw = read_buttons_raw();
  if (raw != g_btn_last_raw)
  {
    g_btn_last_raw = raw;
    g_btn_deb_ms   = now_ms;
  }
  else if (raw != g_btn_stable && (uint32_t)(now_ms - g_btn_deb_ms) >= BTN_DEBOUNCE_MS)
  {
    uint8_t pressed  = (uint8_t)(raw & (uint8_t)(~g_btn_stable));
    uint8_t released = (uint8_t)(g_btn_stable & (uint8_t)(~raw));
    g_btn_stable = raw;

    if ((pressed & BTN_MASK_LEFT) != 0U)
    {
      g_rep_dir      = 1U;
      g_rep_start_ms = now_ms;
      g_rep_last_ms  = now_ms;
      g_rep_count    = 0U;
      ev.type        = IN_PREV;
      ev.repeat      = 1U;
      return ev;
    }
    if ((pressed & BTN_MASK_RIGHT) != 0U)
    {
      g_rep_dir      = 2U;
      g_rep_start_ms = now_ms;
      g_rep_last_ms  = now_ms;
      g_rep_count    = 0U;
      ev.type        = IN_NEXT;
      ev.repeat      = 1U;
      return ev;
    }

    if ((released & BTN_MASK_LEFT) != 0U && g_rep_dir == 1U)  { g_rep_dir = 0U; }
    if ((released & BTN_MASK_RIGHT) != 0U && g_rep_dir == 2U) { g_rep_dir = 0U; }

    if ((pressed & BTN_MASK_CENTER) != 0U)
    {
      g_center_press_ms  = now_ms;
      g_center_back_sent = 0U;
    }
    if ((released & BTN_MASK_CENTER) != 0U)
    {
      if (g_center_back_sent == 0U)
      {
        ev.type = IN_CLICK;
        return ev;
      }
      g_center_back_sent = 0U;
    }
  }

  /* CENTER mantenido >= 0.8 s -> IN_BACK (sin disparar IN_CLICK al soltar) */
  if ((g_btn_stable & BTN_MASK_CENTER) != 0U && g_center_back_sent == 0U)
  {
    if ((uint32_t)(now_ms - g_center_press_ms) >= BTN_LONG_BACK_MS)
    {
      g_center_back_sent = 1U;
      ev.type = IN_BACK;
      return ev;
    }
  }

  /* Auto-repeticion acelerada de LEFT / RIGHT al mantener > 400 ms (igual que dt_jog_hold) */
  if (g_rep_dir != 0U)
  {
    uint8_t still_held = (g_rep_dir == 1U) ? ((g_btn_stable & BTN_MASK_LEFT) != 0U)
                                           : ((g_btn_stable & BTN_MASK_RIGHT) != 0U);
    if (!still_held)
    {
      g_rep_dir = 0U;
    }
    else if ((uint32_t)(now_ms - g_rep_start_ms) >= BTN_REP_DELAY_MS)
    {
      uint32_t period = (g_rep_count < 8U) ? BTN_REP_SLOW_MS : BTN_REP_FAST_MS;
      if ((uint32_t)(now_ms - g_rep_last_ms) >= period)
      {
        g_rep_last_ms = now_ms;
        g_rep_count++;
        ev.type   = (g_rep_dir == 1U) ? IN_PREV : IN_NEXT;
        ev.repeat = (g_rep_count < 20U) ? 1U : ((g_rep_count < 40U) ? 3U : 6U);
        return ev;
      }
    }
  }

  /* ---------- 2. Panel tactil XPT2046 ---------- */
  uint8_t pressed_now = touch_is_pressed();
  if (!pressed_now)
  {
    g_touch_was_down = 0U;
    g_touch_need_up  = 0U;
    return ev;
  }

  /* Respeta el bloqueo post-cambio de pantalla */
  if ((int32_t)(now_ms - g_touch_lock_until) < 0)
  {
    g_touch_was_down = 1U;
    return ev;
  }
  if (g_touch_need_up != 0U)
  {
    return ev;
  }

  /* Limite de tasa: arrastre rapido (45 ms) solo si drag esta habilitado, si no toque discreto */
  if (g_touch_was_down != 0U)
  {
    if (!g_drag_enabled)
    {
      return ev;
    }
    if ((uint32_t)(now_ms - g_touch_last_ms) < TOUCH_DRAG_MS)
    {
      return ev;
    }
  }
  else if ((uint32_t)(now_ms - g_touch_last_ms) < TOUCH_TAP_DEBOUNCE && !g_drag_enabled)
  {
    return ev;
  }

  touch_point_t tp;
  if (!touch_read(&tp))
  {
    return ev;
  }

  uint8_t was_down = g_touch_was_down;
  g_touch_was_down = 1U;
  g_touch_last_ms  = now_ms;

  /* Clasifica por zona de pantalla: encabezado, soft keys o contenido */
  if (tp.y < DT_STATUS_H)
  {
    if (!was_down)
    {
      ev.type = IN_HEADER_TAP;
      ev.x    = tp.x;
      ev.y    = tp.y;
    }
    return ev;
  }

  if (tp.y >= DT_KEYS_Y)
  {
    if (!was_down)
    {
      int8_t k = (g_softkey_count == 5U) ? ui_dt_soft_key5_at(tp.x, tp.y)
                                         : ui_dt_soft_key_at(tp.x, tp.y);
      if (k >= 0)
      {
        ev.type    = IN_SOFTKEY;
        ev.key_idx = (uint8_t)k;
        ev.x       = tp.x;
        ev.y       = tp.y;
      }
    }
    return ev;
  }

  /* Area de contenido (permite arrastre si g_drag_enabled == 1, o toque unico si 0) */
  if (!was_down || g_drag_enabled)
  {
    ev.type = IN_TAP;
    ev.x    = tp.x;
    ev.y    = tp.y;
  }

  return ev;
}
