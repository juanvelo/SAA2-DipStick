# SAA2-DipStick v1.1.0

**Native bare-metal DipStick-style antenna & RF transmission analyzer firmware for Zeenko NanoVNA-SAA2 (2.8") and Zeenko SAA-2N (4.0") — Artery AT32F403A**  
**By HJ4JCV** — Licensed under **[GNU GPL v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**  
Repository: <https://github.com/Juanvelo/SAA2-DipStick>

SAA2-DipStick brings the intuitive **DipStick** field-analyzer workflow to the **Artery AT32F403A** (Cortex-M4F @ 120 MHz with hardware FPU, Si5351A `50 kHz – 140 MHz`, and dual ADF4350 `140 MHz – 3 GHz`). Written from scratch in lightweight bare-metal C (`~118 KB` Flash, `~17.2 KB` static RAM, zero `malloc`, zero RTOS overhead), it provides full **dual input control** (resistive touchscreen + 3 physical buttons) and **live bilingual English / Spanish UI**.

---

## Dual Hardware Support (v1.1.0)

Both hardware variants are built from the same multi-target codebase:

| Target Hardware | Display & Touch | Release Binary | Build Target |
|---|---|---|---|
| **NanoVNA-SAA2 (2.8")** | `320×240` ILI9341 + XPT2046 | `SAA2-DipStick-v1.1.0.bin` | `TARGET=SAA2` (default) |
| **Zeenko SAA-2N (4.0")** | `480×320` native **ST7796S** (SPI1 @ **30 MHz**, `DIV_4`) + XPT2046 (`DIV_128`) | `SAA2N-DipStick-v1.1.0.bin` | `TARGET=SAA2N` |

On the **Zeenko SAA-2N**, all **9 screens**, the 2×5 Main Menu, range/band pickers, calibration wizards, and numeric keypads scale natively to **`480×320`** with no border clipping and full-area touch mapping (`0..479 × 0..319`).

---

## What's New in v1.1.0

- **New `09 S21 / Filter` Mode (both SAA-2 and SAA-2N):**
  - 4 cyclic views via soft key: **`LOGMAG`** (`0` to `-80 dB` with automatic `-3 dB` reference line and passband `BW`), **`PHASE`** (`-180°` to `+180°` with clean wrap-around suppression), **`Z-SER`** (series impedance `|Z|` on `1 Ω – 10 kΩ` log grid + `R ± jX` for common-mode chokes and baluns), and **`S21+SWR`** (simultaneous dual-trace S21 in yellow + S11 SWR 1–5 in cyan).
  - Flexible sweep range picker (`Custom Start/Stop` numeric keypad in `kHz`/`MHz`, Active Band, or `R0–R5`), interactive touch/button marker (`[PEAK]` / `[MAN]`), and expanded **`416×192 px`** plot on SAA-2N (`276×140 px` on SAA-2).
- **Dedicated S21 Calibration (`THRU` / `ISOLN`) & Slot Badges in `04 Calibrate`:**
  - Stored in its own CRC32-protected `S21_FLASH` region (`0x08036000`) with independent badges shown next to each slot (`R0–R5`):

  | Badge | Meaning | When to Use |
  |---|---|---|
  | **`+TI`** | **Thru + Isolation** saved (Port 1–Port 2 jumper + 50 Ω loads on both ports) | Best noise floor for high-attenuation filters and deep stopbands |
  | **`+T`** | **Thru only** saved (Isolation step skipped) | Ideal when only one 50 Ω load is available; fully valid for standard insertion loss checks |

- **Unified Calibration Return Flow (`04 Calibrate`):**
  - Finishing or cancelling **S11 (`OSL`)** calibration now returns directly to **`SCR_CAL_SETUP`** with the active slot still highlighted and all 5 soft keys (`^ v OSL S21 MENU`) active—matching `S21` behavior so you can calibrate **`OSL` → `S21`** sequentially on the same slot.
- **Flicker-Free SWR Meter in `05 Tune Mode`:**
  - Differential delta bar rendering (`tune_update_meter_delta()`) and star-rating caching eliminate bar flicker on both 2.8" and 4.0" displays.
- **Preserved Flash Layout:**
  - Upgrading from v1.0.0 to v1.1.0 keeps your existing **`CAL_FLASH`** (`0x08039000`) and **`CFG_FLASH`** (`0x0803F000`) intact, while adding **`S21_FLASH`** (`0x08036000`) without touching the factory bootloader (`0x08000000 – 0x08003FFF`).

---

## Features (9/9 Hardware-Verified Tools)

- **Bilingual UI (English default / Spanish):** Switch live in `08 Settings -> Language` with persistence in Flash (`CFG_FLASH`).
- **Dual Input Control:** Every screen, picker, and numeric keypad works seamlessly via touchscreen (`XPT2046`) or the 3 physical buttons (`LEFT`, `CENTER`, `RIGHT` — with accelerated auto-repeat and optional `L/R` inversion).
- **24 Predefined Bands + ITU Regions (R1/R2/R3):** HF (`160m–10m`), VHF/UHF (`6m–23cm`), LoRa/ISM (`433/868/915`), and Other Services (`Airband`, `MURS`, `Marine`, `GMRS/FRS`, `CB`) with mode targets (`BAND`, `CW`, `DIGI`, `SSB`, `AM`, `FM`).
- **5 Official DipStick Color Themes:** `DT` (dark + yellow), `NIGHT`, `DAY`, `PHOSPHOR`, and `CB SAFE`.

| # | Screen | Capabilities |
|---|---|---|
| **01** | **Antenna** | Real-time `SWR AT TARGET`, 5-star rating (`GOOD`/`OK`/`HIGH`/`FLAT`/`OPEN`), parabolic resonance dip finder, trim guidance (`SHORTEN / LENGTHEN %` or `ON TARGET!`), `BEST SWR`, `Z AT TARGET (R ± jX)`, `2:1 WIDTH`, `BAND EDGES`, and interactive mini SWR chart. |
| **02** | **SWR Chart** | Flicker-free 101-point SWR curve (1.0–5.0 with 2:1 guide), live `[MIN]` auto-marker or touch/button `[MAN]` manual marker, `RUN`/`HOLD`, and 3-decimal MHz readout with impedance `R ± jX`. |
| **03** | **Smith Chart** | Real-time complex reflection plot (`r = 0.5, 1, 2` and `x = ±1` clipped grid), `50 Ω` / `75 Ω` reference support, touch nearest-point `[MAN]` marker, and instant toggle with `SWR Chart`. |
| **04** | **Calibrate** | Guided 1-port **OSL** (`OPEN`, `SHORT`, `LOAD 50 Ω`) with vector wrong-piece detection (`dt_cal_check`) + 2-port **S21** (`THRU`, optional `ISOLN`) across 6 contiguous Flash slots (`R0–R5`, `50 kHz – 3 GHz`), unified return to `SCR_CAL_SETUP`, and automatic polar interpolation across all 24 bands. |
| **05** | **Tune Mode** | Continuous single-frequency measurement (`50 kHz – 3 GHz`), steps from `100 Hz` to `1 MHz`, series `L/C`, Return Loss (`dB`), `|Z|`, phase, `Q`, flicker-free differential analog SWR meter with best-SWR marker, and touch/button numeric keypad (`ENTER FREQ`). |
| **06** | **Cable Check** | 1-port cable length (`m`/`ft`) via unwrapped phase linear regression, far-end fault detection (`OPEN`, `SHORT`, `LOAD 50`, `LONG`), 5 coax velocity factor presets (`RG-58`, `RG-213`, `RG-316`, `RG-6`, `LMR-400`) + manual VF (`0.50–0.99`), and one-way loss (`RL/2` in dB) at `14 / 28 / 146 / 435 MHz`. |
| **07** | **Coax Test** | Two 1-port modes: **LOSS** (one-way `dB`, `% power` delivered to antenna, and `GOOD`/`FAIR`/`POOR` verdict across `14 / 50 / 146 / 435 MHz` + active band) and **Z0 O/S** (`OPEN` → `SHORT` characteristic impedance `Z0 = sqrt(|Z_open| * |Z_short|)` to distinguish `50 Ω` vs `75 Ω` coax + one-way delay in `ns`). |
| **08** | **Settings** | Persistent `Language`, `Theme`, `ITU Region`, `Reference (50/75 Ohm)`, `L/R Buttons (Normal/Inverted)`, and `About` screen — stored in Flash with CRC32 verification. |
| **09** | **S21 / Filter** | 2-port transmission analyzer (`50 kHz – 3 GHz`) with 4 cyclic views (`LOGMAG`, `PHASE`, `Z-SER`, `S21+SWR`), `-3 dB` bandwidth readout, custom `Start/Stop` keypad, and range picker (`Custom`, Active Band, `R0–R5`). |

---

## Safe Memory Map (AT32F403A — 256 KB Flash / 48 KB Safe RAM)

SAA2-DipStick strictly preserves the factory bootloader (`0x08000000 – 0x08003FFF`) and all calibration/settings Flash regions across firmware updates.

| Region | Address Range | Size | Purpose |
|---|---|---|---|
| **Factory Bootloader** | `0x08000000 – 0x08003FFF` | 16 KB | **Untouched** (factory USB DFU bootloader) |
| **Application (`FLASH`)** | `0x08004000 – 0x08035FFF` | 200 KB | Firmware image (`.isr_vector` strictly at `0x08004000`; v1.1.0 uses `~117.6 KB` SAA-2 / `~117.8 KB` SAA-2N, `>82 KB` free) |
| **S21 Cal (`S21_FLASH`)** | `0x08036000 – 0x08038FFF` | 12 KB | 6 independent S21 slots (`T0–T5`, 2 KB each, `E_T` + optional `E_X`, CRC32 protected — **preserved across updates**) |
| **OSL Cal (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 independent OSL slots (`R0–R5`, 4 KB each, CRC32 protected — **preserved across updates**) |
| **Settings (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Persistent user settings (Language, Theme, ITU, Z0, L/R, CRC32 protected — **preserved across updates**) |
| **Reserved** | `0x0803F800 – 0x0803FFFF` | 2 KB | Free trailing sector at top of 256 KB Flash |
| **Safe RAM** | `0x20000000 – 0x2000BFF7` | 48 KB | `_estack = 0x2000BFF8` (preserves 8-byte bootloader DFU magic; v1.1.0 static RAM = `17.2 KB`, free stack+heap = `31.2 KB`) |

---

## Flashing via DFU Mode

Download the prebuilt release binary matching your screen size from **[GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)**:
- **2.8" NanoVNA-SAA2 (`320×240`):** `SAA2-DipStick-v1.1.0.bin`
- **4.0" Zeenko SAA-2N (`480×320`):** `SAA2N-DipStick-v1.1.0.bin`

> **Entering DFU Mode:** Hold down the **right button (closest to the power switch)** while powering on the unit.

1. Power **OFF** the unit.
2. Enter DFU mode by holding down the **right button (closest to the power switch)** while switching the power **ON**. The screen stays white/blank — the device is now in **DFU bootloader mode**.
3. Connect the unit to your PC via USB.
4. Flash the `.bin` matching your screen size (2.8" vs 4.0") using **NanoVNA-QT** (`Device -> Flash firmware...`), **NanoVNA-App**, or **`dfu-util`** (the SAA-2/SAA-2N bootloader automatically programs starting at `0x08004000`).
5. Power-cycle the device. It boots directly into **SAA2-DipStick** in English (switch to Spanish anytime in `08 Settings -> Language`) while preserving your saved `S21_FLASH`, `CAL_FLASH`, and `CFG_FLASH` slots.

> **Tip:** To return to factory firmware at any time, re-enter DFU mode and flash your original factory `.bin`.

---

## Building from Source (Multi-Target: MSYS2 UCRT64 / PowerShell / Linux)

### Prerequisites
- **ARM GNU Toolchain** (`arm-none-eabi-gcc`, `arm-none-eabi-objcopy`, `arm-none-eabi-size`) in your `PATH`.
- **GNU Make** (on Windows, install via **[MSYS2](https://www.msys2.org/)** UCRT64 with `pacman -S make`).

### Clone & Compile Both Targets
```bash
git clone https://github.com/Juanvelo/SAA2-DipStick.git
cd SAA2-DipStick

# Build NanoVNA-SAA2 (2.8", 320x240) -> build/firmware.bin
make clean && make TARGET=SAA2

# Build Zeenko SAA-2N (4.0", 480x320) -> build/firmware_saa2n.bin
# (keeps build/firmware.bin intact using separate object directories)
make TARGET=SAA2N
```

From Windows PowerShell (invoking MSYS2 UCRT64):
```powershell
C:\msys64\usr\bin\bash.exe -lc "cd /c/dev/SAA2-DipStick && export PATH=/ucrt64/bin:/usr/bin:$PATH && make clean && make TARGET=SAA2 && make TARGET=SAA2N"
```

### Build Outputs & Standard Verification
Object files are isolated per target (`build/saa2/` and `build/saa2n/`), so both binaries coexist cleanly in `build/`:
- `build/firmware.bin` (`build/saa2/firmware.elf`, `build/saa2/firmware.map`) — **NanoVNA-SAA2 (2.8")**
- `build/firmware_saa2n.bin` (`build/saa2n/firmware_saa2n.elf`, `build/saa2n/firmware_saa2n.map`) — **Zeenko SAA-2N (4.0")**

Every release build is verified against strict bare-metal checks:
- Compiles cleanly under `-Wall -Wextra` with **0 errors and 0 compiler warnings**.
- **Zero dynamic allocation** (no `malloc` / `calloc` / `realloc` / `free` calls in `src/`).
- **Strict 7-bit ASCII** across all files in `src/` (bitmap font compatibility).
- Verified memory invariants: `.isr_vector = 0x08004000`, `_estack = 0x2000BFF8`, and untouched `S21_FLASH` / `CAL_FLASH` / `CFG_FLASH` regions.

---

## Credits & Acknowledgments

- **Jaap (PA5J):** Real-hardware testing, video documentation, and validation of the native `480×320` layout and S21 mode on the Zeenko SAA-2N.
- **Siegfried Jackstien (DG9BFC)** and the **`NanoVNA-V2@groups.io`** community for valuable feedback and suggestions.
- **Technical sparring & auditing collaborators** (Antigravity, Gemini, and adversarial verification workflow) for multi-target architecture, implementation, and build auditing.
- Inspired by and mathematically aligned with **[NanoVNA-DipStick](https://github.com/HamRadioDude/NanoVNA-DipStick)** by **HamRadioDude / Dude Tested**.
- Built upon the open-source RF VNA ecosystem pioneered by **NanoVNA** (**edy555** / **DiSlord**) and the **NanoVNA V2 / SAA-2** community.
- Includes minimal required CMSIS and peripheral driver files from the **Artery AT32F403A/407 Firmware Library**.

---

## License

**SAA2-DipStick** is free software released under the **[GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**.

---

## Roadmap

Planned features for upcoming releases:
- [ ] **USB CDC Serial Interface** — live sweep streaming and remote control compatible with desktop/web tools.
- [ ] **PNG Screen Capture** — export crisp screenshots over USB (`320×240` / `480×320`).
- [ ] **Companion Web App** — browser-based WebSerial viewer, calibration manager, and antenna/filter report exporter.

73, Juan Carlos — HJ4JCV
