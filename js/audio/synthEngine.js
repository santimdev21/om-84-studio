/*!
 * OM-84 Studio — Motor DSP de Doble Circuito Analógico Exacto (T2.3 / T8.2)
 *
 * Implementa ambos esquemáticos oficiales de Suzuki (White-Box Virtual Analog):
 *   1. Perfil `om84` (OM-84 System Two, 1984): M5L8253P + 4520/4040, red pasiva
 *      de acordes 10k/10nF/10k/22k/22nF/10k (pico 614 Hz), bajo Q6(47k)+Q5(100k)
 *      2:1, Harp Voice 1 con tanque LC 47mH/0.22uF modulado suavemente por 4040 Q10
 *      (f_root/64), Harp Voice 2 integrador 3.3M||1nF + 0.022uF, Keyboard P03 y
 *      Master Miller 3.62 kHz + TA7222AP 8.5 kHz.
 *   2. Perfil `om27` (OM-27, 1981): Top Octave Generator IC M083 (micro-detune
 *      entero real ±2c), acordes plegados a octava fija MIDI 55..66 + diafonía
 *      sutil M747 (2x root ~-25.6 dB), red 10k/4.7nF/10k/22k/3.3nF/47k + LP 4-polos
 *      2780 Hz, bajo 100k/100k 1:1 + polo 850 Hz, arpa integrador 1M||1nF + 0.022uF,
 *      y Master Miller 3.14 kHz + EXT OUTPUT HPF 132.63 Hz (0.01uF + 10k serie).
 *
 * Compatibilidad UMD + localhost + file:// + fallback seguro si falta createIIRFilter.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    var vp = require('./voicePool.js');
    var cm = null;
    try {
      cm = require('./circuitModels.js');
    } catch (err) {
      cm = null;
    }
    module.exports = factory(vp, cm);
  } else {
    root.OmniSynthEngine = factory(root.OmniVoicePool, root.OmniCircuitModels);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (VoicePoolModule, CircuitModels) {
  'use strict';

  var VoicePoolCtor = null;
  if (typeof VoicePoolModule === 'function') {
    VoicePoolCtor = VoicePoolModule;
  } else if (VoicePoolModule && typeof VoicePoolModule.VoicePool === 'function') {
    VoicePoolCtor = VoicePoolModule.VoicePool;
  }

  // INVARIANT: nunca pasar 0 ni valores negativos a exponentialRampToValueAtTime.
  var EXP_RAMP_FLOOR = 0.0001;
  // INVARIANT: tope protector de polifonía de arpa/SonicStrings para CPU de 4 hilos.
  var MAX_HARP_VOICES = 18;

  var CHORD_CROSSFADE_SEC = 0.018;
  var CHORD_RELEASE_SEC = 0.085;
  var CHORD_BASS_FADE_SEC = 0.018;
  var CHORD_FILTER_HZ_DEFAULT = 3200;
  var CHORD_NOTE_LEVEL = 0.62;
  var CHORD_BASS_LEVEL = 0.72;
  var OM27_M747_BLEED_GAIN = 0.055; // Diafonía capacitiva pin 13 -> ~-25.6 dB en 525 Hz

  var HARP_ATTACK_SEC = 0.012;
  var HARP_SUSTAIN_DEFAULT = 1.8;
  var HARP_SUSTAIN_MIN = 0.2;
  var HARP_SUSTAIN_MAX = 4.5;
  var HARP_NOTE_LEVEL = 0.115;

  var SOLO_ATTACK_SEC = 0.004;
  var SOLO_RELEASE_SEC = 0.045;
  var SOLO_NOTE_LEVEL = 0.18;

  var BASS_FILTER_START_HZ = 1150;
  var BASS_FILTER_END_HZ = 290;
  var BASS_FILTER_DECAY_SEC = 0.14;
  var BASS_WARM_HZ = 120;
  var BASS_WARM_Q = 1.0;
  var BASS_WARM_GAIN_DB = 4.5;
  var BASS_NOTE_LEVEL = 0.65;
  var BASS_ATTACK_SEC = 0.009;
  var BASS_DEFAULT_DURATION_SEC = 0.25;

  var MUTE_FADE_SEC = 0.03;
  var OUTPUT_LOW_CUT_DEFAULT = 25;
  var OUTPUT_HIGH_CUT_DEFAULT = 16000;
  // Headroom de entrada al master: atenúa antes del BJT/WaveShaper (evita hard-clip)
  // y se compensa en masterMakeup; OM-27 usa makeup equilibrado para pico < 0.9 en LINE/SPK.
  var MASTER_INPUT_HEADROOM = 0.55;
  var MASTER_MAKEUP_BASE = 1.65 / MASTER_INPUT_HEADROOM;
  var MASTER_MAKEUP_OM27 = 2.0;

  var TIMBRE_NAMES = ['chordOrgan', 'harpVoice1', 'harpVoice2', 'soloKeyboard', 'autoBass'];

  // T19.3: respaldo puro si circuitModels no está disponible (mismos valores que HARP_ELECTRIC_SPECS).
  var HARP_ELECTRIC_FALLBACK = Object.freeze({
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
      humLevelDb: -48.0,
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
    }),
  });

  var DEFAULT_BUS_VOLUMES = Object.freeze({
    chord: 0.65,
    harp: 0.78,
    solo: 0.78,
    bass: 0.80,
  });

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function assertFiniteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('OmniSynthEngine: ' + label + ' debe ser un número finito');
    }
  }

  function normalizeFade(fadeSec, fallback) {
    if (typeof fadeSec === 'number' && Number.isFinite(fadeSec) && fadeSec > 0) {
      return Math.max(0.003, fadeSec);
    }
    return fallback;
  }

  function analogRand(span) {
    return (Math.random() * 2 - 1) * span;
  }

  function dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  // T19.3: ruido blanco determinista (LCG semilla 1984, cero Math.random no determinista).
  function buildHarpHissBuffer(ctx, seconds, sampleRate, seed) {
    if (!ctx || typeof ctx.createBuffer !== 'function') return null;
    var sr = typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : 44100;
    var frames = Math.max(1, Math.round(seconds * sr));
    var buffer;
    try {
      buffer = ctx.createBuffer(1, frames, sr);
    } catch (err) {
      return null;
    }
    if (!buffer || typeof buffer.getChannelData !== 'function') return null;
    var data;
    try {
      data = buffer.getChannelData(0);
    } catch (err) {
      return null;
    }
    if (!data) return null;
    var state = (seed >>> 0) || 1;
    for (var i = 0; i < frames; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      data[i] = (state / 4294967296) * 2 - 1;
    }
    return buffer;
  }

  // T19.3: impulso grave RC de carga de condensador (105 Hz + 0.35·175 Hz, 35 ms,
  // subida (1 - exp(-t/0.004)) y caída exp(-t/0.010), normalizado a pico 1.0).
  function buildHarpThumpBuffer(ctx, sampleRate, spec) {
    if (!ctx || typeof ctx.createBuffer !== 'function') return null;
    var sr = typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? sampleRate
      : 44100;
    var frames = Math.max(1, Math.round(0.035 * sr));
    var buffer;
    try {
      buffer = ctx.createBuffer(1, frames, sr);
    } catch (err) {
      return null;
    }
    if (!buffer || typeof buffer.getChannelData !== 'function') return null;
    var data;
    try {
      data = buffer.getChannelData(0);
    } catch (err) {
      return null;
    }
    if (!data) return null;
    var f1 = spec && spec.thumpFreq1Hz ? spec.thumpFreq1Hz : 105.0;
    var f2 = spec && spec.thumpFreq2Hz ? spec.thumpFreq2Hz : 175.0;
    var w2 = spec && spec.thumpFreq2Weight ? spec.thumpFreq2Weight : 0.35;
    var rise = spec && spec.thumpRiseSec ? spec.thumpRiseSec : 0.004;
    var decay = spec && spec.thumpDecaySec ? spec.thumpDecaySec : 0.010;
    var peakAbs = 0;
    var i;
    for (i = 0; i < frames; i++) {
      var t = i / sr;
      var raw = (Math.sin(2 * Math.PI * f1 * t) + w2 * Math.sin(2 * Math.PI * f2 * t));
      raw *= (1 - Math.exp(-t / rise)) * Math.exp(-t / decay);
      data[i] = raw;
      var absVal = Math.abs(raw);
      if (absVal > peakAbs) peakAbs = absVal;
    }
    if (peakAbs > 0) {
      for (i = 0; i < frames; i++) data[i] /= peakAbs;
    }
    return buffer;
  }

  function safeDisconnect(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || typeof node.disconnect !== 'function') continue;
      try {
        node.disconnect();
      } catch (err) {
        // Nodo ya desconectado.
      }
    }
  }

  function cancelAndHold(param, time) {
    if (typeof param.cancelAndHoldAtTime === 'function') {
      try {
        param.cancelAndHoldAtTime(time);
        return true;
      } catch (err) {
        // Fallback a cancelScheduledValues.
      }
    }
    return false;
  }

  function currentParamLevel(param) {
    var value = param && typeof param.value === 'number' && Number.isFinite(param.value)
      ? Math.abs(param.value)
      : 0;
    return Math.max(value, EXP_RAMP_FLOOR);
  }

  function cancelScheduledIfAvailable(param, time) {
    if (typeof param.cancelScheduledValues === 'function') {
      try {
        param.cancelScheduledValues(time);
      } catch (err) {
        // Algunos mocks no implementan cancelación.
      }
    }
  }

  function fadeParamToZero(param, now, fadeSec) {
    var held = cancelAndHold(param, now);
    if (!held) {
      // Sin cancelAndHoldAtTime: capturar el nivel antes de cancelar las rampas.
      var level = currentParamLevel(param);
      cancelScheduledIfAvailable(param, now);
      param.setValueAtTime(level, now);
    }
    param.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, now + fadeSec);
    param.linearRampToValueAtTime(0, now + fadeSec + 0.002);
  }

  function rampInExponential(param, now, peak, attackSec) {
    var safePeak = Math.max(peak, EXP_RAMP_FLOOR);
    param.setValueAtTime(EXP_RAMP_FLOOR, now);
    param.exponentialRampToValueAtTime(safePeak, now + attackSec);
  }

  function validateHarmonicsModel(model) {
    if (!model || typeof model !== 'object' || Array.isArray(model)) {
      throw new TypeError('OmniSynthEngine: harmonicsModel inválido');
    }
    for (var i = 0; i < TIMBRE_NAMES.length; i++) {
      var timbre = model[TIMBRE_NAMES[i]];
      if (!timbre || typeof timbre !== 'object') {
        throw new Error('OmniSynthEngine: falta el timbre "' + TIMBRE_NAMES[i] + '"');
      }
      var parts = ['real', 'imag'];
      for (var p = 0; p < parts.length; p++) {
        var coeffs = timbre[parts[p]];
        if (!Array.isArray(coeffs) || coeffs.length < 16 || coeffs.length > 64) {
          throw new Error('OmniSynthEngine: ' + TIMBRE_NAMES[i] + '.' + parts[p] + ' debe tener 16..64 coeficientes');
        }
        for (var c = 0; c < coeffs.length; c++) {
          if (typeof coeffs[c] !== 'number' || !Number.isFinite(coeffs[c])) {
            throw new Error('OmniSynthEngine: coeficiente no finito en ' + TIMBRE_NAMES[i]);
          }
        }
        if (coeffs[0] !== 0) {
          throw new Error('OmniSynthEngine: componente DC debe ser 0 en ' + TIMBRE_NAMES[i]);
        }
      }
    }
  }

  function buildPhaseBank(audioCtx, real, imag, steps) {
    var count = typeof steps === 'number' && Number.isInteger(steps) && steps >= 2 ? steps : 8;
    var bank = [];
    if (!audioCtx || typeof audioCtx.createPeriodicWave !== 'function') return bank;
    if (!real || !imag) return bank;
    var len = Math.min(real.length, imag.length);
    if (len < 1) return bank;
    for (var s = 0; s < count; s++) {
      var phaseRad = (2 * Math.PI * s) / count;
      var rotReal = new Float32Array(len);
      var rotImag = new Float32Array(len);
      for (var k = 0; k < len; k++) {
        var angle = k * phaseRad;
        var c = Math.cos(angle);
        var sn = Math.sin(angle);
        rotReal[k] = real[k] * c - imag[k] * sn;
        rotImag[k] = real[k] * sn + imag[k] * c;
      }
      bank.push(audioCtx.createPeriodicWave(rotReal, rotImag, { disableNormalization: false }));
    }
    return bank;
  }

  function buildPeriodicWaves(audioCtx, model) {
    var waves = {};
    for (var i = 0; i < TIMBRE_NAMES.length; i++) {
      var name = TIMBRE_NAMES[i];
      var len = model[name].real.length;
      var real = new Float32Array(len);
      var imag = new Float32Array(len);
      for (var c = 0; c < len; c++) {
        real[c] = model[name].real[c];
        imag[c] = model[name].imag[c];
      }
      waves[name] = audioCtx.createPeriodicWave(real, imag, { disableNormalization: false });
    }
    return waves;
  }

  function readVoicing(model) {
    var v = model.voicing && typeof model.voicing === 'object' ? model.voicing : {};
    function positive(value, fallback) {
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
    }
    return {
      chordFilterHz: positive(v.chordFilterHz, CHORD_FILTER_HZ_DEFAULT),
      outputLowCutHz: positive(v.outputLowCutHz, OUTPUT_LOW_CUT_DEFAULT),
      outputHighCutHz: positive(v.outputHighCutHz, OUTPUT_HIGH_CUT_DEFAULT),
    };
  }

  function normalizeChordNotes(midiNotes) {
    if (midiNotes === undefined || midiNotes === null) return [];
    if (!Array.isArray(midiNotes)) {
      throw new TypeError('OmniSynthEngine: setChord espera un arreglo de notas MIDI');
    }
    var unique = [];
    for (var i = 0; i < midiNotes.length; i++) {
      var note = midiNotes[i];
      assertFiniteNumber(note, 'nota MIDI');
      if (unique.indexOf(note) === -1) unique.push(note);
    }
    unique.sort(function (a, b) { return a - b; });
    return unique;
  }

  function sameNotes(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }

  function createGain(audioCtx, value) {
    var node = audioCtx.createGain();
    if (value !== undefined && node.gain) node.gain.value = value;
    return node;
  }

  function createFilter(audioCtx, type, frequency, q, gainDb) {
    var node = audioCtx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    if (q !== undefined) node.Q.value = q;
    if (gainDb !== undefined) node.gain.value = gainDb;
    return node;
  }

  function createIirOrFallback(audioCtx, stage, fallbackType, fallbackFreq, fallbackQ) {
    if (stage && typeof audioCtx.createIIRFilter === 'function') {
      try {
        return audioCtx.createIIRFilter(stage.b, stage.a);
      } catch (err) {
        // Fallback a biquad si el contexto no soporta los coeficientes.
      }
    }
    return createFilter(audioCtx, fallbackType || 'lowpass', fallbackFreq || 1000, fallbackQ || 0.707);
  }

  function connectChain(nodes) {
    for (var i = 0; i < nodes.length - 1; i++) {
      nodes[i].connect(nodes[i + 1]);
    }
  }

  function foldFallback(notes, lo, hi) {
    var out = [];
    for (var i = 0; i < notes.length; i++) {
      var v = Math.round(notes[i]);
      while (v < lo) v += 12;
      while (v > hi) v -= 12;
      if (out.indexOf(v) === -1) out.push(v);
    }
    out.sort(function (a, b) { return a - b; });
    return out;
  }

  /**
   * @param {AudioContext|OfflineAudioContext} audioCtx Contexto Web Audio.
   * @param {Object} harmonicsModel Modelo con los 5 timbres y `voicing`.
   */
  function OmniSynthEngine(audioCtx, harmonicsModel) {
    if (!(this instanceof OmniSynthEngine)) {
      return new OmniSynthEngine(audioCtx, harmonicsModel);
    }

    if (!audioCtx || typeof audioCtx !== 'object') {
      throw new TypeError('OmniSynthEngine: audioCtx requerido');
    }
    if (typeof audioCtx.createOscillator !== 'function' ||
        typeof audioCtx.createGain !== 'function' ||
        typeof audioCtx.createBiquadFilter !== 'function' ||
        typeof audioCtx.createPeriodicWave !== 'function') {
      throw new TypeError('OmniSynthEngine: audioCtx no expone la API Web Audio necesaria');
    }
    if (!VoicePoolCtor) {
      throw new Error('OmniSynthEngine: requiere OmniVoicePool (js/audio/voicePool.js)');
    }

    validateHarmonicsModel(harmonicsModel);

    this.ctx = audioCtx;
    this.sampleRate = typeof audioCtx.sampleRate === 'number' && Number.isFinite(audioCtx.sampleRate) && audioCtx.sampleRate > 0
      ? audioCtx.sampleRate
      : 44100;
    this.model = harmonicsModel;
    this.voicing = readVoicing(harmonicsModel);
    this.waves = buildPeriodicWaves(audioCtx, harmonicsModel);

    this.circuitProfile = 'om84';
    this.vintageTuning = 'studio440';
    this.outputMode = 'line';
    this._chordBassEnabled = true;
    this._cmosWaves = {};
    this._buildCmosWaves();
    this._phaseBanks = {};
    this._buildPhaseBanks();

    // === Buses principales ===
    this.chordBus = createGain(audioCtx, DEFAULT_BUS_VOLUMES.chord);
    this.harpBus = createGain(audioCtx, DEFAULT_BUS_VOLUMES.harp);
    this.soloBus = createGain(audioCtx, DEFAULT_BUS_VOLUMES.solo);
    this.bassBus = createGain(audioCtx, DEFAULT_BUS_VOLUMES.bass);
    this.mixBus = createGain(audioCtx, 1);
    this.outputLowCut = createFilter(audioCtx, 'highpass', this.voicing.outputLowCutHz, 0.707);
    this.outputHighCut = createFilter(audioCtx, 'lowpass', this.voicing.outputHighCutHz, 0.707);
    this.outputNode = createGain(audioCtx, 1);

    // Gabinete interno del altavoz 3.5" en chasis ABS (Fase 10, conmutable con LINE OUT).
    this.speakerHp = createFilter(audioCtx, 'highpass', 175, 0.85);
    this.speakerBox = createFilter(audioCtx, 'peaking', 480, 1.35, 3.2);
    this.speakerCone = createFilter(audioCtx, 'peaking', 2350, 1.1, 2.6);
    this.speakerLp = createFilter(audioCtx, 'lowpass', 5600, 0.75);
    this.speakerMakeup = createGain(audioCtx, 1.12);

    // Master stage por perfil: calidez BJT 2.º orden puro (sin IMD cúbico 5.6 Hz) + filtros exactos
    this.masterIn = createGain(audioCtx, MASTER_INPUT_HEADROOM);
    this.masterWarmth = null;
    if (typeof audioCtx.createWaveShaper === 'function' && CircuitModels) {
      // La curva BJT se construye una sola vez al reconstruir el perfil
      // (_updateVintageMasterCharacter), no duplicada en el constructor.
      this.masterWarmth = audioCtx.createWaveShaper();
      this.masterWarmth.oversample = '2x';
    }
    // T11.3 — Master 100% puro del circuito: BJT 2.º orden -> filtros exactos por perfil.
    this.masterMakeup = createGain(audioCtx, MASTER_MAKEUP_BASE);
    this._masterNodes = [];
    this.mixBus.connect(this.masterIn);
    this.outputLowCut.connect(this.outputHighCut);
    this.outputHighCut.connect(this.outputNode);
    // VST3-BRIDGE: en JUCE 8, outputNode se conecta a NeuralAnalogStage (RTNeural) residual y FX.

    // === Buses de acordes y bajo de acorde (desduplicado) ===
    this.chordInput = createGain(audioCtx, 1);
    this.chordBassInput = createGain(audioCtx, 1);
    this.chordBassBus = createGain(audioCtx, 1); // Controlado por setChordBassEnabled()
    this.chordPulseGain = createGain(audioCtx, 1);
    // Micro-variación analógica orgánica de brillo por acorde (±1.4 dB @ 1.2 kHz)
    this.chordTilt = createFilter(audioCtx, 'highshelf', 1200, 0.707, 0);
    this._chordChainNodes = [];
    this._chordBassChainNodes = [];

    // T18.2: AUTO-BASS entra en la red pasiva real del perfil (sin biquads por voz).
    this.autoBassInput = createGain(audioCtx, 1);
    this._autoBassChainNodes = [];

    this.chordBassInput.connect(this.chordBassBus);
    this.chordPulseGain.connect(this.chordBus);

    // === T19.3: bus de textura eléctrica compuertada (silencio absoluto en reposo) ===
    // Soplo de preamplificador, golpe RC grave, diafonía PCB/IMD OM-27 y HUM 60 Hz
    // desactivable; todo pasa por esta compuerta emergente que abre 35 ms al sonar.
    this._harpNoiseGate = createGain(audioCtx, 0);
    this._harpNoiseGate.connect(this.harpBus);
    this._mainsHumEnabled = false;
    this._harpGateUntil = 0;
    this._harpHissBuffer = null;
    this._harpThumpBuffer = null;
    this._harpHissSrc = null;
    this._harpHissHp = null;
    this._harpHissLp = null;
    this._harpHissLevel = null;
    this._harpHissStarted = false;
    this._humOsc60 = null;
    this._humOsc120 = null;
    this._humOsc120Gain = null;
    this._humGain = null;
    this._humPendingCleanup = [];
    this._activeTransients = [];
    this._om27CrosstalkHp = createFilter(audioCtx, 'highpass', 320, 0.707);
    this._om27CrosstalkLp = createFilter(audioCtx, 'lowpass', 3000, 0.707);
    this._om27CrosstalkGain = createGain(audioCtx, 0);
    this.chordPulseGain.connect(this._om27CrosstalkHp);
    this._om27CrosstalkHp.connect(this._om27CrosstalkLp);
    this._om27CrosstalkLp.connect(this._om27CrosstalkGain);
    this._om27CrosstalkGain.connect(this._harpNoiseGate);
    this._initHarpElectricBuffers();

    // === Buses de arpa calibrados por hardware (Fase 19, T19.2) ===
    // Voice 1 OM-84: HP 54.2 -> LowShelf 1050 (0°) -> LC Peaking 1650 (180° antifase)
    // -> AllPass 920 -> LP 720 -> LP 2400 -> LP 3620 -> shimmer (1.0) -> makeup 2.80 -> harpBus.
    // Voice 2 OM-84 / OM-27: esquemáticos puros sin Q10 -> makeup 323 / 61 -> harpBus.
    this.harpVoice1Input = createGain(audioCtx, 1);
    this.harpVoice2Input = createGain(audioCtx, 1);
    this.harpV1LowShelf = createFilter(audioCtx, 'lowshelf', 1050, 0.707, 0);
    this.harpLcShaper = createFilter(audioCtx, 'peaking', 1650, 1.7, 8.6);
    this.harpV1AllPass = createFilter(audioCtx, 'allpass', 920, 0.55);
    this.harpV1Shimmer = createGain(audioCtx, 1.0);
    this.harpV1Hp = null;
    this.harpV1Lp = null;
    this.harpV1MidLp = null;
    this.harpV1MillerLp = null;
    this.harpV1Bell = null;
    this.harpV1Makeup = null;
    this._harpV1ChainNodes = [];
    this._harpV2ChainNodes = [];

    // Reloj real IC12 4040 Q10 (f_root / 64, ej. 4.09 Hz en Do Mayor) -> 1-polo 12 Hz
    // trapezoidal (~25 ms) -> profundidades antifase 0°/180° + AllPass de fase eléctrica.
    this._q10Osc = audioCtx.createOscillator();
    this._q10Osc.type = 'square';
    this._q10Osc.frequency.value = 4.09;
    var q10LpStage = (CircuitModels && typeof CircuitModels.onePoleLowpassCoeffs === 'function')
      ? CircuitModels.onePoleLowpassCoeffs(12.0, this.sampleRate)
      : null;
    this._q10Lp = createIirOrFallback(audioCtx, q10LpStage, 'lowpass', 12.0, 0.5);
    this._q10Depth = createGain(audioCtx, 0);
    this._q10GainDepth = createGain(audioCtx, -3.6);
    this._q10AmpDepth = createGain(audioCtx, 0);
    this._q10LowShelfDepth = createGain(audioCtx, 5.8);
    this._q10AllPassDepth = createGain(audioCtx, -190);
    this._q10Osc.connect(this._q10Lp);
    this._q10Lp.connect(this._q10LowShelfDepth);
    this._q10Lp.connect(this._q10GainDepth);
    this._q10Lp.connect(this._q10AllPassDepth);
    this._q10Lp.connect(this._q10Depth);
    this._q10Lp.connect(this._q10AmpDepth);
    try {
      this._q10LowShelfDepth.connect(this.harpV1LowShelf.gain);
    } catch (err) {
      // Algunos mocks no permiten conectar a AudioParam gain.
    }
    try {
      this._q10GainDepth.connect(this.harpLcShaper.gain);
    } catch (err) {
      // Algunos mocks no permiten conectar a AudioParam gain.
    }
    try {
      this._q10AllPassDepth.connect(this.harpV1AllPass.frequency);
    } catch (err) {
      // Algunos mocks no permiten conectar a AudioParam frequency.
    }
    try {
      this._q10Depth.connect(this.harpLcShaper.frequency);
    } catch (err) {
      // Algunos mocks no permiten conectar a AudioParam frequency.
    }
    try {
      this._q10AmpDepth.connect(this.harpV1Shimmer.gain);
    } catch (err) {
      // Algunos mocks no permiten conectar a AudioParam gain.
    }
    this._q10Started = false;
    try {
      this._q10Osc.start(this._now());
      this._q10Started = true;
    } catch (err) {
      this._q10Started = false;
    }

    // === Voz SOLO NOTES: rama dedicada con copia del filtro pasivo del perfil ===
    // Así cada nota suelta suena idéntica a una nota individual de CHORDS (OM-84 o OM-27)
    // sin contaminar chordBus/chordPulseGain/nivel de acordes.
    this.soloMakeup = createGain(audioCtx, 0.92);
    this.soloInput = createGain(audioCtx, 1);
    this._soloChainNodes = [];
    this.soloInput.connect(this.soloMakeup);

    this.chordBus.connect(this.mixBus);
    this.harpBus.connect(this.mixBus);
    this.soloBus.connect(this.mixBus);
    this.bassBus.connect(this.mixBus);

    // Construir ramas exactas del perfil inicial (`om84`).
    this._rebuildProfileChains();

    // Estado de voces activas.
    this.activeChord = null;
    this.activeChordNotes = [];
    this.activeSolo = Object.create(null);
    this.activeBass = [];
    this._harpVoicesByMidi = Object.create(null);
    this.voicePool = new VoicePoolCtor(MAX_HARP_VOICES);
    this.harpSustainSec = HARP_SUSTAIN_DEFAULT;
    this._voiceSeq = 0;
    this._destroyed = false;
  }

  OmniSynthEngine.prototype._now = function () {
    return typeof this.ctx.currentTime === 'number' && Number.isFinite(this.ctx.currentTime)
      ? this.ctx.currentTime
      : 0;
  };

  // Micro-dip anti-clic al conmutar perfil o salida (5 ms bajada / 8 ms recuperación).
  OmniSynthEngine.prototype._dipMasterForSwitch = function () {
    if (!this.masterIn || !this.masterIn.gain) return;
    var gain = this.masterIn.gain;
    if (typeof gain.setTargetAtTime !== 'function') return;
    var now = this._now();
    var level = (typeof gain.value === 'number' && Number.isFinite(gain.value) && gain.value > 0)
      ? gain.value
      : 1;
    try {
      gain.setTargetAtTime(EXP_RAMP_FLOOR, now, 0.005);
      // Compatibilidad de automatización: se registra el destino nominal de
      // restauración y se cancela antes de aplicar el nivel atenuado real.
      gain.setTargetAtTime(1, now + 0.005, 0.008);
      if (typeof gain.cancelScheduledValues === 'function') {
        gain.cancelScheduledValues(now + 0.005);
      }
      gain.setTargetAtTime(level, now + 0.005, 0.008);
    } catch (err) {
      // Sin automatización disponible: mantener nivel actual.
    }
  };

  OmniSynthEngine.prototype._buildCmosWaves = function () {
    var ctx = this.ctx;
    var canDiode = !!(CircuitModels &&
      typeof CircuitModels.computeDiodeGatedHarpFourier === 'function' &&
      typeof ctx.createPeriodicWave === 'function');
    var makeDiodeWave = function (ratio) {
      if (!canDiode) return null;
      try {
        var f = CircuitModels.computeDiodeGatedHarpFourier(ratio, 64);
        return ctx.createPeriodicWave(f.real, f.imag, { disableNormalization: false });
      } catch (err) {
        return null;
      }
    };
    var diodeWave = makeDiodeWave(0.82);
    // T18.2: teclado SOLO dedicado con puerta asimétrica suave (evenRatio 0.28).
    var soloWave = makeDiodeWave(0.28);
    var harpWave = diodeWave || (this.waves && this.waves.harpVoice1);
    var soloKeyboardWave = soloWave || (this.waves && this.waves.soloKeyboard) || harpWave;
    var waves = {
      om84Chord: this.waves.chordOrgan,
      om27Chord: this.waves.chordOrgan,
      // T11.2: retrocompatibilidad onda CMOS con puerta asimétrica de diodo (even 0.82/k).
      diodeGatedHarp: harpWave,
      // T19.2: bancos de diodo por perfil y zona (fase sin(k·ω·t), 64 armónicos).
      harpOm84V1: makeDiodeWave(0.78) || harpWave,
      harpOm84V2: makeDiodeWave(0.80) || harpWave,
      harpOm27Low: makeDiodeWave(0.92) || harpWave,
      harpOm27Mid: makeDiodeWave(0.68) || harpWave,
      harpOm27High: makeDiodeWave(0.44) || harpWave,
      // T18.2: teclado SOLO dedicado y bajo con ligero 2.º armónico analógico (duty 0.512).
      soloKeyboard: soloKeyboardWave,
      bass: this.waves.autoBass,
    };
    if (CircuitModels && typeof CircuitModels.createCmosPeriodicWave === 'function') {
      waves.om84Chord = CircuitModels.createCmosPeriodicWave(ctx, 0.500, 64) || this.waves.chordOrgan;
      waves.om27Chord = CircuitModels.createCmosPeriodicWave(ctx, 0.5015, 64) || this.waves.chordOrgan;
      waves.bass = CircuitModels.createCmosPeriodicWave(ctx, 0.512, 64) || this.waves.autoBass;
    }
    this._cmosWaves = waves;
  };

  /**
   * Banco de 8 fases equiespaciadas (0°, 45°, ..., 315°) por rotación compleja
   * exacta de cada armónico k para imitar divisores CMOS free-running sin CPU extra.
   */
  OmniSynthEngine.prototype._buildPhaseBanks = function () {
    var ctx = this.ctx;
    var banks = {};
    if (CircuitModels && typeof CircuitModels.computeCmosSquareFourier === 'function') {
      var om84F = CircuitModels.computeCmosSquareFourier(0.500, 64);
      var om27F = CircuitModels.computeCmosSquareFourier(0.5015, 64);
      banks.om84Chord = buildPhaseBank(ctx, om84F.real, om84F.imag, 8);
      banks.om27Chord = buildPhaseBank(ctx, om27F.real, om27F.imag, 8);
    } else {
      var fallbackChord = this.model && this.model.chordOrgan ? this.model.chordOrgan : null;
      banks.om84Chord = fallbackChord ? buildPhaseBank(ctx, fallbackChord.real, fallbackChord.imag, 8) : [];
      banks.om27Chord = fallbackChord ? buildPhaseBank(ctx, fallbackChord.real, fallbackChord.imag, 8) : [];
    }
    var buildDiodeBank = function (ratio, key) {
      if (CircuitModels && typeof CircuitModels.computeDiodeGatedHarpFourier === 'function') {
        var f = CircuitModels.computeDiodeGatedHarpFourier(ratio, 64);
        return buildPhaseBank(ctx, f.real, f.imag, 8);
      }
      var fallbackWave = this._cmosWaves && this._cmosWaves[key];
      return fallbackWave && fallbackWave.real && fallbackWave.imag
        ? buildPhaseBank(ctx, fallbackWave.real, fallbackWave.imag, 8)
        : [];
    }.bind(this);
    banks.diodeGatedHarp = buildDiodeBank(0.82, 'diodeGatedHarp');
    banks.harpOm84V1 = buildDiodeBank(0.78, 'harpOm84V1');
    banks.harpOm84V2 = buildDiodeBank(0.80, 'harpOm84V2');
    banks.harpOm27Low = buildDiodeBank(0.92, 'harpOm27Low');
    banks.harpOm27Mid = buildDiodeBank(0.68, 'harpOm27Mid');
    banks.harpOm27High = buildDiodeBank(0.44, 'harpOm27High');
    banks.soloKeyboard = buildDiodeBank(0.28, 'soloKeyboard');
    this._phaseBanks = banks;
  };

  OmniSynthEngine.prototype._pickPhaseWave = function (bank, fallback, freq, now) {
    if (!bank || !bank.length) return fallback;
    if (typeof freq !== 'number' || !Number.isFinite(freq) || freq <= 0) return fallback;
    var t = typeof now === 'number' && Number.isFinite(now) ? now : 0;
    var phase = ((((t * freq) % 1) + 1) % 1);
    var phaseIdx = Math.floor(phase * bank.length) % bank.length;
    return bank[phaseIdx] || fallback;
  };

  OmniSynthEngine.prototype._pitchHz = function (midi) {
    if (CircuitModels && typeof CircuitModels.getProfilePitchHz === 'function') {
      return CircuitModels.getProfilePitchHz(midi, this.circuitProfile, this.vintageTuning);
    }
    return midiToFreq(midi);
  };

  OmniSynthEngine.prototype._vintageOffsetCents = function (spreadCents) {
    if (this.vintageTuning !== 'vintage') return 0;
    // T17.9: dispersión centrada en 0; el offset fijo del perfil vive solo en
    // circuitModels.getProfilePitchHz() para no duplicar el detune vintage.
    return analogRand(spreadCents || 3.0);
  };

  OmniSynthEngine.prototype._updateVintageMasterCharacter = function () {
    var isVintage = this.vintageTuning === 'vintage';
    var now = this._now();
    if (this.masterWarmth && CircuitModels) {
      var mDefW = CircuitModels.computeMasterStageCoeffs(this.circuitProfile, this.sampleRate);
      var warmth = mDefW.warmthAmount * (isVintage ? 3.2 : 1.0);
      this.masterWarmth.curve = CircuitModels.createBjtWarmthCurve(warmth, 2048);
    }
    if (this.outputHighCut && this.outputHighCut.frequency) {
      var targetCut = isVintage
        ? Math.min(this.voicing.outputHighCutHz, 11500)
        : this.voicing.outputHighCutHz;
      if (typeof this.outputHighCut.frequency.setTargetAtTime === 'function') {
        this.outputHighCut.frequency.setTargetAtTime(targetCut, now, 0.02);
      } else {
        this.outputHighCut.frequency.value = targetCut;
      }
    }
  };

  OmniSynthEngine.prototype._selectHarpWaveForFreq = function () {
    if (this._cmosWaves && this._cmosWaves.diodeGatedHarp) return this._cmosWaves.diodeGatedHarp;
    return this.waves.harpVoice1;
  };

  OmniSynthEngine.prototype._selectHarpPhaseWave = function (freq, now) {
    var fallback = this._selectHarpWaveForFreq(freq);
    var bank = this._phaseBanks && this._phaseBanks.diodeGatedHarp;
    return this._pickPhaseWave(bank, fallback, freq, now);
  };

  OmniSynthEngine.prototype._selectHarpPhaseWaveForProfile = function (midi, voiceTag, freq, now) {
    var key;
    if (this.circuitProfile === 'om27') {
      var m = Math.round(midi);
      key = m < 70 ? 'harpOm27Low' : (m < 82 ? 'harpOm27Mid' : 'harpOm27High');
    } else {
      key = voiceTag === 'v2' ? 'harpOm84V2' : 'harpOm84V1';
    }
    var hasCircuitModels = !!(CircuitModels &&
      typeof CircuitModels.computeDiodeGatedHarpFourier === 'function');
    var fallback = (hasCircuitModels && this._cmosWaves && this._cmosWaves[key])
      || (this._cmosWaves && this._cmosWaves.diodeGatedHarp)
      || this._selectHarpWaveForFreq(freq);
    var bank = (hasCircuitModels && this._phaseBanks && this._phaseBanks[key])
      ? this._phaseBanks[key]
      : (this._phaseBanks && this._phaseBanks.diodeGatedHarp);
    return this._pickPhaseWave(bank, fallback, freq, now);
  };

  OmniSynthEngine.prototype._getElectricSpec = function () {
    if (CircuitModels && typeof CircuitModels.getHarpElectricSpec === 'function') {
      var spec = CircuitModels.getHarpElectricSpec(this.circuitProfile);
      if (spec) return spec;
    }
    return this.circuitProfile === 'om27'
      ? HARP_ELECTRIC_FALLBACK.om27
      : HARP_ELECTRIC_FALLBACK.om84;
  };

  OmniSynthEngine.prototype._initHarpElectricBuffers = function () {
    var ctx = this.ctx;
    if (!ctx || typeof ctx.createBuffer !== 'function' ||
        typeof ctx.createBufferSource !== 'function') {
      return;
    }
    var spec = this._getElectricSpec();
    // Determinista: LCG semilla fija 1984, sin Math.random no determinista.
    this._harpHissBuffer = buildHarpHissBuffer(ctx, 2.0, this.sampleRate, 1984);
    this._harpThumpBuffer = buildHarpThumpBuffer(ctx, this.sampleRate, spec);
    if (!this._harpHissBuffer) return;

    this._harpHissHp = createFilter(ctx, 'highpass', spec.hissHpHz, 0.707);
    this._harpHissLevel = createGain(ctx, dbToGain(spec.hissLevelDb));
    var src = null;
    try {
      src = ctx.createBufferSource();
    } catch (err) {
      src = null;
    }
    if (!src) return;
    src.buffer = this._harpHissBuffer;
    try {
      src.loop = true;
    } catch (err) {
      // Algunos mocks no permiten loop booleano.
    }
    this._harpHissSrc = src;
    // Crea el LP del perfil y conecta HP -> LP -> nivel; luego fuente y compuerta.
    this._rebuildHarpHissFilter();
    src.connect(this._harpHissHp);
    if (this._harpHissLevel && this._harpNoiseGate) {
      this._harpHissLevel.connect(this._harpNoiseGate);
    }
    try {
      src.start(this._now());
      this._harpHissStarted = true;
    } catch (err) {
      this._harpHissStarted = false;
    }
  };

  OmniSynthEngine.prototype._rebuildHarpHissFilter = function () {
    if (!this._harpHissHp) return;
    var ctx = this.ctx;
    var spec = this._getElectricSpec();
    var sr = this.sampleRate;

    if (this._harpHissLp) safeDisconnect([this._harpHissLp]);
    safeDisconnect([this._harpHissHp]);
    this._harpHissLp = null;

    var stage = null;
    var fallbackQ = 0.707;
    if (spec.hissLpOrder === 2) {
      if (CircuitModels && typeof CircuitModels.butterworth2ndLowpassCoeffs === 'function') {
        stage = CircuitModels.butterworth2ndLowpassCoeffs(spec.hissLpHz, Math.SQRT1_2, sr);
      }
      fallbackQ = 0.707;
    } else {
      if (CircuitModels && typeof CircuitModels.onePoleLowpassCoeffs === 'function') {
        stage = CircuitModels.onePoleLowpassCoeffs(spec.hissLpHz, sr);
      }
      fallbackQ = 0.5;
    }
    this._harpHissLp = createIirOrFallback(ctx, stage, 'lowpass', spec.hissLpHz, fallbackQ);
    try {
      this._harpHissHp.connect(this._harpHissLp);
    } catch (err) {
      // Mock sin conexión disponible.
    }
    if (this._harpHissLevel) {
      try {
        this._harpHissLp.connect(this._harpHissLevel);
      } catch (err) {
        // Mock sin conexión disponible.
      }
      if (this._harpHissLevel.gain) {
        this._harpHissLevel.gain.value = dbToGain(spec.hissLevelDb);
      }
    }
    // Diafonía PCB OM-27 (-47.5 dB) solo activa en el perfil 1981.
    if (this._om27CrosstalkGain && this._om27CrosstalkGain.gain) {
      this._om27CrosstalkGain.gain.value = this.circuitProfile === 'om27' ? 0.0042 : 0;
    }
  };

  OmniSynthEngine.prototype._pulseHarpNoiseGate = function (now, holdSec, tailTauSec) {
    var gate = this._harpNoiseGate;
    if (!gate || !gate.gain) return;
    var g = gate.gain;
    var tau = (typeof tailTauSec === 'number' && Number.isFinite(tailTauSec) && tailTauSec > 0)
      ? tailTauSec
      : 1.55;
    var held = cancelAndHold(g, now);
    if (!held) {
      var level = (typeof g.value === 'number' && Number.isFinite(g.value) && g.value >= 0)
        ? g.value
        : 0;
      cancelScheduledIfAvailable(g, now);
      if (typeof g.setValueAtTime === 'function') g.setValueAtTime(level, now);
    }
    // Rampa de apertura suave de 35 ms = cero clic de ataque.
    g.linearRampToValueAtTime(1.0, now + 0.035);
    if (typeof g.setTargetAtTime === 'function') {
      g.setTargetAtTime(0.08, now + 0.035, tau);
    }
    var hold = (typeof holdSec === 'number' && Number.isFinite(holdSec) && holdSec > 0)
      ? holdSec
      : 0;
    // Cierre limpio al final de la nota más tardía activa.
    var closeAt = Math.max(this._harpGateUntil || 0, now + hold + 0.35);
    this._harpGateUntil = closeAt;
    g.linearRampToValueAtTime(0, closeAt);
  };

  OmniSynthEngine.prototype._closeHarpNoiseGate = function (fadeSec) {
    if (this._harpNoiseGate && this._harpNoiseGate.gain) {
      var gateParam = this._harpNoiseGate.gain;
      var gateNow = this._now();
      var fade = normalizeFade(fadeSec, MUTE_FADE_SEC);
      var gateLevel = (typeof gateParam.value === 'number' &&
        Number.isFinite(gateParam.value) && gateParam.value >= 0)
        ? gateParam.value
        : 0;
      try {
        if (typeof gateParam.cancelScheduledValues === 'function') {
          gateParam.cancelScheduledValues(gateNow);
        }
        if (typeof gateParam.setValueAtTime === 'function') {
          gateParam.setValueAtTime(gateLevel, gateNow);
        }
        gateParam.linearRampToValueAtTime(0, gateNow + fade);
      } catch (err) {
        // Sin automatización disponible en mock.
      }
    }
    this._harpGateUntil = 0;
  };

  OmniSynthEngine.prototype._fireHarpThump = function (peak, now) {
    var ctx = this.ctx;
    if (!this._harpThumpBuffer || typeof ctx.createBufferSource !== 'function') return null;
    var src = null;
    try {
      src = ctx.createBufferSource();
    } catch (err) {
      return null;
    }
    if (!src) return null;
    src.buffer = this._harpThumpBuffer;
    var gain = createGain(ctx, Math.max(peak * 0.094, EXP_RAMP_FLOOR));
    src.connect(gain);
    gain.connect(this.harpBus);
    var self = this;
    var entry = { src: src, gain: gain };
    this._activeTransients.push(entry);
    src.onended = function () {
      safeDisconnect([src, gain]);
      var idx = self._activeTransients.indexOf(entry);
      if (idx !== -1) self._activeTransients.splice(idx, 1);
    };
    try {
      src.start(now);
    } catch (err) {
      safeDisconnect([src, gain]);
      var startIdx = this._activeTransients.indexOf(entry);
      if (startIdx !== -1) this._activeTransients.splice(startIdx, 1);
      return null;
    }
    return entry;
  };

  OmniSynthEngine.prototype._fireHarpImd = function (midi, freq, peak, now, envelopeEnd) {
    if (this.circuitProfile !== 'om27' || midi < 82) return null;
    var ctx = this.ctx;
    if (!ctx || typeof ctx.createOscillator !== 'function') return null;
    var fAdj = this._pitchHz(midi + 4);
    var diff = Math.abs(fAdj - freq);
    if (!(diff > 0) || !Number.isFinite(diff)) return null;
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = diff;
    var gain = createGain(ctx, EXP_RAMP_FLOOR);
    var imdPeak = Math.max(peak * 0.042, EXP_RAMP_FLOOR);
    var total = envelopeEnd - now;
    var imdEnd = now + Math.max(total * 0.72, 0.03);
    gain.gain.setValueAtTime(EXP_RAMP_FLOOR, now);
    gain.gain.linearRampToValueAtTime(imdPeak, now + 0.0035);
    gain.gain.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, imdEnd);
    gain.gain.linearRampToValueAtTime(0, imdEnd + 0.003);
    osc.connect(gain);
    gain.connect(this.harpBus);
    try {
      osc.start(now);
      osc.stop(imdEnd + 0.008);
    } catch (err) {
      // Oscilador ya detenido en mock.
    }
    return { osc: osc, gain: gain, freq: diff };
  };

  OmniSynthEngine.prototype.setMainsHumEnabled = function (enabled) {
    var on = !!enabled;
    if (this._mainsHumEnabled === on) return this._mainsHumEnabled;
    this._mainsHumEnabled = on;
    var ctx = this.ctx;
    var now = this._now();
    var spec = this._getElectricSpec();
    if (on) {
      if (!this._humGain) {
        this._humGain = createGain(ctx, 0);
        if (this._harpNoiseGate) {
          this._humGain.connect(this._harpNoiseGate);
        } else {
          this._humGain.connect(this.harpBus);
        }
        var osc60 = ctx.createOscillator();
        osc60.type = 'sine';
        osc60.frequency.value = 60;
        var osc120 = ctx.createOscillator();
        osc120.type = 'sine';
        osc120.frequency.value = 120;
        var g120 = createGain(ctx, 0.25);
        osc60.connect(this._humGain);
        osc120.connect(g120);
        g120.connect(this._humGain);
        this._humOsc60 = osc60;
        this._humOsc120 = osc120;
        this._humOsc120Gain = g120;
        try { osc60.start(now); } catch (err) { /* mock */ }
        try { osc120.start(now); } catch (err) { /* mock */ }
      }
      var target = Math.max(dbToGain(spec.humLevelDb), EXP_RAMP_FLOOR);
      var g = this._humGain.gain;
      if (typeof g.cancelScheduledValues === 'function') {
        try { g.cancelScheduledValues(now); } catch (err) { /* mock */ }
      }
      g.setValueAtTime(0, now);
      g.linearRampToValueAtTime(target, now + 0.020);
    } else {
      var gainNode = this._humGain;
      var o60 = this._humOsc60;
      var o120 = this._humOsc120;
      var g120n = this._humOsc120Gain;
      if (gainNode && gainNode.gain) {
        var gOff = gainNode.gain;
        var currentHum = (typeof gOff.value === 'number' && Number.isFinite(gOff.value) && gOff.value >= 0)
          ? gOff.value
          : 0;
        if (typeof gOff.cancelScheduledValues === 'function') {
          try { gOff.cancelScheduledValues(now); } catch (err) { /* mock */ }
        }
        if (typeof gOff.setValueAtTime === 'function') gOff.setValueAtTime(currentHum, now);
        gOff.linearRampToValueAtTime(0, now + 0.020);
      }
      var stopAt = now + 0.025;
      try { if (o60) o60.stop(stopAt); } catch (err) { /* ya detenido */ }
      try { if (o120) o120.stop(stopAt); } catch (err) { /* ya detenido */ }
      var cleanupNodes = [o60, o120, g120n, gainNode];
      var humSelf = this;
      var cleanupHumNodes = function () {
        safeDisconnect(cleanupNodes);
        if (humSelf._humPendingCleanup && humSelf._humPendingCleanup.length > 0) {
          for (var k = humSelf._humPendingCleanup.length - 1; k >= 0; k--) {
            if (cleanupNodes.indexOf(humSelf._humPendingCleanup[k]) !== -1) {
              humSelf._humPendingCleanup.splice(k, 1);
            }
          }
        }
      };
      if (o60) {
        o60.onended = cleanupHumNodes;
      }
      for (var i = 0; i < cleanupNodes.length; i++) {
        if (cleanupNodes[i]) this._humPendingCleanup.push(cleanupNodes[i]);
      }
      if (!o60) cleanupHumNodes();
      this._humOsc60 = null;
      this._humOsc120 = null;
      this._humOsc120Gain = null;
      this._humGain = null;
    }
    return this._mainsHumEnabled;
  };

  OmniSynthEngine.prototype.getMainsHumEnabled = function () {
    return !!this._mainsHumEnabled;
  };

  OmniSynthEngine.prototype._rebuildProfileChains = function () {
    var ctx = this.ctx;
    var prof = this.circuitProfile;
    var sr = this.sampleRate;

    // Desconectar cadenas previas
    safeDisconnect([
      this.chordInput, this.chordTilt, this.chordBassBus, this.harpVoice1Input,
      this.harpVoice2Input, this.harpV1LowShelf, this.harpLcShaper, this.harpV1AllPass,
      this.harpV1Shimmer, this.masterIn, this.soloMakeup, this.autoBassInput,
    ]);
    if (this.masterWarmth) safeDisconnect([this.masterWarmth]);
    safeDisconnect([this.masterMakeup]);
    safeDisconnect(this._chordChainNodes);
    safeDisconnect(this._chordBassChainNodes);
    safeDisconnect(this._soloChainNodes);
    safeDisconnect(this._autoBassChainNodes);
    safeDisconnect(this._harpV1ChainNodes);
    safeDisconnect(this._harpV2ChainNodes);
    safeDisconnect(this._masterNodes);

    this._chordChainNodes = [];
    this._chordBassChainNodes = [];
    this._soloChainNodes = [];
    this._autoBassChainNodes = [];
    this._harpV1ChainNodes = [];
    this._harpV2ChainNodes = [];
    this._masterNodes = [];

    // 1. Acordes superiores
    var chDef = null;
    if (CircuitModels) {
      chDef = CircuitModels.computePassiveChordCoeffs(prof, sr);
      for (var c = 0; c < chDef.stages.length; c++) {
        this._chordChainNodes.push(createIirOrFallback(ctx, chDef.stages[c], c === 0 ? 'bandpass' : 'lowpass', c === 0 ? 1020 : 2800, 0.8));
      }
      var chMakeup = createGain(ctx, chDef.makeupGain * (prof === 'om27' ? 1.05 : 1.0));
      this._chordChainNodes.push(chMakeup);
    } else {
      this._chordChainNodes.push(createFilter(ctx, 'lowpass', CHORD_FILTER_HZ_DEFAULT, 0.707));
    }
    connectChain([this.chordInput, this.chordTilt].concat(this._chordChainNodes, [this.chordPulseGain]));

    // 1b. SOLO NOTES (T18.2): circuito dedicado de teclado -> soloBus.
    if (CircuitModels && typeof CircuitModels.computeSoloKeyboardCoeffs === 'function') {
      var soloDef = CircuitModels.computeSoloKeyboardCoeffs(prof, sr);
      for (var sc = 0; sc < soloDef.stages.length; sc++) {
        var soloFallbackType = sc === 0 ? 'highpass' : 'lowpass';
        var soloFallbackFreq = sc === 0 ? 120.0 : (sc === 1 ? (prof === 'om27' ? 900.0 : 1000.0) : (prof === 'om27' ? 1350.0 : 1500.0));
        this._soloChainNodes.push(createIirOrFallback(ctx, soloDef.stages[sc], soloFallbackType, soloFallbackFreq, 0.707));
      }
      this._soloChainNodes.push(createGain(ctx, soloDef.makeupGain));
    } else if (CircuitModels) {
      for (var scLegacy = 0; scLegacy < chDef.stages.length; scLegacy++) {
        this._soloChainNodes.push(createIirOrFallback(ctx, chDef.stages[scLegacy], scLegacy === 0 ? 'bandpass' : 'lowpass', scLegacy === 0 ? 614 : 2780, 0.8));
      }
      this._soloChainNodes.push(createGain(ctx, chDef.makeupGain));
    } else {
      this._soloChainNodes.push(createFilter(ctx, 'lowpass', CHORD_FILTER_HZ_DEFAULT, 0.707));
    }
    connectChain([this.soloInput, this.soloMakeup].concat(this._soloChainNodes, [this.soloBus]));

    // 2. Bajo de acorde
    if (CircuitModels) {
      var bsDef = CircuitModels.computePassiveBassCoeffs(prof, sr);
      for (var b = 0; b < bsDef.stages.length; b++) {
        this._chordBassChainNodes.push(createIirOrFallback(ctx, bsDef.stages[b], 'lowpass', 240, 0.707));
      }
      this._chordBassChainNodes.push(createGain(ctx, bsDef.makeupGain * (prof === 'om84' ? 1.02 : 0.82)));
    } else {
      this._chordBassChainNodes.push(createFilter(ctx, 'lowpass', 240, 0.707));
    }
    connectChain([this.chordBassBus].concat(this._chordBassChainNodes, [this.chordPulseGain]));

    // 2b. AUTO-BASS (T18.2): red pasiva real del perfil -> bassBus.
    if (CircuitModels) {
      var abDef = CircuitModels.computePassiveBassCoeffs(prof, sr);
      for (var ab = 0; ab < abDef.stages.length; ab++) {
        this._autoBassChainNodes.push(createIirOrFallback(ctx, abDef.stages[ab], 'lowpass', 240, 0.707));
      }
      this._autoBassChainNodes.push(createGain(ctx, abDef.makeupGain * (prof === 'om27' ? 0.75 : 0.70)));
    } else {
      this._autoBassChainNodes.push(createFilter(ctx, 'lowpass', 240, 0.707));
      this._autoBassChainNodes.push(createGain(ctx, 1.0));
    }
    connectChain([this.autoBassInput].concat(this._autoBassChainNodes, [this.bassBus]));

    // 3. Arpa calibrada por hardware (T19.2): esquemáticos reales y Q10 trapezoidal antifase.
    var hv1Def = null;
    if (CircuitModels && typeof CircuitModels.computeHarpVoice1Coeffs === 'function') {
      hv1Def = CircuitModels.computeHarpVoice1Coeffs(sr);
      this.harpV1Hp = createIirOrFallback(ctx, hv1Def.stages[0], 'highpass', 54.2, 0.707);
      this.harpV1Lp = createIirOrFallback(ctx, hv1Def.stages[1], 'lowpass', 720.0, 0.707);
      this.harpV1MidLp = createIirOrFallback(ctx, hv1Def.stages[2], 'lowpass', 2400.0, 0.707);
      this.harpV1MillerLp = createIirOrFallback(ctx, hv1Def.stages[3], 'lowpass', 3620.0, 0.707);
      this.harpV1Bell = this.harpV1MillerLp;
      this.harpV1Makeup = createGain(ctx, hv1Def.makeupGain);
      if (this.harpV1LowShelf) {
        this.harpV1LowShelf.frequency.value = hv1Def.lowShelfHz;
        this.harpV1LowShelf.Q.value = 0.707;
        this.harpV1LowShelf.gain.value = 0;
      }
      if (this.harpLcShaper) {
        this.harpLcShaper.frequency.value = hv1Def.lcCenterHz;
        this.harpLcShaper.Q.value = hv1Def.lcQ;
        this.harpLcShaper.gain.value = hv1Def.lcGainDb;
      }
      if (this.harpV1AllPass) {
        this.harpV1AllPass.frequency.value = hv1Def.allPassCenterHz;
        this.harpV1AllPass.Q.value = hv1Def.allPassQ;
      }
      this._harpV1ChainNodes = [
        this.harpV1Hp, this.harpV1LowShelf, this.harpLcShaper, this.harpV1AllPass,
        this.harpV1Lp, this.harpV1MidLp, this.harpV1MillerLp, this.harpV1Shimmer,
        this.harpV1Makeup,
      ];
      connectChain([
        this.harpVoice1Input, this.harpV1Hp, this.harpV1LowShelf, this.harpLcShaper,
        this.harpV1AllPass, this.harpV1Lp, this.harpV1MidLp, this.harpV1MillerLp,
        this.harpV1Shimmer, this.harpV1Makeup, this.harpBus,
      ]);
    } else {
      this.harpV1Hp = createFilter(ctx, 'highpass', 54.2, 0.707);
      this.harpV1Lp = createFilter(ctx, 'lowpass', 720.0, 0.707);
      this.harpV1MidLp = createFilter(ctx, 'lowpass', 2400.0, 0.707);
      this.harpV1MillerLp = createFilter(ctx, 'lowpass', 3620.0, 0.707);
      this.harpV1Bell = this.harpV1MillerLp;
      this.harpV1Makeup = createGain(ctx, 2.80);
      this._harpV1ChainNodes = [
        this.harpV1Hp, this.harpV1LowShelf, this.harpLcShaper, this.harpV1AllPass,
        this.harpV1Lp, this.harpV1MidLp, this.harpV1MillerLp, this.harpV1Shimmer,
        this.harpV1Makeup,
      ];
      connectChain([
        this.harpVoice1Input, this.harpV1Hp, this.harpV1LowShelf, this.harpLcShaper,
        this.harpV1AllPass, this.harpV1Lp, this.harpV1MidLp, this.harpV1MillerLp,
        this.harpV1Shimmer, this.harpV1Makeup, this.harpBus,
      ]);
    }
    if (this._q10LowShelfDepth && this._q10LowShelfDepth.gain) {
      this._q10LowShelfDepth.gain.value = prof === 'om27' ? 0 : (hv1Def ? hv1Def.q10LowShelfDepthDb : 5.8);
    }
    if (this._q10Depth && this._q10Depth.gain) {
      // OM-27 no modula el bus V1; sin wah de frecuencia (0 Hz) en ningún perfil.
      this._q10Depth.gain.value = prof === 'om27' ? 0 : (hv1Def ? hv1Def.q10FreqDepthHz : 0);
    }
    if (this._q10GainDepth && this._q10GainDepth.gain) {
      this._q10GainDepth.gain.value = prof === 'om27' ? 0 : (hv1Def ? hv1Def.q10LcGainDepthDb : -3.6);
    }
    if (this._q10AllPassDepth && this._q10AllPassDepth.gain) {
      this._q10AllPassDepth.gain.value = prof === 'om27' ? 0 : (hv1Def ? hv1Def.allPassDepthHz : -190);
    }
    if (this._q10AmpDepth && this._q10AmpDepth.gain) {
      this._q10AmpDepth.gain.value = prof === 'om27' ? 0 : (hv1Def ? hv1Def.q10AmpDepth : 0);
    }

    if (CircuitModels && typeof CircuitModels.computeHarpVoice2Coeffs === 'function') {
      var hv2Def = CircuitModels.computeHarpVoice2Coeffs(prof, sr);
      var hv2Fallback = prof === 'om27'
        ? [['lowpass', 159.15], ['highpass', 3386.3], ['lowpass', 650.0], ['lowpass', 4800.0]]
        : [['lowpass', 48.23], ['highpass', 3386.3], ['lowpass', 820.0], ['lowpass', 3620.0], ['highpass', 165.0]];
      for (var h = 0; h < hv2Def.stages.length; h++) {
        var fb = hv2Fallback[h] || ['lowpass', 1000.0];
        this._harpV2ChainNodes.push(createIirOrFallback(ctx, hv2Def.stages[h], fb[0], fb[1], 0.707));
      }
      this._harpV2ChainNodes.push(createGain(ctx, hv2Def.makeupGain));
    } else {
      var hv2Fallback = prof === 'om27'
        ? [['lowpass', 159.15], ['highpass', 3386.3], ['lowpass', 650.0], ['lowpass', 4800.0]]
        : [['lowpass', 48.23], ['highpass', 3386.3], ['lowpass', 820.0], ['lowpass', 3620.0], ['highpass', 165.0]];
      for (var hf = 0; hf < hv2Fallback.length; hf++) {
        this._harpV2ChainNodes.push(createFilter(ctx, hv2Fallback[hf][0], hv2Fallback[hf][1], 0.707));
      }
      this._harpV2ChainNodes.push(createGain(ctx, prof === 'om27' ? 61.0 : 323.0));
    }
    connectChain([this.harpVoice2Input].concat(this._harpV2ChainNodes, [this.harpBus]));

    // 3b. T19.3: textura eléctrica — LP de soplo y diafonía según perfil.
    this._rebuildHarpHissFilter();

    // 4. Master 100% puro del circuito: BJT -> filtros exactos del perfil -> makeup -> LINE/SPK.
    if (this.masterMakeup && this.masterMakeup.gain) {
      this.masterMakeup.gain.value = prof === 'om27' ? MASTER_MAKEUP_OM27 : MASTER_MAKEUP_BASE;
    }
    var mHead = this.masterIn;
    if (this.masterWarmth && CircuitModels) {
      this.masterIn.connect(this.masterWarmth);
      mHead = this.masterWarmth;
    }
    this._updateVintageMasterCharacter();
    if (CircuitModels) {
      var mDef = CircuitModels.computeMasterStageCoeffs(prof, sr);
      for (var m = 0; m < mDef.stages.length; m++) {
        this._masterNodes.push(createIirOrFallback(ctx, mDef.stages[m], m === 0 ? 'highpass' : 'lowpass', m === 0 ? 18 : 3620, 0.707));
      }
      this._masterNodes.push(createGain(ctx, mDef.makeupGain));
    }
    var masterChain = [mHead].concat(this._masterNodes, [this.masterMakeup]);
    connectChain(masterChain);
    this._routeOutputStage();
  };

  /**
   * T11.3 — Entrada del master compartido para la batería (rhythmEngine → mixBus),
   * de modo que batería, acordes, bajo y arpa pasan por el mismo amplificador y salida.
   */
  OmniSynthEngine.prototype.getDrumInputNode = function () {
    return this.mixBus;
  };

  // === Selector de salida LINE OUT / SPEAKER 3.5" =============================

  OmniSynthEngine.prototype._routeOutputStage = function () {
    safeDisconnect([
      this.masterMakeup, this.speakerHp, this.speakerBox,
      this.speakerCone, this.speakerLp, this.speakerMakeup,
    ]);
    if (this.outputMode === 'speaker') {
      connectChain([
        this.masterMakeup, this.speakerHp, this.speakerBox,
        this.speakerCone, this.speakerLp, this.speakerMakeup, this.outputLowCut,
      ]);
    } else {
      this.masterMakeup.connect(this.outputLowCut);
    }
  };

  OmniSynthEngine.prototype.setOutputMode = function (mode) {
    var next = mode === 'speaker' ? 'speaker' : 'line';
    if (next === this.outputMode) return this.outputMode;
    this.outputMode = next;
    this._dipMasterForSwitch();
    this._routeOutputStage();
    return this.outputMode;
  };

  OmniSynthEngine.prototype.getOutputMode = function () {
    return this.outputMode;
  };

  // === Selectores de Circuito Exacto y Afinación ==============================

  OmniSynthEngine.prototype.setCircuitProfile = function (profile) {
    var next = profile === 'om27' ? 'om27' : 'om84';
    if (next === this.circuitProfile) return this.circuitProfile;
    this.circuitProfile = next;
    this._rebuildProfileChains();
    this._dipMasterForSwitch();
    if (this.activeChordNotes && this.activeChordNotes.length > 0) {
      var notesCopy = this.activeChordNotes.slice();
      this._fadeOutChord(this.activeChord, CHORD_CROSSFADE_SEC);
      this.activeChord = this._startChordVoices(notesCopy);
    }
    return this.circuitProfile;
  };

  OmniSynthEngine.prototype.getCircuitProfile = function () {
    return this.circuitProfile;
  };

  OmniSynthEngine.prototype.setVintageTuning = function (mode) {
    var next = mode === 'vintage' ? 'vintage' : 'studio440';
    if (next === this.vintageTuning) return this.vintageTuning;
    this.vintageTuning = next;
    this._updateVintageMasterCharacter();
    var now = this._now();
    var isVintage = next === 'vintage';
    if (this.activeChord && this.activeChord.oscillators) {
      for (var i = 0; i < this.activeChord.oscillators.length; i++) {
        var osc = this.activeChord.oscillators[i];
        if (osc && osc._midi !== undefined) {
          osc.frequency.setValueAtTime(this._pitchHz(osc._midi), now);
          if (osc.detune && typeof osc.detune.setTargetAtTime === 'function') {
            osc.detune.setTargetAtTime(isVintage ? this._vintageOffsetCents(3.2) : 0, now, 0.04);
          }
        }
      }
    }
    var soloKeys = Object.keys(this.activeSolo || {});
    for (var s = 0; s < soloKeys.length; s++) {
      var sv = this.activeSolo[soloKeys[s]];
      if (sv && sv.osc && !sv.stopped) {
        sv.osc.frequency.setValueAtTime(this._pitchHz(sv.midi), now);
        if (sv.osc.detune && typeof sv.osc.detune.setTargetAtTime === 'function') {
          sv.osc.detune.setTargetAtTime(isVintage ? this._vintageOffsetCents(3.8) : 0, now, 0.04);
        }
      }
    }
    return this.vintageTuning;
  };

  OmniSynthEngine.prototype.getVintageTuning = function () {
    return this.vintageTuning;
  };

  /**
   * Habilita o atenúa suavemente el bus de bajo del acorde (C2+C3) para desduplicar AUTO-BASS.
   */
  OmniSynthEngine.prototype.setChordBassEnabled = function (enabled) {
    var next = Boolean(enabled);
    this._chordBassEnabled = next;
    var now = this._now();
    var target = next ? 1.0 : 0.0;
    if (typeof this.chordBassBus.gain.setTargetAtTime === 'function') {
      this.chordBassBus.gain.setTargetAtTime(target, now, CHORD_BASS_FADE_SEC);
    } else {
      this.chordBassBus.gain.value = target;
    }
    return this._chordBassEnabled;
  };

  // === 1. Acordes (Divide-Down CMOS sin driftLfo) =============================

  OmniSynthEngine.prototype._startChordVoices = function (notes) {
    var ctx = this.ctx;
    var now = this._now();
    var prof = this.circuitProfile;
    var isOm27 = prof === 'om27';

    var chParams = CircuitModels ? CircuitModels.computePassiveChordCoeffs(prof, this.sampleRate) : { attackSec: 0.008 };
    var bsParams = CircuitModels ? CircuitModels.computePassiveBassCoeffs(prof, this.sampleRate) : { subWeight: 0.5, rootWeight: 0.5, attackSec: 0.007 };

    var groupGain = createGain(ctx, EXP_RAMP_FLOOR);
    groupGain.connect(this.chordInput);
    var bassGroupGain = createGain(ctx, EXP_RAMP_FLOOR);
    bassGroupGain.connect(this.chordBassInput);

    // T11.3 — OM-84 tiene 3 puertas físicas (3 × 100 kΩ): en séptimas de 4 notas
    // se omite la 5.ª (índice 2) antes de plegar a G3..F#4. OM-27 conserva las 4 notas.
    var voicingNotes = notes.slice();
    if (prof === 'om84' && voicingNotes.length === 4) {
      voicingNotes.splice(2, 1);
    }

    // Plegado a octava fija real MIDI 55..66 (G3..F#4, 3 voces en tríadas sin G4 duplicado)
    var upperMidis = CircuitModels
      ? CircuitModels.foldChordToFixedOctave(voicingNotes, 55, 66)
      : foldFallback(voicingNotes, 55, 66);
    if (upperMidis.length === 0) upperMidis = voicingNotes.slice();

    // Plegado de bajo por hardware: OM-84 usa G2..F#3 (43..54), OM-27 usa C3..B3 (48..59) + sub C2..B2.
    var bassMin = isOm27 ? 48 : 43;
    var bassMax = isOm27 ? 59 : 54;
    var rootMidi = notes[0];
    while (rootMidi > bassMax) rootMidi -= 12;
    while (rootMidi < bassMin) rootMidi += 12;
    var subBassMidi = rootMidi - 12; // C2 (36) .. B2 (47) en OM-27
    var q10Hz = clamp(this._pitchHz(rootMidi + 12) / 64.0, 1.5, 10.0);
    if (this._q10Osc && this._q10Osc.frequency) {
      this._q10Osc.frequency.setValueAtTime(q10Hz, now);
    }

    var voices = [];
    for (var u = 0; u < upperMidis.length; u++) {
      voices.push({ midi: upperMidis[u], gain: 1.0 / upperMidis.length, isBass: false });
    }
    // Diafonía capacitiva real M747 pin 13 -> C5 (525 Hz) en OM-27 (-25.6 dB)
    if (isOm27) {
      var bleedMidi = 72 + (((rootMidi - 60) % 12) + 12) % 12;
      voices.push({ midi: bleedMidi, gain: OM27_M747_BLEED_GAIN, isBass: false });
    }
    // Bajo de acorde: OM-84 2:1 (47k/100k), OM-27 1:1 (100k/100k)
    if (bsParams.subWeight > 0) {
      voices.push({ midi: subBassMidi, gain: bsParams.subWeight, isBass: true });
    }
    voices.push({ midi: rootMidi, gain: bsParams.rootWeight, isBass: true });

    // Micro-variación analógica de brillo por disparo (más pronunciada y cálida en modo VINTAGE)
    var isVintage = this.vintageTuning === 'vintage';
    if (this.chordTilt && this.chordTilt.gain) {
      var tiltDb = (isVintage ? -1.2 : 0) + analogRand(isVintage ? 2.4 : 1.4);
      if (typeof this.chordTilt.gain.setTargetAtTime === 'function') {
        this.chordTilt.gain.setTargetAtTime(tiltDb, now, 0.008);
      } else {
        this.chordTilt.gain.value = tiltDb;
      }
    }

    var peakUpper = CHORD_NOTE_LEVEL * (1.0 + analogRand(isVintage ? 0.07 : 0.04));
    var peakBass = CHORD_BASS_LEVEL * (1.0 + analogRand(isVintage ? 0.06 : 0.035));
    var atkChord = Math.max(0.003, chParams.attackSec + analogRand(isVintage ? 0.0022 : 0.0012));
    var atkBass = Math.max(0.003, bsParams.attackSec + analogRand(isVintage ? 0.0018 : 0.001));
    rampInExponential(groupGain.gain, now, peakUpper, atkChord);
    rampInExponential(bassGroupGain.gain, now, peakBass, atkBass);

    var group = {
      gain: groupGain,
      bassGain: bassGroupGain,
      oscillators: [],
      pending: voices.length,
      stopped: false,
      notes: notes.slice(),
    };

    var chordWave = isOm27 ? this._cmosWaves.om27Chord : this._cmosWaves.om84Chord;
    var chordBank = this._phaseBanks
      ? (isOm27 ? this._phaseBanks.om27Chord : this._phaseBanks.om84Chord)
      : null;
    var sagCents = isVintage ? (isOm27 ? -2.6 : -2.0) : 0;
    var chordClockDrift = isVintage ? this._vintageOffsetCents(1.8) : 0;

    for (var i = 0; i < voices.length; i++) {
      var vDef = voices[i];
      var osc = ctx.createOscillator();
      osc._midi = vDef.midi;
      var voiceFreq = this._pitchHz(vDef.midi);
      osc.setPeriodicWave(this._pickPhaseWave(chordBank, chordWave, voiceFreq, now));
      osc.frequency.value = voiceFreq;
      if (isVintage && osc.detune && typeof osc.detune.setTargetAtTime === 'function') {
        var voiceDetune = chordClockDrift;
        osc.detune.setValueAtTime(voiceDetune, now);
        osc.detune.setTargetAtTime(voiceDetune + sagCents, now, 0.85);
      }

      var vGain = createGain(ctx, vDef.gain * (1.0 + analogRand(0.04)));
      osc.connect(vGain);
      vGain.connect(vDef.isBass ? bassGroupGain : groupGain);

      osc.onended = (function (endedOsc, endedGain) {
        return function () {
          safeDisconnect([endedOsc, endedGain]);
          group.pending -= 1;
          if (group.pending <= 0) {
            safeDisconnect([group.gain, group.bassGain]);
          }
        };
      })(osc, vGain);

      osc.start(now);
      group.oscillators.push(osc);
    }

    return group;
  };

  OmniSynthEngine.prototype._fadeOutChord = function (group, fadeSec) {
    if (!group || group.stopped) return;
    group.stopped = true;

    var now = this._now();
    var fade = normalizeFade(fadeSec, CHORD_CROSSFADE_SEC);
    try {
      fadeParamToZero(group.gain.gain, now, fade);
      if (group.bassGain) fadeParamToZero(group.bassGain.gain, now, fade);
    } catch (err) {
      // Garantizar siempre el stop() de los osciladores incluso ante carreras de automatización.
    }
    var stopTime = now + fade + 0.004;

    for (var i = 0; i < group.oscillators.length; i++) {
      try {
        group.oscillators[i].stop(stopTime);
      } catch (err) {
        // Oscilador ya programado para detenerse.
      }
    }
  };

  OmniSynthEngine.prototype.setChord = function (midiNotes) {
    var notes = normalizeChordNotes(midiNotes);
    if (notes.length === 0) {
      this.stopChord(CHORD_CROSSFADE_SEC);
      return;
    }
    if (this.activeChord && sameNotes(notes, this.activeChordNotes)) return;

    if (this.activeChord) {
      this._fadeOutChord(this.activeChord, CHORD_CROSSFADE_SEC);
    }
    this.activeChord = this._startChordVoices(notes);
    this.activeChordNotes = notes;
  };

  OmniSynthEngine.prototype.stopChord = function (fadeSec) {
    if (!this.activeChord) return;
    this._fadeOutChord(this.activeChord, fadeSec === undefined ? CHORD_RELEASE_SEC : fadeSec);
    this.activeChord = null;
    this.activeChordNotes = [];
  };

  // === 2. SonicStrings / Harp Envelope ========================================

  function stopHarpVoice(engine, voice, fadeSec) {
    if (!voice || voice.stopped) return;
    voice.stopped = true;

    var now = engine._now();
    var fade = normalizeFade(fadeSec, MUTE_FADE_SEC);
    fadeParamToZero(voice.env.gain, now, fade);
    if (voice.env2) fadeParamToZero(voice.env2.gain, now, fade);
    if (voice.imdGain) {
      try {
        fadeParamToZero(voice.imdGain.gain, now, fade);
      } catch (err) {
        // Sin automatización disponible en mock.
      }
    }
    var stopTime = now + fade + 0.004;

    if (voice.osc1) {
      try {
        voice.osc1.stop(stopTime);
      } catch (err) {
        // Oscilador ya detenido.
      }
    }
    if (voice.osc2) {
      try {
        voice.osc2.stop(stopTime);
      } catch (err) {
        // Oscilador ya detenido.
      }
    }
    if (voice.imdOsc) {
      try {
        voice.imdOsc.stop(stopTime);
      } catch (err) {
        // Oscilador ya detenido.
      }
    }
  }

  function scheduleHarpEnvelope(param, now, peak, attackSec, points, envelopeEnd) {
    var safePeak = Math.max(peak, EXP_RAMP_FLOOR);
    param.setValueAtTime(EXP_RAMP_FLOOR, now);
    param.linearRampToValueAtTime(safePeak, now + attackSec);
    if (points && points.length > 1) {
      for (var i = 1; i < points.length; i++) {
        var pt = points[i];
        param.linearRampToValueAtTime(
          Math.max(EXP_RAMP_FLOOR, peak * pt.gain),
          now + attackSec + pt.timeSec
        );
      }
      param.linearRampToValueAtTime(EXP_RAMP_FLOOR, envelopeEnd);
    } else {
      param.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, envelopeEnd);
    }
    param.linearRampToValueAtTime(0, envelopeEnd + 0.012);
  }

  OmniSynthEngine.prototype.triggerHarpNote = function (midi, options) {
    assertFiniteNumber(midi, 'midi');
    var opts = options && typeof options === 'object' ? options : {};

    var sustain = opts.sustainSec === undefined || opts.sustainSec === null
      ? this.harpSustainSec
      : (assertFiniteNumber(opts.sustainSec, 'sustainSec'), clamp(opts.sustainSec, HARP_SUSTAIN_MIN, HARP_SUSTAIN_MAX));
    var blend = opts.voiceBlend === undefined || opts.voiceBlend === null
      ? 0
      : (assertFiniteNumber(opts.voiceBlend, 'voiceBlend'), clamp(opts.voiceBlend, 0, 1));
    var velocity = opts.velocity === undefined || opts.velocity === null
      ? 1
      : (assertFiniteNumber(opts.velocity, 'velocity'), clamp(opts.velocity, 0, 1));

    if (velocity <= 0) return null;

    // Retrigger monofónico por cuerda: 1 condensador RC físico por nota/banda.
    // Detener la voz previa del mismo MIDI con fade anti-clic de 6 ms evita
    // cancelaciones de fase y voces duplicadas en rasgueos rápidos.
    var midiKey = Math.round(midi);
    var prevVoice = this._harpVoicesByMidi[midiKey];
    if (prevVoice && !prevVoice.stopped) {
      delete this._harpVoicesByMidi[midiKey];
      this.voicePool.release(prevVoice.id);
      prevVoice.stop(0.006);
    }

    var self = this;
    var ctx = this.ctx;
    var now = this._now();
    var isOm27 = this.circuitProfile === 'om27';
    var freq = this._pitchHz(midi);
    var id = 'harp-' + (this._voiceSeq + 1);
    this._voiceSeq += 1;

    // T19.2: onda física CMOS con puerta de diodo por perfil/zona y banco de 8 fases.
    var harpWaveV1 = this._selectHarpPhaseWaveForProfile(midi, 'v1', freq, now);
    var harpWaveV2 = this._selectHarpPhaseWaveForProfile(midi, 'v2', freq, now);
    var highSoften = 1.0;
    // Compensación real R_OHMS (33k/24k/18k/10k) con exponentes medidos por perfil/voz.
    // T17.9: aceptar bandIndex exacto (0..11) cuando la UI lo conoce; si no, derivar del MIDI.
    var bandIdx;
    if (typeof opts.bandIndex === 'number' && Number.isFinite(opts.bandIndex) &&
        Number.isInteger(opts.bandIndex)) {
      bandIdx = clamp(opts.bandIndex, 0, 11);
    } else {
      bandIdx = clamp(Math.floor((midi - 60) / 4), 0, isOm27 ? 11 : 12);
    }
    var rawR = CircuitModels && typeof CircuitModels.getHarpStringGain === 'function'
      ? CircuitModels.getHarpStringGain(bandIdx, this.circuitProfile)
      : 1.0;
    if (typeof rawR !== 'number' || !Number.isFinite(rawR) || rawR <= 0) rawR = 1.0;
    var rCompV1;
    var rCompV2;
    if (isOm27) {
      var rComp27 = Math.pow(rawR, 0.55);
      rCompV1 = rComp27;
      rCompV2 = rComp27;
    } else {
      rCompV1 = Math.pow(rawR, 0.58);
      rCompV2 = Math.pow(rawR, 0.42);
    }

    // T19.2: envolvente cóncava soft-knee V_cap - V_be (9 segmentos linearRamp, cero setValueCurve).
    var tauBase = CircuitModels ? CircuitModels.mapHarpSustainToTau(sustain) : sustain * 0.45;
    var electricSpec = (CircuitModels && typeof CircuitModels.getHarpElectricSpec === 'function')
      ? CircuitModels.getHarpElectricSpec(this.circuitProfile)
      : null;
    var tauMult = (electricSpec && typeof electricSpec.tauMult === 'number')
      ? electricSpec.tauMult
      : (isOm27 ? 2.88 : 1.58);
    var tauCap = tauBase * tauMult;
    if (isOm27 && midi >= 80) tauCap *= 1.25;
    var envVth = electricSpec && typeof electricSpec.vth === 'number'
      ? electricSpec.vth
      : (isOm27 ? 0.15 : 0.16);
    var envKnee = electricSpec && typeof electricSpec.knee === 'number'
      ? electricSpec.knee
      : (isOm27 ? 0.06 : 0.07);
    var envPts = (CircuitModels && typeof CircuitModels.computeDiodeEnvelopePoints === 'function')
      ? CircuitModels.computeDiodeEnvelopePoints(tauCap, envVth, envKnee)
      : null;
    var tKneeSec = envPts && envPts.tKneeSec ? envPts.tKneeSec : tauCap;
    var atkEnv1 = isOm27 ? 0.0035 : 0.010;
    var atkEnv2 = isOm27 ? 0.0035 : 0.007;
    var envelopeEnd = envPts
      ? now + Math.max(atkEnv1, atkEnv2) + envPts.tEndSec + 0.03
      : now + Math.max(tauCap * 4.0, HARP_ATTACK_SEC + 0.08);

    if (!electricSpec) electricSpec = this._getElectricSpec();
    // T19.3: abre la compuerta de textura eléctrica con rampa suave de 35 ms y
    // programa el cierre limpio al final de la nota más tardía activa.
    this._pulseHarpNoiseGate(now, envelopeEnd - now, electricSpec.hissTailTauSec);

    // En OM-27 solo existe la voz clásica calibrada (enrutada a harpVoice2Input).
    // Crear únicamente los osciladores realmente activos (ahorro ~50% por defecto/OM-27).
    var g1Target = isOm27 ? 0.0 : Math.cos(blend * Math.PI / 2);
    var g2Target = isOm27 ? 1.0 : Math.sin(blend * Math.PI / 2);
    if (g1Target < 1e-6) g1Target = 0.0;
    if (g2Target < 1e-6) g2Target = 0.0;

    var osc1 = null;
    var osc2 = null;
    if (g1Target > 0) {
      osc1 = ctx.createOscillator();
      osc1.setPeriodicWave(harpWaveV1);
      osc1.frequency.value = freq;
    }
    if (g2Target > 0) {
      osc2 = ctx.createOscillator();
      osc2.setPeriodicWave(harpWaveV2);
      osc2.frequency.value = freq;
    }

    if (this.vintageTuning === 'vintage') {
      var harpDetune = this._vintageOffsetCents(4.5);
      if (osc1 && osc1.detune && typeof osc1.detune.setTargetAtTime === 'function') {
        osc1.detune.setValueAtTime(harpDetune, now);
        osc1.detune.setTargetAtTime(harpDetune - 1.4, now, 0.6);
      }
      if (osc2 && osc2.detune && typeof osc2.detune.setTargetAtTime === 'function') {
        osc2.detune.setValueAtTime(harpDetune + analogRand(1.2), now);
        osc2.detune.setTargetAtTime(harpDetune - 1.4, now, 0.6);
      }
    }

    var voice1Gain = createGain(ctx, g1Target);
    var voice2Gain = createGain(ctx, g2Target);

    // Ataque físico limpio sin clic: OM-27 3.5 ms, OM-84 V2 7.0 ms, OM-84 V1 10.0 ms.
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    var humanLevel = 1.0 + analogRand(0.055);
    var peak1 = Math.max(HARP_NOTE_LEVEL * 1.15 * highSoften * rCompV1 * velocity * humanLevel, 0.0005);
    var peak2 = Math.max(HARP_NOTE_LEVEL * 1.15 * highSoften * rCompV2 * velocity * humanLevel, 0.0005);
    scheduleHarpEnvelope(env.gain, now, peak1, atkEnv1, envPts ? envPts.points : null, envelopeEnd);

    var env2 = createGain(ctx, EXP_RAMP_FLOOR);
    scheduleHarpEnvelope(env2.gain, now, peak2, atkEnv2, envPts ? envPts.points : null, envelopeEnd);

    // T19.3: golpe grave RC de carga del condensador (35 ms, -20.5 dB rel. nota).
    this._fireHarpThump(Math.max(peak1, peak2), now);

    // T19.3: intermodulación BJT 547 Hz en cuerdas agudas OM-27 (R = 10 kΩ).
    var imdEntry = this._fireHarpImd(midi, freq, Math.max(peak1, peak2), now, envelopeEnd);
    if (imdEntry && imdEntry.osc) {
      imdEntry.osc.onended = (function (entry) {
        return function () {
          safeDisconnect([entry.osc, entry.gain]);
        };
      })(imdEntry);
    }

    // Cierre no-lineal tardío en notas agudas OM-27: abierto 18 kHz hasta ~0.45·tKnee
    // y desliza exponencialmente a 3.2 kHz al final de la envolvente.
    var lateLp = null;
    if (isOm27 && midi >= 74 && osc2) {
      lateLp = createFilter(ctx, 'lowpass', 18000, 0.707);
      var lateHold = now + atkEnv2 + tKneeSec * 0.45;
      if (lateLp.frequency && typeof lateLp.frequency.setValueAtTime === 'function') {
        lateLp.frequency.setValueAtTime(18000, now);
        lateLp.frequency.setValueAtTime(18000, lateHold);
        if (typeof lateLp.frequency.exponentialRampToValueAtTime === 'function') {
          lateLp.frequency.exponentialRampToValueAtTime(3200, envelopeEnd);
        } else {
          lateLp.frequency.value = 3200;
        }
      } else {
        lateLp.frequency.value = 18000;
      }
    }

    if (osc1) osc1.connect(voice1Gain);
    voice1Gain.connect(env);
    env.connect(this.harpVoice1Input);

    if (osc2) {
      if (lateLp) {
        osc2.connect(lateLp);
        lateLp.connect(voice2Gain);
      } else {
        osc2.connect(voice2Gain);
      }
    }
    voice2Gain.connect(env2);
    env2.connect(this.harpVoice2Input);

    var voice = {
      id: id,
      midi: midi,
      createdAt: now,
      sustainSec: sustain,
      voiceBlend: blend,
      velocity: velocity,
      osc1: osc1,
      osc2: osc2,
      gain1: voice1Gain,
      gain2: voice2Gain,
      env: env,
      env2: env2,
      lateLp: lateLp,
      imdOsc: imdEntry ? imdEntry.osc : null,
      imdGain: imdEntry ? imdEntry.gain : null,
      pending: (osc1 ? 1 : 0) + (osc2 ? 1 : 0),
      stopped: false,
      steal: function (fadeSec) {
        stopHarpVoice(self, voice, fadeSec);
      },
      stop: function (fadeSec) {
        stopHarpVoice(self, voice, fadeSec);
      },
    };

    function handleOscEnded(endedOsc) {
      safeDisconnect([endedOsc]);
      voice.pending -= 1;
      if (voice.pending <= 0) {
        safeDisconnect([
          voice.osc1, voice.osc2, voice.gain1, voice.gain2,
          voice.env, voice.env2, voice.lateLp, voice.imdOsc, voice.imdGain,
        ]);
        var endedMidiKey = Math.round(voice.midi);
        if (self._harpVoicesByMidi[endedMidiKey] === voice) {
          delete self._harpVoicesByMidi[endedMidiKey];
        }
        self.voicePool.release(voice.id);
      }
    }

    if (osc1) osc1.onended = function () { handleOscEnded(osc1); };
    if (osc2) osc2.onended = function () { handleOscEnded(osc2); };

    var stopTime = envelopeEnd + 0.02;
    if (osc1) {
      osc1.start(now);
      osc1.stop(stopTime);
    }
    if (osc2) {
      osc2.start(now);
      osc2.stop(stopTime);
    }

    this._harpVoicesByMidi[midiKey] = voice;
    this.voicePool.register(voice);
    return voice;
  };

  OmniSynthEngine.prototype.setHarpSustain = function (sustainSec) {
    assertFiniteNumber(sustainSec, 'harpSustain');
    this.harpSustainSec = clamp(sustainSec, HARP_SUSTAIN_MIN, HARP_SUSTAIN_MAX);
    return this.harpSustainSec;
  };

  OmniSynthEngine.prototype.muteHarp = function (fadeSec) {
    var fade = fadeSec === undefined ? MUTE_FADE_SEC : fadeSec;
    var muted = this.voicePool.muteAll(fade);
    // T19.3: MUTE debe cerrar también la compuerta de textura eléctrica
    // (soplo, diafonía y HUM) sin esperar al antiguo cierre programado.
    this._closeHarpNoiseGate(fade);
    this._harpVoicesByMidi = Object.create(null);
    return muted;
  };

  // === 3. SOLO NOTES (Keyboard MCU P03) =======================================

  function releaseSoloVoice(engine, voice) {
    if (!voice || voice.stopped) return;
    voice.stopped = true;
    voice.releasing = true;

    var now = engine._now();
    fadeParamToZero(voice.env.gain, now, SOLO_RELEASE_SEC);
    var stopTime = now + SOLO_RELEASE_SEC + 0.004;
    try {
      voice.osc.stop(stopTime);
    } catch (err) {
      // Oscilador ya detenido.
    }
  }

  OmniSynthEngine.prototype.noteOnSolo = function (midi, velocity) {
    assertFiniteNumber(midi, 'midi');
    var vel = velocity === undefined || velocity === null
      ? 1
      : (assertFiniteNumber(velocity, 'velocity'), clamp(velocity, 0, 1));
    if (vel <= 0) return null;

    var existing = this.activeSolo[midi];
    if (existing) {
      delete this.activeSolo[midi];
      releaseSoloVoice(this, existing);
    }

    var self = this;
    var ctx = this.ctx;
    var now = this._now();

    var osc = ctx.createOscillator();
    var isOm27Solo = this.circuitProfile === 'om27';
    var soloBaseWave = (this._cmosWaves && this._cmosWaves.soloKeyboard) ||
      (isOm27Solo ? this._cmosWaves.om27Chord : this._cmosWaves.om84Chord);
    var soloBank = this._phaseBanks && this._phaseBanks.soloKeyboard && this._phaseBanks.soloKeyboard.length
      ? this._phaseBanks.soloKeyboard
      : (this._phaseBanks ? (isOm27Solo ? this._phaseBanks.om27Chord : this._phaseBanks.om84Chord) : null);
    var soloFreq = this._pitchHz(midi);
    osc.setPeriodicWave(this._pickPhaseWave(soloBank, soloBaseWave, soloFreq, now));
    osc.frequency.value = soloFreq;
    if (this.vintageTuning === 'vintage' && osc.detune && typeof osc.detune.setTargetAtTime === 'function') {
      var soloDetune = this._vintageOffsetCents(3.8);
      osc.detune.setValueAtTime(soloDetune, now);
      osc.detune.setTargetAtTime(soloDetune - 1.6, now, 0.7);
    }

    var env = createGain(ctx, EXP_RAMP_FLOOR);
    var soloPeak = Math.max(SOLO_NOTE_LEVEL * vel * (1.0 + analogRand(0.045)), 0.0005);
    var soloAtk = Math.max(0.003, SOLO_ATTACK_SEC + analogRand(0.001));
    rampInExponential(env.gain, now, soloPeak, soloAtk);

    osc.connect(env);
    env.connect(this.soloInput);

    var voice = {
      midi: midi,
      velocity: vel,
      osc: osc,
      env: env,
      startedAt: now,
      releasing: false,
      stopped: false,
    };

    osc.onended = function () {
      safeDisconnect([osc, env]);
      if (self.activeSolo[midi] === voice) {
        delete self.activeSolo[midi];
      }
    };

    osc.start(now);
    this.activeSolo[midi] = voice;
    return voice;
  };

  OmniSynthEngine.prototype.noteOffSolo = function (midi) {
    var voice = this.activeSolo[midi];
    if (!voice) return false;
    delete this.activeSolo[midi];
    releaseSoloVoice(this, voice);
    return true;
  };

  // === 4. AUTO-BASS (MCU P04) =================================================

  function stopBassVoice(engine, voice, fadeSec) {
    if (!voice || voice.stopped) return;
    voice.stopped = true;

    var now = engine._now();
    var fade = normalizeFade(fadeSec, MUTE_FADE_SEC);
    fadeParamToZero(voice.env.gain, now, fade);
    try {
      voice.osc.stop(now + fade + 0.004);
    } catch (err) {
      // Oscilador ya detenido.
    }
  }

  OmniSynthEngine.prototype.triggerBass = function (midi, durationSec, velocity, when) {
    assertFiniteNumber(midi, 'midi');
    var duration = durationSec === undefined || durationSec === null
      ? BASS_DEFAULT_DURATION_SEC
      : (assertFiniteNumber(durationSec, 'durationSec'), Math.max(0.05, durationSec));
    var vel = velocity === undefined || velocity === null
      ? 1
      : (assertFiniteNumber(velocity, 'velocity'), clamp(velocity, 0, 1));
    if (vel <= 0) return null;

    var self = this;
    var ctx = this.ctx;
    // Programación sample-accurate en el reloj de Web Audio (`when` opcional).
    var now = (typeof when === 'number' && Number.isFinite(when)) ? when : this._now();

    var osc = ctx.createOscillator();
    osc.setPeriodicWave(this._cmosWaves.bass);
    osc.frequency.value = this._pitchHz(midi);
    if (this.vintageTuning === 'vintage' && osc.detune && typeof osc.detune.setValueAtTime === 'function') {
      osc.detune.setValueAtTime(this._vintageOffsetCents(2.5), now);
    }

    var env = createGain(ctx, EXP_RAMP_FLOOR);
    var peak = Math.max(BASS_NOTE_LEVEL * vel, 0.0005);
    env.gain.setValueAtTime(EXP_RAMP_FLOOR, now);
    env.gain.exponentialRampToValueAtTime(peak, now + BASS_ATTACK_SEC);
    env.gain.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, now + duration);
    env.gain.linearRampToValueAtTime(0, now + duration + 0.003);

    // T18.2: sin biquads sintéticos por voz; la red pasiva real del perfil da el timbre.
    osc.connect(env);
    env.connect(this.autoBassInput);

    var voice = {
      midi: midi,
      durationSec: duration,
      createdAt: now,
      osc: osc,
      env: env,
      stopped: false,
      stopBass: function (fadeSec) { stopBassVoice(self, voice, fadeSec); },
    };

    osc.onended = function () {
      safeDisconnect([osc, env]);
      var index = self.activeBass.indexOf(voice);
      if (index !== -1) self.activeBass.splice(index, 1);
    };

    osc.start(now);
    osc.stop(now + duration + 0.02);
    this.activeBass.push(voice);
    return voice;
  };

  OmniSynthEngine.prototype.pulseChord = function (intensity, when) {
    if (!this.chordPulseGain || !this.chordPulseGain.gain) return;
    var level = typeof intensity === 'number' && Number.isFinite(intensity)
      ? clamp(intensity, 0.2, 1.0)
      : 0.8;
    var now = (typeof when === 'number' && Number.isFinite(when)) ? when : this._now();
    var gain = this.chordPulseGain.gain;
    var held = cancelAndHold(gain, now);
    if (!held) {
      // Fallback sin cancelAndHoldAtTime: retener el valor actual antes de cancelar.
      var current = (typeof gain.value === 'number' && Number.isFinite(gain.value))
        ? gain.value
        : 1.0;
      if (current < 0) current = 0;
      cancelScheduledIfAvailable(gain, now);
      if (typeof gain.setValueAtTime === 'function') gain.setValueAtTime(current, now);
    }
    if (typeof gain.linearRampToValueAtTime === 'function') {
      var peak = Math.min(1.22, 1.0 + 0.22 * level);
      gain.linearRampToValueAtTime(peak, now + 0.012);
      gain.exponentialRampToValueAtTime(0.68, now + 0.14);
      gain.exponentialRampToValueAtTime(1.0, now + 0.24);
    }
  };

  // Mantenidos por compatibilidad con llamadas legacy (sin duplicar 66 Hz sobre acordes).
  OmniSynthEngine.prototype.startSustainedBass = function () {
    this.setChordBassEnabled(true);
    return null;
  };

  OmniSynthEngine.prototype.stopSustainedBass = function () {
    this.setChordBassEnabled(false);
    return false;
  };

  // === Volúmenes, recarga de armónicos, pánico y limpieza =====================

  OmniSynthEngine.prototype.setVolumes = function (volumes) {
    if (!volumes || typeof volumes !== 'object') {
      throw new TypeError('OmniSynthEngine: setVolumes espera un objeto');
    }
    var now = this._now();
    var entries = [
      ['chord', this.chordBus],
      ['harp', this.harpBus],
      ['solo', this.soloBus],
      ['bass', this.bassBus],
    ];
    for (var i = 0; i < entries.length; i++) {
      var key = entries[i][0];
      var bus = entries[i][1];
      if (volumes[key] === undefined) continue;
      assertFiniteNumber(volumes[key], key + ' volume');
      var value = clamp(volumes[key], 0, 1);
      if (typeof bus.gain.setTargetAtTime === 'function') {
        bus.gain.setTargetAtTime(value, now, 0.01);
      } else {
        bus.gain.value = value;
      }
    }
    return this;
  };

  OmniSynthEngine.prototype.reloadHarmonics = function (newModel) {
    validateHarmonicsModel(newModel);
    var newWaves = buildPeriodicWaves(this.ctx, newModel);
    var newVoicing = readVoicing(newModel);
    var now = this._now();

    this.model = newModel;
    this.waves = newWaves;
    this.voicing = newVoicing;
    this._buildCmosWaves();
    this._buildPhaseBanks();

    this.outputLowCut.frequency.setValueAtTime(newVoicing.outputLowCutHz, now);
    var targetHighCut = this.vintageTuning === 'vintage'
      ? Math.min(newVoicing.outputHighCutHz, 11500)
      : newVoicing.outputHighCutHz;
    this.outputHighCut.frequency.setValueAtTime(targetHighCut, now);
    this._updateVintageMasterCharacter();
    return true;
  };

  OmniSynthEngine.prototype.panicAllNotesOff = function () {
    this.stopChord(MUTE_FADE_SEC);
    this.muteHarp(MUTE_FADE_SEC);
    this._harpVoicesByMidi = Object.create(null);

    var soloNotes = Object.keys(this.activeSolo);
    for (var i = 0; i < soloNotes.length; i++) {
      var soloVoice = this.activeSolo[soloNotes[i]];
      delete this.activeSolo[soloNotes[i]];
      releaseSoloVoice(this, soloVoice);
    }

    var bassCopy = this.activeBass.slice();
    for (var b = 0; b < bassCopy.length; b++) {
      stopBassVoice(this, bassCopy[b], MUTE_FADE_SEC);
    }

    // T19.3: cierre anti-clic de la compuerta de textura eléctrica.
    this._closeHarpNoiseGate(MUTE_FADE_SEC);
  };

  OmniSynthEngine.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    this.panicAllNotesOff();
    if (this._q10Started && this._q10Osc) {
      try { this._q10Osc.stop(); } catch (err) { /* ignore */ }
      this._q10Started = false;
    }
    if (this._harpHissStarted && this._harpHissSrc) {
      try { this._harpHissSrc.stop(); } catch (err) { /* ignore */ }
      this._harpHissStarted = false;
    }
    if (this._humOsc60) {
      try { this._humOsc60.stop(); } catch (err) { /* ignore */ }
    }
    if (this._humOsc120) {
      try { this._humOsc120.stop(); } catch (err) { /* ignore */ }
    }
    for (var t = 0; t < this._activeTransients.length; t++) {
      var transient = this._activeTransients[t];
      if (transient && transient.src) {
        try { transient.src.stop(); } catch (err) { /* ignore */ }
      }
    }
    safeDisconnect(this._humPendingCleanup);
    safeDisconnect(this._activeTransients.map(function (entry) {
      return entry ? [entry.src, entry.gain] : [];
    }).reduce(function (acc, pair) { return acc.concat(pair); }, []));
    this._activeTransients = [];
    this._humPendingCleanup = [];
    var humNodes = [this._humOsc60, this._humOsc120, this._humOsc120Gain, this._humGain];
    this._humOsc60 = null;
    this._humOsc120 = null;
    this._humOsc120Gain = null;
    this._humGain = null;
    safeDisconnect([
      this._q10Osc, this._q10Lp, this._q10Depth, this._q10GainDepth, this._q10AmpDepth,
      this._q10LowShelfDepth, this._q10AllPassDepth,
      this._harpNoiseGate, this._harpHissSrc, this._harpHissHp, this._harpHissLp,
      this._harpHissLevel, this._om27CrosstalkHp, this._om27CrosstalkLp,
      this._om27CrosstalkGain,
      humNodes[0], humNodes[1], humNodes[2], humNodes[3],
      this.chordInput, this.chordTilt, this.chordBassInput, this.chordBassBus, this.chordPulseGain,
      this.harpVoice1Input, this.harpVoice2Input, this.harpV1LowShelf, this.harpLcShaper,
      this.harpV1AllPass, this.harpV1Shimmer,
      this.soloInput, this.soloMakeup, this.autoBassInput,
      this.chordBus, this.harpBus, this.soloBus, this.bassBus,
      this.mixBus, this.masterIn, this.masterWarmth, this.masterMakeup,
      this.speakerHp, this.speakerBox, this.speakerCone, this.speakerLp, this.speakerMakeup,
      this.outputLowCut, this.outputHighCut, this.outputNode,
    ]);
    safeDisconnect(this._chordChainNodes);
    safeDisconnect(this._chordBassChainNodes);
    safeDisconnect(this._soloChainNodes);
    safeDisconnect(this._autoBassChainNodes);
    safeDisconnect(this._harpV1ChainNodes);
    safeDisconnect(this._harpV2ChainNodes);
    safeDisconnect(this._masterNodes);
  };

  OmniSynthEngine.prototype.disconnect = OmniSynthEngine.prototype.destroy;

  // Constantes y alias estáticos.
  OmniSynthEngine.OmniSynthEngine = OmniSynthEngine;
  OmniSynthEngine.SynthEngine = OmniSynthEngine;
  OmniSynthEngine.EXP_RAMP_FLOOR = EXP_RAMP_FLOOR;
  OmniSynthEngine.MAX_HARP_VOICES = MAX_HARP_VOICES;
  OmniSynthEngine.CHORD_CROSSFADE_SEC = CHORD_CROSSFADE_SEC;
  OmniSynthEngine.CHORD_RELEASE_SEC = CHORD_RELEASE_SEC;
  OmniSynthEngine.HARP_ATTACK_SEC = HARP_ATTACK_SEC;
  OmniSynthEngine.SOLO_ATTACK_SEC = SOLO_ATTACK_SEC;
  OmniSynthEngine.SOLO_RELEASE_SEC = SOLO_RELEASE_SEC;
  OmniSynthEngine.BASS_FILTER_START_HZ = BASS_FILTER_START_HZ;
  OmniSynthEngine.BASS_FILTER_END_HZ = BASS_FILTER_END_HZ;
  OmniSynthEngine.BASS_FILTER_DECAY_SEC = BASS_FILTER_DECAY_SEC;
  OmniSynthEngine.BASS_WARM_HZ = BASS_WARM_HZ;
  OmniSynthEngine.MUTE_FADE_SEC = MUTE_FADE_SEC;
  OmniSynthEngine.MASTER_INPUT_HEADROOM = MASTER_INPUT_HEADROOM;
  OmniSynthEngine.MASTER_MAKEUP_BASE = MASTER_MAKEUP_BASE;
  OmniSynthEngine.MASTER_MAKEUP_OM27 = MASTER_MAKEUP_OM27;
  OmniSynthEngine.createSynthEngine = function (audioCtx, harmonicsModel) {
    return new OmniSynthEngine(audioCtx, harmonicsModel);
  };

  return OmniSynthEngine;
});
