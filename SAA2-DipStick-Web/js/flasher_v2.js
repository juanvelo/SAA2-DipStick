/**
 * flasher_v2.js — Safe NanoVNA-V2 / SAA-2 / SAA-2N WebSerial DFU Firmware Flasher.
 *
 * Confirmed NanoVNA-V2 Bootloader Protocol (over USB CDC VCP, VID 0x0483 / PID 0x5740):
 *  1. Open @ 115200 baud, setSignals({ dataTerminalReady: true }).
 *  2. Resync: 8x NOP (0x00) + INDICATE (0x0D) -> expect 0x32 ('2').
 *  3. Probe registers 0xF0..0xF4 (READ1 = 0x10):
 *       0xF0 = deviceVariant, 0xF1 = protocolVersion, 0xF2 = hardwareRevision,
 *       0xF3 = firmwareMajor (MUST be 0xFF in DFU bootloader mode), 0xF4 = firmwareMinor.
 *  4. Set flash write start address (0x08004000) via WRITE4 (0x22) to reg 0xE0:
 *       [0x22, 0xE0, 0x00, 0x40, 0x00, 0x08] + INDICATE (0x0D) -> expect 0x32 ('2').
 *  5. Stream image via WRITEFIFO (0x28) to reg 0xE4 in conservative 128-byte blocks:
 *       [0x28, 0xE4, len, ...payload] + INDICATE (0x0D) -> expect 0x32 ('2') per block
 *       (synchronizes host pacing with MCU Flash 2 KB page erase & programming).
 *  6. Soft reboot via WRITE1 (0x20) to reg 0xEF with magic 0x5E:
 *       [0x20, 0xEF, 0x5E], then close port cleanly.
 */

export const DFU_USB_FILTERS = [{ usbVendorId: 0x0483, usbProductId: 0x5740 }];

export const DFU_OP = Object.freeze({
  NOP: 0x00,
  INDICATE: 0x0d,
  READ1: 0x10,
  WRITE1: 0x20,
  WRITE4: 0x22,
  WRITEFIFO: 0x28,
});

export const DFU_REG = Object.freeze({
  FLASH_WRITE_START: 0xe0, // uint32 LE destination Flash address
  FLASH_FIFO: 0xe4,        // FIFO stream write register
  DO_REBOOT: 0xef,         // write 0x5E to soft-reset into application
  DEVICE_VARIANT: 0xf0,
  PROTOCOL_VERSION: 0xf1,
  HARDWARE_REV: 0xf2,
  FIRMWARE_MAJOR: 0xf3,    // 0xFF in bootloader / DFU mode
  FIRMWARE_MINOR: 0xf4,
});

export const DFU_INDICATE_REPLY = 0x32;     // ASCII '2'
export const DFU_BOOTLOADER_MAJOR = 0xff;   // 0xF3 === 0xFF confirms DFU mode
export const DFU_REBOOT_MAGIC = 0x5e;       // Value written to 0xEF to reboot
export const DFU_APP_BASE_ADDR = 0x08004000;
export const DFU_APP_END_ADDR = 0x0803ffff;
export const DFU_SRAM_MIN_ADDR = 0x20000400;
export const DFU_SRAM_MAX_ADDR = 0x20038000;

export const FW_MIN_BYTES = 4096;
export const FW_MAX_BYTES = 245760; // 240 KB max app region from 0x08004000..0x0803FFFF
export const DFU_CHUNK_BYTES = 128; // Divides 2048 B Flash pages evenly (16 x 128 = 2048)

export const DFU_SCREEN_MODELS = Object.freeze({
  SAA2_28: 'saa2_28',
  SAA2N_40: 'saa2n_40',
});

export const GITHUB_RELEASES_URL = 'https://github.com/Juanvelo/SAA2-DipStick/releases';

const SCREEN_40_TOKEN_RE = /(?:^|[^a-z0-9])(saa[-_ ]?2n|4[._]0|4in|4-in|480x320|st7796)(?:$|[^a-z0-9])|saa2n/i;
const SCREEN_28_TOKEN_RE = /(?:^|[^a-z0-9])(2[._]8|320x240|ili9341)(?:$|[^a-z0-9])/i;

/**
 * Hardware screen-size guard for DFU firmware selection:
 * Checks whether the selected `.bin` filename matches the mandatory target screen model
 * (`'saa2_28'` for 2.8" NanoVNA-SAA2 vs `'saa2n_40'` for 4.0" Zeenko SAA-2N).
 *
 * @param {'saa2_28'|'saa2n_40'|null|undefined} screenModel
 * @param {string} filename
 * @returns {{ ok: boolean, mismatch: boolean, reason: string | null, screenModel: string | null, filename: string }}
 */
export function checkFirmwareScreenMatch(screenModel, filename) {
  const cleanName = String(filename || '').trim();
  if (screenModel !== DFU_SCREEN_MODELS.SAA2_28 && screenModel !== DFU_SCREEN_MODELS.SAA2N_40) {
    return {
      ok: false,
      mismatch: false,
      reason: 'NO_SCREEN_SELECTED',
      screenModel: null,
      filename: cleanName,
    };
  }

  if (!cleanName) {
    return {
      ok: true,
      mismatch: false,
      reason: null,
      screenModel,
      filename: '',
    };
  }

  const has40 = SCREEN_40_TOKEN_RE.test(cleanName);
  const has28 = SCREEN_28_TOKEN_RE.test(cleanName);

  if (screenModel === DFU_SCREEN_MODELS.SAA2N_40) {
    if (!has40 || has28) {
      return {
        ok: false,
        mismatch: true,
        reason: 'EXPECTED_SAA2N',
        screenModel,
        filename: cleanName,
      };
    }
    return { ok: true, mismatch: false, reason: null, screenModel, filename: cleanName };
  }

  // screenModel === 'saa2_28'
  if (has40) {
    return {
      ok: false,
      mismatch: true,
      reason: 'UNEXPECTED_SAA2N',
      screenModel,
      filename: cleanName,
    };
  }
  return { ok: true, mismatch: false, reason: null, screenModel, filename: cleanName };
}

const PROBE_TIMEOUT_MS = 1800;
const BLOCK_ACK_TIMEOUT_MS = 5000; // Covers AT32F403A / GD32F303 2 KB page erase + write

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toHex32(val) {
  return `0x${(val >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

async function computeSha256Hex(uint8Array) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable for SHA-256 verification.');
  }
  const digest = await subtle.digest('SHA-256', uint8Array);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/* ==================== 1. Firmware Image Validation ==================== */

/**
 * Validates a raw firmware binary image for SAA-2 / SAA-2N (ARM Cortex-M, Flash @ 0x08004000)
 * and computes its SHA-256 digest.
 *
 * @param {Uint8Array | ArrayBuffer} inputBytes
 * @param {string} [filename='']
 */
export async function validateFirmwareImage(inputBytes, filename = '') {
  const bytes =
    inputBytes instanceof Uint8Array
      ? inputBytes
      : inputBytes instanceof ArrayBuffer
      ? new Uint8Array(inputBytes)
      : null;

  const errorCodes = [];
  const errors = [];

  if (!bytes) {
    return {
      valid: false,
      errorCodes: ['INVALID_BUFFER'],
      errors: ['Invalid firmware buffer.'],
      filename: String(filename || ''),
      size: 0,
      initialSP: null,
      resetVector: null,
      sha256: '',
      sha256Short: '',
    };
  }

  const cleanName = String(filename || '').trim();
  if (cleanName && !/\.bin$/i.test(cleanName)) {
    errorCodes.push('EXT_INVALID');
    errors.push(`Unsupported file extension (${cleanName}). Only raw .bin images are accepted.`);
  }

  const size = bytes.byteLength;
  if (size < FW_MIN_BYTES) {
    errorCodes.push('TOO_SMALL');
    errors.push(`Image too small (${size} bytes; minimum ${FW_MIN_BYTES} bytes).`);
  }
  if (size > FW_MAX_BYTES) {
    errorCodes.push('TOO_LARGE');
    errors.push(`Image too large (${size} bytes; maximum ${FW_MAX_BYTES} bytes).`);
  }

  let initialSP = null;
  let resetVector = null;

  if (size >= 8) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, 8);
    initialSP = dv.getUint32(0, true);
    resetVector = dv.getUint32(4, true);

    const spAligned = (initialSP & 0x3) === 0;
    const spInRange = initialSP >= DFU_SRAM_MIN_ADDR && initialSP <= DFU_SRAM_MAX_ADDR;
    if (!spAligned || !spInRange) {
      errorCodes.push('SP_INVALID');
      errors.push(
        `Invalid Cortex-M initial SP (${toHex32(initialSP)}); expected 4-byte aligned SRAM in ${toHex32(
          DFU_SRAM_MIN_ADDR
        )}–${toHex32(DFU_SRAM_MAX_ADDR)}.`
      );
    }

    const thumbBit = (resetVector & 0x1) === 1;
    const resetInRange = resetVector >= DFU_APP_BASE_ADDR && resetVector <= DFU_APP_END_ADDR;
    if (!thumbBit || !resetInRange) {
      errorCodes.push('RESET_INVALID');
      errors.push(
        `Invalid Cortex-M reset vector (${toHex32(resetVector)}); expected Thumb address in ${toHex32(
          DFU_APP_BASE_ADDR
        )}–${toHex32(DFU_APP_END_ADDR)}.`
      );
    }
  } else {
    errorCodes.push('SP_INVALID', 'RESET_INVALID');
    errors.push('Image is shorter than the 8-byte Cortex-M vector header.');
  }

  const sha256 = await computeSha256Hex(bytes);

  return {
    valid: errorCodes.length === 0,
    errorCodes,
    errors,
    filename: cleanName,
    size,
    initialSP,
    resetVector,
    sha256,
    sha256Short: sha256.slice(0, 12),
  };
}

/* ==================== Internal WebSerial Byte Channel ==================== */

class DFUByteChannel {
  constructor(port) {
    this.port = port;
    this.reader = null;
    this.writer = null;
    this._chunks = [];
    this._headOffset = 0;
    this._queuedBytes = 0;
    this._pendingRead = null;
    this._readLoopPromise = null;
    this._closed = false;
    this._open = false;
  }

  async open() {
    if (this._open) return;

    if (!this.port.readable || !this.port.writable) {
      await this.port.open({ baudRate: 115200, bufferSize: 16384 });
    }
    if (typeof this.port.setSignals === 'function') {
      await this.port.setSignals({ dataTerminalReady: true });
    }
    await sleep(60);

    this.writer = this.port.writable.getWriter();
    this.reader = this.port.readable.getReader();
    this._closed = false;
    this._open = true;
    this._startReadLoop();
  }

  _startReadLoop() {
    this._readLoopPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            this._pushChunk(value);
          }
        }
      } catch (err) {
        if (!this._closed) {
          this._rejectPending(new Error(`USB serial read failed: ${err?.message || 'disconnected'}`));
        }
      } finally {
        if (!this._closed) {
          this._rejectPending(new Error('USB serial stream closed unexpectedly.'));
        }
      }
    })();
  }

  _pushChunk(chunk) {
    this._chunks.push(chunk);
    this._queuedBytes += chunk.byteLength;

    if (this._pendingRead && this._queuedBytes >= this._pendingRead.needed) {
      const req = this._pendingRead;
      this._pendingRead = null;
      clearTimeout(req.timer);
      req.resolve(this._consume(req.needed));
    }
  }

  _consume(n) {
    const out = new Uint8Array(n);
    let written = 0;
    while (written < n && this._chunks.length > 0) {
      const head = this._chunks[0];
      const avail = head.byteLength - this._headOffset;
      const take = Math.min(avail, n - written);
      out.set(head.subarray(this._headOffset, this._headOffset + take), written);
      written += take;
      this._headOffset += take;
      this._queuedBytes -= take;
      if (this._headOffset >= head.byteLength) {
        this._chunks.shift();
        this._headOffset = 0;
      }
    }
    return out;
  }

  flushRx() {
    this._chunks = [];
    this._headOffset = 0;
    this._queuedBytes = 0;
  }

  _rejectPending(err) {
    if (this._pendingRead) {
      const req = this._pendingRead;
      this._pendingRead = null;
      clearTimeout(req.timer);
      req.reject(err);
    }
  }

  async write(bytes) {
    if (!this.writer || this._closed) {
      throw new Error('DFU serial write channel is closed.');
    }
    await this.writer.write(bytes);
  }

  readExact(n, timeoutMs = PROBE_TIMEOUT_MS) {
    if (n <= 0) return Promise.resolve(new Uint8Array(0));
    if (this._queuedBytes >= n) return Promise.resolve(this._consume(n));
    if (this._closed) return Promise.reject(new Error('DFU serial channel is closed.'));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pendingRead && this._pendingRead.timer === timer) {
          this._pendingRead = null;
          reject(new Error(`DFU timeout (${timeoutMs} ms) waiting for ${n} byte(s).`));
        }
      }, timeoutMs);

      this._pendingRead = { needed: n, resolve, reject, timer };
    });
  }

  async syncAndIndicate(timeoutMs = PROBE_TIMEOUT_MS) {
    const syncCmd = new Uint8Array([
      DFU_OP.NOP, DFU_OP.NOP, DFU_OP.NOP, DFU_OP.NOP,
      DFU_OP.NOP, DFU_OP.NOP, DFU_OP.NOP, DFU_OP.NOP,
      DFU_OP.INDICATE,
    ]);

    for (let attempt = 0; attempt < 2; attempt++) {
      this.flushRx();
      await this.write(syncCmd);
      try {
        const reply = await this.readExact(1, timeoutMs);
        if (reply[0] === DFU_INDICATE_REPLY) {
          return true;
        }
        await sleep(80);
      } catch (err) {
        if (attempt === 1) {
          throw new Error('Device did not answer INDICATE (0x0D -> 0x32).');
        }
        await sleep(80);
      }
    }
    throw new Error('Unexpected INDICATE response from device (expected 0x32 / "2").');
  }

  async read1(addr, timeoutMs = PROBE_TIMEOUT_MS) {
    await this.write(new Uint8Array([DFU_OP.READ1, addr & 0xff]));
    const buf = await this.readExact(1, timeoutMs);
    return buf[0];
  }

  async close() {
    this._closed = true;
    this._open = false;
    this._rejectPending(new Error('DFU channel closed.'));

    if (this.reader) {
      try { await this.reader.cancel(); } catch { /* ignore */ }
      try { this.reader.releaseLock(); } catch { /* ignore */ }
      this.reader = null;
    }

    if (this._readLoopPromise) {
      try { await this._readLoopPromise; } catch { /* ignore */ }
      this._readLoopPromise = null;
    }

    if (this.writer) {
      try { this.writer.releaseLock(); } catch { /* ignore */ }
      this.writer = null;
    }

    if (this.port) {
      try { await this.port.close(); } catch { /* ignore */ }
    }
    this.flushRx();
  }
}

// Reuse active open channel between probeBootloader(port) and flashFirmware(port, ...)
const activeChannels = new WeakMap();

async function getOrOpenChannel(port) {
  let ch = activeChannels.get(port);
  if (ch && ch._open && !ch._closed) {
    return ch;
  }
  ch = new DFUByteChannel(port);
  await ch.open();
  activeChannels.set(port, ch);
  return ch;
}

/**
 * Safely closes a DFU port and cleans up any active WebSerial locks.
 */
export async function closeDfuPort(port) {
  if (!port) return;
  const ch = activeChannels.get(port);
  activeChannels.delete(port);
  if (ch) {
    await ch.close();
  } else {
    try { await port.close(); } catch { /* ignore */ }
  }
}

/**
 * Prompts the user to select a DFU serial port via WebSerial without restrictive
 * VID/PID filters (factory SAA-2/NanoVNA-V2 bootloaders may enumerate with a
 * different VID/PID than application mode). Safety is enforced by probeBootloader().
 */
export async function requestDfuPort() {
  if (typeof navigator === 'undefined' || !('serial' in navigator)) {
    throw new Error('WebSerial API is not supported in this browser.');
  }
  try {
    return await navigator.serial.requestPort();
  } catch (err) {
    if (err && err.name === 'NotFoundError') {
      const cancelErr = new Error('Port selection cancelled.');
      cancelErr.code = 'USER_CANCELLED';
      throw cancelErr;
    }
    throw err;
  }
}

/* ==================== 2. Bootloader Probe ==================== */

/**
 * Probes a WebSerial port to verify whether the connected device is in NanoVNA-V2 DFU bootloader mode
 * (register 0xF3 === 0xFF).
 * If the device is NOT in bootloader mode, the port is closed immediately to avoid leaving it locked.
 *
 * @param {SerialPort} port
 */
export async function probeBootloader(port) {
  if (!port) {
    throw new Error('No WebSerial port provided for DFU probe.');
  }

  let ch;
  try {
    ch = await getOrOpenChannel(port);
    await ch.syncAndIndicate(PROBE_TIMEOUT_MS);

    const deviceVariant = await ch.read1(DFU_REG.DEVICE_VARIANT);
    const protocolVersion = await ch.read1(DFU_REG.PROTOCOL_VERSION);
    const hardwareRevision = await ch.read1(DFU_REG.HARDWARE_REV);
    const fwMajor = await ch.read1(DFU_REG.FIRMWARE_MAJOR);
    const fwMinor = await ch.read1(DFU_REG.FIRMWARE_MINOR);

    const isBootloader = fwMajor === DFU_BOOTLOADER_MAJOR;
    const hwName =
      hardwareRevision === 0x04
        ? 'SAA-2N 4.0"'
        : hardwareRevision === 0x02
        ? 'SAA-2 2.8"'
        : `NanoVNA-V2 (rev 0x${hardwareRevision.toString(16).padStart(2, '0')})`;

    if (!isBootloader) {
      await closeDfuPort(port);
    }

    return {
      isBootloader,
      port: isBootloader ? port : null,
      deviceVariant,
      protocolVersion,
      hardwareRevision,
      fwMajor,
      fwMinor,
      hwName,
    };
  } catch (err) {
    await closeDfuPort(port);
    throw err;
  }
}

/* ==================== 3. Safe Firmware Flashing ==================== */

/**
 * Builds the 6-byte WRITE4 command that sets `flashWriteStart` (0xE0) in Little-Endian.
 */
export function buildSetWriteAddressCmd(baseAddr = DFU_APP_BASE_ADDR) {
  const buf = new Uint8Array(6);
  buf[0] = DFU_OP.WRITE4;
  buf[1] = DFU_REG.FLASH_WRITE_START;
  new DataView(buf.buffer).setUint32(2, baseAddr >>> 0, true);
  return buf;
}

/**
 * Builds a WRITEFIFO (0x28) command targeting `flashFIFO` (0xE4) for a chunk of <= 255 bytes.
 */
export function buildWriteFifoCmd(chunk) {
  if (!chunk || chunk.byteLength === 0 || chunk.byteLength > 255) {
    throw new Error('WRITEFIFO chunk length must be between 1 and 255 bytes.');
  }
  const buf = new Uint8Array(3 + chunk.byteLength);
  buf[0] = DFU_OP.WRITEFIFO;
  buf[1] = DFU_REG.FLASH_FIFO;
  buf[2] = chunk.byteLength & 0xff;
  buf.set(chunk, 3);
  return buf;
}

/**
 * Builds the 3-byte WRITE1 reboot command (`0x20, 0xEF, 0x5E`).
 */
export function buildRebootCmd() {
  return new Uint8Array([DFU_OP.WRITE1, DFU_REG.DO_REBOOT, DFU_REBOOT_MAGIC]);
}

/**
 * Flashes a validated `.bin` image into SAA-2 / SAA-2N Flash starting at `0x08004000`.
 * Uses per-block INDICATE (0x0D -> 0x32) ACK pacing for safe Flash page erase handling,
 * blocks accidental page unload while writing, and sends soft reboot (0xEF = 0x5E) at completion.
 *
 * @param {SerialPort} port
 * @param {Uint8Array} imageBytes
 * @param {(progress: {
 *   phase: 'verify' | 'address' | 'writing' | 'rebooting' | 'done',
 *   bytesSent: number,
 *   totalBytes: number,
 *   percent: number
 * }) => void} [onProgress]
 * @param {{ chunkSize?: number, baseAddress?: number, skipProbe?: boolean }} [options]
 */
export async function flashFirmware(port, imageBytes, onProgress = null, options = {}) {
  if (!port) {
    throw new Error('No DFU WebSerial port connected.');
  }

  const rawBytes =
    imageBytes instanceof Uint8Array
      ? imageBytes
      : imageBytes instanceof ArrayBuffer
      ? new Uint8Array(imageBytes)
      : null;

  const check = await validateFirmwareImage(rawBytes);
  if (!check.valid) {
    throw new Error(`Firmware validation failed: ${check.errors.join(' ')}`);
  }

  const baseAddress = options.baseAddress ?? DFU_APP_BASE_ADDR;
  if (baseAddress < DFU_APP_BASE_ADDR || baseAddress > DFU_APP_END_ADDR) {
    throw new Error(`Refusing unsafe Flash base address ${toHex32(baseAddress)}.`);
  }

  const chunkSize = Math.max(16, Math.min(255, Math.round(options.chunkSize ?? DFU_CHUNK_BYTES)));

  // Pad to 4-byte word alignment with 0xFF (erased Flash state) if needed
  const rem = rawBytes.byteLength % 4;
  let payload = rawBytes;
  if (rem !== 0) {
    payload = new Uint8Array(rawBytes.byteLength + (4 - rem));
    payload.fill(0xff);
    payload.set(rawBytes, 0);
  }
  const totalBytes = payload.byteLength;

  // Guard against accidental tab close / navigation while writing Flash
  const unloadGuard = (e) => {
    e.preventDefault();
    e.returnValue = '';
  };
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) {
    window.addEventListener('beforeunload', unloadGuard);
  }

  const notify = (phase, bytesSent) => {
    if (typeof onProgress === 'function') {
      const percent = totalBytes > 0 ? Math.min(100, Math.round((bytesSent / totalBytes) * 100)) : 0;
      onProgress({ phase, bytesSent, totalBytes, percent });
    }
  };

  try {
    const ch = await getOrOpenChannel(port);

    // Confirm bootloader presence (0xF3 === 0xFF) right before erasing/writing Flash
    if (!options.skipProbe) {
      notify('verify', 0);
      await ch.syncAndIndicate(PROBE_TIMEOUT_MS);
      const fwMajor = await ch.read1(DFU_REG.FIRMWARE_MAJOR, PROBE_TIMEOUT_MS);
      if (fwMajor !== DFU_BOOTLOADER_MAJOR) {
        throw new Error(
          `Device is not in DFU bootloader mode (0xF3 = 0x${fwMajor
            .toString(16)
            .padStart(2, '0')}, expected 0xFF).`
        );
      }
    }

    // 1) Set Flash write start address (0xE0 = 0x08004000) and wait for INDICATE ACK ('2')
    notify('address', 0);
    const setAddrCmd = buildSetWriteAddressCmd(baseAddress);
    const addrWithIndicate = new Uint8Array(setAddrCmd.length + 1);
    addrWithIndicate.set(setAddrCmd, 0);
    addrWithIndicate[setAddrCmd.length] = DFU_OP.INDICATE;
    await ch.write(addrWithIndicate);
    const addrAck = await ch.readExact(1, BLOCK_ACK_TIMEOUT_MS);
    if (addrAck[0] !== DFU_INDICATE_REPLY) {
      throw new Error('Bootloader failed to acknowledge Flash start address (0xE0).');
    }

    // 2) Stream image via WRITEFIFO (0x28, 0xE4, len, ...data) + INDICATE ACK per block
    let offset = 0;
    while (offset < totalBytes) {
      const len = Math.min(chunkSize, totalBytes - offset);
      const slice = payload.subarray(offset, offset + len);
      const fifoCmd = buildWriteFifoCmd(slice);

      // Append INDICATE (0x0D) so bootloader replies '2' only after Flash page erase/write finishes
      const pkt = new Uint8Array(fifoCmd.length + 1);
      pkt.set(fifoCmd, 0);
      pkt[fifoCmd.length] = DFU_OP.INDICATE;

      await ch.write(pkt);
      const ack = await ch.readExact(1, BLOCK_ACK_TIMEOUT_MS);
      if (ack[0] !== DFU_INDICATE_REPLY) {
        throw new Error(
          `Unexpected bootloader ACK (0x${ack[0]
            .toString(16)
            .padStart(2, '0')}) at offset 0x${offset.toString(16)}.`
        );
      }

      offset += len;
      notify('writing', offset);
    }

    // 3) Soft reboot (WRITE1 0xEF = 0x5E) to launch flashed application
    notify('rebooting', totalBytes);
    await sleep(50);
    try {
      await ch.write(buildRebootCmd());
      await sleep(60);
    } catch {
      // MCU may drop USB CDC immediately upon soft reset
    }

    notify('done', totalBytes);
    return {
      bytesWritten: totalBytes,
      baseAddress,
      rebootSent: true,
      sha256: check.sha256,
    };
  } finally {
    if (hasWindow) {
      window.removeEventListener('beforeunload', unloadGuard);
    }
    await closeDfuPort(port);
  }
}
