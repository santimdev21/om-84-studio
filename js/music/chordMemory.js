/*!
 * OM-84 Studio — Secuenciador CHORD MEMORY del OM-84 (T4.2)
 *
 * Grabador/reproductor de progresiones de hasta 64 acordes:
 *   - Estados: 'idle' | 'recording' | 'playing'.
 *   - REC: graba acordes en secuencia; PLAY: reproduce en bucle;
 *     STEP (`advanceStep`): avanza manualmente o por compás desde el ritmo.
 *   - Emite snapshots `onChange(state)` para el mini visor LED:
 *     `REC [04]`, `PLAY 2/8: Cmaj7`, `IDLE [04]`.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniChordMemory = ChordMemorySequencer (con .ChordMemorySequencer)
 *   - Node.js:   module.exports = ChordMemorySequencer (con .ChordMemorySequencer)
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniChordMemory = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_MAX_STEPS = 64;
  var STATE_IDLE = 'idle';
  var STATE_RECORDING = 'recording';
  var STATE_PLAYING = 'playing';
  var STATES = Object.freeze([STATE_IDLE, STATE_RECORDING, STATE_PLAYING]);

  var QUALITY_SUFFIX = Object.freeze({
    major: '',
    minor: 'm',
    '7th': '7',
    maj7: 'maj7',
    min7: 'm7',
    dim: 'dim',
    aug: 'aug',
  });

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function formatChordName(chord) {
    if (!chord || typeof chord !== 'object') return '--';
    var root = typeof chord.root === 'string' ? chord.root : '';
    var quality = typeof chord.quality === 'string' ? chord.quality : '';
    if (!root) return quality || '--';
    if (Object.prototype.hasOwnProperty.call(QUALITY_SUFFIX, quality)) {
      return root + QUALITY_SUFFIX[quality];
    }
    return quality ? root + ' ' + quality : root;
  }

  function validateChordInput(chord) {
    if (!chord || typeof chord !== 'object' || Array.isArray(chord)) {
      throw new TypeError('OmniChordMemory: recordChord espera un objeto { root, quality }');
    }
    if (typeof chord.root !== 'string' || chord.root.trim() === '') {
      throw new TypeError('OmniChordMemory: root debe ser una cadena no vacía');
    }
    if (typeof chord.quality !== 'string' || chord.quality.trim() === '') {
      throw new TypeError('OmniChordMemory: quality debe ser una cadena no vacía');
    }
    return {
      root: chord.root.trim(),
      quality: chord.quality.trim(),
    };
  }

  /**
   * @param {number} [maxSteps=64] Número máximo de acordes memorizables (entero >= 1).
   */
  function ChordMemorySequencer(maxSteps) {
    if (!(this instanceof ChordMemorySequencer)) {
      return new ChordMemorySequencer(maxSteps);
    }

    var limit = (maxSteps === undefined || maxSteps === null) ? DEFAULT_MAX_STEPS : maxSteps;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1) {
      throw new RangeError('OmniChordMemory: maxSteps debe ser un entero positivo');
    }

    this.maxSteps = limit;
    this._sequence = [];
    this._state = STATE_IDLE;
    this._index = -1;
    this._repeat = true;
    this._listeners = [];
  }

  ChordMemorySequencer.prototype.getRepeat = function () {
    return this._repeat;
  };

  ChordMemorySequencer.prototype.setRepeat = function (enabled) {
    var next = Boolean(enabled);
    if (next === this._repeat) return this._repeat;
    this._repeat = next;
    this._emit();
    return this._repeat;
  };

  ChordMemorySequencer.prototype.getState = function () {
    return this._state;
  };

  ChordMemorySequencer.prototype.getCount = function () {
    return this._sequence.length;
  };

  ChordMemorySequencer.prototype.getMaxSteps = function () {
    return this.maxSteps;
  };

  /** Devuelve una copia de la secuencia grabada. */
  ChordMemorySequencer.prototype.getSequence = function () {
    var copy = [];
    for (var i = 0; i < this._sequence.length; i++) {
      copy.push({ root: this._sequence[i].root, quality: this._sequence[i].quality });
    }
    return copy;
  };

  /** Acorde actual en reproducción/edición o null si no hay índice válido. */
  ChordMemorySequencer.prototype.getCurrentChord = function () {
    if (this._index < 0 || this._index >= this._sequence.length) return null;
    var chord = this._sequence[this._index];
    return { root: chord.root, quality: chord.quality };
  };

  ChordMemorySequencer.prototype._emit = function () {
    if (this._listeners.length === 0) return;
    var snapshot = {
      state: this._state,
      count: this._sequence.length,
      maxSteps: this.maxSteps,
      index: this._index,
      repeat: this._repeat,
      current: this.getCurrentChord(),
      statusText: this.getStatusText(),
      sequence: this.getSequence(),
    };
    var listeners = this._listeners.slice();
    for (var i = 0; i < listeners.length; i++) {
      listeners[i](snapshot);
    }
  };

  /**
   * Alterna grabación. Al entrar en REC se limpia la secuencia previa y se graba desde cero.
   * @returns {'idle'|'recording'}
   */
  ChordMemorySequencer.prototype.toggleRecord = function () {
    if (this._state === STATE_RECORDING) {
      this._state = STATE_IDLE;
      this._index = -1;
      this._emit();
      return this._state;
    }
    this._sequence = [];
    this._index = -1;
    this._state = STATE_RECORDING;
    this._emit();
    return this._state;
  };

  /**
   * Añade un acorde durante REC. Devuelve false si no está grabando o si alcanzó el tope.
   */
  ChordMemorySequencer.prototype.recordChord = function (chord) {
    if (this._state !== STATE_RECORDING) return false;
    var normalized = validateChordInput(chord);
    if (this._sequence.length >= this.maxSteps) return false;

    this._sequence.push(normalized);
    this._index = this._sequence.length - 1;
    this._emit();
    return true;
  };

  /**
   * Alterna reproducción en bucle. Con memoria vacía permanece en idle.
   * @returns {'idle'|'playing'}
   */
  ChordMemorySequencer.prototype.togglePlay = function () {
    if (this._state === STATE_PLAYING) {
      this._state = STATE_IDLE;
      this._index = -1;
      this._emit();
      return this._state;
    }

    if (this._sequence.length === 0) {
      var previousState = this._state;
      this._state = STATE_IDLE;
      this._index = -1;
      if (previousState !== STATE_IDLE) this._emit();
      return this._state;
    }

    this._state = STATE_PLAYING;
    this._index = 0;
    this._emit();
    return this._state;
  };

  /**
   * Detiene grabación o reproducción y vuelve a idle.
   */
  ChordMemorySequencer.prototype.stop = function () {
    if (this._state === STATE_IDLE && this._index === -1) return this._state;
    this._state = STATE_IDLE;
    this._index = -1;
    this._emit();
    return this._state;
  };

  /**
   * Añade un acorde al final de la secuencia incluso en estado idle (botón `enter`
   * en modo programación OM-84). Respeta maxSteps y valida { root, quality }.
   */
  ChordMemorySequencer.prototype.appendStep = function (chord) {
    var normalized = validateChordInput(chord);
    if (this._sequence.length >= this.maxSteps) return false;
    this._sequence.push(normalized);
    this._index = this._sequence.length - 1;
    this._emit();
    return true;
  };

  /**
   * Avanza al siguiente acorde (STEP manual o por compás desde el ritmo).
   * En idle parte desde el primer acorde y envuelve; en playing con repeat=false
   * se detiene limpiamente al terminar el último paso (one-shot).
   * @returns {{root: string, quality: string}|null}
   */
  ChordMemorySequencer.prototype.advanceStep = function () {
    var length = this._sequence.length;
    if (this._state === STATE_RECORDING || length === 0) return null;

    if (this._state === STATE_PLAYING && !this._repeat && this._index >= length - 1) {
      this._state = STATE_IDLE;
      this._index = -1;
      this._emit();
      return null;
    }

    var nextIndex = (this._index + 1) % length;
    if (nextIndex < 0) nextIndex = 0;
    this._index = nextIndex;
    this._emit();
    return this.getCurrentChord();
  };

  /**
   * Borra un paso concreto de la secuencia. Devuelve true si se eliminó.
   */
  ChordMemorySequencer.prototype.deleteStep = function (index) {
    if (typeof index !== 'number' || !Number.isInteger(index)) {
      throw new TypeError('OmniChordMemory: index debe ser un entero');
    }
    if (index < 0 || index >= this._sequence.length) return false;

    this._sequence.splice(index, 1);
    var length = this._sequence.length;
    if (this._state === STATE_RECORDING) {
      // REC sigue activo aunque se borre el último paso; índice = length - 1 (-1 si vacía).
      this._index = length - 1;
    } else if (length === 0) {
      this._state = STATE_IDLE;
      this._index = -1;
    } else if (this._state === STATE_PLAYING) {
      if (!this._repeat && this._index >= length) {
        this._state = STATE_IDLE;
        this._index = -1;
      } else if (this._index >= length) {
        this._index = 0;
      } else if (this._index > index) {
        this._index -= 1;
      } else if (this._index === index) {
        this._index = this._index % length;
      }
    } else if (index <= this._index) {
      this._index -= 1;
    }
    this._emit();
    return true;
  };

  /** Borra el último paso grabado (RETROCESO en REC). */
  ChordMemorySequencer.prototype.eraseLastStep = function () {
    if (this._sequence.length === 0) return false;
    return this.deleteStep(this._sequence.length - 1);
  };

  /**
   * Limpia toda la memoria y vuelve a idle.
   */
  ChordMemorySequencer.prototype.clear = function () {
    this._sequence = [];
    this._index = -1;
    this._state = STATE_IDLE;
    this._emit();
    return true;
  };

  /**
   * Texto para el mini visor LED: `REC [04]`, `PLAY 2/8: Cmaj7` o `IDLE [04]`.
   */
  ChordMemorySequencer.prototype.getStatusText = function () {
    if (this._state === STATE_RECORDING) {
      return 'REC [' + pad2(this._sequence.length) + ']';
    }
    if (this._state === STATE_PLAYING) {
      var total = this._sequence.length;
      if (total === 0) return 'PLAY 0/0';
      var position = this._index < 0 ? 0 : this._index;
      return 'PLAY ' + (position + 1) + '/' + total + ': ' +
        formatChordName(this._sequence[position]);
    }
    return 'IDLE [' + pad2(this._sequence.length) + ']';
  };

  /**
   * Suscribe un callback a cada cambio de estado. Devuelve función unsubscribe().
   */
  ChordMemorySequencer.prototype.subscribe = function (callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('OmniChordMemory: callback inválido');
    }
    var self = this;
    this._listeners.push(callback);
    var active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      var index = self._listeners.indexOf(callback);
      if (index !== -1) self._listeners.splice(index, 1);
    };
  };

  /** Instantánea del estado actual (útil para render inicial sin suscripción). */
  ChordMemorySequencer.prototype.getSnapshot = function () {
    return {
      state: this._state,
      count: this._sequence.length,
      maxSteps: this.maxSteps,
      index: this._index,
      repeat: this._repeat,
      current: this.getCurrentChord(),
      statusText: this.getStatusText(),
      sequence: this.getSequence(),
    };
  };

  // Constantes y alias estáticos.
  ChordMemorySequencer.DEFAULT_MAX_STEPS = DEFAULT_MAX_STEPS;
  ChordMemorySequencer.STATES = STATES;
  ChordMemorySequencer.STATE_IDLE = STATE_IDLE;
  ChordMemorySequencer.STATE_RECORDING = STATE_RECORDING;
  ChordMemorySequencer.STATE_PLAYING = STATE_PLAYING;
  ChordMemorySequencer.formatChordName = formatChordName;
  ChordMemorySequencer.ChordMemorySequencer = ChordMemorySequencer;
  ChordMemorySequencer.OmniChordMemory = ChordMemorySequencer;
  ChordMemorySequencer.createChordMemory = function (maxSteps) {
    return new ChordMemorySequencer(maxSteps);
  };

  return ChordMemorySequencer;
});
