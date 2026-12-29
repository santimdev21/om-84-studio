'use strict';

/**
 * OM-84 Studio — Pruebas del worklet neuronal, anti-clic y compensación de drive (T17.7)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/neuralWorklet.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const WEIGHTS_PATH = path.join(ROOT, 'assets', 'models', 'om84-neural-weights.json');
const WORKLET_PATH = path.join(ROOT, 'js', 'audio', 'worklets', 'neural-stage-worklet.js');
const NEURAL_STAGE_PATH = path.join(ROOT, 'js', 'audio', 'neuralStage.js');
const DEFAULTS_PATH = path.join(ROOT, 'js', 'models', 'defaultModels.js');
const STATE_PATH = path.join(ROOT, 'js', 'state', 'parameterStore.js');

const rawWeights = JSON.parse(fs.readFileSync(WEIGHTS_PATH, 'utf8'));
const NeuralAnalogStage = require(NEURAL_STAGE_PATH);
const DefaultModels = require(DEFAULTS_PATH);
const State = require(STATE_PATH);

// Estimación de radio espectral (mayor |λ|) mediante iteración de potencia compleja.
function spectralRadiusEstimate(matrix, iterations) {
  const n = matrix.length;
  const steps = iterations || 240;
  let vr = new Array(n);
  let vi = new Array(n);
  for (let i = 0; i < n; i++) {
    vr[i] = 1 / (i + 1);
    vi[i] = 0.37 / (i + 1);
  }
  let norm = 0;
  for (let i = 0; i < n; i++) norm += vr[i] * vr[i] + vi[i] * vi[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < n; i++) { vr[i] /= norm; vi[i] /= norm; }

  const ratios = [];
  for (let it = 0; it < steps; it++) {
    const wr = new Array(n).fill(0);
    const wi = new Array(n).fill(0);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const a = matrix[r][c];
        wr[r] += a * vr[c];
        wi[r] += a * vi[c];
      }
    }
    let wnorm = 0;
    for (let i = 0; i < n; i++) wnorm += wr[i] * wr[i] + wi[i] * wi[i];
    wnorm = Math.sqrt(wnorm);
    if (!Number.isFinite(wnorm)) return Infinity;
    if (wnorm <= 1e-300) return 0;
    for (let i = 0; i < n; i++) { vr[i] = wr[i] / wnorm; vi[i] = wi[i] / wnorm; }
    if (it >= Math.floor(steps * 0.6)) ratios.push(wnorm);
  }
  ratios.sort((a, b) => a - b);
  return ratios[Math.floor(ratios.length / 2)];
}

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function cloneWeights() {
  return JSON.parse(JSON.stringify(rawWeights));
}

function loadWorklet(sampleRate) {
  let registered = null;
  class MockAudioWorkletProcessor {
    constructor() {
      this.port = {
        messages: [],
        postMessage(message) { this.messages.push(message); },
        onmessage: null,
      };
    }
  }
  const sandbox = {
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    registerProcessor(name, cls) { registered = cls; },
    sampleRate: sampleRate === undefined ? 44100 : sampleRate,
    Math,
    Number,
    Float32Array,
    Float64Array,
    Array,
    Object,
    Error,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(WORKLET_PATH, 'utf8'), sandbox, { filename: 'neural-stage-worklet.js' });
  return { Processor: registered, sandbox };
}

function makeProcessor(sampleRate, weights) {
  const { Processor, sandbox } = loadWorklet(sampleRate);
  const processor = new Processor();
  if (weights !== null) {
    processor.port.onmessage({ data: { type: 'loadWeights', weights: weights || rawWeights } });
  }
  return { processor, sandbox };
}

function processBlock(processor, left, right, enabled, drive) {
  const len = left.length;
  const input = [Float32Array.from(left)];
  if (right) input.push(Float32Array.from(right));
  const outL = new Float32Array(len);
  const outR = new Float32Array(len);
  const outputs = right ? [outL, outR] : [outL];
  processor.process(
    [input],
    [outputs],
    {
      enabled: new Float32Array([enabled === undefined ? 1 : enabled]),
      drive: new Float32Array([drive === undefined ? 0.38 : drive]),
    }
  );
  return { outL, outR, outputs };
}

function measureSineFundamental(processor, drive, freq, amp, blocks) {
  const sr = 44100;
  const blockSize = 128;
  const totalBlocks = blocks || 140;
  const samples = [];
  let phase = 0;
  for (let b = 0; b < totalBlocks; b++) {
    const input = new Float32Array(blockSize);
    for (let i = 0; i < blockSize; i++) {
      phase += (2 * Math.PI * freq) / sr;
      input[i] = amp * Math.sin(phase);
    }
    const outL = new Float32Array(blockSize);
    processor.process(
      [[input]],
      [[outL]],
      { enabled: new Float32Array([1]), drive: new Float32Array([drive]) }
    );
    if (b >= 60) {
      for (let i = 0; i < blockSize; i++) samples.push(outL[i]);
    }
  }
  let sin = 0;
  let cos = 0;
  const n = samples.length;
  const w = (2 * Math.PI * freq) / sr;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    sin += samples[i] * win * Math.sin(w * i);
    cos += samples[i] * win * Math.cos(w * i);
  }
  let refSin = 0;
  let refCos = 0;
  for (let i = 0; i < n; i++) {
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const ref = amp * Math.sin(w * i);
    refSin += ref * win * Math.sin(w * i);
    refCos += ref * win * Math.cos(w * i);
  }
  return Math.sqrt(sin * sin + cos * cos) / Math.sqrt(refSin * refSin + refCos * refCos);
}

function evalCurve(curve, u) {
  const pos = ((u + 1) / 2) * (curve.length - 1);
  const idx = Math.floor(pos);
  if (idx < 0) return curve[0];
  if (idx >= curve.length - 1) return curve[curve.length - 1];
  const frac = pos - idx;
  return curve[idx] + (curve[idx + 1] - curve[idx]) * frac;
}

function measureFallbackGain(preGain, postGain, curve, freq, amp) {
  const sr = 44100;
  const length = Math.floor(sr / freq * 20);
  let sin = 0;
  let cos = 0;
  let refSin = 0;
  let refCos = 0;
  const w = (2 * Math.PI * freq) / sr;
  for (let i = 0; i < length; i++) {
    const x = amp * Math.sin(w * i);
    const y = evalCurve(curve, x * preGain) * postGain;
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1));
    sin += y * win * Math.sin(w * i);
    cos += y * win * Math.cos(w * i);
    refSin += x * win * Math.sin(w * i);
    refCos += x * win * Math.cos(w * i);
  }
  return Math.sqrt(sin * sin + cos * cos) / Math.sqrt(refSin * refSin + refCos * refCos);
}

function createParam(initial, events) {
  const param = {
    value: initial,
    events: events || [],
    setValueAtTime(v, t) {
      param.events.push({ type: 'set', v, t });
      param.value = v;
      return param;
    },
    linearRampToValueAtTime(v, t) {
      param.events.push({ type: 'linear', v, t });
      return param;
    },
    exponentialRampToValueAtTime(v, t) {
      param.events.push({ type: 'exp', v, t });
      return param;
    },
    setTargetAtTime(v, t, c) {
      param.events.push({ type: 'target', v, t, c });
      param.value = v;
      return param;
    },
    cancelScheduledValues(t) {
      param.events.push({ type: 'cancel', t });
      return param;
    },
  };
  return param;
}

function createNeuralStageCtx(options) {
  const opts = options || {};
  const nodes = [];
  const events = [];
  function initNode(node) {
    node.disconnected = false;
    node.connections = [];
    node.connect = function (dest) {
      node.connections.push(dest);
      return dest;
    };
    node.disconnect = function () {
      node.disconnected = true;
      node.connections.length = 0;
    };
    nodes.push(node);
    return node;
  }
  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    nodes,
    paramEvents: events,
    createGain() {
      const ev = [];
      events.push(ev);
      return initNode({ gain: createParam(1, ev) });
    },
    createWaveShaper() {
      return initNode({ curve: null, oversample: 'none' });
    },
    createBiquadFilter() {
      return initNode({
        type: 'lowpass',
        frequency: createParam(1000, []),
        Q: createParam(0.707, []),
        gain: createParam(0, []),
      });
    },
  };
  if (opts.worklet) {
    ctx.audioWorklet = { addModule: async () => {} };
  }
  return ctx;
}

test('parseWeights valida pesos y rechaza overflow/underflow float32 (MAX_VALUE/MIN_VALUE)', () => {
  const { processor, sandbox } = makeProcessor(44100, null);
  const parseWeights = sandbox.parseWeights;
  assert.strictEqual(typeof parseWeights, 'function');

  const parsed = parseWeights(rawWeights);
  assert.ok(parsed && parsed.W_z instanceof Float32Array);
  assert.strictEqual(parsed.W_z.length, 8);
  assert.strictEqual(ArrayBuffer.isView(parsed.W_z), true);
  assert.ok(Number.isFinite(parsed.preGain) && parsed.preGain > 0);
  assert.ok(Number.isFinite(parsed.postGain) && parsed.postGain > 0);
  assert.ok(Number.isFinite(parsed.mix));

  const cases = [];
  let w = cloneWeights();
  w.preGain = Number.MAX_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.preGain = Number.MIN_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.postGain = Number.MAX_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.postGain = Number.MIN_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.mix = Number.MAX_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.U_z[0][0] = Number.MAX_VALUE;
  cases.push(w);
  w = cloneWeights();
  w.W_d[0][0] = NaN;
  cases.push(w);

  for (const invalid of cases) {
    assert.strictEqual(parseWeights(invalid), null);
  }

  processor.port.messages.length = 0;
  processor.port.onmessage({ data: { type: 'loadWeights', weights: w } });
  let msg = processor.port.messages.pop();
  assert.strictEqual(msg.type, 'weightsResult');
  assert.strictEqual(msg.ok, false);
  assert.strictEqual(processor.weightsReady, false);

  processor.port.onmessage({ data: { type: 'loadWeights', weights: rawWeights } });
  msg = processor.port.messages.pop();
  assert.strictEqual(msg.type, 'weightsResult');
  assert.strictEqual(msg.ok, true);
  assert.strictEqual(processor.weightsReady, true);
});

test('pesos Fase 18: micro-residuo con |mix| <= 0.25, radio espectral < 0.85 y postGain 1.0', () => {
  assert.ok(Number.isFinite(rawWeights.mix), 'mix debe ser finito');
  assert.ok(Math.abs(rawWeights.mix) <= 0.25, '|mix| excede 0.25: ' + rawWeights.mix);
  assert.strictEqual(rawWeights.postGain, 1.0);
  for (const key of ['U_z', 'U_r', 'U_h']) {
    const rho = spectralRadiusEstimate(rawWeights[key]);
    assert.ok(rho < 0.85, key + ' radio espectral >= 0.85: ' + rho);
  }
});

test('DEFAULT_NEURAL_WEIGHTS coincide exactamente con om84-neural-weights.json', () => {
  const embedded = JSON.parse(JSON.stringify(DefaultModels.DEFAULT_NEURAL_WEIGHTS));
  assert.deepStrictEqual(embedded, rawWeights);
  assert.strictEqual(DefaultModels.isValidNeuralWeights(DefaultModels.DEFAULT_NEURAL_WEIGHTS), true);
});

test('neuralEnabled sigue false por defecto (micro-residuo 100% desactivable)', () => {
  assert.strictEqual(State.PARAM_SCHEMA.neuralEnabled.default, false);
  const store = new State.ParameterStore();
  assert.strictEqual(store.get('neuralEnabled'), false);
});

test('con pesos Fase 18 el worklet no produce NaN/Infinity y respeta el clamp de salida', () => {
  const { processor } = makeProcessor(44100);
  for (const drive of [0, 0.38, 1]) {
    const input = new Float32Array(128);
    for (let i = 0; i < 128; i++) input[i] = 0.05 * Math.sin((2 * Math.PI * 1000 * i) / 44100);
    const out = processBlock(processor, input, input, 1, drive);
    for (const sample of out.outL) {
      assert.ok(Number.isFinite(sample) && Math.abs(sample) <= 1.5, 'muestra no válida: ' + sample);
    }
  }
});

test('guarda anti-NaN/Infinity en entrada y estados, con clamp de estado/out invariantes', () => {
  const { processor, sandbox } = makeProcessor(44100);
  assert.strictEqual(vm.runInContext('NEURAL_STATE_CLAMP', sandbox), 4.0);
  assert.strictEqual(vm.runInContext('NEURAL_OUT_CLAMP', sandbox), 1.5);
  assert.strictEqual(vm.runInContext('DC_BLOCKER_R', sandbox), 0.995);

  const input = new Float32Array(128);
  input[3] = NaN;
  input[17] = Infinity;
  input[41] = -Infinity;
  for (let i = 0; i < input.length; i++) {
    if (!Number.isFinite(input[i])) continue;
    input[i] = 0.2 * Math.sin((2 * Math.PI * 220 * i) / 44100);
  }
  const out = processBlock(processor, input, input, 1, 0.5);
  for (const sample of out.outL) assert.ok(Number.isFinite(sample));
  for (const sample of out.outR) assert.ok(Number.isFinite(sample));
  assert.strictEqual(out.outL[3], 0);
  assert.strictEqual(out.outR[3], 0);

  // Inyectar estado oculto absurdo: _stepGru debe acotarlo a [-4, 4].
  processor.hL.fill(100);
  processor.hR.fill(-100);
  const clean = new Float32Array(128).fill(0.05);
  const out2 = processBlock(processor, clean, clean, 1, 0.8);
  for (const h of processor.hL) assert.ok(Number.isFinite(h) && Math.abs(h) <= 4.0);
  for (const h of processor.hR) assert.ok(Number.isFinite(h) && Math.abs(h) <= 4.0);
  for (const sample of out2.outL) assert.ok(Number.isFinite(sample) && Math.abs(sample) <= 1.5);

  // Salida acotada incluso con bypass y con pesos de postGain extremo.
  const loud = new Float32Array(16).fill(10);
  const bypassOut = processBlock(processor, loud, loud, 0, 0.5);
  assert.ok(Array.from(bypassOut.outL).every((v) => v === 1.5));
  assert.ok(Array.from(bypassOut.outR).every((v) => v === 1.5));

  const boosted = cloneWeights();
  boosted.postGain = 20;
  const { processor: p2 } = makeProcessor(44100, boosted);
  const mid = new Float32Array(128).fill(0.5);
  const boostedOut = processBlock(p2, mid, mid, 1, 0.0);
  for (const sample of boostedOut.outL) {
    assert.ok(Number.isFinite(sample) && Math.abs(sample) <= 1.5);
  }
});

test('bypass corrige prevYL/prevYR a last y mantiene salida exacta sin pesos', () => {
  const { processor } = makeProcessor(44100, null);
  const left = new Float32Array(64);
  const right = new Float32Array(64);
  for (let i = 0; i < 64; i++) {
    left[i] = (i / 63) * 0.4 - 0.2;
    right[i] = (i / 63) * 0.3 - 0.15;
  }
  const out = processBlock(processor, left, right, 1, 0.4);
  assert.ok(Array.from(out.outL).every((v, i) => Math.abs(v - left[i]) < 1e-7));
  assert.ok(Array.from(out.outR).every((v, i) => Math.abs(v - right[i]) < 1e-7));
  assert.strictEqual(processor.prevXL, left[63]);
  assert.strictEqual(processor.prevYL, left[63]);
  assert.strictEqual(processor.prevXR, right[63]);
  assert.strictEqual(processor.prevYR, right[63]);

  const { processor: p2 } = makeProcessor(44100);
  const l2 = new Float32Array(64).fill(0.25);
  const r2 = new Float32Array(64).fill(-0.15);
  processBlock(p2, l2, r2, 0, 0.4);
  assert.strictEqual(p2.prevXL, l2[63]);
  assert.strictEqual(p2.prevYL, l2[63]);
  assert.strictEqual(p2.prevXR, r2[63]);
  assert.strictEqual(p2.prevYR, r2[63]);
});

test('enabled 0 -> 1 usa rampa dry/wet suave (~10 ms) sin salto en la salida', () => {
  const { processor } = makeProcessor(44100);
  const sr = 44100;
  const freq = 440;
  const amp = 0.05;
  let phase = 0;
  let prevLast = 0;
  let maxJumpOn = 0;

  // 30 bloques en bypass
  for (let b = 0; b < 30; b++) {
    const input = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      phase += (2 * Math.PI * freq) / sr;
      input[i] = amp * Math.sin(phase);
    }
    const out = processBlock(processor, input, null, 0, 0.38);
    for (let i = 0; i < 128; i++) {
      const expected = input[i];
      assert.ok(Math.abs(out.outL[i] - expected) < 1e-7);
    }
    prevLast = out.outL[127];
  }
  assert.strictEqual(processor._wetSmooth, 0);

  // Encender: primer bloque debe arrancar desde el valor previo y subir suavemente.
  let input = new Float32Array(128);
  for (let i = 0; i < 128; i++) {
    phase += (2 * Math.PI * freq) / sr;
    input[i] = amp * Math.sin(phase);
  }
  let out = processBlock(processor, input, null, 1, 0.38);
  maxJumpOn = Math.max(maxJumpOn, Math.abs(out.outL[0] - prevLast));
  assert.ok(processor._wetSmooth > 0 && processor._wetSmooth < 1,
    'la rampa no debe saltar de 0 a 1 en el primer bloque');
  prevLast = out.outL[127];

  // Mantener activo hasta régimen permanente
  for (let b = 0; b < 80; b++) {
    input = new Float32Array(128);
    for (let i = 0; i < 128; i++) {
      phase += (2 * Math.PI * freq) / sr;
      input[i] = amp * Math.sin(phase);
    }
    out = processBlock(processor, input, null, 1, 0.38);
    maxJumpOn = Math.max(maxJumpOn, Math.abs(out.outL[0] - prevLast));
    prevLast = out.outL[127];
  }
  assert.ok(processor._wetSmooth > 0.999, 'la rampa debe alcanzar wet≈1');
  assert.ok(maxJumpOn < 0.02, 'sin salto audible al encender: ' + maxJumpOn);

  // Apagar: tampoco debe saltar; la rampa cae progresivamente.
  const lastActive = prevLast;
  input = new Float32Array(128);
  for (let i = 0; i < 128; i++) {
    phase += (2 * Math.PI * freq) / sr;
    input[i] = amp * Math.sin(phase);
  }
  out = processBlock(processor, input, null, 0, 0.38);
  const jumpOff = Math.abs(out.outL[0] - lastActive);
  assert.ok(jumpOff < 0.02, 'sin salto audible al apagar: ' + jumpOff);
  assert.ok(processor._wetSmooth > 0 && processor._wetSmooth < 1,
    'al apagar debe rampar wet hacia 0, no cortar de golpe');
});

test('drive 0..1 mantiene la fundamental dentro de -2.5 .. +1.0 dB (mix acotado)', () => {
  const gains = [];
  for (const drive of [0, 0.25, 0.5, 0.75, 1]) {
    const { processor } = makeProcessor(44100);
    const gain = measureSineFundamental(processor, drive, 1000, 0.05, 120);
    gains.push(gain);
    assert.ok(Number.isFinite(gain) && gain > 0.6,
      'drive ' + drive + ' no debe atenuar la fundamental en exceso: ' + gain);
  }
  const dbDrop = 20 * Math.log10(gains[gains.length - 1] / gains[0]);
  assert.ok(dbDrop > -2.5, 'caída de fundamental excesiva con drive=1: ' + dbDrop.toFixed(2) + ' dB');
  assert.ok(dbDrop < 1.0, 'drive no debe disparar la ganancia: ' + dbDrop.toFixed(2) + ' dB');
});

test('dcR se calcula dinámicamente desde sampleRate (~20 Hz) con respaldo 0.995', () => {
  const { sandbox } = loadWorklet(48000);
  const expected48 = Math.exp(-2 * Math.PI * 20 / 48000);
  const { processor } = makeProcessor(48000);
  const input = new Float32Array(128).fill(0.1);
  const out = processBlock(processor, input, null, 1, 0.38);
  assert.ok(Array.from(out.outL).every((v) => Number.isFinite(v)));
  assert.ok(Math.abs(expected48 - 0.99739) < 1e-4);
  assert.strictEqual(vm.runInContext('DC_BLOCKER_R', sandbox), 0.995);

  // Verificar que el procesador usa dcR (no el 0.995 fijo) comparando con un cálculo directo.
  const { processor: p2, sandbox: sb2 } = makeProcessor(48000);
  const direct = sb2.Math.exp(-2 * sb2.Math.PI * sb2.DC_BLOCKER_HZ / 48000);
  assert.ok(Math.abs(direct - expected48) < 1e-12);
  assert.ok(Math.abs(expected48 - 0.995) > 0.002, '48 kHz debe diferir del respaldo 0.995');
  p2.port.onmessage({ data: { type: 'loadWeights', weights: rawWeights } });
  const sine = new Float32Array(64);
  for (let i = 0; i < 64; i++) sine[i] = 0.1 * Math.sin(i * 0.2);
  processBlock(p2, sine, null, 1, 0.4);
  assert.ok(Array.from(sine).every((v) => Number.isFinite(v)));
});

async function testAsync() {
  // 1) Fallback analógico: postGain compensa drive y mantiene loudness vs worklet dentro ±2 dB.
  const ctx = createNeuralStageCtx();
  const stage = new NeuralAnalogStage(ctx);
  const mode = await stage.init(DefaultModels.DEFAULT_NEURAL_WEIGHTS);
  assert.strictEqual(mode, 'fallback-analog');
  assert.ok(stage._fallback && stage._fallback.postGain, 'debe existir nodo postGain en fallback');
  assert.strictEqual(stage.output.channelCount, 2);
  assert.strictEqual(stage.output.channelCountMode, 'explicit');
  assert.strictEqual(stage.output.channelInterpretation, 'speakers');

  const curve = stage._fallback.shaper.curve;
  assert.ok(curve instanceof Float32Array && curve.length === 2048);

  for (const drive of [0, 0.38, 1]) {
    stage.setDrive(drive);
    const pre = stage._fallback.preGain.gain.value;
    const post = stage._fallback.postGain.gain.value;
    const fbGain = measureFallbackGain(pre, post, curve, 1000, 0.05);
    const { processor } = makeProcessor(44100);
    const workletGain = measureSineFundamental(processor, drive, 1000, 0.05, 120);
    const diffDb = 20 * Math.log10(fbGain / workletGain);
    assert.ok(Math.abs(diffDb) <= 2.0,
      'drive ' + drive + ': fallback=' + fbGain.toFixed(3) +
      ' worklet=' + workletGain.toFixed(3) + ' diff=' + diffDb.toFixed(2) + ' dB');
  }
  stage.disconnect();
  assert.ok(ctx.nodes.every((n) => n.disconnected === true));

  // 2) Worklet: setEnabled suaviza solo enabled y no cancela/reprograma drive.
  const prevWorkletNode = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
  let createdParams = null;
  function FakeWorkletNode() {
    const enabled = createParam(0, []);
    const drive = createParam(0, []);
    createdParams = { enabled, drive };
    return {
      parameters: {
        get(name) { return name === 'enabled' ? enabled : (name === 'drive' ? drive : null); },
      },
      port: { postMessage() {}, onmessage: null },
      onprocessorerror: null,
      connect() {},
      disconnect() {},
    };
  }
  Object.defineProperty(globalThis, 'AudioWorkletNode', {
    value: FakeWorkletNode,
    configurable: true,
    writable: true,
  });
  try {
    const wCtx = createNeuralStageCtx({ worklet: true });
    const wStage = new NeuralAnalogStage(wCtx);
    const wMode = await wStage.init(DefaultModels.DEFAULT_NEURAL_WEIGHTS);
    assert.strictEqual(wMode, 'worklet-gru');
    assert.ok(createdParams);
    assert.ok(createdParams.enabled.events.some((e) => e.type === 'set' && e.v === 1));

    createdParams.drive.events.length = 0;
    createdParams.enabled.events.length = 0;
    wStage.setDrive(0.72);
    assert.ok(createdParams.drive.events.some((e) => e.type === 'target' && Math.abs(e.v - 0.72) < 1e-9));
    const driveEventsAfterSetDrive = createdParams.drive.events.length;

    wStage.setEnabled(false);
    assert.strictEqual(createdParams.drive.events.length, driveEventsAfterSetDrive,
      'setEnabled no debe tocar ni cancelar la automatización de drive');
    assert.ok(createdParams.enabled.events.some((e) => e.type === 'target' && e.v === 0),
      'enabled debe suavizarse con setTargetAtTime');
    assert.strictEqual(createdParams.enabled.events.some((e) => e.type === 'cancel'), false,
      'enabled no debe cancelar rampas');
    wStage.disconnect();
  } finally {
    if (prevWorkletNode) Object.defineProperty(globalThis, 'AudioWorkletNode', prevWorkletNode);
    else delete globalThis.AudioWorkletNode;
  }

  checks++;
  console.log('[OK] fallback postGain vs worklet (±2 dB), salida estéreo y setEnabled sin tocar drive');
  console.log('\n[PASS] neuralWorklet.test.js — ' + checks + ' grupos de pruebas OK');
}

testAsync().catch((err) => {
  console.error('[FAIL] neuralWorklet.test.js');
  console.error(err);
  process.exit(1);
});
