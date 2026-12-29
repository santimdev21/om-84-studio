/*!
 * OM-84 Studio — Modelos Matemáticos de Doble Circuito Exacto (T8.1)
 *
 * Implementa las funciones de transferencia bilineales exactas, divisores
 * digitales (SGS M083 TOG y Mitsubishi M5L8253P) y constantes R, L, C
 * extraídas directamente de los dos esquemáticos oficiales de Suzuki:
 *   1. OM-84 ("System Two", 1984)
 *   2. OM-27 (1981)
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniCircuitModels = CircuitModels
 *   - Node.js:   module.exports = CircuitModels
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniCircuitModels = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TWO_PI = 2.0 * Math.PI;

  var PROFILES = Object.freeze(['om84', 'om27']);
  var TUNING_MODES = Object.freeze(['studio440', 'vintage']);

  // Tabla oficial SGS M083 / MK50240 Top Octave Generator (C..B)
  var M083_DIVISORS = Object.freeze([478, 451, 426, 402, 379, 358, 338, 319, 301, 284, 268, 253]);
  var M083_MASTER_CLK_HZ = 478.0 * (261.6255653 * 16.0); // 2,000,912.57 Hz
  var M5L8253P_MASTER_CLK_HZ = 2000000.0;

  // Resistencias exactas de compensación por cuerda del arpa (SonicStrings)
  var OM84_HARP_R_OHMS = Object.freeze([
    33e3, 33e3, 33e3, 33e3,
    24e3, 24e3, 24e3,
    18e3, 18e3, 18e3,
    10e3, 10e3, 10e3,
  ]);
  var OM27_HARP_R_OHMS = Object.freeze([
    33e3, 33e3, 33e3,
    24e3, 24e3, 24e3,
    18e3, 18e3, 18e3,
    10e3, 10e3, 10e3,
  ]);

  var CHORD_GATE_MIN = 55; // G3
  var CHORD_GATE_MAX = 66; // F#4

  // T19.1 — Parámetros físicos medidos de textura eléctrica y envolvente de diodo.
  var HARP_ELECTRIC_SPECS = Object.freeze({
    om84: Object.freeze({
      hissLevelDb: -46.0,
      hissHpHz: 180.0,
      hissLpHz: 4400.0,
      hissLpOrder: 2,
      hissAttackSec: 0.035,
      hissTailTauSec: 1.55,
      thumpFreq1Hz: 105.0,
      thumpFreq2Hz: 175.0,
      thumpFreq2Weight: 0.35,
      thumpRiseSec: 0.004,
      thumpDecaySec: 0.010,
      thumpLevelDb: -20.5,
      crosstalkLevelDb: -120.0,
      imdMinMidi: 128,
      imdLevelDb: -120.0,
      humLevelDb: -48.0,
      vth: 0.16,
      knee: 0.07,
      tauMult: 1.58,
    }),
    om27: Object.freeze({
      hissLevelDb: -52.5,
      hissHpHz: 180.0,
      hissLpHz: 8500.0,
      hissLpOrder: 1,
      hissAttackSec: 0.035,
      hissTailTauSec: 4.0,
      thumpFreq1Hz: 105.0,
      thumpFreq2Hz: 175.0,
      thumpFreq2Weight: 0.35,
      thumpRiseSec: 0.004,
      thumpDecaySec: 0.010,
      thumpLevelDb: -20.5,
      crosstalkLevelDb: -47.5,
      imdMinMidi: 82,
      imdLevelDb: -27.5,
      humLevelDb: -48.0,
      vth: 0.15,
      knee: 0.06,
      tauMult: 2.88,
    }),
  });

  function normalizeProfile(profile) {
    return profile === 'om27' ? 'om27' : 'om84';
  }

  function normalizeTuning(tuning) {
    return tuning === 'vintage' ? 'vintage' : 'studio440';
  }

  function midiToHz12Tet(midi) {
    return 440.0 * Math.pow(2.0, (midi - 69.0) / 12.0);
  }

  function midiToHzM083(midi, centsOffset) {
    var m = Math.round(midi);
    var pc = ((m % 12) + 12) % 12;
    var octave = Math.floor(m / 12) - 1;
    var fTop = M083_MASTER_CLK_HZ / M083_DIVISORS[pc];
    var shift = 8 - octave;
    var f = fTop / Math.pow(2.0, shift);
    var cents = typeof centsOffset === 'number' && Number.isFinite(centsOffset) ? centsOffset : 0;
    if (cents !== 0) {
      f *= Math.pow(2.0, cents / 1200.0);
    }
    return f;
  }

  function midiToHz8253P(midi, centsOffset) {
    // T17.9: el divisor entero se calcula una sola vez en la octava base
    // MIDI 48..59 y se escala por potencias exactas de 2 (error de octava 0.0c).
    var m = Math.round(midi);
    var baseMidi = 48 + (((m - 48) % 12) + 12) % 12;
    var fBaseIdeal = midiToHz12Tet(baseMidi);
    var nDiv = Math.max(2, Math.round(M5L8253P_MASTER_CLK_HZ / (fBaseIdeal * 16.0)));
    var baseF = (M5L8253P_MASTER_CLK_HZ / nDiv) / 16.0;
    var octave = Math.floor((m - 48) / 12);
    var f = baseF * Math.pow(2.0, octave);
    var cents = typeof centsOffset === 'number' && Number.isFinite(centsOffset) ? centsOffset : 0;
    if (cents !== 0) {
      f *= Math.pow(2.0, cents / 1200.0);
    }
    return f;
  }

  function getProfilePitchHz(midi, profile, vintageTuning) {
    var prof = normalizeProfile(profile);
    var tune = normalizeTuning(vintageTuning);
    var cents = 0;
    if (tune === 'vintage') {
      cents = prof === 'om27' ? 5.62 : 2.5;
    }
    return prof === 'om27' ? midiToHzM083(midi, cents) : midiToHz8253P(midi, cents);
  }

  // -------------------------------------------------------------------------
  // Transformada bilineal y filtros IIR exactos (biquad H(z))
  // -------------------------------------------------------------------------

  function bilinearBiquadFromAnalog(bS, aS, fs) {
    var sr = typeof fs === 'number' && Number.isFinite(fs) && fs > 0 ? fs : 44100;
    var b2 = bS[0], b1 = bS[1], b0 = bS[2];
    var a2 = aS[0], a1 = aS[1], a0 = aS[2];
    var k = 2.0 * sr;
    var k2 = k * k;

    var B0 = b2 * k2 + b1 * k + b0;
    var B1 = -2.0 * b2 * k2 + 2.0 * b0;
    var B2 = b2 * k2 - b1 * k + b0;

    var A0 = a2 * k2 + a1 * k + a0;
    var A1 = -2.0 * a2 * k2 + 2.0 * a0;
    var A2 = a2 * k2 - a1 * k + a0;

    return {
      b: [B0 / A0, B1 / A0, B2 / A0],
      a: [1.0, A1 / A0, A2 / A0],
    };
  }

  function prewarpedOmega(fcHz, sr) {
    var fc = typeof fcHz === 'number' && Number.isFinite(fcHz) ? fcHz : 0;
    var capped = Math.min(fc, sr * 0.48);
    return 2.0 * sr * Math.tan(Math.PI * capped / sr);
  }

  function onePoleLowpassCoeffs(fcHz, fs) {
    var sr = typeof fs === 'number' && Number.isFinite(fs) && fs > 0 ? fs : 44100;
    var wc = prewarpedOmega(fcHz, sr);
    var k = 2.0 * sr;
    var a0 = k + wc;
    return {
      b: [wc / a0, wc / a0],
      a: [1.0, (wc - k) / a0],
    };
  }

  function onePoleHighpassCoeffs(fcHz, fs) {
    var sr = typeof fs === 'number' && Number.isFinite(fs) && fs > 0 ? fs : 44100;
    var wc = prewarpedOmega(fcHz, sr);
    var k = 2.0 * sr;
    var a0 = k + wc;
    return {
      b: [k / a0, -k / a0],
      a: [1.0, (wc - k) / a0],
    };
  }

  function butterworth2ndLowpassCoeffs(fcHz, q, fs) {
    var sr = typeof fs === 'number' && Number.isFinite(fs) && fs > 0 ? fs : 44100;
    var wc = prewarpedOmega(fcHz, sr);
    var qVal = typeof q === 'number' && q > 0 ? q : Math.SQRT1_2;
    return bilinearBiquadFromAnalog([0, 0, wc * wc], [1, wc / qVal, wc * wc], sr);
  }

  function evalIirMagnitude(b, a, freqHz, fs) {
    var sr = typeof fs === 'number' && Number.isFinite(fs) && fs > 0 ? fs : 44100;
    var w = TWO_PI * freqHz / sr;
    var numR = 0, numI = 0, denR = 0, denI = 0;
    for (var i = 0; i < b.length; i++) {
      numR += b[i] * Math.cos(i * w);
      numI -= b[i] * Math.sin(i * w);
    }
    for (var j = 0; j < a.length; j++) {
      denR += a[j] * Math.cos(j * w);
      denI -= a[j] * Math.sin(j * w);
    }
    var numMag = Math.sqrt(numR * numR + numI * numI);
    var denMag = Math.sqrt(denR * denR + denI * denI);
    return denMag > 1e-18 ? numMag / denMag : 0;
  }

  function passiveChordNetworkCoeffs(Rs, C1, R1, R2, C2, R3, RL, fs) {
    var ROut = R3 + RL;
    var p = 1.0 + R2 / ROut;
    var q = C2 * R2;
    var g1 = 1.0 / R1;
    var g2 = 1.0 / R2;
    var d0 = g1 * p + g2 * (p - 1.0);
    var d1 = (g1 + g2) * q;

    var a0 = d0;
    var a1 = p * C1 + d1 + Rs * C1 * d0;
    var a2 = q * C1 + Rs * C1 * d1;
    var b1 = C1 * (RL / ROut);
    return bilinearBiquadFromAnalog([0, b1, 0], [a2, a1, a0], fs);
  }

  function passiveBassNetworkCoeffs(RSrc, CLp, ROutSer, RPot, CHp, RHp, fs) {
    var cHp = typeof CHp === 'number' ? CHp : 1e-6;
    var rHp = typeof RHp === 'number' ? RHp : 10e3;
    var RLoad = ROutSer + RPot;
    var RTh = (RSrc * RLoad) / (RSrc + RLoad);
    var dcDiv = RPot / (RSrc + ROutSer + RPot);
    var wcLp = 1.0 / (RTh * CLp);
    var wcHp = 1.0 / (rHp * cHp);
    return bilinearBiquadFromAnalog(
      [0, dcDiv * wcLp, 0],
      [1, wcHp + wcLp, wcHp * wcLp],
      fs
    );
  }

  function computePassiveChordCoeffs(profile, fs) {
    var prof = normalizeProfile(profile);
    if (prof === 'om27') {
      return {
        stages: [
          passiveChordNetworkCoeffs(10e3, 4.7e-9, 10e3, 22e3, 3.3e-9, 47e3, (50e3 * 100e3) / (50e3 + 100e3), fs),
          butterworth2ndLowpassCoeffs(2700.0, 0.5412, fs),
          butterworth2ndLowpassCoeffs(2700.0, 1.3066, fs),
        ],
        makeupGain: 5.8,
        duty: 0.5015,
        attackSec: 0.006,
        releaseSec: 0.045,
      };
    }
    return {
      stages: [
        passiveChordNetworkCoeffs(10e3, 7.5e-9, 10e3, 22e3, 4.7e-9, 10e3, (50e3 * 82e3) / (50e3 + 82e3), fs),
      ],
      makeupGain: 6.0,
      duty: 0.500,
      attackSec: 0.004,
      releaseSec: 0.085,
    };
  }

  function computePassiveBassCoeffs(profile, fs) {
    var prof = normalizeProfile(profile);
    if (prof === 'om27') {
      return {
        stages: [
          passiveBassNetworkCoeffs(6e3 + 47e3, 82e-9, 100e3, (50e3 * 69e3) / (50e3 + 69e3), 1e-6, 10e3, fs),
          onePoleLowpassCoeffs(850.0, fs),
        ],
        makeupGain: 14.5,
        subWeight: 0.5,
        rootWeight: 0.5,
        attackSec: 0.006,
        releaseSec: 0.220,
      };
    }
    return {
      stages: [
        passiveBassNetworkCoeffs(5e3 + 47e3, 82e-9, 82e3, (50e3 * 32e3) / (50e3 + 32e3), 1e-6, 10e3, fs),
      ],
      makeupGain: 10.6,
      subWeight: 0.0,
      rootWeight: 1.0,
      attackSec: 0.009,
      releaseSec: 0.140,
    };
  }

  function computeSoloKeyboardCoeffs(profile, fs) {
    var prof = normalizeProfile(profile);
    if (prof === 'om27') {
      return {
        stages: [
          onePoleHighpassCoeffs(120.0, fs),
          onePoleLowpassCoeffs(900.0, fs),
          onePoleLowpassCoeffs(1350.0, fs),
        ],
        evenRatio: 0.30,
        makeupGain: 1.55,
        attackSec: 0.005,
        releaseSec: 0.045,
      };
    }
    return {
      stages: [
        onePoleHighpassCoeffs(120.0, fs),
        onePoleLowpassCoeffs(1000.0, fs),
        onePoleLowpassCoeffs(1500.0, fs),
      ],
      evenRatio: 0.28,
      makeupGain: 1.55,
      attackSec: 0.004,
      releaseSec: 0.045,
    };
  }

  function computeHarpVoice1Coeffs(fs) {
    // T19.2 — OM-84 Harp Voice 1: esquemático real (V12 verificado).
    // Acoplo 35.8k/0.082uF (HP 54.2 Hz) -> salida abierta 22k||50k/15nF (LP 720)
    // -> polo emisor (LP 2400) -> polo Miller 470pF x11 (LP 3620).
    // 4040 Q10 trapezoidal antifase: LowShelf 1050 @ 0° + LC Peaking 1650 @ 180°
    // + AllPass 920 (fase eléctrica) con 1-polo 12 Hz (~25 ms).
    return {
      stages: [
        onePoleHighpassCoeffs(54.2, fs),
        onePoleLowpassCoeffs(720.0, fs),
        onePoleLowpassCoeffs(2400.0, fs),
        onePoleLowpassCoeffs(3620.0, fs),
      ],
      lowShelfHz: 1050.0,
      q10LowShelfDepthDb: 5.8,
      lcCenterHz: 1650.0,
      lcQ: 1.7,
      lcGainDb: 8.6,
      q10LcGainDepthDb: -3.6,
      allPassCenterHz: 920.0,
      allPassDepthHz: -190.0,
      allPassQ: 0.55,
      q10LpHz: 12.0,
      q10FreqDepthHz: 0,
      q10GainDepthDb: -3.6,
      q10AmpDepth: 0,
      makeupGain: 2.80,
      evenRatio: 0.78,
      fcHighpassHz: 54.2,
      fcLowpassHz: 720.0,
      fcBellCutoffHz: 3620.0,
    };
  }

  function computeHarpVoice2Coeffs(profile, fs) {
    var prof = normalizeProfile(profile);
    // T19.2 — Redes puras sin Q10, esquemáticos reales (V12/V10 verificados):
    //   OM-27: integrador LP 159.15 -> HP 3386.3 -> LP 650 -> LP 4800, diodo 3 zonas.
    //   OM-84 V2: LP 48.23 -> HP 3386.3 -> LP 820 -> LP 3620 -> HP 165 (cálida pura 1984).
    if (prof === 'om27') {
      return {
        stages: [
          onePoleLowpassCoeffs(159.15, fs),
          onePoleHighpassCoeffs(3386.3, fs),
          onePoleLowpassCoeffs(650.0, fs),
          onePoleLowpassCoeffs(4800.0, fs),
        ],
        makeupGain: 61.0,
        evenRatio: 0.92,
        evenRatioZones: Object.freeze({ low: 0.92, mid: 0.68, high: 0.44 }),
        fcIntegratorHz: 159.15,
        fcHighpassHz: 3386.3,
        fcLowpassHz: 650.0,
        fcBellCutoffHz: 4800.0,
      };
    }
    return {
      stages: [
        onePoleLowpassCoeffs(48.23, fs),
        onePoleHighpassCoeffs(3386.3, fs),
        onePoleLowpassCoeffs(820.0, fs),
        onePoleLowpassCoeffs(3620.0, fs),
        onePoleHighpassCoeffs(165.0, fs),
      ],
      makeupGain: 323.0,
      evenRatio: 0.80,
      fcIntegratorHz: 48.23,
      fcHighpassHz: 3386.3,
      fcLowpassHz: 820.0,
      fcBellCutoffHz: 3620.0,
    };
  }

  function computeDiodeEnvelopePoints(tauCap, vth, knee) {
    var tau = (typeof tauCap === 'number' && Number.isFinite(tauCap)) ? tauCap : 0.78;
    var v = (typeof vth === 'number' && Number.isFinite(vth)) ? vth : 0.16;
    var kn = (typeof knee === 'number' && Number.isFinite(knee)) ? knee : 0.07;
    tau = Math.max(0.08, Math.min(6.0, tau));
    v = Math.max(0.02, Math.min(0.5, v));
    kn = Math.max(0.01, Math.min(0.3, kn));
    var tKnee = tau * Math.log((1.0 + v) / v);
    var norm = 0.5 * (1.0 + Math.sqrt(1.0 + kn * kn));
    var fracs = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0, 1.22, 1.48];
    var points = [];
    for (var i = 0; i < fracs.length; i++) {
      var f = fracs[i];
      var td = f * tKnee;
      var raw = (1.0 + v) * Math.exp(-td / tau) - v;
      var val = (0.5 * (raw + Math.sqrt(raw * raw + kn * kn))) / norm;
      if (f > 1.0) val *= Math.exp(-(f - 1.0) * 3.8);
      var gain = Math.max(0.0001, Math.min(1.0, val));
      points.push({ timeSec: td, gain: gain });
    }
    return { points: points, tKneeSec: tKnee, tEndSec: 1.48 * tKnee };
  }

  function getHarpElectricSpec(profile) {
    return HARP_ELECTRIC_SPECS[normalizeProfile(profile)];
  }

  function computeMasterStageCoeffs(profile, fs) {
    var prof = normalizeProfile(profile);
    if (prof === 'om27') {
      return {
        stages: [
          onePoleHighpassCoeffs(16.0, fs),
          onePoleHighpassCoeffs(1.0 / (TWO_PI * 120e3 * 10e-9), fs), // EXT OUTPUT: 132.63 Hz
          onePoleLowpassCoeffs(14500.0, fs),
        ],
        makeupGain: 1.15,
        warmthAmount: 0.044,
        noiseDb: -76.0,
        millerHz: 14500.0,
        extOutHpHz: 1.0 / (TWO_PI * 120e3 * 10e-9),
      };
    }
    return {
      stages: [
        onePoleHighpassCoeffs(18.0, fs),
        onePoleLowpassCoeffs(14000.0, fs),
      ],
      makeupGain: 1.0,
      warmthAmount: 0.036,
      noiseDb: -76.0,
      millerHz: 14000.0,
      extOutHpHz: 18.0,
    };
  }

  // -------------------------------------------------------------------------
  // Utilidades DSP compartidas
  // -------------------------------------------------------------------------

  function foldChordToFixedOctave(midiNotes, lo, hi) {
    var low = typeof lo === 'number' ? lo : CHORD_GATE_MIN;
    var high = typeof hi === 'number' ? hi : CHORD_GATE_MAX;
    var seen = Object.create(null);
    var out = [];
    if (!Array.isArray(midiNotes)) return out;
    for (var i = 0; i < midiNotes.length; i++) {
      var v = Math.round(midiNotes[i]);
      if (!Number.isFinite(v)) continue;
      while (v < low) v += 12;
      while (v > high) v -= 12;
      if (!seen[v]) {
        seen[v] = true;
        out.push(v);
      }
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  function getHarpStringGain(bandIndex, profile) {
    var prof = normalizeProfile(profile);
    var table = prof === 'om27' ? OM27_HARP_R_OHMS : OM84_HARP_R_OHMS;
    var idx = Math.max(0, Math.min(table.length - 1, Math.floor(Number(bandIndex) || 0)));
    return 33e3 / table[idx];
  }

  function mapHarpSustainToTau(sustainSec) {
    var s = typeof sustainSec === 'number' && Number.isFinite(sustainSec) ? sustainSec : 1.8;
    var norm = Math.max(0, Math.min(1, (s - 0.2) / (4.5 - 0.2)));
    // T18.3 — decaimiento RC natural: 0.2s -> 0.16s, 1.8s -> ~0.49s (~1.95s de cola), 4.5s -> 1.25s
    return 0.16 + Math.pow(norm, 1.2) * 1.09;
  }

  function computeCmosSquareFourier(duty, harmonics) {
    var d = typeof duty === 'number' && Number.isFinite(duty) ? Math.max(0.05, Math.min(0.95, duty)) : 0.5;
    var count = typeof harmonics === 'number' && harmonics >= 2 ? Math.floor(harmonics) : 64;
    var real = new Float32Array(count);
    var imag = new Float32Array(count);
    real[0] = 0;
    imag[0] = 0;
    for (var k = 1; k < count; k++) {
      real[k] = 0;
      // En d=0.5 produce la serie impar exacta: 1, 0, -1/3, 0, 1/5, ...
      imag[k] = (1.0 / k) * Math.sin(k * Math.PI * d);
    }
    return { real: real, imag: imag };
  }

  /**
   * T11.2 — Onda física del arpa real: CMOS con puerta/VCA asimétrica de diodo-transistor.
   * Genera armónicos impares 1/k y pares evenRatio/k (default 0.82/k), DC = 0.
   */
  function computeDiodeGatedHarpFourier(evenRatio, harmonics) {
    var ratio = typeof evenRatio === 'number' && Number.isFinite(evenRatio)
      ? Math.max(0, evenRatio)
      : 0.82;
    var count = typeof harmonics === 'number' && harmonics >= 2 ? Math.floor(harmonics) : 64;
    var real = new Float32Array(count);
    var imag = new Float32Array(count);
    real[0] = 0;
    imag[0] = 0;
    for (var k = 1; k < count; k++) {
      real[k] = 0;
      imag[k] = (k % 2 === 1) ? (1.0 / k) : (ratio / k);
    }
    return { real: real, imag: imag };
  }

  function createCmosPeriodicWave(audioCtx, duty, harmonics) {
    if (!audioCtx || typeof audioCtx.createPeriodicWave !== 'function') return null;
    var coeff = computeCmosSquareFourier(duty, harmonics);
    return audioCtx.createPeriodicWave(coeff.real, coeff.imag, { disableNormalization: false });
  }

  function createBjtWarmthCurve(amount, len) {
    var a = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0.032;
    var n = typeof len === 'number' && len >= 64 ? Math.floor(len) : 2048;
    var curve = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (2.0 * i) / (n - 1) - 1.0;
      // INVARIANT: 2.º orden puro (x + a*x^2) sin término cúbico para evitar IMD 5.6 Hz en acordes.
      var y = x + a * (x * x);
      if (y > 1.2) y = 1.2;
      if (y < -1.2) y = -1.2;
      curve[i] = y;
    }
    return curve;
  }

  return {
    PROFILES: PROFILES,
    TUNING_MODES: TUNING_MODES,
    M083_DIVISORS: M083_DIVISORS,
    M083_MASTER_CLK_HZ: M083_MASTER_CLK_HZ,
    M5L8253P_MASTER_CLK_HZ: M5L8253P_MASTER_CLK_HZ,
    OM84_HARP_R_OHMS: OM84_HARP_R_OHMS,
    OM27_HARP_R_OHMS: OM27_HARP_R_OHMS,
    CHORD_GATE_MIN: CHORD_GATE_MIN,
    CHORD_GATE_MAX: CHORD_GATE_MAX,
    HARP_ELECTRIC_SPECS: HARP_ELECTRIC_SPECS,
    normalizeProfile: normalizeProfile,
    normalizeTuning: normalizeTuning,
    midiToHz12Tet: midiToHz12Tet,
    midiToHzM083: midiToHzM083,
    midiToHz8253P: midiToHz8253P,
    getProfilePitchHz: getProfilePitchHz,
    bilinearBiquadFromAnalog: bilinearBiquadFromAnalog,
    onePoleLowpassCoeffs: onePoleLowpassCoeffs,
    onePoleHighpassCoeffs: onePoleHighpassCoeffs,
    butterworth2ndLowpassCoeffs: butterworth2ndLowpassCoeffs,
    evalIirMagnitude: evalIirMagnitude,
    passiveChordNetworkCoeffs: passiveChordNetworkCoeffs,
    passiveBassNetworkCoeffs: passiveBassNetworkCoeffs,
    computePassiveChordCoeffs: computePassiveChordCoeffs,
    computePassiveBassCoeffs: computePassiveBassCoeffs,
    computeSoloKeyboardCoeffs: computeSoloKeyboardCoeffs,
    computeHarpVoice1Coeffs: computeHarpVoice1Coeffs,
    computeHarpVoice2Coeffs: computeHarpVoice2Coeffs,
    computeDiodeEnvelopePoints: computeDiodeEnvelopePoints,
    getHarpElectricSpec: getHarpElectricSpec,
    computeMasterStageCoeffs: computeMasterStageCoeffs,
    foldChordToFixedOctave: foldChordToFixedOctave,
    getHarpStringGain: getHarpStringGain,
    mapHarpSustainToTau: mapHarpSustainToTau,
    computeCmosSquareFourier: computeCmosSquareFourier,
    computeDiodeGatedHarpFourier: computeDiodeGatedHarpFourier,
    createCmosPeriodicWave: createCmosPeriodicWave,
    createBjtWarmthCurve: createBjtWarmthCurve,
  };
});
