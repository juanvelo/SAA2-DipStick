# SAA2-DipStick v1.0.0

**Native bare-metal DipStick-style antenna analyzer firmware for the Zeenko SAA-2 (Artery AT32F403A)**  
**By HJ4JCV** — Licensed under **GNU GPL v3**  
Repository: <https://github.com/Juanvelo/SAA2-DipStick>

SAA2-DipStick brings the intuitive **DipStick** field-analyzer workflow to the **Zeenko SAA-2** (AT32F403A Cortex-M4F @ 120 MHz with hardware FPU, 320×240 ILI9341 LCD, XPT2046 resistive touch, Si5351A `50 kHz – 140 MHz`, and dual ADF4350 `140 MHz – 3 GHz`). It is written from scratch in lightweight bare-metal C (~87 KB Flash, ~11 KB static RAM) with zero RTOS overhead and full **dual control** (touchscreen + 3 physical buttons).

### User Manuals & Hardware Preview

- **Full User Manual (English):** [docs/MANUAL_EN.md](docs/MANUAL_EN.md)
- **Manual de Usuario Completo (Español):** [docs/MANUAL_ES.md](docs/MANUAL_ES.md)

| Main Menu (8/8 Tools) | 05 Tune Mode (`50 kHz – 3 GHz`) |
|---|---|
| ![SAA2-DipStick Main Menu](docs/images/01_main_menu.jpg) | ![SAA2-DipStick Tune Mode](docs/images/06_tune_mode.jpg) |

---

## Features (8/8 Hardware-Verified Functions)

- **Bilingual UI (English default / Spanish):** Switch live in `08 Settings -> Language` with persistence in Flash (`CFG_FLASH`).
- **Dual Input Control:** Every screen, picker, and numeric keypad works seamlessly via touchscreen (`XPT2046`) or the 3 physical buttons (`LEFT`, `CENTER`, `RIGHT` — with accelerated auto-repeat and optional `L/R` inversion).
- **24 Predefined Bands + ITU Regions (R1/R2/R3):** HF (`160m–10m`), VHF/UHF (`6m–23cm`), LoRa/ISM (`433/868/915`), and Other Services (`Airband`, `MURS`, `Marine`, `GMRS/FRS`, `CB`) with mode targets (`BAND`, `CW`, `DIGI`, `SSB`, `AM`, `FM`).
- **5 Official DipStick Color Themes:** `DT` (dark + yellow), `NIGHT`, `DAY`, `PHOSPHOR`, and `CB SAFE`.

| # | Screen | Capabilities |
|---|---|---|
| **01** | **Antenna** | Real-time `SWR AT TARGET`, 5-star rating (`GOOD`/`OK`/`HIGH`/`FLAT`/`OPEN`), parabolic resonance dip finder, trim guidance (`SHORTEN / LENGTHEN %` or `ON TARGET!`), `BEST SWR`, `Z AT TARGET (R ± jX)`, `2:1 WIDTH`, `BAND EDGES`, and interactive mini SWR chart. |
| **02** | **SWR Chart** | Flicker-free 101-point SWR curve (1.0–5.0 with 2:1 guide), live `[MIN]` auto-marker or touch/button `[MAN]` manual marker, `RUN`/`HOLD`, and 3-decimal MHz readout with impedance `R ± jX`. |
| **03** | **Smith Chart** | Real-time complex reflection plot (`r = 0.5, 1, 2` and `x = ±1` clipped grid), `50 Ω` / `75 Ω` reference support, touch nearest-point `[MAN]` marker, and instant toggle with `SWR Chart`. |
| **04** | **Calibrate** | Guided 1-port OSL (`OPEN`, `SHORT`, `LOAD 50 Ω`) wizard with vector wrong-piece detection (`dt_cal_check`), 6 independent contiguous Flash slots (`R0–R5`, `50 kHz – 3 GHz`), and automatic polar interpolation across all 24 bands. |
| **05** | **Tune Mode** | Continuous single-frequency measurement (`50 kHz – 3 GHz`), steps from `100 Hz` to `1 MHz` (exact kHz / 3–4-decimal MHz readout), series `L/C`, Return Loss (`dB`), `|Z|`, phase, `Q`, analog SWR meter with best-SWR marker, and touch/button numeric keypad (`ENTER FREQ`). |
| **06** | **Cable Check** | 1-port cable length (`m`/`ft`) via unwrapped phase linear regression, far-end fault detection (`OPEN`, `SHORT`, `LOAD 50`, `LONG`), 5 coax velocity factor presets (`RG-58`, `RG-213`, `RG-316`, `RG-6`, `LMR-400`) + manual VF (`0.50–0.99`), and one-way loss (`RL/2` in dB) at `14 / 28 / 146 / 435 MHz`. |
| **07** | **Coax Test** | Two 1-port modes: **LOSS** (one-way `dB`, `% power` delivered to antenna, and `GOOD`/`FAIR`/`POOR` verdict across `14 / 50 / 146 / 435 MHz` + active band) and **Z0 O/S** (`OPEN` → `SHORT` characteristic impedance $Z_0 = \sqrt{|Z_{\text{open}}| \cdot |Z_{\text{short}}|}$ to distinguish `50 Ω` vs `75 Ω` coax + one-way delay in `ns`). |
| **08** | **Settings** | Persistent `Language`, `Theme`, `ITU Region`, `Reference (50/75 Ohm)`, `L/R Buttons (Normal/Inverted)`, and `About` screen — stored in Flash with CRC32 verification. |

---

## Safe Memory Map (AT32F403A — 256 KB Flash / 48 KB Safe RAM)

SAA2-DipStick strictly preserves the factory bootloader so you can always re-enter DFU mode and revert or upgrade safely.

| Region | Address Range | Size | Purpose |
|---|---|---|---|
| **Factory Bootloader** | `0x08000000 – 0x08003FFF` | 16 KB | **Untouched** (factory USB DFU bootloader) |
| **Application (`FLASH`)** | `0x08004000 – 0x08038FFF` | 212 KB | Firmware image (vector table strictly at `0x08004000`; v1.0.0 uses ~87.0 KB) |
| **Calibration (`CAL_FLASH`)** | `0x08039000 – 0x0803EFFF` | 24 KB | 6 independent OSL slots (`R0–R5`, 4 KB each, CRC32 protected) |
| **Settings (`CFG_FLASH`)** | `0x0803F000 – 0x0803F7FF` | 2 KB | Persistent user settings (Language, Theme, ITU, Z0, L/R, CRC32 protected) |
| **RAM** | `0x20000000 – 0x2000BFF7` | 48 KB | `_estack = 0x2000BFF8` (preserves 8-byte bootloader DFU magic; v1.0.0 static RAM = 11.1 KB) |

---

## Flashing via DFU (`PB11 + ON`)

Download the latest prebuilt release binary from **[GitHub Releases](https://github.com/Juanvelo/SAA2-DipStick/releases)** (`SAA2-DipStick-v1.0.0.bin`), then:

1. Power **OFF** the Zeenko SAA-2.
2. Hold down the **LEFT** physical button (`PB11`, closest to the SMA connectors when held horizontally) and switch the power **ON**. The screen stays white/blank — the device is now in **DFU bootloader mode**.
3. Connect the SAA-2 to your PC via USB.
4. Flash `SAA2-DipStick-v1.0.0.bin` (or `build/firmware.bin`) using **NanoVNA-QT** (`Device -> Flash firmware...`) or **NanoVNA-App** (select the `.bin` image; the SAA-2 bootloader automatically programs starting at `0x08004000`).
5. Power-cycle the device. It boots directly into **SAA2-DipStick** in English (switch to Spanish anytime in `08 Settings -> Language`).

> **Tip:** To return to factory firmware at any time, simply repeat `PB11 + ON` and flash your original factory `.bin`.

---

## Building from Source (Windows MSYS2 / Linux)

### Prerequisites
- **ARM GNU Toolchain** (`arm-none-eabi-gcc`, `arm-none-eabi-objcopy`, `arm-none-eabi-size`) in your `PATH`.
- **GNU Make** (on Windows, install via [MSYS2](https://www.msys2.org/) with `pacman -S make`).

### Clone & Compile
```bash
git clone https://github.com/Juanvelo/SAA2-DipStick.git
cd SAA2-DipStick
make clean && make
```

The build generates:
- `build/firmware.elf` — ELF binary with debug symbols
- `build/firmware.bin` — Ready-to-flash raw binary starting at `0x08004000`
- `build/firmware.map` — Linker memory map

---

## Credits & License

- **SAA2-DipStick** is free software released under the **GNU General Public License v3.0** (see [`LICENSE`](LICENSE)) — <https://github.com/Juanvelo/SAA2-DipStick>.
- Inspired by and mathematically aligned with **[NanoVNA-DipStick](https://github.com/HamRadioDude/NanoVNA-DipStick)** (`https://github.com/HamRadioDude/NanoVNA-DipStick`) by **HamRadioDude / Dude Tested**.
- Built upon the open-source RF VNA ecosystem pioneered by **NanoVNA** (**edy555** / **DiSlord**) and the **NanoVNA V2 / SAA-2** community.
- Includes the minimal required CMSIS and peripheral driver files from the **Artery AT32F403A/407 Firmware Library** for standalone compilation.

---

## Roadmap

Planned features for upcoming releases:
- [ ] **USB CDC Serial Interface** — live sweep streaming and remote control compatible with desktop/web tools.
- [ ] **PNG Screen Capture** — export crisp 320×240 screenshots over USB.
- [ ] **Companion Web App** — browser-based WebSerial viewer, calibration manager, and antenna report exporter.
