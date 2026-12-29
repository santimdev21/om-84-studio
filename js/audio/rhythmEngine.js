/*!
 * OM-84 Studio — Caja de Ritmos Analógica OM-84 y Auto-Bass (T4.1)
 *
 * Reloj Lookahead Scheduler sin jitter sobre audioCtx.currentTime:
 *   - INVARIANT: LOOKAHEAD_MS = 25, SCHEDULE_AHEAD_SEC = 0.1.
 *   - 10 patrones exactos del OM-84 (9 en 4/4 de 16 pasos + Waltz 3/4 de 12 pasos).
 *   - Swing real en `blues` (0.28) y `swing` (0.32) desplazando los pasos impares.
 *   - Batería Twin-T calibrada por perfil (T18.4, `DRUM_SPECS`): BD 88→85.5 Hz (OM-84) /
 *     84→81.8 Hz (OM-27), SD 276→266 Hz / 256→247 Hz con ruido avalancha 12.9/12.15 kHz,
 *     HH 12.37/12.2 kHz, CL 2090→2048 Hz / 2030→1995 Hz, CY 195 ms / 170 ms y apertura
 *     `_drumAir` a `16 kHz`; rim y conga conservan su resonador propio.
 *   - AUTO-BASS vía callback/synthEngine.triggerBass y pulso de acorde rítmico.
 *   - SYNCHRO START: `setSynchroStart(true)` + `triggerSynchroIfArmed()`.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniRhythmEngine = RhythmEngine
 *   - Node.js:   module.exports = RhythmEngine
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniRhythmEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // INVARIANT: cadencia del Lookahead Scheduler (no cambiar sin prueba de regresión).
  var LOOKAHEAD_MS = 25;
  // INVARIANT: ventana de programación anticipada sobre audioCtx.currentTime.
  var SCHEDULE_AHEAD_SEC = 0.1;

  // INVARIANT: piso seguro para rampas exponenciales (Web Audio lanza RangeError con 0).
  var EXP_RAMP_FLOOR = 0.0001;

  var MIN_TEMPO = 48;
  var MAX_TEMPO = 200;
  var DEFAULT_TEMPO = 112;
  var DEFAULT_VOLUME = 0.65;
  var START_OFFSET_SEC = 0.03;
  var NOISE_BUFFER_SEC = 1.0;

  // Frecuencias inarmónicas clásicas del hi-hat analógico (tipo CR-78 / TR-808).
  var HAT_FREQS = Object.freeze([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]);
  var VOICE_KEYS = Object.freeze(['kick', 'snare', 'hatClosed', 'hatOpen', 'rim', 'clave', 'conga']);

  // INVARIANT: tabla forense congelada de batería Twin-T (T18.4) medida en samples reales
  // OM-84 / OM-27. Cualquier cambio de frecuencias o decaimientos debe venir de nueva medición.
  var DRUM_SPECS = Object.freeze({
    om84: Object.freeze({
      kickStartHz: 88.0, kickEndHz: 85.5, kickSweepSec: 0.008, kickDecaySec: 0.135,
      kickClickStartHz: 165.0, kickClickEndHz: 92.0, kickClickDecaySec: 0.007, kickClickPeak: 0.16,
      snareStartHz: 276.0, snareEndHz: 266.0, snareSweepSec: 0.006, snareBodyDecaySec: 0.042,
      snareNoiseBpHz: 12900.0, snareNoiseBpQ: 3.2, snareNoiseHpHz: 7500.0, snareHissGain: 0.18, snareNoiseDecaySec: 0.046,
      hatClosedBpHz: 12370.0, hatClosedBpQ: 3.6, hatClosedDecaySec: 0.036,
      hatOpenBpHz: 12550.0, hatOpenBpQ: 3.2, hatOpenDecaySec: 0.195,
      hatHpHz: 7800.0, hatHissGain: 0.18,
      claveStartHz: 2090.0, claveEndHz: 2048.0, claveDecaySec: 0.040, claveTickHz: 13200.0, claveTickPeak: 0.08,
    }),
    om27: Object.freeze({
      kickStartHz: 84.0, kickEndHz: 81.8, kickSweepSec: 0.008, kickDecaySec: 0.125,
      kickClickStartHz: 155.0, kickClickEndHz: 88.0, kickClickDecaySec: 0.007, kickClickPeak: 0.15,
      snareStartHz: 256.0, snareEndHz: 247.0, snareSweepSec: 0.006, snareBodyDecaySec: 0.040,
      snareNoiseBpHz: 12150.0, snareNoiseBpQ: 3.0, snareNoiseHpHz: 7200.0, snareHissGain: 0.20, snareNoiseDecaySec: 0.044,
      hatClosedBpHz: 12200.0, hatClosedBpQ: 3.4, hatClosedDecaySec: 0.042,
      hatOpenBpHz: 12300.0, hatOpenBpQ: 3.2, hatOpenDecaySec: 0.170,
      hatHpHz: 7600.0, hatHissGain: 0.18,
      claveStartHz: 2030.0, claveEndHz: 1995.0, claveDecaySec: 0.038, claveTickHz: 12500.0, claveTickPeak: 0.07,
    }),
  });

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function assertFiniteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('OmniRhythmEngine: ' + label + ' debe ser un número finito');
    }
  }

  function safeDisconnect(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || typeof node.disconnect !== 'function') continue;
      try {
        node.disconnect();
      } catch (err) {
        // Nodo ya desconectado: continuar con la limpieza del resto.
      }
    }
  }

  function createGain(ctx, value) {
    var node = ctx.createGain();
    if (value !== undefined && node.gain) node.gain.value = value;
    return node;
  }

  function createFilter(ctx, type, frequency, q, gainDb) {
    var node = ctx.createBiquadFilter();
    node.type = type;
    if (node.frequency) node.frequency.value = frequency;
    if (q !== undefined && node.Q) node.Q.value = q;
    if (gainDb !== undefined && node.gain) node.gain.value = gainDb;
    return node;
  }

  function hitJitter(span) {
    return (Math.random() * 2 - 1) * span;
  }

  function createAnalogDrumCurve(drive, samples) {
    var n = samples || 1024;
    var curve = new Float32Array(n);
    var k = drive || 1.45;
    var norm = Math.tanh(k);
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / (n - 1) - 1;
      // Asimetría suave tipo transistor BJT (2.º armónico cálido + compresión de picos)
      var y = Math.tanh(x * k + 0.08 * x * x) / norm;
      curve[i] = y;
    }
    return curve;
  }

  // INVARIANT: toda envolvente percusiva nace en EXP_RAMP_FLOOR y cierra en 0 con rampa lineal.
  function applyPercussiveEnvelope(param, time, peak, attackSec, decaySec) {
    var safePeak = Math.max(peak, EXP_RAMP_FLOOR);
    param.setValueAtTime(EXP_RAMP_FLOOR, time);
    param.exponentialRampToValueAtTime(safePeak, time + attackSec);
    param.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, time + attackSec + decaySec);
    param.linearRampToValueAtTime(0, time + attackSec + decaySec + 0.003);
  }

  function cancelAndHoldParam(param, time) {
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

  // INVARIANT: fade anti-clic até EXP_RAMP_FLOOR antes de cerrar en 0 (nunca exponencial a 0).
  function fadeOutParam(param, now, fadeSec) {
    if (!param) return;
    try {
      var held = cancelAndHoldParam(param, now);
      if (!held) {
        // Sin cancelAndHoldAtTime: leer el nivel antes de cancelar las rampas.
        var current = param.value;
        if (typeof current !== 'number' || !Number.isFinite(current)) current = EXP_RAMP_FLOOR;
        current = Math.max(Math.abs(current), EXP_RAMP_FLOOR);
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') param.setValueAtTime(current, now);
      }
      if (typeof param.exponentialRampToValueAtTime === 'function') {
        param.exponentialRampToValueAtTime(EXP_RAMP_FLOOR, now + fadeSec);
        param.linearRampToValueAtTime(0, now + fadeSec + 0.003);
      } else {
        param.value = 0;
      }
    } catch (err) {
      try {
        param.value = 0;
      } catch (err2) {
        // Parámetro no escribible en mocks/entornos restringidos.
      }
    }
  }

  /**
   * Patrones exactos de los 10 ritmos OM-84.
   * Cada voz es una cadena de `steps` caracteres: 'x' = golpe, '-' = silencio.
   * `bass`: dígitos 0..3 indexan el patrón de Auto-Bass [raíz, 5.ª, 3.ª, 7.ª/8.ª].
   * `swing`: retardo del paso impar como fracción del paso (blues 0.28, swing 0.32).
   */
  var PATTERNS = Object.freeze({
    rock1: Object.freeze({
      id: 'rock1',
      name: 'Rock 1',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x-------x---x---',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
      }),
      bass: '0---0---1---3---',
      chordPulse: '----x-------x---',
    }),
    rock2: Object.freeze({
      id: 'rock2',
      name: 'Rock 2',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x--x----x--x----',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
        hatOpen: '--------------x-',
      }),
      bass: '0---0---1---2---',
      chordPulse: '----x-------x---',
    }),
    disco: Object.freeze({
      id: 'disco',
      name: 'Disco',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x---x---x---x---',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
        hatOpen: '--x---x---x---x-',
      }),
      bass: '0---1---0---2---',
      chordPulse: '--x---x---x---x-',
    }),
    latin: Object.freeze({
      id: 'latin',
      name: 'Latin',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x-------x-------',
        clave: 'x--x--x---x-x---',
        conga: '---x--x---x--x-x',
        hatClosed: 'x-x-x-x-x-x-x-x-',
        rim: '----x-------x---',
      }),
      bass: '0--0-1--0--2-3--',
      chordPulse: '--x---x---x---x-',
    }),
    country: Object.freeze({
      id: 'country',
      name: 'Country',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x-------x-------',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
        rim: '--------x-------',
      }),
      bass: '0---0---1---2---',
      chordPulse: 'x---x---x---x---',
    }),
    march: Object.freeze({
      id: 'march',
      name: 'March',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x---x---x---x---',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
        rim: '--------x-------',
      }),
      bass: '0---0---1---0---',
      chordPulse: '----x-------x---',
    }),
    tango: Object.freeze({
      id: 'tango',
      name: 'Tango',
      steps: 16,
      swing: 0,
      voices: Object.freeze({
        kick: 'x---x---x---x---',
        rim: 'x---x-x-x---x-x-',
        conga: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
      }),
      bass: '0---0---1---2---',
      chordPulse: 'x---x---x---x---',
    }),
    blues: Object.freeze({
      id: 'blues',
      name: 'Blues',
      steps: 16,
      swing: 0.28,
      voices: Object.freeze({
        kick: 'x-------x--x----',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
      }),
      bass: '0---1---2---3---',
      chordPulse: '----x-------x---',
    }),
    swing: Object.freeze({
      id: 'swing',
      name: 'Swing',
      steps: 16,
      swing: 0.32,
      voices: Object.freeze({
        kick: 'x-------x-------',
        snare: '----x-------x---',
        hatClosed: 'x-x-x-x-x-x-x-x-',
      }),
      bass: '0---1---2---3---',
      chordPulse: '--x---x---x---x-',
    }),
    waltz: Object.freeze({
      id: 'waltz',
      name: 'Waltz',
      steps: 12,
      swing: 0,
      voices: Object.freeze({
        kick: 'x-----------',
        rim: '----x---x---',
        hatClosed: 'x-x-x-x-x-x-',
      }),
      bass: '0-----1-----',
      chordPulse: '----x---x---',
    }),
  });

  var RHYTHM_IDS = Object.freeze(Object.keys(PATTERNS));

  function createNoiseBuffer(ctx) {
    var sampleRate = typeof ctx.sampleRate === 'number' && ctx.sampleRate > 0
      ? ctx.sampleRate
      : 44100;
    var length = Math.max(1, Math.floor(sampleRate * NOISE_BUFFER_SEC));
    var buffer = ctx.createBuffer(1, length, sampleRate);
    var data = buffer.getChannelData(0);
    var seed = 0x84;
    for (var i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    return buffer;
  }

  /**
   * @param {AudioContext|OfflineAudioContext} audioCtx Contexto Web Audio.
   * @param {Object} [options] { synthEngine, onBass, onChordPulse, onStep, style, tempo, volume, autoBass, bassNotes }
   */
  function RhythmEngine(audioCtx, options) {
    if (!(this instanceof RhythmEngine)) {
      return new RhythmEngine(audioCtx, options);
    }

    if (!audioCtx || typeof audioCtx !== 'object') {
      throw new TypeError('OmniRhythmEngine: audioCtx requerido');
    }
    if (typeof audioCtx.createGain !== 'function' ||
        typeof audioCtx.createOscillator !== 'function' ||
        typeof audioCtx.createBiquadFilter !== 'function' ||
        typeof audioCtx.createBufferSource !== 'function' ||
        typeof audioCtx.createBuffer !== 'function') {
      throw new TypeError('OmniRhythmEngine: audioCtx no expone la API Web Audio necesaria');
    }

    var opts = options && typeof options === 'object' ? options : {};

    this.ctx = audioCtx;
    this._noiseBuffer = createNoiseBuffer(audioCtx);

    this._volume = DEFAULT_VOLUME;
    this.outputNode = createGain(audioCtx, this._volume);

    // T11.4 — Bus analógico compartido de batería: solo saturación BJT suave y roll-off natural.
    this._drumBus = createGain(audioCtx, 1.35);
    // T18.4: abre el techo a 16 kHz para no recortar el tanque avalancha real (12.2–12.9 kHz).
    this._drumAir = createFilter(audioCtx, 'lowpass', 16000, 0.65);
    this._drumDrive = null;
    if (typeof audioCtx.createWaveShaper === 'function') {
      this._drumDrive = audioCtx.createWaveShaper();
      this._drumDrive.curve = createAnalogDrumCurve(1.45, 1024);
      this._drumDrive.oversample = '2x';
      this._drumBus.connect(this._drumDrive);
      this._drumDrive.connect(this._drumAir);
    } else {
      this._drumBus.connect(this._drumAir);
    }
    this._drumAir.connect(this.outputNode);

    this._styleId = 'rock1';
    this._pattern = PATTERNS.rock1;
    this._tempo = DEFAULT_TEMPO;
    this._running = false;
    this._stepIndex = 0;
    this._nextStepTime = 0;
    this._timerId = null;
    this._timers = [];
    this._voices = [];
    this._synchroArmed = false;
    this._destroyed = false;

    this._synthEngine = opts.synthEngine || null;
    this._onStep = typeof opts.onStep === 'function' ? opts.onStep : null;
    this._onBass = typeof opts.onBass === 'function' ? opts.onBass : null;
    this._onChordPulse = typeof opts.onChordPulse === 'function' ? opts.onChordPulse : null;
    this._autoBass = opts.autoBass !== false;
    this._bassNotes = null;
    this._circuitProfile = opts.circuitProfile === 'om27' ? 'om27' : 'om84';

    if (typeof opts.tempo === 'number') this.setTempo(opts.tempo);
    if (typeof opts.volume === 'number') this.setVolume(opts.volume);
    if (typeof opts.style === 'string') this.setStyle(opts.style);
    if (Array.isArray(opts.bassNotes)) this.setBassNotes(opts.bassNotes);
  }

  RhythmEngine.prototype._now = function () {
    return typeof this.ctx.currentTime === 'number' && Number.isFinite(this.ctx.currentTime)
      ? this.ctx.currentTime
      : 0;
  };

  RhythmEngine.prototype._stepDuration = function () {
    return 60 / this._tempo / 4;
  };

  RhythmEngine.prototype._scheduledTimeFor = function (gridTime, stepIndex) {
    var swing = this._pattern.swing;
    if (swing > 0 && (stepIndex % 2) === 1) {
      return gridTime + swing * this._stepDuration();
    }
    return gridTime;
  };

  RhythmEngine.prototype._defer = function (time, fn) {
    var now = this._now();
    var delayMs = Math.max(0, (time - now) * 1000);
    if (delayMs <= 1) {
      fn();
      return;
    }
    var self = this;
    var id = setTimeout(function () {
      var index = self._timers.indexOf(id);
      if (index !== -1) self._timers.splice(index, 1);
      if (self._running) fn();
    }, delayMs);
    this._timers.push(id);
  };

  RhythmEngine.prototype._clearTimers = function () {
    for (var i = 0; i < this._timers.length; i++) {
      clearTimeout(this._timers[i]);
    }
    this._timers.length = 0;
  };

  /**
   * Registra una voz (fuentes + envolventes) para poder cancelarla en stop()/setStyle()
   * y desconectar todos sus nodos cuando termina su última fuente.
   */
  RhythmEngine.prototype._registerVoice = function (startTime, envGains, nodes, sources) {
    var self = this;
    var record = {
      startTime: startTime,
      envGains: envGains,
      nodes: nodes,
      sources: sources,
      cancelled: false,
    };
    var remaining = sources.length;
    function handleEnded() {
      remaining -= 1;
      if (remaining > 0) return;
      safeDisconnect(nodes);
      var index = self._voices.indexOf(record);
      if (index !== -1) self._voices.splice(index, 1);
    }
    for (var i = 0; i < sources.length; i++) {
      sources[i].onended = handleEnded;
    }
    this._voices.push(record);
    return record;
  };

  /**
   * Cancela todas las voces programadas o sonando:
   *   - Futuras (dentro de la ventana lookahead): stop inmediato + desconexión -> nunca suenan.
   *   - Activas: fade anti-clic de 12 ms y stop a los 20 ms (limpieza en onended).
   */
  RhythmEngine.prototype._cancelAllVoices = function () {
    if (this._voices.length === 0) return;
    var now = this._now();
    var voices = this._voices.slice();
    for (var i = 0; i < voices.length; i++) {
      var voice = voices[i];
      if (voice.cancelled) continue;
      voice.cancelled = true;
      if (voice.startTime > now + 0.001) {
        for (var s = 0; s < voice.sources.length; s++) {
          try {
            voice.sources[s].onended = null;
          } catch (err) {
            // Ignorar fuentes sin callback escribible.
          }
          try {
            voice.sources[s].stop(now);
          } catch (err) {
            // Fuente sin stop disponible o ya detenida.
          }
        }
        safeDisconnect(voice.nodes);
        var index = this._voices.indexOf(voice);
        if (index !== -1) this._voices.splice(index, 1);
      } else {
        for (var e = 0; e < voice.envGains.length; e++) {
          fadeOutParam(voice.envGains[e], now, 0.012);
        }
        for (var s2 = 0; s2 < voice.sources.length; s2++) {
          try {
            voice.sources[s2].stop(now + 0.02);
          } catch (err) {
            // Fuente ya detenida.
          }
        }
      }
    }
  };

  // === Voces de batería analógica (IC 4011UBP Twin-T + LC 12.78 kHz) =========

  RhythmEngine.prototype._startNoise = function (source, time, duration) {
    var maxOffset = Math.max(0.01, NOISE_BUFFER_SEC - Math.min(duration, NOISE_BUFFER_SEC * 0.7) - 0.02);
    var offset = Math.random() * maxOffset;
    try {
      source.start(time, offset, duration);
    } catch (err) {
      source.start(time);
    }
  };

  RhythmEngine.prototype._triggerKick = function (time) {
    var ctx = this.ctx;
    var spec = DRUM_SPECS[this._circuitProfile];
    var pitchScale = 1.0 + hitJitter(0.014);
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    // T18.4: resonador Twin-T calibrado por perfil (OM-84 88→85.5 Hz / OM-27 84→81.8 Hz).
    osc.frequency.setValueAtTime(spec.kickStartHz * pitchScale, time);
    osc.frequency.exponentialRampToValueAtTime(spec.kickEndHz * pitchScale, time + spec.kickSweepSec);

    var env = createGain(ctx, EXP_RAMP_FLOOR);
    var decay = spec.kickDecaySec + hitJitter(0.012);
    applyPercussiveEnvelope(env.gain, time, 0.94 + hitJitter(0.03), 0.0008, decay);

    // Pulso de disparo CMOS a través del condensador (golpe cálido de baqueta analógica)
    var pulse = ctx.createOscillator();
    pulse.type = 'triangle';
    pulse.frequency.setValueAtTime(spec.kickClickStartHz * pitchScale, time);
    pulse.frequency.exponentialRampToValueAtTime(spec.kickClickEndHz, time + spec.kickClickDecaySec);
    var pulseLp = createFilter(ctx, 'lowpass', 620, 0.8);
    var pulseEnv = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(pulseEnv.gain, time, spec.kickClickPeak, 0.0005, spec.kickClickDecaySec);

    osc.connect(env);
    env.connect(this._drumBus);
    pulse.connect(pulseLp);
    pulseLp.connect(pulseEnv);
    pulseEnv.connect(this._drumBus);

    osc.start(time);
    osc.stop(time + decay + 0.06);
    pulse.start(time);
    pulse.stop(time + spec.kickClickDecaySec + 0.03);

    this._registerVoice(
      time,
      [env.gain, pulseEnv.gain],
      [osc, env, pulse, pulseLp, pulseEnv],
      [osc, pulse]
    );
  };

  RhythmEngine.prototype._triggerSnare = function (time) {
    var ctx = this.ctx;
    var spec = DRUM_SPECS[this._circuitProfile];
    var pitchScale = 1.0 + hitJitter(0.018);
    // T18.4: cuerpo Twin-T calibrado (OM-84 276→266 Hz / OM-27 256→247 Hz).
    var body = ctx.createOscillator();
    body.type = 'sine';
    body.frequency.setValueAtTime(spec.snareStartHz * pitchScale, time);
    body.frequency.exponentialRampToValueAtTime(spec.snareEndHz * pitchScale, time + spec.snareSweepSec);
    var bodyEnv = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(bodyEnv.gain, time, 0.56 + hitJitter(0.03), 0.0007, spec.snareBodyDecaySec + hitJitter(0.006));

    // Ruido avalancha puro: un solo BufferSource en paralelo a tanque LC + HPF del perfil.
    var noiseDur = spec.snareNoiseDecaySec + 0.06;
    var noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer;
    var noiseLC = createFilter(ctx, 'bandpass', spec.snareNoiseBpHz, spec.snareNoiseBpQ);
    var noiseHP = createFilter(ctx, 'highpass', spec.snareNoiseHpHz, 0.707);
    var hissGain = createGain(ctx, spec.snareHissGain);
    var noiseEnv = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(noiseEnv.gain, time, 0.66 + hitJitter(0.04), 0.0006, spec.snareNoiseDecaySec + hitJitter(0.005));

    body.connect(bodyEnv);
    bodyEnv.connect(this._drumBus);

    noise.connect(noiseLC);
    noise.connect(noiseHP);
    noiseLC.connect(noiseEnv);
    noiseHP.connect(hissGain);
    hissGain.connect(noiseEnv);
    noiseEnv.connect(this._drumBus);

    body.start(time);
    body.stop(time + spec.snareBodyDecaySec + 0.05);
    this._startNoise(noise, time, noiseDur);

    this._registerVoice(
      time,
      [bodyEnv.gain, noiseEnv.gain],
      [body, bodyEnv, noise, noiseLC, noiseHP, hissGain, noiseEnv],
      [body, noise]
    );
  };

  RhythmEngine.prototype._triggerHat = function (time, open) {
    var ctx = this.ctx;
    var spec = DRUM_SPECS[this._circuitProfile];
    // T18.4: HH OM-84 12.37 kHz / OM-27 12.2 kHz; CY 195 ms / 170 ms (HH 36 / 42 ms).
    var baseDecay = open ? spec.hatOpenDecaySec : spec.hatClosedDecaySec;
    var decay = Math.max(0.02, baseDecay * (1.0 + hitJitter(0.06)));
    var peak = (open ? 0.44 : 0.39) * (1.0 + hitJitter(0.05));
    var dur = decay + 0.06;

    // Ruido avalancha puro: un solo BufferSource en paralelo a tanque LC + HPF del perfil.
    var noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer;
    var noiseLC = createFilter(
      ctx,
      'bandpass',
      open ? spec.hatOpenBpHz : spec.hatClosedBpHz,
      open ? spec.hatOpenBpQ : spec.hatClosedBpQ
    );
    var noiseHP = createFilter(ctx, 'highpass', spec.hatHpHz, 0.707);
    var hissGain = createGain(ctx, spec.hatHissGain);
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(env.gain, time, peak, 0.0006, decay);

    noise.connect(noiseLC);
    noise.connect(noiseHP);
    noiseLC.connect(env);
    noiseHP.connect(hissGain);
    hissGain.connect(env);
    env.connect(this._drumBus);

    this._startNoise(noise, time, dur);

    this._registerVoice(
      time,
      [env.gain],
      [noise, noiseLC, noiseHP, hissGain, env],
      [noise]
    );
  };

  RhythmEngine.prototype._triggerResonator = function (time, frequency, peak, decay, waveform) {
    var ctx = this.ctx;
    var f = frequency * (1.0 + hitJitter(0.012));
    var osc = ctx.createOscillator();
    osc.type = waveform || 'sine';
    osc.frequency.setValueAtTime(f * 1.045, time);
    osc.frequency.exponentialRampToValueAtTime(f, time + 0.005);
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(env.gain, time, peak * (1.0 + hitJitter(0.04)), 0.0008, decay);
    osc.connect(env);
    env.connect(this._drumBus);
    osc.start(time);
    osc.stop(time + decay + 0.05);
    this._registerVoice(time, [env.gain], [osc, env], [osc]);
  };

  RhythmEngine.prototype._triggerRim = function (time) {
    var ctx = this.ctx;
    var pitchScale = 1.0 + hitJitter(0.015);
    var osc1 = ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(510 * pitchScale, time);
    osc1.frequency.exponentialRampToValueAtTime(475 * pitchScale, time + 0.006);
    var osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(1720 * pitchScale, time);
    var sum = createGain(ctx, 0.62);
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(env.gain, time, 0.35 + hitJitter(0.02), 0.0007, 0.030);

    var click = ctx.createBufferSource();
    click.buffer = this._noiseBuffer;
    var clickBp = createFilter(ctx, 'bandpass', 3200, 1.8);
    var clickEnv = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(clickEnv.gain, time, 0.16, 0.0004, 0.009);

    osc1.connect(sum);
    osc2.connect(sum);
    sum.connect(env);
    env.connect(this._drumBus);
    click.connect(clickBp);
    clickBp.connect(clickEnv);
    clickEnv.connect(this._drumBus);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.08);
    osc2.stop(time + 0.08);
    this._startNoise(click, time, 0.03);

    this._registerVoice(
      time,
      [env.gain, clickEnv.gain],
      [osc1, osc2, sum, env, click, clickBp, clickEnv],
      [osc1, osc2, click]
    );
  };

  RhythmEngine.prototype._triggerClave = function (time) {
    var ctx = this.ctx;
    var spec = DRUM_SPECS[this._circuitProfile];
    var pitchScale = 1.0 + hitJitter(0.012);
    // T18.4: Twin-T CL calibrado (OM-84 2090→2048 Hz / OM-27 2030→1995 Hz, 40/38 ms)
    // + micro-tick de ruido (0.015 s) para el brillo de campana real.
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(spec.claveStartHz * pitchScale, time);
    osc.frequency.exponentialRampToValueAtTime(spec.claveEndHz * pitchScale, time + 0.005);
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(env.gain, time, 0.44, 0.0008, spec.claveDecaySec);

    var tick = ctx.createBufferSource();
    tick.buffer = this._noiseBuffer;
    var tickBp = createFilter(ctx, 'bandpass', spec.claveTickHz, 1.8);
    var tickEnv = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(tickEnv.gain, time, spec.claveTickPeak, 0.0004, 0.008);

    osc.connect(env);
    env.connect(this._drumBus);
    tick.connect(tickBp);
    tickBp.connect(tickEnv);
    tickEnv.connect(this._drumBus);

    osc.start(time);
    osc.stop(time + spec.claveDecaySec + 0.05);
    this._startNoise(tick, time, 0.015);

    this._registerVoice(
      time,
      [env.gain, tickEnv.gain],
      [osc, env, tick, tickBp, tickEnv],
      [osc, tick]
    );
  };

  RhythmEngine.prototype._triggerConga = function (time) {
    var ctx = this.ctx;
    var pitchScale = 1.0 + hitJitter(0.016);
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(232 * pitchScale, time);
    osc.frequency.exponentialRampToValueAtTime(178 * pitchScale, time + 0.048);
    var env = createGain(ctx, EXP_RAMP_FLOOR);
    applyPercussiveEnvelope(env.gain, time, 0.46 + hitJitter(0.03), 0.0009, 0.165);
    osc.connect(env);
    env.connect(this._drumBus);
    osc.start(time);
    osc.stop(time + 0.22);
    this._registerVoice(time, [env.gain], [osc, env], [osc]);
  };

  RhythmEngine.prototype._triggerVoice = function (name, time) {
    if (name === 'kick') this._triggerKick(time);
    else if (name === 'snare') this._triggerSnare(time);
    else if (name === 'hatClosed') this._triggerHat(time, false);
    else if (name === 'hatOpen') this._triggerHat(time, true);
    else if (name === 'rim') this._triggerRim(time);
    else if (name === 'clave') this._triggerClave(time);
    else if (name === 'conga') this._triggerConga(time);
  };

  // === Programación de pasos ==================================================

  RhythmEngine.prototype._scheduleStep = function (stepIndex, gridTime) {
    var pattern = this._pattern;
    var self = this;
    var actualTime = this._scheduledTimeFor(gridTime, stepIndex);

    var voices = pattern.voices;
    for (var i = 0; i < VOICE_KEYS.length; i++) {
      var name = VOICE_KEYS[i];
      var line = voices[name];
      if (line && line.charAt(stepIndex) === 'x') {
        this._triggerVoice(name, actualTime);
      }
    }

    if (this._autoBass && pattern.bass) {
      var bassChar = pattern.bass.charAt(stepIndex);
      if (bassChar >= '0' && bassChar <= '3') {
        var noteIndex = parseInt(bassChar, 10);
        var notes = this._bassNotes;
        var midi = (Array.isArray(notes) && notes.length > 0)
          ? notes[noteIndex % notes.length]
          : null;
        if (typeof midi === 'number' && Number.isFinite(midi)) {
          var duration = Math.max(0.08, this._stepDuration() * 1.8);
          // Programación en el reloj de Web Audio: sin setTimeout para audio.
          if (this._synthEngine && typeof this._synthEngine.triggerBass === 'function') {
            this._synthEngine.triggerBass(midi, duration, 0.9, actualTime);
          }
          if (this._onBass) this._onBass(midi, duration, 0.9, noteIndex, actualTime);
        }
      }
    }

    if (pattern.chordPulse && pattern.chordPulse.charAt(stepIndex) === 'x') {
      if (this._onChordPulse) this._onChordPulse(0.8, actualTime);
    }

    if (this._onStep) {
      var isDownbeat = stepIndex === 0;
      this._defer(actualTime, function () {
        self._onStep(stepIndex, isDownbeat);
      });
    }
  };

  RhythmEngine.prototype._schedulerTick = function () {
    if (!this._running) return;
    var now = this._now();
    var stepDuration = this._stepDuration();

    // Si el temporizador se retrasó (pestaña en segundo plano o CPU saturada),
    // omitir los pasos vencidos sin dispararlos y realinear el cursor al futuro.
    if (this._nextStepTime < now) {
      var lateBy = now - this._nextStepTime;
      var missed = Math.ceil(lateBy / stepDuration);
      if (missed > 0) {
        this._stepIndex = (this._stepIndex + missed) % this._pattern.steps;
        this._nextStepTime += missed * stepDuration;
        if (this._nextStepTime < now) {
          this._nextStepTime = now + START_OFFSET_SEC;
        }
      }
    }

    var horizon = now + SCHEDULE_AHEAD_SEC;
    var guard = 0;
    while (this._nextStepTime < horizon && guard < 64) {
      this._scheduleStep(this._stepIndex, this._nextStepTime);
      this._nextStepTime += stepDuration;
      this._stepIndex = (this._stepIndex + 1) % this._pattern.steps;
      guard += 1;
    }
  };

  // === API pública ============================================================

  RhythmEngine.prototype.start = function () {
    if (this._destroyed || this._running) return this._running;
    var self = this;
    this._running = true;
    this._stepIndex = 0;
    this._nextStepTime = this._now() + START_OFFSET_SEC;
    this._schedulerTick();
    this._timerId = setInterval(function () {
      self._schedulerTick();
    }, LOOKAHEAD_MS);
    return true;
  };

  RhythmEngine.prototype.stop = function () {
    var wasRunning = this._running;
    this._running = false;
    if (this._timerId !== null) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    this._clearTimers();
    this._cancelAllVoices();
    this._stepIndex = 0;
    return wasRunning;
  };

  RhythmEngine.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    this.stop();
    safeDisconnect([this._drumBus, this._drumDrive, this._drumAir, this.outputNode]);
    this._noiseBuffer = null;
    this._synthEngine = null;
    this._onStep = null;
    this._onBass = null;
    this._onChordPulse = null;
  };

  RhythmEngine.prototype.disconnect = RhythmEngine.prototype.destroy;

  RhythmEngine.prototype.setStyle = function (styleId) {
    if (typeof styleId !== 'string' || !Object.prototype.hasOwnProperty.call(PATTERNS, styleId)) {
      throw new Error('OmniRhythmEngine: estilo desconocido "' + String(styleId) + '"');
    }
    this._styleId = styleId;
    this._pattern = PATTERNS[styleId];
    this._stepIndex = 0;
    if (this._running) {
      // Invalidar la ventana ya agendada del estilo anterior antes de reiniciar el cursor.
      this._clearTimers();
      this._cancelAllVoices();
      this._nextStepTime = this._now() + START_OFFSET_SEC;
      this._schedulerTick();
    }
    return this._styleId;
  };

  RhythmEngine.prototype.getStyle = function () {
    return this._styleId;
  };

  RhythmEngine.prototype.setTempo = function (bpm) {
    assertFiniteNumber(bpm, 'tempo');
    this._tempo = clamp(bpm, MIN_TEMPO, MAX_TEMPO);
    return this._tempo;
  };

  RhythmEngine.prototype.getTempo = function () {
    return this._tempo;
  };

  RhythmEngine.prototype.setVolume = function (volume) {
    assertFiniteNumber(volume, 'volume');
    this._volume = clamp(volume, 0, 1);
    var now = this._now();
    var gain = this.outputNode && this.outputNode.gain;
    if (gain) {
      if (typeof gain.setTargetAtTime === 'function') {
        gain.setTargetAtTime(this._volume, now, 0.02);
      } else {
        gain.value = this._volume;
      }
    }
    return this._volume;
  };

  RhythmEngine.prototype.setOnStep = function (callback) {
    if (callback !== null && callback !== undefined && typeof callback !== 'function') {
      throw new TypeError('OmniRhythmEngine: onStep debe ser una función o null');
    }
    this._onStep = callback || null;
    return this;
  };

  RhythmEngine.prototype.setOnBass = function (callback) {
    if (callback !== null && callback !== undefined && typeof callback !== 'function') {
      throw new TypeError('OmniRhythmEngine: onBass debe ser una función o null');
    }
    this._onBass = callback || null;
    return this;
  };

  RhythmEngine.prototype.setOnChordPulse = function (callback) {
    if (callback !== null && callback !== undefined && typeof callback !== 'function') {
      throw new TypeError('OmniRhythmEngine: onChordPulse debe ser una función o null');
    }
    this._onChordPulse = callback || null;
    return this;
  };

  RhythmEngine.prototype.setSynthEngine = function (synthEngine) {
    this._synthEngine = synthEngine || null;
    return this;
  };

  RhythmEngine.prototype.setBassNotes = function (notes) {
    if (!Array.isArray(notes)) {
      throw new TypeError('OmniRhythmEngine: bassNotes debe ser un arreglo de notas MIDI');
    }
    var copy = [];
    for (var i = 0; i < notes.length; i++) {
      assertFiniteNumber(notes[i], 'bassNotes[' + i + ']');
      copy.push(notes[i]);
    }
    this._bassNotes = copy;
    return this;
  };

  RhythmEngine.prototype.setAutoBass = function (enabled) {
    this._autoBass = Boolean(enabled);
    return this._autoBass;
  };

  RhythmEngine.prototype.setCircuitProfile = function (profile) {
    this._circuitProfile = profile === 'om27' ? 'om27' : 'om84';
    return this._circuitProfile;
  };

  RhythmEngine.prototype.getCircuitProfile = function () {
    return this._circuitProfile;
  };

  RhythmEngine.prototype.setSynchroStart = function (enabled) {
    this._synchroArmed = Boolean(enabled);
    return this._synchroArmed;
  };

  /**
   * SYNCHRO START: si está armado y detenido, arranca el ritmo al instante.
   * Devuelve true cuando el acorde entrante disparó el arranque.
   */
  RhythmEngine.prototype.triggerSynchroIfArmed = function () {
    if (!this._synchroArmed || this._running) return false;
    this._synchroArmed = false;
    this.start();
    return true;
  };

  RhythmEngine.prototype.isSynchroArmed = function () {
    return this._synchroArmed;
  };

  RhythmEngine.prototype.isRunning = function () {
    return this._running;
  };

  RhythmEngine.prototype.getStepIndex = function () {
    return this._stepIndex;
  };

  // Constantes y alias estáticos.
  RhythmEngine.LOOKAHEAD_MS = LOOKAHEAD_MS;
  RhythmEngine.SCHEDULE_AHEAD_SEC = SCHEDULE_AHEAD_SEC;
  RhythmEngine.EXP_RAMP_FLOOR = EXP_RAMP_FLOOR;
  RhythmEngine.PATTERNS = PATTERNS;
  RhythmEngine.RHYTHM_IDS = RHYTHM_IDS;
  RhythmEngine.HAT_FREQS = HAT_FREQS;
  RhythmEngine.DRUM_SPECS = DRUM_SPECS;
  RhythmEngine.OmniRhythmEngine = RhythmEngine;
  RhythmEngine.createRhythmEngine = function (audioCtx, options) {
    return new RhythmEngine(audioCtx, options);
  };

  return RhythmEngine;
});
