'use strict';

/**
 * OM-84 Studio — Pruebas del Rack FX y headroom del master (T17.7)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/effectsChain.test.js
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EffectsChain = require(path.join(ROOT, 'js', 'audio', 'effectsChain.js'));
const SynthEngine = require(path.join(ROOT, 'js', 'audio', 'synthEngine.js'));
const CircuitModels = require(path.join(ROOT, 'js', 'audio', 'circuitModels.js'));
const DefaultModels = require(path.join(ROOT, 'js', 'models', 'defaultModels.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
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

function createMockAudioContext() {
  const ctxNodes = [];
  const paramEvents = [];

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
    ctxNodes.push(node);
    return node;
  }

  function createGain(value) {
    const events = [];
    paramEvents.push(events);
    return initNode({ gain: createParam(value === undefined ? 1 : value, events) });
  }

  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    nodes: ctxNodes,
    paramEvents,
    connected: [],
    createGain() { return createGain(1); },
    createBiquadFilter() {
      const events = [];
      paramEvents.push(events);
      return initNode({
        type: 'lowpass',
        frequency: createParam(350, events),
        Q: createParam(1, events),
        gain: createParam(0, events),
      });
    },
    createDelay() {
      const events = [];
      paramEvents.push(events);
      return initNode({ delayTime: createParam(0, events) });
    },
    createOscillator() {
      const events = [];
      paramEvents.push(events);
      const osc = initNode({
        type: 'sine',
        frequency: createParam(440, events),
        detune: createParam(0, events),
        started: false,
        stopped: false,
        start() { osc.started = true; },
        stop() { osc.stopped = true; },
      });
      return osc;
    },
    createConvolver() {
      const ops = [];
      let normalize = false;
      let buffer = null;
      const node = initNode({ ops });
      Object.defineProperty(node, 'normalize', {
        configurable: true,
        get() { return normalize; },
        set(value) {
          normalize = value;
          ops.push({ op: 'normalize', value: value });
        },
      });
      Object.defineProperty(node, 'buffer', {
        configurable: true,
        get() { return buffer; },
        set(value) {
          buffer = value;
          ops.push({ op: 'buffer', value: value });
        },
      });
      return node;
    },
    createDynamicsCompressor() {
      return initNode({
        threshold: createParam(-24, []),
        knee: createParam(30, []),
        ratio: createParam(12, []),
        attack: createParam(0.003, []),
        release: createParam(0.25, []),
      });
    },
    createAnalyser() {
      const node = initNode({
        fftSize: 2048,
        smoothingTimeConstant: 0.8,
        _floatData: new Float32Array(8).fill(0.25),
        getFloatTimeDomainData(arr) {
          for (let i = 0; i < arr.length; i++) {
            arr[i] = this._floatData[i % this._floatData.length];
          }
        },
      });
      return node;
    },
    createChannelSplitter() { return initNode({}); },
    createChannelMerger() { return initNode({}); },
    createBuffer(channels, length, sampleRate) {
      const data = [];
      for (let ch = 0; ch < channels; ch++) data.push(new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData(ch) { return data[ch]; },
      };
    },
    // Extensiones para instanciar SynthEngine (headroom del master).
    createPeriodicWave(real, imag) { return { real: Array.from(real), imag: Array.from(imag) }; },
    createIIRFilter(b, a) {
      return initNode({ type: 'iir', b: Array.from(b), a: Array.from(a) });
    },
    createWaveShaper() {
      return initNode({ type: 'waveshaper', curve: null, oversample: 'none' });
    },
  };

  return ctx;
}

test('EffectsChain fija entrada estéreo explícita (upmix file://) y reverb normalize antes de buffer', () => {
  const ctx = createMockAudioContext();
  const fx = new EffectsChain(ctx, { params: { reverbMix: 0 } });

  assert.strictEqual(fx.input.channelCount, 2);
  assert.strictEqual(fx.input.channelCountMode, 'explicit');
  assert.strictEqual(fx.input.channelInterpretation, 'speakers');

  assert.strictEqual(fx.reverbConvolver.normalize, true);
  assert.ok(Array.isArray(fx.reverbConvolver.ops));
  const normIdx = fx.reverbConvolver.ops.findIndex((o) => o.op === 'normalize' && o.value === true);
  const bufIdx = fx.reverbConvolver.ops.findIndex((o) => o.op === 'buffer');
  assert.ok(normIdx !== -1 && bufIdx !== -1, 'debe registrar normalize y buffer');
  assert.ok(normIdx < bufIdx, 'normalize debe fijarse antes de asignar buffer');

  fx.disconnect();
});

test('createSpringSpaceIR es determinista, estéreo y con envolvente finita sin extremos', () => {
  const ctx = createMockAudioContext();
  const a = EffectsChain.createSpringSpaceIR(ctx, 0.05, 2.0);
  const b = EffectsChain.createSpringSpaceIR(ctx, 0.05, 2.0);
  assert.strictEqual(a.numberOfChannels, 2);
  assert.strictEqual(a.length, Math.floor(48000 * 0.05));
  assert.deepStrictEqual(a.getChannelData(0), b.getChannelData(0));
  assert.deepStrictEqual(a.getChannelData(1), b.getChannelData(1));
  assert.notDeepStrictEqual(Array.from(a.getChannelData(0)), Array.from(a.getChannelData(1)));

  for (let ch = 0; ch < 2; ch++) {
    const data = a.getChannelData(ch);
    assert.ok(Math.abs(data[0]) < 1e-12, 'fade-in desde 0');
    assert.ok(Math.abs(data[data.length - 1]) < 1e-5, 'fade-out a ~0');
    let max = 0;
    for (let i = 0; i < data.length; i++) {
      assert.ok(Number.isFinite(data[i]));
      max = Math.max(max, Math.abs(data[i]));
    }
    assert.ok(max > 0.01 && max < 1.5);
  }
});

test('setParams aplica clamping, rechaza valores inválidos y devuelve copia', () => {
  const ctx = createMockAudioContext();
  const fx = new EffectsChain(ctx);
  assert.strictEqual(fx.getParams().reverbMix, 0);

  const out = fx.setParams({
    warmth: 2,
    chorusMix: -1,
    delayMix: 0.5,
    delayTime: 99,
    reverbMix: -0.4,
    masterVolume: 1.7,
  });
  assert.deepStrictEqual(out, {
    warmth: 1,
    chorusMix: 0,
    delayMix: 0.5,
    delayTime: 0.65,
    reverbMix: 0,
    masterVolume: 1,
  });
  assert.strictEqual(fx.warmthPeak.gain.value, 3.5);
  assert.strictEqual(fx.warmthLPF.frequency.value, 4500);
  assert.strictEqual(fx.reverbWet.gain.value, 0);
  assert.strictEqual(fx.masterGain.gain.value, 1);

  const low = fx.setParams({ delayTime: 0.001, chorusMix: 9 });
  assert.strictEqual(low.delayTime, 0.08);
  assert.strictEqual(low.chorusMix, 1);

  const copy = fx.getParams();
  copy.warmth = 0.123;
  assert.strictEqual(fx.getParams().warmth, 1, 'getParams debe devolver copia');
  assert.throws(() => fx.setParams(null), TypeError);
  assert.throws(() => fx.setParams({ warmth: NaN }), TypeError);
  assert.throws(() => fx.setParams({ delayTime: Infinity }), TypeError);

  fx.disconnect();
});

test('getOutputLevel devuelve RMS suavizado acotado 0..1 y tolera analizador sin datos', () => {
  const ctx = createMockAudioContext();
  const fx = new EffectsChain(ctx);
  const first = fx.getOutputLevel();
  const second = fx.getOutputLevel();
  assert.ok(first > 0 && first <= 1);
  assert.ok(second > first && second <= 1, 'debe suavizar con ataque y acotar a 1');

  fx.analyser.getFloatTimeDomainData = () => { throw new Error('analizador roto'); };
  const held = fx.getOutputLevel();
  assert.strictEqual(held, second, 'ante error mantiene último nivel finito');

  fx.disconnect();
});

test('disconnect detiene el LFO y desconecta todos los nodos del rack', () => {
  const ctx = createMockAudioContext();
  const fx = new EffectsChain(ctx);
  fx.disconnect();
  assert.strictEqual(fx.chorusLFO.stopped, true);
  assert.ok(ctx.nodes.length > 20);
  assert.ok(ctx.nodes.every((node) => node.disconnected === true),
    'todos los nodos creados por EffectsChain deben quedar desconectados');
});

test('T17.7 headroom del SynthEngine: pre-atención 0.55, makeup compensado y pico nominal < 0.9', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, DefaultModels.DEFAULT_HARMONICS);

  assert.strictEqual(SynthEngine.MASTER_INPUT_HEADROOM, 0.55);
  assert.strictEqual(engine.masterIn.gain.value, 0.55);
  assert.ok(Math.abs(engine.masterMakeup.gain.value - (1.65 / 0.55)) < 1e-9);
  assert.ok(Math.abs(SynthEngine.MASTER_MAKEUP_BASE - 3.0) < 1e-9);
  assert.ok(SynthEngine.MASTER_MAKEUP_OM27 < SynthEngine.MASTER_MAKEUP_BASE);

  function nominalPeak(profile, speaker) {
    const ch = CircuitModels.computePassiveChordCoeffs(profile, 48000);
    const bs = CircuitModels.computePassiveBassCoeffs(profile, 48000);
    const master = CircuitModels.computeMasterStageCoeffs(profile, 48000);
    let chMax = 0;
    let bsMax = 0;
    let masterMax = 0;
    for (let f = 40; f <= 7000; f *= 1.04) {
      let mag = 1;
      for (const s of ch.stages) mag *= CircuitModels.evalIirMagnitude(s.b, s.a, f, 48000);
      chMax = Math.max(chMax, mag);
      mag = 1;
      for (const s of bs.stages) mag *= CircuitModels.evalIirMagnitude(s.b, s.a, f, 48000);
      bsMax = Math.max(bsMax, mag);
      mag = 1;
      for (const s of master.stages) mag *= CircuitModels.evalIirMagnitude(s.b, s.a, f, 48000);
      masterMax = Math.max(masterMax, mag);
    }
    const chordBusLevel = (0.34 * 0.65 * chMax * ch.makeupGain) +
      (0.42 * 0.65 * bsMax * bs.makeupGain);
    const makeup = profile === 'om27' ? SynthEngine.MASTER_MAKEUP_OM27 : SynthEngine.MASTER_MAKEUP_BASE;
    return chordBusLevel * SynthEngine.MASTER_INPUT_HEADROOM * makeup *
      masterMax * master.makeupGain * (speaker ? 1.12 : 1);
  }

  for (const mode of ['line', 'speaker']) {
    engine.setOutputMode(mode);
    for (const profile of ['om84', 'om27']) {
      engine.setCircuitProfile(profile);
      const peak = nominalPeak(profile, mode === 'speaker');
      assert.ok(peak > 0.5, profile + '/' + mode + ' no debe quedar anémico: ' + peak);
      assert.ok(peak < 0.9, profile + '/' + mode + ' debe quedar < 0.9 pico: ' + peak);
    }
  }

  engine.destroy();
});

console.log('\n[PASS] effectsChain.test.js — ' + checks + ' grupos de pruebas OK');
