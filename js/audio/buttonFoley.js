/*!
 * OM-84 Studio — Motor de Foley Mecánico Real (T13.2)
 *
 * Reproduce los 11 samples reales de botones (assets/sfx/*.wav) por un bus
 * directo a `audioCtx.destination`, completamente fuera de `EffectsChain` y
 * del `WavRecorder` (sin FX y sin ensuciar las grabaciones).
 *
 * - `preload()`: en http(s) carga los WAV desde assets/sfx/; en file:// o si
 *   fetch falla, decodifica la copia base64 embebida en `assets/sfx/foleyData.js`.
 * - `play(kind)`: 'chordDown' | 'chordUp' | 'switch' | 'power', con round-robin
 *   sin repetir índice consecutivo, micro-pitch ±2.5% y ganancia ±6%.
 * - `setEnabled(bool)`, `isEnabled()`, `setVolume(0..1)`, `destroy()`.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniButtonFoley = ButtonFoley
 *   - Node.js:   module.exports = ButtonFoley
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root, require('../../assets/sfx/foleyData.js'));
  } else {
    root.OmniButtonFoley = factory(root, root.OmniFoleyData || null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, FoleyData) {
  'use strict';

  var BASE_PATH = 'assets/sfx/';

  // Variaciones reales por tipo de botón (orden del round-robin).
  var FOLEY_KINDS = Object.freeze({
    chordDown: Object.freeze(['chord-down-1.wav', 'chord-down-2.wav', 'chord-down-3.wav']),
    chordUp: Object.freeze(['chord-up-1.wav', 'chord-up-2.wav', 'chord-up-3.wav']),
    switch: Object.freeze(['switch-click-1.wav', 'switch-click-2.wav', 'switch-click-3.wav']),
    power: Object.freeze(['power-clunk-1.wav', 'power-clunk-2.wav']),
  });

  // Ganancias calibradas sutiles y realistas para cada tipo.
  var DEFAULT_GAINS = Object.freeze({
    chordDown: 0.24,
    chordUp: 0.14,
    switch: 0.28,
    power: 0.34,
  });

  // INVARIANT: micro-variación orgánica acotada para no alterar el timbre real.
  var PITCH_JITTER = 0.025;
  var GAIN_JITTER = 0.06;

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function isFileProtocol() {
    try {
      if (typeof location !== 'undefined' && location && location.protocol === 'file:') return true;
      if (root && root.location && root.location.protocol === 'file:') return true;
    } catch (err) {
      return true;
    }
    return false;
  }

  function base64ToArrayBuffer(base64) {
    if (typeof base64 !== 'string' || base64.length === 0) return null;
    try {
      if (typeof atob === 'function') {
        var binary = atob(base64);
        var bytes = new Uint8Array(binary.length);
        for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes.buffer;
      }
      if (typeof Buffer !== 'undefined') {
        var nodeBuf = Buffer.from(base64, 'base64');
        var copy = new Uint8Array(nodeBuf.length);
        copy.set(nodeBuf);
        return copy.buffer;
      }
    } catch (err) {
      return null;
    }
    return null;
  }

  function ButtonFoley(audioCtx, options) {
    if (!(this instanceof ButtonFoley)) return new ButtonFoley(audioCtx, options);

    options = options && typeof options === 'object' ? options : {};
    this.audioCtx = audioCtx || null;
    this.enabled = options.enabled !== undefined ? !!options.enabled : true;
    this.volume = 1;
    if (typeof options.volume === 'number' && Number.isFinite(options.volume)) {
      this.volume = clamp(options.volume, 0, 1);
    }
    this.basePath = typeof options.basePath === 'string' ? options.basePath : BASE_PATH;
    this.data = options.foleyData || FoleyData || null;
    this._random = typeof options.random === 'function' ? options.random : Math.random;

    this._destroyed = false;
    this._preloadPromise = null;
    this._loadGeneration = 0;
    this._buffers = { chordDown: [], chordUp: [], switch: [], power: [] };
    this._rrIndex = { chordDown: -1, chordUp: -1, switch: -1, power: -1 };
    this._activeSources = [];
    this._lastPlayed = null;

    // Bus directo a audioCtx.destination (nunca a EffectsChain ni WavRecorder).
    this.outputGain = null;
    this._initBus();
  }

  ButtonFoley.prototype._initBus = function () {
    this.outputGain = null;
    var ctx = this.audioCtx;
    if (!ctx || typeof ctx.createGain !== 'function') return;
    try {
      var bus = ctx.createGain();
      if (!bus) return;
      if (bus.gain) bus.gain.value = this.volume;
      if (typeof bus.connect === 'function' && ctx.destination) bus.connect(ctx.destination);
      this.outputGain = bus;
    } catch (err) {
      this.outputGain = null;
    }
  };

  ButtonFoley.prototype._decode = function (arrayBuffer) {
    var ctx = this.audioCtx;
    if (!ctx || typeof ctx.decodeAudioData !== 'function') return Promise.resolve(null);

    return new Promise(function (resolve) {
      var settled = false;
      function finish(buffer) {
        if (settled) return;
        settled = true;
        resolve(buffer || null);
      }
      try {
        var result = ctx.decodeAudioData(arrayBuffer, finish, function () { finish(null); });
        if (result && typeof result.then === 'function') {
          result.then(finish, function () { finish(null); });
        } else if (result && typeof result === 'object') {
          finish(result);
        }
      } catch (err) {
        finish(null);
      }
    });
  };

  ButtonFoley.prototype._loadFromNetwork = function (fileName) {
    var self = this;
    if (isFileProtocol()) return Promise.resolve(null);
    if (typeof fetch !== 'function') return Promise.resolve(null);

    var url = this.basePath + fileName;
    try {
      return Promise.resolve(fetch(url, { cache: 'no-store' })).then(function (response) {
        if (!response || response.ok === false) return null;
        return response.arrayBuffer();
      }).then(function (arrayBuffer) {
        if (!arrayBuffer) return null;
        return self._decode(arrayBuffer);
      }).catch(function () {
        return null;
      });
    } catch (err) {
      return Promise.resolve(null);
    }
  };

  ButtonFoley.prototype._loadFromEmbedded = function (fileName) {
    if (!this.data || !this.data.FILES) return Promise.resolve(null);
    var encoded = this.data.FILES[fileName];
    if (!encoded) return Promise.resolve(null);
    var arrayBuffer = base64ToArrayBuffer(encoded);
    if (!arrayBuffer) return Promise.resolve(null);
    return this._decode(arrayBuffer);
  };

  ButtonFoley.prototype._loadFile = function (fileName) {
    var self = this;
    return this._loadFromNetwork(fileName).then(function (buffer) {
      if (buffer) return buffer;
      return self._loadFromEmbedded(fileName);
    });
  };

  /**
   * Precarga y decodifica los 11 WAV reales.
   * Devuelve Promise<{ loaded, total }>; nunca rechaza.
   */
  ButtonFoley.prototype.preload = function () {
    var self = this;
    var total = 0;
    Object.keys(FOLEY_KINDS).forEach(function (kind) {
      total += FOLEY_KINDS[kind].length;
    });

    if (this._destroyed) return Promise.resolve({ loaded: 0, total: 0 });
    if (this._preloadPromise) return this._preloadPromise;
    if (!this.audioCtx) {
      this._preloadPromise = Promise.resolve({ loaded: 0, total: total });
      return this._preloadPromise;
    }

    var generation = ++this._loadGeneration;
    var tasks = [];
    Object.keys(FOLEY_KINDS).forEach(function (kind) {
      var names = FOLEY_KINDS[kind];
      self._buffers[kind] = new Array(names.length).fill(null);
      names.forEach(function (fileName, index) {
        tasks.push(self._loadFile(fileName).then(function (buffer) {
          if (self._destroyed || generation !== self._loadGeneration) return;
          self._buffers[kind][index] = buffer || null;
        }).catch(function () {
          // Un fallo aislado nunca debe romper el resto de la precarga.
        }));
      });
    });

    this._preloadPromise = Promise.all(tasks).then(function () {
      var loaded = 0;
      Object.keys(FOLEY_KINDS).forEach(function (kind) {
        (self._buffers[kind] || []).forEach(function (buffer) {
          if (buffer) loaded++;
        });
      });
      return { loaded: loaded, total: total };
    });
    return this._preloadPromise;
  };

  ButtonFoley.prototype._trackSource = function (source) {
    this._activeSources.push(source);
  };

  ButtonFoley.prototype._untrackSource = function (source) {
    var index = this._activeSources.indexOf(source);
    if (index !== -1) this._activeSources.splice(index, 1);
  };

  /**
   * Reproduce una variación del tipo indicado.
   * Devuelve true si programó el sonido; false en silencio si está desactivado,
   * destruido, sin AudioContext o sin buffers decodificados todavía.
   */
  ButtonFoley.prototype.play = function (kind) {
    if (this._destroyed || !this.enabled) return false;
    var ctx = this.audioCtx;
    if (!ctx || typeof ctx.createBufferSource !== 'function') return false;

    var names = FOLEY_KINDS[kind];
    if (!names || names.length === 0) return false;

    var list = this._buffers[kind] || [];
    var length = names.length;
    var last = this._rrIndex[kind];
    var chosen = -1;
    for (var step = 1; step <= length; step++) {
      var candidate = (last + step) % length;
      if (list[candidate]) {
        chosen = candidate;
        break;
      }
    }
    if (chosen === -1) return false;

    var source = null;
    var playbackGain = null;
    var self = this;
    try {
      this._rrIndex[kind] = chosen;
      var buffer = list[chosen];

      source = ctx.createBufferSource();
      if (!source) return false;
      source.buffer = buffer;

      var rate = 1 + (this._random() * 2 - 1) * PITCH_JITTER;
      if ('playbackRate' in source && source.playbackRate && typeof source.playbackRate === 'object') {
        source.playbackRate.value = rate;
      } else {
        source.playbackRate = rate;
      }

      var baseGain = DEFAULT_GAINS[kind] || 0;
      var gainValue = baseGain * (1 + (this._random() * 2 - 1) * GAIN_JITTER);

      if (typeof ctx.createGain === 'function') {
        playbackGain = ctx.createGain();
        if (playbackGain && playbackGain.gain) playbackGain.gain.value = gainValue;
      }

      if (playbackGain) {
        if (typeof source.connect === 'function') source.connect(playbackGain);
        var bus = this.outputGain || ctx.destination;
        if (bus && typeof playbackGain.connect === 'function') playbackGain.connect(bus);
      } else if (typeof source.connect === 'function') {
        var fallbackBus = this.outputGain || ctx.destination;
        if (fallbackBus) source.connect(fallbackBus);
      }

      source.onended = function () {
        self._untrackSource(source);
        try { if (typeof source.disconnect === 'function') source.disconnect(); } catch (err) {}
        try { if (playbackGain && typeof playbackGain.disconnect === 'function') playbackGain.disconnect(); } catch (err) {}
      };

      this._trackSource(source);
      this._lastPlayed = {
        kind: kind,
        index: chosen,
        fileName: names[chosen],
        playbackRate: rate,
        gain: gainValue,
      };

      if (typeof source.start === 'function') source.start(0);
      return true;
    } catch (err) {
      try { if (source && typeof source.disconnect === 'function') source.disconnect(); } catch (e1) {}
      try { if (playbackGain && typeof playbackGain.disconnect === 'function') playbackGain.disconnect(); } catch (e2) {}
      return false;
    }
  };

  ButtonFoley.prototype.setEnabled = function (value) {
    this.enabled = !!value;
    return this.enabled;
  };

  ButtonFoley.prototype.isEnabled = function () {
    return this.enabled;
  };

  ButtonFoley.prototype.setVolume = function (value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return this.volume;
    this.volume = clamp(value, 0, 1);
    if (this.outputGain && this.outputGain.gain) {
      try {
        var gain = this.outputGain.gain;
        var now = (this.audioCtx && typeof this.audioCtx.currentTime === 'number' &&
          Number.isFinite(this.audioCtx.currentTime)) ? this.audioCtx.currentTime : 0;
        if (typeof gain.setTargetAtTime === 'function') {
          gain.setTargetAtTime(this.volume, now, 0.015);
        } else {
          gain.value = this.volume;
        }
      } catch (err) {
        try { this.outputGain.gain.value = this.volume; } catch (err2) {}
      }
    }
    return this.volume;
  };

  ButtonFoley.prototype.getVolume = function () {
    return this.volume;
  };

  ButtonFoley.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    this._loadGeneration++;
    this._preloadPromise = null;

    var active = this._activeSources.slice();
    active.forEach(function (source) {
      try { if (typeof source.stop === 'function') source.stop(0); } catch (err) {}
      try { if (typeof source.disconnect === 'function') source.disconnect(); } catch (err) {}
    });
    this._activeSources = [];

    if (this.outputGain && typeof this.outputGain.disconnect === 'function') {
      try { this.outputGain.disconnect(); } catch (err) {}
    }
    this.outputGain = null;
    this.audioCtx = null;
    this._buffers = { chordDown: [], chordUp: [], switch: [], power: [] };
    this._rrIndex = { chordDown: -1, chordUp: -1, switch: -1, power: -1 };
    this._lastPlayed = null;
  };

  ButtonFoley.prototype.getLastPlayed = function () {
    return this._lastPlayed ? Object.assign({}, this._lastPlayed) : null;
  };

  ButtonFoley.createButtonFoley = function (audioCtx, options) {
    return new ButtonFoley(audioCtx, options);
  };
  ButtonFoley.ButtonFoley = ButtonFoley;
  ButtonFoley.FOLEY_KINDS = FOLEY_KINDS;
  ButtonFoley.DEFAULT_GAINS = DEFAULT_GAINS;
  ButtonFoley.PITCH_JITTER = PITCH_JITTER;
  ButtonFoley.GAIN_JITTER = GAIN_JITTER;
  ButtonFoley.BASE_PATH = BASE_PATH;

  return ButtonFoley;
});
