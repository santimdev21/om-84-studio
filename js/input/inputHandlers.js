/*!
 * OM-84 Studio — Entradas QWERTY y Web MIDI (T6.1)
 *
 * Responsabilidades:
 *   - Mapeo QWERTY de las 3 filas x 12 columnas (36 botones de la matriz):
 *       fila 0: Q W E R T Y U I O P [ ]
 *       fila 1: A S D F G H J K L ; ' \
 *       fila 2: Z X C V B N M , . / ` ↵
 *     Ignora `event.repeat`, respeta campos editables y permite pulsar varias
 *     filas de la misma columna en CHORDS para resolver los 84 acordes reales.
 *   - Fila numérica `1..0 - =` -> 12 bandas del Strumplate (sin Backspace).
 *   - Atajos: Space (RHYTHM START/STOP), Tab (MEMORY), Escape (MUTE HARP/PANIC),
 *     ArrowUp/ArrowDown (octava en SOLO NOTES / HARP ENV).
 *   - Web MIDI API con hot-plug, Note On/Off, CC#64 (pedal sustain) y adaptación
 *     al `playMode` activo:
 *       chords   -> C2..B3 (36..59) seleccionan acorde/calidad; C4+ (60+) strum.
 *       solo     -> notas polifónicas con velocidad (0..1).
 *       harp_env -> disparo de envolvente de arpa con velocidad.
 *   - Fallback silencioso si `navigator.requestMIDIAccess` no existe o falla
 *     (p. ej. apertura directa `file://`).
 *
 * VST3-Ready: esta capa solo escribe en `ParameterStore` o invoca callbacks de
 * alto nivel; nunca crea ni manipula nodos de Web Audio.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniInputHandlers = InputHandlers (con alias estáticos)
 *   - Node.js:   module.exports = InputHandlers (con .OmniInputHandlers)
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../music/theory.js'), root);
  } else {
    root.OmniInputHandlers = factory(root.OmniTheory || null, root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (DefaultTheory, root) {
  'use strict';

  var ROWS = Object.freeze([
    Object.freeze({ key: 'maj', quality: 'major', label: 'MAJ' }),
    Object.freeze({ key: 'min', quality: 'minor', label: 'MIN' }),
    Object.freeze({ key: 'seventh', quality: '7th', label: '7TH' }),
  ]);

  var FALLBACK_ROOTS = Object.freeze(['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']);
  var MATRIX_COUNT = 36;
  var STRUM_KEY_COUNT = 12;
  var DEFAULT_VELOCITY = 0.86;
  var STRUM_VELOCITY = 0.9;
  var CHORD_MIDI_LOW_MIN = 36; // C2
  var CHORD_MIDI_LOW_MAX = 59; // B3
  var CHORD_MIDI_HIGH_MIN = 60; // C4
  var OCTAVE_SHIFT_MIN = -1;
  var OCTAVE_SHIFT_MAX = 1;
  var SUSTAIN_CONTROLLER = 64;

  var ROW_QUALITY = Object.freeze({
    maj: 'major',
    min: 'minor',
    seventh: '7th',
  });

  var QUALITY_ROWS = Object.freeze({
    major: ['maj'],
    minor: ['min'],
    '7th': ['seventh'],
    maj7: ['maj', 'seventh'],
    min7: ['min', 'seventh'],
    dim: ['maj', 'min'],
    aug: ['maj', 'min', 'seventh'],
  });

  // === Tablas de mapeo QWERTY =================================================

  var MATRIX_LAYOUT = Object.freeze([
    Object.freeze({
      row: 0,
      codes: Object.freeze([
        'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY',
        'KeyU', 'KeyI', 'KeyO', 'KeyP', 'BracketLeft', 'BracketRight',
      ]),
      keys: Object.freeze(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']']),
      hints: Object.freeze(['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']']),
    }),
    Object.freeze({
      row: 1,
      codes: Object.freeze([
        'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH',
        'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Backslash',
      ]),
      keys: Object.freeze(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', "'", '\\']),
      hints: Object.freeze(['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", '\\']),
    }),
    Object.freeze({
      row: 2,
      codes: Object.freeze([
        'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN',
        'KeyM', 'Comma', 'Period', 'Slash', 'Backquote', 'Enter',
      ]),
      keys: Object.freeze(['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/', '`', 'enter']),
      hints: Object.freeze(['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '`', '↵']),
    }),
  ]);

  // T12.2: Fila numérica `1..0 - =` (12 teclas exactas) -> 12 bandas del Strumplate.
  var STRUM_CODES = Object.freeze([
    'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
    'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal',
  ]);
  var STRUM_KEYS = Object.freeze([
    '1', '2', '3', '4', '5', '6',
    '7', '8', '9', '0', '-', '=',
  ]);
  var STRUM_HINTS = Object.freeze([
    '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=',
  ]);

  // Teclado QWERTY cromático tipo piano DAW (2 octavas+) para SOLO NOTES / HARP ENV (soloLayout === 'chromatic').
  // Alineado 1:1 con getSoloMatrixMidi('chromatic', ...): offset 0 = C3 (MIDI 48 + octaveShift*12).
  var CHROMATIC_PIANO_CODE_MAP = Object.freeze({
    // Octava baja (C3..B3): Z S X D C V G B H N J M (+ ',' como C4)
    KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5,
    KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11, Comma: 12,
    // Octava alta (C4..B4 + C5..E5): Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P
    KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17,
    Digit5: 18, KeyT: 19, Digit6: 20, KeyY: 21, Digit7: 22, KeyU: 23,
    KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
  });

  var CHROMATIC_PIANO_KEY_MAP = Object.freeze({
    z: 0, s: 1, x: 2, d: 3, c: 4, v: 5,
    g: 6, b: 7, h: 8, n: 9, j: 10, m: 11, ',': 12,
    q: 12, '2': 13, w: 14, '3': 15, e: 16, r: 17,
    '5': 18, t: 19, '6': 20, y: 21, '7': 22, u: 23,
    i: 24, '9': 25, o: 26, '0': 27, p: 28,
  });

  var CHROMATIC_PIANO_HINTS = Object.freeze([
    'Z', 'S', 'X', 'D', 'C', 'V', 'G', 'B', 'H', 'N', 'J', 'M',
    'Q', '2', 'W', '3', 'E', 'R', '5', 'T', '6', 'Y', '7', 'U',
    'I', '9', 'O', '0', 'P', '', '', '', '', '', '', '',
  ]);

  function resolveChromaticPianoOffset(event) {
    if (!event) return -1;
    var code = typeof event.code === 'string' ? event.code : '';
    if (code && Object.prototype.hasOwnProperty.call(CHROMATIC_PIANO_CODE_MAP, code)) {
      return CHROMATIC_PIANO_CODE_MAP[code];
    }
    var key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
    if (key && Object.prototype.hasOwnProperty.call(CHROMATIC_PIANO_KEY_MAP, key)) {
      return CHROMATIC_PIANO_KEY_MAP[key];
    }
    return -1;
  }

  function chromaticPianoId(event) {
    var code = typeof event.code === 'string' && event.code ? event.code : '';
    if (code && Object.prototype.hasOwnProperty.call(CHROMATIC_PIANO_CODE_MAP, code)) {
      return 'piano:' + code;
    }
    var key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
    return 'piano:' + key;
  }

  var QWERTY_HINTS = Object.freeze([
    MATRIX_LAYOUT[0].hints,
    MATRIX_LAYOUT[1].hints,
    MATRIX_LAYOUT[2].hints,
  ]);

  // === Helpers ================================================================

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function isStoreLike(candidate) {
    return !!candidate &&
      typeof candidate.get === 'function' &&
      typeof candidate.set === 'function' &&
      typeof candidate.subscribe === 'function';
  }

  function resolveStore(store) {
    if (isStoreLike(store)) return store;
    if (typeof window !== 'undefined') {
      if (isStoreLike(window.__omniStore)) return window.__omniStore;
      if (window.OmniState && typeof window.OmniState.createParameterStore === 'function') {
        var created = window.OmniState.createParameterStore();
        window.__omniStore = created;
        return created;
      }
    }
    if (root && root.OmniState && typeof root.OmniState.createParameterStore === 'function') {
      var rootCreated = root.OmniState.createParameterStore();
      root.__omniStore = rootCreated;
      return rootCreated;
    }
    return null;
  }

  function resolveTheory(theory) {
    if (theory && theory.OM84_ROOTS) return theory;
    if (DefaultTheory && DefaultTheory.OM84_ROOTS) return DefaultTheory;
    if (root && root.OmniTheory) return root.OmniTheory;
    if (typeof window !== 'undefined' && window.OmniTheory) return window.OmniTheory;
    return null;
  }

  function normalizeFallbackKey(key) {
    if (typeof key !== 'string' || key.length === 0) return '';
    if (key === ' ' || key === 'Spacebar') return 'space';
    if (key === 'Esc') return 'escape';
    if (key === 'Return') return 'enter';
    if (key === 'Enter') return 'enter';
    if (key === 'Tab') return 'tab';
    if (key === 'Escape') return 'escape';
    if (key === 'ArrowUp') return 'arrowup';
    if (key === 'ArrowDown') return 'arrowdown';
    if (key.length === 1) return key.toLowerCase();
    return key.toLowerCase();
  }

  /** Construye los mapas inmutables de bindings por `event.code` y por `event.key`. */
  var BINDINGS = (function () {
    var byCode = Object.create(null);
    var byKey = Object.create(null);
    var matrixList = [];

    for (var row = 0; row < MATRIX_LAYOUT.length; row++) {
      var layout = MATRIX_LAYOUT[row];
      var rowDef = ROWS[row];
      for (var col = 0; col < 12; col++) {
        var code = layout.codes[col];
        var binding = {
          id: code,
          kind: 'matrix',
          row: row,
          col: col,
          rowKey: rowDef.key,
          rowQuality: rowDef.quality,
          index: row * 12 + col,
        };
        byCode[code] = binding;
        byKey[layout.keys[col]] = binding;
        matrixList.push(binding);
      }
    }

    // Teclado numérico extendido: Intro del pad numérico = fila 2 columna 11.
    byCode.NumpadEnter = byCode.Enter;

    for (var band = 0; band < STRUM_CODES.length; band++) {
      var strumCode = STRUM_CODES[band];
      var strumBinding = {
        id: 'strum:' + strumCode,
        kind: 'strum',
        band: band,
        code: strumCode,
      };
      byCode[strumCode] = strumBinding;
      byKey[STRUM_KEYS[band]] = strumBinding;
    }

    var shortcuts = [
      { id: 'shortcut:rhythm', kind: 'shortcut', action: 'rhythmToggle', codes: ['Space'], keys: ['space', ' '] },
      { id: 'shortcut:memory', kind: 'shortcut', action: 'memoryToggle', codes: ['Tab'], keys: ['tab'] },
      { id: 'shortcut:panic', kind: 'shortcut', action: 'panic', codes: ['Escape'], keys: ['escape'] },
      { id: 'shortcut:octaveUp', kind: 'shortcut', action: 'octaveUp', codes: ['ArrowUp'], keys: ['arrowup'] },
      { id: 'shortcut:octaveDown', kind: 'shortcut', action: 'octaveDown', codes: ['ArrowDown'], keys: ['arrowdown'] },
    ];
    for (var s = 0; s < shortcuts.length; s++) {
      var shortcut = shortcuts[s];
      var shortcutBinding = {
        id: shortcut.id,
        kind: 'shortcut',
        action: shortcut.action,
      };
      for (var c = 0; c < shortcut.codes.length; c++) byCode[shortcut.codes[c]] = shortcutBinding;
      for (var k = 0; k < shortcut.keys.length; k++) byKey[shortcut.keys[k]] = shortcutBinding;
    }

    return {
      byCode: byCode,
      byKey: byKey,
      matrix: Object.freeze(matrixList),
      strumCodes: STRUM_CODES,
      strumKeys: STRUM_KEYS,
      hints: QWERTY_HINTS,
      layout: MATRIX_LAYOUT,
    };
  })();

  function resolveBinding(event) {
    if (!event) return null;
    if (typeof event.code === 'string' && event.code) {
      if (event.code === 'Space') return BINDINGS.byCode.Space;
      if (Object.prototype.hasOwnProperty.call(BINDINGS.byCode, event.code)) {
        return BINDINGS.byCode[event.code];
      }
    }
    if (typeof event.key === 'string' && event.key) {
      var key = normalizeFallbackKey(event.key);
      if (Object.prototype.hasOwnProperty.call(BINDINGS.byKey, key)) {
        return BINDINGS.byKey[key];
      }
    }
    return null;
  }

  function isEditableTarget(target) {
    if (!target) return false;
    var tag = target.tagName ? String(target.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || tag === 'option') return true;
    if (target.isContentEditable === true) return true;
    if (typeof target.getAttribute === 'function' && target.getAttribute('role') === 'slider') return true;
    return false;
  }

  function isButtonTarget(target) {
    if (!target || !target.tagName) return false;
    return String(target.tagName).toLowerCase() === 'button';
  }

  var INTERACTIVE_ROLE_RE = /^(button|link|dialog|slider|textbox|combobox|menuitem|menuitemcheckbox|menuitemradio|tab|switch|option|listbox)$/i;

  function elementTagName(el) {
    return el && el.tagName ? String(el.tagName).toLowerCase() : '';
  }

  function hasInteractiveAncestor(el) {
    var cur = el;
    var guard = 0;
    while (cur && guard < 10) {
      var tag = elementTagName(cur);
      if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' ||
          tag === 'textarea' || tag === 'summary' || tag === 'option' ||
          tag === 'iframe' || tag === 'video' || tag === 'audio') {
        return true;
      }
      if (cur.isContentEditable === true) return true;
      if (typeof cur.getAttribute === 'function') {
        var role = cur.getAttribute('role');
        if (role && INTERACTIVE_ROLE_RE.test(String(role))) return true;
        if (cur.getAttribute('popover') !== null && cur.getAttribute('popover') !== undefined) return true;
        if (cur.getAttribute('aria-modal') === 'true') return true;
        var cls = cur.getAttribute('class');
        if (cls && /(\bpopover\b|\bstudio-popover\b|\bsetup-popover\b)/i.test(String(cls))) return true;
      }
      if (cur.id && /popover/i.test(String(cur.id))) return true;
      cur = cur.parentElement || null;
      guard++;
    }
    return false;
  }

  function midiSustainKey(channel, deviceName, deviceId) {
    var deviceKey = deviceId !== undefined && deviceId !== null && deviceId !== ''
      ? String(deviceId)
      : (deviceName ? String(deviceName) : 'default');
    var ch = Number.isInteger(channel) ? channel : 0;
    return deviceKey + ':' + ch;
  }

  function midiDeviceKey(deviceId) {
    return deviceId !== undefined && deviceId !== null && deviceId !== ''
      ? String(deviceId)
      : 'default';
  }

  function safePreventDefault(event) {
    if (event && typeof event.preventDefault === 'function') {
      try { event.preventDefault(); } catch (err) { /* evento sintético */ }
    }
  }

  function noteNameForMidi(theory, midi) {
    if (theory && typeof theory.midiToNoteName === 'function') {
      try { return theory.midiToNoteName(midi); } catch (err) { /* fallback */ }
    }
    var names = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    var rounded = Math.round(midi);
    var pc = ((rounded % 12) + 12) % 12;
    var octave = Math.floor(rounded / 12) - 1;
    return names[pc] + octave;
  }

  // === Constructor InputHandlers =============================================

  /**
   * @param {Object|ParameterStore} [options] { store, theory, target, callbacks, autoInitMidi }
   */
  function InputHandlers(options) {
    if (!(this instanceof InputHandlers)) return new InputHandlers(options);
    if (isStoreLike(options)) options = { store: options };
    options = options || {};

    var store = resolveStore(options.store);
    if (!store) {
      throw new Error('OmniInputHandlers: ParameterStore no disponible');
    }

    this.store = store;
    this.theory = resolveTheory(options.theory);
    this.callbacks = {};
    this._destroyed = false;

    if (options.callbacks && typeof options.callbacks === 'object') {
      this._mergeCallbacks(options.callbacks);
    }
    var callbackKeys = [
      'onChordPress', 'onChordRelease', 'onSoloNoteOn', 'onSoloNoteOff',
      'onStrumBand', 'onMuteHarp', 'onPanic', 'onRhythmToggle',
      'onMemoryToggle', 'onOctaveChange', 'onMidiStatus', 'onMidiConnected',
      'onMidiDisconnected', 'onSustainPedal', 'onMatrixKeyDown', 'onMatrixKeyUp',
    ];
    for (var i = 0; i < callbackKeys.length; i++) {
      var key = callbackKeys[i];
      if (typeof options[key] === 'function') this.callbacks[key] = options[key];
    }

    // Estado de teclado: teclas físicas presionadas y columnas de acordes.
    this._pressedKeys = Object.create(null);
    this._chordColumnCounts = Object.create(null);
    this._chordHolds = [];
    this._activeChord = null;
    this._heldStrumIds = typeof Set === 'function' ? new Set() : null;
    this._heldStrumFallback = Object.create(null);
    this._sustainPedal = false;
    this._sustainByDevice = Object.create(null);
    this._midiNoteRefCount = Object.create(null);

    // Estado MIDI.
    this._midiAccess = null;
    this._midiInputs = [];
    this._midiInitPromise = null;
    this._midiSupported = typeof navigator !== 'undefined' &&
      !!navigator && typeof navigator.requestMIDIAccess === 'function';
    this._midiState = { label: '—', connected: false, devices: [] };
    this._lastMidiSignature = null;

    // Listeners y suscripciones.
    this._unsubscribers = [];
    this._keyboardTarget = options.target !== undefined
      ? options.target
      : (typeof window !== 'undefined' ? window : (typeof document !== 'undefined' ? document : null));
    this._windowTarget = typeof window !== 'undefined' ? window : null;
    this._listenersAttached = false;
    this._boundVisibilityChange = null;

    this._bindStore();
    if (options.attachKeyboard !== false) this._attachKeyboard();
    if (options.attachBlur !== false) this._attachBlur();
    this._attachVisibility();

    // Auto-inicio MIDI perezoso y silencioso (en Node no existe navigator).
    if (options.autoInitMidi !== false && this._midiSupported) {
      this.initMIDI();
    }
  }

  InputHandlers.prototype._mergeCallbacks = function (callbacks) {
    if (!callbacks || typeof callbacks !== 'object') return;
    var keys = Object.keys(callbacks);
    for (var i = 0; i < keys.length; i++) {
      if (typeof callbacks[keys[i]] === 'function') {
        this.callbacks[keys[i]] = callbacks[keys[i]];
      }
    }
  };

  InputHandlers.prototype.setCallbacks = function (callbacks) {
    this._mergeCallbacks(callbacks);
    return this;
  };

  InputHandlers.prototype._invoke = function (name) {
    var fn = this.callbacks[name];
    if (typeof fn !== 'function') return undefined;
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      return fn.apply(null, args);
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniInputHandlers] Error en callback ' + name + ':', err);
      }
      return undefined;
    }
  };

  InputHandlers.prototype._getRoots = function () {
    if (this.theory && Array.isArray(this.theory.OM84_ROOTS)) return this.theory.OM84_ROOTS;
    return FALLBACK_ROOTS;
  };

  InputHandlers.prototype._getMatrixMidi = function (index) {
    var layout = this.store.get('soloLayout') || 'chromatic';
    var scale = this.store.get('soloScale') || 'major';
    var rootName = this.store.get('soloRoot') || 'C';
    var octaveShift = this.store.get('octaveShift') || 0;
    if (this.theory && typeof this.theory.getSoloMatrixMidi === 'function') {
      try {
        var notes = this.theory.getSoloMatrixMidi(layout, rootName, scale, octaveShift);
        if (notes && isFiniteNumber(notes[index])) return notes[index];
      } catch (err) { /* fallback cromático */ }
    }
    var shift = isFiniteNumber(octaveShift) ? Math.round(octaveShift) * 12 : 0;
    return 48 + shift + index;
  };

  // === Suscripción al ParameterStore ========================================

  InputHandlers.prototype._bindStore = function () {
    var self = this;
    if (typeof this.store.subscribe !== 'function') return;
    try {
      this._unsubscribers.push(this.store.subscribe('playMode', function () {
        if (self._destroyed) return;
        self._releaseAllPressed('playMode');
      }));
      this._unsubscribers.push(this.store.subscribe('power', function (value) {
        if (self._destroyed) return;
        if (!value) self._releaseAllPressed('power');
      }));
    } catch (err) {
      // Store mínimo en pruebas: sin suscripciones opcionales.
    }
  };

  // === Teclado ================================================================

  InputHandlers.prototype._attachKeyboard = function () {
    if (this._listenersAttached) return;
    var target = this._keyboardTarget;
    if (!target || typeof target.addEventListener !== 'function') return;
    var self = this;
    this._boundKeyDown = function (event) { self.handleKeyDown(event); };
    this._boundKeyUp = function (event) { self.handleKeyUp(event); };
    target.addEventListener('keydown', this._boundKeyDown, false);
    target.addEventListener('keyup', this._boundKeyUp, false);
    this._listenersAttached = true;
  };

  InputHandlers.prototype._detachKeyboard = function () {
    var target = this._keyboardTarget;
    if (!this._listenersAttached || !target || typeof target.removeEventListener !== 'function') {
      this._listenersAttached = false;
      return;
    }
    if (this._boundKeyDown) target.removeEventListener('keydown', this._boundKeyDown, false);
    if (this._boundKeyUp) target.removeEventListener('keyup', this._boundKeyUp, false);
    this._boundKeyDown = null;
    this._boundKeyUp = null;
    this._listenersAttached = false;
  };

  InputHandlers.prototype._attachBlur = function () {
    var target = this._windowTarget;
    if (!target || typeof target.addEventListener !== 'function') return;
    if (!this._boundBlur) {
      var self = this;
      this._boundBlur = function () { self._releaseAllPressed('blur'); };
    }
    target.addEventListener('blur', this._boundBlur, false);
  };

  InputHandlers.prototype._detachBlur = function () {
    var target = this._windowTarget;
    if (!target || typeof target.removeEventListener !== 'function') return;
    if (this._boundBlur) target.removeEventListener('blur', this._boundBlur, false);
    this._boundBlur = null;
  };

  InputHandlers.prototype._attachVisibility = function () {
    if (typeof document === 'undefined' || !document ||
        typeof document.addEventListener !== 'function') {
      return;
    }
    if (!this._boundVisibilityChange) {
      var self = this;
      this._boundVisibilityChange = function () {
        if (self._destroyed) return;
        if (document.hidden === true || document.visibilityState === 'hidden') {
          self._releaseAllPressed('visibilitychange');
        }
      };
    }
    try { document.addEventListener('visibilitychange', this._boundVisibilityChange, false); } catch (err) { /* noop */ }
  };

  InputHandlers.prototype._detachVisibility = function () {
    if (typeof document === 'undefined' || !document ||
        typeof document.removeEventListener !== 'function') return;
    if (this._boundVisibilityChange) {
      try { document.removeEventListener('visibilitychange', this._boundVisibilityChange, false); } catch (err) { /* noop */ }
      this._boundVisibilityChange = null;
    }
  };

  InputHandlers.prototype._isFocusOnBodyOrRoot = function (event) {
    var doc = typeof document !== 'undefined' ? document : null;
    var target = event && event.target ? event.target : null;
    if (!target && doc && doc.activeElement) target = doc.activeElement;
    if (!target) return true;
    if (hasInteractiveAncestor(target)) return false;
    var tag = elementTagName(target);
    if (tag === 'body' || tag === 'html') return true;
    if (doc && (target === doc.body || target === doc.documentElement)) return true;
    if (target.id === 'om84-app') return true;
    if (typeof target.closest === 'function') {
      if (target.closest('button, a, input, select, textarea, summary, [role="dialog"], .popover, .studio-popover, .setup-popover, [popover]')) {
        return false;
      }
    }
    return false;
  };

  InputHandlers.prototype._effectiveTarget = function (event) {
    if (event && event.target) return event.target;
    if (typeof document !== 'undefined' && document && document.activeElement) {
      return document.activeElement;
    }
    return null;
  };

  /**
   * Procesa un `keydown` (también invocable directamente en pruebas).
   * @param {KeyboardEvent} event
   * @returns {boolean} true si la tecla fue consumida por el mapeo OM-84.
   */
  InputHandlers.prototype.handleKeyDown = function (event) {
    if (this._destroyed || !event) return false;
    if (event.repeat) return false;
    if (event.isComposing) return false;
    if (event.defaultPrevented) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;

    var target = this._effectiveTarget(event);
    if (isEditableTarget(target)) return false;

    var activeMode = this.store.get('playMode') || 'chords';
    var activeLayout = this.store.get('soloLayout') || 'chromatic';

    // En KEYBOARD / HARP con layout cromático: teclado QWERTY estilo piano de 2 octavas.
    // En layout 'scale' nunca se activa el mapa piano, aunque melodicMatrixRole sea 'chords'.
    if (activeMode !== 'chords' && activeLayout === 'chromatic') {
      var pianoOffset = resolveChromaticPianoOffset(event);
      if (pianoOffset !== -1) {
        safePreventDefault(event);
        var pianoId = chromaticPianoId(event);
        if (this._pressedKeys[pianoId]) {
          if (this._pressedKeys[pianoId].sustained) {
            this._pressedKeys[pianoId].sustained = false;
            this._emitNoteOn(this._pressedKeys[pianoId], { source: 'qwerty', retrigger: true });
          }
          return true;
        }
        var shift = isFiniteNumber(this.store.get('octaveShift'))
          ? Math.round(this.store.get('octaveShift')) * 12
          : 0;
        var pianoMidi = 48 + shift + pianoOffset;
        var pianoEntry = {
          id: pianoId,
          source: 'qwerty',
          kind: 'note',
          mode: activeMode,
          midi: pianoMidi,
          velocity: DEFAULT_VELOCITY,
          row: Math.floor(pianoOffset / 12),
          col: pianoOffset % 12,
          index: pianoOffset,
          key: CHROMATIC_PIANO_HINTS[pianoOffset] || pianoId,
          note: noteNameForMidi(this.theory, pianoMidi),
          sustained: false,
        };
        this._invoke('onMatrixKeyDown', {
          source: 'qwerty',
          mode: activeMode,
          layout: 'chromatic',
          key: pianoEntry.key,
          index: pianoEntry.index,
          row: pianoEntry.row,
          col: pianoEntry.col,
          midi: pianoEntry.midi,
        });
        this._pressNoteEntry(pianoEntry);
        return true;
      }
      // En modo piano cromático no se cae al mapa de matriz 3x12: sólo pasan
      // los atajos globales Space/Escape/ArrowUp/ArrowDown.
      var pianoBinding = resolveBinding(event);
      if (pianoBinding && pianoBinding.kind === 'shortcut' &&
          (pianoBinding.action === 'rhythmToggle' || pianoBinding.action === 'panic' ||
           pianoBinding.action === 'octaveUp' || pianoBinding.action === 'octaveDown')) {
        return this._handleShortcut(pianoBinding.action, event);
      }
      return false;
    }

    var binding = resolveBinding(event);
    if (!binding) return false;

    // No robar Espacio/Enter cuando el foco está sobre un botón accesible.
    if (isButtonTarget(target)) {
      if (binding.kind === 'shortcut' && binding.action === 'rhythmToggle') return false;
      if (binding.kind === 'matrix' && binding.row === 2 && binding.col === 11) return false;
    }

    if (binding.kind === 'strum') {
      safePreventDefault(event);
      if (this._isStrumHeld(binding.id)) return true;
      this._markStrumHeld(binding.id);
      this._invoke('onStrumBand', binding.band, {
        index: binding.band,
        source: 'qwerty',
        key: STRUM_HINTS[binding.band],
        code: binding.code,
        velocity: STRUM_VELOCITY,
      });
      return true;
    }

    if (binding.kind === 'shortcut') {
      return this._handleShortcut(binding.action, event);
    }

    // Tecla de la matriz (3 filas x 12 columnas).
    safePreventDefault(event);
    var id = binding.id;
    if (this._pressedKeys[id]) {
      // Reintento tras pedal sustain: la tecla vuelve a estar físicamente presionada.
      if (this._pressedKeys[id].sustained) {
        this._pressedKeys[id].sustained = false;
        if (this._pressedKeys[id].kind === 'note') {
          this._emitNoteOn(this._pressedKeys[id], { source: 'qwerty', retrigger: true });
        }
      }
      return true;
    }

    var mode = this.store.get('playMode') || 'chords';
    this._invoke('onMatrixKeyDown', {
      source: 'qwerty',
      mode: mode,
      row: binding.row,
      col: binding.col,
      rowKey: binding.rowKey || null,
      key: id,
      index: binding.index,
    });
    if (mode === 'chords') {
      var roots = this._getRoots();
      var root = roots[binding.col] || FALLBACK_ROOTS[binding.col] || 'C';
      var entry = {
        id: id,
        source: 'qwerty',
        kind: 'chord',
        mode: 'chords',
        col: binding.col,
        row: binding.row,
        rowKey: binding.rowKey,
        root: root,
        key: binding.id,
        index: binding.index,
        sustained: false,
      };
      this._pressChordEntry(entry);
    } else {
      var midi = this._getMatrixMidi(binding.index);
      var noteEntry = {
        id: id,
        source: 'qwerty',
        kind: 'note',
        mode: mode,
        midi: midi,
        velocity: DEFAULT_VELOCITY,
        row: binding.row,
        col: binding.col,
        index: binding.index,
        key: binding.id,
        note: noteNameForMidi(this.theory, midi),
        sustained: false,
      };
      this._pressNoteEntry(noteEntry);
    }
    return true;
  };

  /**
   * Procesa un `keyup` (también invocable directamente en pruebas).
   * @param {KeyboardEvent} event
   * @returns {boolean} true si la tecla pertenecía al mapeo OM-84.
   */
  InputHandlers.prototype.handleKeyUp = function (event) {
    if (this._destroyed || !event) return false;

    var pianoId = chromaticPianoId(event);
    if (this._pressedKeys[pianoId]) {
      var pianoEntry = this._pressedKeys[pianoId];
      safePreventDefault(event);
      this._invoke('onMatrixKeyUp', {
        source: 'qwerty',
        mode: pianoEntry.mode,
        layout: 'chromatic',
        key: pianoEntry.key,
        index: pianoEntry.index,
        row: pianoEntry.row,
        col: pianoEntry.col,
        midi: pianoEntry.midi,
      });
      this._releasePressedKey(pianoId, 'keyup');
      return true;
    }

    var binding = resolveBinding(event);
    if (!binding) return false;

    if (binding.kind === 'strum') {
      this._clearStrumHeld(binding.id);
      return true;
    }
    if (binding.kind === 'shortcut') {
      // Los atajos son one-shot; no requieren estado en keyup.
      return true;
    }

    var entry = this._pressedKeys[binding.id];
    if (!entry) return false;
    safePreventDefault(event);
    this._invoke('onMatrixKeyUp', {
      source: 'qwerty',
      mode: entry.mode,
      row: entry.row,
      col: entry.col,
      rowKey: entry.rowKey || null,
      key: entry.key || null,
      index: entry.index,
      midi: entry.midi,
    });
    this._releasePressedKey(binding.id, 'keyup');
    return true;
  };

  InputHandlers.prototype._isStrumHeld = function (id) {
    if (this._heldStrumIds) return this._heldStrumIds.has(id);
    return !!this._heldStrumFallback[id];
  };

  InputHandlers.prototype._markStrumHeld = function (id) {
    if (this._heldStrumIds) this._heldStrumIds.add(id);
    else this._heldStrumFallback[id] = true;
  };

  InputHandlers.prototype._clearStrumHeld = function (id) {
    if (this._heldStrumIds) this._heldStrumIds.delete(id);
    else delete this._heldStrumFallback[id];
  };

  InputHandlers.prototype._handleShortcut = function (action, event) {
    if (action === 'rhythmToggle') {
      safePreventDefault(event);
      if (!this.store.get('power')) return true;
      if (this.store.get('synchroStart')) {
        this.store.set('synchroStart', false);
        this._invoke('onRhythmToggle', false);
        return true;
      }
      var nextPlaying = !this.store.get('rhythmPlaying');
      this.store.set('rhythmPlaying', nextPlaying);
      this._invoke('onRhythmToggle', nextPlaying);
      return true;
    }

    if (action === 'memoryToggle') {
      var isTabKey = event && (event.code === 'Tab' || normalizeFallbackKey(event.key) === 'tab');
      if (isTabKey && (this.store.get('power') !== true || !this._isFocusOnBodyOrRoot(event))) {
        return false;
      }
      safePreventDefault(event);
      if (!this.store.get('power')) return isTabKey ? false : true;
      var nextMemory = !this.store.get('memory');
      this.store.set('memory', nextMemory);
      if (this.store.get('uiLayout') !== 'compact') {
        try { this.store.set('chordMemoryMode', nextMemory); } catch (err) { /* store mínimo */ }
      }
      this._invoke('onMemoryToggle', nextMemory);
      return true;
    }

    if (action === 'panic') {
      safePreventDefault(event);
      this._invoke('onPanic', { source: 'qwerty', reason: 'escape' });
      return true;
    }

    if (action === 'octaveUp' || action === 'octaveDown') {
      var mode = this.store.get('playMode') || 'chords';
      if (mode === 'chords') return false; // Octava solo aplica a modos melódicos.
      safePreventDefault(event);
      var current = Number(this.store.get('octaveShift')) || 0;
      var delta = action === 'octaveUp' ? 1 : -1;
      var next = clamp(Math.round(current) + delta, OCTAVE_SHIFT_MIN, OCTAVE_SHIFT_MAX);
      this.store.set('octaveShift', next);
      this._invoke('onOctaveChange', next, { source: 'qwerty', action: action });
      return true;
    }

    return false;
  };

  // === Resolución de acordes y estado de columnas =============================

  InputHandlers.prototype._resolveQuality = function (rows, fallbackRowKey) {
    var modifier = this.store.get('chordModifier') || 'none';
    if (this.theory && typeof this.theory.resolveOM84Quality === 'function') {
      try {
        var resolved = this.theory.resolveOM84Quality(rows, modifier);
        if (resolved) return resolved;
      } catch (err) { /* fallback local */ }
    }
    if (modifier !== 'none') return modifier;
    if (!rows || rows.length === 0) return ROW_QUALITY[fallbackRowKey] || 'major';
    if (rows.length === 3) return 'aug';
    if (rows.indexOf('maj') !== -1 && rows.indexOf('min') !== -1) return 'dim';
    if (rows.indexOf('maj') !== -1 && rows.indexOf('seventh') !== -1) return 'maj7';
    if (rows.indexOf('min') !== -1 && rows.indexOf('seventh') !== -1) return 'min7';
    if (rows.indexOf('maj') !== -1) return 'major';
    if (rows.indexOf('min') !== -1) return 'minor';
    if (rows.indexOf('seventh') !== -1) return '7th';
    return ROW_QUALITY[fallbackRowKey] || 'major';
  };

  InputHandlers.prototype._rowsForColumn = function (col) {
    var counts = this._chordColumnCounts[col];
    if (!counts) return [];
    var rows = [];
    if (counts.maj > 0) rows.push('maj');
    if (counts.min > 0) rows.push('min');
    if (counts.seventh > 0) rows.push('seventh');
    return rows;
  };

  InputHandlers.prototype._computeActiveChord = function () {
    for (var i = this._chordHolds.length - 1; i >= 0; i--) {
      var id = this._chordHolds[i];
      var entry = this._pressedKeys[id];
      if (!entry || entry.kind !== 'chord') continue;
      var rows = this._rowsForColumn(entry.col);
      if (rows.length === 0) continue;
      var fallbackRow = entry.rowKey;
      var quality = this._resolveQuality(rows, fallbackRow);
      return {
        col: entry.col,
        root: entry.root,
        quality: quality,
        rows: rows,
        rowKey: fallbackRow,
        source: entry.source,
        entry: entry,
      };
    }
    return null;
  };

  InputHandlers.prototype._buildChordBaseMeta = function (entry, extra) {
    var meta = {
      source: entry.source,
      mode: 'chords',
      column: entry.col,
      index: entry.index !== undefined ? entry.index : entry.row * 12 + entry.col,
      key: entry.key || null,
      velocity: entry.velocity,
      channel: entry.channel,
      deviceName: entry.deviceName || null,
      deviceId: entry.deviceId || null,
      pedal: this._sustainPedal,
    };
    if (extra) {
      var keys = Object.keys(extra);
      for (var i = 0; i < keys.length; i++) meta[keys[i]] = extra[keys[i]];
    }
    return meta;
  };

  /**
   * Registra una entrada de acorde (QWERTY o MIDI) y emite callbacks coherentes.
   */
  InputHandlers.prototype._pressChordEntry = function (entry) {
    var id = entry.id;
    if (this._pressedKeys[id]) return;

    var previousActive = this._activeChord
      ? { root: this._activeChord.root, quality: this._activeChord.quality, rows: this._activeChord.rows.slice() }
      : null;

    this._pressedKeys[id] = entry;
    this._chordHolds.push(id);
    var counts = this._chordColumnCounts[entry.col];
    if (!counts) {
      counts = { maj: 0, min: 0, seventh: 0 };
      this._chordColumnCounts[entry.col] = counts;
    }
    counts[entry.rowKey] = (counts[entry.rowKey] || 0) + 1;

    var nextActive = this._computeActiveChord();
    this._activeChord = nextActive;
    if (!nextActive) return;

    var rows = nextActive.rows;
    var sameRoot = previousActive && previousActive.root === nextActive.root;
    var rowsChanged = !previousActive ||
      previousActive.rows.length !== rows.length ||
      previousActive.rows.join(',') !== rows.join(',');
    if (sameRoot && !rowsChanged && previousActive.quality === nextActive.quality) return;

    var meta = this._buildChordBaseMeta(nextActive.entry, {
      rows: rows.slice(),
      row: nextActive.rowKey,
      update: Boolean(sameRoot),
      restored: false,
      active: true,
    });
    this._invoke('onChordPress', nextActive.root, nextActive.quality, meta);
  };

  /**
   * Libera una entrada de acorde y recalcula el acorde activo (con fallback
   * al último acorde todavía sostenido si se suelta una columna más reciente).
   */
  InputHandlers.prototype._releaseChordEntry = function (entry, reason, extra) {
    var id = entry.id;
    if (!this._pressedKeys[id]) return;

    // Preservar el objeto _activeChord completo (col, rowKey, source, entry) para
    // no degradar acordes combinados al soltar una tecla.
    var previousActive = this._activeChord;

    delete this._pressedKeys[id];
    var holdIndex = this._chordHolds.indexOf(id);
    if (holdIndex !== -1) this._chordHolds.splice(holdIndex, 1);

    var counts = this._chordColumnCounts[entry.col];
    if (counts) {
      counts[entry.rowKey] = Math.max(0, (counts[entry.rowKey] || 0) - 1);
      if (counts.maj === 0 && counts.min === 0 && counts.seventh === 0) {
        delete this._chordColumnCounts[entry.col];
      }
    }

    var rowsRemaining = this._rowsForColumn(entry.col);
    var nextActive = this._computeActiveChord();
    this._activeChord = nextActive;

    var releaseMeta = this._buildChordBaseMeta(entry, {
      rows: [],
      row: entry.rowKey,
      reason: reason || 'keyup',
      restored: false,
    });
    if (extra) {
      var extraKeys = Object.keys(extra);
      for (var i = 0; i < extraKeys.length; i++) releaseMeta[extraKeys[i]] = extra[extraKeys[i]];
    }

    if (rowsRemaining.length > 0) {
      // Con latch activo (MEMORY o AUTO-BASS + ritmo), soltar una de las teclas de un
      // acorde combinado (ej. C+Cm=Cdim) NO debe degradarlo al último botón restante.
      var memoryOn = this.store && this.store.get('memory') === true;
      var autoBassOn = !this.store || this.store.get('autoBass') !== false;
      var rhythmOn = this.store && this.store.get('rhythmPlaying') === true;
      var latchOn = memoryOn || (autoBassOn && rhythmOn);
      if (latchOn && previousActive && previousActive.root === entry.root &&
          nextActive && nextActive.root === entry.root) {
        this._activeChord = previousActive;
        return;
      }

      if (previousActive && previousActive.root === entry.root) {
        if (nextActive && nextActive.root === entry.root) {
          if (previousActive.quality !== nextActive.quality) {
            var updateMeta = this._buildChordBaseMeta(nextActive.entry, {
              rows: nextActive.rows.slice(),
              row: entry.rowKey,
              update: true,
              reason: reason || 'keyup',
            });
            this._invoke('onChordPress', nextActive.root, nextActive.quality, updateMeta);
          }
        } else if (nextActive) {
          var switchMeta = this._buildChordBaseMeta(nextActive.entry, {
            rows: nextActive.rows.slice(),
            row: nextActive.rowKey,
            update: false,
            restored: true,
            reason: reason || 'keyup',
          });
          this._invoke('onChordPress', nextActive.root, nextActive.quality, switchMeta);
        }
      }
      return;
    }

    // La columna de esta entrada se quedó sin filas: liberar su raíz.
    var wasActiveRoot = previousActive && previousActive.root === entry.root;
    if (wasActiveRoot && nextActive) {
      // Primero avisar del acorde de relevo y después liberar el anterior,
      // para que el controlador no detenga el acorde restaurado.
      var fallbackMeta = this._buildChordBaseMeta(nextActive.entry, {
        rows: nextActive.rows.slice(),
        row: nextActive.rowKey,
        update: false,
        restored: true,
        reason: reason || 'keyup',
      });
      this._invoke('onChordPress', nextActive.root, nextActive.quality, fallbackMeta);
    }
    this._invoke('onChordRelease', entry.root, releaseMeta);
  };

  // === Notas melódicas (QWERTY / MIDI) ========================================

  InputHandlers.prototype._buildNoteBaseMeta = function (entry, extra) {
    var meta = {
      source: entry.source,
      mode: entry.mode,
      note: entry.note || noteNameForMidi(this.theory, entry.midi),
      index: entry.index,
      row: entry.row,
      column: entry.col,
      key: entry.key || null,
      velocity: entry.velocity,
      channel: entry.channel,
      deviceName: entry.deviceName || null,
      deviceId: entry.deviceId || null,
      pedal: this._sustainPedal,
    };
    if (extra) {
      var keys = Object.keys(extra);
      for (var i = 0; i < keys.length; i++) meta[keys[i]] = extra[keys[i]];
    }
    return meta;
  };

  InputHandlers.prototype._emitNoteOn = function (entry, extra) {
    var meta = this._buildNoteBaseMeta(entry, extra);
    this._invoke('onSoloNoteOn', entry.midi, entry.velocity, meta);
  };

  InputHandlers.prototype._incrementNoteRef = function (midi) {
    var key = String(midi);
    var count = (this._midiNoteRefCount[key] || 0) + 1;
    this._midiNoteRefCount[key] = count;
    return count;
  };

  InputHandlers.prototype._decrementNoteRef = function (midi) {
    var key = String(midi);
    var count = this._midiNoteRefCount[key] || 0;
    if (count <= 1) {
      delete this._midiNoteRefCount[key];
      return 0;
    }
    this._midiNoteRefCount[key] = count - 1;
    return count - 1;
  };

  InputHandlers.prototype._pressNoteEntry = function (entry) {
    if (this._pressedKeys[entry.id]) return;
    this._pressedKeys[entry.id] = entry;
    var refs = this._incrementNoteRef(entry.midi);
    this._emitNoteOn(entry, { retrigger: refs > 1 });
  };

  InputHandlers.prototype._releaseNoteEntry = function (entry, reason, extra) {
    if (!this._pressedKeys[entry.id]) return;
    delete this._pressedKeys[entry.id];
    var remainingRefs = this._decrementNoteRef(entry.midi);
    if (remainingRefs > 0) return;
    var meta = this._buildNoteBaseMeta(entry, {
      reason: reason || 'keyup',
      sustained: false,
    });
    if (extra) {
      var keys = Object.keys(extra);
      for (var i = 0; i < keys.length; i++) meta[keys[i]] = extra[keys[i]];
    }
    this._invoke('onSoloNoteOff', entry.midi, meta);
  };

  InputHandlers.prototype._releasePressedKey = function (id, reason) {
    var entry = this._pressedKeys[id];
    if (!entry) return;
    if (entry.kind === 'chord') this._releaseChordEntry(entry, reason);
    else this._releaseNoteEntry(entry, reason);
  };

  // === Pedal sustain y liberación masiva =====================================

  InputHandlers.prototype._releasePedalSustained = function (sustainKey) {
    var ids = Object.keys(this._pressedKeys);
    // Liberar en orden inverso de pulsación para respetar relevos de acordes.
    for (var i = ids.length - 1; i >= 0; i--) {
      var entry = this._pressedKeys[ids[i]];
      if (!entry || !entry.sustained) continue;
      if (sustainKey && entry.sustainKey !== sustainKey) continue;
      if (entry.kind === 'chord') this._releaseChordEntry(entry, 'pedal-up');
      else this._releaseNoteEntry(entry, 'pedal-up');
    }
  };

  InputHandlers.prototype._releaseAllPressed = function (reason) {
    // Reset de sostenido y contadores de referencias en cualquier liberación masiva
    // (blur, visibilitychange, power, destroy, cambio de modo, panic...).
    var hadSustain = this._sustainPedal || Object.keys(this._sustainByDevice).length > 0;
    this._sustainByDevice = Object.create(null);
    this._sustainPedal = false;
    this._midiNoteRefCount = Object.create(null);
    var releaseReason = reason || 'release-all';
    var self = this;
    function notifySustainReset() {
      if (!hadSustain) return;
      self._invoke('onSustainPedal', false, {
        source: 'midi',
        reason: releaseReason,
        all: true,
        mode: self.store.get('playMode') || 'chords',
      });
    }

    // Limpiar siempre las bandas de Strumplate enclavadas, aunque no haya notas.
    if (this._heldStrumIds) this._heldStrumIds.clear();
    this._heldStrumFallback = Object.create(null);

    var ids = Object.keys(this._pressedKeys);
    if (ids.length === 0) {
      this._activeChord = null;
      notifySustainReset();
      return;
    }

    // Copia y reset limpio para no emitir estados intermedios ruidosos.
    var entries = [];
    for (var i = 0; i < ids.length; i++) {
      if (this._pressedKeys[ids[i]]) entries.push(this._pressedKeys[ids[i]]);
    }
    var releasedChordRoots = [];
    var seenChordRoots = Object.create(null);
    var noteEntries = [];
    for (var e = entries.length - 1; e >= 0; e--) {
      var entry = entries[e];
      this._pressedKeys[entry.id] = null;
      if (entry.kind === 'chord') {
        if (!seenChordRoots[entry.root]) {
          seenChordRoots[entry.root] = true;
          releasedChordRoots.push(entry);
        }
      } else {
        noteEntries.push(entry);
      }
    }
    this._pressedKeys = Object.create(null);
    this._chordColumnCounts = Object.create(null);
    this._chordHolds = [];
    this._activeChord = null;

    for (var c = 0; c < releasedChordRoots.length; c++) {
      var chordEntry = releasedChordRoots[c];
      this._invoke('onChordRelease', chordEntry.root, this._buildChordBaseMeta(chordEntry, {
        rows: [],
        row: chordEntry.rowKey,
        reason: releaseReason,
        all: true,
      }));
    }
    for (var n = 0; n < noteEntries.length; n++) {
      var noteEntry = noteEntries[n];
      this._invoke('onSoloNoteOff', noteEntry.midi, this._buildNoteBaseMeta(noteEntry, {
        reason: releaseReason,
        all: true,
      }));
    }
    notifySustainReset();
  };

  /** Libera todas las teclas/notas activas (útil antes de cambiar de modo o apagar). */
  InputHandlers.prototype.releaseAll = function (reason) {
    this._releaseAllPressed(reason || 'manual');
    return this;
  };

  InputHandlers.prototype.getActiveChord = function () {
    if (!this._activeChord) return null;
    return {
      root: this._activeChord.root,
      quality: this._activeChord.quality,
      rows: this._activeChord.rows.slice(),
      column: this._activeChord.col,
    };
  };

  InputHandlers.prototype.getPressedKeys = function () {
    return Object.keys(this._pressedKeys);
  };

  InputHandlers.prototype.isSustainPedalDown = function () {
    return this._sustainPedal;
  };

  // === Web MIDI API ===========================================================

  /**
   * Solicita acceso Web MIDI y enlaza los dispositivos de entrada.
   * Nunca rechaza: devuelve null si no está soportado o falla.
   * @returns {Promise<Object|null>}
   */
  InputHandlers.prototype.initMIDI = function () {
    if (this._midiInitPromise) return this._midiInitPromise;
    var self = this;

    this._midiInitPromise = (async function () {
      if (typeof navigator === 'undefined' || !navigator ||
          typeof navigator.requestMIDIAccess !== 'function') {
        self._midiSupported = false;
        self._reportMidiStatus();
        return null;
      }

      var access = null;
      try {
        access = await navigator.requestMIDIAccess({ sysex: false });
      } catch (err) {
        access = null;
      }
      if (self._destroyed) return null;

      if (!access) {
        self._midiAccess = null;
        self._midiSupported = false;
        self._reportMidiStatus();
        return null;
      }

      self._midiAccess = access;
      self._midiSupported = true;
      try {
        if ('onstatechange' in access || typeof access === 'object') {
          access.onstatechange = function () {
            if (self._destroyed) return;
            self._refreshMidiInputs();
          };
        }
      } catch (err) {
        // Algunos mocks no permiten escribir onstatechange.
      }

      self._refreshMidiInputs();
      return access;
    })();

    return this._midiInitPromise;
  };

  InputHandlers.prototype._collectMidiInputs = function () {
    var access = this._midiAccess;
    if (!access || !access.inputs) return [];
    var result = [];
    var seen = typeof Set === 'function' ? new Set() : null;
    function push(input) {
      if (!input) return;
      if (seen) {
        if (seen.has(input)) return;
        seen.add(input);
      } else if (result.indexOf(input) !== -1) {
        return;
      }
      if (input.state === 'disconnected') return;
      result.push(input);
    }
    var inputs = access.inputs;
    if (typeof inputs.forEach === 'function') {
      inputs.forEach(function (input) { push(input); });
    } else if (typeof inputs.values === 'function') {
      var iter = inputs.values();
      var next = iter && typeof iter.next === 'function' ? iter.next() : { done: true };
      while (next && !next.done) {
        push(next.value);
        next = iter.next();
      }
    } else if (Array.isArray(inputs)) {
      for (var i = 0; i < inputs.length; i++) push(inputs[i]);
    }
    return result;
  };

  InputHandlers.prototype._releaseMidiEntriesForInputs = function (removedInputs) {
    if (!removedInputs || removedInputs.length === 0) return 0;
    var ids = Object.keys(this._pressedKeys);
    var released = 0;
    for (var i = ids.length - 1; i >= 0; i--) {
      var entry = this._pressedKeys[ids[i]];
      if (!entry || entry.source !== 'midi') continue;
      var matchesRemoved = false;
      for (var r = 0; r < removedInputs.length; r++) {
        var input = removedInputs[r];
        var inputId = input && input.id !== undefined && input.id !== null ? String(input.id) : null;
        var inputName = input && input.name ? String(input.name) : null;
        if (entry.deviceId && inputId) {
          if (entry.deviceId === inputId) matchesRemoved = true;
        } else if (entry.deviceName && inputName) {
          if (entry.deviceName === inputName) matchesRemoved = true;
        } else {
          // Entrada sin identificador (mocks/pruebas): liberar por seguridad.
          matchesRemoved = true;
        }
        if (matchesRemoved) break;
      }
      if (!matchesRemoved) continue;
      if (entry.kind === 'chord') this._releaseChordEntry(entry, 'midi-disconnect');
      else this._releaseNoteEntry(entry, 'midi-disconnect');
      released += 1;
    }
    return released;
  };

  InputHandlers.prototype._pruneSustainForInputs = function (removedInputs) {
    if (!removedInputs || removedInputs.length === 0) return false;
    var keys = Object.keys(this._sustainByDevice);
    var removedAny = false;
    for (var k = 0; k < keys.length; k++) {
      var info = this._sustainByDevice[keys[k]];
      if (!info) continue;
      for (var r = 0; r < removedInputs.length; r++) {
        var input = removedInputs[r];
        var inputId = input && input.id !== undefined && input.id !== null ? String(input.id) : null;
        var inputName = input && input.name ? String(input.name) : null;
        var matches = false;
        if (inputId && info.deviceId) {
          matches = String(info.deviceId) === inputId;
        } else if (inputName && info.deviceName) {
          matches = String(info.deviceName) === inputName;
        } else if (!inputId && !inputName) {
          matches = true;
        }
        if (matches) {
          delete this._sustainByDevice[keys[k]];
          removedAny = true;
          break;
        }
      }
    }
    this._sustainPedal = Object.keys(this._sustainByDevice).length > 0;
    return removedAny;
  };

  InputHandlers.prototype._refreshMidiInputs = function () {
    if (this._destroyed) return;
    var self = this;
    var current = this._collectMidiInputs();

    // Desvincular entradas que desaparecieron (hot-unplug) y liberar sus notas.
    var previous = this._midiInputs || [];
    var removedInputs = [];
    for (var p = 0; p < previous.length; p++) {
      var oldInput = previous[p];
      if (current.indexOf(oldInput) === -1) {
        removedInputs.push(oldInput);
        try { oldInput.onmidimessage = null; } catch (err) { /* noop */ }
      }
    }
    if (removedInputs.length > 0) {
      var sustainWasDown = this._sustainPedal;
      this._releaseMidiEntriesForInputs(removedInputs);
      this._pruneSustainForInputs(removedInputs);
      if (sustainWasDown && !this._sustainPedal) {
        this._invoke('onSustainPedal', false, {
          source: 'midi',
          reason: 'midi-disconnect',
          mode: this.store.get('playMode') || 'chords',
        });
      }
    }

    for (var i = 0; i < current.length; i++) {
      (function (input) {
        var previousHandler = input.onmidimessage;
        if (previousHandler && previousHandler.__omniInputHandlers === self) return;
        var handler = function (event) {
          if (self._destroyed) return;
          self.handleMidiMessage(event && event.data, input);
        };
        handler.__omniInputHandlers = self;
        try { input.onmidimessage = handler; } catch (err) { /* mock inmutable */ }
      })(current[i]);
    }

    this._midiInputs = current;
    this._reportMidiStatus();
  };

  InputHandlers.prototype._reportMidiStatus = function () {
    var names = [];
    for (var i = 0; i < this._midiInputs.length; i++) {
      var input = this._midiInputs[i];
      var name = (input && (input.name || input.manufacturer)) || ('MIDI ' + (i + 1));
      names.push(String(name));
    }
    var connected = names.length > 0;
    var label = connected ? names.join(', ') : '—';
    var signature = names.join('|') + ':' + connected;
    var signatureChanged = signature !== this._lastMidiSignature;
    this._lastMidiSignature = signature;
    this._midiState = {
      label: label,
      connected: connected,
      devices: names.slice(),
    };
    this._invoke('onMidiStatus', label, connected, {
      devices: names.slice(),
      supported: this._midiSupported,
    });
    if (!signatureChanged) return;
    if (connected) {
      this._invoke('onMidiConnected', names[0], names.slice());
    } else {
      this._invoke('onMidiDisconnected', this._midiSupported);
    }
  };

  InputHandlers.prototype.getMidiStatus = function () {
    return {
      label: this._midiState.label,
      connected: this._midiState.connected,
      devices: this._midiState.devices.slice(),
      supported: this._midiSupported,
    };
  };

  InputHandlers.prototype.getMidiDevices = function () {
    return this._midiState.devices.slice();
  };

  InputHandlers.prototype.refreshMidiInputs = function () {
    this._refreshMidiInputs();
    return this.getMidiDevices();
  };

  // === Procesamiento MIDI =====================================================

  InputHandlers.prototype._midiChordMapping = function (midi) {
    var roots = this._getRoots();
    var noteName = noteNameForMidi(this.theory, midi).replace(/-?\d+$/, '');
    var root = noteName;
    if (this.theory && typeof this.theory.canonicalRootName === 'function') {
      try { root = this.theory.canonicalRootName(noteName); } catch (err) { root = noteName; }
    }
    var col = roots.indexOf(root);
    if (col === -1) col = FALLBACK_ROOTS.indexOf(root);
    if (col === -1) col = 0;
    // C2..B2 = fila MAJ; C3..B3 = fila MIN (combinables para dim/maj7/min7 con modifier).
    var rowIndex = midi < 48 ? 0 : 1;
    var rowDef = ROWS[rowIndex];
    return {
      root: root,
      col: col,
      row: rowIndex,
      rowKey: rowDef.key,
      rowQuality: rowDef.quality,
      index: rowIndex * 12 + col,
    };
  };

  InputHandlers.prototype._strumBandForMidi = function (midi) {
    // C4 (60) -> banda 0 ... C7+ (96+) -> banda 11, cubriendo 3 octavas en 12 bandas.
    var span = Math.max(1, 96 - CHORD_MIDI_HIGH_MIN);
    var relative = clamp(midi - CHORD_MIDI_HIGH_MIN, 0, span);
    return clamp(Math.round((relative / span) * (STRUM_KEY_COUNT - 1)), 0, STRUM_KEY_COUNT - 1);
  };

  InputHandlers.prototype._releaseMidiEntriesMatching = function (reason, predicate) {
    var ids = Object.keys(this._pressedKeys);
    var released = 0;
    for (var i = ids.length - 1; i >= 0; i--) {
      var entry = this._pressedKeys[ids[i]];
      if (!entry || entry.source !== 'midi') continue;
      if (predicate && !predicate(entry)) continue;
      if (entry.kind === 'chord') this._releaseChordEntry(entry, reason);
      else this._releaseNoteEntry(entry, reason);
      released += 1;
    }
    return released;
  };

  /**
   * Procesa un mensaje MIDI crudo (`Uint8Array` o arreglo de bytes).
   * Expuesto para pruebas y para el binding de `MIDIInput.onmidimessage`.
   * @param {Uint8Array|number[]} data
   * @param {Object} [sourceInput] Objeto MIDIInput (opcional, para metadatos)
   */
  InputHandlers.prototype.handleMidiMessage = function (data, sourceInput) {
    if (this._destroyed || !data || typeof data.length !== 'number' || data.length < 2) return false;
    var statusByte = Number(data[0]);
    if (!Number.isInteger(statusByte) || statusByte < 0 || statusByte > 255) return false;
    var messageType = statusByte & 0xf0;
    var channel = statusByte & 0x0f;
    var data1 = Number(data[1]) & 0x7f;
    var data2 = data.length > 2 ? (Number(data[2]) & 0x7f) : 0;
    var deviceName = sourceInput && (sourceInput.name || sourceInput.manufacturer)
      ? String(sourceInput.name || sourceInput.manufacturer)
      : null;
    var deviceId = sourceInput && sourceInput.id !== undefined && sourceInput.id !== null
      ? String(sourceInput.id)
      : null;

    if (messageType === 0xb0) {
      if (data1 === SUSTAIN_CONTROLLER) {
        this._handleSustainPedal(data2 >= 64, channel, deviceName, deviceId);
        return true;
      }
      if (data1 === 123 || data1 === 120) {
        var ccReason = data1 === 123 ? 'cc123' : 'cc120';
        this._releaseMidiEntriesMatching(ccReason, function (entry) {
          if (Number.isInteger(channel) && entry.channel !== channel) return false;
          if (deviceId && entry.deviceId && entry.deviceId !== deviceId) return false;
          return true;
        });
        this._invoke('onPanic', {
          source: 'midi',
          reason: ccReason,
          channel: channel,
          deviceName: deviceName,
          deviceId: deviceId || null,
        });
        return true;
      }
      return false;
    }

    if (messageType === 0x90 && data2 > 0) {
      this._handleMidiNoteOn(data1, data2 / 127, channel, deviceName, deviceId);
      return true;
    }

    if (messageType === 0x80 || (messageType === 0x90 && data2 === 0)) {
      this._handleMidiNoteOff(data1, channel, deviceName, deviceId);
      return true;
    }

    return false;
  };

  InputHandlers.prototype._isSustainActive = function (channel, deviceName, deviceId) {
    return !!this._sustainByDevice[midiSustainKey(channel, deviceName, deviceId)];
  };

  InputHandlers.prototype._handleSustainPedal = function (down, channel, deviceName, deviceId) {
    var key = midiSustainKey(channel, deviceName, deviceId);
    if (down) {
      this._sustainByDevice[key] = {
        channel: channel,
        deviceName: deviceName || null,
        deviceId: deviceId || null,
      };
    } else {
      delete this._sustainByDevice[key];
    }
    this._sustainPedal = Object.keys(this._sustainByDevice).length > 0;
    this._invoke('onSustainPedal', !!down, {
      source: 'midi',
      channel: channel,
      deviceName: deviceName,
      deviceId: deviceId || null,
      mode: this.store.get('playMode') || 'chords',
    });
    if (!down) {
      this._releasePedalSustained(key);
    }
  };

  InputHandlers.prototype._handleMidiNoteOn = function (midi, velocity, channel, deviceName, deviceId) {
    if (!isFiniteNumber(midi) || midi < 0 || midi > 127) return;
    var mode = this.store.get('playMode') || 'chords';

    if (mode === 'chords') {
      if (midi >= CHORD_MIDI_LOW_MIN && midi <= CHORD_MIDI_LOW_MAX) {
        var mapping = this._midiChordMapping(midi);
        var chordDeviceKey = midiDeviceKey(deviceId);
        var id = 'midi:chord:' + chordDeviceKey + ':' + channel + ':' + midi;
        var existing = this._pressedKeys[id];
        if (existing) {
          if (existing.sustained) existing.sustained = false;
          return;
        }
        this._pressChordEntry({
          id: id,
          source: 'midi',
          kind: 'chord',
          mode: 'chords',
          col: mapping.col,
          row: mapping.row,
          rowKey: mapping.rowKey,
          root: mapping.root,
          index: mapping.index,
          midi: midi,
          channel: channel,
          velocity: velocity,
          deviceName: deviceName,
          deviceId: deviceId || null,
          sustained: false,
        });
        return;
      }
      if (midi >= CHORD_MIDI_HIGH_MIN) {
        var band = this._strumBandForMidi(midi);
        this._invoke('onStrumBand', band, {
          index: band,
          source: 'midi',
          midi: midi,
          velocity: velocity,
          channel: channel,
          deviceName: deviceName,
          deviceId: deviceId || null,
          note: noteNameForMidi(this.theory, midi),
          pedal: this._sustainPedal,
        });
        return;
      }
      return; // Notas entre C0 y B1 no mapeadas en CHORDS.
    }

    // SOLO NOTES / HARP ENV: nota polifónica o disparo de envolvente de arpa.
    var noteDeviceKey = midiDeviceKey(deviceId);
    var noteId = 'midi:note:' + noteDeviceKey + ':' + channel + ':' + midi;
    var previous = this._pressedKeys[noteId];
    if (previous) {
      // Reintento de la misma nota sin NoteOff: reemplazar voz suavemente.
      delete this._pressedKeys[noteId];
      this._decrementNoteRef(previous.midi);
      previous.sustained = false;
    }
    var noteEntry = {
      id: noteId,
      source: 'midi',
      kind: 'note',
      mode: mode,
      midi: midi,
      velocity: velocity,
      channel: channel,
      deviceName: deviceName,
      deviceId: deviceId || null,
      note: noteNameForMidi(this.theory, midi),
      key: null,
      sustained: false,
    };
    this._pressNoteEntry(noteEntry);
  };

  InputHandlers.prototype._handleMidiNoteOff = function (midi, channel, deviceName, deviceId) {
    if (!isFiniteNumber(midi)) return;

    var sustainKey = midiSustainKey(channel, deviceName, deviceId);
    var sustainActive = this._isSustainActive(channel, deviceName, deviceId);
    var deviceKey = midiDeviceKey(deviceId);

    var chordId = 'midi:chord:' + deviceKey + ':' + channel + ':' + midi;
    var chordEntry = this._pressedKeys[chordId];
    if (chordEntry) {
      if (sustainActive) {
        chordEntry.sustained = true;
        chordEntry.sustainKey = sustainKey;
        return;
      }
      this._releaseChordEntry(chordEntry, 'midi-noteoff');
      return;
    }

    var noteId = 'midi:note:' + deviceKey + ':' + channel + ':' + midi;
    var noteEntry = this._pressedKeys[noteId];
    if (noteEntry) {
      if (sustainActive) {
        noteEntry.sustained = true;
        noteEntry.sustainKey = sustainKey;
        return;
      }
      this._releaseNoteEntry(noteEntry, 'midi-noteoff');
      return;
    }
  };

  // === Higiene y destrucción ==================================================

  InputHandlers.prototype.destroy = function () {
    if (this._destroyed) return;
    this._releaseAllPressed('destroy');
    this._destroyed = true;

    this._detachKeyboard();
    this._detachBlur();
    this._detachVisibility();

    for (var i = 0; i < this._unsubscribers.length; i++) {
      if (typeof this._unsubscribers[i] === 'function') this._unsubscribers[i]();
    }
    this._unsubscribers = [];

    if (this._midiAccess) {
      try { this._midiAccess.onstatechange = null; } catch (err) { /* noop */ }
    }
    for (var j = 0; j < this._midiInputs.length; j++) {
      try { this._midiInputs[j].onmidimessage = null; } catch (err) { /* noop */ }
    }
    this._midiInputs = [];
    this._midiAccess = null;
    this._pressedKeys = Object.create(null);
    this._chordColumnCounts = Object.create(null);
    this._chordHolds = [];
    this._activeChord = null;
    this._sustainByDevice = Object.create(null);
    this._sustainPedal = false;
    this._midiNoteRefCount = Object.create(null);
  };

  // === Constantes, alias y helpers estáticos ==================================

  InputHandlers.ROWS = ROWS;
  InputHandlers.QWERTY_HINTS = QWERTY_HINTS;
  InputHandlers.QUALITY_ROWS = QUALITY_ROWS;
  InputHandlers.MATRIX_COUNT = MATRIX_COUNT;
  InputHandlers.STRUM_KEY_COUNT = STRUM_KEY_COUNT;
  InputHandlers.STRUM_CODES = STRUM_CODES;
  InputHandlers.STRUM_KEYS = STRUM_KEYS;
  InputHandlers.STRUM_HINTS = STRUM_HINTS;
  InputHandlers.MATRIX_LAYOUT = MATRIX_LAYOUT;
  InputHandlers.BINDINGS = BINDINGS;
  InputHandlers.CHORD_MIDI_LOW_MIN = CHORD_MIDI_LOW_MIN;
  InputHandlers.CHORD_MIDI_LOW_MAX = CHORD_MIDI_LOW_MAX;
  InputHandlers.CHORD_MIDI_HIGH_MIN = CHORD_MIDI_HIGH_MIN;
  InputHandlers.SUSTAIN_CONTROLLER = SUSTAIN_CONTROLLER;
  InputHandlers.OmniInputHandlers = InputHandlers;
  InputHandlers.InputHandlers = InputHandlers;
  InputHandlers.createInputHandlers = function (options) {
    return new InputHandlers(options);
  };

  return InputHandlers;
});
