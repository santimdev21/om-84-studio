'use strict';

/**
 * OM-84 Studio — Pruebas de RhythmEngine (T17.8)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/rhythmEngine.test.js
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RhythmEngine = require(path.join(ROOT, 'js', 'audio', 'rhythmEngine.js'));
const SynthEngine = require(path.join(ROOT, 'js', 'audio', 'synthEngine.js'));
const DefaultModels = require(path.join(ROOT, 'js', 'models', 'defaultModels.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function createParam(initial, events, options) {
  const opts = options || {};
  const param = {
    value: initial,
    events: events || [],
    cancelScheduledValues(t) {
      param.events.push({ type: 'cancel', t });
      if (opts.cancelResetsTo !== undefined) param.value = opts.cancelResetsTo;
      return param;
    },
    setValueAtTime(v, t) {
      param.events.push({ type: 'set', v, t });
      param.value = v;
      return param;
    },
    exponentialRampToValueAtTime(v, t) {
      param.events.push({ type: 'exp', v, t });
      if (!(typeof v === 'number' && v > 0 && Number.isFinite(v) && Number.isFinite(t))) {
        opts.badRamps && opts.badRamps.push({ type: 'exp', v, t });
      }
      return param;
    },
    linearRampToValueAtTime(v, t) {
      param.events.push({ type: 'linear', v, t });
      return param;
    },
    setTargetAtTime(v, t, c) {
      param.events.push({ type: 'target', v, t, c });
      param.value = v;
      return param;
    },
  };
  if (opts.cancelHold) {
    param.cancelAndHoldAtTime = function (t) {
      param.events.push({ type: 'hold', t });
      return param;
    };
  }
  return param;
}

function createMockAudioContext(options) {
  const opts = options || {};
  const sources = [];
  const oscillators = [];
  const filters = [];
  const gains = [];
  const shapers = [];
  const badRamps = [];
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
    return node;
  }
  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    sources,
    oscillators,
    filters,
    gains,
    shapers,
    badRamps,
    createGain() {
      const events = [];
      const node = initNode({ gain: createParam(1, events, {
        cancelHold: opts.cancelHold,
        cancelResetsTo: opts.cancelResetsTo,
        badRamps,
      }) });
      gains.push(node);
      return node;
    },
    createBiquadFilter() {
      const events = [];
      const node = initNode({
        type: 'lowpass',
        frequency: createParam(350, events, { badRamps }),
        Q: createParam(1, events, { badRamps }),
        gain: createParam(0, events, { badRamps }),
      });
      filters.push(node);
      return node;
    },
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
    createBufferSource() {
      const node = initNode({
        buffer: null,
        onended: null,
        startCalls: [],
        stopCalls: [],
        start(...args) { node.startCalls.push(args); },
        stop(...args) { node.stopCalls.push(args); },
      });
      sources.push(node);
      return node;
    },
    createOscillator() {
      const events = [];
      const node = initNode({
        type: 'sine',
        frequency: createParam(440, events, { badRamps }),
        detune: createParam(0, events, { badRamps }),
        rectified: false,
        onended: null,
        startCalls: [],
        stopCalls: [],
        wave: null,
        setPeriodicWave(wave) { node.wave = wave; },
        start(...args) { node.startCalls.push(args); },
        stop(...args) { node.stopCalls.push(args); },
      });
      oscillators.push(node);
      return node;
    },
    createPeriodicWave(real, imag) {
      return { real: Array.from(real), imag: Array.from(imag) };
    },
    createIIRFilter(b, a) {
      return initNode({ type: 'iir', b: Array.from(b), a: Array.from(a) });
    },
    createWaveShaper() {
      const node = initNode({ curve: null, oversample: 'none' });
      shapers.push(node);
      return node;
    },
  };
  return ctx;
}

test('RhythmEngine preserva invariantes de reloj, 10 patrones, Waltz 12 pasos y swing 0.28/0.32', () => {
  assert.strictEqual(RhythmEngine.LOOKAHEAD_MS, 25);
  assert.strictEqual(RhythmEngine.SCHEDULE_AHEAD_SEC, 0.1);
  assert.strictEqual(RhythmEngine.EXP_RAMP_FLOOR, 0.0001);
  assert.strictEqual(RhythmEngine.RHYTHM_IDS.length, 10);
  assert.strictEqual(RhythmEngine.PATTERNS.waltz.steps, 12);
  assert.strictEqual(RhythmEngine.PATTERNS.waltz.voices.kick.length, 12);
  assert.strictEqual(RhythmEngine.PATTERNS.waltz.voices.rim.length, 12);
  assert.strictEqual(RhythmEngine.PATTERNS.blues.swing, 0.28);
  assert.strictEqual(RhythmEngine.PATTERNS.swing.swing, 0.32);
  for (const id of RhythmEngine.RHYTHM_IDS) {
    const p = RhythmEngine.PATTERNS[id];
    assert.strictEqual(p.steps, id === 'waltz' ? 12 : 16);
    for (const voiceName of Object.keys(p.voices)) {
      assert.strictEqual(p.voices[voiceName].length, p.steps, id + '.' + voiceName);
    }
    assert.strictEqual(p.bass.length, p.steps, id + '.bass');
    assert.strictEqual(p.chordPulse.length, p.steps, id + '.chordPulse');
  }
});

test('_scheduleStep agenda triggerBass y onChordPulse con when=actualTime (sin setTimeout de audio)', () => {
  const ctx = createMockAudioContext();
  const calls = [];
  let pulsed = null;
  let stepped = 0;
  const synth = {
    triggerBass(...args) { calls.push(args); },
  };
  const engine = new RhythmEngine(ctx, {
    synthEngine: synth,
    style: 'rock1',
    tempo: 120,
    bassNotes: [36, 43, 40, 47],
  });
  engine.setOnChordPulse((velocity, when) => { pulsed = { velocity, when }; });
  engine.setOnStep(() => { stepped += 1; });

  const gridTime = ctx.currentTime + 0.08;
  engine._scheduleStep(4, gridTime);
  const stepDuration = engine._stepDuration();
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0][0], 36);
  assert.strictEqual(calls[0][1], Math.max(0.08, stepDuration * 1.8));
  assert.strictEqual(calls[0][2], 0.9);
  assert.strictEqual(calls[0][3], gridTime, 'when debe ser el tiempo exacto de Web Audio');
  assert.deepStrictEqual(pulsed, { velocity: 0.8, when: gridTime });
  assert.strictEqual(stepped, 0, 'onStep visual sigue diferido por temporizador');
  assert.strictEqual(engine._timers.length, 1);
  engine._clearTimers();

  // Con silencio en el paso 1 no agenda bajo; con notas inválidas no rompe.
  calls.length = 0;
  engine._scheduleStep(1, gridTime);
  assert.strictEqual(calls.length, 0);
  engine._bassNotes = [null, 'x'];
  engine._scheduleStep(0, gridTime);
  assert.strictEqual(calls.length, 0);
  engine.destroy();
});

test('snare y hi-hat usan un solo BufferSource en paralelo y no llaman stop redundante', () => {
  const ctxSnare = createMockAudioContext();
  const snare = new RhythmEngine(ctxSnare);
  const t = 1.25;
  snare._triggerSnare(t);
  assert.strictEqual(ctxSnare.sources.length, 1, 'un solo buffer source para snare');
  const s = ctxSnare.sources[0];
  assert.strictEqual(s.connections.length, 2, 'enrutado en paralelo a LC y HPF');
  const connectedFilters = s.connections.filter((n) => typeof n.type === 'string');
  assert.strictEqual(connectedFilters.length, 2);
  assert.ok(connectedFilters.some((n) => n.type === 'bandpass'));
  assert.ok(connectedFilters.some((n) => n.type === 'highpass'));
  assert.strictEqual(s.startCalls.length, 1);
  assert.strictEqual(s.startCalls[0][0], t);
  assert.ok(s.startCalls[0].length >= 3 && s.startCalls[0][2] > 0, 'start debe pasar duration');
  assert.strictEqual(s.stopCalls.length, 0, 'no debe llamar stop redundante');
  snare.destroy();

  const ctxHat = createMockAudioContext();
  const hat = new RhythmEngine(ctxHat);
  hat._triggerHat(t, false);
  assert.strictEqual(ctxHat.sources.length, 1, 'un solo buffer source para hat');
  const h = ctxHat.sources[0];
  assert.strictEqual(h.connections.length, 2);
  const hatFilters = h.connections.filter((n) => typeof n.type === 'string');
  assert.ok(hatFilters.some((n) => n.type === 'bandpass'));
  assert.ok(hatFilters.some((n) => n.type === 'highpass'));
  assert.strictEqual(h.startCalls[0][0], t);
  assert.ok(h.startCalls[0].length >= 3 && h.startCalls[0][2] > 0);
  assert.strictEqual(h.stopCalls.length, 0);
  hat.destroy();
});

test('fadeOutParam usa cancelAndHoldAtTime sin sobrescribir y hace fallback leyendo nivel previo', () => {
  // Con cancelAndHoldAtTime: no debe emitir setValueAtTime tras hold.
  const ctxHold = createMockAudioContext({ cancelHold: true });
  const engHold = new RhythmEngine(ctxHold);
  ctxHold.currentTime = 0;
  engHold._triggerKick(0);
  const envHold = ctxHold.gains.find((g) => g.gain.events.length > 0);
  assert.ok(envHold);
  envHold.gain.events.length = 0;
  ctxHold.currentTime = 0.1;
  engHold.stop();
  const holdIdx = envHold.gain.events.findIndex((e) => e.type === 'hold');
  const setAfterHold = envHold.gain.events.findIndex((e, i) => i > holdIdx && e.type === 'set');
  assert.ok(holdIdx !== -1, 'debe usar cancelAndHoldAtTime');
  assert.strictEqual(setAfterHold, -1, 'no debe sobrescribir el valor retenido con setValueAtTime');
  assert.ok(envHold.gain.events.some((e) => e.type === 'exp' && e.v === RhythmEngine.EXP_RAMP_FLOOR));
  assert.ok(envHold.gain.events.some((e) => e.type === 'linear' && e.v === 0));
  engHold.destroy();

  // Sin cancelAndHoldAtTime: captura valor antes de cancelar (aunque cancel lo resetee).
  const ctxFallback = createMockAudioContext({ cancelHold: false, cancelResetsTo: 0 });
  const engFb = new RhythmEngine(ctxFallback);
  ctxFallback.currentTime = 0;
  engFb._triggerKick(0);
  const envFb = ctxFallback.gains.find((g) => g.gain.events.length > 0);
  envFb.gain.value = 0.62;
  envFb.gain.events.length = 0;
  ctxFallback.currentTime = 0.1;
  engFb.stop();
  const setEvt = envFb.gain.events.find((e) => e.type === 'set');
  assert.ok(setEvt, 'fallback debe fijar el nivel actual');
  assert.ok(Math.abs(setEvt.v - 0.62) < 1e-9, 'nivel leído antes de cancelScheduledValues');
  assert.ok(envFb.gain.events.some((e) => e.type === 'exp' && e.v === RhythmEngine.EXP_RAMP_FLOOR));
  engFb.destroy();
});

test('SynthEngine T17.8: triggerBass/pulseChord aceptan when y fadeParamToZero respeta cancelAndHold', () => {
  const ctx = createMockAudioContext({ cancelHold: true });
  const engine = new SynthEngine(ctx, DefaultModels.DEFAULT_HARMONICS);
  const bass = engine.triggerBass(36, 0.2, 0.9, 5.25);
  assert.ok(bass);
  assert.strictEqual(bass.osc.startCalls[0][0], 5.25);
  assert.strictEqual(bass.osc.stopCalls[0][0], 5.25 + 0.2 + 0.02);
  assert.ok(bass.env.gain.events.some((e) => e.type === 'set' && e.t === 5.25));
  assert.strictEqual(bass.osc.startCalls[0][0], 5.25);
  assert.strictEqual(bass.pluck, undefined, 'T18.2: sin biquad sintético en AUTO-BASS');
  assert.ok(bass.env.gain.events.some((e) => e.t === 5.25));
  assert.ok(bass.env.connections.includes(engine.autoBassInput),
    'T18.2: env de AUTO-BASS conecta a la red pasiva autoBassInput');

  bass.env.gain.events.length = 0;
  bass.stopBass(0.03);
  assert.strictEqual(bass.env.gain.events[0].type, 'hold');
  assert.strictEqual(bass.env.gain.events.some((e) => e.type === 'set'), false);
  assert.ok(bass.env.gain.events.some((e) => e.type === 'exp' && e.v === SynthEngine.EXP_RAMP_FLOOR));

  const pulse = engine.chordPulseGain.gain;
  pulse.events.length = 0;
  engine.pulseChord(0.8, 6.0);
  assert.strictEqual(pulse.events.some((e) => e.type === 'set' && e.v === 1.0), false);
  const firstLinear = pulse.events.find((e) => e.type === 'linear');
  assert.ok(firstLinear && Math.abs(firstLinear.t - 6.012) < 1e-9);
  // Segundo pulso durante la rampa: tampoco fuerza setValueAtTime(1.0).
  engine.pulseChord(0.5, 6.05);
  const setsToOne = pulse.events.filter((e) => e.type === 'set' && e.v === 1.0);
  assert.strictEqual(setsToOne.length, 0);
  assert.strictEqual(pulse.events.filter((e) => e.type === 'hold').length, 2);
  engine.destroy();

  // Fallback sin cancelAndHoldAtTime: lee el valor antes de cancelar.
  const ctxFb = createMockAudioContext({ cancelHold: false, cancelResetsTo: 0 });
  const engFb = new SynthEngine(ctxFb, DefaultModels.DEFAULT_HARMONICS);
  const bassFb = engFb.triggerBass(36, 0.2, 0.9, 0);
  bassFb.env.gain.value = 0.44;
  bassFb.env.gain.events.length = 0;
  bassFb.stopBass(0.03);
  const setEvt = bassFb.env.gain.events.find((e) => e.type === 'set');
  assert.ok(setEvt && Math.abs(setEvt.v - 0.44) < 1e-9);
  const pulseFb = engFb.chordPulseGain.gain;
  pulseFb.value = 0.91;
  pulseFb.events.length = 0;
  engFb.pulseChord(0.8, 1.0);
  const pulseSet = pulseFb.events.find((e) => e.type === 'set');
  assert.ok(pulseSet && Math.abs(pulseSet.v - 0.91) < 1e-9);
  engFb.destroy();
});

test('stop() limpia voces y destroy() desconecta drumBus, drive, air y outputNode', () => {
  const ctx = createMockAudioContext();
  const engine = new RhythmEngine(ctx);
  ctx.currentTime = 0;
  engine._triggerSnare(5);
  engine._triggerHat(5, true);
  assert.strictEqual(engine._voices.length, 2);
  assert.strictEqual(engine.stop(), false, 'stop con motor detenido devuelve false');
  assert.strictEqual(engine._voices.length, 0, 'voces futuras canceladas y retiradas');
  for (const source of ctx.sources) {
    assert.strictEqual(source.stopCalls.length, 1);
  }

  const bus = engine._drumBus;
  const drive = engine._drumDrive;
  const air = engine._drumAir;
  const out = engine.outputNode;
  engine.destroy();
  assert.strictEqual(engine._destroyed, true);
  for (const node of [bus, drive, air, out]) {
    assert.strictEqual(node.disconnected, true);
  }
  assert.strictEqual(engine._noiseBuffer, null);
  assert.strictEqual(engine._synthEngine, null);
});

test('T18.4: DRUM_SPECS congela los perfiles om84/om27 con valores forenses exactos', () => {
  const specs = RhythmEngine.DRUM_SPECS;
  assert.ok(specs && typeof specs === 'object');
  assert.ok(Object.isFrozen(specs));
  assert.ok(Object.isFrozen(specs.om84));
  assert.ok(Object.isFrozen(specs.om27));
  assert.strictEqual(specs.om84.kickStartHz, 88.0);
  assert.strictEqual(specs.om84.kickEndHz, 85.5);
  assert.strictEqual(specs.om84.kickDecaySec, 0.135);
  assert.strictEqual(specs.om84.snareStartHz, 276.0);
  assert.strictEqual(specs.om84.snareEndHz, 266.0);
  assert.strictEqual(specs.om84.snareNoiseBpHz, 12900.0);
  assert.strictEqual(specs.om84.hatClosedBpHz, 12370.0);
  assert.strictEqual(specs.om84.hatOpenBpHz, 12550.0);
  assert.strictEqual(specs.om84.hatOpenDecaySec, 0.195);
  assert.strictEqual(specs.om84.claveStartHz, 2090.0);
  assert.strictEqual(specs.om84.claveEndHz, 2048.0);
  assert.strictEqual(specs.om84.claveTickHz, 13200.0);
  assert.strictEqual(specs.om27.kickStartHz, 84.0);
  assert.strictEqual(specs.om27.kickEndHz, 81.8);
  assert.strictEqual(specs.om27.kickDecaySec, 0.125);
  assert.strictEqual(specs.om27.snareStartHz, 256.0);
  assert.strictEqual(specs.om27.snareEndHz, 247.0);
  assert.strictEqual(specs.om27.snareNoiseBpHz, 12150.0);
  assert.strictEqual(specs.om27.hatClosedBpHz, 12200.0);
  assert.strictEqual(specs.om27.hatOpenBpHz, 12300.0);
  assert.strictEqual(specs.om27.hatOpenDecaySec, 0.170);
  assert.strictEqual(specs.om27.claveStartHz, 2030.0);
  assert.strictEqual(specs.om27.claveEndHz, 1995.0);
  assert.strictEqual(specs.om27.claveTickHz, 12500.0);
});

test('T18.4: _drumAir abre a 16 kHz (Q 0.65) y el drive BJT suaviza a 1.45', () => {
  const ctx = createMockAudioContext();
  const engine = new RhythmEngine(ctx);
  assert.strictEqual(engine._drumAir.type, 'lowpass');
  assert.strictEqual(engine._drumAir.frequency.value, 16000);
  assert.strictEqual(engine._drumAir.Q.value, 0.65);
  assert.strictEqual(ctx.shapers.length, 1);
  const curve = ctx.shapers[0].curve;
  assert.ok(curve && curve.length === 1024);
  const i = 768;
  const x = (i * 2) / 1023 - 1;
  const expected = Math.tanh(x * 1.45 + 0.08 * x * x) / Math.tanh(1.45);
  assert.ok(Math.abs(curve[i] - expected) < 1e-5, 'curva con drive 1.45');
  engine.destroy();
});

test('T18.4: _triggerKick usa frecuencias reales por perfil (85.5 / 81.8 Hz)', () => {
  for (const [profile, endHz] of [['om84', 85.5], ['om27', 81.8]]) {
    const ctx = createMockAudioContext();
    const engine = new RhythmEngine(ctx, { circuitProfile: profile });
    engine._triggerKick(1.0);
    assert.strictEqual(ctx.oscillators.length, 2, 'resonador + pulso de disparo');
    const freqEvents = ctx.oscillators[0].frequency.events;
    const startEvt = freqEvents.find((e) => e.type === 'set');
    const endEvt = freqEvents.find((e) => e.type === 'exp');
    assert.ok(startEvt && endEvt);
    assert.ok(Math.abs(startEvt.v - RhythmEngine.DRUM_SPECS[profile].kickStartHz) < 2.5);
    assert.ok(Math.abs(endEvt.v - endHz) < 2.0, profile + ' kick end');
    assert.ok(Math.abs(endEvt.t - (1.0 + RhythmEngine.DRUM_SPECS[profile].kickSweepSec)) < 1e-9);
    engine.destroy();
  }
});

test('T18.4: _triggerSnare usa 266/247 Hz, 12900/12150 Hz y un solo BufferSource', () => {
  for (const [profile, bodyEndHz, noiseBpHz] of [['om84', 266, 12900], ['om27', 247, 12150]]) {
    const ctx = createMockAudioContext();
    const engine = new RhythmEngine(ctx, { circuitProfile: profile });
    const spec = RhythmEngine.DRUM_SPECS[profile];
    engine._triggerSnare(2.0);
    assert.strictEqual(ctx.sources.length, 1, 'un solo BufferSource en snare');
    const noise = ctx.sources[0];
    assert.strictEqual(noise.startCalls.length, 1);
    assert.strictEqual(noise.startCalls[0][0], 2.0);
    assert.ok(noise.startCalls[0].length >= 3 && noise.startCalls[0][2] > 0);
    const bandpass = ctx.filters.find((f) => f.type === 'bandpass');
    const highpass = ctx.filters.find((f) => f.type === 'highpass');
    assert.ok(bandpass && highpass);
    assert.ok(Math.abs(bandpass.frequency.value - noiseBpHz) < 1e-6, profile + ' snare BP');
    assert.ok(Math.abs(bandpass.Q.value - spec.snareNoiseBpQ) < 1e-6);
    assert.ok(Math.abs(highpass.frequency.value - spec.snareNoiseHpHz) < 1e-6);
    const body = ctx.oscillators[0];
    const endEvt = body.frequency.events.find((e) => e.type === 'exp');
    assert.ok(Math.abs(endEvt.v - bodyEndHz) < 6, profile + ' snare body end');
    // Decaimiento de cuerpo ~40-46 ms (sin jitter en la rampa de frecuencia).
    const bodyEnv = ctx.gains.find((g) => g.gain.events.some((e) => e.type === 'exp' && e.v > 0.3));
    const floorEvt = bodyEnv.gain.events.find((e) => e.type === 'exp' && e.v === RhythmEngine.EXP_RAMP_FLOOR);
    const bodyDecay = floorEvt.t - 2.0 - 0.0007;
    assert.ok(Math.abs(bodyDecay - spec.snareBodyDecaySec) <= 0.007);
    engine.destroy();
  }
});

test('T18.4: _triggerHat calibra bandpass reales y open 195/170 ms con un solo BufferSource', () => {
  const cases = [
    ['om84', true, 12550, 0.195],
    ['om84', false, 12370, 0.036],
    ['om27', true, 12300, 0.170],
    ['om27', false, 12200, 0.042],
  ];
  for (const [profile, open, bpHz, decaySec] of cases) {
    const ctx = createMockAudioContext();
    const engine = new RhythmEngine(ctx, { circuitProfile: profile });
    engine._triggerHat(3.0, open);
    assert.strictEqual(ctx.sources.length, 1, 'un solo BufferSource en hat');
    const noise = ctx.sources[0];
    assert.strictEqual(noise.startCalls.length, 1);
    assert.strictEqual(noise.startCalls[0][0], 3.0);
    const bandpass = ctx.filters.find((f) => f.type === 'bandpass');
    assert.ok(Math.abs(bandpass.frequency.value - bpHz) < 1e-6, profile + ' hat BP');
    const env = ctx.gains[ctx.gains.length - 1];
    const floorEvt = env.gain.events.find((e) => e.type === 'exp' && e.v === RhythmEngine.EXP_RAMP_FLOOR);
    const decay = floorEvt.t - 3.0 - 0.0006;
    assert.ok(Math.abs(decay - decaySec) <= decaySec * 0.06 + 1e-9,
      profile + (open ? ' open' : ' closed') + ' decay=' + decay + ' esperado=' + decaySec);
    engine.destroy();
  }
});

test('T18.4: _triggerClave usa 2048/1995 Hz + micro-tick 0.015 s y limpia nodos en onended', () => {
  const cases = [
    ['om84', 2090, 2048, 13200, 0.040],
    ['om27', 2030, 1995, 12500, 0.038],
  ];
  for (const [profile, startHz, endHz, tickHz, decaySec] of cases) {
    const ctx = createMockAudioContext();
    const engine = new RhythmEngine(ctx, { circuitProfile: profile });
    engine._triggerClave(4.0);
    const osc = ctx.oscillators[0];
    const startEvt = osc.frequency.events.find((e) => e.type === 'set');
    const endEvt = osc.frequency.events.find((e) => e.type === 'exp');
    assert.ok(Math.abs(startEvt.v - startHz) < 30, profile + ' clave start');
    assert.ok(Math.abs(endEvt.v - endHz) < 30, profile + ' clave end');
    const env = ctx.gains.find((g) => g.gain.events.some((e) => e.type === 'exp' && e.v === 0.44));
    const floorEvt = env.gain.events.find((e) => e.type === 'exp' && e.v === RhythmEngine.EXP_RAMP_FLOOR);
    assert.ok(Math.abs((floorEvt.t - 4.0 - 0.0008) - decaySec) < 1e-9, profile + ' clave decay');
    const bandpass = ctx.filters.find((f) => f.type === 'bandpass');
    assert.ok(Math.abs(bandpass.frequency.value - tickHz) < 1e-6, profile + ' clave tick Hz');
    assert.strictEqual(ctx.sources.length, 1, 'micro-tick BufferSource');
    const tick = ctx.sources[0];
    assert.strictEqual(tick.startCalls.length, 1);
    assert.strictEqual(tick.startCalls[0].length, 3, 'start(time, offset, duration)');
    assert.strictEqual(tick.startCalls[0][0], 4.0);
    assert.ok(Math.abs(tick.startCalls[0][2] - 0.015) < 1e-9);
    // Limpieza completa en onended de ambas fuentes.
    assert.strictEqual(engine._voices.length, 1);
    assert.strictEqual(typeof osc.onended, 'function');
    assert.strictEqual(typeof tick.onended, 'function');
    osc.onended();
    assert.strictEqual(engine._voices.length, 1, 'aun queda el micro-tick activo');
    tick.onended();
    assert.strictEqual(engine._voices.length, 0, 'voz retirada al terminar ambas fuentes');
    assert.strictEqual(osc.disconnected, true);
    assert.strictEqual(tick.disconnected, true);
    assert.strictEqual(bandpass.disconnected, true);
    engine.destroy();
  }
});

console.log('\n[PASS] rhythmEngine.test.js — ' + checks + ' grupos de pruebas OK');
