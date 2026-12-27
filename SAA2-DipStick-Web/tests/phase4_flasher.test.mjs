/**
 * phase4_flasher.test.mjs — Unit tests for Phase 4 WebSerial DFU Flasher (js/flasher_v2.js):
 *   1) validateFirmwareImage() against real compiled binaries (if present) and synthetic
 *      corrupt / empty / oversized / non-.bin / bad-SP / bad-ResetVector images.
 *   2) Exact NanoVNA-V2 DFU binary packet builders (0xE0 WRITE4, 0xE4 WRITEFIFO, 0xEF reboot).
 *   3) Full mock WebSerial bootloader test: probeBootloader() (normal vs DFU mode) and
 *      flashFirmware() end-to-end verification (base address, chunk reassembly, 4-byte 0xFF
 *      padding, INDICATE ACKs, reboot 0xEF=0x5E, and clean port closure).
 *
 * Run: node SAA2-DipStick-Web/tests/phase4_flasher.test.mjs
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const jsDir = path.resolve(__dirname, '../js');

const {
  validateFirmwareImage,
  requestDfuPort,
  probeBootloader,
  flashFirmware,
  buildSetWriteAddressCmd,
  buildWriteFifoCmd,
  buildRebootCmd,
  DFU_APP_BASE_ADDR,
  DFU_CHUNK_BYTES,
  FW_MIN_BYTES,
  FW_MAX_BYTES,
} = await import(pathToFileURL(path.join(jsDir, 'flasher_v2.js')).href);

function makeSyntheticImage(size, sp = 0x2000bff8, reset = 0x08004101) {
  const buf = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    buf[i] = (i * 37 + 13) & 0xff;
  }
  if (size >= 8) {
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, sp >>> 0, true);
    dv.setUint32(4, reset >>> 0, true);
  }
  return buf;
}

/* ==================== 1. validateFirmwareImage() ==================== */

{
  // Real compiled binaries in repo (if present)
  const candidateBins = [
    path.join(repoRoot, 'build/firmware.bin'),
    path.join(repoRoot, 'build/firmware_saa2n.bin'),
    path.join(repoRoot, 'releases/SAA2-DipStick-v1.0.0.bin'),
  ];
  let checkedRealCount = 0;
  for (const binPath of candidateBins) {
    if (!fs.existsSync(binPath)) continue;
    const raw = new Uint8Array(fs.readFileSync(binPath));
    const res = await validateFirmwareImage(raw, path.basename(binPath));
    assert.equal(res.valid, true, `Expected ${binPath} to be valid: ${res.errors.join('; ')}`);
    assert.equal(res.size, raw.byteLength);
    assert.equal(res.sha256.length, 64);
    assert.equal(res.sha256Short, res.sha256.slice(0, 12));
    assert.equal(res.initialSP & 0x3, 0);
    assert.equal(res.resetVector & 0x1, 1);
    assert.ok(res.resetVector >= 0x08004000 && res.resetVector <= 0x0803ffff);
    checkedRealCount++;
  }
  assert.ok(checkedRealCount >= 1, 'Expected at least one real compiled .bin in repo to validate');

  // Synthetic valid image
  const good = makeSyntheticImage(8192);
  const resGood = await validateFirmwareImage(good, 'saa2_app.bin');
  assert.equal(resGood.valid, true);
  assert.equal(resGood.errorCodes.length, 0);
  assert.equal(resGood.sha256.length, 64);

  // Reject wrong extensions (.hex, .elf)
  const resHex = await validateFirmwareImage(good, 'firmware.hex');
  assert.equal(resHex.valid, false);
  assert.ok(resHex.errorCodes.includes('EXT_INVALID'));

  const resElf = await validateFirmwareImage(good, 'firmware.elf');
  assert.equal(resElf.valid, false);
  assert.ok(resElf.errorCodes.includes('EXT_INVALID'));

  // Reject empty / too small
  const resEmpty = await validateFirmwareImage(new Uint8Array(0), 'empty.bin');
  assert.equal(resEmpty.valid, false);
  assert.ok(resEmpty.errorCodes.includes('TOO_SMALL'));

  const resSmall = await validateFirmwareImage(makeSyntheticImage(FW_MIN_BYTES - 1), 'small.bin');
  assert.equal(resSmall.valid, false);
  assert.ok(resSmall.errorCodes.includes('TOO_SMALL'));

  // Reject too large
  const resLarge = await validateFirmwareImage(makeSyntheticImage(FW_MAX_BYTES + 4), 'huge.bin');
  assert.equal(resLarge.valid, false);
  assert.ok(resLarge.errorCodes.includes('TOO_LARGE'));

  // Reject invalid initialSP (out of SRAM or unaligned)
  const resBadSpRange = await validateFirmwareImage(
    makeSyntheticImage(8192, 0x20000100, 0x08004101),
    'bad_sp.bin'
  );
  assert.equal(resBadSpRange.valid, false);
  assert.ok(resBadSpRange.errorCodes.includes('SP_INVALID'));

  const resBadSpAlign = await validateFirmwareImage(
    makeSyntheticImage(8192, 0x2000bff9, 0x08004101),
    'unaligned_sp.bin'
  );
  assert.equal(resBadSpAlign.valid, false);
  assert.ok(resBadSpAlign.errorCodes.includes('SP_INVALID'));

  // Reject reset vector inside bootloader region (< 0x08004000)
  const resBootReset = await validateFirmwareImage(
    makeSyntheticImage(8192, 0x2000bff8, 0x08000101),
    'bootloader_overlap.bin'
  );
  assert.equal(resBootReset.valid, false);
  assert.ok(resBootReset.errorCodes.includes('RESET_INVALID'));

  // Reject reset vector without Thumb bit 0
  const resNonThumb = await validateFirmwareImage(
    makeSyntheticImage(8192, 0x2000bff8, 0x08004100),
    'non_thumb.bin'
  );
  assert.equal(resNonThumb.valid, false);
  assert.ok(resNonThumb.errorCodes.includes('RESET_INVALID'));
}

/* ==================== 2. Exact Binary Packet Builders ==================== */

{
  // WRITE4(0xE0, 0x08004000) -> [0x22, 0xE0, 0x00, 0x40, 0x00, 0x08]
  assert.deepEqual(
    Array.from(buildSetWriteAddressCmd(DFU_APP_BASE_ADDR)),
    [0x22, 0xe0, 0x00, 0x40, 0x00, 0x08]
  );

  // WRITEFIFO(0xE4, 4, [0xAA, 0xBB, 0xCC, 0xDD]) -> [0x28, 0xE4, 0x04, 0xAA, 0xBB, 0xCC, 0xDD]
  const chunk = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);
  assert.deepEqual(
    Array.from(buildWriteFifoCmd(chunk)),
    [0x28, 0xe4, 0x04, 0xaa, 0xbb, 0xcc, 0xdd]
  );

  // WRITE1(0xEF, 0x5E) -> [0x20, 0xEF, 0x5E]
  assert.deepEqual(Array.from(buildRebootCmd()), [0x20, 0xef, 0x5e]);
}

/* ==================== 3. Mock NanoVNA-V2 Bootloader End-to-End ==================== */

function createMockBootloaderPort({ fwMajor = 0xff, hwRev = 0x02 } = {}) {
  const rxQueue = [];
  let rxResolve = null;
  let isOpen = false;
  let closedCount = 0;
  let dtrSet = false;

  // Bootloader parser state (mirrors NanoVNA-V2 command_parser.cpp)
  let pstate = 0; // 0=opcode, 1=addr, 2=payload, 3=fifoLen, 4=fifoData
  let cmdOp = 0;
  let cmdAddr = 0;
  let cmdExpect = 0;
  let cmdBuf = [];
  let fifoRem = 0;

  let writeAddr = 0;
  let initialWriteAddr = null;
  let rebootValue = null;
  const flashWrites = new Map(); // addr -> byte
  const fifoChunkLengths = [];

  const regs = {
    0xf0: 0x02,
    0xf1: 0x01,
    0xf2: hwRev,
    0xf3: fwMajor,
    0xf4: 0x00,
  };

  function pushRx(bytes) {
    rxQueue.push(bytes);
    if (rxResolve && rxQueue.length > 0) {
      const fn = rxResolve;
      rxResolve = null;
      fn({ value: rxQueue.shift(), done: false });
    }
  }

  function handleTx(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (pstate === 4) {
        flashWrites.set(writeAddr++, b);
        fifoRem--;
        if (fifoRem === 0) pstate = 0;
        continue;
      }
      if (pstate === 0) {
        if (b === 0x00) continue;
        if (b === 0x0d) {
          pushRx(new Uint8Array([0x32]));
          continue;
        }
        cmdOp = b;
        if (b === 0x10) pstate = 1;
        else if (b === 0x20) { cmdExpect = 1; pstate = 1; }
        else if (b === 0x22) { cmdExpect = 4; pstate = 1; }
        else if (b === 0x28) pstate = 1;
      } else if (pstate === 1) {
        cmdAddr = b;
        if (cmdOp === 0x10) {
          pushRx(new Uint8Array([regs[cmdAddr] ?? 0]));
          pstate = 0;
        } else if (cmdOp === 0x28) {
          pstate = 3;
        } else {
          cmdBuf = [];
          pstate = 2;
        }
      } else if (pstate === 2) {
        cmdBuf.push(b);
        if (cmdBuf.length >= cmdExpect) {
          if (cmdOp === 0x22 && cmdAddr === 0xe0) {
            const dv = new DataView(new Uint8Array(cmdBuf).buffer);
            writeAddr = dv.getUint32(0, true);
            initialWriteAddr = writeAddr;
          } else if (cmdOp === 0x20 && cmdAddr === 0xef) {
            rebootValue = cmdBuf[0];
          }
          pstate = 0;
        }
      } else if (pstate === 3) {
        assert.equal(cmdAddr, 0xe4, 'WRITEFIFO must target 0xE4');
        fifoRem = b;
        fifoChunkLengths.push(b);
        pstate = fifoRem > 0 ? 4 : 0;
      }
    }
  }

  const port = {
    readable: null,
    writable: null,
    async open() {
      isOpen = true;
      this.readable = {
        getReader() {
          return {
            read() {
              if (rxQueue.length > 0) return Promise.resolve({ value: rxQueue.shift(), done: false });
              if (!isOpen) return Promise.resolve({ value: undefined, done: true });
              return new Promise((res) => { rxResolve = res; });
            },
            async cancel() {
              isOpen = false;
              if (rxResolve) {
                const fn = rxResolve;
                rxResolve = null;
                fn({ value: undefined, done: true });
              }
            },
            releaseLock() {},
          };
        },
      };
      this.writable = {
        getWriter() {
          return {
            async write(data) { handleTx(data); },
            releaseLock() {},
          };
        },
      };
    },
    async setSignals(sig) {
      if (sig && sig.dataTerminalReady) dtrSet = true;
    },
    async close() {
      isOpen = false;
      this.readable = null;
      this.writable = null;
      closedCount++;
      if (rxResolve) {
        const fn = rxResolve;
        rxResolve = null;
        fn({ value: undefined, done: true });
      }
    },
  };

  return {
    port,
    getState: () => ({
      dtrSet,
      isOpen,
      closedCount,
      initialWriteAddr,
      finalWriteAddr: writeAddr,
      rebootValue,
      flashWrites,
      fifoChunkLengths,
    }),
  };
}

// 3a) Normal firmware mode (0xF3 = 0x01) -> probeBootloader returns isBootloader=false & closes port
{
  const mock = createMockBootloaderPort({ fwMajor: 0x01, hwRev: 0x02 });
  const probe = await probeBootloader(mock.port);
  assert.equal(probe.isBootloader, false);
  assert.equal(probe.fwMajor, 0x01);
  assert.equal(probe.hwName, 'SAA-2 2.8"');
  assert.equal(mock.getState().dtrSet, true);
  assert.equal(mock.getState().isOpen, false);
  assert.ok(mock.getState().closedCount >= 1);

  // Refuses flashFirmware() on non-DFU device and never writes 0xE0 / 0xE4
  const img = makeSyntheticImage(4096);
  await assert.rejects(() => flashFirmware(mock.port, img), /not in DFU bootloader mode/i);
  assert.equal(mock.getState().initialWriteAddr, null);
  assert.equal(mock.getState().flashWrites.size, 0);
  assert.equal(mock.getState().isOpen, false);
}

// 3b) DFU bootloader mode (0xF3 = 0xFF) -> probe + full flashFirmware + 4-byte 0xFF pad + reboot
{
  const mock = createMockBootloaderPort({ fwMajor: 0xff, hwRev: 0x04 });
  const probe = await probeBootloader(mock.port);
  assert.equal(probe.isBootloader, true);
  assert.equal(probe.fwMajor, 0xff);
  assert.equal(probe.hwName, 'SAA-2N 4.0"');
  assert.equal(mock.getState().isOpen, true); // Kept open cleanly for flashFirmware()

  // Unaligned 4097-byte image -> must pad 3 bytes with 0xFF to 4100 bytes
  const img = makeSyntheticImage(4097, 0x2000bff8, 0x08005001);
  const progressEvents = [];
  const res = await flashFirmware(mock.port, img, (ev) => progressEvents.push(ev));

  const st = mock.getState();
  assert.equal(res.bytesWritten, 4100);
  assert.equal(res.baseAddress, DFU_APP_BASE_ADDR);
  assert.equal(res.rebootSent, true);
  assert.equal(st.initialWriteAddr, DFU_APP_BASE_ADDR);
  assert.equal(st.finalWriteAddr, DFU_APP_BASE_ADDR + 4100);
  assert.equal(st.rebootValue, 0x5e);
  assert.equal(st.isOpen, false); // Closed cleanly after reboot

  // Every WRITEFIFO chunk must be <= DFU_CHUNK_BYTES (128)
  assert.ok(st.fifoChunkLengths.length > 0);
  for (const len of st.fifoChunkLengths) {
    assert.ok(len >= 1 && len <= DFU_CHUNK_BYTES);
  }

  // Verify exact byte-for-byte Flash contents (original 4097 bytes + 3x 0xFF padding)
  for (let i = 0; i < img.byteLength; i++) {
    assert.equal(st.flashWrites.get(DFU_APP_BASE_ADDR + i), img[i], `Byte mismatch at offset ${i}`);
  }
  for (let i = img.byteLength; i < 4100; i++) {
    assert.equal(st.flashWrites.get(DFU_APP_BASE_ADDR + i), 0xff, `Padding mismatch at offset ${i}`);
  }

  // Verify progress reached 100% and included rebooting + done phases
  assert.ok(progressEvents.some((e) => e.phase === 'writing' && e.percent === 100));
  assert.ok(progressEvents.some((e) => e.phase === 'rebooting'));
  assert.ok(progressEvents.some((e) => e.phase === 'done' && e.percent === 100));
}

// 4) requestDfuPort() calls navigator.serial.requestPort() without restrictive VID/PID filters
{
  let receivedArgs = null;
  const dummyPort = { dummy: true };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serial: {
        async requestPort(...args) {
          receivedArgs = args;
          return dummyPort;
        },
      },
    },
  });

  const selected = await requestDfuPort();
  assert.equal(selected, dummyPort);
  assert.deepEqual(receivedArgs, []);
}

console.log('ALL PHASE 4 FLASHER UNIT TESTS PASSED');
