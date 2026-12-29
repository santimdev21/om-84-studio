/*!
 * OM-84 Studio — Envoltorio de Etapa Neuronal con Fallback `file://` (T3.3)
 *
 * `NeuralAnalogStage(audioCtx)`:
 *   - Intenta cargar `js/audio/worklets/neural-stage-worklet.js` vía `audioCtx.audioWorklet.addModule`.
 *   - Si el AudioWorklet no está disponible (p. ej. apertura directa `file://`), construye
 *     automáticamente un fallback analógico transparente: WaveShaperNode asimétrico
 *     + HPF de cuerpo 60 Hz + LPF 9.8 kHz, con ruta dry/wet para `setEnabled`.
 *   - Expone `input`, `output`, `init(weightsModel)`, `setEnabled`, `setDrive`,
 *     `loadWeights` y `getMode()` (`'worklet-gru'` | `'fallback-analog'`).
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniNeuralStage = NeuralAnalogStage
 *   - Node.js:   module.exports = NeuralAnalogStage
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root, require('../models/defaultModels.js'));
  } else {
    root.OmniNeuralStage = factory(root, root.OmniDefaultModels || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, DefaultModels) {
  'use strict';

  var WORKLET_URL = 'js/audio/worklets/neural-stage-worklet.js';
  var WORKLET_PROCESSOR_NAME = 'om84-neural-stage';
  var NEURAL_FORMAT = 'om84-gru-rtneural-v1';
  var NEURAL_HIDDEN_SIZE = 8;

  var FALLBACK_BODY_HPF_HZ = 30;
  var FALLBACK_BODY_LPF_HZ = 15500;
  var FALLBACK_FILTER_Q = 0.707;
  var FALLBACK_DRIVE_BASE = 0.7;
  var FALLBACK_DRIVE_RANGE = 0.9;
  var FALLBACK_CURVE_SLOPE = 1.45;
  var FALLBACK_TARGET_GAIN_BASE = 0.98;
  var FALLBACK_TARGET_GAIN_DROP = 0.12;
  var TOGGLE_SMOOTHING_SEC = 0.01;
  var CURVE_SAMPLES = 2048;

  var MODE_WORKLET = 'worklet-gru';
  var MODE_FALLBACK = 'fallback-analog';

  // En file:// Chrome bloquea addModule con CORS; ir directo al fallback evita
  // errores de consola y deja el arranque limpio.
  function isFileProtocol() {
    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') return true;
      if (root && root.location && root.location.protocol === 'file:') return true;
    } catch (err) {
      return true;
    }
    return false;
  }

  // Curva de saturación asimétrica suave (armónicos pares + compresión de picos).
  var FALLBACK_CURVE = (function () {
    var curve = new Float32Array(CURVE_SAMPLES);
    for (var i = 0; i < CURVE_SAMPLES; i++) {
      var x = (i / (CURVE_SAMPLES - 1)) * 2 - 1;
      curve[i] = Math.tanh(1.45 * x + 0.32 * x * x);
    }
    return curve;
  })();

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function isFiniteMatrix(matrix, rows, cols) {
    if (!Array.isArray(matrix) || matrix.length !== rows) return false;
    for (var r = 0; r < rows; r++) {
      var row = matrix[r];
      if (!Array.isArray(row) || row.length !== cols) return false;
      for (var c = 0; c < cols; c++) {
        if (typeof row[c] !== 'number' || !Number.isFinite(row[c])) return false;
      }
    }
    return true;
  }

  function isFiniteVector(vector, length) {
    if (!Array.isArray(vector) || vector.length !== length) return false;
    for (var i = 0; i < length; i++) {
      if (typeof vector[i] !== 'number' || !Number.isFinite(vector[i])) return false;
    }
    return true;
  }

  function isValidNeuralWeights(model) {
    if (DefaultModels && typeof DefaultModels.isValidNeuralWeights === 'function') {
      try {
        if (!DefaultModels.isValidNeuralWeights(model)) return false;
      } catch (err) {
        return false;
      }
    }
    if (!model || typeof model !== 'object' || Array.isArray(model)) return false;
    if (model.format !== NEURAL_FORMAT) return false;
    if (model.hiddenSize !== NEURAL_HIDDEN_SIZE) return false;
    if (model.residual !== true) return false;
    if (typeof model.sampleRate !== 'number' || !Number.isFinite(model.sampleRate) || model.sampleRate <= 0) return false;
    if (typeof model.preGain !== 'number' || !Number.isFinite(model.preGain) || model.preGain <= 0) return false;
    if (typeof model.postGain !== 'number' || !Number.isFinite(model.postGain) || model.postGain <= 0) return false;
    if (typeof model.mix !== 'number' || !Number.isFinite(model.mix)) return false;

    var h = NEURAL_HIDDEN_SIZE;
    var inputKeys = ['W_z', 'W_r', 'W_h'];
    var hiddenKeys = ['U_z', 'U_r', 'U_h'];
    var biasKeys = ['b_z', 'b_r', 'b_h'];
    for (var i = 0; i < inputKeys.length; i++) {
      if (!isFiniteMatrix(model[inputKeys[i]], h, 1)) return false;
    }
    for (var j = 0; j < hiddenKeys.length; j++) {
      if (!isFiniteMatrix(model[hiddenKeys[j]], h, h)) return false;
    }
    for (var k = 0; k < biasKeys.length; k++) {
      if (!isFiniteVector(model[biasKeys[k]], h)) return false;
    }
    if (!isFiniteMatrix(model.W_d, 1, h)) return false;
    if (!isFiniteVector(model.b_d, 1)) return false;
    return true;
  }

  function getAudioParam(node, name) {
    if (!node || !node.parameters) return null;
    try {
      if (typeof node.parameters.get === 'function') {
        var param = node.parameters.get(name);
        if (param) return param;
      }
      if (node.parameters[name]) return node.parameters[name];
    } catch (err) {
      return null;
    }
    return null;
  }

  function setParamValue(param, value, immediate, now) {
    if (!param) return;
    try {
      if (immediate) {
        if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
        if (typeof param.setValueAtTime === 'function') {
          param.setValueAtTime(value, now);
          return;
        }
      } else if (typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, TOGGLE_SMOOTHING_SEC);
        return;
      }
      param.value = value;
    } catch (err) {
      try {
        param.value = value;
      } catch (err2) {
        // Parámetro no escribible: se ignora para no romper el hilo de control.
      }
    }
  }

  function setGainSmooth(param, value, immediate, now) {
    if (!param) return;
    try {
      if (immediate) {
        param.value = value;
        return;
      }
      if (typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, TOGGLE_SMOOTHING_SEC);
        return;
      }
      param.value = value;
    } catch (err) {
      try {
        param.value = value;
      } catch (err2) {
        // Ignorar parámetros no escribibles en mocks/entornos restringidos.
      }
    }
  }

  /**
   * @param {AudioContext|OfflineAudioContext} audioCtx Contexto Web Audio.
   * @param {Object} [options] { onModeChange(mode) } callback opcional de cambio de modo.
   */
  function NeuralAnalogStage(audioCtx, options) {
    if (!(this instanceof NeuralAnalogStage)) {
      return new NeuralAnalogStage(audioCtx, options);
    }

    if (!audioCtx || typeof audioCtx !== 'object') {
      throw new TypeError('NeuralAnalogStage: audioCtx requerido');
    }
    if (typeof audioCtx.createGain !== 'function') {
      throw new TypeError('NeuralAnalogStage: audioCtx debe exponer createGain');
    }

    var opts = options && typeof options === 'object' ? options : {};

    this.ctx = audioCtx;
    this.input = audioCtx.createGain();
    this.output = audioCtx.createGain();
    if (this.input.gain) this.input.gain.value = 1;
    if (this.output.gain) this.output.gain.value = 1;
    // INVARIANT: salida estéreo explícita para upmix consistente en file:// y
    // entrada estéreo del rack FX.
    try {
      this.output.channelCount = 2;
      this.output.channelCountMode = 'explicit';
      this.output.channelInterpretation = 'speakers';
    } catch (err) {
      // Propiedades opcionales en contextos/mocks restringidos.
    }

    this.mode = MODE_FALLBACK;
    this._enabled = true;
    this._drive = 0.38;
    this._weights = null;
    this._initPromise = null;
    this._workletNode = null;
    this._fallback = null;
    this._bootBypass = false;
    this._disconnected = false;
    this.onModeChange = typeof opts.onModeChange === 'function' ? opts.onModeChange : null;

    // Puente dry inmediato: el audio suena desde el primer milisegundo
    // antes de que init() resuelva worklet/fallback.
    if (typeof this.input.connect === 'function') {
      try {
        this.input.connect(this.output);
        this._bootBypass = true;
      } catch (err) {
        this._bootBypass = false;
      }
    }
  }

  NeuralAnalogStage.prototype._now = function () {
    return typeof this.ctx.currentTime === 'number' && Number.isFinite(this.ctx.currentTime)
      ? this.ctx.currentTime
      : 0;
  };

  NeuralAnalogStage.prototype._removeBootBypass = function () {
    if (!this._bootBypass) return;
    this._bootBypass = false;
    if (typeof this.input.disconnect === 'function') {
      try {
        this.input.disconnect(this.output);
      } catch (err) {
        try { this.input.disconnect(); } catch (err2) { /* noop */ }
      }
    }
  };

  NeuralAnalogStage.prototype._notifyModeChange = function (mode) {
    var cb = typeof this.onModeChange === 'function' ? this.onModeChange : null;
    if (!cb) return;
    try { cb(mode); } catch (err) { /* noop */ }
  };

  NeuralAnalogStage.prototype._disposeDetachedWorklet = function (node) {
    if (!node) return;
    try { if (node.port) node.port.onmessage = null; } catch (err) { /* noop */ }
    try { node.onprocessorerror = null; } catch (err) { /* noop */ }
    try { if (typeof node.disconnect === 'function') node.disconnect(); } catch (err) { /* noop */ }
  };

  NeuralAnalogStage.prototype._applyWorkletParams = function (immediate) {
    var node = this._workletNode;
    if (!node) return;
    var now = this._now();
    setParamValue(getAudioParam(node, 'enabled'), this._enabled ? 1 : 0, immediate, now);
    setParamValue(getAudioParam(node, 'drive'), this._drive, immediate, now);
  };

  NeuralAnalogStage.prototype._applyWorkletEnabled = function (immediate) {
    var node = this._workletNode;
    if (!node) return;
    setParamValue(getAudioParam(node, 'enabled'), this._enabled ? 1 : 0, immediate, this._now());
  };

  NeuralAnalogStage.prototype._applyWorkletDrive = function (immediate) {
    var node = this._workletNode;
    if (!node) return;
    setParamValue(getAudioParam(node, 'drive'), this._drive, immediate, this._now());
  };

  NeuralAnalogStage.prototype._fallbackPostGainForDrive = function (drive) {
    // Normaliza la pendiente de la curva tanh(1.45x) * preGain y aplica una
    // caída leve con drive para seguir la sonoridad del worklet (±2 dB).
    var pre = FALLBACK_DRIVE_BASE + FALLBACK_DRIVE_RANGE * drive;
    var target = FALLBACK_TARGET_GAIN_BASE * (1 - FALLBACK_TARGET_GAIN_DROP * drive);
    return target / (FALLBACK_CURVE_SLOPE * pre);
  };

  NeuralAnalogStage.prototype._applyFallbackState = function (immediate) {
    var fb = this._fallback;
    if (!fb) return;
    var now = this._now();
    setGainSmooth(fb.dryGain.gain, this._enabled ? 0 : 1, immediate, now);
    setGainSmooth(fb.wetGain.gain, this._enabled ? 1 : 0, immediate, now);
    setGainSmooth(fb.preGain.gain, FALLBACK_DRIVE_BASE + FALLBACK_DRIVE_RANGE * this._drive, immediate, now);
    setGainSmooth(fb.postGain.gain, this._fallbackPostGainForDrive(this._drive), immediate, now);
  };

  NeuralAnalogStage.prototype._createWorkletNode = async function () {
    var ctx = this.ctx;
    if (isFileProtocol()) {
      throw new Error('AudioWorklet no disponible en file://');
    }
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') {
      throw new Error('AudioWorklet no disponible');
    }
    var WorkletNodeCtor = typeof AudioWorkletNode === 'function'
      ? AudioWorkletNode
      : (root && typeof root.AudioWorkletNode === 'function' ? root.AudioWorkletNode : null);
    if (!WorkletNodeCtor) {
      throw new Error('AudioWorkletNode no disponible');
    }

    await ctx.audioWorklet.addModule(WORKLET_URL);
    if (this._disconnected) return null;

    var node = new WorkletNodeCtor(ctx, WORKLET_PROCESSOR_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
    });
    return node;
  };

  NeuralAnalogStage.prototype._connectWorklet = function (node) {
    var self = this;
    this._workletNode = node;
    this.input.connect(node);
    node.connect(this.output);
    this._applyWorkletParams(true);

    try {
      node.port.onmessage = function (event) {
        var message = event && event.data;
        if (!message || message.type !== 'weightsResult') return;
        self._workletWeightsReady = Boolean(message.ok);
      };
    } catch (err) {
      // Puerto no disponible en un mock: los pesos igual se envían al crear el nodo.
    }
    try {
      node.onprocessorerror = function () {
        // Fallo en tiempo real del hilo de audio: conmutar al fallback analógico.
        if (self._disconnected || self._workletNode !== node) return;
        self._teardownWorklet();
        var fbMode = self._initFallback();
        self._notifyModeChange(fbMode);
      };
    } catch (err) {
      // Sin soporte de onprocessorerror: no es crítico.
    }
  };

  NeuralAnalogStage.prototype._teardownWorklet = function () {
    var node = this._workletNode;
    this._workletNode = null;
    this._workletWeightsReady = false;
    if (!node) return;
    try {
      node.onprocessorerror = null;
    } catch (err) {
      // Ignorar.
    }
    try {
      if (node.port) node.port.onmessage = null;
    } catch (err) {
      // Ignorar.
    }
    try {
      if (typeof this.input.disconnect === 'function') this.input.disconnect(node);
    } catch (err) {
      // Algunos motores no permiten disconnect específico; se tolera.
    }
    try {
      if (typeof node.disconnect === 'function') node.disconnect();
    } catch (err) {
      // Ignorar.
    }
  };

  NeuralAnalogStage.prototype._initFallback = function () {
    if (this._disconnected) return this.mode;
    this._removeBootBypass();
    if (this._fallback) {
      this.mode = MODE_FALLBACK;
      this._applyFallbackState(true);
      return this.mode;
    }

    var ctx = this.ctx;
    try {
      var preGain = ctx.createGain();
      var shaper = ctx.createWaveShaper();
      shaper.curve = FALLBACK_CURVE;
      try {
        shaper.oversample = '2x';
      } catch (err) {
        // Oversampling opcional.
      }
      var highpass = ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = FALLBACK_BODY_HPF_HZ;
      highpass.Q.value = FALLBACK_FILTER_Q;
      var lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = FALLBACK_BODY_LPF_HZ;
      lowpass.Q.value = FALLBACK_FILTER_Q;
      var postGain = ctx.createGain();
      var wetGain = ctx.createGain();
      var dryGain = ctx.createGain();

      // Ruta wet: preGain -> WaveShaper asimétrico -> HPF -> LPF -> postGain -> wet -> output.
      this.input.connect(preGain);
      preGain.connect(shaper);
      shaper.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(postGain);
      postGain.connect(wetGain);
      wetGain.connect(this.output);
      // Ruta dry para bypass limpio cuando enabled = false.
      this.input.connect(dryGain);
      dryGain.connect(this.output);

      this._fallback = {
        preGain: preGain,
        shaper: shaper,
        highpass: highpass,
        lowpass: lowpass,
        postGain: postGain,
        wetGain: wetGain,
        dryGain: dryGain,
      };
    } catch (err) {
      // Último recurso: conexión directa input -> output sin excepciones no capturadas.
      this._fallback = null;
      try {
        this.input.connect(this.output);
      } catch (err2) {
        // Sin grafo disponible; la instancia sigue siendo válida para la UI.
      }
    }

    this.mode = MODE_FALLBACK;
    this._applyFallbackState(true);
    return this.mode;
  };

  /**
   * Inicializa la etapa: intenta AudioWorklet (GRU) y si falla usa el fallback analógico.
   * Nunca rechaza la promesa.
   *
   * @param {Object} [weightsModel] Pesos `om84-gru-rtneural-v1` (opcional; si falta se cargan los defaults).
   * @returns {Promise<string>} Modo activo (`'worklet-gru'` | `'fallback-analog'`).
   */
  NeuralAnalogStage.prototype.init = async function (weightsModel) {
    if (this._initPromise) return this._initPromise;

    var self = this;
    this._initPromise = (async function () {
      var weights = weightsModel;
      if ((weights === undefined || weights === null) &&
          DefaultModels && typeof DefaultModels.loadNeuralWeights === 'function') {
        try {
          weights = await DefaultModels.loadNeuralWeights();
        } catch (err) {
          weights = null;
        }
      }
      if (self._disconnected) return self.mode;
      if (weights !== undefined && weights !== null && isValidNeuralWeights(weights)) {
        self._weights = weights;
      }

      try {
        var node = await self._createWorkletNode();
        if (self._disconnected) {
          self._disposeDetachedWorklet(node);
          return self.mode;
        }
        self._removeBootBypass();
        self._connectWorklet(node);
        self.mode = MODE_WORKLET;
        if (self._weights) self.loadWeights(self._weights);
        self._notifyModeChange(self.mode);
        return self.mode;
      } catch (err) {
        self._teardownWorklet();
        if (self._disconnected) return self.mode;
        var fallbackMode = self._initFallback();
        self._notifyModeChange(fallbackMode);
        return fallbackMode;
      }
    })();

    return this._initPromise;
  };

  /**
   * Activa/desactiva la etapa neuronal (bypass limpio con latencia cero en worklet).
   * @param {boolean} enabled
   */
  NeuralAnalogStage.prototype.setEnabled = function (enabled) {
    this._enabled = Boolean(enabled);
    if (this._workletNode) {
      // Suavizar solo `enabled`; no cancelar ni reprogramar rampas de `drive`.
      this._applyWorkletEnabled(false);
    }
    if (this._fallback) {
      this._applyFallbackState(false);
    }
    return this;
  };

  /**
   * Ajusta el DRIVE (0..1) de la etapa neuronal.
   * @param {number} drive
   */
  NeuralAnalogStage.prototype.setDrive = function (drive) {
    if (typeof drive !== 'number' || !Number.isFinite(drive)) {
      throw new TypeError('NeuralAnalogStage: drive debe ser un número finito');
    }
    this._drive = clamp(drive, 0, 1);
    if (this._workletNode) {
      this._applyWorkletDrive(false);
    }
    if (this._fallback) {
      this._applyFallbackState(false);
    }
    return this._drive;
  };

  /**
   * Valida y carga pesos GRU. En modo worklet se envían al procesador vía port.postMessage.
   * @param {Object} weightsObj
   * @returns {boolean} true si los pesos son válidos y fueron aceptados.
   */
  NeuralAnalogStage.prototype.loadWeights = function (weightsObj) {
    if (!isValidNeuralWeights(weightsObj)) return false;
    this._weights = weightsObj;
    if (this._workletNode) {
      try {
        this._workletNode.port.postMessage({ type: 'loadWeights', weights: weightsObj });
      } catch (err) {
        return false;
      }
    }
    return true;
  };

  /**
   * @returns {'worklet-gru'|'fallback-analog'} Modo activo de la etapa.
   */
  NeuralAnalogStage.prototype.getMode = function () {
    return this.mode;
  };

  /**
   * Desconecta el nodo/grado de audio y libera referencias (higiene de memoria).
   */
  NeuralAnalogStage.prototype.disconnect = function () {
    if (this._disconnected) return;
    this._disconnected = true;
    this._removeBootBypass();
    this._teardownWorklet();
    if (this._fallback) {
      var fb = this._fallback;
      var nodes = [fb.preGain, fb.shaper, fb.highpass, fb.lowpass, fb.postGain, fb.wetGain, fb.dryGain];
      for (var i = 0; i < nodes.length; i++) {
        try {
          if (nodes[i] && typeof nodes[i].disconnect === 'function') nodes[i].disconnect();
        } catch (err) {
          // Ignorar nodos ya desconectados.
        }
      }
      this._fallback = null;
    }
    try {
      if (typeof this.input.disconnect === 'function') this.input.disconnect();
    } catch (err) {
      // Ignorar.
    }
    try {
      if (typeof this.output.disconnect === 'function') this.output.disconnect();
    } catch (err) {
      // Ignorar.
    }
    this.onModeChange = null;
  };

  NeuralAnalogStage.WORKLET_URL = WORKLET_URL;
  NeuralAnalogStage.WORKLET_PROCESSOR_NAME = WORKLET_PROCESSOR_NAME;
  NeuralAnalogStage.MODE_WORKLET = MODE_WORKLET;
  NeuralAnalogStage.MODE_FALLBACK = MODE_FALLBACK;
  NeuralAnalogStage.FALLBACK_BODY_HPF_HZ = FALLBACK_BODY_HPF_HZ;
  NeuralAnalogStage.FALLBACK_BODY_LPF_HZ = FALLBACK_BODY_LPF_HZ;
  NeuralAnalogStage.NeuralAnalogStage = NeuralAnalogStage;

  return NeuralAnalogStage;
});
