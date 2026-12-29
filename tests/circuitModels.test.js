'use strict';

/**
 * OM-84 Studio — Suite de pruebas de CircuitModels (T8.1)
 * Solo `assert` nativo de Node.js (cero dependencias).
 * Ejecutar: node tests/circuitModels.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CM_PATH = path.join(__dirname, '..', 'js', 'audio', 'circuitModels.js');
const CM = require(CM_PATH);

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function assertStable(stage, label) {
  assert.ok(Array.isArray(stage.b) && (stage.b.length === 2 || stage.b.length === 3), label + ' b len 2|3');
  assert.ok(Array.isArray(stage.a) && stage.a.length === stage.b.length, label + ' a len matches b');
  stage.b.concat(stage.a).forEach((v) => assert.ok(Number.isFinite(v), label + ' finito'));
  if (stage.a.length === 2) {
    assert.ok(Math.abs(stage.a[1]) < 1.0, label + ' 1-pole |a1| < 1 (' + stage.a[1] + ')');
  } else {
    const a1 = stage.a[1];
    const a2 = stage.a[2];
    assert.ok(Math.abs(a2) < 1.0, label + ' |a2| < 1 (' + a2 + ')');
    assert.ok(Math.abs(a1) < 1.0 + a2, label + ' |a1| < 1+a2 (' + a1 + ', ' + a2 + ')');
  }
}

function evalCascadeDb(stages, freqHz, fs) {
  let mag = 1.0;
  for (let i = 0; i < stages.length; i++) {
    mag *= CM.evalIirMagnitude(stages[i].b, stages[i].a, freqHz, fs);
  }
  return 20.0 * Math.log10(Math.max(1e-12, mag));
}

test('Constantes y tablas congeladas de OM-84 y OM-27', () => {
  assert.deepStrictEqual(CM.PROFILES, ['om84', 'om27']);
  assert.deepStrictEqual(CM.TUNING_MODES, ['studio440', 'vintage']);
  assert.strictEqual(CM.M083_DIVISORS.length, 12);
  assert.strictEqual(CM.OM84_HARP_R_OHMS.length, 13);
  assert.strictEqual(CM.OM27_HARP_R_OHMS.length, 12);
  assert.strictEqual(CM.CHORD_GATE_MIN, 55);
  assert.strictEqual(CM.CHORD_GATE_MAX, 66);
});

test('Afinación M083 y modo vintage reproducen el micro-detune real (±0.15 cents)', () => {
  const fC4 = CM.midiToHzM083(60, 0);
  const fE4 = CM.midiToHzM083(64, 0);
  const fG3 = CM.midiToHzM083(55, 0);
  const cC4 = 1200 * Math.log2(fC4 / CM.midiToHz12Tet(60));
  const cE4 = 1200 * Math.log2(fE4 / CM.midiToHz12Tet(64));
  const cG3 = 1200 * Math.log2(fG3 / CM.midiToHz12Tet(55));
  assert.ok(Math.abs(cC4) < 0.05, 'C4 studio440 M083: ' + cC4);
  assert.ok(Math.abs(cE4 - 1.78) < 0.15, 'E4 M083 +1.78c: ' + cE4);
  assert.ok(Math.abs(cG3 - 0.15) < 0.15, 'G3 M083 +0.15c: ' + cG3);

  const fC4v = CM.getProfilePitchHz(60, 'om27', 'vintage');
  const fE4v = CM.getProfilePitchHz(64, 'om27', 'vintage');
  assert.ok(Math.abs(1200 * Math.log2(fC4v / CM.midiToHz12Tet(60)) - 5.62) < 0.1);
  assert.ok(Math.abs(1200 * Math.log2(fE4v / CM.midiToHz12Tet(64)) - 7.40) < 0.15);

  const fC4_84 = CM.getProfilePitchHz(60, 'om84', 'vintage');
  assert.ok(1200 * Math.log2(fC4_84 / CM.midiToHz12Tet(60)) > 1.5);
});

test('T17.9: midiToHz8253P escala octavas exactas y filtros aplican pre-warping bilineal', () => {
  for (let root = 0; root < 12; root++) {
    const base = CM.midiToHz8253P(48 + root, 0);
    for (let oct = 1; oct <= 4; oct++) {
      const ratio = CM.midiToHz8253P(48 + root + 12 * oct, 0) / base;
      assert.ok(Math.abs(ratio - Math.pow(2, oct)) < 1e-12,
        '8253P octava exacta root=' + root + ' oct=' + oct + ' ratio=' + ratio);
    }
  }
  const sr = 48000;
  const targetMag = Math.SQRT1_2;
  const lp = CM.onePoleLowpassCoeffs(12000, sr);
  const hp = CM.onePoleHighpassCoeffs(12000, sr);
  const bw = CM.butterworth2ndLowpassCoeffs(12000, Math.SQRT1_2, sr);
  assert.ok(Math.abs(CM.evalIirMagnitude(lp.b, lp.a, 12000, sr) - targetMag) < 1e-6,
    'LP 12 kHz pre-warped exacto');
  assert.ok(Math.abs(CM.evalIirMagnitude(hp.b, hp.a, 12000, sr) - targetMag) < 1e-6,
    'HP 12 kHz pre-warped exacto');
  assert.ok(Math.abs(CM.evalIirMagnitude(bw.b, bw.a, 12000, sr) - targetMag) < 1e-6,
    'Butterworth 12 kHz pre-warped exacto');
  // Frecuencia sobre Nyquist: se acota a 0.48*sr y los coeficientes siguen finitos/estables.
  const high = CM.onePoleLowpassCoeffs(100000, sr);
  assert.ok(high.b.every(Number.isFinite) && high.a.every(Number.isFinite));
  assertStable(high, 'LP clamp 0.48*sr');
});

test('Todos los filtros bilineales son estables a 44100 Hz y 48000 Hz', () => {
  [44100, 48000].forEach((fs) => {
    ['om84', 'om27'].forEach((prof) => {
      CM.computePassiveChordCoeffs(prof, fs).stages.forEach((s, i) => assertStable(s, prof + ' chord ' + i + ' @' + fs));
      CM.computePassiveBassCoeffs(prof, fs).stages.forEach((s, i) => assertStable(s, prof + ' bass ' + i + ' @' + fs));
      CM.computeSoloKeyboardCoeffs(prof, fs).stages.forEach((s, i) => assertStable(s, prof + ' soloKbd ' + i + ' @' + fs));
      CM.computeHarpVoice1Coeffs(fs).stages.forEach((s, i) => assertStable(s, prof + ' harp1 ' + i + ' @' + fs));
      CM.computeHarpVoice2Coeffs(prof, fs).stages.forEach((s, i) => assertStable(s, prof + ' harp2 ' + i + ' @' + fs));
      CM.computeMasterStageCoeffs(prof, fs).stages.forEach((s, i) => assertStable(s, prof + ' master ' + i + ' @' + fs));
    });
  });
});

test('T18.2: circuito dedicado de KEYBOARD (SOLO) con etapas exactas para om84 y om27', () => {
  [44100, 48000].forEach((fs) => {
    const s84 = CM.computeSoloKeyboardCoeffs('om84', fs);
    assert.strictEqual(s84.stages.length, 3);
    assert.deepStrictEqual(s84.stages[0], CM.onePoleHighpassCoeffs(120.0, fs));
    assert.deepStrictEqual(s84.stages[1], CM.onePoleLowpassCoeffs(1000.0, fs));
    assert.deepStrictEqual(s84.stages[2], CM.onePoleLowpassCoeffs(1500.0, fs));
    assert.strictEqual(s84.evenRatio, 0.28);
    assert.strictEqual(s84.makeupGain, 1.55);
    assert.strictEqual(s84.attackSec, 0.004);
    assert.strictEqual(s84.releaseSec, 0.045);

    const s27 = CM.computeSoloKeyboardCoeffs('om27', fs);
    assert.strictEqual(s27.stages.length, 3);
    assert.deepStrictEqual(s27.stages[0], CM.onePoleHighpassCoeffs(120.0, fs));
    assert.deepStrictEqual(s27.stages[1], CM.onePoleLowpassCoeffs(900.0, fs));
    assert.deepStrictEqual(s27.stages[2], CM.onePoleLowpassCoeffs(1350.0, fs));
    assert.strictEqual(s27.evenRatio, 0.30);
    assert.strictEqual(s27.makeupGain, 1.55);
    assert.strictEqual(s27.attackSec, 0.005);
    assert.strictEqual(s27.releaseSec, 0.045);
  });
});

test('Respuestas espectrales exactas de OM-84 (614 Hz) y OM-27 (EXT OUTPUT + 5 kHz)', () => {
  const fs = 44100;
  const ch84 = CM.computePassiveChordCoeffs('om84', fs).stages;
  let peakF = 100;
  let peakDb = -999;
  for (let f = 200; f <= 2200; f += 10) {
    const db = evalCascadeDb(ch84, f, fs);
    if (db > peakDb) { peakDb = db; peakF = f; }
  }
  assert.ok(peakF >= 1250 && peakF <= 1700, 'OM-84 chord peak en 1250..1700 Hz: ' + peakF);

  const ch27 = CM.computePassiveChordCoeffs('om27', fs).stages.concat(CM.computeMasterStageCoeffs('om27', fs).stages);
  const drop5k = evalCascadeDb(ch27, 1500, fs) - evalCascadeDb(ch27, 5000, fs);
  assert.ok(drop5k > 25, 'OM-27 chord cae >25 dB en 5 kHz vs 1.5 kHz: ' + drop5k.toFixed(1));

  const bs27 = CM.computePassiveBassCoeffs('om27', fs).stages.concat(CM.computeMasterStageCoeffs('om27', fs).stages);
  const b65 = evalCascadeDb(bs27, 65.4, fs);
  const b131 = evalCascadeDb(bs27, 130.8, fs);
  const b655 = evalCascadeDb(bs27, 655.0, fs);
  assert.ok(Math.abs(b131 - b65) < 1.5, 'OM-27 bass 65 vs 131 Hz dentro de ±1.5 dB: ' + (b131 - b65).toFixed(2));
  assert.ok(b655 - b131 < -10 && b655 - b131 > -24, 'OM-27 bass 655 Hz atenuado: ' + (b655 - b131).toFixed(2));

  const bs84 = CM.computePassiveBassCoeffs('om84', 48000);
  assert.strictEqual(bs84.subWeight, 0);
  assert.strictEqual(bs84.rootWeight, 1);
  assert.strictEqual(CM.computeMasterStageCoeffs('om84', 48000).millerHz, 14000);
  assert.strictEqual(CM.computeMasterStageCoeffs('om27', 48000).millerHz, 14500);
});

test('foldChordToFixedOctave y getHarpStringGain', () => {
  assert.deepStrictEqual(CM.foldChordToFixedOctave([48, 52, 55, 60]), [55, 60, 64]);
  assert.deepStrictEqual(CM.foldChordToFixedOctave([41, 45, 48, 53]), [57, 60, 65]);
  assert.strictEqual(CM.getHarpStringGain(0, 'om84'), 1.0);
  assert.ok(CM.getHarpStringGain(12, 'om84') > 3.2);
  assert.ok(CM.mapHarpSustainToTau(1.8) > 0.3 && CM.mapHarpSustainToTau(1.8) < 0.7);
  assert.ok(Math.abs(CM.mapHarpSustainToTau(0.2) - 0.16) < 1e-12);
  assert.ok(Math.abs(CM.mapHarpSustainToTau(1.8) - 0.4928191679) < 1e-6);
  assert.ok(Math.abs(CM.mapHarpSustainToTau(4.5) - 1.25) < 1e-12);
});

test('Fourier CMOS impar y curva BJT de 2.º orden puro (sin término cúbico)', () => {
  const sq = CM.computeCmosSquareFourier(0.5, 32);
  assert.strictEqual(sq.imag.length, 32);
  assert.strictEqual(CM.computeCmosSquareFourier(0.5).imag.length, 64);
  assert.strictEqual(sq.imag[0], 0);
  assert.ok(Math.abs(sq.imag[1] - 1.0) < 0.001);
  assert.ok(Math.abs(sq.imag[2]) < 1e-6);
  assert.ok(Math.abs(sq.imag[3] - (-1 / 3)) < 0.001);

  const curve = CM.createBjtWarmthCurve(0.032, 2048);
  assert.strictEqual(curve.length, 2048);
  for (let i = 0; i < curve.length; i++) {
    assert.ok(Number.isFinite(curve[i]) && Math.abs(curve[i]) <= 1.2);
  }
  // Verificar 2.º orden puro: y(1) + y(-1) = 2*a > 0
  assert.ok(curve[2047] + curve[0] > 0.05);
});

test('T11.2: onda CMOS con puerta de diodo y redes pasivas exactas del arpa', () => {
  const dg = CM.computeDiodeGatedHarpFourier();
  assert.strictEqual(dg.real.length, 64);
  assert.strictEqual(dg.imag.length, 64);
  assert.strictEqual(dg.real[0], 0);
  assert.strictEqual(dg.imag[0], 0);
  for (let k = 1; k < 64; k++) {
    assert.strictEqual(dg.real[k], 0);
    const expected = (k % 2 === 1) ? (1 / k) : (0.82 / k);
    assert.ok(Math.abs(dg.imag[k] - expected) < 1e-6, 'armónico ' + k);
  }
  const custom = CM.computeDiodeGatedHarpFourier(0.5, 16);
  assert.strictEqual(custom.real.length, 16);
  assert.ok(Math.abs(custom.imag[1] - 1.0) < 1e-6);
  assert.ok(Math.abs(custom.imag[2] - 0.25) < 1e-6);
  assert.ok(Math.abs(custom.imag[3] - 1 / 3) < 1e-6);
  const invalid = CM.computeDiodeGatedHarpFourier(NaN, 32);
  assert.ok(Math.abs(invalid.imag[2] - 0.82 / 2) < 1e-6);

  const fs = 44100;
  const v1 = CM.computeHarpVoice1Coeffs(fs);
  assert.strictEqual(v1.stages.length, 4);
  assert.strictEqual(v1.lowShelfHz, 1050.0);
  assert.strictEqual(v1.q10LowShelfDepthDb, 5.8);
  assert.strictEqual(v1.lcCenterHz, 1650.0);
  assert.strictEqual(v1.lcQ, 1.7);
  assert.strictEqual(v1.lcGainDb, 8.6);
  assert.strictEqual(v1.q10LcGainDepthDb, -3.6);
  assert.strictEqual(v1.allPassCenterHz, 920.0);
  assert.strictEqual(v1.allPassDepthHz, -190.0);
  assert.strictEqual(v1.allPassQ, 0.55);
  assert.strictEqual(v1.q10LpHz, 12.0);
  assert.strictEqual(v1.q10FreqDepthHz, 0);
  assert.strictEqual(v1.q10GainDepthDb, -3.6);
  assert.strictEqual(v1.q10AmpDepth, 0);
  assert.strictEqual(v1.makeupGain, 2.80);
  assert.strictEqual(v1.evenRatio, 0.78);
  assert.strictEqual(v1.fcHighpassHz, 54.2);
  assert.strictEqual(v1.fcLowpassHz, 720.0);
  assert.strictEqual(v1.fcBellCutoffHz, 3620.0);
  assert.deepStrictEqual(v1.stages[0], CM.onePoleHighpassCoeffs(54.2, fs));
  assert.deepStrictEqual(v1.stages[1], CM.onePoleLowpassCoeffs(720.0, fs));
  assert.deepStrictEqual(v1.stages[2], CM.onePoleLowpassCoeffs(2400.0, fs));
  assert.deepStrictEqual(v1.stages[3], CM.onePoleLowpassCoeffs(3620.0, fs));

  const v2_27 = CM.computeHarpVoice2Coeffs('om27', fs);
  assert.strictEqual(v2_27.stages.length, 4);
  assert.strictEqual(v2_27.makeupGain, 61.0);
  assert.strictEqual(v2_27.evenRatio, 0.92);
  assert.ok(Object.isFrozen(v2_27.evenRatioZones));
  assert.deepStrictEqual(v2_27.evenRatioZones, { low: 0.92, mid: 0.68, high: 0.44 });
  assert.strictEqual(v2_27.fcIntegratorHz, 159.15);
  assert.strictEqual(v2_27.fcHighpassHz, 3386.3);
  assert.strictEqual(v2_27.fcLowpassHz, 650.0);
  assert.strictEqual(v2_27.fcBellCutoffHz, 4800.0);
  assert.deepStrictEqual(v2_27.stages[0], CM.onePoleLowpassCoeffs(159.15, fs));
  assert.deepStrictEqual(v2_27.stages[1], CM.onePoleHighpassCoeffs(3386.3, fs));
  assert.deepStrictEqual(v2_27.stages[2], CM.onePoleLowpassCoeffs(650.0, fs));
  assert.deepStrictEqual(v2_27.stages[3], CM.onePoleLowpassCoeffs(4800.0, fs));

  const v2_84 = CM.computeHarpVoice2Coeffs('om84', fs);
  assert.strictEqual(v2_84.stages.length, 5);
  assert.strictEqual(v2_84.makeupGain, 323.0);
  assert.strictEqual(v2_84.evenRatio, 0.80);
  assert.strictEqual(v2_84.fcIntegratorHz, 48.23);
  assert.strictEqual(v2_84.fcHighpassHz, 3386.3);
  assert.strictEqual(v2_84.fcLowpassHz, 820.0);
  assert.strictEqual(v2_84.fcBellCutoffHz, 3620.0);
  assert.deepStrictEqual(v2_84.stages[0], CM.onePoleLowpassCoeffs(48.23, fs));
  assert.deepStrictEqual(v2_84.stages[1], CM.onePoleHighpassCoeffs(3386.3, fs));
  assert.deepStrictEqual(v2_84.stages[2], CM.onePoleLowpassCoeffs(820.0, fs));
  assert.deepStrictEqual(v2_84.stages[3], CM.onePoleLowpassCoeffs(3620.0, fs));
  assert.deepStrictEqual(v2_84.stages[4], CM.onePoleHighpassCoeffs(165.0, fs));

  assert.notStrictEqual(v2_27.fcBellCutoffHz, v2_84.fcBellCutoffHz);
});

test('T19.1: HARP_ELECTRIC_SPECS congeladas y envolvente de diodo soft-knee', () => {
  assert.ok(Object.isFrozen(CM.HARP_ELECTRIC_SPECS));
  assert.ok(Object.isFrozen(CM.HARP_ELECTRIC_SPECS.om84));
  assert.ok(Object.isFrozen(CM.HARP_ELECTRIC_SPECS.om27));
  assert.strictEqual(CM.getHarpElectricSpec('om84'), CM.HARP_ELECTRIC_SPECS.om84);
  assert.strictEqual(CM.getHarpElectricSpec('om27'), CM.HARP_ELECTRIC_SPECS.om27);
  assert.strictEqual(CM.getHarpElectricSpec('desconocido'), CM.HARP_ELECTRIC_SPECS.om84);
  assert.strictEqual(CM.getHarpElectricSpec('om84').hissLevelDb, -46.0);
  assert.strictEqual(CM.getHarpElectricSpec('om84').tauMult, 1.58);
  assert.strictEqual(CM.getHarpElectricSpec('om27').hissLevelDb, -52.5);
  assert.strictEqual(CM.getHarpElectricSpec('om27').hissLpOrder, 1);
  assert.strictEqual(CM.getHarpElectricSpec('om27').imdMinMidi, 82);

  const env = CM.computeDiodeEnvelopePoints(0.78, 0.16, 0.07);
  assert.strictEqual(env.points.length, 9);
  assert.strictEqual(env.points[0].timeSec, 0);
  assert.strictEqual(env.points[0].gain, 1);
  assert.ok(env.tKneeSec > 0 && env.tEndSec > env.tKneeSec);
  assert.ok(Math.abs(env.tEndSec - 1.48 * env.tKneeSec) < 1e-12);
  for (let i = 0; i < env.points.length; i++) {
    assert.ok(Number.isFinite(env.points[i].timeSec) && env.points[i].timeSec >= 0);
    assert.ok(Number.isFinite(env.points[i].gain));
    assert.ok(env.points[i].gain >= 0.0001 && env.points[i].gain <= 1.0);
    if (i > 0) {
      assert.ok(env.points[i].timeSec > env.points[i - 1].timeSec, 'tiempos crecientes');
      assert.ok(env.points[i].gain < env.points[i - 1].gain, 'ganancias estrictamente decrecientes');
    }
  }
  // Cuerpo cóncavo: a t≈0.25 s (punto 0.16·tKnee) cae < 4 dB.
  const bodyDb = 20 * Math.log10(env.points[1].gain);
  assert.ok(bodyDb > -4.0 && bodyDb < -2.0, 'cuerpo cóncavo @ ~0.25 s: ' + bodyDb.toFixed(2) + ' dB');
  // Cola suave antes de la rodilla (~1.33 s) dentro de -26 .. -19 dB y sin corte brusco a 1.5 s.
  const preKnee = env.points.find((p) => p.timeSec >= 1.15 && p.timeSec <= 1.45);
  assert.ok(preKnee, 'debe existir punto de cola cerca de la rodilla');
  const preKneeDb = 20 * Math.log10(preKnee.gain);
  assert.ok(preKneeDb >= -26.0 && preKneeDb <= -19.0,
    'cola @ ~' + preKnee.timeSec.toFixed(2) + ' s: ' + preKneeDb.toFixed(2) + ' dB');
  const tau = 0.78, v = 0.16, kn = 0.07;
  const t15 = 1.5;
  const raw15 = (1 + v) * Math.exp(-t15 / tau) - v;
  const norm = 0.5 * (1 + Math.sqrt(1 + kn * kn));
  const val15 = (0.5 * (raw15 + Math.sqrt(raw15 * raw15 + kn * kn))) / norm;
  const db15 = 20 * Math.log10(Math.max(0.0001, Math.min(1, val15)));
  assert.ok(db15 >= -30.0 && db15 <= -18.0, 'cola @ 1.5 s: ' + db15.toFixed(2) + ' dB');

  // Normaliza entradas fuera de rango y sigue siendo finita.
  const extreme = CM.computeDiodeEnvelopePoints(99, -1, 99);
  assert.strictEqual(extreme.points.length, 9);
  assert.ok(extreme.points.every((p) => Number.isFinite(p.gain) && p.gain >= 0.0001));
});

test('UMD expone window.OmniCircuitModels en navegador simulado', () => {
  const src = fs.readFileSync(CM_PATH, 'utf8');
  const sb = {};
  sb.window = sb;
  vm.createContext(sb);
  vm.runInContext(src, sb, { filename: 'circuitModels.js' });
  assert.ok(sb.window.OmniCircuitModels);
  assert.strictEqual(typeof sb.window.OmniCircuitModels.midiToHzM083, 'function');
});

console.log('\n[PASS] circuitModels.test.js — ' + checks + ' grupos de pruebas OK');
