/*!
 * OM-84 Studio — Etapa Neuronal AudioWorklet (T3.2)
 *
 * Registra el procesador `om84-neural-stage`:
 *   - Micro-red GRU residual de 8 unidades (formato `om84-gru-rtneural-v1`).
 *   - Salida: y = (x + drive * mix * dense(h)) * postGain, con xIn = x * preGain * (0.5 + 1.5 * drive).
 *   - DC-blocker por canal a ~20 Hz (R = 0.995).
 *   - Guardas anti-NaN/Infinity con auto-bypass de emergencia y estado oculto acotado.
 *
 * INVARIANT: NEURAL_STATE_CLAMP = 4.0, NEURAL_OUT_CLAMP = 1.5, DC_BLOCKER_R = 0.995.
 * INVARIANT: process() no asigna memoria (todos los Float32Array están pre-alocados).
 * VST3-BRIDGE: la misma celda GRU se porta a RTNeural (C++) usando om84-neural-weights.json.
 */
'use strict';

// INVARIANT: acota cada componente del estado oculto GRU para impedir divergencia.
var NEURAL_STATE_CLAMP = 4.0;
// INVARIANT: acota la muestra de salida para proteger oídos/parlantes.
var NEURAL_OUT_CLAMP = 1.5;
// INVARIANT: polo del DC-blocker de respaldo (~20 Hz a 44.1 kHz); nunca eliminar.
var DC_BLOCKER_R = 0.995;
var DC_BLOCKER_HZ = 20;
var TOGGLE_SMOOTHING_SEC = 0.01;
// Acota la mezcla residual: con mix=1.43 el drive alto cancelaba la fundamental
// más de -8 dB; 0.25 mantiene la atenuación dentro de ~-2 dB.
var MIX_SCALE_MAX = 0.25;
var NEURAL_HIDDEN_SIZE = 8;
var NEURAL_FORMAT = 'om84-gru-rtneural-v1';

function sigmoid(x) {
  if (x >= 0) {
    var e = Math.exp(-x);
    return 1 / (1 + e);
  }
  var ePos = Math.exp(x);
  return ePos / (1 + ePos);
}

function clampScalar(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function flattenMatrix(matrix, rows, cols) {
  if (!Array.isArray(matrix) || matrix.length !== rows) return null;
  var out = new Float32Array(rows * cols);
  for (var r = 0; r < rows; r++) {
    var row = matrix[r];
    if (!Array.isArray(row) || row.length !== cols) return null;
    for (var c = 0; c < cols; c++) {
      var value = row[c];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      var cast = Math.fround(value);
      if (!Number.isFinite(cast)) return null;
      out[r * cols + c] = cast;
    }
  }
  return out;
}

function flattenVector(vector, length) {
  if (!Array.isArray(vector) || vector.length !== length) return null;
  var out = new Float32Array(length);
  for (var i = 0; i < length; i++) {
    var value = vector[i];
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    var cast = Math.fround(value);
    if (!Number.isFinite(cast)) return null;
    out[i] = cast;
  }
  return out;
}

/**
 * Valida dimensiones y finitud de los pesos antes de activarlos.
 * Devuelve una estructura de Float32Array o null si el modelo es inválido.
 */
function parseWeights(model) {
  if (!model || typeof model !== 'object' || Array.isArray(model)) return null;
  if (model.format !== NEURAL_FORMAT) return null;
  if (model.hiddenSize !== NEURAL_HIDDEN_SIZE) return null;
  if (model.residual !== true) return null;
  if (typeof model.sampleRate !== 'number' || !Number.isFinite(model.sampleRate) || model.sampleRate <= 0) return null;
  if (typeof model.preGain !== 'number' || !Number.isFinite(model.preGain) || model.preGain <= 0) return null;
  if (typeof model.postGain !== 'number' || !Number.isFinite(model.postGain) || model.postGain <= 0) return null;
  if (typeof model.mix !== 'number' || !Number.isFinite(model.mix)) return null;
  if (!Array.isArray(model.W_d) || model.W_d.length !== 1) return null;

  // Convertir primero a float32 y re-validar: un doble finito puede desbordar a Infinity
  // (p. ej. Number.MAX_VALUE) o colapsar a 0 por underflow (p. ej. Number.MIN_VALUE).
  var preGain = Math.fround(model.preGain);
  var postGain = Math.fround(model.postGain);
  var mix = Math.fround(model.mix);
  if (!Number.isFinite(preGain) || preGain <= 0) return null;
  if (!Number.isFinite(postGain) || postGain <= 0) return null;
  if (!Number.isFinite(mix)) return null;

  var h = NEURAL_HIDDEN_SIZE;
  var W_z = flattenMatrix(model.W_z, h, 1);
  var U_z = flattenMatrix(model.U_z, h, h);
  var b_z = flattenVector(model.b_z, h);
  var W_r = flattenMatrix(model.W_r, h, 1);
  var U_r = flattenMatrix(model.U_r, h, h);
  var b_r = flattenVector(model.b_r, h);
  var W_h = flattenMatrix(model.W_h, h, 1);
  var U_h = flattenMatrix(model.U_h, h, h);
  var b_h = flattenVector(model.b_h, h);
  var W_d = flattenVector(model.W_d[0], h);
  var b_d = flattenVector(model.b_d, 1);

  if (!W_z || !U_z || !b_z || !W_r || !U_r || !b_r ||
      !W_h || !U_h || !b_h || !W_d || !b_d) {
    return null;
  }

  return {
    preGain: preGain,
    postGain: postGain,
    mix: mix,
    W_z: W_z,
    U_z: U_z,
    b_z: b_z,
    W_r: W_r,
    U_r: U_r,
    b_r: b_r,
    W_h: W_h,
    U_h: U_h,
    b_h: b_h,
    W_d: W_d,
    b_d: b_d,
  };
}

class NeuralStageProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      {
        name: 'enabled',
        defaultValue: 1,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate',
      },
      {
        name: 'drive',
        defaultValue: 0.38,
        minValue: 0,
        maxValue: 1,
        automationRate: 'k-rate',
      },
    ];
  }

  constructor() {
    super();

    // Arreglos pre-alocados: cero GC dentro de process().
    this.hL = new Float32Array(NEURAL_HIDDEN_SIZE);
    this.hR = new Float32Array(NEURAL_HIDDEN_SIZE);
    this.z = new Float32Array(NEURAL_HIDDEN_SIZE);
    this.r = new Float32Array(NEURAL_HIDDEN_SIZE);
    this.hCand = new Float32Array(NEURAL_HIDDEN_SIZE);

    // Estado del DC-blocker por canal (L/R).
    this.prevXL = 0;
    this.prevYL = 0;
    this.prevXR = 0;
    this.prevYR = 0;
    // Rampa suave dry/wet del bypass NEURAL (~10 ms, sin salto booleano).
    this._wetSmooth = 0;

    this.weights = null;
    this.weightsReady = false;

    var self = this;
    this.port.onmessage = function (event) {
      var message = event && event.data;
      if (!message || message.type !== 'loadWeights') return;
      var parsed = null;
      try {
        parsed = parseWeights(message.weights);
      } catch (err) {
        parsed = null;
      }
      if (!parsed) {
        if (typeof self.port.postMessage === 'function') {
          self.port.postMessage({ type: 'weightsResult', ok: false });
        }
        return;
      }
      self.weights = parsed;
      self.weightsReady = true;
      self._resetState();
      if (typeof self.port.postMessage === 'function') {
        self.port.postMessage({ type: 'weightsResult', ok: true });
      }
    };
  }

  _zeroArray(arr) {
    for (var i = 0; i < arr.length; i++) arr[i] = 0;
  }

  _resetChannelState(hidden, channel) {
    this._zeroArray(hidden);
    if (channel === 0) {
      this.prevXL = 0;
      this.prevYL = 0;
    } else {
      this.prevXR = 0;
      this.prevYR = 0;
    }
  }

  _resetState() {
    this._zeroArray(this.hL);
    this._zeroArray(this.hR);
    this._zeroArray(this.z);
    this._zeroArray(this.r);
    this._zeroArray(this.hCand);
    this.prevXL = 0;
    this.prevYL = 0;
    this.prevXR = 0;
    this.prevYR = 0;
  }

  /**
   * Un paso de la celda GRU residual de 8 unidades sobre `hidden` (in-place).
   * Devuelve la corrección densa `dense(h)` o NaN si el estado diverge.
   */
  _stepGru(hidden, xIn) {
    var w = this.weights;
    var h = NEURAL_HIDDEN_SIZE;
    var z = this.z;
    var r = this.r;
    var hCand = this.hCand;

    for (var i = 0; i < h; i++) {
      var az = w.W_z[i] * xIn + w.b_z[i];
      var ar = w.W_r[i] * xIn + w.b_r[i];
      var row = i * h;
      for (var j = 0; j < h; j++) {
        var hj = hidden[j];
        az += w.U_z[row + j] * hj;
        ar += w.U_r[row + j] * hj;
      }
      z[i] = sigmoid(az);
      r[i] = sigmoid(ar);
    }

    for (var i2 = 0; i2 < h; i2++) {
      var ah = w.W_h[i2] * xIn + w.b_h[i2];
      var row2 = i2 * h;
      for (var j2 = 0; j2 < h; j2++) {
        ah += w.U_h[row2 + j2] * (r[j2] * hidden[j2]);
      }
      var candidate = Math.tanh(ah);
      if (!Number.isFinite(candidate)) return NaN;
      hCand[i2] = candidate;
    }

    var correction = w.b_d[0];
    for (var k = 0; k < h; k++) {
      var next = (1 - z[k]) * hidden[k] + z[k] * hCand[k];
      next = clampScalar(next, -NEURAL_STATE_CLAMP, NEURAL_STATE_CLAMP);
      if (!Number.isFinite(next)) return NaN;
      hidden[k] = next;
      correction += w.W_d[k] * next;
    }
    return correction;
  }

  process(inputs, outputs, parameters) {
    var output = outputs && outputs[0];
    if (!output || output.length === 0) return true;

    var input = inputs && inputs[0];
    var inputChannels = input ? input.length : 0;
    var outputChannels = output.length;
    var frames = output[0] ? output[0].length : 0;

    // Sin entrada conectada: silencio limpio y reinicio de estado (sin auto-oscilación).
    if (inputChannels === 0) {
      for (var zc = 0; zc < outputChannels; zc++) {
        var zeroArr = output[zc];
        for (var zn = 0; zn < frames; zn++) zeroArr[zn] = 0;
      }
      this._resetState();
      this._wetSmooth = 0;
      return true;
    }

    var enabledArr = parameters && parameters.enabled;
    var driveArr = parameters && parameters.drive;
    var enabled = enabledArr && enabledArr.length > 0 ? enabledArr[0] : 1;
    var drive = driveArr && driveArr.length > 0 ? driveArr[0] : 0.38;
    if (!Number.isFinite(enabled)) enabled = 1;
    if (!Number.isFinite(drive)) drive = 0.38;
    enabled = clampScalar(enabled, 0, 1);
    drive = clampScalar(drive, 0, 1);

    var hasWeights = this.weightsReady && this.weights !== null;
    var targetWet = hasWeights ? enabled : 0;
    if (!hasWeights) this._wetSmooth = 0;

    var sr = (typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0)
      ? sampleRate
      : 0;
    var dcR = sr > 0 ? Math.exp(-2 * Math.PI * DC_BLOCKER_HZ / sr) : DC_BLOCKER_R;
    if (!Number.isFinite(dcR) || dcR <= 0 || dcR >= 1) dcR = DC_BLOCKER_R;
    var wetCoef = 1 - Math.exp(-1 / (TOGGLE_SMOOTHING_SEC * (sr > 0 ? sr : 44100)));

    // Bypass exacto con latencia cero solo cuando la rampa ya llegó a 0.
    if (targetWet <= 0 && this._wetSmooth <= 1e-6) {
      this._wetSmooth = 0;
      for (var c = 0; c < outputChannels; c++) {
        var outArr = output[c];
        var inArr = input[c < inputChannels ? c : 0];
        for (var n = 0; n < frames; n++) {
          var sample = inArr ? inArr[n] : 0;
          if (!Number.isFinite(sample)) sample = 0;
          outArr[n] = clampScalar(sample, -NEURAL_OUT_CLAMP, NEURAL_OUT_CLAMP);
        }
      }
      // Mantener estados en reposo durante el bypass para un reencendido sin clic.
      this._resetState();
      for (var chB = 0; chB < outputChannels && chB < 2; chB++) {
        var arrB = input[chB < inputChannels ? chB : 0];
        var last = frames > 0 && arrB ? arrB[frames - 1] : 0;
        if (!Number.isFinite(last)) last = 0;
        if (chB === 0) {
          this.prevXL = last;
          this.prevYL = last;
        } else {
          this.prevXR = last;
          this.prevYR = last;
        }
      }
      return true;
    }

    var w = this.weights;
    var driveGain = 0.5 + 1.5 * drive;
    var preScale = w.preGain * driveGain;
    var mixScale = drive * w.mix;
    if (mixScale > MIX_SCALE_MAX) mixScale = MIX_SCALE_MAX;
    if (mixScale < -MIX_SCALE_MAX) mixScale = -MIX_SCALE_MAX;
    var postGain = w.postGain;
    var wetStart = this._wetSmooth;
    var wetEnd = wetStart;

    for (var ch = 0; ch < outputChannels; ch++) {
      var outChannel = output[ch];
      var inChannel = input[ch < inputChannels ? ch : 0];
      var stateRight = ch > 0;
      var hidden = stateRight ? this.hR : this.hL;
      var wet = wetStart;

      for (var i = 0; i < frames; i++) {
        wet += (targetWet - wet) * wetCoef;
        var x = inChannel ? inChannel[i] : 0;
        var dry = Number.isFinite(x)
          ? clampScalar(x, -NEURAL_OUT_CLAMP, NEURAL_OUT_CLAMP)
          : 0;
        if (!Number.isFinite(x)) {
          // Guarda de entrada: una muestra corrupta no debe envenenar la GRU.
          this._resetChannelState(hidden, stateRight ? 1 : 0);
          outChannel[i] = dry;
          continue;
        }

        var xIn = x * preScale;
        var correction = this._stepGru(hidden, xIn);
        var neuralOut;
        if (!Number.isFinite(correction)) {
          // Auto-recuperación: estado oculto a 0 y salida limpia (bypass de emergencia).
          this._resetChannelState(hidden, stateRight ? 1 : 0);
          neuralOut = dry;
        } else {
          var y = (x + mixScale * correction) * postGain;
          if (!Number.isFinite(y)) {
            this._resetChannelState(hidden, stateRight ? 1 : 0);
            neuralOut = dry;
          } else {
            // DC-blocker dinámico (~20 Hz): y[n] = x[n] - x[n-1] + R * y[n-1].
            var prevX = stateRight ? this.prevXR : this.prevXL;
            var prevY = stateRight ? this.prevYR : this.prevYL;
            var out = y - prevX + dcR * prevY;
            if (!Number.isFinite(out)) {
              this._resetChannelState(hidden, stateRight ? 1 : 0);
              neuralOut = dry;
            } else {
              if (stateRight) {
                this.prevXR = y;
                this.prevYR = out;
              } else {
                this.prevXL = y;
                this.prevYL = out;
              }
              neuralOut = clampScalar(out, -NEURAL_OUT_CLAMP, NEURAL_OUT_CLAMP);
            }
          }
        }
        outChannel[i] = dry + (neuralOut - dry) * wet;
      }
      if (ch === 0) wetEnd = wet;
    }

    if (Math.abs(targetWet - wetEnd) < 1e-6) wetEnd = targetWet;
    this._wetSmooth = wetEnd;
    return true;
  }
}

registerProcessor('om84-neural-stage', NeuralStageProcessor);
