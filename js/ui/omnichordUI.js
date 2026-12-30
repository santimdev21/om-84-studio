/*!
 * OM-84 Studio — Controlador de Interfaz del Chasis OM-84 (T5.4)
 *
 * VST3-Ready: CERO manipulación de Web Audio en este archivo.
 * Solo lee/escribe en ParameterStore y emite callbacks de alto nivel.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniUI = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ROWS = Object.freeze([
    Object.freeze({ key: 'maj', quality: 'major', label: 'MAJ', aria: 'mayor' }),
    Object.freeze({ key: 'min', quality: 'minor', label: 'MIN', aria: 'menor' }),
    Object.freeze({ key: 'seventh', quality: '7th', label: '7TH', aria: 'séptima' }),
  ]);

  var QWERTY_HINTS = Object.freeze([
    Object.freeze(['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '[', ']']),
    Object.freeze(['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', "'", '\\']),
    Object.freeze(['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '`', '↵']),
  ]);

  var CHROMATIC_PIANO_HINTS = Object.freeze([
    'Z', 'S', 'X', 'D', 'C', 'V', 'G', 'B', 'H', 'N', 'J', 'M',
    'Q', '2', 'W', '3', 'E', 'R', '5', 'T', '6', 'Y', '7', 'U',
    'I', '9', 'O', '0', 'P', '', '', '', '', '', '', '',
  ]);

  var QUALITY_SUFFIX = Object.freeze({
    major: '',
    minor: 'm',
    '7th': '7',
    maj7: 'maj7',
    min7: 'm7',
    dim: 'dim',
    aug: 'aug',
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

  var BAND_COUNT = 12;
  var STRUM_HINTS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=']);
  var MATRIX_COUNT = 36;
  var VU_SEGMENTS = 12;
  var BAND_TRAIL_MS = 160;

  var TRACKED_PARAMS = Object.freeze([
    'power', 'theme', 'playMode', 'soloLayout', 'soloScale', 'soloRoot',
    'octaveShift', 'showQwerty', 'memory', 'autoBass', 'chordModifier',
    'rhythmStyle', 'rhythmPlaying', 'synchroStart', 'tempo', 'neuralEnabled',
    'circuitProfile', 'vintageTuning', 'outputMode',
    'uiLayout', 'studioBarOpen', 'buttonClicks',
    'soloVolume', 'rhythmBank', 'chordMemoryMode', 'chordMemoryRepeat', 'buttonColorway',
    'showHovers', 'keyboardPolyMode', 'melodicMatrixRole', 'fxRackOpen',
    'mainsHumEnabled',
    'masterVolume', 'chordVolume', 'harpVolume', 'rhythmVolume', 'voiceBlend',
    'harpSustain',
  ]);

  var KNOB_FILL_PARAMS = Object.freeze({
    masterVolume: true,
    chordVolume: true,
    soloVolume: true,
    harpVolume: true,
    rhythmVolume: true,
    voiceBlend: true,
  });

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function nowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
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
    return null;
  }

  function resolveSchema(store, paramId) {
    var map = null;
    if (store && store.PARAM_SCHEMA) map = store.PARAM_SCHEMA;
    if (!map && store && store.constructor && store.constructor.PARAM_SCHEMA) {
      map = store.constructor.PARAM_SCHEMA;
    }
    if (!map && typeof globalThis !== 'undefined' && globalThis.OmniState && globalThis.OmniState.PARAM_SCHEMA) {
      map = globalThis.OmniState.PARAM_SCHEMA;
    }
    if (!map && typeof window !== 'undefined' && window.OmniState && window.OmniState.PARAM_SCHEMA) {
      map = window.OmniState.PARAM_SCHEMA;
    }
    if (!map && typeof require === 'function') {
      try {
        var stateModule = require('../state/parameterStore.js');
        if (stateModule && stateModule.PARAM_SCHEMA) map = stateModule.PARAM_SCHEMA;
      } catch (err) {
        map = null;
      }
    }
    return map ? map[paramId] : null;
  }

  function resolveTheory(theory) {
    if (theory && theory.OM84_ROOTS) return theory;
    if (typeof globalThis !== 'undefined' && globalThis.OmniTheory) return globalThis.OmniTheory;
    if (typeof window !== 'undefined' && window.OmniTheory) return window.OmniTheory;
    if (typeof require === 'function') {
      try {
        return require('../music/theory.js');
      } catch (err) {
        return null;
      }
    }
    return null;
  }

  function formatChordName(root, quality) {
    if (!root) return '--';
    if (Object.prototype.hasOwnProperty.call(QUALITY_SUFFIX, quality)) {
      return root + QUALITY_SUFFIX[quality];
    }
    return quality ? root + ' ' + quality : root;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function formatTime(seconds) {
    var total = Math.max(0, Math.floor(isFiniteNumber(seconds) ? seconds : 0));
    var minutes = Math.floor(total / 60);
    var secs = total % 60;
    return pad2(minutes) + ':' + pad2(secs);
  }

  function makeButton(type) {
    var btn = document.createElement('button');
    btn.type = type || 'button';
    return btn;
  }

  function clearNode(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function OmniUI(options) {
    if (!(this instanceof OmniUI)) return new OmniUI(options);
    if (isStoreLike(options)) options = { store: options };
    options = options || {};

    if (typeof document === 'undefined') {
      throw new Error('OmniUI: requiere entorno DOM');
    }

    this.options = options;
    this.root = options.root || document.getElementById('om84-app') || document.body;
    this.store = resolveStore(options.store);
    if (!this.store) {
      throw new Error('OmniUI: ParameterStore no disponible');
    }

    this.theory = resolveTheory(options.theory);
    this.chordMemory = options.chordMemory || null;
    if (!this.chordMemory && typeof window !== 'undefined' && typeof window.OmniChordMemory === 'function') {
      try {
        this.chordMemory = new window.OmniChordMemory();
      } catch (err) {
        this.chordMemory = null;
      }
    }

    this.callbacks = {};
    if (options.callbacks && typeof options.callbacks === 'object') {
      var callbackKeys = Object.keys(options.callbacks);
      for (var ck = 0; ck < callbackKeys.length; ck++) {
        if (typeof options.callbacks[callbackKeys[ck]] === 'function') {
          this.callbacks[callbackKeys[ck]] = options.callbacks[callbackKeys[ck]];
        }
      }
    }
    var knownCallbacks = [
      'onChordPress', 'onChordRelease', 'onSoloNoteOn', 'onSoloNoteOff',
      'onStrumBand', 'onMuteHarp', 'onRecToggle', 'onChordMemoryStep',
      'onChordMemoryAction', 'onRhythmButtonPress', 'onChordMemoryHardwareAction',
      'onMatrixKeyDown', 'onMatrixKeyUp',
      'onButtonInteract', 'getOutputLevel', 'getLevel', 'getLevels',
    ];
    for (var i = 0; i < knownCallbacks.length; i++) {
      var cbName = knownCallbacks[i];
      if (typeof options[cbName] === 'function') this.callbacks[cbName] = options[cbName];
    }

    this._destroyed = false;
    this._unsubscribers = [];
    this._cleanups = [];
    this._bandTimers = [];
    this._muteFlashTimer = null;
    this._recTimerId = null;
    this._rafId = null;
    this._level = 0;
    this._vuCountLeft = -1;
    this._vuCountRight = -1;
    this._rhythmPulseUntil = 0;
    this._rhythmStartTime = nowMs();
    this._recording = false;
    this._recStartTs = 0;
    this._recElapsed = 0;

    this._matrixButtons = [];
    this._strumBands = [];
    this._vuLeftSegs = [];
    this._vuRightSegs = [];
    this._strumPointers = typeof Map === 'function' ? new Map() : null;
    this._rootRows = Object.create(null);
    this._matrixMidiHoldCount = Object.create(null);
    this._shiftLatchedRoot = null;
    this._activeChord = null;
    this._activeNote = null;
    this._mobileTab = 'live';

    this.refs = this._collectRefs();

    this._buildMatrix();
    this._buildStrumplate();
    this._buildVuMeters();

    this._bindParamControls();
    this._bindActions();
    this._bindMobileDeck();
    this._bindMobilePianoRail();
    this._bindChordMemory();
    this._bindStrumplate();
    this._bindTouchGuards();

    this._bindStore();
    this._initializeState();

    this.blenderUI = null;
    var stage3d = this._byId('om84-stage-3d');
    var BlenderUICtor = (typeof window !== 'undefined' && window.OmniBlenderUI) || null;
    if (stage3d && typeof BlenderUICtor === 'function') {
      try {
        this.blenderUI = new BlenderUICtor({
          stage: stage3d,
          store: this.store,
          theory: this.theory,
          chordMemory: this.chordMemory,
          callbacks: this.callbacks,
        });
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[OmniUI] Error al inicializar OmniBlenderUI:', err);
        }
        this.blenderUI = null;
      }
    }

    this.melodicKeyboard = null;
    var mkDock = this._byId('melodic-keyboard-dock');
    var MkCtor = (typeof window !== 'undefined' && window.OmniMelodicKeyboard) || null;
    if (mkDock && typeof MkCtor === 'function') {
      try {
        var selfUi = this;
        var mkCallbacks = {};
        var cbKeys = Object.keys(this.callbacks);
        for (var cbi = 0; cbi < cbKeys.length; cbi++) {
          mkCallbacks[cbKeys[cbi]] = this.callbacks[cbKeys[cbi]];
        }
        var baseSoloOn = mkCallbacks.onSoloNoteOn;
        var baseSoloOff = mkCallbacks.onSoloNoteOff;
        mkCallbacks.onSoloNoteOn = function (midi, velocity, meta) {
          if (selfUi.store.get('power') === true) {
            selfUi.setActiveNote(midi, { index: meta && meta.index });
          }
          if (typeof baseSoloOn === 'function') baseSoloOn(midi, velocity, meta);
        };
        mkCallbacks.onSoloNoteOff = function (midi, meta) {
          selfUi.clearActiveNote(midi);
          if (typeof baseSoloOff === 'function') baseSoloOff(midi, meta);
        };
        this.melodicKeyboard = new MkCtor({
          dock: mkDock,
          store: this.store,
          callbacks: mkCallbacks,
        });
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[OmniUI] Error al inicializar OmniMelodicKeyboard:', err);
        }
        this.melodicKeyboard = null;
      }
    }

    this._knobInstances = [];
    if (typeof window !== 'undefined' && window.OmniKnobControl &&
      typeof window.OmniKnobControl.initAll === 'function') {
      try {
        var knobInstances = window.OmniKnobControl.initAll(this.store, this.root);
        if (Array.isArray(knobInstances)) this._knobInstances = knobInstances;
      } catch (err) {
        // Las perillas se auto-inicializan por separado si esto falla.
      }
    }

    if (typeof window !== 'undefined' && !window.__omniUI) {
      window.__omniUI = this;
    }
  }

  OmniUI.prototype._byId = function (id) {
    if (!id) return null;
    if (this.root && this.root.id === id) return this.root;
    if (this.root && typeof this.root.querySelector === 'function') {
      var found = this.root.querySelector('#' + id);
      if (found) return found;
    }
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      return document.getElementById(id);
    }
    return null;
  };

  OmniUI.prototype._collectRefs = function () {
    return {
      chassis: this.root.querySelector ? this.root.querySelector('.om84-chassis') : null,
      matrix: this._byId('chord-matrix'),
      strumplate: this._byId('strumplate'),
      strumBands: this._byId('strumplate-bands'),
      mutePad: this._byId('mute-pad'),
      pianoKeys: this._byId('melodic-piano-keys'),
      primaryDisplay: this._byId('primary-display'),
      chordMemoryDisplay: this._byId('chord-memory-display'),
      bpmDisplay: this._byId('bpm-display'),
      hudChord: this._byId('hud-chord'),
      hudBpm: this._byId('hud-bpm'),
      hudMemory: this._byId('hud-memory'),
      hudNeuralBadge: this._byId('hud-neural-badge'),
      hudMidiDot: this._byId('hud-midi-dot'),
      realHudChord: this._byId('real-hud-chord'),
      realHudBpm: this._byId('real-hud-bpm'),
      realHudMemory: this._byId('real-hud-memory'),
      setupToggle: this._byId('studio-setup-toggle'),
      setupPopover: this._byId('studio-setup-popover'),
      recBtn: this._byId('rec-wav-btn'),
      recTimer: this._byId('rec-timer'),
      recLabel: this.root.querySelector ? this.root.querySelector('#rec-wav-btn .rec-label') : null,
      fileNotice: this._byId('file-protocol-notice'),
      mobileDeck: this._byId('mobile-deck'),
      vuLeft: this._byId('vu-meter-left'),
      vuRight: this._byId('vu-meter-right'),
      fxRack: this.root.querySelector ? this.root.querySelector('.fx-rack') : null,
      speaker: this._byId('speaker'),
      neuralBadge: this._byId('neural-badge'),
      midiStatus: this._byId('midi-status'),
      midiLed: this._byId('midi-led'),
      ledPower: this._byId('led-power'),
      ledMemory: this._byId('led-memory'),
      ledAutobass: this._byId('led-autobass'),
      ledSynchro: this._byId('led-synchro'),
      ledRhythm: this._byId('led-rhythm'),
      ledRhythmStart: this._byId('led-rhythm-start'),
      ledChordMemory: this._byId('led-chord-memory'),
      ledRec: this._byId('led-rec'),
      ledNeural: this._byId('led-neural'),
    };
  };

  OmniUI.prototype._invoke = function (name) {
    var fn = this.callbacks[name];
    if (typeof fn !== 'function') return undefined;
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      return fn.apply(null, args);
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniUI] Error en callback ' + name + ':', err);
      }
      return undefined;
    }
  };

  OmniUI.prototype._syncRangeFill = function (el) {
    if (!el || !el.style) return;
    var min = Number(el.min || 0);
    var max = Number(el.max || 1);
    var val = Number(el.value || 0);
    var pct = max > min ? clamp(((val - min) / (max - min)) * 100, 0, 100) : 0;
    el.style.background = 'linear-gradient(to right, #D69A42 ' + pct.toFixed(1) + '%, #19120C ' + pct.toFixed(1) + '%)';
  };

  OmniUI.prototype._bindTouchGuards = function () {
    var self = this;
    var target = this.refs.chassis;
    if (!target || typeof target.addEventListener !== 'function') return;
    var onContextMenu = function (event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    };
    target.addEventListener('contextmenu', onContextMenu);
    this._cleanups.push(function () {
      target.removeEventListener('contextmenu', onContextMenu);
    });
    return self;
  };

  // === Matriz de 36 botones ===================================================

  OmniUI.prototype._buildMatrix = function () {
    var container = this.refs.matrix;
    if (!container) return;
    clearNode(container);
    this._matrixButtons = [];

    for (var row = 0; row < ROWS.length; row++) {
      for (var col = 0; col < 12; col++) {
        var index = row * 12 + col;
        var button = makeButton('button');
        button.className = 'matrix-key';
        button.setAttribute('data-index', String(index));
        button.setAttribute('data-row', String(row));
        button.setAttribute('data-col', String(col));
        button.setAttribute('aria-pressed', 'false');

        var rootSpan = document.createElement('span');
        rootSpan.className = 'key-root';
        var qualitySpan = document.createElement('span');
        qualitySpan.className = 'key-quality';
        var hintSpan = document.createElement('span');
        hintSpan.className = 'key-hint';

        button.appendChild(rootSpan);
        button.appendChild(qualitySpan);
        button.appendChild(hintSpan);

        button.__omniRootSpan = rootSpan;
        button.__omniQualitySpan = qualitySpan;
        button.__omniHintSpan = hintSpan;
        button.__omniPressed = false;
        button.__omniPointerId = null;

        this._bindMatrixButton(button);
        container.appendChild(button);
        this._matrixButtons.push(button);
      }
    }
  };

  OmniUI.prototype._bindMatrixButton = function (button) {
    var self = this;

    var onPointerDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      if (button.__omniPressed) return;
      if (typeof button.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { button.setPointerCapture(event.pointerId); } catch (err) { /* DOM sintético */ }
      }
      self._pressMatrixButton(button, event);
      if (self._destroyed) self._releaseMatrixButton(button, event);
    };

    var release = function (event) {
      if (self._destroyed) {
        button.__omniPressed = false;
        button.__omniPointerId = null;
        return;
      }
      self._releaseMatrixButton(button, event);
    };

    var onKeyDown = function (event) {
      if (self._destroyed) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.repeat) return;
      event.preventDefault();
      if (button.__omniPressed) return;
      self._pressMatrixButton(button, event);
    };

    var onKeyUp = function (event) {
      if (self._destroyed) {
        button.__omniPressed = false;
        button.__omniPointerId = null;
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (button.__omniPressed) self._releaseMatrixButton(button, event);
    };

    button.addEventListener('pointerdown', onPointerDown);
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('keydown', onKeyDown);
    button.addEventListener('keyup', onKeyUp);

    this._cleanups.push(function () {
      button.removeEventListener('pointerdown', onPointerDown);
      button.removeEventListener('pointerup', release);
      button.removeEventListener('pointercancel', release);
      button.removeEventListener('lostpointercapture', release);
      button.removeEventListener('keydown', onKeyDown);
      button.removeEventListener('keyup', onKeyUp);
      button.__omniPressed = false;
      button.__omniPointerId = null;
    });
  };

  OmniUI.prototype._rootRowList = function (root) {
    if (!this._rootRows[root]) this._rootRows[root] = [];
    return this._rootRows[root];
  };

  OmniUI.prototype._pressedRowsForRoot = function (root) {
    var rows = [];
    for (var i = 0; i < this._matrixButtons.length; i++) {
      var b = this._matrixButtons[i];
      if (b.__omniPressed && b.getAttribute('data-root') === root) {
        var rowKey = b.getAttribute('data-row-key');
        if (rowKey && rows.indexOf(rowKey) === -1) rows.push(rowKey);
      }
    }
    return rows;
  };

  OmniUI.prototype._matrixActsAsChords = function () {
    var mode = this.store.get('playMode') || 'chords';
    if (mode === 'chords') return true;
    return (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
  };

  OmniUI.prototype._shouldLatchChord = function () {
    if (this.store.get('memory') === true) return true;
    return this.store.get('autoBass') !== false && this.store.get('rhythmPlaying') === true;
  };

  OmniUI.prototype._prefersReducedMotion = function () {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
      var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      return !!(mq && mq.matches);
    } catch (err) {
      return false;
    }
  };

  OmniUI.prototype._computeChordQuality = function (pressedRows, fallbackQuality) {
    var modifier = this.store.get('chordModifier');
    if (this.theory && typeof this.theory.resolveOM84Quality === 'function') {
      try {
        var resolved = this.theory.resolveOM84Quality(pressedRows, modifier);
        if (resolved) return resolved;
      } catch (err) { /* fallback */ }
    }
    if (modifier && modifier !== 'none') return modifier;
    if (!pressedRows || pressedRows.length === 0) return fallbackQuality || 'major';
    var map = { maj: 'major', min: 'minor', seventh: '7th' };
    if (pressedRows.length === 1) return map[pressedRows[0]] || fallbackQuality || 'major';
    if (pressedRows.length === 3) return 'aug';
    if (pressedRows.indexOf('maj') !== -1 && pressedRows.indexOf('min') !== -1) return 'dim';
    if (pressedRows.indexOf('maj') !== -1 && pressedRows.indexOf('seventh') !== -1) return 'maj7';
    if (pressedRows.indexOf('min') !== -1 && pressedRows.indexOf('seventh') !== -1) return 'min7';
    return fallbackQuality || 'major';
  };

  OmniUI.prototype._paintChordButtons = function (root, rowsKeys) {
    var activeRows = Array.isArray(rowsKeys) ? rowsKeys : [];
    for (var i = 0; i < this._matrixButtons.length; i++) {
      var btn = this._matrixButtons[i];
      var isSameRoot = btn.getAttribute('data-root') === root;
      var rowKey = btn.getAttribute('data-row-key');
      var active = isSameRoot && activeRows.indexOf(rowKey) !== -1;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  };

  OmniUI.prototype._pressMatrixButton = function (button, event) {
    if (this._destroyed) return;
    if (!this.store.get('power')) return;
    var mode = this.store.get('playMode') || 'chords';
    var actAsChords = this._matrixActsAsChords();
    var index = Number(button.getAttribute('data-index'));
    button.__omniPressed = true;
    button.__omniPointerId = event && event.pointerId !== undefined ? event.pointerId : null;
    button.__omniMode = actAsChords ? 'chords' : mode;

    this._invoke('onMatrixKeyDown', {
      source: 'matrix',
      index: index,
      mode: button.__omniMode,
      row: button.getAttribute('data-row'),
      col: button.getAttribute('data-col'),
      root: button.getAttribute('data-root') || null,
      pointerId: button.__omniPointerId,
    });

    if (actAsChords) {
      var root = button.getAttribute('data-root');
      var rowIndex = Number(button.getAttribute('data-row'));
      var rowDef = ROWS[rowIndex] || ROWS[0];
      var isShiftClick = Boolean(event && event.shiftKey && event.type === 'pointerdown');

      var isMemory = this._shouldLatchChord();
      var sameRootActive = this._activeChord && this._activeChord.root === root;
      var releasedShiftRoot = null;

      if (!isShiftClick || !sameRootActive) {
        var existingKeys = Object.keys(this._rootRows);
        for (var rk = 0; rk < existingKeys.length; rk++) {
          var otherRoot = existingKeys[rk];
          if (otherRoot === root) continue;
          // No borrar filas de otra raíz que siga físicamente pulsada (multi-touch).
          if (isMemory || this._pressedRowsForRoot(otherRoot).length === 0) {
            delete this._rootRows[otherRoot];
          }
        }
        if (!isShiftClick && this._shiftLatchedRoot && this._shiftLatchedRoot !== root) {
          releasedShiftRoot = this._shiftLatchedRoot;
          this._shiftLatchedRoot = null;
        }
      }

      var rows;
      if ((isShiftClick || isMemory) && sameRootActive) {
        rows = this._rootRowList(root);
        if (this._activeChord && this._activeChord.quality && QUALITY_ROWS[this._activeChord.quality]) {
          var currentRows = QUALITY_ROWS[this._activeChord.quality];
          for (var cr = 0; cr < currentRows.length; cr++) {
            if (rows.indexOf(currentRows[cr]) === -1) rows.push(currentRows[cr]);
          }
        }
        if (isMemory && rows.indexOf(rowDef.key) !== -1 && rows.length > 1) {
          rows.splice(rows.indexOf(rowDef.key), 1);
        } else if (rows.indexOf(rowDef.key) === -1) {
          rows.push(rowDef.key);
        }
        if (isShiftClick) {
          this._shiftLatchedRoot = root;
          button.__omniShiftLatched = true;
        } else {
          button.__omniShiftLatched = false;
        }
      } else {
        rows = this._rootRowList(root);
        var heldSameRoot = this._pressedRowsForRoot(root);
        for (var hr = 0; hr < heldSameRoot.length; hr++) {
          if (rows.indexOf(heldSameRoot[hr]) === -1) rows.push(heldSameRoot[hr]);
        }
        if (rows.indexOf(rowDef.key) === -1) rows.push(rowDef.key);
        button.__omniShiftLatched = false;
      }

      var quality = this._computeChordQuality(rows, rowDef.quality);

      this._activeChord = { root: root, quality: quality };
      this._activeNote = null;
      this._paintChordButtons(root, rows);
      this._updatePrimaryDisplay();

      if (this.chordMemory && typeof this.chordMemory.getState === 'function' &&
        this.chordMemory.getState() === 'recording' &&
        typeof this.chordMemory.recordChord === 'function') {
        try {
          this.chordMemory.recordChord({ root: root, quality: quality });
        } catch (err) { /* validación de ChordMemory */ }
      }

      this._invoke('onChordPress', root, quality, {
        source: 'matrix',
        row: rowDef.key,
        rows: rows.slice(),
        index: index,
        pointerId: button.__omniPointerId,
      });
      if (releasedShiftRoot) {
        this._invoke('onChordRelease', releasedShiftRoot, {
          source: 'matrix',
          reason: 'shift-replace',
        });
      }
    } else {
      var midi = Number(button.getAttribute('data-midi'));
      if (!isFiniteNumber(midi)) {
        button.__omniPressed = false;
        button.__omniPointerId = null;
        return;
      }
      var note = button.getAttribute('data-note') || '';
      var velocity = 0.86;
      if (event && isFiniteNumber(event.clientY) && typeof button.getBoundingClientRect === 'function') {
        var rect = button.getBoundingClientRect();
        if (rect.height > 0) {
          var relY = clamp((event.clientY - rect.top) / rect.height, 0, 1);
          velocity = Math.round((0.42 + relY * 0.58) * 100) / 100;
        }
      }
      var midiKey = Math.round(midi);
      this._matrixMidiHoldCount[midiKey] = (this._matrixMidiHoldCount[midiKey] || 0) + 1;
      button.__omniMidi = midiKey;
      this._activeNote = { midi: midi, note: note, index: index };
      this._activeChord = null;
      button.classList.add('is-active');
      button.setAttribute('aria-pressed', 'true');
      this._updatePrimaryDisplay();

      this._invoke('onSoloNoteOn', midi, velocity, {
        source: 'matrix',
        mode: mode,
        note: note,
        index: index,
        velocity: velocity,
        pointerId: button.__omniPointerId,
      });
    }
  };

  OmniUI.prototype._releaseMatrixButton = function (button, event) {
    if (this._destroyed) {
      button.__omniPressed = false;
      button.__omniPointerId = null;
      return;
    }
    if (!button.__omniPressed) return;
    button.__omniPressed = false;
    var pointerId = button.__omniPointerId;
    button.__omniPointerId = null;

    if (typeof button.releasePointerCapture === 'function' &&
      pointerId !== null && event && event.pointerId === pointerId) {
      try { button.releasePointerCapture(pointerId); } catch (err) { /* ya liberado */ }
    }

    var mode = button.__omniMode || 'chords';
    var index = Number(button.getAttribute('data-index'));
    var isMemoryChord = mode === 'chords' && this._shouldLatchChord();

    this._invoke('onMatrixKeyUp', {
      source: 'matrix',
      index: index,
      mode: mode,
      row: button.getAttribute('data-row'),
      col: button.getAttribute('data-col'),
      pointerId: pointerId,
      latched: isMemoryChord,
    });

    if (mode === 'chords') {
      var root = button.getAttribute('data-root');
      if (!root) return;
      var rowIndex = Number(button.getAttribute('data-row'));
      var rowDef = ROWS[rowIndex] || ROWS[0];

      if (isMemoryChord) {
        var memRows = this._rootRows[root] || [];
        if (memRows.length > 0) {
          this._paintChordButtons(root, memRows);
          this._invoke('onChordRelease', root, {
            source: 'matrix',
            row: rowDef.key,
            index: index,
            pointerId: pointerId,
          });
          return;
        }
      }

      if (button.__omniShiftLatched && this._shiftLatchedRoot === root) {
        button.__omniShiftLatched = false;
        var latchedRows = this._rootRows[root] || [];
        if (latchedRows.length > 0) {
          this._paintChordButtons(root, latchedRows);
          return;
        }
      }

      var rows = this._pressedRowsForRoot(root);
      if (rows.length > 0) {
        this._rootRows[root] = rows;
        var nextQuality = this._computeChordQuality(rows, rowDef.quality);
        this._activeChord = { root: root, quality: nextQuality };
        this._paintChordButtons(root, rows);
        this._updatePrimaryDisplay();
        this._invoke('onChordPress', root, nextQuality, {
          source: 'matrix',
          row: rowDef.key,
          rows: rows.slice(),
          index: index,
          pointerId: pointerId,
          update: true,
        });
      } else {
        delete this._rootRows[root];
        if (this._shiftLatchedRoot === root) this._shiftLatchedRoot = null;
        if (this._activeChord && this._activeChord.root === root) {
          this._paintChordButtons(root, []);
          this._activeChord = null;
          this._updatePrimaryDisplay();
        } else {
          for (var mb = 0; mb < this._matrixButtons.length; mb++) {
            var mbtn = this._matrixButtons[mb];
            if (mbtn.getAttribute('data-root') === root) {
              mbtn.classList.remove('is-active');
              mbtn.setAttribute('aria-pressed', 'false');
            }
          }
        }
        this._invoke('onChordRelease', root, {
          source: 'matrix',
          row: rowDef.key,
          index: index,
          pointerId: pointerId,
        });
      }
      return;
    }

    var midi = isFiniteNumber(button.__omniMidi)
      ? button.__omniMidi
      : Number(button.getAttribute('data-midi'));
    var note = button.getAttribute('data-note') || '';
    button.__omniMidi = null;
    button.classList.remove('is-active');
    button.setAttribute('aria-pressed', 'false');

    if (isFiniteNumber(midi)) {
      var midiKey = Math.round(midi);
      var count = (this._matrixMidiHoldCount[midiKey] || 1) - 1;
      if (count > 0) {
        this._matrixMidiHoldCount[midiKey] = count;
        return;
      }
      delete this._matrixMidiHoldCount[midiKey];
      if (this._activeNote && this._activeNote.midi === midi) {
        this._activeNote = null;
        this._updatePrimaryDisplay();
      }
      this._invoke('onSoloNoteOff', midi, {
        source: 'matrix',
        mode: mode,
        note: note,
        index: index,
        pointerId: pointerId,
      });
    }
  };

  OmniUI.prototype._refreshMatrix = function () {
    if (!this._matrixButtons || this._matrixButtons.length === 0) return;
    var showQwerty = this.store.get('showQwerty') !== false;
    var roots = (this.theory && this.theory.OM84_ROOTS) ||
      ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb'];

    if (this._matrixActsAsChords()) {
      for (var row = 0; row < ROWS.length; row++) {
        var rowDef = ROWS[row];
        for (var col = 0; col < 12; col++) {
          var btn = this._matrixButtons[row * 12 + col];
          if (!btn) continue;
          var root = roots[col];
          var color = 'white';
          if (rowDef.key === 'seventh') {
            color = 'black';
          } else if (rowDef.key === 'min') {
            color = (root === 'Db' || root === 'Bb' || root === 'D' || root === 'B') ? 'white' : 'black';
          }
          var hint = QWERTY_HINTS[row][col];
          btn.classList.toggle('key-black', color === 'black');
          btn.classList.toggle('key-white', color !== 'black');
          btn.setAttribute('data-root', root);
          btn.setAttribute('data-row', String(row));
          btn.setAttribute('data-row-key', rowDef.key);
          btn.setAttribute('data-root-color', color);
          btn.removeAttribute('data-midi');
          btn.removeAttribute('data-note');
          btn.setAttribute('aria-label',
            'Acorde ' + root + ' ' + rowDef.aria +
            (showQwerty ? ' (tecla ' + hint + ')' : ''));
          if (btn.__omniRootSpan) btn.__omniRootSpan.textContent = root;
          if (btn.__omniQualitySpan) {
            btn.__omniQualitySpan.textContent = rowDef.label;
            btn.__omniQualitySpan.hidden = false;
          }
          if (btn.__omniHintSpan) {
            btn.__omniHintSpan.textContent = showQwerty ? hint : '';
            btn.__omniHintSpan.hidden = !showQwerty;
          }
        }
      }
    } else {
      var layout = this.store.get('soloLayout') || 'chromatic';
      var scale = this.store.get('soloScale') || 'major';
      var scaleRoot = this.store.get('soloRoot') || 'C';
      var octaveShift = this.store.get('octaveShift') || 0;
      var midiNotes = null;
      if (this.theory && typeof this.theory.getSoloMatrixMidi === 'function') {
        try {
          midiNotes = this.theory.getSoloMatrixMidi(layout, scaleRoot, scale, octaveShift);
        } catch (err) {
          midiNotes = null;
        }
      }
      if (!midiNotes) {
        midiNotes = [];
        var shift = Math.round(octaveShift) * 12;
        for (var n = 0; n < MATRIX_COUNT; n++) midiNotes.push(48 + shift + n);
      }

      for (var index = 0; index < MATRIX_COUNT; index++) {
        var noteBtn = this._matrixButtons[index];
        if (!noteBtn) continue;
        var r = Math.floor(index / 12);
        var c = index % 12;
        var midi = midiNotes[index];
        var noteName = (this.theory && typeof this.theory.midiToNoteName === 'function')
          ? this.theory.midiToNoteName(midi)
          : String(midi);
        var pitchClass = noteName.replace(/-?\d+$/, '');
        var noteColor = 'white';
        if (this.theory && typeof this.theory.isAccidentalRoot === 'function') {
          noteColor = this.theory.isAccidentalRoot(pitchClass) ? 'black' : 'white';
        } else if (pitchClass.indexOf('b') !== -1) {
          noteColor = 'black';
        }
        var noteHint = (layout === 'chromatic' && CHROMATIC_PIANO_HINTS[index] !== undefined)
          ? CHROMATIC_PIANO_HINTS[index]
          : QWERTY_HINTS[r][c];
        noteBtn.classList.toggle('key-black', noteColor === 'black');
        noteBtn.classList.toggle('key-white', noteColor !== 'black');
        noteBtn.removeAttribute('data-root');
        noteBtn.setAttribute('data-row', String(r));
        noteBtn.setAttribute('data-row-key', 'note');
        noteBtn.setAttribute('data-midi', String(midi));
        noteBtn.setAttribute('data-note', noteName);
        noteBtn.setAttribute('data-root-color', noteColor);
        noteBtn.setAttribute('aria-label',
          'Nota ' + noteName + (showQwerty ? ' (tecla ' + noteHint + ')' : ''));
        if (noteBtn.__omniRootSpan) noteBtn.__omniRootSpan.textContent = noteName;
        if (noteBtn.__omniQualitySpan) {
          noteBtn.__omniQualitySpan.textContent = '';
          noteBtn.__omniQualitySpan.hidden = true;
        }
        if (noteBtn.__omniHintSpan) {
          noteBtn.__omniHintSpan.textContent = showQwerty ? noteHint : '';
          noteBtn.__omniHintSpan.hidden = !showQwerty;
        }
      }
    }
  };

  OmniUI.prototype.refreshMatrix = function () {
    this._refreshMatrix();
    if (this.blenderUI && typeof this.blenderUI.refreshMatrix === 'function') {
      this.blenderUI.refreshMatrix();
    }
  };

  OmniUI.prototype._clearActiveVisuals = function () {
    for (var i = 0; i < this._matrixButtons.length; i++) {
      var btn = this._matrixButtons[i];
      btn.classList.remove('is-active');
      btn.setAttribute('aria-pressed', 'false');
      btn.__omniPressed = false;
      btn.__omniPointerId = null;
      btn.__omniMidi = null;
    }
    this._rootRows = Object.create(null);
    this._matrixMidiHoldCount = Object.create(null);
    this._shiftLatchedRoot = null;
    this._activeChord = null;
    this._activeNote = null;
    this._updatePrimaryDisplay();
  };

  // === API pública de estado visual ===========================================

  OmniUI.prototype.setActiveChord = function (root, quality, options) {
    if (!root) return;
    var activeQuality = quality || 'major';
    this._activeChord = { root: root, quality: activeQuality };
    this._activeNote = null;
    var rows = QUALITY_ROWS[activeQuality] || ['maj'];
    this._paintChordButtons(root, rows);
    if (this.blenderUI && typeof this.blenderUI.setActiveChord === 'function') {
      this.blenderUI.setActiveChord(root, activeQuality);
    }
    this._updatePrimaryDisplay();
    if (options && options.record && this.chordMemory &&
      typeof this.chordMemory.getState === 'function' &&
      this.chordMemory.getState() === 'recording' &&
      typeof this.chordMemory.recordChord === 'function') {
      try {
        this.chordMemory.recordChord({ root: root, quality: activeQuality });
      } catch (err) { /* noop */ }
    }
  };

  OmniUI.prototype.clearActiveChord = function (root) {
    if (root) {
      for (var r = 0; r < this._matrixButtons.length; r++) {
        var rbtn = this._matrixButtons[r];
        if (rbtn.getAttribute('data-root') === root) {
          rbtn.classList.remove('is-active');
          rbtn.setAttribute('aria-pressed', 'false');
        }
      }
    } else {
      for (var i = 0; i < this._matrixButtons.length; i++) {
        this._matrixButtons[i].classList.remove('is-active');
        this._matrixButtons[i].setAttribute('aria-pressed', 'false');
      }
    }
    if (!root || (this._activeChord && this._activeChord.root === root)) {
      this._activeChord = null;
      this._updatePrimaryDisplay();
    }
    if (this.blenderUI && typeof this.blenderUI.clearActiveChord === 'function') {
      this.blenderUI.clearActiveChord(root);
    }
  };

  OmniUI.prototype.setActiveNote = function (midiOrName, options) {
    var midi = null;
    var noteName = null;
    if (typeof midiOrName === 'number' && Number.isFinite(midiOrName)) {
      midi = midiOrName;
      noteName = (this.theory && typeof this.theory.midiToNoteName === 'function')
        ? this.theory.midiToNoteName(midiOrName)
        : String(midiOrName);
    } else if (typeof midiOrName === 'string' && midiOrName) {
      noteName = midiOrName;
    }
    if (!noteName) return;
    this._activeNote = { midi: midi, note: noteName, index: options && options.index };
    if ((this.store.get('melodicMatrixRole') || 'chords') !== 'chords') {
      this._activeChord = null;
    }
    for (var i = 0; i < this._matrixButtons.length; i++) {
      var btn = this._matrixButtons[i];
      var match = (midi !== null && Number(btn.getAttribute('data-midi')) === midi) ||
        btn.getAttribute('data-note') === noteName;
      if (match) {
        btn.classList.add('is-active');
        btn.setAttribute('aria-pressed', 'true');
      }
    }
    if (midi !== null && this.blenderUI && typeof this.blenderUI.setActiveNote === 'function') {
      this.blenderUI.setActiveNote(midi);
    }
    if (midi !== null && this.melodicKeyboard && typeof this.melodicKeyboard.setActiveNote === 'function') {
      this.melodicKeyboard.setActiveNote(midi);
    }
    this._updatePrimaryDisplay();
  };

  OmniUI.prototype.clearActiveNote = function (midi) {
    var targetMidi = midi;
    for (var i = 0; i < this._matrixButtons.length; i++) {
      var btn = this._matrixButtons[i];
      if (targetMidi === undefined ||
        Number(btn.getAttribute('data-midi')) === targetMidi ||
        btn.getAttribute('data-note') === targetMidi) {
        btn.classList.remove('is-active');
        btn.setAttribute('aria-pressed', 'false');
      }
    }
    if (this.blenderUI && typeof this.blenderUI.clearActiveNote === 'function') {
      this.blenderUI.clearActiveNote(targetMidi);
    }
    if (this.melodicKeyboard && typeof this.melodicKeyboard.clearActiveNote === 'function') {
      this.melodicKeyboard.clearActiveNote(targetMidi);
    }
    if (this._activeNote && (targetMidi === undefined ||
      this._activeNote.midi === targetMidi || this._activeNote.note === targetMidi)) {
      this._activeNote = null;
      this._updatePrimaryDisplay();
    }
  };

  OmniUI.prototype.setDisplayText = function (text) {
    var value = text === undefined || text === null ? '' : String(text);
    var clipped = value.slice(0, 28);
    if (this.refs.primaryDisplay) this.refs.primaryDisplay.textContent = clipped;
    if (this.refs.hudChord) this.refs.hudChord.textContent = clipped;
    if (this.refs.realHudChord) this.refs.realHudChord.textContent = clipped;
  };

  OmniUI.prototype._updatePrimaryDisplay = function () {
    if (!this.refs.primaryDisplay) return;
    if (this._activeNote) {
      this.setDisplayText(this._activeNote.note);
      return;
    }
    if (this._activeChord) {
      this.setDisplayText(formatChordName(this._activeChord.root, this._activeChord.quality));
      return;
    }
    var mode = this.store.get('playMode') || 'chords';
    if (mode === 'solo') this.setDisplayText('KEYBOARD');
    else if (mode === 'harp_env') this.setDisplayText('HARP ENV');
    else this.setDisplayText('CHORDS');
  };

  // === Strumplate de 12 bandas ================================================

  OmniUI.prototype._buildStrumplate = function () {
    var container = this.refs.strumBands;
    if (!container) return;
    clearNode(container);
    this._strumBands = [];

    for (var i = 0; i < BAND_COUNT; i++) {
      var band = makeButton('button');
      band.className = 'strum-band';
      band.setAttribute('data-band-index', String(i));
      band.setAttribute('data-key-hint', STRUM_HINTS[i]);
      band.setAttribute('aria-label', 'Banda ' + (i + 1) + ' de ' + BAND_COUNT + ' del Strumplate (tecla ' + STRUM_HINTS[i] + ')');

      var tagSpan = document.createElement('span');
      tagSpan.className = 'strum-band-tag';
      tagSpan.textContent = STRUM_HINTS[i];
      var fillSpan = document.createElement('span');
      fillSpan.className = 'strum-band-fill';

      band.__omniHintSpan = tagSpan;
      band.appendChild(tagSpan);
      band.appendChild(fillSpan);

      var self = this;
      var onBandClick = function (event) {
        if (self._destroyed) return;
        if (event.detail === 0) {
          var index = Number(event.currentTarget.getAttribute('data-band-index'));
          self.triggerStrumBand(index, { source: 'keyboard' });
        }
      };
      band.addEventListener('click', onBandClick);
      this._cleanups.push((function (target, handler) {
        return function () {
          target.removeEventListener('click', handler);
        };
      })(band, onBandClick));

      container.appendChild(band);
      this._strumBands.push(band);
    }
    this._refreshStrumplateHints();
  };

  OmniUI.prototype._refreshStrumplateHints = function () {
    var showQwerty = this.store && this.store.get('showQwerty') !== false;
    if (this.root && this.root.classList) {
      this.root.classList.toggle('show-qwerty', showQwerty);
    }
    for (var i = 0; i < this._strumBands.length; i++) {
      var band = this._strumBands[i];
      var hint = STRUM_HINTS[i] || '';
      if (band.__omniHintSpan) band.__omniHintSpan.textContent = hint;
      band.setAttribute('data-key-hint', showQwerty ? hint : '');
      band.setAttribute(
        'aria-label',
        'Banda ' + (i + 1) + ' de ' + BAND_COUNT + ' del Strumplate' +
        (showQwerty ? ' (tecla ' + hint + ')' : '')
      );
    }
  };

  OmniUI.prototype._bindStrumplate = function () {
    var self = this;
    var plate = this.refs.strumplate;
    var bandsEl = this.refs.strumBands;
    if (!plate || !bandsEl) return;

    this._strumRect = null;

    this._onStrumPointerDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      if (!self._strumPointers) return;
      if (self._strumPointers.has(event.pointerId)) return;

      self._strumRect = bandsEl.getBoundingClientRect();
      var index = self._bandIndexFromPoint(event.clientX, event.clientY, false);
      if (index < 0) return;

      if (typeof plate.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { plate.setPointerCapture(event.pointerId); } catch (err) { /* DOM sintético */ }
      }
      self._strumPointers.set(event.pointerId, index);
      plate.classList.add('is-dragging');
      self._triggerBandFromPointer(index, event.clientY, event.pointerId);
    };

    this._onStrumPointerMove = function (event) {
      if (self._destroyed) return;
      if (!self._strumPointers || !self._strumPointers.has(event.pointerId)) return;
      event.preventDefault();
      var lastIndex = self._strumPointers.get(event.pointerId);
      var index = self._bandIndexFromPoint(event.clientX, event.clientY, true);
      if (index < 0 || index === lastIndex) return;
      self._strumPointers.set(event.pointerId, index);
      self._triggerBandFromPointer(index, event.clientY, event.pointerId);
    };

    this._onStrumPointerEnd = function (event) {
      if (!self._strumPointers || !self._strumPointers.has(event.pointerId)) return;
      self._strumPointers.delete(event.pointerId);
      if (typeof plate.releasePointerCapture === 'function' &&
        (typeof plate.hasPointerCapture !== 'function' || plate.hasPointerCapture(event.pointerId))) {
        try { plate.releasePointerCapture(event.pointerId); } catch (err) { /* ya libre */ }
      }
      if (self._strumPointers.size === 0) {
        plate.classList.remove('is-dragging');
        self._strumRect = null;
      }
    };

    plate.addEventListener('pointerdown', this._onStrumPointerDown);
    plate.addEventListener('pointermove', this._onStrumPointerMove);
    plate.addEventListener('pointerup', this._onStrumPointerEnd);
    plate.addEventListener('pointercancel', this._onStrumPointerEnd);
    plate.addEventListener('lostpointercapture', this._onStrumPointerEnd);

    this._cleanups.push(function () {
      plate.removeEventListener('pointerdown', self._onStrumPointerDown);
      plate.removeEventListener('pointermove', self._onStrumPointerMove);
      plate.removeEventListener('pointerup', self._onStrumPointerEnd);
      plate.removeEventListener('pointercancel', self._onStrumPointerEnd);
      plate.removeEventListener('lostpointercapture', self._onStrumPointerEnd);
    });
  };

  OmniUI.prototype._isStrumHorizontal = function () {
    return typeof window !== 'undefined' &&
      window.innerWidth <= 760 &&
      window.innerHeight > window.innerWidth;
  };

  OmniUI.prototype._bandIndexFromPoint = function (clientX, clientY, clampOutside) {
    var bandsEl = this.refs.strumBands;
    if (!bandsEl) return -1;
    var rect = this._strumRect || bandsEl.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return -1;

    if (this._isStrumHorizontal()) {
      if (!isFiniteNumber(clientX)) return -1;
      if (!clampOutside && (clientX < rect.left || clientX > rect.right)) return -1;
      var relX = clamp((clientX - rect.left) / rect.width, 0, 0.9999);
      return clamp(Math.floor(relX * BAND_COUNT), 0, BAND_COUNT - 1);
    }

    if (!isFiniteNumber(clientY)) return -1;
    if (!clampOutside && (clientY < rect.top || clientY > rect.bottom)) return -1;
    var relY = clamp((clientY - rect.top) / rect.height, 0, 0.9999);
    return clamp(BAND_COUNT - 1 - Math.floor(relY * BAND_COUNT), 0, BAND_COUNT - 1);
  };

  OmniUI.prototype._bandIndexFromY = function (clientY) {
    return this._bandIndexFromPoint(null, clientY, false);
  };

  OmniUI.prototype._triggerBandFromPointer = function (index, clientY, pointerId) {
    var bandsEl = this.refs.strumBands;
    var rect = this._strumRect || (bandsEl ? bandsEl.getBoundingClientRect() : null);
    var velocity = 1;
    if (rect && rect.height > 0 && isFiniteNumber(clientY)) {
      var relGlobal = clamp((clientY - rect.top) / rect.height, 0, 0.9999) * BAND_COUNT;
      var local = clamp(relGlobal - Math.floor(relGlobal), 0, 1);
      velocity = Math.round((0.7 + (1 - local) * 0.3) * 100) / 100;
    }
    this.triggerStrumBand(index, {
      source: 'pointer',
      pointerId: pointerId,
      velocity: velocity,
    });
  };

  OmniUI.prototype._flashBand = function (index) {
    var band = this._strumBands[index];
    if (!band) return;
    if (band.__omniTimer) clearTimeout(band.__omniTimer);
    band.classList.add('is-active');
    band.__omniTimer = setTimeout(function () {
      band.classList.remove('is-active');
      band.__omniTimer = null;
    }, BAND_TRAIL_MS);
    this._bandTimers.push(band.__omniTimer);
    if (this._bandTimers.length > 40) this._bandTimers.shift();
  };

  OmniUI.prototype.triggerStrumBand = function (index, meta) {
    if (this._destroyed) return;
    var bandIndex = Math.floor(Number(index));
    if (!isFiniteNumber(bandIndex) || bandIndex < 0 || bandIndex >= BAND_COUNT) return;
    this._flashBand(bandIndex);
    if (this.blenderUI && typeof this.blenderUI.triggerStrumBand === 'function') {
      this.blenderUI.triggerStrumBand(bandIndex, { fromOmniUI: true });
    }
    var info = {
      index: bandIndex,
      source: (meta && meta.source) || 'api',
      pointerId: meta && meta.pointerId !== undefined ? meta.pointerId : null,
      velocity: meta && isFiniteNumber(meta.velocity) ? meta.velocity : 0.9,
      playMode: this.store.get('playMode') || 'chords',
    };
    this._invoke('onStrumBand', bandIndex, info);
  };

  OmniUI.prototype.pressMute = function () {
    if (this._destroyed) return;
    var pad = this.refs.mutePad;
    if (pad) {
      pad.classList.add('is-active');
      var self = this;
      if (this._muteFlashTimer) clearTimeout(this._muteFlashTimer);
      this._muteFlashTimer = setTimeout(function () {
        pad.classList.remove('is-active');
        self._muteFlashTimer = null;
      }, 150);
    }
    if (this.blenderUI && typeof this.blenderUI.pressMute === 'function') {
      this.blenderUI.pressMute();
    }
    this._invoke('onMuteHarp');
  };

  // === Vúmetro estéreo LED ====================================================

  OmniUI.prototype._buildVuMeters = function () {
    this._vuLeftSegs = [];
    this._vuRightSegs = [];
    var build = function (container, target) {
      if (!container) return;
      clearNode(container);
      for (var i = 0; i < VU_SEGMENTS; i++) {
        var seg = document.createElement('span');
        seg.className = 'vu-seg';
        container.appendChild(seg);
        target.push(seg);
      }
    };
    build(this.refs.vuLeft, this._vuLeftSegs);
    build(this.refs.vuRight, this._vuRightSegs);
  };

  OmniUI.prototype._updateVuMeters = function (leftLevel, rightLevel) {
    var leftCount = Math.round(clamp(leftLevel, 0, 1) * VU_SEGMENTS);
    var rightCount = Math.round(clamp(rightLevel, 0, 1) * VU_SEGMENTS);

    if (leftCount !== this._vuCountLeft) {
      for (var i = 0; i < this._vuLeftSegs.length; i++) {
        this._vuLeftSegs[i].classList.toggle('is-lit', i < leftCount);
      }
      if (this.refs.vuLeft) this.refs.vuLeft.setAttribute('aria-valuenow', String(Math.round(clamp(leftLevel, 0, 1) * 100)));
      this._vuCountLeft = leftCount;
    }
    if (rightCount !== this._vuCountRight) {
      for (var j = 0; j < this._vuRightSegs.length; j++) {
        this._vuRightSegs[j].classList.toggle('is-lit', j < rightCount);
      }
      if (this.refs.vuRight) this.refs.vuRight.setAttribute('aria-valuenow', String(Math.round(clamp(rightLevel, 0, 1) * 100)));
      this._vuCountRight = rightCount;
    }
  };

  OmniUI.prototype._resetVuMeters = function () {
    this._vuCountLeft = -1;
    this._vuCountRight = -1;
    this._updateVuMeters(0, 0);
  };

  OmniUI.prototype._readOutputLevel = function () {
    var raw = 0;
    if (typeof this.callbacks.getOutputLevel === 'function') {
      raw = this.callbacks.getOutputLevel();
    } else if (typeof this.callbacks.getLevel === 'function') {
      raw = this.callbacks.getLevel();
    } else if (typeof this.callbacks.getLevels === 'function') {
      var levels = this.callbacks.getLevels();
      if (levels && isFiniteNumber(levels.left) && isFiniteNumber(levels.right)) {
        raw = Math.max(levels.left, levels.right);
      }
    }
    raw = Number(raw);
    if (!Number.isFinite(raw)) return 0;
    return clamp(raw, 0, 1);
  };

  OmniUI.prototype._tick = function (now) {
    this._rafId = null;
    if (this._destroyed) return;
    if (!this.store.get('power')) {
      this._stopLoop(true);
      return;
    }

    var reduceMotion = this._prefersReducedMotion();

    if (this._lastTickMs && (now - this._lastTickMs) < 32) {
      if (typeof requestAnimationFrame === 'function') {
        this._rafId = requestAnimationFrame(this._boundTick);
      }
      return;
    }
    this._lastTickMs = now;

    var raw = this._readOutputLevel();
    var coef = raw > this._level ? 0.5 : 0.12;
    this._level += (raw - this._level) * coef;
    if (this._level < 0.001 && raw === 0) this._level = 0;

    if (reduceMotion) {
      if (this._lastPaintedLevel !== 0) {
        this._lastPaintedLevel = 0;
        if (this.refs.speaker) this.refs.speaker.style.transform = '';
      }
    } else if (this._lastPaintedLevel === undefined || Math.abs(this._level - this._lastPaintedLevel) > 0.003) {
      this._lastPaintedLevel = this._level;
      if (this._uiLayout === 'compact' && this.refs.speaker) {
        var scaleStr = (1 + this._level * 0.026).toFixed(4);
        this.refs.speaker.style.transform = 'scale(' + scaleStr + ')';
      }
    }

    var fxVisible = !this.refs.fxRack || !this.refs.fxRack.hidden;
    if (fxVisible && (raw > 0.001 || this._vuCountLeft > 0 || this._vuCountRight > 0)) {
      var right = clamp(raw * (0.92 + 0.08 * Math.sin(now * 0.004)), 0, 1);
      this._updateVuMeters(raw, right);
    }

    if (this.refs.ledRhythm) {
      var playing = this.store.get('rhythmPlaying') === true;
      var strongPulse = now < this._rhythmPulseUntil;
      if (reduceMotion) {
        this.refs.ledRhythm.style.opacity = '';
        this.refs.ledRhythm.style.transform = '';
        if (playing || strongPulse) this.refs.ledRhythm.classList.add('is-on');
        else this.refs.ledRhythm.classList.remove('is-on');
        this._rhythmLedDirty = false;
      } else if (playing || strongPulse) {
        this._rhythmLedDirty = true;
        this.refs.ledRhythm.classList.add('is-on');
        var pulse = 1;
        if (!strongPulse && playing) {
          var bpm = Number(this.store.get('tempo')) || 112;
          var beatPhase = (((now - this._rhythmStartTime) * bpm) / 60000) % 1;
          if (beatPhase < 0) beatPhase += 1;
          pulse = Math.pow(1 - beatPhase, 2.2);
        }
        this.refs.ledRhythm.style.opacity = (0.38 + 0.62 * pulse).toFixed(3);
        this.refs.ledRhythm.style.transform = 'scale(' + (0.86 + 0.34 * pulse).toFixed(3) + ')';
      } else if (this._rhythmLedDirty) {
        this._rhythmLedDirty = false;
        this.refs.ledRhythm.classList.remove('is-on');
        this.refs.ledRhythm.style.opacity = '';
        this.refs.ledRhythm.style.transform = '';
      }
    }

    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(this._boundTick);
    }
  };

  OmniUI.prototype._startLoop = function () {
    if (this._destroyed || this._rafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') return;
    var self = this;
    if (!this._boundTick) {
      this._boundTick = function (now) { self._tick(now); };
    }
    this._rafId = requestAnimationFrame(this._boundTick);
  };

  OmniUI.prototype._stopLoop = function (resetVisuals) {
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
    this._level = 0;

    if (resetVisuals) {
      this._lastPaintedLevel = 0;
      this._rhythmLedDirty = false;
      if (this.refs.speaker) this.refs.speaker.style.transform = '';
      this._resetVuMeters();
      if (this.refs.ledRhythm) {
        this.refs.ledRhythm.style.opacity = '';
        this.refs.ledRhythm.style.transform = '';
        if (!this.store.get('rhythmPlaying')) this.refs.ledRhythm.classList.remove('is-on');
      }
    }
  };

  OmniUI.prototype.pulseRhythm = function (isDownbeat) {
    var duration = isDownbeat ? 190 : 115;
    this._rhythmPulseUntil = nowMs() + duration;
    if (this.refs.ledRhythm && this.store.get('power')) {
      this.refs.ledRhythm.classList.add('is-on');
    }
  };

  OmniUI.prototype.notifyRhythmStep = function (stepIndex, isDownbeat) {
    this.pulseRhythm(isDownbeat);
  };

  // === Controles de parámetro y acciones ======================================

  OmniUI.prototype._isInsideChassis = function (el) {
    if (!el) return false;
    var chassis = this.refs && this.refs.chassis;
    if (!chassis) return false;
    if (typeof chassis.contains === 'function') {
      try { return chassis.contains(el); } catch (err) { /* fallback */ }
    }
    var cur = el;
    while (cur) {
      if (cur === chassis) return true;
      cur = cur.parentNode;
    }
    return false;
  };

  OmniUI.prototype._bindParamControls = function () {
    var self = this;
    var controls = this.root.querySelectorAll('[data-param]:not(.omni-knob)');
    for (var i = 0; i < controls.length; i++) {
      (function (el) {
        var paramId = el.getAttribute('data-param');
        if (!paramId) return;
        var schema = resolveSchema(self.store, paramId);
        if (!schema) return;
        var tag = el.tagName ? el.tagName.toLowerCase() : '';
        var insideChassis = self._isInsideChassis(el);

        if (tag === 'select') {
          var onChange = function () {
            var raw = el.value;
            var value = schema.type === 'number' ? Number(raw) : raw;
            self.store.set(paramId, value);
            if (insideChassis) self._invoke('onButtonInteract', self._buttonInteractKind(el, paramId));
          };
          el.addEventListener('change', onChange);
          self._cleanups.push(function () { el.removeEventListener('change', onChange); });
        } else if (tag === 'input' && el.type === 'checkbox') {
          var onCheck = function () {
            self.store.set(paramId, !!el.checked);
            if (insideChassis) self._invoke('onButtonInteract', self._buttonInteractKind(el, paramId));
          };
          el.addEventListener('change', onCheck);
          self._cleanups.push(function () { el.removeEventListener('change', onCheck); });
        } else if (tag === 'input' && el.type === 'range') {
          var onRange = function () {
            var value = schema.type === 'number' ? Number(el.value) : el.value;
            self.store.set(paramId, value);
          };
          el.addEventListener('input', onRange);
          self._cleanups.push(function () { el.removeEventListener('input', onRange); });
        } else {
          var onClick = function (event) {
            if (event && typeof event.preventDefault === 'function') event.preventDefault();
            if (schema.type === 'boolean') {
              self.store.set(paramId, !self.store.get(paramId));
              if (insideChassis) self._invoke('onButtonInteract', self._buttonInteractKind(el, paramId));
              return;
            }
            var rawValue = el.getAttribute('data-value');
            if (rawValue === null) return;
            if (schema.type === 'number') {
              self.store.set(paramId, Number(rawValue));
            } else if (schema.type === 'enum') {
              self.store.set(paramId, rawValue);
            }
            if (insideChassis) self._invoke('onButtonInteract', self._buttonInteractKind(el, paramId));
          };
          el.addEventListener('click', onClick);
          self._cleanups.push(function () { el.removeEventListener('click', onClick); });
        }
      })(controls[i]);
    }
  };

  OmniUI.prototype._bindActions = function () {
    var self = this;
    var actions = this.root.querySelectorAll('[data-action]');
    for (var i = 0; i < actions.length; i++) {
      (function (el) {
        var action = el.getAttribute('data-action');
        var insideChassis = self._isInsideChassis(el);
        var onClick = function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          if (action === 'rec-toggle') {
            self._handleRecToggle();
          } else if (action === 'mute-harp') {
            self.pressMute();
          } else if (action === 'chord-memory-rec') {
            self._handleChordMemoryAction('rec');
          } else if (action === 'chord-memory-play') {
            self._handleChordMemoryAction('play');
          } else if (action === 'chord-memory-step') {
            self._handleChordMemoryAction('step');
          } else if (action === 'chord-memory-clear') {
            self._handleChordMemoryAction('clear');
          } else if (action === 'toggle-fx-rack') {
            self.store.set('fxRackOpen', self.store.get('fxRackOpen') === false);
          } else if (action === 'dismiss-file-notice') {
            if (self.refs.fileNotice) self.refs.fileNotice.hidden = true;
          } else if (action === 'toggle-setup-menu') {
            if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
            self._setSetupMenuOpen(self.refs.setupPopover ? self.refs.setupPopover.hidden : false);
          }
          if (insideChassis && action !== 'mute-harp') {
            self._invoke('onButtonInteract', self._buttonInteractKind(el, null));
          }
        };
        el.addEventListener('click', onClick);
        self._cleanups.push(function () { el.removeEventListener('click', onClick); });
      })(actions[i]);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      var onDocClick = function (event) {
        if (self._destroyed || !self.refs.setupPopover || self.refs.setupPopover.hidden) return;
        var target = event && event.target;
        if (target && self.refs.setupPopover.contains && self.refs.setupPopover.contains(target)) return;
        if (target && self.refs.setupToggle && self.refs.setupToggle.contains && self.refs.setupToggle.contains(target)) return;
        self._setSetupMenuOpen(false);
      };
      var onDocKey = function (event) {
        if (self._destroyed || !self.refs.setupPopover || self.refs.setupPopover.hidden) return;
        if (event && event.key === 'Escape') self._setSetupMenuOpen(false);
      };
      document.addEventListener('click', onDocClick);
      document.addEventListener('keydown', onDocKey);
      this._cleanups.push(function () {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onDocKey);
      });
    }
  };

  OmniUI.prototype._bindMobilePianoRail = function () {
    var self = this;
    var piano = this.refs.pianoKeys;
    if (!piano || !this.root || typeof this.root.querySelectorAll !== 'function') return;

    var slider = this.root.querySelector('[data-mk-scroll]');
    var applyScrollPct = function (pct) {
      var maxScroll = Math.max(0, piano.scrollWidth - piano.clientWidth);
      var clampedPct = clamp(Number(pct) || 0, 0, 100);
      piano.scrollLeft = (clampedPct / 100) * maxScroll;
      if (slider) slider.value = String(Math.round(clampedPct));
    };

    if (slider) {
      var onInput = function () { applyScrollPct(slider.value); };
      slider.addEventListener('input', onInput);
      this._cleanups.push(function () { slider.removeEventListener('input', onInput); });
    }

    var jumpBtns = this.root.querySelectorAll('[data-mk-jump]');
    for (var i = 0; i < jumpBtns.length; i++) {
      (function (btn) {
        var onJump = function (event) {
          if (self._destroyed) return;
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          applyScrollPct(btn.getAttribute('data-mk-jump') === 'high' ? 100 : 0);
        };
        btn.addEventListener('click', onJump);
        self._cleanups.push(function () { btn.removeEventListener('click', onJump); });
      })(jumpBtns[i]);
    }
  };

  OmniUI.prototype._syncRhythmBank = function () {
    if (!this.root || typeof this.root.querySelectorAll !== 'function' || !this.store) return;
    var bankB = this.store.get('rhythmBank') === true;
    var style = this.store.get('rhythmStyle');
    var bankLabel = bankB ? 'BANK B' : 'BANK A';

    var bankBtns = this.root.querySelectorAll('[data-param="rhythmBank"]');
    for (var b = 0; b < bankBtns.length; b++) {
      bankBtns[b].textContent = bankLabel;
      bankBtns[b].setAttribute('aria-label', 'Banco de ritmos: ' + bankLabel);
    }

    var bankLabels = this.root.querySelectorAll('[data-rhythm-bank-label]');
    for (var l = 0; l < bankLabels.length; l++) {
      bankLabels[l].textContent = 'RHYTHM · ' + bankLabel;
    }

    var duals = this.root.querySelectorAll('[data-bank-a][data-bank-b]');
    for (var i = 0; i < duals.length; i++) {
      var el = duals[i];
      var activeStyle = bankB ? el.getAttribute('data-bank-b') : el.getAttribute('data-bank-a');
      var activeLabel = bankB ? el.getAttribute('data-label-b') : el.getAttribute('data-label-a');
      if (activeStyle) el.setAttribute('data-value', activeStyle);
      if (activeLabel) {
        el.textContent = activeLabel;
        el.setAttribute('aria-label', 'Ritmo ' + activeLabel);
      }
      var active = style === activeStyle;
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (el.classList) el.classList.toggle('is-active', active);
    }
  };

  OmniUI.prototype._updateKnobFill = function (paramId, value) {
    if (!this.root || typeof this.root.querySelectorAll !== 'function') return;
    var fills = this.root.querySelectorAll('[data-knob-fill="' + paramId + '"]');
    if (!fills || fills.length === 0) return;
    var schema = resolveSchema(this.store, paramId);
    var min = schema && isFiniteNumber(schema.min) ? schema.min : 0;
    var max = schema && isFiniteNumber(schema.max) ? schema.max : 1;
    var num = isFiniteNumber(value) ? value : Number(this.store && this.store.get ? this.store.get(paramId) : 0);
    if (!isFiniteNumber(num)) num = min;
    var norm = max > min ? clamp((num - min) / (max - min), 0, 1) : 0;
    var pct = Math.round(norm * 1000) / 10;
    var width = (pct % 1 === 0 ? String(pct) : pct.toFixed(1)) + '%';
    for (var i = 0; i < fills.length; i++) {
      if (fills[i] && fills[i].style) fills[i].style.width = width;
    }
  };

  OmniUI.prototype._updateAllKnobFills = function () {
    var ids = Object.keys(KNOB_FILL_PARAMS);
    for (var i = 0; i < ids.length; i++) {
      this._updateKnobFill(ids[i], this.store ? this.store.get(ids[i]) : undefined);
    }
  };

  OmniUI.prototype._syncMobileDeckToggles = function () {
    if (!this.root || typeof this.root.querySelectorAll !== 'function') return;
    var deck = (this.refs && this.refs.mobileDeck) || (this._byId && this._byId('mobile-deck')) || null;
    var open = deck ? !deck.hidden : true;
    var tab = this._mobileTab || 'live';
    var toggles = this.root.querySelectorAll('[data-mobile-toggle]');
    for (var i = 0; i < toggles.length; i++) {
      var kind = toggles[i].getAttribute('data-mobile-toggle');
      var active = open && (kind === 'fx' ? tab === 'fx' : tab !== 'fx');
      toggles[i].setAttribute('aria-expanded', active ? 'true' : 'false');
      if (toggles[i].classList) toggles[i].classList.toggle('is-active', active);
    }
  };

  OmniUI.prototype._selectMobileTab = function (name) {
    var valid = { live: true, mixer: true, memory: true, fx: true };
    var tab = valid[name] ? name : 'live';
    this._mobileTab = tab;
    if (this.root && typeof this.root.querySelectorAll === 'function') {
      var tabs = this.root.querySelectorAll('[data-mobile-tab]');
      for (var i = 0; i < tabs.length; i++) {
        var isActive = tabs[i].getAttribute('data-mobile-tab') === tab;
        tabs[i].setAttribute('aria-selected', isActive ? 'true' : 'false');
        if (tabs[i].classList) tabs[i].classList.toggle('is-active', isActive);
      }
      var panes = this.root.querySelectorAll('[data-mobile-pane]');
      for (var p = 0; p < panes.length; p++) {
        panes[p].hidden = panes[p].getAttribute('data-mobile-pane') !== tab;
      }
    }
    var deck = (this.refs && this.refs.mobileDeck) || (this._byId && this._byId('mobile-deck')) || null;
    if (deck) deck.hidden = false;
    this._syncMobileDeckToggles();
  };

  OmniUI.prototype._toggleMobileDeck = function (kind) {
    var deck = (this.refs && this.refs.mobileDeck) || (this._byId && this._byId('mobile-deck')) || null;
    if (!deck) return;
    var hidden = !!deck.hidden;
    var tab = this._mobileTab || 'live';
    if (kind === 'fx') {
      if (hidden || tab !== 'fx') this._selectMobileTab('fx');
      else {
        deck.hidden = true;
        this._syncMobileDeckToggles();
      }
    } else if (hidden || tab === 'fx') {
      this._selectMobileTab('live');
    } else {
      deck.hidden = true;
      this._syncMobileDeckToggles();
    }
  };

  OmniUI.prototype._bindMobileDeck = function () {
    var self = this;
    if (!this.root || typeof this.root.querySelectorAll !== 'function') return;
    var tabs = this.root.querySelectorAll('[data-mobile-tab]');
    for (var i = 0; i < tabs.length; i++) {
      (function (tab) {
        var onTabClick = function (event) {
          if (self._destroyed) return;
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          self._selectMobileTab(tab.getAttribute('data-mobile-tab'));
        };
        tab.addEventListener('click', onTabClick);
        self._cleanups.push(function () { tab.removeEventListener('click', onTabClick); });
      })(tabs[i]);
    }
    var toggles = this.root.querySelectorAll('[data-mobile-toggle]');
    for (var j = 0; j < toggles.length; j++) {
      (function (btn) {
        var onToggleClick = function (event) {
          if (self._destroyed) return;
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          self._toggleMobileDeck(btn.getAttribute('data-mobile-toggle'));
        };
        btn.addEventListener('click', onToggleClick);
        self._cleanups.push(function () { btn.removeEventListener('click', onToggleClick); });
      })(toggles[j]);
    }
    this._selectMobileTab('live');
  };

  OmniUI.prototype._setSetupMenuOpen = function (open) {
    var pop = this.refs && this.refs.setupPopover;
    var btn = this.refs && this.refs.setupToggle;
    var isOpen = !!open;
    var wasOpen = pop ? !pop.hidden : false;
    var activeBefore = typeof document !== 'undefined' ? document.activeElement : null;
    var focusWasInPopover = !!(pop && activeBefore &&
      (activeBefore === pop || (typeof pop.contains === 'function' && pop.contains(activeBefore))));
    if (pop) pop.hidden = !isOpen;
    if (btn) {
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      if (btn.classList) btn.classList.toggle('is-active', isOpen);
    }
    if (isOpen && !wasOpen && pop) {
      var focusTarget = pop;
      try {
        if (typeof pop.querySelectorAll === 'function') {
          var focusables = pop.querySelectorAll(
            'button:not([disabled]), select:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          );
          focusTarget = focusables && focusables.length > 0 ? focusables[0] : pop;
        }
      } catch (err) {
        focusTarget = pop;
      }
      if (focusTarget && typeof focusTarget.focus === 'function') {
        try {
          if (focusTarget === pop && typeof pop.setAttribute === 'function' &&
            (typeof pop.hasAttribute !== 'function' || !pop.hasAttribute('tabindex'))) {
            pop.setAttribute('tabindex', '-1');
          }
          focusTarget.focus({ preventScroll: true });
        } catch (focusErr) {
          try { focusTarget.focus(); } catch (focusErr2) { /* DOM mínimo */ }
        }
      }
    } else if (!isOpen && wasOpen && btn && typeof btn.focus === 'function') {
      if (focusWasInPopover) {
        try { btn.focus({ preventScroll: true }); } catch (focusErr) {
          try { btn.focus(); } catch (focusErr2) { /* DOM mínimo */ }
        }
      }
    }
  };

  OmniUI.prototype._buttonInteractKind = function (element, paramId) {
    if (paramId === 'power' || paramId === 'rhythmPlaying') return 'power';
    if (element && typeof element.getAttribute === 'function') {
      var action = element.getAttribute('data-action');
      if (action === 'power' || action === 'stop' || action === 'rhythm-start' || action === 'rhythm-stop') {
        return 'power';
      }
      var id = element.id || '';
      if (id === 'power-btn' || id === 'rhythm-start-btn') return 'power';
    }
    return 'switch';
  };

  OmniUI.prototype._bindStore = function () {
    var self = this;
    var unsubscribeAll = this.store.subscribeAll(function (id, value) {
      if (TRACKED_PARAMS.indexOf(id) === -1) return;
      self._onParamChange(id, value);
    });
    this._unsubscribers.push(unsubscribeAll);
  };

  OmniUI.prototype._onParamChange = function (id, value) {
    if (id === 'theme') {
      this._applyTheme(value);
    } else if (id === 'circuitProfile') {
      if (this.root && typeof this.root.setAttribute === 'function') {
        this.root.setAttribute('data-circuit', value === 'om27' ? 'om27' : 'om84');
      }
    } else if (id === 'uiLayout') {
      this._applyUiLayout(value);
    } else if (id === 'studioBarOpen') {
      this._applyStudioBar(value);
    } else if (id === 'showHovers') {
      this._applyShowHovers(value);
    } else if (id === 'fxRackOpen') {
      this._applyFxRack(value);
    } else if (id === 'playMode') {
      var keepBacking = this.store.get('power') === true &&
        (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
      if (!keepBacking) {
        this._clearActiveVisuals();
      } else {
        this._activeNote = null;
        if (this.melodicKeyboard && typeof this.melodicKeyboard.clearAll === 'function') {
          this.melodicKeyboard.clearAll();
        }
      }
      this._applyContextVisibility();
      this._refreshMatrix();
    } else if (id === 'melodicMatrixRole') {
      this._refreshMatrix();
    } else if (id === 'showQwerty' || id === 'soloLayout' || id === 'soloScale' ||
      id === 'soloRoot' || id === 'octaveShift') {
      this._refreshMatrix();
      if (id === 'showQwerty') this._refreshStrumplateHints();
    } else if (id === 'tempo') {
      this._updateBpmDisplay();
    } else if (id === 'power') {
      this._handlePowerChange(!!value);
    } else if (id === 'rhythmPlaying') {
      this._rhythmStartTime = nowMs();
      this._rhythmPulseUntil = 0;
    } else if (id === 'rhythmBank' || id === 'rhythmStyle') {
      this._syncRhythmBank();
    }

    if (KNOB_FILL_PARAMS[id]) {
      this._updateKnobFill(id, value);
    }

    this._syncControlsFor(id);
    this._syncLeds();
    if (id === 'playMode') this._updatePrimaryDisplay();
  };

  OmniUI.prototype._syncControlsFor = function (paramId) {
    var controls = this.root.querySelectorAll('[data-param="' + paramId + '"]:not(.omni-knob)');
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i];
      var schema = resolveSchema(this.store, paramId);
      if (!schema) continue;
      var value = this.store.get(paramId);
      var tag = el.tagName ? el.tagName.toLowerCase() : '';

      if (tag === 'select') {
        el.value = String(value);
        continue;
      }
      if (tag === 'input' && el.type === 'checkbox') {
        el.checked = !!value;
        continue;
      }
      if (tag === 'input' && el.type === 'range') {
        el.value = String(value);
        this._syncRangeFill(el);
        continue;
      }

      var rawValue = el.getAttribute('data-value');
      var active = false;
      if (rawValue !== null) {
        active = schema.type === 'number'
          ? Number(rawValue) === value
          : String(value) === rawValue;
      } else if (schema.type === 'boolean') {
        active = !!value;
      }
      el.setAttribute('aria-pressed', active ? 'true' : 'false');
      el.classList.toggle('is-active', active);
    }
  };

  OmniUI.prototype._syncAllControls = function () {
    var controls = this.root.querySelectorAll('[data-param]:not(.omni-knob)');
    var seen = {};
    for (var i = 0; i < controls.length; i++) {
      var id = controls[i].getAttribute('data-param');
      if (!id || seen[id]) continue;
      seen[id] = true;
      this._syncControlsFor(id);
    }
  };

  OmniUI.prototype._syncLeds = function () {
    var refs = this.refs;
    var setLed = function (el, on) {
      if (el) el.classList.toggle('is-on', !!on);
    };
    setLed(refs.ledPower, this.store.get('power'));
    setLed(refs.ledMemory, this.store.get('memory'));
    setLed(refs.ledAutobass, this.store.get('autoBass'));
    setLed(refs.ledSynchro, this.store.get('synchroStart'));
    setLed(refs.ledRhythmStart, this.store.get('rhythmPlaying'));
    setLed(refs.ledNeural, this.store.get('neuralEnabled'));
    setLed(refs.ledRec, this._recording);

    var cmState = this.chordMemory && typeof this.chordMemory.getState === 'function'
      ? this.chordMemory.getState()
      : 'idle';
    setLed(refs.ledChordMemory, cmState !== 'idle');

    if (refs.ledRhythm && !this.store.get('rhythmPlaying') && nowMs() >= this._rhythmPulseUntil) {
      refs.ledRhythm.classList.remove('is-on');
      refs.ledRhythm.style.opacity = '';
      refs.ledRhythm.style.transform = '';
    }
  };

  OmniUI.prototype._applyTheme = function (theme) {
    var next = theme === 'grey' ? 'grey' : 'ivory';
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', next);
    }
  };

  OmniUI.prototype._layoutTargets = function () {
    var targets = [];
    if (this.root && typeof this.root.setAttribute === 'function') targets.push(this.root);
    if (typeof document !== 'undefined' && document.body && document.body !== this.root &&
      typeof document.body.setAttribute === 'function') {
      targets.push(document.body);
    }
    return targets;
  };

  OmniUI.prototype._applyUiLayout = function (layout) {
    var next = layout === 'compact' ? 'compact' : 'real';
    this._uiLayout = next;
    var targets = this._layoutTargets();
    for (var i = 0; i < targets.length; i++) {
      targets[i].setAttribute('data-ui-layout', next);
    }
  };

  OmniUI.prototype._applyStudioBar = function (open) {
    var next = open === false ? 'collapsed' : 'open';
    if (open === false && typeof this._setSetupMenuOpen === 'function') {
      this._setSetupMenuOpen(false);
    }
    var targets = this._layoutTargets();
    for (var i = 0; i < targets.length; i++) {
      targets[i].setAttribute('data-studio-bar', next);
    }
  };

  OmniUI.prototype._applyShowHovers = function (enabled) {
    var next = enabled === true ? 'true' : 'false';
    var targets = this._layoutTargets();
    for (var i = 0; i < targets.length; i++) {
      targets[i].setAttribute('data-show-hovers', next);
    }
  };

  OmniUI.prototype._applyFxRack = function (open) {
    var isOpen = open !== false;
    if (this.refs.fxRack) this.refs.fxRack.hidden = !isOpen;
  };

  OmniUI.prototype._applyContextVisibility = function () {
    var mode = this.store.get('playMode') || 'chords';
    var groups = this.root.querySelectorAll('[data-context]');
    for (var i = 0; i < groups.length; i++) {
      var group = groups[i];
      var key = group.getAttribute('data-context');
      var visible = key === 'chords' ? mode === 'chords' : mode !== 'chords';
      group.hidden = !visible;
    }
  };

  OmniUI.prototype._updateBpmDisplay = function () {
    var bpm = Number(this.store.get('tempo')) || 112;
    var label = Math.round(bpm) + ' BPM';
    if (this.refs.bpmDisplay) this.refs.bpmDisplay.textContent = label;
    if (this.refs.hudBpm) this.refs.hudBpm.textContent = label;
    if (this.refs.realHudBpm) this.refs.realHudBpm.textContent = label;
    if (this.root && typeof this.root.querySelectorAll === 'function') {
      var readouts = this.root.querySelectorAll('[data-bpm-readout]');
      for (var i = 0; i < readouts.length; i++) readouts[i].textContent = label;
    }
  };

  OmniUI.prototype._handlePowerChange = function (power) {
    if (this.refs.chassis) this.refs.chassis.classList.toggle('is-powered', power);
    this.root.classList.toggle('is-powered', power);
    if (power) this._startLoop();
    else this._stopLoop(true);
  };

  OmniUI.prototype._detectFileProtocol = function () {
    if (!this.refs.fileNotice) return;
    var isFile = typeof window !== 'undefined' && window.location &&
      window.location.protocol === 'file:';
    this.refs.fileNotice.hidden = !isFile;
  };

  OmniUI.prototype._initializeState = function () {
    this._applyTheme(this.store.get('theme'));
    this._applyUiLayout(this.store.get('uiLayout'));
    this._applyStudioBar(this.store.get('studioBarOpen'));
    this._applyShowHovers(this.store.get('showHovers'));
    this._applyFxRack(this.store.get('fxRackOpen'));
    this._applyContextVisibility();
    this._refreshMatrix();
    this._syncAllControls();
    this._syncRhythmBank();
    this._updateAllKnobFills();
    this._updateBpmDisplay();
    this._updatePrimaryDisplay();
    this._detectFileProtocol();
    this._syncLeds();
    this._handlePowerChange(this.store.get('power') === true);
  };

  // === Chord Memory ===========================================================

  OmniUI.prototype.setChordMemory = function (sequencer) {
    if (!sequencer) return;
    if (this._unsubscribeChordMemory) {
      this._unsubscribeChordMemory();
      this._unsubscribeChordMemory = null;
    }
    this.chordMemory = sequencer;
    this._bindChordMemory();
    if (this.blenderUI && typeof this.blenderUI.setChordMemory === 'function') {
      this.blenderUI.setChordMemory(sequencer);
    }
  };

  OmniUI.prototype._bindChordMemory = function () {
    var self = this;
    if (!this.chordMemory) return;
    if (typeof this.chordMemory.subscribe === 'function') {
      this._unsubscribeChordMemory = this.chordMemory.subscribe(function (snapshot) {
        self._onChordMemorySnapshot(snapshot);
      });
    }
    if (typeof this.chordMemory.getSnapshot === 'function') {
      this._onChordMemorySnapshot(this.chordMemory.getSnapshot());
    } else if (typeof this.chordMemory.getStatusText === 'function') {
      this._onChordMemorySnapshot({
        state: this.chordMemory.getState(),
        statusText: this.chordMemory.getStatusText(),
      });
    }
  };

  OmniUI.prototype._onChordMemorySnapshot = function (snapshot) {
    if (!snapshot) return;
    var state = snapshot.state || 'idle';
    var statusText = snapshot.statusText || 'IDLE [00]';
    if (this.refs.chordMemoryDisplay) this.refs.chordMemoryDisplay.textContent = statusText;
    if (this.refs.hudMemory) this.refs.hudMemory.textContent = statusText;
    if (this.refs.realHudMemory) this.refs.realHudMemory.textContent = statusText;

    var mobileMemoryDisplays = this.root.querySelectorAll('[data-memory-display]');
    for (var m = 0; m < mobileMemoryDisplays.length; m++) {
      mobileMemoryDisplays[m].textContent = statusText;
    }
    var recBtns = this.root.querySelectorAll('[data-action="chord-memory-rec"]');
    for (var i = 0; i < recBtns.length; i++) {
      var recActive = state === 'recording';
      recBtns[i].setAttribute('aria-pressed', recActive ? 'true' : 'false');
      recBtns[i].classList.toggle('is-active', recActive);
    }
    var playBtns = this.root.querySelectorAll('[data-action="chord-memory-play"]');
    for (var j = 0; j < playBtns.length; j++) {
      var playActive = state === 'playing';
      playBtns[j].setAttribute('aria-pressed', playActive ? 'true' : 'false');
      playBtns[j].classList.toggle('is-active', playActive);
    }
    if (this.refs.ledChordMemory) {
      this.refs.ledChordMemory.classList.toggle('is-on', state !== 'idle');
    }
  };

  OmniUI.prototype._handleChordMemoryAction = function (action) {
    if (action === 'play' && !this.store.get('power')) return;
    if (!this.chordMemory) {
      this._invoke('onChordMemoryAction', action);
      return;
    }
    var result;
    if (action === 'rec' && typeof this.chordMemory.toggleRecord === 'function') {
      result = this.chordMemory.toggleRecord();
    } else if (action === 'play' && typeof this.chordMemory.togglePlay === 'function') {
      result = this.chordMemory.togglePlay();
    } else if (action === 'step' && typeof this.chordMemory.advanceStep === 'function') {
      result = this.chordMemory.advanceStep();
      if (result) this._invoke('onChordMemoryStep', result);
    } else if (action === 'clear' && typeof this.chordMemory.clear === 'function') {
      result = this.chordMemory.clear();
    }
    this._syncLeds();
    return result;
  };

  // === Grabación WAV ==========================================================

  OmniUI.prototype._handleRecToggle = function () {
    if (this._destroyed) return;
    var hasCallback = typeof this.callbacks.onRecToggle === 'function';
    this._invoke('onRecToggle');
    if (!hasCallback) this.setRecording(!this._recording);
  };

  OmniUI.prototype._updateRecTimerDisplay = function () {
    if (!this.refs.recTimer) return;
    var elapsed = this._recElapsed;
    if (this._recording) {
      elapsed = Math.max(0, (Date.now() - this._recStartTs) / 1000);
      this._recElapsed = elapsed;
    }
    this.refs.recTimer.textContent = formatTime(elapsed);
  };

  OmniUI.prototype._startRecTimer = function () {
    var self = this;
    if (this._recTimerId !== null) return;
    this._recTimerId = setInterval(function () {
      if (!self._recording) return;
      self._recElapsed = Math.max(0, (Date.now() - self._recStartTs) / 1000);
      self._updateRecTimerDisplay();
    }, 250);
  };

  OmniUI.prototype._stopRecTimer = function () {
    if (this._recTimerId !== null) {
      clearInterval(this._recTimerId);
      this._recTimerId = null;
    }
  };

  OmniUI.prototype.setRecording = function (active, elapsedSec) {
    if (this._destroyed) return;
    var isActive = !!active;
    var hasElapsed = isFiniteNumber(elapsedSec) && elapsedSec >= 0;
    if (isActive) {
      if (!this._recording) {
        this._recElapsed = hasElapsed ? elapsedSec : 0;
        this._recStartTs = Date.now() - this._recElapsed * 1000;
      } else if (hasElapsed) {
        this._recElapsed = elapsedSec;
        this._recStartTs = Date.now() - this._recElapsed * 1000;
      }
      this._recording = true;
      this._startRecTimer();
    } else {
      this._stopRecTimer();
      this._recording = false;
      if (hasElapsed) this._recElapsed = elapsedSec;
    }
    if (this.refs.recBtn) {
      this.refs.recBtn.setAttribute('aria-pressed', this._recording ? 'true' : 'false');
      if (this.refs.recLabel) this.refs.recLabel.textContent = this._recording ? 'STOP REC' : 'REC WAV';
    }
    this._updateRecTimerDisplay();
    this._syncLeds();
  };

  OmniUI.prototype.setRecElapsed = function (seconds) {
    if (!isFiniteNumber(seconds) || seconds < 0) return;
    this._recElapsed = seconds;
    if (this._recording) this._recStartTs = Date.now() - seconds * 1000;
    this._updateRecTimerDisplay();
  };

  OmniUI.prototype.isRecording = function () {
    return this._recording;
  };

  // === Etapa neuronal, MIDI y destrucción =====================================

  OmniUI.prototype.setNeuralMode = function (mode) {
    var normalized = typeof mode === 'string' ? mode.toLowerCase() : '';
    var isAnalog = normalized.indexOf('analog') !== -1 || normalized.indexOf('fallback') !== -1;
    var label = isAnalog ? 'ANALOG' : 'GRU';
    if (this.refs.neuralBadge) {
      this.refs.neuralBadge.textContent = label;
      this.refs.neuralBadge.classList.toggle('is-analog', isAnalog);
    }
    if (this.refs.hudNeuralBadge) {
      this.refs.hudNeuralBadge.textContent = label;
      this.refs.hudNeuralBadge.classList.toggle('is-analog', isAnalog);
    }
  };

  OmniUI.prototype.setMidiStatus = function (label, connected) {
    var el = this.refs.midiStatus;
    var text = label === undefined || label === null || label === '' ? '—' : String(label);
    var isConnected = connected === undefined ? text !== '—' : !!connected;
    if (this.refs.hudMidiDot) {
      this.refs.hudMidiDot.classList.toggle('is-connected', isConnected);
      this.refs.hudMidiDot.title = 'MIDI: ' + text;
    }
    if (!el) return;
    var led = this.refs.midiLed || el.querySelector('.status-led');
    clearNode(el);
    if (led) {
      el.appendChild(led);
      el.appendChild(document.createTextNode(' '));
    }
    el.appendChild(document.createTextNode('MIDI: ' + text));
    el.classList.toggle('is-connected', isConnected);
  };

  OmniUI.prototype.destroy = function () {
    this._destroyed = true;
    if (this._knobInstances && this._knobInstances.length) {
      for (var k = 0; k < this._knobInstances.length; k++) {
        if (this._knobInstances[k] && typeof this._knobInstances[k].destroy === 'function') {
          try { this._knobInstances[k].destroy(); } catch (err) { /* noop */ }
        }
      }
      this._knobInstances = [];
    }
    if (this.melodicKeyboard && typeof this.melodicKeyboard.destroy === 'function') {
      this.melodicKeyboard.destroy();
      this.melodicKeyboard = null;
    }
    if (this.blenderUI && typeof this.blenderUI.destroy === 'function') {
      this.blenderUI.destroy();
      this.blenderUI = null;
    }
    this._stopLoop(true);
    this._stopRecTimer();
    if (this._muteFlashTimer) {
      clearTimeout(this._muteFlashTimer);
      this._muteFlashTimer = null;
    }
    for (var b = 0; b < this._bandTimers.length; b++) clearTimeout(this._bandTimers[b]);
    this._bandTimers = [];
    for (var i = 0; i < this._strumBands.length; i++) {
      if (this._strumBands[i].__omniTimer) clearTimeout(this._strumBands[i].__omniTimer);
      this._strumBands[i].__omniTimer = null;
    }
    for (var u = 0; u < this._unsubscribers.length; u++) {
      if (typeof this._unsubscribers[u] === 'function') this._unsubscribers[u]();
    }
    this._unsubscribers = [];
    if (this._unsubscribeChordMemory) {
      this._unsubscribeChordMemory();
      this._unsubscribeChordMemory = null;
    }
    for (var c = 0; c < this._cleanups.length; c++) {
      if (typeof this._cleanups[c] === 'function') this._cleanups[c]();
    }
    this._cleanups = [];
    this._matrixMidiHoldCount = Object.create(null);
    if (typeof window !== 'undefined' && window.__omniUI === this) {
      window.__omniUI = null;
    }
  };

  OmniUI._autoInit = function () {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    if (window.__omniUI) return window.__omniUI;
    if (window.__omniApp) return window.__omniApp.ui || null;
    if (typeof window.OmniApp === 'function') return null;
    if (!document.getElementById('chord-matrix')) return null;
    if (!window.OmniState && !window.__omniStore) return null;
    try {
      return new OmniUI();
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniUI] Error de auto-inicialización:', err);
      }
      return null;
    }
  };

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading' || document.readyState === 'interactive') {
      document.addEventListener('DOMContentLoaded', function () { OmniUI._autoInit(); }, { once: true });
    } else if (!window.__omniApp && !window.__omniUI && typeof window.OmniApp !== 'function') {
      OmniUI._autoInit();
    }
  }

  OmniUI.ROWS = ROWS;
  OmniUI.QWERTY_HINTS = QWERTY_HINTS;
  OmniUI.QUALITY_ROWS = QUALITY_ROWS;
  OmniUI.BAND_COUNT = BAND_COUNT;
  OmniUI.STRUM_HINTS = STRUM_HINTS;
  OmniUI.MATRIX_COUNT = MATRIX_COUNT;
  OmniUI.VU_SEGMENTS = VU_SEGMENTS;
  OmniUI.BAND_TRAIL_MS = BAND_TRAIL_MS;
  OmniUI.formatTime = formatTime;
  OmniUI.formatChordName = formatChordName;
  OmniUI.create = function (options) { return new OmniUI(options); };
  OmniUI.init = function (options) {
    if (typeof window !== 'undefined' && window.__omniUI) {
      if (!options) return window.__omniUI;
      window.__omniUI.destroy();
    }
    if (options) return new OmniUI(options);
    return OmniUI._autoInit() || new OmniUI();
  };

  return OmniUI;
});