/**
 * protocol_v2.js — Cliente binario NanoVNA V2 + Extensiones DipStick (Fase 2) sobre WebSerial API.
 * Contrato wire estrictamente Little-Endian (ver src/protocol_v2.h del firmware).
 *
 * - USB CDC VCP: VID 0x0483, PID 0x5740, DTR=true obligatorio al abrir.
 * - Cola binaria interna Uint8Array resistente a fragmentación de chunks WebSerial.
 * - Stream calibrado por MCU en registro 0x88 (20 bytes LE por muestra).
 */

export const USB_FILTERS = [{ usbVendorId: 0x0483, usbProductId: 0x5740 }];

/* Opcodes estándar NanoVNA V2 */
export const OP = Object.freeze({
  NOP: 0x00,
  INDICATE: 0x0d,
  READ1: 0x10,
  READ2: 0x11,
  READ4: 0x12,
  READ8: 0x13,
  READFIFO: 0x18,
  WRITE1: 0x20,
  WRITE2: 0x21,
  WRITE4: 0x22,
  WRITE8: 0x23,
});

export const INDICATE_REPLY = 0x32; // ASCII '2'

/* Registros estándar V2 */
export const REG = Object.freeze({
  SWEEP_START: 0x00,      // uint64 LE (Hz)
  SWEEP_STEP: 0x10,       // uint64 LE (Hz)
  SWEEP_POINTS: 0x20,     // uint16 LE
  VALUES_PER_FREQ: 0x22,  // uint16 LE
  RAW_SAMPLES_MODE: 0x26, // uint8 (0x02 sale de modo USB)
  VALUES_FIFO: 0x30,
  DEVICE_VARIANT: 0xf0,
  PROTOCOL_VERSION: 0xf1,
  HARDWARE_REV: 0xf2,
  FIRMWARE_MAJOR: 0xf3,
  FIRMWARE_MINOR: 0xf4,

  /* Extensiones DipStick (Fase 2) */
  DIPS_MAGIC: 0x80,       // uint32 LE R/O = 0x53504944 ("DIPS")
  DIPS_MODE: 0x84,        // uint8 R/W: 0x00=LOCAL, 0x01=USB_V2, 0x02=USB_CAL
  DIPS_CAL_FIFO: 0x88,    // FIFO 20 B/muestra; WRITE1(0x88,0) limpia y entra en USB_CAL
  DIPS_CAPS: 0x8c,        // uint32 LE R/O bitmask
});

export const DIPS_MAGIC_VALUE = 0x53504944; // ASCII "DIPS" en Little-Endian

export const DIPS_MODE = Object.freeze({
  LOCAL: 0x00,
  USB_V2: 0x01,
  USB_CAL: 0x02,
});

export const DIPS_CAP = Object.freeze({
  S11: 1 << 0,
  S21: 1 << 1,
  TARGET_SAA2N: 1 << 2,
  OSL_FLASH: 1 << 3,
  S21_FLASH: 1 << 4,
  CAL_STREAM: 1 << 5,
});

export const DIPS_CAL_FLAG = Object.freeze({
  OSL_VALID: 0x01,
  S21_VALID: 0x02,
  S21_ISOLN: 0x04,
});

export const CAL_SAMPLE_BYTES = 20;
export const RAW_SAMPLE_BYTES = 32;
export const FREQ_MIN_HZ = 50_000;
export const FREQ_MAX_HZ = 3_000_000_000;
export const SWEEP_POINTS_MAX = 1024;

const SAFE_FIFO_BATCH = 50; // Lotes seguros <= 100 muestras (soporta hasta 1024 pts sin timeout)
const SAMPLE_TIMEOUT_MS = 6000; // Margen amplio por muestra ante cambios de banda PLL (140 MHz)

/**
 * Checksum rodante SAA2 / NanoVNA-App de v2_fifo_sample_t (semilla 0x46 sobre bytes 0..30 -> byte 31).
 */
export function computeV2FifoChecksum(bytes) {
  let csum = 0x46;
  for (let i = 0; i < 31; i++) {
    csum = ((csum ^ (((csum << 1) | 1) & 0xff)) ^ bytes[i]) & 0xff;
  }
  return csum;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SAA2Protocol {
  constructor() {
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.connected = false;
    this.deviceInfo = null;

    // Cola binaria interna resistente a fragmentación de WebSerial
    this._chunks = [];
    this._headOffset = 0;
    this._queuedBytes = 0;
    this._pendingRead = null;
    this._readLoopPromise = null;
    this._closing = false;

    // Callback para desconexión física inesperada
    this.onDisconnect = null;

    this._handleSerialDisconnect = (event) => {
      if (this.port && event.target === this.port) {
        this._handleUnexpectedDisconnect('Cable USB desconectado físicamente.');
      }
    };
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  /**
   * Solicita puerto WebSerial al usuario, abre la sesión y valida protocolo V2 + DipStick.
   */
  async connect() {
    if (!SAA2Protocol.isSupported()) {
      throw new Error(
        'Tu navegador no soporta WebSerial API. Usa Chrome, Edge o Brave en escritorio.'
      );
    }

    if (this.connected) {
      await this.disconnect();
    }

    let port;
    try {
      port = await navigator.serial.requestPort({ filters: USB_FILTERS });
    } catch (err) {
      if (err && err.name === 'NotFoundError') {
        const cancelErr = new Error('Selección de puerto cancelada por el usuario.');
        cancelErr.code = 'USER_CANCELLED';
        throw cancelErr;
      }
      throw err;
    }

    try {
      await port.open({ baudRate: 115200, bufferSize: 16384 });
    } catch (err) {
      const busyErr = new Error(
        'No se pudo abrir el puerto serie. Verifica que no esté ocupado por NanoVNA-Saver u otra pestaña.'
      );
      busyErr.cause = err;
      throw busyErr;
    }

    this.port = port;
    this._closing = false;
    this._resetRxQueue();

    try {
      // Obligatorio para USB CDC VCP en AT32F403A / SAA-2
      await this.port.setSignals({ dataTerminalReady: true });
      await sleep(60);

      this.writer = this.port.writable.getWriter();
      this._startReadLoop();

      if (navigator.serial && navigator.serial.addEventListener) {
        navigator.serial.addEventListener('disconnect', this._handleSerialDisconnect);
      }

      // 1) Resincronización: 8x NOP (0x00) + INDICATE (0x0D) -> esperar 0x32 ('2')
      await this._syncAndIndicate();

      // 2) Leer registros de identidad estándar V2 (0xF0..0xF4)
      const deviceVariant = await this.read1(REG.DEVICE_VARIANT);
      const protocolVersion = await this.read1(REG.PROTOCOL_VERSION);
      const hardwareRevision = await this.read1(REG.HARDWARE_REV);
      const fwMajor = await this.read1(REG.FIRMWARE_MAJOR);
      const fwMinor = await this.read1(REG.FIRMWARE_MINOR);

      // 3) Leer y validar extensión DipStick Fase 2 (0x80 y 0x8C)
      const magic = await this.read4(REG.DIPS_MAGIC);
      if (magic !== DIPS_MAGIC_VALUE) {
        throw new Error(
          `El dispositivo respondió al protocolo V2, pero no expone firma DipStick ("DIPS"). Recibido: 0x${magic
            .toString(16)
            .toUpperCase()
            .padStart(8, '0')}.`
        );
      }

      const capsMask = await this.read4(REG.DIPS_CAPS);
      const caps = {
        raw: capsMask,
        s11: (capsMask & DIPS_CAP.S11) !== 0,
        s21: (capsMask & DIPS_CAP.S21) !== 0,
        isSAA2N: (capsMask & DIPS_CAP.TARGET_SAA2N) !== 0,
        oslFlash: (capsMask & DIPS_CAP.OSL_FLASH) !== 0,
        s21Flash: (capsMask & DIPS_CAP.S21_FLASH) !== 0,
        calStream: (capsMask & DIPS_CAP.CAL_STREAM) !== 0,
      };

      if (!caps.calStream) {
        throw new Error(
          'Firmware DipStick detectado, pero sin capacidad CAL_STREAM (bit 5 de 0x8C).'
        );
      }

      const isSAA2N = hardwareRevision === 0x04 || caps.isSAA2N;
      this.deviceInfo = {
        deviceVariant,
        protocolVersion,
        hardwareRevision,
        fwMajor,
        fwMinor,
        fwString: `v${fwMajor}.${fwMinor}`,
        modelName: isSAA2N ? 'SAA-2N 4.0"' : 'SAA-2 2.8"',
        isSAA2N,
        magic,
        caps,
      };

      this.connected = true;
      return this.deviceInfo;
    } catch (err) {
      await this._cleanupTransport();
      throw err;
    }
  }

  /**
   * Envía 8x 0x00 + 0x0D y verifica 0x32 ('2'), reintentando una vez si había basura residual.
   */
  async _syncAndIndicate() {
    const syncCmd = new Uint8Array([
      OP.NOP, OP.NOP, OP.NOP, OP.NOP, OP.NOP, OP.NOP, OP.NOP, OP.NOP,
      OP.INDICATE,
    ]);

    for (let attempt = 0; attempt < 2; attempt++) {
      this._resetRxQueue();
      await this._writeRaw(syncCmd);
      try {
        const reply = await this.readExact(1, 1500);
        if (reply[0] === INDICATE_REPLY) {
          return;
        }
        // Drenar si llegaron bytes rezagados de una sesión previa
        await sleep(80);
      } catch (err) {
        if (attempt === 1) {
          throw new Error(
            'El analizador no respondió al comando INDICATE (0x0D -> 0x32). Verifica la conexión USB.'
          );
        }
        await sleep(100);
      }
    }

    throw new Error('Respuesta INDICATE inválida del dispositivo (se esperaba 0x32 / "2").');
  }

  /**
   * Ejecuta un barrido calibrado en el MCU usando el registro FIFO 0x88 (20 B LE/muestra).
   * Permite cancelación segura entre bloques de READFIFO(0x88, <=50) sin desincronizar el stream:
   * al finalizar el bloque en vuelo, limpia la FIFO con WRITE1(0x88, 0x00) y retorna { aborted: true, samples }.
   *
   * @param {number} startHz
   * @param {number} stopHz
   * @param {number} points
   * @param {(progress: {received: number, total: number, sample: object, blockDone: boolean}) => void} [onProgress]
   * @param {AbortSignal | (() => boolean) | { signal?: AbortSignal, shouldAbort?: () => boolean }} [abortControl]
   */
  async sweepCalibrated(startHz, stopHz, points, onProgress = null, abortControl = null) {
    if (!this.connected || !this.port) {
      throw new Error('No hay conexión activa con el analizador.');
    }

    const isAbortRequested = () => {
      if (!abortControl) return false;
      if (typeof abortControl === 'function') return Boolean(abortControl());
      if (typeof abortControl.aborted === 'boolean' && abortControl.aborted) return true;
      if (typeof abortControl.shouldAbort === 'function' && abortControl.shouldAbort()) return true;
      if (abortControl.signal && abortControl.signal.aborted) return true;
      return false;
    };

    const pts = Math.max(2, Math.min(SWEEP_POINTS_MAX, Math.round(points)));
    const fStart = Math.max(FREQ_MIN_HZ, Math.min(FREQ_MAX_HZ, Math.round(startHz)));
    const fStop = Math.max(fStart, Math.min(FREQ_MAX_HZ, Math.round(stopHz)));
    const stepHz = pts > 1 ? Math.round((fStop - fStart) / (pts - 1)) : 0;

    // Configurar registros estándar V2 + limpiar FIFO calibrada 0x88 (entra en USB_CAL)
    await this.write8(REG.SWEEP_START, fStart);
    await this.write8(REG.SWEEP_STEP, stepHz);
    await this.write2(REG.SWEEP_POINTS, pts);
    await this.write2(REG.VALUES_PER_FREQ, 1);
    await this.write1(REG.DIPS_CAL_FIFO, 0x00);

    const samples = [];
    let received = 0;
    let aborted = false;
    let flagsUnion = 0;
    let flagsAll = 0xff;

    while (received < pts) {
      if (isAbortRequested()) {
        aborted = true;
        break;
      }

      const remaining = pts - received;
      const batch = Math.min(remaining, SAFE_FIFO_BATCH);

      // Solicitar bloque seguro (<= 50 muestras) al registro FIFO calibrado 0x88
      await this._writeRaw(new Uint8Array([OP.READFIFO, REG.DIPS_CAL_FIFO, batch]));

      // Drenar íntegramente el bloque en vuelo (20 B/muestra) para mantener el stream sincronizado
      for (let i = 0; i < batch; i++) {
        const pkt = await this.readExact(CAL_SAMPLE_BYTES, SAMPLE_TIMEOUT_MS);
        const dv = new DataView(pkt.buffer, pkt.byteOffset, CAL_SAMPLE_BYTES);

        const s11Re = dv.getFloat32(0x00, true);
        const s11Im = dv.getFloat32(0x04, true);
        const s21Re = dv.getFloat32(0x08, true);
        const s21Im = dv.getFloat32(0x0c, true);
        const freqIndex = dv.getUint16(0x10, true);
        const flags = dv.getUint8(0x12);
        const reserved = dv.getUint8(0x13);

        const freqHz = fStart + freqIndex * stepHz;
        const sample = {
          freqIndex,
          freqHz,
          s11Re,
          s11Im,
          s21Re,
          s21Im,
          flags,
          reserved,
        };

        flagsUnion |= flags;
        flagsAll &= flags;
        samples.push(sample);
        received++;

        if (onProgress) {
          onProgress({ received, total: pts, sample, blockDone: i === batch - 1 });
        }
      }

      // Verificar cancelación justo al cerrar el bloque en vuelo
      if (isAbortRequested()) {
        aborted = true;
        break;
      }
    }

    // Limpiar FIFO en el MCU si se canceló para dejar el estado listo para el siguiente barrido
    if (aborted && this.connected && this.writer) {
      try {
        await this.write1(REG.DIPS_CAL_FIFO, 0x00);
      } catch {
        // Ignorar si el puerto se cerró durante la cancelación
      }
    }

    if (samples.length === 0) {
      flagsAll = 0;
    }

    return {
      samples,
      aborted,
      startHz: fStart,
      stopHz: fStop,
      stepHz,
      points: pts,
      flagsUnion,
      flagsAll,
    };
  }

  /**
   * Ejecuta un barrido IQ crudo usando la FIFO estándar NanoVNA V2 (registro 0x30, 32 B LE/muestra).
   * Calcula S11_raw = rev0 / fwd0 y S21_raw = rev1 / fwd0 en doble precisión (Float64),
   * valida el checksum en el offset 31 y soporta cancelación limpia entre bloques <= 50.
   *
   * @param {number} startHz
   * @param {number} stopHz
   * @param {number} points
   * @param {{
   *   shouldAbort?: () => boolean,
   *   signal?: AbortSignal,
   *   onProgress?: (progress: {received: number, total: number, sample: object, blockDone: boolean}) => void
   * }} [options]
   */
  async sweepRaw(startHz, stopHz, points, options = {}) {
    if (!this.connected || !this.port) {
      throw new Error('No hay conexión activa con el analizador.');
    }

    const { shouldAbort = null, signal = null, onProgress = null } = options || {};
    const isAbortRequested = () => {
      if (typeof shouldAbort === 'function' && shouldAbort()) return true;
      if (signal && signal.aborted) return true;
      return false;
    };

    const pts = Math.max(2, Math.min(SWEEP_POINTS_MAX, Math.round(points)));
    const fStart = Math.max(FREQ_MIN_HZ, Math.min(FREQ_MAX_HZ, Math.round(startHz)));
    const fStop = Math.max(fStart, Math.min(FREQ_MAX_HZ, Math.round(stopHz)));
    const stepHz = pts > 1 ? Math.round((fStop - fStart) / (pts - 1)) : 0;

    // Configurar registros estándar V2, seleccionar modo USB_V2 (0x84=0x01) y limpiar FIFO 0x30
    await this.write8(REG.SWEEP_START, fStart);
    await this.write8(REG.SWEEP_STEP, stepHz);
    await this.write2(REG.SWEEP_POINTS, pts);
    await this.write2(REG.VALUES_PER_FREQ, 1);
    await this.write1(REG.DIPS_MODE, DIPS_MODE.USB_V2);
    await this.write1(REG.VALUES_FIFO, 0x00);

    const samples = [];
    let received = 0;
    let aborted = false;

    while (received < pts) {
      if (isAbortRequested()) {
        aborted = true;
        break;
      }

      const remaining = pts - received;
      const batch = Math.min(remaining, SAFE_FIFO_BATCH);

      // Solicitar bloque seguro (<= 50 muestras) al registro FIFO crudo 0x30
      await this._writeRaw(new Uint8Array([OP.READFIFO, REG.VALUES_FIFO, batch]));

      // Drenar íntegramente el bloque en vuelo (32 B/muestra) para mantener el stream sincronizado
      for (let i = 0; i < batch; i++) {
        const pkt = await this.readExact(RAW_SAMPLE_BYTES, SAMPLE_TIMEOUT_MS);
        const expectedChecksum = computeV2FifoChecksum(pkt);
        const rxChecksum = pkt[31];
        if (rxChecksum !== expectedChecksum) {
          throw new Error(
            `Checksum inválido en FIFO 0x30 (muestra ${received}): recibido 0x${rxChecksum
              .toString(16)
              .padStart(2, '0')}, esperado 0x${expectedChecksum.toString(16).padStart(2, '0')}.`
          );
        }

        const dv = new DataView(pkt.buffer, pkt.byteOffset, RAW_SAMPLE_BYTES);
        const fwd0Re = dv.getInt32(0x00, true);
        const fwd0Im = dv.getInt32(0x04, true);
        const rev0Re = dv.getInt32(0x08, true);
        const rev0Im = dv.getInt32(0x0c, true);
        const rev1Re = dv.getInt32(0x10, true);
        const rev1Im = dv.getInt32(0x14, true);
        const freqIndex = dv.getUint16(0x18, true);

        // División compleja en doble precisión Float64 protegida ante |fwd0| == 0
        const fwdMag2 = fwd0Re * fwd0Re + fwd0Im * fwd0Im;
        let s11Re = 0;
        let s11Im = 0;
        let s21Re = 0;
        let s21Im = 0;
        if (fwdMag2 > 0) {
          s11Re = (rev0Re * fwd0Re + rev0Im * fwd0Im) / fwdMag2;
          s11Im = (rev0Im * fwd0Re - rev0Re * fwd0Im) / fwdMag2;
          s21Re = (rev1Re * fwd0Re + rev1Im * fwd0Im) / fwdMag2;
          s21Im = (rev1Im * fwd0Re - rev1Re * fwd0Im) / fwdMag2;
        }

        const freqHz = fStart + freqIndex * stepHz;
        const sample = {
          freqIndex,
          freqHz,
          s11Re,
          s11Im,
          s21Re,
          s21Im,
          flags: 0,
          checksum: rxChecksum,
          raw: { fwd0Re, fwd0Im, rev0Re, rev0Im, rev1Re, rev1Im },
        };

        samples.push(sample);
        received++;

        if (onProgress) {
          onProgress({ received, total: pts, sample, blockDone: i === batch - 1 });
        }
      }

      // Verificar cancelación justo al cerrar el bloque en vuelo
      if (isAbortRequested()) {
        aborted = true;
        break;
      }
    }

    // Limpiar FIFO 0x30 en el MCU si se canceló para dejar el stream limpio
    if (aborted && this.connected && this.writer) {
      try {
        await this.write1(REG.VALUES_FIFO, 0x00);
      } catch {
        // Ignorar si el puerto se cerró durante la cancelación
      }
    }

    return {
      samples,
      aborted,
      startHz: fStart,
      stopHz: fStop,
      stepHz,
      points: pts,
      flagsUnion: 0,
      flagsAll: 0,
    };
  }

  /**
   * Devuelve el control local al SAA-2 (REG_DIPS_MODE=0x00 y rawSamplesMode=0x02)
   * y cierra el puerto WebSerial de forma limpia.
   */
  async disconnect() {
    this._closing = true;

    if (this.connected && this.writer) {
      try {
        // Salir explícitamente de USB_CAL / USB_V2 para restaurar pantalla local inmediatamente
        const exitCmd = new Uint8Array([
          OP.WRITE1, REG.DIPS_MODE, DIPS_MODE.LOCAL,
          OP.WRITE1, REG.RAW_SAMPLES_MODE, 0x02,
        ]);
        await this._writeRaw(exitCmd);
        await sleep(30);
      } catch {
        // Ignorar errores de escritura si el cable ya fue desconectado
      }
    }

    await this._cleanupTransport();
  }

  /* ==================== Comandos de registro LE ==================== */

  async read1(addr) {
    await this._writeRaw(new Uint8Array([OP.READ1, addr & 0xff]));
    const buf = await this.readExact(1, 1500);
    return buf[0];
  }

  async read2(addr) {
    await this._writeRaw(new Uint8Array([OP.READ2, addr & 0xff]));
    const buf = await this.readExact(2, 1500);
    return new DataView(buf.buffer, buf.byteOffset, 2).getUint16(0, true);
  }

  async read4(addr) {
    await this._writeRaw(new Uint8Array([OP.READ4, addr & 0xff]));
    const buf = await this.readExact(4, 1500);
    return new DataView(buf.buffer, buf.byteOffset, 4).getUint32(0, true);
  }

  async read8(addr) {
    await this._writeRaw(new Uint8Array([OP.READ8, addr & 0xff]));
    const buf = await this.readExact(8, 1500);
    return new DataView(buf.buffer, buf.byteOffset, 8).getBigUint64(0, true);
  }

  async write1(addr, val) {
    await this._writeRaw(new Uint8Array([OP.WRITE1, addr & 0xff, val & 0xff]));
  }

  async write2(addr, val) {
    const buf = new Uint8Array(4);
    buf[0] = OP.WRITE2;
    buf[1] = addr & 0xff;
    new DataView(buf.buffer).setUint16(2, val & 0xffff, true);
    await this._writeRaw(buf);
  }

  async write4(addr, val) {
    const buf = new Uint8Array(6);
    buf[0] = OP.WRITE4;
    buf[1] = addr & 0xff;
    new DataView(buf.buffer).setUint32(2, val >>> 0, true);
    await this._writeRaw(buf);
  }

  async write8(addr, val) {
    const buf = new Uint8Array(10);
    buf[0] = OP.WRITE8;
    buf[1] = addr & 0xff;
    const bigVal = typeof val === 'bigint' ? val : BigInt(Math.max(0, Math.round(val)));
    new DataView(buf.buffer).setBigUint64(2, bigVal, true);
    await this._writeRaw(buf);
  }

  /* ==================== Capa binaria de RX/TX ==================== */

  async _writeRaw(bytes) {
    if (!this.writer) {
      throw new Error('Canal de escritura serie no disponible.');
    }
    await this.writer.write(bytes);
  }

  /**
   * Lee exactamente `n` bytes desde la cola interna, esperando los chunks necesarios
   * de WebSerial con timeout configurable.
   */
  readExact(n, timeoutMs = 2000) {
    if (n <= 0) {
      return Promise.resolve(new Uint8Array(0));
    }

    if (this._queuedBytes >= n) {
      return Promise.resolve(this._consumeBytes(n));
    }

    if (this._closing || !this.port) {
      return Promise.reject(new Error('El puerto serie está cerrado.'));
    }

    if (this._pendingRead) {
      return Promise.reject(new Error('Ya existe una lectura pendiente en el canal serie.'));
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this._pendingRead && this._pendingRead.timer === timer) {
          this._pendingRead = null;
          reject(
            new Error(
              `Tiempo agotado (${timeoutMs} ms) esperando ${n} bytes del SAA-2 (recibidos ${this._queuedBytes}).`
            )
          );
        }
      }, timeoutMs);

      this._pendingRead = {
        needed: n,
        resolve,
        reject,
        timer,
      };
    });
  }

  _startReadLoop() {
    if (!this.port || !this.port.readable) return;
    this.reader = this.port.readable.getReader();

    this._readLoopPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await this.reader.read();
          if (done) {
            break;
          }
          if (value && value.byteLength > 0) {
            this._pushChunk(value);
          }
        }
      } catch (err) {
        if (!this._closing) {
          this._handleUnexpectedDisconnect(
            'Se perdió la comunicación USB con el analizador.',
            err
          );
        }
      } finally {
        if (!this._closing && this.connected) {
          this._handleUnexpectedDisconnect('El flujo USB serie se cerró inesperadamente.');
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
      req.resolve(this._consumeBytes(req.needed));
    }
  }

  _consumeBytes(n) {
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

  _resetRxQueue() {
    this._chunks = [];
    this._headOffset = 0;
    this._queuedBytes = 0;
  }

  _rejectPendingRead(err) {
    if (this._pendingRead) {
      const req = this._pendingRead;
      this._pendingRead = null;
      clearTimeout(req.timer);
      req.reject(err);
    }
  }

  async _handleUnexpectedDisconnect(reason, cause = null) {
    if (this._closing) return;
    this._closing = true;

    const err = new Error(reason);
    if (cause) err.cause = cause;
    this._rejectPendingRead(err);

    await this._cleanupTransport();

    if (typeof this.onDisconnect === 'function') {
      this.onDisconnect(reason);
    }
  }

  async _cleanupTransport() {
    this.connected = false;
    this.deviceInfo = null;

    if (navigator.serial && navigator.serial.removeEventListener) {
      navigator.serial.removeEventListener('disconnect', this._handleSerialDisconnect);
    }

    this._rejectPendingRead(new Error('Conexión serie cerrada.'));

    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch {
        // ignore
      }
      try {
        this.reader.releaseLock();
      } catch {
        // ignore
      }
      this.reader = null;
    }

    if (this._readLoopPromise) {
      try {
        await this._readLoopPromise;
      } catch {
        // ignore
      }
      this._readLoopPromise = null;
    }

    if (this.writer) {
      try {
        this.writer.releaseLock();
      } catch {
        // ignore
      }
      this.writer = null;
    }

    if (this.port) {
      try {
        await this.port.close();
      } catch {
        // ignore
      }
      this.port = null;
    }

    this._resetRxQueue();
  }
}
