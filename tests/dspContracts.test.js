'use strict';

/**
 * OM-84 Studio — Pruebas de contratos DSP de Fase 2 (T2.4)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/dspContracts.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const JSON_PATH = path.join(ROOT, 'assets', 'models', 'om84-harmonics.json');
const DEFAULT_MODELS_PATH = path.join(ROOT, 'js', 'models', 'defaultModels.js');
const VOICE_POOL_PATH = path.join(ROOT, 'js', 'audio', 'voicePool.js');
const SYNTH_ENGINE_PATH = path.join(ROOT, 'js', 'audio', 'synthEngine.js');

const defaultModels = require(DEFAULT_MODELS_PATH);
const VoicePool = require(VOICE_POOL_PATH);
const SynthEngine = require(SYNTH_ENGINE_PATH);
const CircuitModels = require(path.join(ROOT, 'js', 'audio', 'circuitModels.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

// === Mock mínimo de Web Audio para verificar contratos del synthEngine =======

function createMockAudioContext() {
  const created = { oscillators: [], gains: [], filters: [], periodicWaves: [], bufferSources: [], buffers: [] };
  const badRamps = [];
  const connected = [];

  function makeParam(initial) {
    const param = {
      value: initial,
      events: [],
      setValueAtTime(v, t) {
        param.events.push({ type: 'set', v, t });
        param.value = v;
        return param;
      },
      linearRampToValueAtTime(v, t) {
        param.events.push({ type: 'linear', v, t });
        if (!Number.isFinite(v) || !Number.isFinite(t)) badRamps.push({ type: 'linear', v, t });
        return param;
      },
      exponentialRampToValueAtTime(v, t) {
        param.events.push({ type: 'exp', v, t });
        if (!(typeof v === 'number' && v > 0 && Number.isFinite(v) && Number.isFinite(t))) {
          badRamps.push({ type: 'exp', v, t });
        }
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

  function initNode(node) {
    node.disconnected = false;
    node.connect = function (dest) {
      connected.push({ from: node, to: dest });
      return dest;
    };
    node.disconnect = function () {
      node.disconnected = true;
    };
    return node;
  }

  const ctx = {
    currentTime: 0,
    created,
    badRamps,
    connected,
    createOscillator() {
      const osc = initNode({
        type: 'sine',
        frequency: makeParam(440),
        detune: makeParam(0),
        wave: null,
        startedAt: null,
        stopAt: null,
        onended: null,
        setPeriodicWave(wave) { osc.wave = wave; },
        start(t) { osc.startedAt = t; },
        stop(t) { osc.stopAt = t; },
      });
      created.oscillators.push(osc);
      return osc;
    },
    createGain() {
      const node = initNode({ gain: makeParam(1) });
      created.gains.push(node);
      return node;
    },
    createBiquadFilter() {
      const node = initNode({
        type: 'lowpass',
        frequency: makeParam(350),
        Q: makeParam(1),
        gain: makeParam(0),
      });
      created.filters.push(node);
      return node;
    },
    createPeriodicWave(real, imag) {
      const wave = { real: Array.from(real), imag: Array.from(imag) };
      created.periodicWaves.push(wave);
      return wave;
    },
    createIIRFilter(feedforward, feedback) {
      const node = initNode({ type: 'iir', b: Array.from(feedforward), a: Array.from(feedback) });
      if (!created.iirs) created.iirs = [];
      created.iirs.push(node);
      return node;
    },
    createWaveShaper() {
      const node = initNode({ type: 'waveshaper', curve: null, oversample: 'none' });
      if (!created.shapers) created.shapers = [];
      created.shapers.push(node);
      return node;
    },
    createBuffer(channels, length, sampleRate) {
      const data = [];
      for (let c = 0; c < channels; c++) data.push(new Float32Array(length));
      const buffer = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData(ch) { return data[ch]; },
      };
      created.buffers.push(buffer);
      return buffer;
    },
    createBufferSource() {
      const node = initNode({
        buffer: null,
        loop: false,
        startedAt: null,
        stopAt: null,
        onended: null,
        start(t) { node.startedAt = t; },
        stop(t) { node.stopAt = t; },
      });
      created.bufferSources.push(node);
      return node;
    },
  };
  return ctx;
}

// === 1. Integridad de assets/models/om84-harmonics.json =====================

const rawJson = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
const TIMBRES = ['chordOrgan', 'harpVoice1', 'harpVoice2', 'soloKeyboard', 'autoBass'];

test('om84-harmonics.json contiene los 5 timbres con 32 coeficientes finitos y DC en 0', () => {
  for (const name of TIMBRES) {
    assert.ok(rawJson[name], 'falta timbre ' + name);
    for (const part of ['real', 'imag']) {
      const coeffs = rawJson[name][part];
      assert.ok(Array.isArray(coeffs), name + '.' + part + ' debe ser arreglo');
      assert.strictEqual(coeffs.length, 32, name + '.' + part + ' debe tener 32 coeficientes');
      assert.strictEqual(coeffs[0], 0, name + '.' + part + '[0] debe ser 0 (sin DC)');
      for (const value of coeffs) {
        assert.strictEqual(typeof value, 'number');
        assert.ok(Number.isFinite(value), name + '.' + part + ' contiene un valor no finito');
      }
    }
  }
});

test('voicing contiene los 6 parámetros acústicos calibrados positivos', () => {
  assert.ok(rawJson.voicing && typeof rawJson.voicing === 'object');
  const expected = {
    chordFilterHz: 3200,
    harpFilterMultStart: 14,
    harpFilterMultEnd: 12,
    harpFilterQ: 0.707,
    outputLowCutHz: 25,
    outputHighCutHz: 16000,
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.strictEqual(rawJson.voicing[key], value, key);
    assert.ok(rawJson.voicing[key] > 0);
  }
  assert.ok(Math.abs(rawJson.chordOrgan.imag[2]) < 0.05, 'chordOrgan debe ser predominantemente impar (H2 bajo)');
  assert.ok(Math.abs(rawJson.chordOrgan.imag[3]) >= 0.30, 'chordOrgan H3 >= 0.30');
  if (rawJson.harpVoice1Zones) {
    for (const zone of ['low', 'mid', 'high']) {
      assert.ok(rawJson.harpVoice1Zones[zone], 'zona ' + zone);
      assert.strictEqual(rawJson.harpVoice1Zones[zone].real.length, 32);
      assert.strictEqual(rawJson.harpVoice1Zones[zone].imag.length, 32);
      assert.strictEqual(rawJson.harpVoice1Zones[zone].real[0], 0);
      assert.strictEqual(rawJson.harpVoice1Zones[zone].imag[0], 0);
    }
  }
});

test('DEFAULT_HARMONICS coincide exactamente con om84-harmonics.json y está congelado', () => {
  assert.deepStrictEqual(defaultModels.DEFAULT_HARMONICS, rawJson);
  assert.ok(Object.isFrozen(defaultModels.DEFAULT_HARMONICS));
  assert.ok(Object.isFrozen(defaultModels.DEFAULT_HARMONICS.chordOrgan));
  assert.ok(Object.isFrozen(defaultModels.DEFAULT_HARMONICS.chordOrgan.real));
  assert.strictEqual(defaultModels.isValidHarmonicsModel(rawJson), true);
  assert.strictEqual(defaultModels.isValidHarmonicsModel({}), false);

  const badDc = JSON.parse(JSON.stringify(rawJson));
  badDc.chordOrgan.real[0] = 0.5;
  assert.strictEqual(defaultModels.isValidHarmonicsModel(badDc), false);
});

test('defaultModels UMD expone window.OmniDefaultModels en navegador simulado', () => {
  const source = fs.readFileSync(DEFAULT_MODELS_PATH, 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'defaultModels.js' });
  assert.ok(sandbox.window.OmniDefaultModels);
  const inBrowser = JSON.parse(JSON.stringify(sandbox.window.OmniDefaultModels.DEFAULT_HARMONICS));
  assert.deepStrictEqual(inBrowser, rawJson);
});

// === 2. VoicePool ===========================================================

test('VoicePool exporta las constantes invariantes protegidas', () => {
  assert.strictEqual(VoicePool.MAX_HARP_VOICES, 18);
  assert.strictEqual(VoicePool.STEAL_FADE_SEC, 0.015);
  assert.strictEqual(VoicePool.EXP_RAMP_FLOOR, 0.0001);
  assert.strictEqual(VoicePool.VoicePool, VoicePool);
  assert.strictEqual(typeof VoicePool.createVoicePool, 'function');
});

test('VoicePool.inserta 25 voces, nunca supera 18 y roba siempre la más antigua con 15 ms', () => {
  const pool = new VoicePool();
  const steals = [];
  const activeIds = () => pool.voices.map((v) => v.id);

  for (let i = 0; i < 25; i++) {
    const voice = {
      id: 'v' + i,
      midi: 48 + (i % 12),
      createdAt: 1000 + i,
      steal(fadeSec) {
        steals.push({ id: this.id, fadeSec });
      },
    };
    pool.register(voice);
    assert.ok(pool.getActiveCount() <= VoicePool.MAX_HARP_VOICES);
    assert.strictEqual(pool.getActiveCount(), Math.min(i + 1, VoicePool.MAX_HARP_VOICES));
    for (let j = 1; j < pool.voices.length; j++) {
      assert.ok(pool.voices[j - 1].createdAt <= pool.voices[j].createdAt, 'lista ordenada por createdAt');
    }
  }

  assert.strictEqual(pool.getActiveCount(), 18);
  assert.deepStrictEqual(steals.map((s) => s.id), ['v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6']);
  assert.ok(steals.every((s) => s.fadeSec === VoicePool.STEAL_FADE_SEC));
  assert.deepStrictEqual(activeIds(), Array.from({ length: 18 }, (_, i) => 'v' + (i + 7)));

  // remove() / release() retira por id sin invocar stop.
  assert.strictEqual(pool.remove('v10'), true);
  assert.strictEqual(pool.remove('v10'), false);
  assert.strictEqual(pool.getActiveCount(), 17);
  assert.strictEqual(pool.release('v11'), true);
  assert.strictEqual(pool.activeCount(), 16);
});

test('VoicePool elige la voz más antigua por createdAt aunque llegue fuera de orden', () => {
  const pool = VoicePool.createVoicePool(2);
  const stolen = [];
  const mk = (id, createdAt) => ({
    id,
    createdAt,
    createdAtValue: createdAt,
    steal(fadeSec) { stolen.push(id + ':' + fadeSec); },
  });

  pool.add(mk('joven', 200));
  pool.add(mk('vieja', 100));
  assert.deepStrictEqual(pool.voices.map((v) => v.id), ['vieja', 'joven']);

  pool.add(mk('nueva', 300));
  assert.deepStrictEqual(stolen, ['vieja:0.015']);
  assert.deepStrictEqual(pool.voices.map((v) => v.id), ['joven', 'nueva']);
});

test('VoicePool.muteAll silencia todas con fade, limpia el pool y tolera callbacks que fallan', () => {
  const pool = new VoicePool(5);
  const calls = [];
  for (let i = 0; i < 4; i++) {
    pool.add({
      id: 'm' + i,
      createdAt: i,
      stop(fadeSec) { calls.push('stop:' + i + ':' + fadeSec); },
    });
  }
  pool.add({
    id: 'rota',
    createdAt: 10,
    steal() { throw new Error('nodo ya detenido'); },
    stop() { throw new Error('nodo ya detenido'); },
  });

  assert.strictEqual(pool.getActiveCount(), 5);
  assert.strictEqual(pool.muteAll(0.05), 5);
  assert.strictEqual(pool.getActiveCount(), 0);
  assert.strictEqual(calls.length, 4);
  assert.ok(calls.every((c) => c.endsWith(':0.05')));

  // muteAll() con un callback que lanza tampoco debe propagar la excepción.
  const p2 = new VoicePool(2);
  p2.add({ id: 'a', createdAt: 1, steal() { throw new Error('rotísimo'); } });
  assert.strictEqual(p2.muteAll(), 1);
  assert.strictEqual(p2.getActiveCount(), 0);

  // register() tampoco se rompe si la voz robada lanza al robar.
  const p3 = new VoicePool(1);
  p3.add({ id: 'old', createdAt: 1, steal() { throw new Error('old rota'); } });
  p3.add({ id: 'new', createdAt: 2, stop() {} });
  assert.strictEqual(p3.getActiveCount(), 1);
  assert.strictEqual(p3.voices[0].id, 'new');
});

test('VoicePool valida argumentos inválidos', () => {
  assert.throws(() => new VoicePool(0), RangeError);
  assert.throws(() => new VoicePool(1.5), RangeError);
  const pool = new VoicePool();
  assert.throws(() => pool.add(null), TypeError);
  assert.throws(() => pool.add({ midi: 60 }), TypeError);
  assert.strictEqual(pool.getActiveCount(), 0);
});

// === 3. Contrato anti-clic y limpieza de synthEngine (con mock) =============

test('SynthEngine expone constantes protegidas y construye 5 PeriodicWave + buses', () => {
  assert.strictEqual(SynthEngine.EXP_RAMP_FLOOR, 0.0001);
  assert.strictEqual(SynthEngine.MAX_HARP_VOICES, 18);
  assert.strictEqual(SynthEngine.CHORD_CROSSFADE_SEC, 0.018);
  assert.strictEqual(SynthEngine.HARP_ATTACK_SEC, 0.012);
  assert.strictEqual(SynthEngine.SOLO_ATTACK_SEC, 0.004);
  assert.strictEqual(SynthEngine.SOLO_RELEASE_SEC, 0.045);
  assert.strictEqual(SynthEngine.BASS_FILTER_START_HZ, 1150);
  assert.strictEqual(SynthEngine.BASS_FILTER_END_HZ, 290);
  assert.strictEqual(SynthEngine.BASS_FILTER_DECAY_SEC, 0.14);
  assert.strictEqual(SynthEngine.BASS_WARM_HZ, 120);
  assert.strictEqual(SynthEngine.OmniSynthEngine, SynthEngine);
  assert.strictEqual(SynthEngine.SynthEngine, SynthEngine);

  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  assert.ok(engine.chordBus && engine.harpBus && engine.soloBus && engine.bassBus);
  assert.ok(engine.chordBassBus && engine.harpVoice1Input && engine.harpVoice2Input);
  assert.ok(engine.mixBus && engine.outputNode);
  assert.ok(Array.isArray(ctx.created.periodicWaves));
  assert.ok(ctx.created.periodicWaves.length >= 8);
  assert.ok(Array.isArray(ctx.created.iirs) && ctx.created.iirs.length >= 4, 'debe crear filtros IIR bilineales exactos');
  for (const wave of ctx.created.periodicWaves) {
    assert.ok(wave.real.length === 32 || wave.real.length === 64,
      'PeriodicWave real debe tener 32 (JSON) o 64 (CMOS/diode): ' + wave.real.length);
    assert.strictEqual(wave.imag.length, wave.real.length);
    assert.strictEqual(wave.real[0], 0);
    assert.strictEqual(wave.imag[0], 0);
  }
  assert.strictEqual(engine._cmosWaves.om84Chord.real.length, 64);
  assert.strictEqual(engine._cmosWaves.om84Chord.imag.length, 64);
});

test('SynthEngine aplica rampas exponenciales seguras, VoicePool en arpa y limpieza en onended', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);

  // Acordes: crossfade 18 ms y voz continua.
  engine.setChord([48, 52, 55]);
  assert.ok(engine.activeChord);
  const oscCountAfterFirst = ctx.created.oscillators.length;
  engine.setChord([48, 52, 55]); // mismo acorde: no reinicia
  assert.strictEqual(ctx.created.oscillators.length, oscCountAfterFirst);
  engine.setChord([50, 53, 57]); // cambio: crea nuevo grupo con crossfade
  assert.ok(ctx.created.oscillators.length > oscCountAfterFirst);

  // Arpa: doble oscilador (Voice1 + Voice2) y límite de 18 voces.
  // T17.3: el retrigger del mismo MIDI libera el slot previo; usar notas distintas para llenar el pool.
  const harp = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 0.9 });
  assert.ok(harp);
  assert.ok(harp.osc1 && harp.osc2);
  assert.ok(harp.env && harp.env2);
  for (let i = 0; i < 24; i++) {
    engine.triggerHarpNote(48 + i, { sustainSec: 0.2, voiceBlend: 0.5, velocity: 0.8 });
  }
  assert.strictEqual(engine.voicePool.getActiveCount(), VoicePool.MAX_HARP_VOICES);

  // Nota con velocity 0 no crea voz.
  assert.strictEqual(engine.triggerHarpNote(60, { velocity: 0 }), null);

  // Solo polifónico: noteOn/noteOff.
  const soloVoice = engine.noteOnSolo(64, 0.8);
  assert.ok(soloVoice);
  assert.strictEqual(engine.noteOffSolo(64), true);
  assert.strictEqual(engine.noteOffSolo(64), false);

  // Auto-Bass (T18.2): sin biquads sintéticos por voz; red pasiva compartida -> bassBus.
  const bass = engine.triggerBass(36, 0.3, 0.9);
  assert.ok(bass);
  assert.strictEqual(bass.pluck, undefined);
  assert.strictEqual(bass.warm, undefined);
  assert.strictEqual(
    ctx.connected.some((e) => e.from === bass.env && e.to === engine.autoBassInput),
    true,
    'env de AUTO-BASS debe conectar a autoBassInput'
  );
  assert.ok(Array.isArray(engine._autoBassChainNodes) && engine._autoBassChainNodes.length >= 2);
  assert.strictEqual(
    ctx.connected.some((e) => e.from === engine._autoBassChainNodes[engine._autoBassChainNodes.length - 1] && e.to === engine.bassBus),
    true,
    '_autoBassChainNodes debe terminar en bassBus'
  );

  // Volúmenes, sustain y recarga de armónicos.
  engine.setHarpSustain(2.5);
  assert.strictEqual(engine.harpSustainSec, 2.5);
  engine.setVolumes({ chord: 0.5, harp: 0.6, solo: 0.4, bass: 0.55 });
  assert.strictEqual(engine.reloadHarmonics(defaultModels.DEFAULT_HARMONICS), true);

  // Pánico general: pool de arpa y mapa de solo quedan vacíos.
  engine.panicAllNotesOff();
  assert.strictEqual(engine.voicePool.getActiveCount(), 0);
  assert.strictEqual(Object.keys(engine.activeSolo).length, 0);
  assert.strictEqual(engine.activeChord, null);

  // Ninguna rampa exponencial recibió 0 ni negativo.
  assert.deepStrictEqual(ctx.badRamps, []);

  // Simular fin natural de todos los osciladores efímeros -> deben desconectarse y liberar pool.
  const ephemeralOscs = ctx.created.oscillators.filter((o) => o !== engine._q10Osc);
  for (const osc of ephemeralOscs) {
    if (typeof osc.onended === 'function') osc.onended();
  }
  assert.ok(ephemeralOscs.length > 0);
  assert.ok(ephemeralOscs.every((osc) => osc.disconnected === true),
    'todo oscilador efímero debe llamar a disconnect() en onended');
  assert.strictEqual(engine.voicePool.getActiveCount(), 0);

  // T18.2: _autoBassChainNodes se reconstruye desconectando los nodos previos.
  const oldAutoBassNodes = engine._autoBassChainNodes.slice();
  engine._rebuildProfileChains();
  assert.ok(oldAutoBassNodes.every((n) => n.disconnected === true),
    'autoBassChainNodes previos deben desconectarse en _rebuildProfileChains()');
  assert.notStrictEqual(engine._autoBassChainNodes, oldAutoBassNodes);
  assert.strictEqual(
    ctx.connected.some((e) => e.from === engine._autoBassChainNodes[engine._autoBassChainNodes.length - 1] && e.to === engine.bassBus),
    true
  );

  engine.destroy();
  assert.strictEqual(engine._q10Osc.disconnected, true, 'destroy() debe desconectar el LFO 4040 Q10');
  assert.strictEqual(engine.autoBassInput.disconnected, true, 'destroy() debe desconectar autoBassInput');
  assert.ok(engine._autoBassChainNodes.every((n) => n.disconnected === true),
    'destroy() debe desconectar _autoBassChainNodes');
});

test('SynthEngine Fase 8: perfiles om84/om27, vintageTuning, setChordBassEnabled y sin driftLfo', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  assert.strictEqual(engine.getCircuitProfile(), 'om84');
  assert.strictEqual(engine.getVintageTuning(), 'studio440');

  engine.setChord([48, 52, 55]);
  assert.strictEqual(engine.activeChord.lfo, undefined, 'no debe existir driftLfo en acordes');
  assert.strictEqual(engine.setChordBassEnabled(false), false);
  assert.strictEqual(engine.chordBassBus.gain.value, 0);
  assert.strictEqual(engine.setChordBassEnabled(true), true);
  assert.strictEqual(engine.chordBassBus.gain.value, 1);

  assert.strictEqual(engine.setCircuitProfile('om27'), 'om27');
  assert.strictEqual(engine.setVintageTuning('vintage'), 'vintage');
  // Al cambiar a om27 con acorde activo se añade la diafonía M747 (C5) -> 3 upper + 1 bleed + 2 bass = 6 oscs
  assert.strictEqual(engine.activeChord.oscillators.length, 6);

  // Plegado de bajo por hardware: OM-84 usa G2..F#3 (43..54 -> G Mayor toca G2=43); OM-27 usa C3..B3 + C2..B2.
  engine.setCircuitProfile('om84');
  engine.setChord([55, 59, 62]); // G major
  const om84GMidis = engine.activeChord.oscillators.map((o) => o._midi);
  assert.ok(om84GMidis.includes(43), 'OM-84 G Mayor debe tocar bajo G2 (MIDI 43): ' + JSON.stringify(om84GMidis));
  engine.setCircuitProfile('om27');
  const om27GMidis = engine.activeChord.oscillators.map((o) => o._midi);
  assert.ok(om27GMidis.includes(43) && om27GMidis.includes(55), 'OM-27 G Mayor debe tocar G2+G3 (43 y 55): ' + JSON.stringify(om27GMidis));
  engine.destroy();
});

test('SynthEngine usa EXP_RAMP_FLOOR en rampas exponenciales de salida', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  engine.triggerHarpNote(60, { sustainSec: 0.2 });
  engine.noteOnSolo(62, 0.7);
  engine.noteOffSolo(62);
  engine.triggerBass(36, 0.2, 0.8);
  engine.setChord([60, 64, 67]);
  engine.stopChord();

  const allParams = [];
  for (const node of ctx.created.gains) allParams.push(node.gain);
  for (const node of ctx.created.filters) allParams.push(node.frequency);
  for (const node of ctx.created.oscillators) allParams.push(node.frequency, node.detune);

  let exponentialCount = 0;
  for (const param of allParams) {
    for (const event of param.events) {
      if (event.type === 'exp') {
        exponentialCount++;
        assert.ok(event.v >= VoicePool.EXP_RAMP_FLOOR, 'rampa exponencial por debajo del piso');
      }
    }
  }
  assert.ok(exponentialCount > 0, 'deben existir rampas exponenciales');
});

// === 4. Fase 10: motor físico de arpa, fases coherentes y salida ============

test('SynthEngine Fase 11 (T11.2/T18.3): arpa 100% circuito exacto, campana 4-polos y VCA dinámico', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.25;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const hasEdge = (from, to) => ctx.connected.some((e) => e.from === from && e.to === to);

  // Sin cadenas/EQ artificiales del arpa.
  assert.strictEqual(engine.harpPostSum, undefined);
  assert.strictEqual(engine.harpSumGlue, undefined);
  assert.strictEqual(engine.harpPolyWah, undefined);
  assert.strictEqual(engine.harpBoxCut, undefined);
  assert.strictEqual(engine.harpBody, undefined);
  assert.strictEqual(engine.harpNasalCut, undefined);
  assert.strictEqual(engine.harpPresence, undefined);

  // Voice 1 OM-84 (T19.2): HP 54.2 -> LowShelf 1050 (0°) -> LC Peaking 1650 (180°)
  // -> AllPass 920 -> LP 720 -> LP 2400 -> LP 3620 -> shimmer -> makeup 2.80 -> harpBus.
  assert.ok(engine.harpLcShaper);
  assert.strictEqual(engine.harpV1LowShelf.type, 'lowshelf');
  assert.strictEqual(engine.harpV1LowShelf.frequency.value, 1050);
  assert.strictEqual(engine.harpV1LowShelf.gain.value, 0);
  assert.strictEqual(engine.harpLcShaper.type, 'peaking');
  assert.strictEqual(engine.harpLcShaper.frequency.value, 1650);
  assert.strictEqual(engine.harpLcShaper.Q.value, 1.7);
  assert.strictEqual(engine.harpLcShaper.gain.value, 8.6);
  assert.strictEqual(engine.harpV1AllPass.type, 'allpass');
  assert.strictEqual(engine.harpV1AllPass.frequency.value, 920);
  assert.strictEqual(engine.harpV1AllPass.Q.value, 0.55);
  assert.strictEqual(engine._q10Depth.gain.value, 0);
  assert.strictEqual(engine._q10GainDepth.gain.value, -3.6);
  assert.strictEqual(engine._q10AmpDepth.gain.value, 0);
  assert.strictEqual(engine._q10LowShelfDepth.gain.value, 5.8);
  assert.strictEqual(engine._q10AllPassDepth.gain.value, -190);
  assert.strictEqual(hasEdge(engine._q10Lp, engine._q10LowShelfDepth), true);
  assert.strictEqual(hasEdge(engine._q10Lp, engine._q10GainDepth), true);
  assert.strictEqual(hasEdge(engine._q10Lp, engine._q10AllPassDepth), true);
  assert.strictEqual(
    ctx.connected.some((e) => e.from === engine._q10LowShelfDepth && e.to === engine.harpV1LowShelf.gain),
    true,
    'Q10 debe modular el LowShelf en fase (0°)'
  );
  assert.strictEqual(
    ctx.connected.some((e) => e.from === engine._q10GainDepth && e.to === engine.harpLcShaper.gain),
    true,
    'Q10 debe modular la ganancia LC en antifase (180°)'
  );
  assert.strictEqual(
    ctx.connected.some((e) => e.from === engine._q10AllPassDepth && e.to === engine.harpV1AllPass.frequency),
    true,
    'Q10 debe modular el AllPass de fase eléctrica'
  );
  const q10LpDef = CircuitModels.onePoleLowpassCoeffs(12.0, 44100);
  assert.deepStrictEqual(engine._q10Lp.b, q10LpDef.b);
  assert.deepStrictEqual(engine._q10Lp.a, q10LpDef.a);
  const v1Def84 = CircuitModels.computeHarpVoice1Coeffs(44100);
  assert.strictEqual(engine._harpV1ChainNodes.length, 9);
  assert.deepStrictEqual(engine.harpV1Hp.b, v1Def84.stages[0].b);
  assert.deepStrictEqual(engine.harpV1Hp.a, v1Def84.stages[0].a);
  assert.deepStrictEqual(engine.harpV1Lp.b, v1Def84.stages[1].b);
  assert.deepStrictEqual(engine.harpV1Lp.a, v1Def84.stages[1].a);
  assert.deepStrictEqual(engine.harpV1MidLp.b, v1Def84.stages[2].b);
  assert.deepStrictEqual(engine.harpV1MidLp.a, v1Def84.stages[2].a);
  assert.deepStrictEqual(engine.harpV1MillerLp.b, v1Def84.stages[3].b);
  assert.deepStrictEqual(engine.harpV1MillerLp.a, v1Def84.stages[3].a);
  assert.strictEqual(engine.harpV1Makeup.gain.value, 2.80);
  assert.strictEqual(hasEdge(engine.harpVoice1Input, engine.harpV1Hp), true);
  assert.strictEqual(hasEdge(engine.harpV1Hp, engine.harpV1LowShelf), true);
  assert.strictEqual(hasEdge(engine.harpV1LowShelf, engine.harpLcShaper), true);
  assert.strictEqual(hasEdge(engine.harpLcShaper, engine.harpV1AllPass), true);
  assert.strictEqual(hasEdge(engine.harpV1AllPass, engine.harpV1Lp), true);
  assert.strictEqual(hasEdge(engine.harpV1Lp, engine.harpV1MidLp), true);
  assert.strictEqual(hasEdge(engine.harpV1MidLp, engine.harpV1MillerLp), true);
  assert.strictEqual(hasEdge(engine.harpV1MillerLp, engine.harpV1Shimmer), true);
  assert.strictEqual(hasEdge(engine.harpV1Shimmer, engine.harpV1Makeup), true);
  assert.strictEqual(hasEdge(engine.harpV1Makeup, engine.harpBus), true);

  // Voice 2 OM-84 (T19.2): 5 etapas IIR puras -> makeup 323 -> harpBus.
  const v2Def84 = CircuitModels.computeHarpVoice2Coeffs('om84', 44100);
  assert.strictEqual(engine._harpV2ChainNodes.length, 6);
  for (let s = 0; s < 5; s++) {
    assert.deepStrictEqual(engine._harpV2ChainNodes[s].b, v2Def84.stages[s].b);
    assert.deepStrictEqual(engine._harpV2ChainNodes[s].a, v2Def84.stages[s].a);
  }
  assert.strictEqual(engine._harpV2ChainNodes[5].gain.value, 323.0);
  assert.strictEqual(engine._harpV2ChainNodes.some((n) => n.type === 'peaking'), false);
  assert.strictEqual(hasEdge(engine._harpV2ChainNodes[5], engine.harpBus), true);

  // Al cambiar a OM-27: Voice 2 con 4 etapas -> makeup 61 y todas las profundidades Q10 a 0.
  engine.setCircuitProfile('om27');
  assert.strictEqual(engine._q10Depth.gain.value, 0);
  assert.strictEqual(engine._q10GainDepth.gain.value, 0);
  assert.strictEqual(engine._q10AmpDepth.gain.value, 0);
  assert.strictEqual(engine._q10LowShelfDepth.gain.value, 0);
  assert.strictEqual(engine._q10AllPassDepth.gain.value, 0);
  const v2Def27 = CircuitModels.computeHarpVoice2Coeffs('om27', 44100);
  assert.strictEqual(engine._harpV2ChainNodes.length, 5);
  for (let s = 0; s < 4; s++) {
    assert.deepStrictEqual(engine._harpV2ChainNodes[s].b, v2Def27.stages[s].b);
    assert.deepStrictEqual(engine._harpV2ChainNodes[s].a, v2Def27.stages[s].a);
  }
  assert.strictEqual(engine._harpV2ChainNodes[4].gain.value, 61.0);
  engine.setCircuitProfile('om84');
  assert.strictEqual(engine._q10Depth.gain.value, 0);
  assert.strictEqual(engine._q10GainDepth.gain.value, -3.6);
  assert.strictEqual(engine._q10AmpDepth.gain.value, 0);
  assert.strictEqual(engine._q10LowShelfDepth.gain.value, 5.8);
  assert.strictEqual(engine._q10AllPassDepth.gain.value, -190);

  const originalRandom = Math.random;
  Math.random = () => 0.5; // humanLevel = 1, harpAtk sin jitter
  let first, second, mid, v27;
  try {
    first = engine.triggerHarpNote(60, { sustainSec: 1.8, voiceBlend: 0.25, velocity: 1 });
    second = engine.triggerHarpNote(60, { sustainSec: 1.8, voiceBlend: 0.25, velocity: 1 });
    assert.strictEqual(first.stopped, true, 'retrigger debe detener la voz previa del mismo MIDI');
    assert.strictEqual(engine._harpVoicesByMidi[60], second);
    assert.notStrictEqual(first.id, second.id);

    // Sin doble filtrado LP por voz: osc -> voiceGain -> env -> harpVoiceInput.
    assert.strictEqual(second.filter1, undefined);
    assert.strictEqual(second.filter2, undefined);
    assert.strictEqual(hasEdge(second.osc1, second.gain1), true);
    assert.strictEqual(hasEdge(second.osc2, second.gain2), true);
    assert.strictEqual(hasEdge(second.env, engine.harpVoice1Input), true);
    assert.strictEqual(hasEdge(second.env2, engine.harpVoice2Input), true);

    // R_OHMS: MIDI 60 banda 0 (rComp=1) vs MIDI 84 banda 6 (V1=(33/24)^0.58, V2=(33/24)^0.42).
    const peakSecond = second.env.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    assert.ok(Math.abs(peakSecond.v - (0.115 * 1.15)) < 1e-6);
    const peakSecondV2 = second.env2.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    assert.ok(Math.abs(peakSecondV2.v - (0.115 * 1.15)) < 1e-6);
    mid = engine.triggerHarpNote(84, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 1 });
    const expectedMidPeak = 0.115 * 1.15 * Math.pow(33 / 24, 0.58);
    const peakMid = mid.env.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    assert.ok(Math.abs(peakMid.v - expectedMidPeak) < 1e-6, 'R_OHMS^0.58 aplicada sobre peak V1');
    const expectedMidPeakV2 = 0.115 * 1.15 * Math.pow(33 / 24, 0.42);
    const peakMidV2 = mid.env2.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    assert.ok(Math.abs(peakMidV2.v - expectedMidPeakV2) < 1e-6, 'R_OHMS^0.42 aplicada sobre peak V2');
  } finally {
    Math.random = originalRandom;
  }

  // OM-27 usa la misma voz única (voiceBlend 1 -> rama Voice 2).
  engine.setCircuitProfile('om27');
  v27 = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 1, velocity: 1 });
  assert.ok(v27.gain1 && v27.gain2);
  assert.ok(hasEdge(v27.env2, engine.harpVoice2Input));

  // Final natural de osciladores: mapa por MIDI y nodos de voz quedan limpios.
  for (const voice of [first, second, mid, v27]) {
    if (voice.osc1 && typeof voice.osc1.onended === 'function') voice.osc1.onended();
    if (voice.osc2 && typeof voice.osc2.onended === 'function') voice.osc2.onended();
  }
  assert.strictEqual(Object.keys(engine._harpVoicesByMidi).length, 0);

  // muteHarp limpia el mapa por MIDI.
  engine.triggerHarpNote(62, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 1 });
  engine.muteHarp();
  assert.strictEqual(Object.keys(engine._harpVoicesByMidi).length, 0);
  assert.strictEqual(engine.voicePool.getActiveCount(), 0);
  engine.destroy();
  assert.strictEqual(engine._q10GainDepth.disconnected, true, 'destroy() debe desconectar _q10GainDepth');
});

test('SynthEngine Fase 11 (T11.2): banco de 8 fases diodeGatedHarp (odd 1/k, even 0.82/k) y selección coherente', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.023;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const banks = engine._phaseBanks;
  assert.strictEqual(banks.om84Chord.length, 8);
  assert.strictEqual(banks.om27Chord.length, 8);
  assert.strictEqual(banks.diodeGatedHarp.length, 8);
  assert.strictEqual(banks.harpOm84V1.length, 8);
  assert.strictEqual(banks.harpOm84V2.length, 8);
  assert.strictEqual(banks.harpOm27Low.length, 8);
  assert.strictEqual(banks.harpOm27Mid.length, 8);
  assert.strictEqual(banks.harpOm27High.length, 8);
  assert.strictEqual(banks.soloKeyboard.length, 8);
  assert.strictEqual(banks.harpVoice1Zones, undefined, 'sin bancos empíricos por zona');
  assert.ok(engine._cmosWaves.soloKeyboard, 'debe existir la onda dedicada soloKeyboard');
  assert.ok(engine._cmosWaves.harpOm84V1, 'debe existir la onda V1 OM-84');
  assert.ok(engine._cmosWaves.harpOm84V2, 'debe existir la onda V2 OM-84');
  assert.ok(engine._cmosWaves.harpOm27Low && engine._cmosWaves.harpOm27Mid && engine._cmosWaves.harpOm27High,
    'deben existir las 3 zonas de diodo OM-27');
  assert.ok(engine._cmosWaves.bass, 'debe existir la onda dedicada de bajo');

  // Rotación compleja exacta de 90° (banco 2) sobre el armónico k=1 de la onda con diodo.
  const baseFourier = CircuitModels.computeDiodeGatedHarpFourier(0.82, 32);
  assert.ok(Math.abs(baseFourier.imag[1] - 1.0) < 1e-6);
  assert.ok(Math.abs(baseFourier.imag[2] - 0.41) < 1e-6);
  const rot90 = banks.diodeGatedHarp[2];
  assert.ok(Math.abs(rot90.real[1] - (-baseFourier.imag[1])) < 1e-6);
  assert.ok(Math.abs(rot90.imag[1] - baseFourier.real[1]) < 1e-6);
  assert.strictEqual(rot90.real[0], 0);
  assert.strictEqual(rot90.imag[0], 0);

  // Selección por reloj: 0.023 * 100 = 2.3 -> índice 2; tiempo negativo envuelve a 5.
  assert.strictEqual(engine._pickPhaseWave(banks.diodeGatedHarp, null, 100, 0.023), banks.diodeGatedHarp[2]);
  assert.strictEqual(engine._pickPhaseWave(banks.diodeGatedHarp, null, 100, -0.023), banks.diodeGatedHarp[5]);
  assert.strictEqual(engine._pickPhaseWave([], 'fallback', 100, 0.1), 'fallback');
  assert.strictEqual(engine._pickPhaseWave(banks.diodeGatedHarp, 'fallback', 0, 0.1), 'fallback');

  // Arpa OM-84 (T19.2): V1 usa banco de diodo 0.78 y V2 el banco 0.80.
  const harp = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 0.25 });
  const hf = harp.osc1.frequency.value;
  assert.strictEqual(harp.osc1.wave, engine._pickPhaseWave(banks.harpOm84V1, null, hf, 0.023));
  assert.strictEqual(harp.osc2.wave, engine._pickPhaseWave(banks.harpOm84V2, null, hf, 0.023));
  assert.notStrictEqual(harp.osc1.wave, harp.osc2.wave);

  // Solo (T18.2): usa el banco dedicado soloKeyboard (evenRatio 0.28), no el de acordes.
  const solo = engine.noteOnSolo(64, 0.8);
  assert.strictEqual(solo.osc.wave,
    engine._pickPhaseWave(banks.soloKeyboard, null, solo.osc.frequency.value, 0.023));
  assert.notStrictEqual(solo.osc.wave,
    engine._pickPhaseWave(banks.om84Chord, null, solo.osc.frequency.value, 0.023));

  // _soloChainNodes usa el circuito dedicado computeSoloKeyboardCoeffs.
  const soloDef = CircuitModels.computeSoloKeyboardCoeffs('om84', 44100);
  assert.strictEqual(engine._soloChainNodes.length, soloDef.stages.length + 1);
  for (let s = 0; s < soloDef.stages.length; s++) {
    assert.deepStrictEqual(engine._soloChainNodes[s].b, soloDef.stages[s].b);
    assert.deepStrictEqual(engine._soloChainNodes[s].a, soloDef.stages[s].a);
  }
  assert.strictEqual(
    engine._soloChainNodes[engine._soloChainNodes.length - 1].gain.value,
    soloDef.makeupGain
  );

  // reloadHarmonics reconstruye los bancos de fase.
  const oldBanks = engine._phaseBanks;
  assert.strictEqual(engine.reloadHarmonics(defaultModels.DEFAULT_HARMONICS), true);
  assert.notStrictEqual(engine._phaseBanks, oldBanks);
  assert.strictEqual(engine._phaseBanks.om84Chord.length, 8);
  assert.strictEqual(engine._phaseBanks.diodeGatedHarp.length, 8);
  assert.strictEqual(engine._phaseBanks.harpOm84V1.length, 8);
  assert.strictEqual(engine._phaseBanks.harpOm84V2.length, 8);
  assert.strictEqual(engine._phaseBanks.harpOm27Low.length, 8);
  assert.strictEqual(engine._phaseBanks.harpOm27Mid.length, 8);
  assert.strictEqual(engine._phaseBanks.harpOm27High.length, 8);
  assert.strictEqual(engine._phaseBanks.soloKeyboard.length, 8);
  engine.destroy();
});

test('SynthEngine Fase 11 (T11.3): master 100% puro, 3 voces OM-84 en séptimas y getDrumInputNode', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const hasEdge = (from, to) => ctx.connected.some((e) => e.from === from && e.to === to);

  // Sin etapas de color/compresión artificiales en el master.
  assert.strictEqual(engine.masterSweetLow, undefined);
  assert.strictEqual(engine.masterSweetAir, undefined);
  assert.strictEqual(engine.masterSilkLp, undefined);
  assert.strictEqual(engine.masterGlue, undefined);
  assert.strictEqual(engine.getDrumInputNode(), engine.mixBus);

  // Cadena master pura: mixBus -> masterIn -> masterWarmth -> _masterNodes -> masterMakeup -> outputLowCut.
  assert.strictEqual(hasEdge(engine.mixBus, engine.masterIn), true);
  assert.strictEqual(hasEdge(engine.masterIn, engine.masterWarmth), true);
  assert.strictEqual(hasEdge(engine.masterWarmth, engine._masterNodes[0]), true);
  for (let i = 0; i < engine._masterNodes.length - 1; i++) {
    assert.strictEqual(hasEdge(engine._masterNodes[i], engine._masterNodes[i + 1]), true);
  }
  assert.strictEqual(hasEdge(engine._masterNodes[engine._masterNodes.length - 1], engine.masterMakeup), true);
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.outputLowCut), true);
  assert.strictEqual(engine._masterNodes.some((n) => n.type === 'peaking' || n.type === 'waveshaper'), false);

  // Corte anti-clic de acordes libres: stopChord() usa release calibrado de 85 ms (~90 ms medidos en OM-84).
  assert.strictEqual(SynthEngine.CHORD_RELEASE_SEC, 0.085);
  engine.setChord([48, 52, 55]);
  const now = ctx.currentTime;
  const chordGroup = engine.activeChord;
  engine.stopChord();
  const expEvt = chordGroup.gain.gain.events.filter((e) => e.type === 'exp').pop();
  assert.ok(expEvt && Math.abs(expEvt.t - (now + 0.085)) < 1e-9, 'release exponencial en 85 ms');
  assert.strictEqual(engine.activeChord, null);
  assert.strictEqual(SynthEngine.CHORD_CROSSFADE_SEC, 0.018);

  // OM-84 séptima (4 notas): omite la 5.ª antes de plegar -> 3 puertas + 1 bajo = 4 osciladores.
  engine.setChord([48, 52, 55, 58]);
  assert.strictEqual(engine.activeChord.oscillators.length, 4);
  const midis84 = engine.activeChord.oscillators.map((o) => o._midi).sort((a, b) => a - b);
  assert.deepStrictEqual(midis84, [48, 58, 60, 64]);
  assert.strictEqual(midis84.indexOf(55), -1, 'la 5.ª (G) no debe sonar en OM-84');
  assert.strictEqual(midis84.indexOf(36), -1, 'el sub-bajo C2 no debe sonar en OM-84');

  // OM-27 conserva 1-3-5-7 (4 notas) + diafonía M747 + 2 bajo = 7 osciladores.
  engine.setCircuitProfile('om27');
  assert.strictEqual(engine.activeChord.oscillators.length, 7);
  const midis27 = engine.activeChord.oscillators.map((o) => o._midi);
  assert.strictEqual(midis27.indexOf(55) !== -1, true, 'OM-27 sí conserva la 5.ª');

  engine.destroy();
});

test('SynthEngine T18.1: reloj coherente VINTAGE usa el mismo detune inicial en todas las voces', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.1;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const originalRandom = Math.random;
  Math.random = () => 0.37;
  try {
    engine.setVintageTuning('vintage');
    engine.setChord([48, 52, 55, 58]);
    const oscs = engine.activeChord.oscillators;
    assert.strictEqual(oscs.length, 4);
    const expectedDetune = (0.37 * 2 - 1) * 1.8;
    for (const osc of oscs) {
      const initial = osc.detune.events.find((e) => e.type === 'set');
      assert.ok(initial, 'cada voz debe fijar detune inicial');
      assert.ok(Math.abs(initial.v - expectedDetune) < 1e-9,
        'detune inicial coherente: ' + initial.v + ' vs ' + expectedDetune);
    }
  } finally {
    Math.random = originalRandom;
  }
  engine.destroy();
});

test('SynthEngine Fase 10 (T10.5): salida LINE / SPEAKER 3.5", ruteo y limpieza en destroy', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const hasEdge = (from, to) => ctx.connected.some((e) => e.from === from && e.to === to);

  assert.strictEqual(engine.outputMode, 'line');
  assert.strictEqual(engine.getOutputMode(), 'line');
  assert.ok(engine.speakerHp && engine.speakerBox && engine.speakerCone &&
    engine.speakerLp && engine.speakerMakeup);
  assert.strictEqual(engine.speakerHp.type, 'highpass');
  assert.strictEqual(engine.speakerHp.frequency.value, 175);
  assert.strictEqual(engine.speakerHp.Q.value, 0.85);
  assert.strictEqual(engine.speakerBox.type, 'peaking');
  assert.strictEqual(engine.speakerBox.frequency.value, 480);
  assert.strictEqual(engine.speakerBox.Q.value, 1.35);
  assert.strictEqual(engine.speakerBox.gain.value, 3.2);
  assert.strictEqual(engine.speakerCone.type, 'peaking');
  assert.strictEqual(engine.speakerCone.frequency.value, 2350);
  assert.strictEqual(engine.speakerCone.Q.value, 1.1);
  assert.strictEqual(engine.speakerCone.gain.value, 2.6);
  assert.strictEqual(engine.speakerLp.type, 'lowpass');
  assert.strictEqual(engine.speakerLp.frequency.value, 5600);
  assert.strictEqual(engine.speakerLp.Q.value, 0.75);
  assert.strictEqual(engine.speakerMakeup.gain.value, 1.12);

  assert.strictEqual(hasEdge(engine.masterMakeup, engine.outputLowCut), true);
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.speakerHp), false);

  ctx.connected.length = 0;
  assert.strictEqual(engine.setOutputMode('speaker'), 'speaker');
  assert.strictEqual(engine.getOutputMode(), 'speaker');
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.speakerHp), true);
  assert.strictEqual(hasEdge(engine.speakerHp, engine.speakerBox), true);
  assert.strictEqual(hasEdge(engine.speakerBox, engine.speakerCone), true);
  assert.strictEqual(hasEdge(engine.speakerCone, engine.speakerLp), true);
  assert.strictEqual(hasEdge(engine.speakerLp, engine.speakerMakeup), true);
  assert.strictEqual(hasEdge(engine.speakerMakeup, engine.outputLowCut), true);
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.outputLowCut), false);

  // Cambiar de perfil reconstruye la cadena master sin perder el ruteo SPEAKER.
  ctx.connected.length = 0;
  engine.setCircuitProfile('om27');
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.speakerHp), true);
  assert.strictEqual(hasEdge(engine.speakerMakeup, engine.outputLowCut), true);
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.outputLowCut), false);

  ctx.connected.length = 0;
  assert.strictEqual(engine.setOutputMode('line'), 'line');
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.outputLowCut), true);
  assert.strictEqual(hasEdge(engine.masterMakeup, engine.speakerHp), false);
  assert.strictEqual(engine.setOutputMode('bluetooth'), 'line');

  engine.destroy();
  assert.ok([engine.speakerHp, engine.speakerBox, engine.speakerCone,
    engine.speakerLp, engine.speakerMakeup].every((n) => n.disconnected === true));
});

// === 4b. T17.3: soloBus dedicado, retrigger/voicePool/env2 y limpieza ======

test('SynthEngine T17.3: SOLO usa rama dedicada _soloChainNodes -> soloBus y setVolumes controla soloBus', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const hasEdge = (from, to) => ctx.connected.some((e) => e.from === from && e.to === to);

  assert.ok(Array.isArray(engine._soloChainNodes) && engine._soloChainNodes.length >= 1);
  assert.strictEqual(hasEdge(engine.soloInput, engine.soloMakeup), true);
  assert.strictEqual(hasEdge(engine.soloMakeup, engine.chordInput), false);
  assert.strictEqual(hasEdge(engine.soloMakeup, engine._soloChainNodes[0]), true);
  assert.strictEqual(
    hasEdge(engine._soloChainNodes[engine._soloChainNodes.length - 1], engine.soloBus),
    true
  );

  const soloNodes = [engine.soloMakeup].concat(engine._soloChainNodes);
  const forbidden = [engine.chordInput, engine.chordPulseGain, engine.chordBus];
  for (const from of soloNodes) {
    for (const to of forbidden) {
      assert.strictEqual(
        ctx.connected.some((e) => e.from === from && e.to === to),
        false,
        'SOLO no debe enrutar a chordInput/chordPulseGain/chordBus'
      );
    }
  }

  const solo = engine.noteOnSolo(64, 0.8);
  assert.ok(solo);
  assert.strictEqual(hasEdge(solo.env, engine.soloInput), true);

  engine.setVolumes({ solo: 0 });
  assert.strictEqual(engine.soloBus.gain.value, 0);
  engine.setVolumes({ solo: 0.5 });
  assert.strictEqual(engine.soloBus.gain.value, 0.5);
  engine.destroy();
});

test('SynthEngine T17.3: retrigger libera slot previo en voicePool y stop() doble no re-rampea env2', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.5;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);

  const first = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 1 });
  assert.strictEqual(engine.voicePool.getActiveCount(), 1);
  assert.ok(engine.voicePool.voices.some((v) => v.id === first.id));

  const env2EventsBefore = first.env2.gain.events.length;
  const second = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 1 });
  assert.strictEqual(first.stopped, true);
  assert.strictEqual(engine.voicePool.voices.some((v) => v.id === first.id), false);
  assert.strictEqual(engine.voicePool.getActiveCount(), 1);
  assert.ok(engine.voicePool.voices.some((v) => v.id === second.id));

  const env2EventsAfterRetrigger = first.env2.gain.events.length;
  assert.ok(env2EventsAfterRetrigger > env2EventsBefore, 'el retrigger debe rampear env2 una sola vez');
  const envEventsAfterRetrigger = first.env.gain.events.length;

  first.stop(0.006);
  first.steal(0.006);
  assert.strictEqual(first.env2.gain.events.length, env2EventsAfterRetrigger, 'stop() doble no debe re-rampear env2');
  assert.strictEqual(first.env.gain.events.length, envEventsAfterRetrigger, 'stop() doble no debe re-rampear env');
  engine.destroy();
});

test('SynthEngine T17.3: _rebuildProfileChains desconecta chordTilt/_soloChainNodes y hace micro-dip en masterIn', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const hasEdge = (from, to) => ctx.connected.some((e) => e.from === from && e.to === to);

  engine.chordTilt.disconnected = false;
  const oldSoloNodes = engine._soloChainNodes.slice();
  assert.ok(oldSoloNodes.length > 0);
  for (const node of oldSoloNodes) node.disconnected = false;

  engine._rebuildProfileChains();
  assert.strictEqual(engine.chordTilt.disconnected, true, 'chordTilt debe desconectarse al reconstruir');
  for (const node of oldSoloNodes) {
    assert.strictEqual(node.disconnected, true, '_soloChainNodes previos deben desconectarse');
  }
  assert.notStrictEqual(engine._soloChainNodes, oldSoloNodes);
  assert.strictEqual(engine._soloChainNodes.length, oldSoloNodes.length);
  assert.strictEqual(engine._soloChainNodes.some((n) => oldSoloNodes.includes(n)), false);
  assert.strictEqual(
    hasEdge(engine._soloChainNodes[engine._soloChainNodes.length - 1], engine.soloBus),
    true
  );

  const gainEventsBefore = engine.masterIn.gain.events.length;
  engine.setCircuitProfile('om27');
  const profileEvents = engine.masterIn.gain.events.slice(gainEventsBefore);
  assert.ok(profileEvents.some((e) => e.type === 'target' && e.v === SynthEngine.EXP_RAMP_FLOOR));
  assert.ok(profileEvents.some((e) => e.type === 'target' && e.v === 1));

  const outEventsBefore = engine.masterIn.gain.events.length;
  engine.setOutputMode('speaker');
  assert.ok(engine.masterIn.gain.events.slice(outEventsBefore).some((e) => e.type === 'target'));
  engine.destroy();
});

// === 4c. T17.9: precisión DSP, optimización de osciladores y bandIndex ======

test('SynthEngine T17.9/T18.3: voiceBlend 0/1, OM-27 Q10 = 0 y shimmer AM limpio en destroy', () => {
  const ctx = createMockAudioContext();
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  assert.strictEqual(engine._q10Depth.gain.value, 0);
  assert.strictEqual(engine._q10GainDepth.gain.value, -3.6);
  assert.strictEqual(engine._q10AmpDepth.gain.value, 0);
  assert.strictEqual(engine._q10LowShelfDepth.gain.value, 5.8);
  assert.strictEqual(engine._q10AllPassDepth.gain.value, -190);

  let before = ctx.created.oscillators.length;
  const v1 = engine.triggerHarpNote(60, { sustainSec: 0.2, voiceBlend: 0, velocity: 0.8 });
  assert.strictEqual(ctx.created.oscillators.length - before, 1, 'voiceBlend=0 -> 1 oscilador');
  assert.ok(v1.osc1);
  assert.strictEqual(v1.osc2, null);
  assert.strictEqual(v1.pending, 1);

  before = ctx.created.oscillators.length;
  const v2 = engine.triggerHarpNote(62, { sustainSec: 0.2, voiceBlend: 1, velocity: 0.8 });
  assert.strictEqual(ctx.created.oscillators.length - before, 1, 'voiceBlend=1 -> 1 oscilador');
  assert.strictEqual(v2.osc1, null);
  assert.ok(v2.osc2);
  assert.strictEqual(v2.pending, 1);

  engine.setCircuitProfile('om27');
  assert.strictEqual(engine._q10Depth.gain.value, 0, 'OM-27 no modula frecuencia LC OM-84');
  assert.strictEqual(engine._q10GainDepth.gain.value, 0, 'OM-27 no modula ganancia LC OM-84');
  assert.strictEqual(engine._q10AmpDepth.gain.value, 0, 'OM-27 no modula shimmer AM OM-84');
  assert.strictEqual(engine._q10LowShelfDepth.gain.value, 0, 'OM-27 no modula LowShelf OM-84');
  assert.strictEqual(engine._q10AllPassDepth.gain.value, 0, 'OM-27 no modula AllPass OM-84');
  before = ctx.created.oscillators.length;
  const v27 = engine.triggerHarpNote(64, { sustainSec: 0.2, voiceBlend: 0.25, velocity: 0.8 });
  assert.strictEqual(ctx.created.oscillators.length - before, 1, 'OM-27 -> 1 oscilador');
  assert.strictEqual(v27.osc1, null);
  assert.ok(v27.osc2);
  assert.strictEqual(v27.pending, 1);

  for (const voice of [v1, v2, v27]) {
    if (voice.osc1) voice.osc1.onended();
    if (voice.osc2) voice.osc2.onended();
  }
  engine.destroy();
  assert.strictEqual(engine._q10GainDepth.disconnected, true);
  assert.strictEqual(engine._q10AmpDepth.disconnected, true);
  assert.strictEqual(engine._q10LowShelfDepth.disconnected, true);
  assert.strictEqual(engine._q10AllPassDepth.disconnected, true);
  assert.strictEqual(engine.harpV1Shimmer.disconnected, true);
  assert.strictEqual(engine.harpV1LowShelf.disconnected, true);
  assert.strictEqual(engine.harpV1AllPass.disconnected, true);
});

test('SynthEngine T17.9: opts.bandIndex entero manda sobre MIDI, vintage centrado y reload respeta 11500 Hz', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  assert.strictEqual(engine._harpV1ChainNodes.length, 9);
  assert.strictEqual(engine._harpV2ChainNodes.length, 6);
  const originalRandom = Math.random;
  Math.random = () => 0.5;
  try {
    const voice = engine.triggerHarpNote(60, {
      sustainSec: 0.2,
      voiceBlend: 0,
      velocity: 1,
      bandIndex: 6,
    });
    const expectedPeak = 0.115 * 1.15 * Math.pow(CircuitModels.getHarpStringGain(6, 'om84'), 0.58);
    const peakEvt = voice.env.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    assert.ok(peakEvt && Math.abs(peakEvt.v - expectedPeak) < 1e-9,
      'bandIndex=6 debe aplicar R_OHMS de la banda 6');

    // Fallback cuando bandIndex no es entero finito: usa el cálculo por MIDI (84 -> banda 6).
    const voiceFallback = engine.triggerHarpNote(84, {
      sustainSec: 0.2,
      voiceBlend: 0,
      velocity: 1,
      bandIndex: 2.5,
    });
    const peakFallback = voiceFallback.env.gain.events.find((e) => e.type === 'linear' && e.v > 0.001);
    const expectedFallback = 0.115 * 1.15 * Math.pow(CircuitModels.getHarpStringGain(6, 'om84'), 0.58);
    assert.ok(peakFallback && Math.abs(peakFallback.v - expectedFallback) < 1e-9);

    // Vintage: dispersión centrada en 0 (sin baseDrift 6/7.5 duplicado).
    engine.setVintageTuning('vintage');
    Math.random = () => 0;
    assert.strictEqual(engine._vintageOffsetCents(3.0), -3.0);
    Math.random = () => 1;
    assert.ok(Math.abs(engine._vintageOffsetCents(3.0) - 3.0) < 1e-12);

    assert.strictEqual(engine.reloadHarmonics(defaultModels.DEFAULT_HARMONICS), true);
    assert.ok(engine.outputHighCut.frequency.value <= 11500,
      'reloadHarmonics en vintage debe respetar techo 11500 Hz');
    assert.strictEqual(engine.soloHp, undefined);
    assert.strictEqual(engine.soloLp, undefined);
    assert.strictEqual(engine.sustainedBass, undefined);
    assert.strictEqual(engine._chordSeq, undefined);
    assert.strictEqual(engine._harpVoices, undefined);
  } finally {
    Math.random = originalRandom;
  }
  engine.destroy();
});

test('SynthEngine T19.2: envolvente cóncava V_cap - V_be, ataque por perfil, cierre tardío OM-27 y limpieza', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.1;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const originalRandom = Math.random;
  Math.random = () => 0.5;
  let v84, v27High, vLow, vMid;
  try {
    v84 = engine.triggerHarpNote(61, { sustainSec: 1.8, voiceBlend: 0.25, velocity: 1 });
    const envLin = v84.env.gain.events.filter((e) => e.type === 'linear');
    const env2Lin = v84.env2.gain.events.filter((e) => e.type === 'linear');
    assert.ok(envLin.length >= 10, 'envolvente V1 con >= 8 segmentos lineales');
    assert.strictEqual(v84.env.gain.events.some((e) => e.type === 'exp'), false,
      'envolvente cóncava sin exponentialRamp (solo linearRamp)');
    // Ataque físico: V1 OM-84 10 ms, V2 OM-84 7 ms.
    assert.ok(Math.abs(envLin[0].t - (0.1 + 0.010)) < 1e-9, 'ataque V1 OM-84 = 10 ms');
    assert.ok(Math.abs(env2Lin[0].t - (0.1 + 0.007)) < 1e-9, 'ataque V2 OM-84 = 7 ms');
    for (let i = 1; i < envLin.length; i++) {
      assert.ok(Number.isFinite(envLin[i].v) && Number.isFinite(envLin[i].t));
      assert.ok(envLin[i].t >= envLin[i - 1].t, 'eventos lineales en orden temporal');
    }
    for (let i = 1; i <= 8; i++) {
      assert.ok(envLin[i].v <= envLin[i - 1].v, 'puntos cóncavos monótonos decrecientes');
    }
    v84.stop(0.01);
    assert.strictEqual(ctx.badRamps.length, 0);
    if (v84.osc1) v84.osc1.onended();
    if (v84.osc2) v84.osc2.onended();

    engine.setCircuitProfile('om27');
    ctx.currentTime = 1.0;
    v27High = engine.triggerHarpNote(84, { sustainSec: 0.6, voiceBlend: 1, velocity: 1 });
    assert.ok(v27High.lateLp, 'OM-27 midi >= 74 inserta lateLp');
    assert.strictEqual(v27High.lateLp.type, 'lowpass');
    const lateEvents = v27High.lateLp.frequency.events;
    assert.strictEqual(lateEvents.filter((e) => e.type === 'set' && e.v === 18000).length, 2,
      'lateLp mantiene 18 kHz abiertos antes de ~0.45·tKnee');
    const lateExp = lateEvents.find((e) => e.type === 'exp');
    assert.ok(lateExp && lateExp.v === 3200, 'lateLp desliza exponencialmente a 3200 Hz');
    assert.strictEqual(
      v27High.osc2.wave,
      engine._pickPhaseWave(engine._phaseBanks.harpOm27High, null, v27High.osc2.frequency.value, 1.0)
    );
    v27High.osc2.onended();
    assert.strictEqual(v27High.lateLp.disconnected, true, 'lateLp se desconecta en onended');

    vLow = engine.triggerHarpNote(64, { sustainSec: 0.2, voiceBlend: 1, velocity: 1 });
    assert.strictEqual(vLow.lateLp, null);
    assert.strictEqual(
      vLow.osc2.wave,
      engine._pickPhaseWave(engine._phaseBanks.harpOm27Low, null, vLow.osc2.frequency.value, 1.0)
    );
    vMid = engine.triggerHarpNote(75, { sustainSec: 0.2, voiceBlend: 1, velocity: 1 });
    assert.ok(vMid.lateLp);
    assert.strictEqual(
      vMid.osc2.wave,
      engine._pickPhaseWave(engine._phaseBanks.harpOm27Mid, null, vMid.osc2.frequency.value, 1.0)
    );
    vLow.osc2.onended();
    vMid.osc2.onended();
    assert.strictEqual(vMid.lateLp.disconnected, true);
    assert.strictEqual(vLow.lateLp, null);
  } finally {
    Math.random = originalRandom;
  }
  engine.destroy();
  assert.strictEqual(engine._q10LowShelfDepth.disconnected, true);
  assert.strictEqual(engine._q10AllPassDepth.disconnected, true);
  assert.strictEqual(engine.harpV1LowShelf.disconnected, true);
  assert.strictEqual(engine.harpV1AllPass.disconnected, true);
  assert.deepStrictEqual(ctx.badRamps, []);
});

test('SynthEngine T19.3: textura eléctrica compuertada, HUM 60Hz, diafonía/IMD OM-27 y limpieza', () => {
  const ctx = createMockAudioContext();
  ctx.currentTime = 0.2;
  const engine = new SynthEngine(ctx, defaultModels.DEFAULT_HARMONICS);
  const originalRandom = Math.random;
  Math.random = () => 0.5;
  try {
    // Buffers deterministas: soplo 2.0 s y golpe RC 35 ms normalizado.
    assert.ok(engine._harpHissBuffer, 'debe crear buffer de soplo');
    assert.strictEqual(engine._harpHissBuffer.length, Math.round(2.0 * 44100));
    assert.ok(engine._harpThumpBuffer, 'debe crear buffer de golpe RC');
    assert.strictEqual(engine._harpThumpBuffer.length, Math.round(0.035 * 44100));
    const hissData = engine._harpHissBuffer.getChannelData(0);
    assert.ok(hissData.some((v) => v !== 0), 'soplo no puede ser silencio');
    const thumpData = engine._harpThumpBuffer.getChannelData(0);
    let thumpPeak = 0;
    for (let i = 0; i < thumpData.length; i++) thumpPeak = Math.max(thumpPeak, Math.abs(thumpData[i]));
    assert.ok(thumpPeak > 0.99 && thumpPeak <= 1.000001, 'golpe RC normalizado a pico 1.0');

    // Compuerta cerrada en reposo y cadena de soplo OM-84.
    assert.strictEqual(engine._harpNoiseGate.gain.value, 0);
    assert.ok(ctx.connected.some((e) => e.from === engine._harpNoiseGate && e.to === engine.harpBus));
    assert.strictEqual(engine._harpHissSrc.loop, true);
    assert.strictEqual(engine._harpHissHp.type, 'highpass');
    assert.strictEqual(engine._harpHissHp.frequency.value, 180);
    const hissLp84 = CircuitModels.butterworth2ndLowpassCoeffs(4400, Math.SQRT1_2, 44100);
    assert.deepStrictEqual(engine._harpHissLp.b, hissLp84.b);
    assert.deepStrictEqual(engine._harpHissLp.a, hissLp84.a);
    assert.ok(Math.abs(engine._harpHissLevel.gain.value - Math.pow(10, -46.0 / 20)) < 1e-9);
    assert.ok(ctx.connected.some((e) => e.from === engine._harpHissLevel && e.to === engine._harpNoiseGate));

    // HUM apagado por defecto: cero osciladores extra de hum.
    assert.strictEqual(engine.getMainsHumEnabled(), false);
    assert.strictEqual(engine._humOsc60, null);
    assert.strictEqual(engine._humOsc120, null);
    assert.strictEqual(engine._om27CrosstalkGain.gain.value, 0);

    // Disparo de nota: rampa de apertura 35 ms, cierre y golpe RC.
    const voice = engine.triggerHarpNote(60, { sustainSec: 0.5, voiceBlend: 0, velocity: 1 });
    const gateEvents = engine._harpNoiseGate.gain.events;
    const openEvt = gateEvents.find((e) => e.type === 'linear' && e.v === 1.0);
    assert.ok(openEvt && Math.abs(openEvt.t - (0.2 + 0.035)) < 1e-9, 'rampa de apertura suave 35 ms');
    const closeEvt = gateEvents.find((e) => e.type === 'linear' && e.v === 0 && e.t > 0.2 + 0.035);
    assert.ok(closeEvt, 'cierre limpio a 0 al final de la cola');

    const thumps = ctx.created.bufferSources.filter((s) => s.buffer === engine._harpThumpBuffer);
    assert.strictEqual(thumps.length, 1);
    assert.ok(thumps[0].startedAt === 0.2);
    const thumpEdge = ctx.connected.find((e) => e.from === thumps[0] && e.to && e.to.gain);
    assert.ok(thumpEdge, 'golpe RC conectado a GainNode');
    const voicePeak = voice.env.gain.events.find((e) => e.type === 'linear' && e.v > 0.001).v;
    assert.ok(Math.abs(thumpEdge.to.gain.value - voicePeak * 0.094) < 1e-9);
    assert.ok(ctx.connected.some((e) => e.from === thumpEdge.to && e.to === engine.harpBus));
    thumps[0].onended();
    assert.strictEqual(thumps[0].disconnected, true);
    assert.strictEqual(thumpEdge.to.disconnected, true);

    // Pánico: rampa anti-clic y cierre de compuerta.
    engine.panicAllNotesOff();
    assert.ok(engine._harpNoiseGate.gain.events.some((e) => e.type === 'linear' && e.v === 0));

    // MUTE: cierra también la compuerta de textura sin esperar al cierre antiguo.
    const vMute = engine.triggerHarpNote(62, { sustainSec: 0.5, voiceBlend: 0, velocity: 1 });
    assert.ok(engine._harpGateUntil > 0);
    engine.muteHarp();
    const gateLinMute = engine._harpNoiseGate.gain.events.filter((e) => e.type === 'linear');
    assert.strictEqual(gateLinMute[gateLinMute.length - 1].v, 0, 'muteHarp debe cerrar la compuerta a 0');
    assert.strictEqual(engine._harpGateUntil, 0, 'muteHarp debe resetear _harpGateUntil');
    if (vMute.osc1) vMute.osc1.onended();

    // Perfil OM-27: LP 1-polo 8500 Hz, nivel -46.5 dB y diafonía -47.5 dB.
    engine.setCircuitProfile('om27');
    const hissLp27 = CircuitModels.onePoleLowpassCoeffs(8500, 44100);
    assert.deepStrictEqual(engine._harpHissLp.b, hissLp27.b);
    assert.deepStrictEqual(engine._harpHissLp.a, hissLp27.a);
    assert.ok(Math.abs(engine._harpHissLevel.gain.value - Math.pow(10, -52.5 / 20)) < 1e-9);
    assert.ok(Math.abs(engine._om27CrosstalkGain.gain.value - 0.0042) < 1e-12);
    assert.strictEqual(engine._om27CrosstalkHp.type, 'highpass');
    assert.strictEqual(engine._om27CrosstalkHp.frequency.value, 320);
    assert.strictEqual(engine._om27CrosstalkLp.type, 'lowpass');
    assert.strictEqual(engine._om27CrosstalkLp.frequency.value, 3000);
    assert.ok(ctx.connected.some((e) => e.from === engine.chordPulseGain && e.to === engine._om27CrosstalkHp));
    assert.ok(ctx.connected.some((e) => e.from === engine._om27CrosstalkGain && e.to === engine._harpNoiseGate));

    // IMD 547 Hz (diferencia real |E-C|) en OM-27 midi 84, con limpieza en onended.
    const oscBeforeImd = ctx.created.oscillators.length;
    const v27 = engine.triggerHarpNote(84, { sustainSec: 0.4, voiceBlend: 1, velocity: 1 });
    assert.ok(v27.imdOsc, 'OM-27 midi >= 82 dispara oscilador IMD');
    assert.strictEqual(ctx.created.oscillators.length - oscBeforeImd, 2, '1 oscilador principal + 1 IMD');
    const expectedDiff = Math.abs(engine._pitchHz(88) - engine._pitchHz(84));
    assert.ok(Math.abs(v27.imdOsc.frequency.value - expectedDiff) < 1e-9);
    const mainPeak27 = v27.env2.gain.events.find((e) => e.type === 'linear' && e.v > 0.001).v;
    const imdPeakEvt = v27.imdGain.gain.events.find((e) => e.type === 'linear' && e.v > 0.0001);
    assert.ok(imdPeakEvt && Math.abs(imdPeakEvt.v - Math.max(mainPeak27 * 0.042, 0.0001)) < 1e-9);
    v27.imdOsc.onended();
    assert.strictEqual(v27.imdOsc.disconnected, true);
    assert.strictEqual(v27.imdGain.disconnected, true);
    v27.osc2.onended();

    // HUM 60 Hz perezoso: solo crea nodos al activar; apagado limpia y anula.
    const oscBeforeHum = ctx.created.oscillators.length;
    assert.strictEqual(engine.setMainsHumEnabled(true), true);
    assert.strictEqual(engine.getMainsHumEnabled(), true);
    assert.strictEqual(ctx.created.oscillators.length - oscBeforeHum, 2);
    assert.ok(engine._humOsc60 && engine._humOsc120 && engine._humGain);
    assert.strictEqual(engine._humOsc60.frequency.value, 60);
    assert.strictEqual(engine._humOsc120.frequency.value, 120);
    assert.strictEqual(engine._humOsc120Gain.gain.value, 0.25);
    assert.ok(ctx.connected.some((e) => e.from === engine._humGain && e.to === engine._harpNoiseGate));
    assert.ok(engine._humGain.gain.events.some(
      (e) => e.type === 'linear' && Math.abs(e.v - Math.pow(10, -48 / 20)) < 1e-9
    ));
    const humRefs = {
      o60: engine._humOsc60,
      o120: engine._humOsc120,
      g120: engine._humOsc120Gain,
      g: engine._humGain,
    };
    assert.strictEqual(engine.setMainsHumEnabled(false), false);
    assert.strictEqual(engine.getMainsHumEnabled(), false);
    assert.strictEqual(engine._humOsc60, null);
    assert.strictEqual(engine._humOsc120, null);
    assert.strictEqual(engine._humGain, null);
    assert.ok(humRefs.o60.stopAt !== null && humRefs.o120.stopAt !== null);
    humRefs.o60.onended();
    assert.strictEqual(humRefs.o60.disconnected, true);
    assert.strictEqual(humRefs.o120.disconnected, true);
    assert.strictEqual(humRefs.g120.disconnected, true);
    assert.strictEqual(humRefs.g.disconnected, true);
    assert.strictEqual(engine._humPendingCleanup.length, 0,
      'apagar HUM no debe retener nodos en _humPendingCleanup tras onended');

    // Reactivar y destruir: limpieza total de todos los nodos de textura.
    engine.setMainsHumEnabled(true);
    const activeHum60 = engine._humOsc60;
    engine.destroy();
    assert.strictEqual(activeHum60.disconnected, true);
    assert.strictEqual(engine._harpNoiseGate.disconnected, true);
    assert.strictEqual(engine._harpHissSrc.disconnected, true);
    assert.strictEqual(engine._harpHissHp.disconnected, true);
    assert.strictEqual(engine._harpHissLp.disconnected, true);
    assert.strictEqual(engine._harpHissLevel.disconnected, true);
    assert.strictEqual(engine._om27CrosstalkHp.disconnected, true);
    assert.strictEqual(engine._om27CrosstalkLp.disconnected, true);
    assert.strictEqual(engine._om27CrosstalkGain.disconnected, true);
    assert.deepStrictEqual(ctx.badRamps, []);
  } finally {
    Math.random = originalRandom;
  }
});

// === 5. Fallback offline / file:// de defaultModels =========================

async function testAsync() {
  const originalFetch = global.fetch;

  try {
    // file:// debe resolver DEFAULT_HARMONICS sin intentar fetch.
    let fetchCalled = false;
    global.fetch = () => {
      fetchCalled = true;
      return Promise.reject(new Error('no debería llamarse'));
    };
    const fromFile = await defaultModels.loadHarmonicsModel('file:///C:/om84/assets/models/om84-harmonics.json');
    assert.strictEqual(fetchCalled, false);
    assert.deepStrictEqual(fromFile, rawJson);
    assert.notStrictEqual(fromFile, defaultModels.DEFAULT_HARMONICS, 'debe devolver una copia');

    // fetch fallido -> fallback silencioso.
    global.fetch = () => Promise.reject(new Error('offline'));
    const offline = await defaultModels.loadHarmonicsModel('assets/models/om84-harmonics.json');
    assert.deepStrictEqual(offline, rawJson);

    // HTTP 404 o JSON inválido -> fallback silencioso.
    global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    assert.deepStrictEqual(await defaultModels.loadHarmonicsModel('assets/models/om84-harmonics.json'), rawJson);

    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ broken: true }) });
    assert.deepStrictEqual(await defaultModels.loadHarmonicsModel('assets/models/om84-harmonics.json'), rawJson);

    // fetch correcto -> usa el modelo remoto si es válido.
    const remote = JSON.parse(JSON.stringify(rawJson));
    remote.voicing.chordFilterHz = 1900;
    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(remote) });
    const loaded = await defaultModels.loadHarmonicsModel('assets/models/om84-harmonics.json');
    assert.strictEqual(loaded.voicing.chordFilterHz, 1900);
  } finally {
    global.fetch = originalFetch;
  }

  checks++;
  console.log('[OK] loadHarmonicsModel hace fallback silencioso a DEFAULT_HARMONICS');
  console.log('\n[PASS] dspContracts.test.js — ' + checks + ' grupos de pruebas OK');
}

testAsync().catch((err) => {
  console.error('[FAIL] dspContracts.test.js');
  console.error(err);
  process.exit(1);
});
