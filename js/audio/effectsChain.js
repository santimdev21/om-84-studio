/*!
 * OM-84 Studio — Rack FX Boutique + Limitador + Analizador (T4.3)
 *
 * Cadena completa (inspirada en la cadena analógica Omni-84):
 *   input -> Lo-Fi Warmth (HPF 55 Hz, realce 420 Hz, LPF 14 kHz → 4.5 kHz)
 *         -> Dimension Chorus (2 delay lines 12/18 ms en contrafase, LFO 0.45 Hz)
 *         -> Tape Echo (delay estéreo + LPF 2.8 kHz en bucle de feedback 0.38)
 *         -> Spring/Space Reverb (ConvolverNode con IR estéreo generada en memoria)
 *         -> MasterGain -> MasterLimiter (DynamicsCompressorNode) -> AnalyserNode -> output
 *
 * Expone: `setParams({ warmth, chorusMix, delayMix, delayTime, reverbMix, masterVolume })`,
 * `getOutputLevel()` (RMS suave 0..1 para parlante/vúmetro), `getTapNode()` (grabador WAV),
 * `createSpringSpaceIR(audioCtx, duration, decay)` y `disconnect()`.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniEffectsChain = EffectsChain
 *   - Node.js:   module.exports = EffectsChain
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniEffectsChain = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // INVARIANT: piso seguro para rampas exponenciales (Web Audio lanza RangeError con 0).
  var EXP_RAMP_FLOOR = 0.0001;

  var WARMTH_HPF_HZ = 35;
  var WARMTH_PEAK_HZ = 420;
  var WARMTH_PEAK_Q = 0.9;
  var WARMTH_PEAK_MAX_DB = 3.5;
  var WARMTH_LPF_MAX_HZ = 18000;
  var WARMTH_LPF_MIN_HZ = 4500;

  var CHORUS_LFO_HZ = 0.45;
  var CHORUS_DELAY_L_SEC = 0.012;
  var CHORUS_DELAY_R_SEC = 0.018;
  var CHORUS_DEPTH_SEC = 0.0025;

  var ECHO_FILTER_HZ = 2800;
  var ECHO_FEEDBACK = 0.38;
  var ECHO_RIGHT_RATIO = 1.06;
  var ECHO_MAX_DELAY_SEC = 1.0;

  var REVERB_DURATION_SEC = 2.4;
  var REVERB_DECAY = 2.6;
  var SPRING_FREQS = Object.freeze([311.13, 587.33, 841.99, 1318.51]);
  var SPRING_WEIGHTS = Object.freeze([0.42, 0.28, 0.18, 0.12]);

  var LIMITER_THRESHOLD_DB = -3;
  var LIMITER_KNEE_DB = 6;
  var LIMITER_RATIO = 12;
  var LIMITER_ATTACK_SEC = 0.003;
  var LIMITER_RELEASE_SEC = 0.15;
  var ANALYSER_FFT_SIZE = 512;
  var ANALYSER_SMOOTHING = 0.75;
  var LEVEL_RMS_SCALE = 2.5;
  var LEVEL_ATTACK_COEF = 0.5;
  var LEVEL_RELEASE_COEF = 0.12;
  var PARAM_SMOOTH_SEC = 0.02;

  var DEFAULT_PARAMS = Object.freeze({
    warmth: 0,
    chorusMix: 0,
    delayMix: 0,
    delayTime: 0.28,
    reverbMix: 0,
    masterVolume: 0.8,
  });

  var PARAM_RANGES = Object.freeze({
    warmth: Object.freeze({ min: 0, max: 1 }),
    chorusMix: Object.freeze({ min: 0, max: 1 }),
    delayMix: Object.freeze({ min: 0, max: 1 }),
    delayTime: Object.freeze({ min: 0.08, max: 0.65 }),
    reverbMix: Object.freeze({ min: 0, max: 1 }),
    masterVolume: Object.freeze({ min: 0, max: 1 }),
  });

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function safeDisconnect(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || typeof node.disconnect !== 'function') continue;
      try {
        node.disconnect();
      } catch (err) {
        // Nodo ya desconectado: continuar con el resto.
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

  function setAudioParam(param, value, immediate, now) {
    if (!param) return;
    try {
      if (immediate) {
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') {
          param.setValueAtTime(value, now);
          return;
        }
      } else if (typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, PARAM_SMOOTH_SEC);
        return;
      }
      param.value = value;
    } catch (err) {
      try {
        param.value = value;
      } catch (err2) {
        // Parámetro no escribible en mocks/entornos restringidos.
      }
    }
  }

  function setNodeParam(node, name, value) {
    if (!node) return;
    try {
      var param = node[name];
      if (param && typeof param === 'object' && 'value' in param) {
        param.value = value;
      } else if (param !== undefined) {
        node[name] = value;
      }
    } catch (err) {
      // Parámetro opcional no escribible.
    }
  }

  /**
   * Genera una IR estéreo para ConvolverNode: cuerpo difuso (ruido con decaimiento
   * exponencial) + parciales metálicos inarmónicos tipo spring reverb, sin archivos externos.
   *
   * @param {AudioContext|OfflineAudioContext} audioCtx
   * @param {number} [duration=2.4] Duración en segundos.
   * @param {number} [decay=2.6] Factor de decaimiento exponencial.
   * @returns {AudioBuffer} IR estéreo de 2 canales.
   */
  function createSpringSpaceIR(audioCtx, duration, decay) {
    if (!audioCtx || typeof audioCtx !== 'object' || typeof audioCtx.createBuffer !== 'function') {
      throw new TypeError('OmniEffectsChain: createSpringSpaceIR requiere audioCtx.createBuffer');
    }
    var dur = (typeof duration === 'number' && Number.isFinite(duration) && duration > 0)
      ? duration
      : REVERB_DURATION_SEC;
    var dec = (typeof decay === 'number' && Number.isFinite(decay) && decay > 0)
      ? decay
      : REVERB_DECAY;
    var sampleRate = (typeof audioCtx.sampleRate === 'number' && Number.isFinite(audioCtx.sampleRate) && audioCtx.sampleRate > 0)
      ? audioCtx.sampleRate
      : 44100;
    var length = Math.max(1, Math.floor(sampleRate * dur));
    var buffer = audioCtx.createBuffer(2, length, sampleRate);

    var fadeInSamples = Math.max(1, Math.floor(sampleRate * 0.002));
    var fadeOutSamples = Math.max(1, Math.floor(sampleRate * 0.03));

    for (var channel = 0; channel < 2; channel++) {
      var data = buffer.getChannelData(channel);
      var seed = (channel === 0 ? 0x9e3779b9 : 0x85ebca6b) >>> 0;
      var detune = channel === 0 ? 1 : 1.0045;

      for (var i = 0; i < length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        var noise = (seed / 4294967296) * 2 - 1;
        var t = i / sampleRate;
        var progress = i / length;
        var diffuseEnv = Math.exp(-dec * 2.3 * progress);
        var sample = noise * diffuseEnv * 0.55;

        // Toque metálico tipo spring: parciales inarmónicos ligeramente desafinados por canal.
        var metalEnv = Math.exp(-dec * 1.6 * progress);
        var metal = 0;
        for (var p = 0; p < SPRING_FREQS.length; p++) {
          metal += Math.sin(2 * Math.PI * SPRING_FREQS[p] * detune * t) * SPRING_WEIGHTS[p];
        }
        sample += metal * metalEnv * 0.09;

        if (i < fadeInSamples) sample *= i / fadeInSamples;
        var remainingOut = length - 1 - i;
        if (remainingOut < fadeOutSamples) sample *= remainingOut / fadeOutSamples;
        data[i] = sample;
      }
    }
    return buffer;
  }

  /**
   * @param {AudioContext|OfflineAudioContext} audioCtx Contexto Web Audio.
   * @param {Object} [options] { params } para sobrescribir parcialmente los valores iniciales.
   */
  function EffectsChain(audioCtx, options) {
    if (!(this instanceof EffectsChain)) {
      return new EffectsChain(audioCtx, options);
    }

    if (!audioCtx || typeof audioCtx !== 'object') {
      throw new TypeError('OmniEffectsChain: audioCtx requerido');
    }
    if (typeof audioCtx.createGain !== 'function' ||
        typeof audioCtx.createBiquadFilter !== 'function' ||
        typeof audioCtx.createDelay !== 'function' ||
        typeof audioCtx.createOscillator !== 'function' ||
        typeof audioCtx.createConvolver !== 'function' ||
        typeof audioCtx.createDynamicsCompressor !== 'function' ||
        typeof audioCtx.createAnalyser !== 'function' ||
        typeof audioCtx.createBuffer !== 'function' ||
        typeof audioCtx.createChannelSplitter !== 'function' ||
        typeof audioCtx.createChannelMerger !== 'function') {
      throw new TypeError('OmniEffectsChain: audioCtx no expone la API Web Audio necesaria');
    }

    this.ctx = audioCtx;
    this.params = {
      warmth: DEFAULT_PARAMS.warmth,
      chorusMix: DEFAULT_PARAMS.chorusMix,
      delayMix: DEFAULT_PARAMS.delayMix,
      delayTime: DEFAULT_PARAMS.delayTime,
      reverbMix: DEFAULT_PARAMS.reverbMix,
      masterVolume: DEFAULT_PARAMS.masterVolume,
    };

    this._outputLevel = 0;
    this._levelBuffer = null;
    this._byteBuffer = null;
    this._nodes = [];

    // === Entrada ==============================================================
    this.input = createGain(audioCtx, 1);
    // INVARIANT: cadena estéreo explícita para que las fuentes mono (p. ej. arpa
    // en file://) se upmezclen a 2 canales y el rack FX procese L/R simétrico.
    try {
      this.input.channelCount = 2;
      this.input.channelCountMode = 'explicit';
      this.input.channelInterpretation = 'speakers';
    } catch (err) {
      // Propiedades opcionales en contextos/mocks restringidos.
    }
    this._nodes.push(this.input);

    // === 1. Lo-Fi Warmth ======================================================
    this.warmthHPF = createFilter(audioCtx, 'highpass', WARMTH_HPF_HZ, 0.707);
    this.warmthPeak = createFilter(audioCtx, 'peaking', WARMTH_PEAK_HZ, WARMTH_PEAK_Q, 0);
    this.warmthLPF = createFilter(audioCtx, 'lowpass', WARMTH_LPF_MAX_HZ, 0.707);
    this.warmthOut = createGain(audioCtx, 1);

    this.input.connect(this.warmthHPF);
    this.warmthHPF.connect(this.warmthPeak);
    this.warmthPeak.connect(this.warmthLPF);
    this.warmthLPF.connect(this.warmthOut);
    this._nodes.push(this.warmthHPF, this.warmthPeak, this.warmthLPF, this.warmthOut);

    // === 2. Dimension Chorus ==================================================
    this.chorusDry = createGain(audioCtx, 1 - DEFAULT_PARAMS.chorusMix);
    this.chorusWet = createGain(audioCtx, DEFAULT_PARAMS.chorusMix);
    this.chorusOut = createGain(audioCtx, 1);
    this.chorusSplitter = audioCtx.createChannelSplitter(2);
    this.chorusMerger = audioCtx.createChannelMerger(2);
    this.chorusDelayL = audioCtx.createDelay(0.1);
    this.chorusDelayR = audioCtx.createDelay(0.1);
    setNodeParam(this.chorusDelayL, 'delayTime', CHORUS_DELAY_L_SEC);
    setNodeParam(this.chorusDelayR, 'delayTime', CHORUS_DELAY_R_SEC);

    this.warmthOut.connect(this.chorusDry);
    this.chorusDry.connect(this.chorusOut);

    this.warmthOut.connect(this.chorusSplitter);
    this.chorusSplitter.connect(this.chorusDelayL, 0);
    this.chorusSplitter.connect(this.chorusDelayR, 1);
    this.chorusDelayL.connect(this.chorusMerger, 0, 0);
    this.chorusDelayR.connect(this.chorusMerger, 0, 1);
    this.chorusMerger.connect(this.chorusWet);
    this.chorusWet.connect(this.chorusOut);

    // LFO lento 0.45 Hz modulando en contrafase las dos líneas (12 ms / 18 ms).
    this.chorusLFO = audioCtx.createOscillator();
    this.chorusLFO.type = 'sine';
    setNodeParam(this.chorusLFO, 'frequency', CHORUS_LFO_HZ);
    this.chorusDepthL = createGain(audioCtx, CHORUS_DEPTH_SEC);
    this.chorusDepthR = createGain(audioCtx, -CHORUS_DEPTH_SEC);
    this.chorusLFO.connect(this.chorusDepthL);
    this.chorusLFO.connect(this.chorusDepthR);
    this.chorusDepthL.connect(this.chorusDelayL.delayTime);
    this.chorusDepthR.connect(this.chorusDelayR.delayTime);
    this.chorusLFO.start();

    this._nodes.push(
      this.chorusDry, this.chorusWet, this.chorusOut, this.chorusSplitter, this.chorusMerger,
      this.chorusDelayL, this.chorusDelayR, this.chorusLFO, this.chorusDepthL, this.chorusDepthR
    );

    // === 3. Tape Echo =========================================================
    this.echoDry = createGain(audioCtx, 1 - DEFAULT_PARAMS.delayMix);
    this.echoWet = createGain(audioCtx, DEFAULT_PARAMS.delayMix);
    this.echoOut = createGain(audioCtx, 1);
    this.echoSplitter = audioCtx.createChannelSplitter(2);
    this.echoMerger = audioCtx.createChannelMerger(2);
    this.echoDelayL = audioCtx.createDelay(ECHO_MAX_DELAY_SEC);
    this.echoDelayR = audioCtx.createDelay(ECHO_MAX_DELAY_SEC);
    setNodeParam(this.echoDelayL, 'delayTime', DEFAULT_PARAMS.delayTime);
    setNodeParam(this.echoDelayR, 'delayTime', DEFAULT_PARAMS.delayTime * ECHO_RIGHT_RATIO);
    this.echoFilterL = createFilter(audioCtx, 'lowpass', ECHO_FILTER_HZ, 0.5);
    this.echoFilterR = createFilter(audioCtx, 'lowpass', ECHO_FILTER_HZ, 0.5);
    this.echoFeedbackL = createGain(audioCtx, ECHO_FEEDBACK);
    this.echoFeedbackR = createGain(audioCtx, ECHO_FEEDBACK);

    this.chorusOut.connect(this.echoDry);
    this.echoDry.connect(this.echoOut);

    this.chorusOut.connect(this.echoSplitter);
    this.echoSplitter.connect(this.echoDelayL, 0);
    this.echoSplitter.connect(this.echoDelayR, 1);

    // Bucle de feedback con filtro paso-bajo 2.8 kHz (ecos cálidos tipo cinta).
    this.echoDelayL.connect(this.echoFilterL);
    this.echoFilterL.connect(this.echoFeedbackL);
    this.echoFeedbackL.connect(this.echoDelayL);

    this.echoDelayR.connect(this.echoFilterR);
    this.echoFilterR.connect(this.echoFeedbackR);
    this.echoFeedbackR.connect(this.echoDelayR);

    this.echoFilterL.connect(this.echoMerger, 0, 0);
    this.echoFilterR.connect(this.echoMerger, 0, 1);
    this.echoMerger.connect(this.echoWet);
    this.echoWet.connect(this.echoOut);

    this._nodes.push(
      this.echoDry, this.echoWet, this.echoOut, this.echoSplitter, this.echoMerger,
      this.echoDelayL, this.echoDelayR, this.echoFilterL, this.echoFilterR,
      this.echoFeedbackL, this.echoFeedbackR
    );

    // === 4. Spring/Space Reverb ===============================================
    this.reverbConvolver = audioCtx.createConvolver();
    // INVARIANT: normalize se fija antes de asignar el buffer (spec Web Audio y
    // consistencia de nivel de la IR en todos los motores).
    try {
      this.reverbConvolver.normalize = true;
    } catch (err) {
      // Normalización opcional según implementación.
    }
    this.reverbConvolver.buffer = createSpringSpaceIR(audioCtx, REVERB_DURATION_SEC, REVERB_DECAY);
    this.reverbDry = createGain(audioCtx, 1 - DEFAULT_PARAMS.reverbMix);
    this.reverbWet = createGain(audioCtx, DEFAULT_PARAMS.reverbMix);
    this.reverbOut = createGain(audioCtx, 1);

    this.echoOut.connect(this.reverbDry);
    this.reverbDry.connect(this.reverbOut);
    this.reverbWet.connect(this.reverbOut);
    this._reverbConnected = false;
    // El convolver se conecta dinámicamente solo cuando reverbMix > 0
    // (ahorra convolución FFT continua por defecto, T17.9).

    this._nodes.push(
      this.reverbConvolver, this.reverbDry, this.reverbWet, this.reverbOut
    );

    // === 5. MasterGain -> Limitador -> AnalyserNode -> output ================
    this.masterGain = createGain(audioCtx, DEFAULT_PARAMS.masterVolume);
    this.masterLimiter = audioCtx.createDynamicsCompressor();
    setNodeParam(this.masterLimiter, 'threshold', LIMITER_THRESHOLD_DB);
    setNodeParam(this.masterLimiter, 'knee', LIMITER_KNEE_DB);
    setNodeParam(this.masterLimiter, 'ratio', LIMITER_RATIO);
    setNodeParam(this.masterLimiter, 'attack', LIMITER_ATTACK_SEC);
    setNodeParam(this.masterLimiter, 'release', LIMITER_RELEASE_SEC);

    this.analyser = audioCtx.createAnalyser();
    try {
      this.analyser.fftSize = ANALYSER_FFT_SIZE;
      this.analyser.smoothingTimeConstant = ANALYSER_SMOOTHING;
    } catch (err) {
      // Propiedades opcionales en mocks.
    }
    this.output = createGain(audioCtx, 1);
    this.outputNode = this.output;

    this.reverbOut.connect(this.masterGain);
    this.masterGain.connect(this.masterLimiter);
    this.masterLimiter.connect(this.analyser);
    this.analyser.connect(this.output);

    this._nodes.push(
      this.masterGain, this.masterLimiter, this.analyser, this.output
    );

    this._applyParams(true);

    if (options && typeof options === 'object' && options.params &&
        typeof options.params === 'object') {
      this.setParams(options.params);
    }
  }

  EffectsChain.prototype._now = function () {
    return typeof this.ctx.currentTime === 'number' && Number.isFinite(this.ctx.currentTime)
      ? this.ctx.currentTime
      : 0;
  };

  EffectsChain.prototype._syncReverbRouting = function () {
    var shouldConnect = this.params.reverbMix > 0;
    if (shouldConnect === this._reverbConnected) return;
    this._reverbConnected = shouldConnect;
    try {
      if (shouldConnect) {
        this.echoOut.connect(this.reverbConvolver);
        this.reverbConvolver.connect(this.reverbWet);
      } else {
        if (typeof this.echoOut.disconnect === 'function') {
          this.echoOut.disconnect(this.reverbConvolver);
        }
        if (typeof this.reverbConvolver.disconnect === 'function') {
          this.reverbConvolver.disconnect();
        }
      }
    } catch (err) {
      // Algún motor restringido puede no soportar desconexión selectiva;
      // se conserva la ruta seca y el estado lógico.
    }
  };

  EffectsChain.prototype._applyParams = function (immediate) {
    var now = this._now();
    var p = this.params;

    var warmthCutoff = WARMTH_LPF_MAX_HZ - (WARMTH_LPF_MAX_HZ - WARMTH_LPF_MIN_HZ) * p.warmth;
    setAudioParam(this.warmthPeak.gain, p.warmth * WARMTH_PEAK_MAX_DB, immediate, now);
    setAudioParam(this.warmthLPF.frequency, warmthCutoff, immediate, now);

    setAudioParam(this.chorusDry.gain, 1 - p.chorusMix, immediate, now);
    setAudioParam(this.chorusWet.gain, p.chorusMix, immediate, now);

    setAudioParam(this.echoDry.gain, 1 - p.delayMix, immediate, now);
    setAudioParam(this.echoWet.gain, p.delayMix, immediate, now);
    setAudioParam(this.echoDelayL.delayTime, p.delayTime, immediate, now);
    setAudioParam(this.echoDelayR.delayTime, p.delayTime * ECHO_RIGHT_RATIO, immediate, now);

    setAudioParam(this.reverbDry.gain, 1 - p.reverbMix, immediate, now);
    setAudioParam(this.reverbWet.gain, p.reverbMix, immediate, now);
    this._syncReverbRouting();

    setAudioParam(this.masterGain.gain, p.masterVolume, immediate, now);
  };

  /**
   * Actualiza total o parcialmente los parámetros del Rack FX con suavizado sin saltos.
   * @param {Object} partial { warmth, chorusMix, delayMix, delayTime, reverbMix, masterVolume }
   * @returns {Object} Copia de los parámetros vigentes.
   */
  EffectsChain.prototype.setParams = function (partial) {
    if (!partial || typeof partial !== 'object' || Array.isArray(partial)) {
      throw new TypeError('OmniEffectsChain: setParams espera un objeto de parámetros');
    }
    var keys = Object.keys(PARAM_RANGES);
    var next = {
      warmth: this.params.warmth,
      chorusMix: this.params.chorusMix,
      delayMix: this.params.delayMix,
      delayTime: this.params.delayTime,
      reverbMix: this.params.reverbMix,
      masterVolume: this.params.masterVolume,
    };

    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (partial[key] === undefined) continue;
      if (typeof partial[key] !== 'number' || !Number.isFinite(partial[key])) {
        throw new TypeError('OmniEffectsChain: ' + key + ' debe ser un número finito');
      }
      next[key] = clamp(partial[key], PARAM_RANGES[key].min, PARAM_RANGES[key].max);
    }

    this.params = next;
    this._applyParams(false);
    return this.getParams();
  };

  EffectsChain.prototype.getParams = function () {
    return {
      warmth: this.params.warmth,
      chorusMix: this.params.chorusMix,
      delayMix: this.params.delayMix,
      delayTime: this.params.delayTime,
      reverbMix: this.params.reverbMix,
      masterVolume: this.params.masterVolume,
    };
  };

  /**
   * Nivel RMS suavizado 0..1 para animar el parlante reactivo y el vúmetro del Rack FX.
   */
  EffectsChain.prototype.getOutputLevel = function () {
    var analyser = this.analyser;
    if (!analyser) return 0;

    var rms = 0;
    try {
      if (typeof analyser.getFloatTimeDomainData === 'function') {
        var size = analyser.fftSize || ANALYSER_FFT_SIZE;
        if (!this._levelBuffer || this._levelBuffer.length !== size) {
          this._levelBuffer = new Float32Array(size);
        }
        analyser.getFloatTimeDomainData(this._levelBuffer);
        var sum = 0;
        for (var i = 0; i < this._levelBuffer.length; i++) {
          var sample = this._levelBuffer[i];
          if (!Number.isFinite(sample)) sample = 0;
          sum += sample * sample;
        }
        rms = Math.sqrt(sum / this._levelBuffer.length);
      } else if (typeof analyser.getByteTimeDomainData === 'function') {
        var byteSize = analyser.fftSize || ANALYSER_FFT_SIZE;
        if (!this._byteBuffer || this._byteBuffer.length !== byteSize) {
          this._byteBuffer = new Uint8Array(byteSize);
        }
        analyser.getByteTimeDomainData(this._byteBuffer);
        var byteSum = 0;
        for (var j = 0; j < this._byteBuffer.length; j++) {
          var normalized = (this._byteBuffer[j] - 128) / 128;
          byteSum += normalized * normalized;
        }
        rms = Math.sqrt(byteSum / this._byteBuffer.length);
      }
    } catch (err) {
      return this._outputLevel;
    }

    var target = clamp(rms * LEVEL_RMS_SCALE, 0, 1);
    if (!Number.isFinite(target)) target = 0;
    var coef = target > this._outputLevel ? LEVEL_ATTACK_COEF : LEVEL_RELEASE_COEF;
    this._outputLevel += (target - this._outputLevel) * coef;
    if (!Number.isFinite(this._outputLevel)) this._outputLevel = 0;
    this._outputLevel = clamp(this._outputLevel, 0, 1);
    return this._outputLevel;
  };

  /** Nodo post-FX/post-limitador para conectar el grabador WAV (T4.4). */
  EffectsChain.prototype.getTapNode = function () {
    return this.analyser;
  };

  /** Detiene el LFO y desconecta todos los nodos de la cadena (higiene de memoria). */
  EffectsChain.prototype.disconnect = function () {
    try {
      if (this.chorusLFO && typeof this.chorusLFO.stop === 'function') {
        this.chorusLFO.stop();
      }
    } catch (err) {
      // LFO ya detenido.
    }
    safeDisconnect(this._nodes);
    this._reverbConnected = false;
  };

  // Constantes y alias estáticos.
  EffectsChain.EXP_RAMP_FLOOR = EXP_RAMP_FLOOR;
  EffectsChain.DEFAULT_PARAMS = DEFAULT_PARAMS;
  EffectsChain.PARAM_RANGES = PARAM_RANGES;
  EffectsChain.WARMTH_HPF_HZ = WARMTH_HPF_HZ;
  EffectsChain.WARMTH_PEAK_HZ = WARMTH_PEAK_HZ;
  EffectsChain.WARMTH_LPF_MAX_HZ = WARMTH_LPF_MAX_HZ;
  EffectsChain.WARMTH_LPF_MIN_HZ = WARMTH_LPF_MIN_HZ;
  EffectsChain.CHORUS_LFO_HZ = CHORUS_LFO_HZ;
  EffectsChain.CHORUS_DELAY_L_SEC = CHORUS_DELAY_L_SEC;
  EffectsChain.CHORUS_DELAY_R_SEC = CHORUS_DELAY_R_SEC;
  EffectsChain.ECHO_FILTER_HZ = ECHO_FILTER_HZ;
  EffectsChain.ECHO_FEEDBACK = ECHO_FEEDBACK;
  EffectsChain.REVERB_DURATION_SEC = REVERB_DURATION_SEC;
  EffectsChain.REVERB_DECAY = REVERB_DECAY;
  EffectsChain.LIMITER_THRESHOLD_DB = LIMITER_THRESHOLD_DB;
  EffectsChain.createSpringSpaceIR = createSpringSpaceIR;
  EffectsChain.OmniEffectsChain = EffectsChain;
  EffectsChain.EffectsChain = EffectsChain;
  EffectsChain.createEffectsChain = function (audioCtx, options) {
    return new EffectsChain(audioCtx, options);
  };

  return EffectsChain;
});
