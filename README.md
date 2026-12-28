**English** | [Español](README.es.md)

## [1.2.1] - 2026-12-28 (Web App Only)

> **Note:** This is a Web App–only update. No firmware reflashing is required — reload the Web App with `Ctrl + F5` to activate the updated PWA cache (`v18`).

### Added
- **Interactive Graph Zoom & Pan (`VNA` and `Filter S21`):**
  - **Box Zoom:** Drag (> 6 px) over linear RF plots to zoom into a frequency span while keeping short clicks (≤ 6 px) strictly for pinning markers.
  - **Wheel Zoom & Pan:** Mouse wheel zooms centered on the cursor frequency without scrolling the page; `Shift + drag` (or right/middle-click drag) pans within sweep bounds.
  - **Auto-Y & Reset:** Automatic Y-axis fit to the visible frequency range, with double-click or a compact bilingual `Reset Zoom` button to restore the full sweep.
  - Full compatibility with offline Demo mode, `Hold Ref` traces, `Daylight` theme, PNG snapshots, and `REC` capture.
- **Flash FW Screen-Size Guard:** Added a required hardware selector (`2.8 in NanoVNA-SAA2` vs. `4.0 in Zeenko SAA-2N`) with `.bin` filename mismatch validation, bilingual (EN/ES) warning requiring explicit confirmation, and a direct link to GitHub Releases.
- **Automated Tests:** Added `phase12_v121_zoom_guard.test.mjs` covering zoom/pan state, dual tooltip collision avoidance, and Flash FW guard validation (10/10 test suites passing; 228 EN/ES i18n keys verified).

### Changed
- **Independent Dual Tooltips (`PIN` + Live Hover):** Decoupled pinned markers from the live cursor across `CartesianChart`, `SmithChart`, and `FilterChart`. Both complete floating readouts (`PIN` and live hover) now stay visible simultaneously with automatic collision avoidance so they never overlap each other or the resonance badge.
- **PWA Cache:** Updated Service Worker precache to `saa2-dipstick-web-v18` (including `js/chart_zoom.js`).

# SAA2-DipStick v1.2.0

**Native bare-metal DipStick-style antenna & RF transmission analyzer firmware + offline WebSerial Companion App for Zeenko NanoVNA-SAA2 (2.8") and Zeenko SAA-2N (4.0") — Artery AT32F403A**  
**By HJ4JCV** — Licensed under **[GNU GPL v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**

> **[Launch Live Web App (GitHub Pages)](https://juanvelo.github.io/SAA2-DipStick/)** · **[User Manual (EN)](docs/USER_MANUAL_EN.md)** · **[Manual (ES)](docs/USER_MANUAL_ES.md)** · **[Download Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)** · **[Changelog](CHANGELOG.md)** · **[Repository](https://github.com/Juanvelo/SAA2-DipStick)**

SAA2-DipStick brings the intuitive **DipStick** field-analyzer workflow to the **Artery AT32F403A** (Cortex-M4F @ 120 MHz with hardware FPU, Si5351A `50 kHz – 140 MHz`, and dual ADF4350 `140 MHz – 3 GHz`). Written from scratch in lightweight bare-metal C (zero `malloc`, zero RTOS overhead), it provides full **dual input control** (resistive touchscreen + 3 physical buttons), **live bilingual English / Spanish UI**, a **NanoVNA V2 binary USB interface**, and a **100% offline browser Web App & DFU Flasher**.

---

## Dual Hardware Support (v1.2.0)

Both hardware variants are built from the same multi-target codebase:

| Target Hardware | Display & Touch | Release Binary | Local Build Output | Build Target |
|---|---|---|---|---|
| **NanoVNA-SAA2 (2.8")** | `320×240` ILI9341 + XPT2046 | `SAA2-DipStick-v1.2.0.bin` | `build/firmware.bin` | `TARGET=SAA2` (default) |
| **Zeenko SAA-2N (4.0")** | `480×320` native **ST7796S** (SPI1 @ **30 MHz**, `DIV_4`) + XPT2046 (`DIV_128`) | `SAA2N-DipStick-v1.2.0.bin` | `build/firmware_saa2n.bin` | `TARGET=SAA2N` |

On the **Zeenko SAA-2N**, all **9 screens**, the 2×5 Main Menu, range/band pickers, calibration wizards, numeric keypads, and the `USB MODE (V2)` overlay scale natively to **`480×320`** with no border clipping and full-area touch mapping (`0..479 × 0..319`).

---

## What's New in v1.2.0

### 1. USB V2 Binary Protocol (Desktop & Web Compatible)
- Full **NanoVNA V2 binary protocol** over USB CDC VCP (`VID 0x0483`, `PID 0x5740`) compatible with **NanoVNA-App**, **NanoVNA-Saver**, and **NanoVNA-QT**.
- Dedicated **`USB MODE (V2)`** overlay screen scaled cleanly for both **`2.8"` (`320×240`)** and **`4.0"` (`480×320`)**, with automatic local-mode recovery after 5 seconds of USB inactivity or instant exit on any physical button press.
- DipStick Phase 2 register extensions (`0x80`–`0xDF`) exposing an MCU-calibrated S11/S21 stream (`0x88`) directly from the VNA's internal Flash calibration slots.

### 2. SAA2-DipStick Web App — 6-Tab Offline RF Workbench (WebSerial PWA, EN / ES)
Open **[https://juanvelo.github.io/SAA2-DipStick/](https://juanvelo.github.io/SAA2-DipStick/)** in **Chrome**, **Edge**, **Brave**, or **Opera** on Windows, macOS, or Linux — no drivers, no installers, zero external CDNs, and 100% offline once loaded. Compatible with **NanoVNA-SAA2 (2.8")** and **NanoVNA-SAA-2N (4.0")**:
- **Dual Measurement Engine (`Flash 0x88` & `PC Raw 0x30`):**
  - **`Flash 0x88` (Device Cal):** streams MCU-calibrated S11/S21 from the VNA's internal Flash calibration slots with live **`OSL`**, **`S21`**, and **`ISOLN`** badges.
  - **`PC Raw 0x30` (PC SOLT):** reads raw 32-byte IQ frames and runs a double-precision **`Float64Array` SOLT engine** (`Open`, `Short`, `Load 50 Ω`, optional `Isoln`, `Thru`) with automatic standard validation warnings, 140 MHz hardware-boundary-aware interpolation (`CAL: EXACT` / `CAL: INTERP` / `CAL: RAW`), named browser profiles, and `.json` export/import.
- **6 Dedicated Workbench Tabs:**
  - **`VNA`:** HiDPI Cartesian (`VSWR`, `S11 dB`, `S21 dB` with `+5 dB` headroom) + interactive **Smith Chart**, up to `1024` points (`11`–`1024`), vectorial complex averaging (`Avg` `Off`/`2×`/`4×`/`8×`), parabolic dip refinement, `|Z|`, Series `L/C`, `Q`, **`BW 1.5:1`** & **`BW 2.0:1`**, **`Trim Hint`** (`Target MHz`), **`Hold Ref`** comparison overlay, ITU R1/R2/R3 band shading, mouse-wheel zoom/pan, and **`.s1p` / `.s2p` / `.csv`** export.
  - **`Tune`:** Giant color-coded live single-frequency SWR meter (`GOOD`/`OK`/`HIGH`) with **`Best SWR`** marker, `Use VNA Dip`, step controls (`10 kHz`–`1 MHz`), live impedance cards, and 120-sample rolling history.
  - **`Filter`:** 2-port `S21` filter analyzer with automatic classification (`BAND-PASS`, `LOW-PASS`, `HIGH-PASS`, `BAND-STOP`, `FLAT`), `Insertion Loss`, passband ripple, interpolated `-3 dB` cutoffs (`fL`/`fH`), geometric `fc` vs. `fNotch`, `Q`, stopband rejection, and optional **`Show S11`** overlay.
  - **`Cable`:** 1-port coax analyzer estimating physical/electrical length (`m`/`ft`) via unwrapped-phase linear regression (`Fit R²`), `OPEN`/`SHORT`/`LOADED` far-end detection, one-way loss (`dB`, `dB/100m`, `dB/100ft`), 8 coax VF presets + **`Calibrate VF`** with known length, and 2-step **`Unknown Z₀`** (`Capture Open` + `Capture Short`).
  - **`Choke`:** 2-port series common-mode choke evaluator (**G3TXQ / K9YC**) with **`Attenuation (dB)`** and **`|Zcm| / R / X (Ω)`** views, **Resistive vs. Reactive** analysis, and amateur band ratings (`GOOD ≥ 25 dB` / `MARGINAL` / `WEAK`).
  - **`Multi-Band`:** Sequential multiband antenna scanner (`HF All`, `EFHW`, `HF + 6m`, `V/U`, or custom bands `160m`–`70cm`) with minimum-VSWR bar chart, results table, CSV export, and one-click jump into `VNA`.
- **Offline `Demo` Mode, Global Tools & Built-In Help:**
  - **`Demo` Mode:** try all 6 tabs with zero hardware using 5 realistic RF profiles (`Antenna`, `Filter`, `Coax`, `Choke`, `EFHW`).
  - **Global Toolbar:** high-contrast **`☀ Daylight` / `☾ Dark`** theme, **`📷 PNG`** composite `1600×900` telemetry screenshot (+ clipboard copy), **`REC`** short `1280×720` video clips (up to 60 s), live **`EN / ES`** toggle, and **`?` Quick Guide** modal linking directly to the full **[User Manual (EN)](docs/USER_MANUAL_EN.md)** and **[Manual de Usuario (ES)](docs/USER_MANUAL_ES.md)**.

### 3. In-Browser DFU Firmware Flasher (`Flash FW`)
- Update your SAA-2 or SAA-2N directly from Chrome/Edge using the **`Flash FW`** button in the Web App header — no desktop flashing utility required.
- Automatically validates `.bin` images before touching Flash: extension check, safe size (`4 KB – 240 KB`), ARM Cortex-M vector table check (`initialSP` in aligned SRAM, Thumb `resetVector` inside `0x08004000 – 0x0803FFFF`), and **SHA-256** verification.
- Confirms NanoVNA-V2 bootloader mode (`0xF3 === 0xFF`), writes from `0x08004000` in ACK-paced 128-byte blocks (`WRITEFIFO 0xE4`), and sends soft reboot (`0xEF = 0x5E`).

---

## Screenshots

<!-- Placeholder: replace with actual screenshots before final v1.2.0 tag -->
| SAA2-DipStick Web App (Live Sweep & Smith Chart) | On-Device `USB MODE (V2)` Screen |
|---|---|
| ![SAA2-DipStick Web App — placeholder](docs/img/web-app.png) <br>  | ![SAA2-DipStick USB MODE (V2) — placeholder](docs/img/usb-mode-v2.jpg) <br>  |

---

## Previous Highlights (v1.1.0)

- **`09 S21 / Filter` Mode (SAA-2 & SAA-2N):** 4 cyclic views (`LOGMAG` with automatic `-3 dB` line & passband `BW`, `PHASE`, `Z-SER` for common-mode chokes/baluns, and `S21+SWR`), custom `Start/Stop` keypad, and interactive marker.
- **Dedicated `S21_FLASH` Calibration (`0x08036000`):** Independent CRC32-protected slots (`R0–R5`) with **`+TI`** (Thru + Isolation) and **`+T`** (Thru only) badges, unified return to `SCR_CAL_SETUP`, and preserved `CAL_FLASH` / `CFG_FLASH` across upgrades.
- **Flicker-Free SWR Meter in `05 Tune Mode`:** Differential bar rendering on both 2.8" and 4.0" screens.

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
| **Application (`FLASH`)** | `0x08004000 – 0x08035FFF` | 200 KB | Firmware image (`.isr_vector` strictly at `0x08004000`) |
| **S21 Cal (`S21_FLASH`)** | `0x08036000 – 0x08038FFF` | 12 KB | 6 independent S21 slots (`T0–T5`, 2 KB each, `E_T` + optional `E_X`, CRC32 protected — **preserved across updates**) |
| **OSL Cal (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 independent OSL slots (`R0–R5`, 4 KB each, CRC32 protected — **preserved across updates**) |
| **Settings (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Persistent user settings (Language, Theme, ITU, Z0, L/R, CRC32 protected — **preserved across updates**) |
| **Reserved** | `0x0803F800 – 0x0803FFFF` | 2 KB | Free trailing sector at top of 256 KB Flash |
| **Safe RAM** | `0x20000000 – 0x2000BFF7` | 48 KB | `_estack = 0x2000BFF8` (preserves 8-byte bootloader DFU magic) |

---

## Flashing via DFU Mode

> **Important — Choose the right `.bin` for your hardware!**  
> - **2.8" NanoVNA-SAA2 (`320×240`):** use `firmware.bin` (or `SAA2-DipStick-v1.2.0.bin` from [Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)).  
> - **4.0" Zeenko SAA-2N (`480×320`):** use `firmware_saa2n.bin` (or `SAA2N-DipStick-v1.2.0.bin` from [Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)).  
> Flashing the wrong screen binary will not brick the bootloader, but the display will remain blank until you re-enter DFU mode and flash the matching file.

### Method 1 (Recommended): Browser Flasher (`Flash FW` in SAA2-DipStick Web App)

1. Download the `.bin` matching your screen size from **[GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)**.
2. Power **OFF** the SAA-2 / SAA-2N.
3. **Enter DFU mode:** hold down the **button closest to the power switch** while switching the power **ON**. The screen will stay **blank/white** — the device is now in **DFU bootloader mode**.
4. Connect the unit to your PC via USB and open **[SAA2-DipStick Web App](https://juanvelo.github.io/SAA2-DipStick/)** in **Chrome**, **Edge**, or **Brave**.
5. Click **`Flash FW`** in the top bar, then click **`Connect DFU Port`**.
   > **Windows / Chrome Note:** When the SAA-2 is in factory DFU bootloader mode, Chrome often lists its serial port with **`"Demo"`** in the device name (for example, *STMicroelectronics Virtual COM Port / Demo...*). Select that COM port — the flasher automatically verifies the V2 bootloader signature (`0xF3 === 0xFF`) and displays **`DFU Ready`**.
6. Drag & drop (or browse for) your `.bin` file. Confirm the Cortex-M validation badge shows **`OK`** and check the SHA-256 digest.
7. Click **`Flash Firmware`** and wait until the progress bar reaches `100%`. The device reboots automatically into **SAA2-DipStick** while preserving your saved `S21_FLASH`, `CAL_FLASH`, and `CFG_FLASH` slots.

### Method 2 (Alternative): NanoVNA-QT / NanoVNA-App

If you prefer a desktop tool, enter DFU mode (steps 2–3 above) and flash the matching `.bin` using **NanoVNA-QT** (`Device -> Flash firmware...`) or **NanoVNA-App** (the factory bootloader automatically programs starting at `0x08004000`), then power-cycle the unit.

> **Tip:** To return to factory firmware at any time, re-enter DFU mode and flash your original factory `.bin`.

---

## Building from Source & Running the Web App Locally

### Firmware Prerequisites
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

### Run the Web App Locally (Zero Build Step)
```bash
python -m http.server 8080 --directory SAA2-DipStick-Web
# Open http://localhost:8080 in Chrome, Edge, or Brave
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
- Inspired in the web app's **Demo Mode** and task-focused RF workbench tabs by **[DipDesk](https://github.com/myqrplife/DipDesk)** by **`myqrplife`**.
- Built upon the open-source RF VNA ecosystem pioneered by **NanoVNA** (**edy555** / **DiSlord**) and the **NanoVNA V2 / SAA-2** community.
- Includes minimal required CMSIS and peripheral driver files from the **Artery AT32F403A/407 Firmware Library**.

---

## License

**SAA2-DipStick** is free software released under the **[GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html)**.

---

## Roadmap

- [x] **USB CDC Serial Interface** — NanoVNA V2 binary protocol + DipStick calibrated stream (`0x88`) compatible with desktop and web tools (v1.2.0).
- [x] **Companion 6-Tab Web App, Demo Mode & Browser DFU Flasher** — Offline WebSerial PWA (`VNA`, `Tune`, `Filter`, `Cable`, `Choke`, `Multi-Band`) with `Flash 0x88`, `PC Raw 0x30` + Float64 SOLT, Demo simulator, `Daylight` theme, `PNG`/`REC` capture, `?` Quick Guide, bilingual manuals, `.s1p`/`.s2p`/`.csv` export, and `Flash FW` (v1.2.0).
- [ ] **PNG Screen Capture** — export crisp screenshots over USB (`320×240` / `480×320`).

73, Juan Carlos — HJ4JCV
