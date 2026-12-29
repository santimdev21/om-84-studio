'use strict';

/**
 * OM-84 Studio — Pruebas de WavRecorder y worklet grabador (T17.8)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/wavRecorder.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const WavRecorder = require(path.join(ROOT, 'js', 'audio', 'wavRecorder.js'));
const WORKLET_PATH = path.join(ROOT, 'js', 'audio', 'worklets', 'recorder-worklet.js');

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function readAscii(view, offset, length) {
  let out = '';
  for (let i = 0; i < length; i++) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

function createRecorderCtx(sampleRate) {
  const nodes = [];
  function initNode(node) {
    node.disconnected = false;
    node.connect = function (dest) { node.connectedTo = dest; return dest; };
    node.disconnect = function () { node.disconnected = true; };
    nodes.push(node);
    return node;
  }
  return {
    sampleRate: sampleRate || 48000,
    destination: {},
    nodes,
    createGain() {
      return initNode({ gain: { value: 1 } });
    },
    createScriptProcessor() {
      return initNode({ onaudioprocess: null });
    },
  };
}

function createRecorder(sampleRate, options) {
  const ctx = createRecorderCtx(sampleRate);
  const tap = { connect() {}, disconnect() {} };
  const rec = new WavRecorder(ctx, tap, Object.assign({
    autoDownload: false,
  }, options || {}));
  return { rec, ctx, tap };
}

test('encodeWav16Bit produce cabecera RIFF/WAVE PCM 16-bit estéreo de 44 bytes', () => {
  const left = new Float32Array([2, -2, 0.5, NaN, Infinity, -Infinity]);
  const right = new Float32Array([-2, 2, 0, 0.25, -0.25, 1]);
  const buffer = WavRecorder.encodeWav16Bit([left], [right], 48000);
  const view = new DataView(buffer);

  assert.ok(buffer.byteLength >= 44);
  assert.strictEqual(readAscii(view, 0, 4), 'RIFF');
  assert.strictEqual(view.getUint32(4, true), buffer.byteLength - 8);
  assert.strictEqual(readAscii(view, 8, 4), 'WAVE');
  assert.strictEqual(readAscii(view, 12, 4), 'fmt ');
  assert.strictEqual(view.getUint32(16, true), 16);
  assert.strictEqual(view.getUint16(20, true), 1);
  assert.strictEqual(view.getUint16(22, true), 2);
  assert.strictEqual(view.getUint32(24, true), 48000);
  assert.strictEqual(view.getUint32(28, true), 48000 * 2 * 2);
  assert.strictEqual(view.getUint16(32, true), 4);
  assert.strictEqual(view.getUint16(34, true), 16);
  assert.strictEqual(readAscii(view, 36, 4), 'data');
  assert.strictEqual(view.getUint32(40, true), left.length * 4);
  assert.strictEqual(buffer.byteLength, 44 + left.length * 4);

  const pcm = (frame, ch) => view.getInt16(44 + frame * 4 + ch * 2, true);
  assert.strictEqual(pcm(0, 0), 32767, '+2 se limita a +1');
  assert.strictEqual(pcm(0, 1), -32768, '-2 se limita a -1');
  assert.strictEqual(pcm(1, 0), -32768);
  assert.strictEqual(pcm(1, 1), 32767);
  assert.strictEqual(pcm(2, 0), Math.round(0.5 * 32767));
  assert.strictEqual(pcm(2, 1), 0);
  assert.strictEqual(pcm(3, 0), 0, 'NaN -> 0');
  assert.strictEqual(pcm(3, 1), Math.round(0.25 * 32767));
  assert.strictEqual(pcm(4, 0), 0, 'Infinity -> 0');
  assert.strictEqual(pcm(4, 1), Math.round(-0.25 * 32768));
  assert.strictEqual(pcm(5, 0), 0, '-Infinity -> 0');
  assert.strictEqual(pcm(5, 1), 32767);

  // Mono sin rightChunks duplica el canal izquierdo.
  const mono = WavRecorder.encodeWav16Bit([new Float32Array([0.5])], null, 44100);
  const mV = new DataView(mono);
  assert.strictEqual(mV.getUint32(24, true), 44100);
  assert.strictEqual(mV.getInt16(44, true), mV.getInt16(46, true));
});

test('dispose() libera nodos fallback, muteGain, timers, chunks y URL', () => {
  const { rec, ctx } = createRecorder(48000);
  rec._initFallback();
  assert.ok(rec._fallbackNode, 'fallback node creado');
  assert.ok(rec._muteGain, 'mute gain creado');
  rec._accepting = true;
  rec._pushChunk(new Float32Array([0.1, 0.2]), null);
  const oldUrl = { revoked: false };
  const prevURL = globalThis.URL;
  globalThis.URL = { revokeObjectURL(url) { if (url === 'blob:test') oldUrl.revoked = true; } };
  rec._lastResult = { url: 'blob:test' };
  try {
    rec.dispose();
  } finally {
    globalThis.URL = prevURL;
  }
  assert.strictEqual(rec.disposed, true);
  assert.strictEqual(rec._fallbackNode, null);
  assert.strictEqual(rec._muteGain, null);
  assert.strictEqual(rec._leftChunks.length, 0);
  assert.strictEqual(rec._rightChunks.length, 0);
  assert.strictEqual(rec._totalFrames, 0);
  assert.strictEqual(rec._limitTimer, null);
  assert.strictEqual(oldUrl.revoked, true);
  assert.ok(ctx.nodes.every((n) => n.disconnected === true || n === ctx.destination));
});

test('recorder-worklet transfiere los ArrayBuffer de cada chunk completo con Transferables', () => {
  let registered = null;
  class MockWorkletProcessor {
    constructor() {
      this.messages = [];
      this.port = {
        postMessage: (message, transfer) => {
          this.messages.push({ message, transfer });
        },
        onmessage: null,
      };
    }
  }
  const sandbox = {
    AudioWorkletProcessor: MockWorkletProcessor,
    registerProcessor(name, cls) { registered = cls; },
    Float32Array,
    Math,
    Number,
    Array,
    Object,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(WORKLET_PATH, 'utf8'), sandbox, { filename: 'recorder-worklet.js' });
  assert.ok(registered);
  const proc = new registered();
  proc.port.onmessage({ data: { type: 'start', takeId: 7 } });
  assert.strictEqual(proc.recording, true);

  const inputL = new Float32Array(1024);
  const inputR = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) {
    inputL[i] = i / 2048;
    inputR[i] = -i / 2048;
  }
  const outL = new Float32Array(1024);
  const outR = new Float32Array(1024);
  proc.process([[inputL, inputR]], [[outL, outR]]);

  const chunkMsg = proc.messages.find((m) => m.message.type === 'chunk');
  assert.ok(chunkMsg, 'debe emitir un chunk');
  assert.strictEqual(chunkMsg.message.frames, 1024);
  assert.strictEqual(chunkMsg.message.takeId, 7);
  assert.ok(Array.isArray(chunkMsg.transfer) && chunkMsg.transfer.length === 2,
    'debe pasar lista de 2 Transferables');
  assert.strictEqual(chunkMsg.transfer[0], chunkMsg.message.left.buffer);
  assert.strictEqual(chunkMsg.transfer[1], chunkMsg.message.right.buffer);
  assert.strictEqual(chunkMsg.message.left[10], inputL[10]);
  assert.strictEqual(chunkMsg.message.right[10], inputR[10]);
  assert.strictEqual(proc._fill, 0);
  assert.notStrictEqual(proc._bufL, chunkMsg.message.left, 'debe renovar buffer tras transferir');

  // Pass-through transparente y cierre parcial sin transferencia.
  assert.strictEqual(outL[10], inputL[10]);
  proc.port.onmessage({ data: { type: 'stop', takeId: 7 } });
  const partial = proc.messages.find((m) => m.message.type === 'chunk' && m.message.frames === 0);
  assert.strictEqual(partial, undefined, 'sin muestras parciales no emite chunk vacío');
  const stopped = proc.messages.find((m) => m.message.type === 'stopped');
  assert.strictEqual(stopped.message.takeId, 7);
  assert.strictEqual(proc.recording, false);
});

async function testAsync() {
  // stop() finaliza la toma y libera los chunks PCM inmediatamente.
  {
    const { rec } = createRecorder(48000);
    rec._initialized = true;
    rec._workletNode = null;
    rec.start();
    assert.strictEqual(rec.isRecording(), true);
    rec._pushChunk(new Float32Array([0.1, 0.2, 0.3, 0.4]), new Float32Array([0.1, 0.2, 0.3, 0.4]));
    rec._pushChunk(new Float32Array([0.5, 0.6]), new Float32Array([0.5, 0.6]));
    assert.strictEqual(rec._totalFrames, 6);
    assert.strictEqual(rec._leftChunks.length, 2);

    const result = await rec.stop();
    assert.ok(result && result.blob, 'debe devolver Blob');
    assert.strictEqual(result.durationSec, 6 / 48000);
    assert.strictEqual(result.blob.size, 44 + 6 * 4);
    assert.strictEqual(rec._leftChunks.length, 0, 'chunks izquierdos liberados');
    assert.strictEqual(rec._rightChunks.length, 0, 'chunks derechos liberados');
    assert.strictEqual(rec._totalFrames, 0, 'contador de frames reiniciado');
    assert.strictEqual(rec.isRecording(), false);
    rec.dispose();
    checks++;
    console.log('[OK] stop() finaliza la toma y vacía _leftChunks/_rightChunks/_totalFrames');
  }

  // Límite maxRecordingSec.
  {
    const { rec } = createRecorder(1000, { maxRecordingSec: 0.01 });
    rec._initialized = true;
    rec._workletNode = null;
    rec.start();
    rec._pushChunk(new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]));
    rec._pushChunk(new Float32Array([0.7, 0.8, 0.9, 1.0, 0.1, 0.2]));
    assert.strictEqual(rec.isRecording(), false, 'auto-stop al alcanzar el límite');
    assert.strictEqual(rec._totalFrames, 0, 'chunks liberados tras finalizar');
    const result = rec.getLastResult();
    assert.ok(result && result.blob);
    assert.strictEqual(result.blob.size, 44 + 10 * 4, 'máximo 10 frames');
    assert.strictEqual(result.durationSec, 10 / 1000);
    assert.ok(rec.getLastWarning() && rec.getLastWarning().indexOf('Límite de memoria') !== -1);
    rec.dispose();
    checks++;
    console.log('[OK] límite maxRecordingSec detiene la toma, recorta frames y fija aviso');
  }

  console.log('\n[PASS] wavRecorder.test.js — ' + checks + ' grupos de pruebas OK');
}

testAsync().catch((err) => {
  console.error('[FAIL] wavRecorder.test.js');
  console.error(err);
  process.exit(1);
});
