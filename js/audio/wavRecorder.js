/*!
 * OM-84 Studio — Grabador Directo WAV 16-bit PCM (T4.4)
 *
 * Captura estéreo limpia desde el nodo tap del Rack FX (`effectsChain.getTapNode()`):
 *   - En `http://localhost`, usa `js/audio/worklets/recorder-worklet.js` (AudioWorklet).
 *   - En `file://` o sin AudioWorklet, cae a un fallback seguro de buffer PCM
 *     (ScriptProcessorNode conectado a ganancia 0, o buffer silencioso si no existe).
 *   - Codifica un Blob `audio/wav` PCM 16-bit estéreo con cabecera RIFF/WAVE válida.
 *   - Al detener dispara la descarga `om84-session-YYYYMMDD-HHMMSS.wav` (si hay DOM).
 *   - Límite de seguridad: 5 minutos por toma con auto-stop y aviso claro.
 *
 * Expone: `init()`, `start()`, `stop()` -> Promise<{ blob, url, filename, durationSec }>,
 * `downloadLast()`, `isRecording()`, `getElapsedSec()`, `getMode()`, `getLastWarning()`,
 * `dispose()` y el codificador puro `encodeWav16Bit(leftChunks, rightChunks, sampleRate)`.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniWavRecorder = WavRecorder
 *   - Node.js:   module.exports = WavRecorder
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root);
  } else {
    root.OmniWavRecorder = factory(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var WORKLET_URL = 'js/audio/worklets/recorder-worklet.js';
  var WORKLET_PROCESSOR_NAME = 'om84-recorder';
  var MAX_RECORDING_SEC = 300; // INVARIANT: tope de memoria de 5 minutos por toma.
  var FALLBACK_BUFFER_SIZE = 4096;
  var STOP_FLUSH_TIMEOUT_MS = 500;
  var WAV_HEADER_BYTES = 44;
  var WAV_BITS_PER_SAMPLE = 16;
  var WAV_CHANNELS = 2;

  var MODE_PENDING = 'pending';
  var MODE_WORKLET = 'worklet';
  var MODE_FALLBACK = 'fallback-buffer';

  // En file:// Chrome bloquea addModule con CORS; ir directo al fallback de
  // captura evita errores de consola durante la inicialización.
  function isFileProtocol() {
    try {
      if (root && root.location && root.location.protocol === 'file:') return true;
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') return true;
    } catch (err) {
      return true;
    }
    return false;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function formatTimestamp(date) {
    return '' + date.getFullYear() +
      pad2(date.getMonth() + 1) +
      pad2(date.getDate()) + '-' +
      pad2(date.getHours()) +
      pad2(date.getMinutes()) +
      pad2(date.getSeconds());
  }

  function buildFilename(date) {
    return 'om84-session-' + formatTimestamp(date) + '.wav';
  }

  function writeAscii(view, offset, text) {
    for (var i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  }

  function writePcm16(view, offset, sample) {
    var value = (typeof sample === 'number' && Number.isFinite(sample)) ? sample : 0;
    if (value > 1) value = 1;
    else if (value < -1) value = -1;
    var intSample = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7FFF);
    if (intSample < -32768) intSample = -32768;
    else if (intSample > 32767) intSample = 32767;
    view.setInt16(offset, intSample, true);
  }

  /**
   * Codificador puro WAV PCM 16-bit estéreo little-endian con cabecera RIFF/WAVE.
   * @param {Array<Float32Array>} leftChunks Bloques del canal izquierdo.
   * @param {Array<Float32Array>} [rightChunks] Bloques del canal derecho (si falta, mono duplicado).
   * @param {number} sampleRate Frecuencia de muestreo en Hz.
   * @returns {ArrayBuffer} Archivo WAV completo.
   */
  function encodeWav16Bit(leftChunks, rightChunks, sampleRate) {
    if (!leftChunks || typeof leftChunks.length !== 'number') {
      throw new TypeError('OmniWavRecorder: leftChunks debe ser un arreglo de bloques');
    }
    if (typeof sampleRate !== 'number' || !Number.isFinite(sampleRate) || sampleRate <= 0) {
      throw new TypeError('OmniWavRecorder: sampleRate debe ser un número positivo');
    }
    var rate = Math.round(sampleRate);
    var hasRight = Boolean(rightChunks && typeof rightChunks.length === 'number' && rightChunks.length > 0);

    var totalFrames = 0;
    for (var c = 0; c < leftChunks.length; c++) {
      var lc = leftChunks[c];
      if (!lc || typeof lc.length !== 'number') continue;
      var rc = hasRight && rightChunks[c] ? rightChunks[c] : lc;
      var frames = Math.min(lc.length, rc.length);
      if (frames > 0) totalFrames += frames;
    }

    var dataBytes = totalFrames * WAV_CHANNELS * (WAV_BITS_PER_SAMPLE / 8);
    var buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
    var view = new DataView(buffer);

    writeAscii(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeAscii(view, 8, 'WAVE');
    writeAscii(view, 12, 'fmt ');
    view.setUint32(16, 16, true); // tamaño del bloque fmt
    view.setUint16(20, 1, true);  // PCM
    view.setUint16(22, WAV_CHANNELS, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * WAV_CHANNELS * (WAV_BITS_PER_SAMPLE / 8), true); // byteRate
    view.setUint16(32, WAV_CHANNELS * (WAV_BITS_PER_SAMPLE / 8), true);        // blockAlign
    view.setUint16(34, WAV_BITS_PER_SAMPLE, true);
    writeAscii(view, 36, 'data');
    view.setUint32(40, dataBytes, true);

    var offset = WAV_HEADER_BYTES;
    for (var k = 0; k < leftChunks.length; k++) {
      var left = leftChunks[k];
      if (!left || typeof left.length !== 'number') continue;
      var right = hasRight && rightChunks[k] ? rightChunks[k] : left;
      var count = Math.min(left.length, right.length);
      for (var i = 0; i < count; i++) {
        writePcm16(view, offset, left[i]);
        writePcm16(view, offset + 2, right[i]);
        offset += 4;
      }
    }

    return buffer;
  }

  function copyToFloat32(value) {
    if (value instanceof Float32Array) return new Float32Array(value);
    if (!value || typeof value.length !== 'number') return null;
    var out = new Float32Array(value.length);
    for (var i = 0; i < value.length; i++) {
      var sample = value[i];
      out[i] = (typeof sample === 'number' && Number.isFinite(sample)) ? sample : 0;
    }
    return out;
  }

  /**
   * @param {AudioContext} audioCtx Contexto Web Audio.
   * @param {AudioNode} tapNode Nodo tap post-FX/post-limitador (`effectsChain.getTapNode()`).
   * @param {Object} [options] { maxRecordingSec, autoDownload, onAutoStop }
   */
  function WavRecorder(audioCtx, tapNode, options) {
    if (!(this instanceof WavRecorder)) {
      return new WavRecorder(audioCtx, tapNode, options);
    }
    if (!audioCtx || typeof audioCtx !== 'object') {
      throw new TypeError('OmniWavRecorder: audioCtx requerido');
    }
    if (!tapNode || typeof tapNode.connect !== 'function') {
      throw new TypeError('OmniWavRecorder: tapNode con connect() requerido');
    }

    var opts = options && typeof options === 'object' ? options : {};
    this.ctx = audioCtx;
    this.tapNode = tapNode;
    this.sampleRate = (typeof audioCtx.sampleRate === 'number' && Number.isFinite(audioCtx.sampleRate) && audioCtx.sampleRate > 0)
      ? Math.round(audioCtx.sampleRate)
      : 44100;
    this.maxRecordingSec = (typeof opts.maxRecordingSec === 'number' && Number.isFinite(opts.maxRecordingSec) && opts.maxRecordingSec > 0)
      ? opts.maxRecordingSec
      : MAX_RECORDING_SEC;
    this.autoDownload = opts.autoDownload !== false;
    this.onAutoStop = typeof opts.onAutoStop === 'function' ? opts.onAutoStop : null;

    this.mode = MODE_PENDING;
    this._initialized = false;
    this._initPromise = null;
    this._workletNode = null;
    this._fallbackNode = null;
    this._fallbackConnected = false;
    this._muteGain = null;

    this._takeSeq = 0;
    this._takeId = null;
    this._accepting = false;
    this._recording = false;
    this._startedAtMs = 0;
    this._startDate = null;
    this._leftChunks = [];
    this._rightChunks = [];
    this._totalFrames = 0;
    this._lastResult = null;
    this._lastWarning = null;

    this._limitTimer = null;
    this._stopTimeout = null;
    this._stopPromise = null;
    this._resolveStop = null;
    this._stopAutoStopped = false;

    this.disposed = false;
  }

  WavRecorder.prototype._tryInitWorklet = async function () {
    var ctx = this.ctx;
    if (isFileProtocol()) return false;
    if (!ctx.audioWorklet || typeof ctx.audioWorklet.addModule !== 'function') return false;
    var WorkletNodeCtor = typeof AudioWorkletNode === 'function'
      ? AudioWorkletNode
      : (root && typeof root.AudioWorkletNode === 'function' ? root.AudioWorkletNode : null);
    if (!WorkletNodeCtor) return false;

    var self = this;
    try {
      await ctx.audioWorklet.addModule(WORKLET_URL);
      if (this.disposed) return false;
      var node = new WorkletNodeCtor(ctx, WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        channelCount: 2,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
      });

      this._muteGain = ctx.createGain();
      if (this._muteGain && this._muteGain.gain) this._muteGain.gain.value = 0;

      this._workletNode = node;
      this.tapNode.connect(node);
      node.connect(this._muteGain);
      if (ctx.destination) this._muteGain.connect(ctx.destination);

      if (node.port) {
        node.port.onmessage = function (event) {
          self._handleWorkletMessage(event && event.data);
        };
      }
      try {
        node.onprocessorerror = function () {
          if (self._workletNode !== node) return;
          self._teardownWorklet();
          self.mode = MODE_FALLBACK;
          self._initFallback();
        };
      } catch (err) {
        // Sin soporte de onprocessorerror: no crítico.
      }
      return true;
    } catch (err) {
      this._teardownWorklet();
      return false;
    }
  };

  WavRecorder.prototype._initFallback = function () {
    this.mode = MODE_FALLBACK;
    var ctx = this.ctx;
    if (typeof ctx.createScriptProcessor !== 'function') {
      this._fallbackNode = null;
      return;
    }
    var self = this;
    try {
      var node = ctx.createScriptProcessor(FALLBACK_BUFFER_SIZE, 2, 2);
      node.onaudioprocess = function (event) {
        if (!self._accepting) return;
        var inputBuffer = event && event.inputBuffer;
        if (!inputBuffer || typeof inputBuffer.getChannelData !== 'function') return;
        var left = inputBuffer.getChannelData(0);
        var right = inputBuffer.numberOfChannels > 1 ? inputBuffer.getChannelData(1) : left;
        self._pushChunk(left, right);
      };
      this._fallbackNode = node;
      this._fallbackConnected = false;
      if (typeof ctx.createGain === 'function') {
        this._muteGain = ctx.createGain();
        if (this._muteGain && this._muteGain.gain) this._muteGain.gain.value = 0;
      }
      // T17.9: el ScriptProcessor se conecta bajo demanda en start() y se
      // desconecta tras _finishStop() para no consumir CPU en reposo (file://).
      if (this._recording && this._accepting) this._connectFallbackCapture();
    } catch (err) {
      // Fallback silencioso: start()/stop() siguen respondiendo sin captura.
      this._fallbackNode = null;
      this._fallbackConnected = false;
    }
  };

  WavRecorder.prototype._connectFallbackCapture = function () {
    if (!this._fallbackNode || this._fallbackConnected) return;
    var node = this._fallbackNode;
    try {
      this.tapNode.connect(node);
      if (this._muteGain) {
        node.connect(this._muteGain);
        if (this.ctx.destination) this._muteGain.connect(this.ctx.destination);
      }
      this._fallbackConnected = true;
    } catch (err) {
      try { this.tapNode.disconnect(node); } catch (e1) { /* noop */ }
      try { node.disconnect(); } catch (e2) { /* noop */ }
      try { if (this._muteGain) this._muteGain.disconnect(); } catch (e3) { /* noop */ }
      this._fallbackConnected = false;
    }
  };

  WavRecorder.prototype._disconnectFallbackCapture = function () {
    if (!this._fallbackNode || !this._fallbackConnected) return;
    var node = this._fallbackNode;
    try {
      if (this.tapNode && typeof this.tapNode.disconnect === 'function') {
        this.tapNode.disconnect(node);
      }
    } catch (err) { /* noop */ }
    try {
      if (typeof node.disconnect === 'function') node.disconnect();
    } catch (err) { /* noop */ }
    try {
      if (this._muteGain && typeof this._muteGain.disconnect === 'function') {
        this._muteGain.disconnect();
      }
    } catch (err) { /* noop */ }
    this._fallbackConnected = false;
  };

  WavRecorder.prototype._teardownWorklet = function () {
    var node = this._workletNode;
    this._workletNode = null;
    if (node) {
      if (this.tapNode && typeof this.tapNode.disconnect === 'function') {
        try {
          this.tapNode.disconnect(node);
        } catch (err) {
          // Conexión ya inexistente.
        }
      }
      try {
        if (node.port) node.port.onmessage = null;
      } catch (err) {
        // Ignorar.
      }
      try {
        node.onprocessorerror = null;
      } catch (err) {
        // Ignorar.
      }
      try {
        node.disconnect();
      } catch (err) {
        // Ignorar.
      }
    }
    if (this._muteGain) {
      try {
        this._muteGain.disconnect();
      } catch (err) {
        // Ignorar.
      }
      this._muteGain = null;
    }
  };

  WavRecorder.prototype._teardownFallback = function () {
    var node = this._fallbackNode;
    this._fallbackNode = null;
    this._fallbackConnected = false;
    if (node) {
      try {
        node.onaudioprocess = null;
      } catch (err) {
        // Ignorar.
      }
      if (this.tapNode && typeof this.tapNode.disconnect === 'function') {
        try {
          this.tapNode.disconnect(node);
        } catch (err) {
          // Conexión ya inexistente.
        }
      }
      try {
        node.disconnect();
      } catch (err) {
        // Ignorar.
      }
    }
    if (this._muteGain) {
      try {
        this._muteGain.disconnect();
      } catch (err) {
        // Ignorar.
      }
      this._muteGain = null;
    }
  };

  /**
   * Inicializa la captura: intenta AudioWorklet y si no está disponible (p. ej. `file://`)
   * activa el fallback de buffer PCM. Nunca rechaza la promesa.
   * @returns {Promise<'worklet'|'fallback-buffer'>}
   */
  WavRecorder.prototype.init = function () {
    if (this._initPromise) return this._initPromise;
    var self = this;
    this._initPromise = (async function () {
      var workletReady = false;
      try {
        workletReady = await self._tryInitWorklet();
      } catch (err) {
        workletReady = false;
      }
      if (self.disposed) return self.mode;
      if (workletReady) {
        self.mode = MODE_WORKLET;
      } else {
        self._initFallback();
      }
      self._initialized = true;
      return self.mode;
    })();
    return this._initPromise;
  };

  WavRecorder.prototype._sendWorkletStart = function (takeId) {
    if (!this._workletNode || !this._workletNode.port) return;
    try {
      this._workletNode.port.postMessage({ type: 'start', takeId: takeId });
    } catch (err) {
      // Puerto cerrado: se ignora.
    }
  };

  WavRecorder.prototype._sendWorkletStop = function (takeId) {
    if (!this._workletNode || !this._workletNode.port) return;
    try {
      this._workletNode.port.postMessage({ type: 'stop', takeId: takeId });
    } catch (err) {
      // Puerto cerrado: se ignora.
    }
  };

  WavRecorder.prototype._messageMatchesTake = function (data) {
    if (data.takeId === undefined || data.takeId === null) return true;
    return data.takeId === this._takeId;
  };

  WavRecorder.prototype._handleWorkletMessage = function (data) {
    if (!data || typeof data !== 'object') return;
    if (!this._messageMatchesTake(data)) return;
    if (data.type === 'chunk') {
      if (!this._accepting) return;
      this._pushChunk(data.left, data.right);
    } else if (data.type === 'stopped') {
      if (this._stopPromise) this._finishStop();
    }
  };

  WavRecorder.prototype._clearLimitTimer = function () {
    if (this._limitTimer !== null) {
      clearTimeout(this._limitTimer);
      this._limitTimer = null;
    }
  };

  WavRecorder.prototype._resetTake = function () {
    this._leftChunks = [];
    this._rightChunks = [];
    this._totalFrames = 0;
    this._lastWarning = null;
  };

  /**
   * Arranca una toma nueva. Síncrono: `isRecording()` es true de inmediato; la captura
   * real comienza en cuanto `init()` resuelve el modo worklet/fallback.
   * @returns {boolean} true si arrancó.
   */
  WavRecorder.prototype.start = function () {
    if (this.disposed) return false;
    if (this._recording || this._stopPromise) return false;

    this._clearLimitTimer();
    this._resetTake();
    this._takeSeq += 1;
    var takeId = this._takeSeq;
    this._takeId = takeId;
    this._accepting = true;
    this._recording = true;
    this._startDate = new Date();
    this._startedAtMs = Date.now();

    var self = this;
    var limitMs = Math.max(1, Math.round(this.maxRecordingSec * 1000));
    this._limitTimer = setTimeout(function () {
      self._limitTimer = null;
      if (self._recording && self._takeId === takeId) self._handleLimitReached();
    }, limitMs);

    if (this._initialized) {
      if (this.mode === MODE_FALLBACK) this._connectFallbackCapture();
      this._sendWorkletStart(takeId);
    } else {
      this.init().then(function () {
        if (self._recording && self._takeId === takeId) {
          if (self.mode === MODE_FALLBACK) self._connectFallbackCapture();
          self._sendWorkletStart(takeId);
        }
      });
    }
    return true;
  };

  WavRecorder.prototype._pushChunk = function (leftRaw, rightRaw) {
    if (!this._accepting) return;
    var left = copyToFloat32(leftRaw);
    if (!left || left.length === 0) return;
    var right = rightRaw === undefined || rightRaw === null ? left : copyToFloat32(rightRaw);
    if (!right || right.length === 0) right = left;

    var frames = Math.min(left.length, right.length);
    if (frames <= 0) return;

    var maxFrames = Math.floor(this.maxRecordingSec * this.sampleRate);
    var remaining = maxFrames - this._totalFrames;
    if (remaining <= 0) {
      if (this._recording) this._handleLimitReached();
      return;
    }

    if (frames > remaining) {
      left = left.slice(0, remaining);
      right = right.slice(0, remaining);
      frames = remaining;
    }

    this._leftChunks.push(left);
    this._rightChunks.push(right);
    this._totalFrames += frames;

    if (this._totalFrames >= maxFrames && this._recording) {
      this._handleLimitReached();
    }
  };

  WavRecorder.prototype._handleLimitReached = function () {
    if (!this._recording) return;
    this._beginStop(true);
  };

  WavRecorder.prototype._finalizeTake = function () {
    var buffer = encodeWav16Bit(this._leftChunks, this._rightChunks, this.sampleRate);
    var durationSec = this._totalFrames / this.sampleRate;
    var date = this._startDate || new Date();
    var filename = buildFilename(date);

    if (this._lastResult && this._lastResult.url &&
        root && root.URL && typeof root.URL.revokeObjectURL === 'function') {
      try {
        root.URL.revokeObjectURL(this._lastResult.url);
      } catch (err) {
        // URL ya revocada.
      }
    }

    var blob = null;
    if (typeof Blob === 'function') {
      blob = new Blob([buffer], { type: 'audio/wav' });
    }
    // Liberar los chunks PCM inmediatamente tras construir el Blob (evita
    // retener ~115 MB por toma en memoria hasta la siguiente grabación).
    this._leftChunks = [];
    this._rightChunks = [];
    this._totalFrames = 0;
    var url = null;
    if (blob && root && root.URL && typeof root.URL.createObjectURL === 'function') {
      try {
        url = root.URL.createObjectURL(blob);
      } catch (err) {
        url = null;
      }
    }

    var result = {
      blob: blob,
      url: url,
      filename: filename,
      durationSec: durationSec,
    };
    this._lastResult = result;
    return result;
  };

  /**
   * Cierre en dos fases: al pedir stop se dejan de aceptar nuevas tomas pero se siguen
   * recibiendo los chunks pendientes hasta el mensaje `stopped` del worklet.
   */
  WavRecorder.prototype._beginStop = function (autoStopped) {
    if (this._stopPromise) return this._stopPromise;

    this._recording = false;
    this._clearLimitTimer();
    this._stopAutoStopped = Boolean(autoStopped);
    if (autoStopped) {
      this._lastWarning = 'Límite de memoria alcanzado (' +
        Math.round(this.maxRecordingSec) + ' s): grabación detenida automáticamente.';
    }

    var self = this;
    var promise = new Promise(function (resolve) {
      self._resolveStop = resolve;
    });
    this._stopPromise = promise;

    var takeId = this._takeId;
    if (this._workletNode) {
      this._stopTimeout = setTimeout(function () {
        self._stopTimeout = null;
        if (self._stopPromise === promise) self._finishStop();
      }, STOP_FLUSH_TIMEOUT_MS);
      this._sendWorkletStop(takeId);
    } else {
      this._finishStop();
    }
    return promise;
  };

  WavRecorder.prototype._finishStop = function () {
    if (!this._stopPromise) return;
    if (this._stopTimeout !== null) {
      clearTimeout(this._stopTimeout);
      this._stopTimeout = null;
    }

    var resolve = this._resolveStop;
    var autoStopped = this._stopAutoStopped;
    this._accepting = false;
    this._recording = false;
    this._resolveStop = null;
    this._stopPromise = null;
    this._stopAutoStopped = false;

    var result = this._finalizeTake();
    this._disconnectFallbackCapture();
    if (this.autoDownload) this.downloadLast();
    if (resolve) resolve(result);
    if (autoStopped && this.onAutoStop) {
      try {
        this.onAutoStop(result);
      } catch (err) {
        // Un callback de UI defectuoso no debe romper el grabador.
      }
    }
  };

  /**
   * Detiene la toma y devuelve una Promise que resuelve `{ blob, url, filename, durationSec }`.
   * Resuelve `null` si no había grabación activa.
   * @returns {Promise<{blob: Blob|null, url: string|null, filename: string, durationSec: number}|null>}
   */
  WavRecorder.prototype.stop = function () {
    if (!this._recording) {
      if (this._stopPromise) return this._stopPromise;
      return Promise.resolve(null);
    }
    return this._beginStop(false);
  };

  /**
   * Descarga la última toma como `om84-session-YYYYMMDD-HHMMSS.wav` (requiere DOM).
   * @returns {boolean} true si disparó la descarga.
   */
  WavRecorder.prototype.downloadLast = function () {
    var result = this._lastResult;
    if (!result || !result.url) return false;
    if (typeof document === 'undefined' || !document ||
        typeof document.createElement !== 'function') {
      return false;
    }
    try {
      var link = document.createElement('a');
      link.href = result.url;
      link.download = result.filename;
      if (link.style) link.style.display = 'none';
      if (document.body && typeof document.body.appendChild === 'function') {
        document.body.appendChild(link);
      }
      if (typeof link.click === 'function') link.click();
      if (link.parentNode && typeof link.parentNode.removeChild === 'function') {
        link.parentNode.removeChild(link);
      }
      return true;
    } catch (err) {
      return false;
    }
  };

  WavRecorder.prototype.isRecording = function () {
    return this._recording;
  };

  /** Segundos transcurridos de la toma activa (reloj monotónico de pared). */
  WavRecorder.prototype.getElapsedSec = function () {
    if (!this._recording) return 0;
    var elapsed = (Date.now() - this._startedAtMs) / 1000;
    if (!Number.isFinite(elapsed) || elapsed < 0) elapsed = 0;
    return Math.min(this.maxRecordingSec, elapsed);
  };

  WavRecorder.prototype.getMode = function () {
    return this.mode;
  };

  WavRecorder.prototype.getLastResult = function () {
    return this._lastResult;
  };

  WavRecorder.prototype.getLastWarning = function () {
    return this._lastWarning;
  };

  WavRecorder.prototype.setOnAutoStop = function (callback) {
    if (callback !== null && callback !== undefined && typeof callback !== 'function') {
      throw new TypeError('OmniWavRecorder: onAutoStop debe ser una función o null');
    }
    this.onAutoStop = callback || null;
    return this;
  };

  /** Libera nodos, temporizadores y URLs de objeto (higiene de memoria). */
  WavRecorder.prototype.dispose = function () {
    var wasActive = this._recording || Boolean(this._stopPromise);
    this._recording = false;
    this._accepting = false;
    this._clearLimitTimer();
    if (this._stopTimeout !== null) {
      clearTimeout(this._stopTimeout);
      this._stopTimeout = null;
    }
    if (this._resolveStop) {
      var resolve = this._resolveStop;
      this._resolveStop = null;
      this._stopPromise = null;
      resolve(null);
    }
    if (wasActive) this._sendWorkletStop(this._takeId);
    this._teardownWorklet();
    this._teardownFallback();
    if (this._lastResult && this._lastResult.url &&
        root && root.URL && typeof root.URL.revokeObjectURL === 'function') {
      try {
        root.URL.revokeObjectURL(this._lastResult.url);
      } catch (err) {
        // Ignorar.
      }
    }
    this._leftChunks = [];
    this._rightChunks = [];
    this._totalFrames = 0;
    this.disposed = true;
  };

  // Constantes y alias estáticos.
  WavRecorder.WORKLET_URL = WORKLET_URL;
  WavRecorder.WORKLET_PROCESSOR_NAME = WORKLET_PROCESSOR_NAME;
  WavRecorder.MAX_RECORDING_SEC = MAX_RECORDING_SEC;
  WavRecorder.FALLBACK_BUFFER_SIZE = FALLBACK_BUFFER_SIZE;
  WavRecorder.STOP_FLUSH_TIMEOUT_MS = STOP_FLUSH_TIMEOUT_MS;
  WavRecorder.MODE_PENDING = MODE_PENDING;
  WavRecorder.MODE_WORKLET = MODE_WORKLET;
  WavRecorder.MODE_FALLBACK = MODE_FALLBACK;
  WavRecorder.encodeWav16Bit = encodeWav16Bit;
  WavRecorder.WavRecorder = WavRecorder;
  WavRecorder.OmniWavRecorder = WavRecorder;
  WavRecorder.createWavRecorder = function (audioCtx, tapNode, options) {
    return new WavRecorder(audioCtx, tapNode, options);
  };

  return WavRecorder;
});
