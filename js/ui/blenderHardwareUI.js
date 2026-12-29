/*!
 * OM-84 Studio — Controlador de Hardware 3D Fotorrealista (T14.4)
 *
 * Renderiza y opera los assets generados por Blender 5.3.1 (assets/ui/):
 *   - Placa base 2400x1320 (om84-ivory-base.webp / om84-grey-base.webp)
 *   - Atlas de 106 sprites (om84-ivory-sprites.webp / om84-grey-sprites.webp)
 *   - 36 teclas diagonales con combinaciones simultáneas OM-84 (C+Cm=Cdim, C+Cm+C7=Caug)
 *   - 12 botones izquierdos (colorways BR/RB, banco+5 ritmos duales, autobass,
 *     Chord Memory dual off/on + delete con pulsación larga 650 ms / Shift+clic -> clearAll)
 *   - 6 perillas físicas (4 simples + 2 dobles concéntricas = 8 sliders accesibles)
 *   - 2 LEDs rubí (LED_POWER, LED_MEMORY con pulso en grabación)
 *   - 12 zonas SonicStrings (banda 0 abajo -> banda 11 arriba, glissando multi-touch,
 *     sin foley mecánico) + pad metálico STRUM_MUTE
 *
 * VST3-Ready: CERO manipulación de Web Audio / AudioNode.
 * Solo lee/escribe en ParameterStore y emite callbacks de alto nivel.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniBlenderUI = BlenderHardwareUI
 *   - Node.js:   module.exports = BlenderHardwareUI
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniBlenderUI = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ROWS = Object.freeze([
    Object.freeze({ key: 'maj', quality: 'major', label: 'MAJ' }),
    Object.freeze({ key: 'min', quality: 'minor', label: 'MIN' }),
    Object.freeze({ key: 'seventh', quality: '7th', label: '7TH' }),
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

  var QUALITY_ROWS = Object.freeze({
    major: ['maj'],
    minor: ['min'],
    '7th': ['seventh'],
    maj7: ['maj', 'seventh'],
    min7: ['min', 'seventh'],
    dim: ['maj', 'min'],
    aug: ['maj', 'min', 'seventh'],
  });

  var STRUM_HINTS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=']);
  var BAND_COUNT = 12;
  var BAND_TRAIL_MS = 160;
  var LONG_PRESS_CLEAR_MS = 650;
  var DRAG_RANGE_PX = 180;
  var FINE_FACTOR = 0.2;
  var WHEEL_RATIO = 0.02;

  var KNOB_LABELS = Object.freeze({
    masterVolume: 'MASTER VOL',
    harpVolume: 'HARP VOL',
    voiceBlend: 'VOICE 1/2',
    harpSustain: 'HARP SUSTAIN',
    soloVolume: 'KEYBOARD VOL',
    chordVolume: 'CHORD VOL',
    tempo: 'TEMPO',
    rhythmVolume: 'RHYTHM VOL',
  });

  var TRACKED_PARAMS = Object.freeze([
    'power', 'theme', 'playMode', 'soloLayout', 'soloScale', 'soloRoot',
    'octaveShift', 'showQwerty', 'showHovers', 'melodicMatrixRole',
    'memory', 'autoBass', 'chordModifier',
    'rhythmStyle', 'rhythmPlaying', 'synchroStart', 'rhythmBank',
    'chordMemoryMode', 'chordMemoryRepeat', 'buttonColorway',
    'masterVolume', 'harpVolume', 'voiceBlend', 'harpSustain',
    'soloVolume', 'chordVolume', 'tempo', 'rhythmVolume',
  ]);

  // === Utilidades =============================================================

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
  }

  function formatKnobValue(paramId, value) {
    if (!isFiniteNumber(value)) return '--';
    if (paramId === 'tempo') return Math.round(value) + ' BPM';
    if (paramId === 'harpSustain') {
      var rounded = (Math.round(value * 100) / 100).toFixed(2);
      if (rounded.slice(-1) === '0') rounded = rounded.slice(0, -1);
      return rounded + ' s';
    }
    if (paramId === 'voiceBlend') {
      // synthEngine: voiceBlend = 0 -> 100% Voice 1 (cos(0)), voiceBlend = 1 -> 100% Voice 2 (sin(pi/2)).
      var v2 = Math.round(value * 100);
      var v1 = 100 - v2;
      return 'V1 ' + v1 + '% / V2 ' + v2 + '%';
    }
    return Math.round(value * 100) + '%';
  }

  function computeSpriteCss(rect, sheetW, sheetH) {
    if (!rect || !sheetW || !sheetH || !rect.w || !rect.h) {
      return { backgroundSize: '100% 100%', backgroundPosition: '0% 0%' };
    }
    var sizeX = ((sheetW / rect.w) * 100).toFixed(4) + '%';
    var sizeY = ((sheetH / rect.h) * 100).toFixed(4) + '%';
    var denomX = sheetW - rect.w;
    var denomY = sheetH - rect.h;
    var posX = denomX > 0 ? ((rect.x / denomX) * 100).toFixed(4) + '%' : '0%';
    var posY = denomY > 0 ? ((rect.y / denomY) * 100).toFixed(4) + '%' : '0%';
    return {
      backgroundSize: sizeX + ' ' + sizeY,
      backgroundPosition: posX + ' ' + posY,
    };
  }

  function applyBoxPercent(el, box) {
    if (!el || !el.style || !box) return;
    el.style.left = box.x + '%';
    el.style.top = box.y + '%';
    el.style.width = box.w + '%';
    el.style.height = box.h + '%';
  }

  function resolveSchema(store, paramId) {
    var map = null;
    if (store && store.PARAM_SCHEMA) map = store.PARAM_SCHEMA;
    if (!map && typeof globalThis !== 'undefined' && globalThis.OmniState && globalThis.OmniState.PARAM_SCHEMA) {
      map = globalThis.OmniState.PARAM_SCHEMA;
    }
    if (!map && typeof window !== 'undefined' && window.OmniState && window.OmniState.PARAM_SCHEMA) {
      map = window.OmniState.PARAM_SCHEMA;
    }
    if (!map && typeof require === 'function') {
      try {
        var mod = require('../state/parameterStore.js');
        if (mod && mod.PARAM_SCHEMA) map = mod.PARAM_SCHEMA;
      } catch (err) {
        map = null;
      }
    }
    return map ? map[paramId] : null;
  }

  function resolveLayout(layout) {
    if (layout && layout.chordButtons && layout.spriteRects) return layout;
    if (typeof globalThis !== 'undefined' && globalThis.OmniBlenderLayout) {
      return globalThis.OmniBlenderLayout;
    }
    if (typeof window !== 'undefined' && window.OmniBlenderLayout) {
      return window.OmniBlenderLayout;
    }
    if (typeof require === 'function') {
      try {
        return require('../../assets/ui/om84Layout.js');
      } catch (err) {
        return null;
      }
    }
    return null;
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

  function makeEl(tag, className) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }

  // === Constructor ============================================================

  /**
   * @param {Object} options { stage, store, layout, theory, chordMemory, callbacks }
   */
  function BlenderHardwareUI(options) {
    if (!(this instanceof BlenderHardwareUI)) return new BlenderHardwareUI(options);
    options = options || {};
    if (typeof document === 'undefined') {
      throw new Error('OmniBlenderUI: requiere entorno DOM');
    }

    this.stage = options.stage || document.getElementById('om84-stage-3d');
    if (!this.stage) throw new Error('OmniBlenderUI: no se encontró #om84-stage-3d');
    this.store = options.store;
    if (!this.store || typeof this.store.get !== 'function') {
      throw new Error('OmniBlenderUI: ParameterStore requerido');
    }
    this.layout = resolveLayout(options.layout);
    if (!this.layout) throw new Error('OmniBlenderUI: OmniBlenderLayout no disponible');
    this.theory = resolveTheory(options.theory);
    this.chordMemory = options.chordMemory || null;
    this.callbacks = options.callbacks && typeof options.callbacks === 'object'
      ? options.callbacks
      : {};

    this._destroyed = false;
    this._cleanups = [];
    this._unsubscribers = [];
    this._timers = [];
    this._bandTimers = [];
    this._unsubscribeCm = null;
    this._cmState = this.chordMemory && typeof this.chordMemory.getState === 'function'
      ? this.chordMemory.getState() : 'idle';

    this._chordBtns = [];
    this._leftBtnMap = Object.create(null);
    this._knobSliders = [];
    this._knobCapEls = [];
    this._knobPlanes = [];
    this._ledEls = Object.create(null);
    this._strumZones = [];
    this._muteEl = null;
    this._muteTimer = null;
    this._strumStripEl = null;
    this._strumPointers = typeof Map === 'function' ? new Map() : null;
    this._strumRect = null;

    this._rootRows = Object.create(null);
    this._shiftLatchedRoot = null;
    this._activeChord = null;
    this._activeNote = null;
    this._pressedLeft = Object.create(null);
    this._delLongTimer = null;
    this._delLongFired = false;
    this._tooltipTimer = null;

    this._viewport = this.stage.querySelector('#om84-hw-viewport') || this.stage;
    this._baseImg = this.stage.querySelector('#om84-hw-base');
    this._controlsRoot = this.stage.querySelector('#om84-hw-controls') || this._viewport;
    this._tooltipEl = this.stage.querySelector('#om84-hw-tooltip');

    this._buildAll();
    this._bindStore();
    this._bindChordMemory();
    this.syncAll();
  }

  BlenderHardwareUI.prototype._invoke = function (name) {
    var fn = this.callbacks[name];
    if (typeof fn !== 'function') return undefined;
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      return fn.apply(null, args);
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniBlenderUI] Error en callback ' + name + ':', err);
      }
      return undefined;
    }
  };

  BlenderHardwareUI.prototype._currentThemeAssets = function () {
    var theme = this.store.get('theme') === 'grey' ? 'grey' : 'ivory';
    return (this.layout.assets && this.layout.assets[theme]) || {
      base: 'assets/ui/om84-' + theme + '-base.webp',
      sprites: 'assets/ui/om84-' + theme + '-sprites.webp',
      sheetWidth: 1536,
      sheetHeight: 372,
    };
  };

  BlenderHardwareUI.prototype._applySprite = function (el, spriteKey) {
    if (!el || !el.style) return;
    var rect = this.layout.spriteRects && this.layout.spriteRects[spriteKey];
    if (!rect) return;
    el.setAttribute('data-sprite', spriteKey);

    // Fase 15: om84-*-base.webp usa la placa continua de 96 samples (UP + blue-red).
    // Dejar transparentes los botones en reposo evita parches rectangulares; solo se pinta
    // el sprite difuminado al presionar (_DOWN) o cuando el colorway cambia a red-blue (_RB_).
    var isDefaultUp = (spriteKey.slice(-3) === '_UP' && spriteKey.indexOf('_RB_') === -1);
    if (isDefaultUp && el.classList && el.classList.contains('hw-btn')) {
      el.style.backgroundImage = '';
      el.style.backgroundSize = '';
      el.style.backgroundPosition = '';
      return;
    }

    var assets = this._currentThemeAssets();
    var css = computeSpriteCss(rect, assets.sheetWidth, assets.sheetHeight);
    el.style.backgroundImage = 'url("' + assets.sprites + '")';
    el.style.backgroundRepeat = 'no-repeat';
    el.style.backgroundSize = css.backgroundSize;
    el.style.backgroundPosition = css.backgroundPosition;
  };

  BlenderHardwareUI.prototype._buildAll = function () {
    while (this._controlsRoot.firstChild) {
      this._controlsRoot.removeChild(this._controlsRoot.firstChild);
    }
    this._buildChordButtons();
    this._buildLeftButtons();
    this._buildKnobs();
    this._buildLeds();
    this._buildStrumplate();
  };

  function applyCapBoxRelative(capEl, outerBox, capBox) {
    if (!capEl || !capEl.style || !outerBox || !capBox || !outerBox.w || !outerBox.h) return;
    var rx = ((capBox.x - outerBox.x) / outerBox.w) * 100;
    var ry = ((capBox.y - outerBox.y) / outerBox.h) * 100;
    var rw = (capBox.w / outerBox.w) * 100;
    var rh = (capBox.h / outerBox.h) * 100;
    capEl.style.left = rx.toFixed(2) + '%';
    capEl.style.top = ry.toFixed(2) + '%';
    capEl.style.width = rw.toFixed(2) + '%';
    capEl.style.height = rh.toFixed(2) + '%';
  }

  function applyQuadClip(el, box, quad) {
    if (!el || !el.style || !box || !Array.isArray(quad) || quad.length !== 4 || !box.w || !box.h) return;
    var pts = [];
    for (var i = 0; i < 4; i++) {
      var px = ((quad[i][0] - box.x) / box.w) * 100;
      var py = ((quad[i][1] - box.y) / box.h) * 100;
      pts.push(px.toFixed(2) + '% ' + py.toFixed(2) + '%');
    }
    el.style.clipPath = 'polygon(' + pts.join(', ') + ')';
  }

  // === 36 Teclas Diagonales ===================================================

  BlenderHardwareUI.prototype._buildChordButtons = function () {
    var list = this.layout.chordButtons || [];
    this._chordBtns = [];
    for (var i = 0; i < list.length; i++) {
      var def = list[i];
      var btn = makeEl('button', 'hw-btn hw-chord-btn');
      btn.type = 'button';
      btn.setAttribute('data-hw-name', def.name);
      btn.setAttribute('data-index', String(def.index));
      btn.setAttribute('data-row', String(def.row));
      btn.setAttribute('data-col', String(def.col));
      btn.setAttribute('data-row-key', def.rowKey);
      btn.setAttribute('data-root', def.root);
      btn.setAttribute('aria-pressed', 'false');
      applyBoxPercent(btn, def.box);

      var cap = makeEl('span', 'hw-btn-cap');
      cap.setAttribute('aria-hidden', 'true');
      applyCapBoxRelative(cap, def.box, def.capBox || def.box);
      btn.appendChild(cap);

      var hint = makeEl('span', 'hw-qwerty-hint');
      btn.appendChild(hint);
      btn.__hwDef = def;
      btn.__hwCap = cap;
      btn.__hwHint = hint;
      btn.__hwPressed = false;
      btn.__hwPointerId = null;

      this._applySprite(btn, def.name + '_UP');
      this._bindChordButton(btn);
      this._controlsRoot.appendChild(btn);
      this._chordBtns.push(btn);
    }
  };

  BlenderHardwareUI.prototype._bindChordButton = function (btn) {
    var self = this;

    var onPointerDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      if (btn.__hwPressed) return;
      if (typeof btn.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { btn.setPointerCapture(event.pointerId); } catch (err) { /* noop */ }
      }
      self._pressChordButton(btn, event);
    };

    var onPointerUp = function (event) {
      if (self._destroyed) {
        btn.__hwPressed = false;
        btn.__hwPointerId = null;
        return;
      }
      self._releaseChordButton(btn, event);
    };

    var onKeyDown = function (event) {
      if (self._destroyed) return;
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if (event.repeat) return;
      event.preventDefault();
      if (btn.__hwPressed) return;
      self._pressChordButton(btn, event);
    };

    var onKeyUp = function (event) {
      if (self._destroyed) {
        btn.__hwPressed = false;
        btn.__hwPointerId = null;
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (btn.__hwPressed) self._releaseChordButton(btn, event);
    };

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointerup', onPointerUp);
    btn.addEventListener('pointercancel', onPointerUp);
    btn.addEventListener('lostpointercapture', onPointerUp);
    btn.addEventListener('keydown', onKeyDown);
    btn.addEventListener('keyup', onKeyUp);

    this._cleanups.push(function () {
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('pointerup', onPointerUp);
      btn.removeEventListener('pointercancel', onPointerUp);
      btn.removeEventListener('lostpointercapture', onPointerUp);
      btn.removeEventListener('keydown', onKeyDown);
      btn.removeEventListener('keyup', onKeyUp);
    });
  };

  BlenderHardwareUI.prototype._computeChordQuality = function (pressedRows, fallbackQuality) {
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

  BlenderHardwareUI.prototype._rootRowList = function (root) {
    if (!this._rootRows[root]) this._rootRows[root] = [];
    return this._rootRows[root];
  };

  BlenderHardwareUI.prototype._shouldLatchChord = function () {
    if (this.store.get('memory') === true) return true;
    return this.store.get('autoBass') !== false && this.store.get('rhythmPlaying') === true;
  };

  BlenderHardwareUI.prototype._matrixActsAsChords = function () {
    var mode = this.store.get('playMode') || 'chords';
    if (mode === 'chords') return true;
    return (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
  };

  BlenderHardwareUI.prototype._pressChordButton = function (btn, event) {
    if (this._destroyed) return;
    var mode = this.store.get('playMode') || 'chords';
    var actAsChords = this._matrixActsAsChords();
    var powered = this.store.get('power') === true;
    var def = btn.__hwDef;
    btn.__hwPressed = true;
    btn.__hwPointerId = event && event.pointerId !== undefined ? event.pointerId : null;
    btn.__hwMode = actAsChords ? 'chords' : mode;
    btn.classList.add('is-pressing');

    this._invoke('onMatrixKeyDown', {
      source: 'matrix',
      index: def.index,
      mode: btn.__hwMode,
      row: String(def.row),
      col: String(def.col),
      root: def.root,
      pointerId: btn.__hwPointerId,
    });

    // Con POWER OFF: la tecla se hunde físicamente y suena el foley mecánico,
    // pero no enclava acordes fantasma ni dispara notas/Chord Memory.
    if (!powered) {
      btn.setAttribute('aria-pressed', 'true');
      this._applySprite(btn, def.name + '_DOWN');
      return;
    }

    if (actAsChords) {
      var root = def.root;
      var rowDef = ROWS[def.row] || ROWS[0];
      var isShiftClick = Boolean(event && event.shiftKey && event.type === 'pointerdown');
      var isMemory = this._shouldLatchChord();
      var sameRootActive = this._activeChord && this._activeChord.root === root;
      var releasedShiftRoot = null;

      if (!sameRootActive && (!isShiftClick || !sameRootActive)) {
        var existingKeys = Object.keys(this._rootRows);
        for (var rk = 0; rk < existingKeys.length; rk++) {
          if (existingKeys[rk] !== root) delete this._rootRows[existingKeys[rk]];
        }
        if (this._shiftLatchedRoot && this._shiftLatchedRoot !== root) {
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
          btn.__hwShiftLatched = true;
        } else {
          btn.__hwShiftLatched = false;
        }
      } else {
        rows = this._rootRowList(root);
        if (rows.indexOf(rowDef.key) === -1) rows.push(rowDef.key);
        btn.__hwShiftLatched = false;
      }

      var quality = this._computeChordQuality(rows, rowDef.quality);
      this._activeChord = { root: root, quality: quality };
      this._activeNote = null;
      this._paintChordButtons(root, rows);

      // En el OM-84 3D real, durante REC el usuario selecciona el acorde (lo escucha)
      // y pulsa el botón ovalado `enter` para grabarlo sin duplicaciones accidentales.
      this._invoke('onChordPress', root, quality, {
        source: 'matrix',
        row: rowDef.key,
        rows: rows.slice(),
        index: def.index,
        pointerId: btn.__hwPointerId,
      });
      if (releasedShiftRoot) {
        this._invoke('onChordRelease', releasedShiftRoot, {
          source: 'matrix',
          reason: 'shift-replace',
        });
      }
      return;
    }

    var midi = Number(btn.getAttribute('data-midi'));
    if (!isFiniteNumber(midi)) {
      btn.__hwPressed = false;
      btn.__hwPointerId = null;
      return;
    }
    var note = btn.getAttribute('data-note') || '';
    var velocity = 0.86;
    this._activeNote = { midi: midi, note: note, index: def.index };
    this._activeChord = null;
    btn.classList.add('is-active');
    btn.setAttribute('aria-pressed', 'true');
    this._applySprite(btn, def.name + '_DOWN');
    this._invoke('onSoloNoteOn', midi, velocity, {
      source: 'matrix',
      mode: mode,
      note: note,
      index: def.index,
      velocity: velocity,
      pointerId: btn.__hwPointerId,
    });
  };

  BlenderHardwareUI.prototype._releaseChordButton = function (btn, event) {
    if (this._destroyed || !btn.__hwPressed) return;
    btn.__hwPressed = false;
    btn.classList.remove('is-pressing');
    var pointerId = btn.__hwPointerId;
    btn.__hwPointerId = null;
    if (typeof btn.releasePointerCapture === 'function' &&
        pointerId !== null && event && event.pointerId === pointerId) {
      try { btn.releasePointerCapture(pointerId); } catch (err) { /* noop */ }
    }

    var def = btn.__hwDef;
    var mode = btn.__hwMode || 'chords';
    var powered = this.store.get('power') === true;
    var isMemoryChord = powered && mode === 'chords' && this._shouldLatchChord();

    this._invoke('onMatrixKeyUp', {
      source: 'matrix',
      index: def.index,
      mode: mode,
      row: String(def.row),
      col: String(def.col),
      pointerId: pointerId,
      latched: isMemoryChord,
    });

    if (!powered) {
      btn.classList.remove('is-active');
      btn.setAttribute('aria-pressed', 'false');
      this._applySprite(btn, def.name + '_UP');
      return;
    }

    if (mode === 'chords') {
      var root = def.root;
      var rowDef = ROWS[def.row] || ROWS[0];
      if (isMemoryChord) {
        var memRows = this._rootRows[root] || [];
        if (memRows.length > 0) {
          this._paintChordButtons(root, memRows);
          this._invoke('onChordRelease', root, {
            source: 'matrix',
            row: rowDef.key,
            index: def.index,
            pointerId: pointerId,
          });
          return;
        }
      }
      if (btn.__hwShiftLatched && this._shiftLatchedRoot === root) {
        btn.__hwShiftLatched = false;
        var latchedRows = this._rootRows[root] || [];
        if (latchedRows.length > 0) {
          this._paintChordButtons(root, latchedRows);
          return;
        }
      }

      var rows = this._rootRows[root] || [];
      var pos = rows.indexOf(rowDef.key);
      if (pos !== -1) rows.splice(pos, 1);

      if (rows.length > 0) {
        var nextQuality = this._computeChordQuality(rows, rowDef.quality);
        this._activeChord = { root: root, quality: nextQuality };
        this._paintChordButtons(root, rows);
        this._invoke('onChordPress', root, nextQuality, {
          source: 'matrix',
          row: rowDef.key,
          rows: rows.slice(),
          index: def.index,
          pointerId: pointerId,
          update: true,
        });
      } else {
        delete this._rootRows[root];
        if (this._shiftLatchedRoot === root) this._shiftLatchedRoot = null;
        if (this._activeChord && this._activeChord.root === root) {
          this._paintChordButtons(root, []);
          this._activeChord = null;
        } else {
          for (var i = 0; i < this._chordBtns.length; i++) {
            var b = this._chordBtns[i];
            if (b.__hwDef.root === root) {
              b.classList.remove('is-active');
              b.setAttribute('aria-pressed', 'false');
              this._applySprite(b, b.__hwDef.name + '_UP');
            }
          }
        }
        this._invoke('onChordRelease', root, {
          source: 'matrix',
          row: rowDef.key,
          index: def.index,
          pointerId: pointerId,
        });
      }
      return;
    }

    var midi = Number(btn.getAttribute('data-midi'));
    var note = btn.getAttribute('data-note') || '';
    btn.classList.remove('is-active');
    btn.setAttribute('aria-pressed', 'false');
    this._applySprite(btn, def.name + '_UP');
    if (this._activeNote && this._activeNote.midi === midi) this._activeNote = null;
    if (isFiniteNumber(midi)) {
      this._invoke('onSoloNoteOff', midi, {
        source: 'matrix',
        mode: mode,
        note: note,
        index: def.index,
        pointerId: pointerId,
      });
    }
  };

  BlenderHardwareUI.prototype._paintChordButtons = function (root, activeRows) {
    var rows = Array.isArray(activeRows) ? activeRows : [];
    for (var i = 0; i < this._chordBtns.length; i++) {
      var btn = this._chordBtns[i];
      var def = btn.__hwDef;
      var active = def.root === root && rows.indexOf(def.rowKey) !== -1;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      this._applySprite(btn, def.name + (active ? '_DOWN' : '_UP'));
    }
  };

  // === 12 Botones Izquierdos ==================================================

  BlenderHardwareUI.prototype._buildLeftButtons = function () {
    var list = this.layout.leftButtons || [];
    this._leftBtnMap = Object.create(null);

    for (var i = 0; i < list.length; i++) {
      var def = list[i];
      var btn = makeEl('button', 'hw-btn hw-left-btn' + (def.shape === 'pill' ? ' is-pill' : ''));
      btn.type = 'button';
      btn.setAttribute('data-hw-name', def.name);
      btn.setAttribute('aria-pressed', 'false');
      applyBoxPercent(btn, def.box);
      var cap = makeEl('span', 'hw-btn-cap' + (def.shape === 'pill' ? ' is-pill' : ''));
      cap.setAttribute('aria-hidden', 'true');
      applyCapBoxRelative(cap, def.box, def.capBox || def.box);
      btn.appendChild(cap);
      btn.__hwDef = def;
      btn.__hwCap = cap;

      this._bindLeftButton(btn, def);
      this._controlsRoot.appendChild(btn);
      this._leftBtnMap[def.name] = btn;
    }
  };

  BlenderHardwareUI.prototype._leftSpriteKey = function (name, isDown) {
    var suffix = isDown ? 'DOWN' : 'UP';
    if (name === 'BTN_RHYTHM_BANK' || name === 'BTN_MEM_POWER') {
      var cw = this.store.get('buttonColorway') === 'red-blue' ? 'RB' : 'BR';
      return name + '_' + cw + '_' + suffix;
    }
    return name + '_' + suffix;
  };

  BlenderHardwareUI.prototype._bindLeftButton = function (btn, def) {
    var self = this;
    var name = def.name;

    var clearDelLong = function () {
      if (self._delLongTimer !== null) {
        clearTimeout(self._delLongTimer);
        self._delLongTimer = null;
      }
    };

    var onPointerDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      self._pressedLeft[name] = true;
      btn.classList.add('is-pressing');
      self._applySprite(btn, self._leftSpriteKey(name, true));

      if (name === 'BTN_MEM_DEL' && self.store.get('power') === true &&
          self.store.get('chordMemoryMode') === true) {
        self._delLongFired = false;
        clearDelLong();
        self._delLongTimer = setTimeout(function () {
          self._delLongTimer = null;
          if (self._destroyed) return;
          self._delLongFired = true;
          self._invoke('onChordMemoryHardwareAction', 'del', { clearAll: true, source: 'long-press' });
          self._invoke('onButtonInteract', 'switch');
        }, LONG_PRESS_CLEAR_MS);
      }
    };

    var onPointerUp = function () {
      if (!self._pressedLeft[name]) return;
      delete self._pressedLeft[name];
      btn.classList.remove('is-pressing');
      clearDelLong();
      self._syncLeftButtons();
    };

    var onPointerCancelLeave = function (event) {
      // Si se cancela o se abandona el botón tras disparar la pulsación larga,
      // el siguiente clic no debe quedar consumido por _delLongFired.
      if (name === 'BTN_MEM_DEL' &&
          event && (event.type === 'pointercancel' || event.type === 'pointerleave')) {
        self._delLongFired = false;
      }
      onPointerUp();
    };

    var onContextMenu = function (event) {
      if (name !== 'BTN_MEM_DEL') return;
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    };

    var onClick = function (event) {
      if (self._destroyed) return;
      if (event && typeof event.preventDefault === 'function') event.preventDefault();

      if (name === 'BTN_POWER') {
        self.store.set('power', !self.store.get('power'));
        self._invoke('onButtonInteract', 'power');
      } else if (name === 'BTN_RHYTHM_BANK') {
        self.store.set('rhythmBank', !self.store.get('rhythmBank'));
        self._invoke('onButtonInteract', 'switch');
      } else if (name.indexOf('BTN_RHYTHM_0') === 0) {
        var slotIdx = Number(name.slice(-1)) - 1;
        if (typeof self.callbacks.onRhythmButtonPress === 'function') {
          self._invoke('onRhythmButtonPress', slotIdx);
        } else if (Array.isArray(def.styles)) {
          var styleId = self.store.get('rhythmBank') ? def.styles[1] : def.styles[0];
          self.store.set('rhythmStyle', styleId);
          self._invoke('onButtonInteract', 'switch');
        }
      } else if (name === 'BTN_AUTOBASS') {
        self.store.set('autoBass', !self.store.get('autoBass'));
        self._invoke('onButtonInteract', 'switch');
      } else if (name === 'BTN_MEM_POWER') {
        self.store.set('chordMemoryMode', !self.store.get('chordMemoryMode'));
        self._invoke('onButtonInteract', 'switch');
      } else if (name === 'BTN_MEM_REC') {
        self._invoke('onChordMemoryHardwareAction', 'rec', { shiftKey: !!(event && event.shiftKey) });
        self._invoke('onButtonInteract', 'switch');
      } else if (name === 'BTN_MEM_DEL') {
        if (self._delLongFired) {
          self._delLongFired = false;
          return;
        }
        self._invoke('onChordMemoryHardwareAction', 'del', { shiftKey: !!(event && event.shiftKey) });
        self._invoke('onButtonInteract', 'switch');
      } else if (name === 'BTN_MEM_ENTER') {
        self._invoke('onChordMemoryHardwareAction', 'enter', { shiftKey: !!(event && event.shiftKey) });
        self._invoke('onButtonInteract', 'switch');
      }
      self._syncLeftButtons();
    };

    btn.addEventListener('pointerdown', onPointerDown);
    btn.addEventListener('pointerup', onPointerUp);
    btn.addEventListener('pointercancel', onPointerCancelLeave);
    btn.addEventListener('pointerleave', onPointerCancelLeave);
    btn.addEventListener('contextmenu', onContextMenu);
    btn.addEventListener('click', onClick);

    this._cleanups.push(function () {
      clearDelLong();
      btn.removeEventListener('pointerdown', onPointerDown);
      btn.removeEventListener('pointerup', onPointerUp);
      btn.removeEventListener('pointercancel', onPointerCancelLeave);
      btn.removeEventListener('pointerleave', onPointerCancelLeave);
      btn.removeEventListener('contextmenu', onContextMenu);
      btn.removeEventListener('click', onClick);
    });
  };

  // === 6 Perillas (4 simples + 2 dobles concéntricas = 8 sliders) =============

  BlenderHardwareUI.prototype._positionKnobPlane = function (plane, circle, fallbackTiltY, fallbackOffsetY) {
    if (!plane || !plane.style) return;
    if (circle && isFiniteNumber(circle.cx) && isFiniteNumber(circle.cy) && isFiniteNumber(circle.rx)) {
      plane.style.left = circle.cx + '%';
      plane.style.top = circle.cy + '%';
      plane.style.width = (circle.rx * 2) + '%';
      plane.style.height = 'auto';
      plane.style.setProperty('--knob-tilt-y', String(isFiniteNumber(circle.aspectY) ? circle.aspectY : fallbackTiltY));
      plane.style.setProperty('--knob-top-offset-y', '0%');
      return;
    }
    plane.style.left = '50%';
    plane.style.top = '50%';
    plane.style.width = '82%';
    plane.style.height = 'auto';
    plane.style.setProperty('--knob-tilt-y', String(fallbackTiltY));
    plane.style.setProperty('--knob-top-offset-y', (fallbackOffsetY || 0) + '%');
  };

  BlenderHardwareUI.prototype._applyFilmstripFrame = function (rec, norm) {
    if (!rec || !rec.filmstripEl || !rec.filmstripMeta) return;
    var meta = rec.filmstripMeta;
    var assets = this._currentThemeAssets();
    if (!assets.knobs || !assets.knobsWidth || !assets.knobsHeight) return;
    var frames = meta.frames || 25;
    var idx = Math.max(0, Math.min(frames - 1, Math.round(clamp(norm, 0, 1) * (frames - 1))));
    var fx = meta.pad + idx * (meta.frameW + meta.pad);
    var fy = meta.rowY;
    var css = computeSpriteCss({ x: fx, y: fy, w: meta.frameW, h: meta.frameH }, assets.knobsWidth, assets.knobsHeight);
    rec.filmstripEl.style.backgroundImage = 'url("' + assets.knobs + '")';
    rec.filmstripEl.style.backgroundSize = css.backgroundSize;
    rec.filmstripEl.style.backgroundPosition = css.backgroundPosition;
  };

  BlenderHardwareUI.prototype._buildKnobs = function () {
    var list = this.layout.knobs || [];
    var tiltY = isFiniteNumber(this.layout.knobAspectY) ? this.layout.knobAspectY : 1;
    var fsMap = this.layout.knobFilmstrips || null;
    this._knobSliders = [];
    this._knobCapEls = [];
    this._knobPlanes = [];

    for (var i = 0; i < list.length; i++) {
      var def = list[i];
      var host = makeEl('div', 'hw-knob' + (def.kind === 'dual' ? ' is-dual' : ' is-single'));
      host.setAttribute('data-hw-name', def.name);

      if (def.kind === 'single') {
        var singleFsMeta = fsMap && fsMap[def.name] ? fsMap[def.name] : null;
        var singleFsEl = null;
        if (singleFsMeta) {
          singleFsEl = makeEl('div', 'hw-knob-filmstrip is-single-fs');
          applyBoxPercent(singleFsEl, singleFsMeta.box);
          host.appendChild(singleFsEl);
        }
        // Anclar directamente al círculo 3D exacto de la cara superior (sin parche rectangular)
        var singlePlane = makeEl('div', 'hw-knob-plane is-single-plane');
        this._positionKnobPlane(singlePlane, def.topCircle, tiltY, def.topCenterOffsetY);
        this._knobPlanes.push(singlePlane);
        var single = this._createKnobSlider(def.param, 'single', def, singleFsEl, singleFsMeta);
        singlePlane.appendChild(single);
        host.appendChild(singlePlane);
      } else {
        var outerFsMeta = fsMap && fsMap[def.outerName] ? fsMap[def.outerName] : null;
        var outerFsEl = null;
        if (outerFsMeta) {
          outerFsEl = makeEl('div', 'hw-knob-filmstrip is-outer-fs');
          applyBoxPercent(outerFsEl, outerFsMeta.box);
          host.appendChild(outerFsEl);
        }
        var innerFsMeta = fsMap && fsMap[def.innerName] ? fsMap[def.innerName] : null;
        var innerFsEl = null;
        if (innerFsMeta) {
          innerFsEl = makeEl('div', 'hw-knob-filmstrip is-inner-fs');
          applyBoxPercent(innerFsEl, innerFsMeta.box);
          host.appendChild(innerFsEl);
        }
        // En perillas dobles, cada nivel físico tiene su propio centro 3D en perspectiva:
        // anillo exterior a +3.2 mm (outerCircle) y tapa interior a +4.8 mm (innerCircle).
        var outerPlane = makeEl('div', 'hw-knob-plane is-outer-plane');
        this._positionKnobPlane(outerPlane, def.outerCircle, tiltY, def.topCenterOffsetY);
        this._knobPlanes.push(outerPlane);
        var outer = this._createKnobSlider(def.outerParam, 'outer', def, outerFsEl, outerFsMeta);
        outerPlane.appendChild(outer);

        var innerPlane = makeEl('div', 'hw-knob-plane is-inner-plane');
        this._positionKnobPlane(innerPlane, def.innerCircle, tiltY, def.topCenterOffsetY);
        this._knobPlanes.push(innerPlane);
        var inner = this._createKnobSlider(def.innerParam, 'inner', def, innerFsEl, innerFsMeta);
        innerPlane.appendChild(inner);

        if (!def.innerCircle) {
          var ratioPct = ((def.innerRatio || 0.6591) * 100).toFixed(2) + '%';
          innerPlane.style.width = ratioPct;
        }

        host.appendChild(outerPlane);
        host.appendChild(innerPlane);
      }

      // Los planos de las perillas usan coordenadas absolutas del viewport (0..100%)
      host.style.left = '0%';
      host.style.top = '0%';
      host.style.width = '100%';
      host.style.height = '100%';
      this._controlsRoot.appendChild(host);
    }
  };

  BlenderHardwareUI.prototype._createKnobSlider = function (paramId, role, knobDef, filmstripEl, filmstripMeta) {
    var self = this;
    var schema = resolveSchema(this.store, paramId) || { type: 'number', min: 0, max: 1, default: 0.5 };
    var label = KNOB_LABELS[paramId] || paramId;
    var el = makeEl('div', 'hw-knob-ring is-' + role + (filmstripEl ? ' has-filmstrip' : ''));
    el.setAttribute('role', 'slider');
    el.setAttribute('tabindex', '0');
    el.setAttribute('data-hw-param', paramId);
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-valuemin', String(schema.min));
    el.setAttribute('aria-valuemax', String(schema.max));

    var needle = makeEl('span', 'hw-knob-needle');
    el.appendChild(needle);

    var min = typeof schema.min === 'number' ? schema.min : 0;
    var max = typeof schema.max === 'number' ? schema.max : 1;
    var range = max - min;
    var minDeg = isFiniteNumber(knobDef.minDeg) ? knobDef.minDeg : -135;
    var maxDeg = isFiniteNumber(knobDef.maxDeg) ? knobDef.maxDeg : 135;

    var rec = {
      el: el,
      needle: needle,
      filmstripEl: filmstripEl || null,
      filmstripMeta: filmstripMeta || null,
      paramId: paramId,
      label: label,
      min: min,
      max: max,
      range: range,
      step: typeof schema.step === 'number' && schema.step > 0 ? schema.step : range * WHEEL_RATIO,
      defaultVal: schema.default,
      minDeg: minDeg,
      maxDeg: maxDeg,
    };
    this._knobSliders.push(rec);

    var dragging = false;
    var pointerId = null;
    var startY = 0;
    var startValue = 0;

    var onPointerDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      dragging = true;
      pointerId = event.pointerId;
      startY = event.clientY;
      startValue = self.store.get(paramId);
      if (typeof el.setPointerCapture === 'function' && pointerId !== undefined) {
        try { el.setPointerCapture(pointerId); } catch (err) { /* noop */ }
      }
      el.classList.add('is-dragging');
      // No forzar el.focus() en pointerdown: evita el marco amarillo de foco al arrastrar con mouse.
      self._showTooltip(rec);
    };

    var onPointerMove = function (event) {
      if (!dragging || (pointerId !== null && event.pointerId !== pointerId)) return;
      event.preventDefault();
      var deltaPx = startY - event.clientY;
      var sens = event.shiftKey ? FINE_FACTOR : 1;
      var next = clamp(startValue + (deltaPx / DRAG_RANGE_PX) * range * sens, min, max);
      self.store.set(paramId, next);
      self._showTooltip(rec);
    };

    var onPointerEnd = function (event) {
      if (!dragging || (pointerId !== null && event.pointerId !== pointerId)) return;
      dragging = false;
      if (typeof el.releasePointerCapture === 'function' && pointerId !== undefined) {
        try { el.releasePointerCapture(pointerId); } catch (err) { /* noop */ }
      }
      pointerId = null;
      el.classList.remove('is-dragging');
      self._hideTooltipSoon();
    };

    var onWheel = function (event) {
      event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      var dir = event.deltaY < 0 ? 1 : -1;
      var amt = rec.step * (event.shiftKey ? FINE_FACTOR : 1);
      self.store.set(paramId, clamp(self.store.get(paramId) + dir * amt, min, max));
      self._showTooltip(rec);
      self._hideTooltipSoon();
    };

    var onDblClick = function (event) {
      event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      if (typeof self.store.reset === 'function') self.store.reset(paramId);
      else self.store.set(paramId, rec.defaultVal);
      self._showTooltip(rec);
      self._hideTooltipSoon();
    };

    var onKeyDown = function (event) {
      var key = event.key;
      var cur = self.store.get(paramId);
      var unit = rec.step * (event.shiftKey ? FINE_FACTOR : 1);
      var next = cur;
      if (key === 'ArrowUp' || key === 'ArrowRight') next = cur + unit;
      else if (key === 'ArrowDown' || key === 'ArrowLeft') next = cur - unit;
      else if (key === 'PageUp') next = cur + range * 0.1;
      else if (key === 'PageDown') next = cur - range * 0.1;
      else if (key === 'Home') next = min;
      else if (key === 'End') next = max;
      else return;
      event.preventDefault();
      if (typeof event.stopPropagation === 'function') event.stopPropagation();
      self.store.set(paramId, clamp(next, min, max));
      self._showTooltip(rec);
      self._hideTooltipSoon();
    };

    var onFocus = function () { self._showTooltip(rec); };
    var onBlur = function () { self._hideTooltipSoon(); };
    var onEnter = function (event) {
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      el.classList.add('is-hovered');
      self._showTooltip(rec);
    };
    var onLeave = function () {
      el.classList.remove('is-hovered');
      if (!dragging) self._hideTooltipSoon();
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerEnd);
    el.addEventListener('pointercancel', onPointerEnd);
    el.addEventListener('lostpointercapture', onPointerEnd);
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('dblclick', onDblClick);
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('focus', onFocus);
    el.addEventListener('blur', onBlur);

    this._cleanups.push(function () {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerEnd);
      el.removeEventListener('pointercancel', onPointerEnd);
      el.removeEventListener('lostpointercapture', onPointerEnd);
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('dblclick', onDblClick);
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('focus', onFocus);
      el.removeEventListener('blur', onBlur);
    });

    return el;
  };

  BlenderHardwareUI.prototype._showTooltip = function (rec) {
    var tip = this._tooltipEl;
    if (!tip || !rec) return;
    if (this._tooltipTimer) {
      clearTimeout(this._tooltipTimer);
      this._tooltipTimer = null;
    }
    var val = this.store.get(rec.paramId);
    tip.textContent = rec.label + ': ' + formatKnobValue(rec.paramId, val);
    tip.hidden = false;
  };

  BlenderHardwareUI.prototype._hideTooltipSoon = function () {
    var self = this;
    if (!this._tooltipEl) return;
    if (this._tooltipTimer) clearTimeout(this._tooltipTimer);
    this._tooltipTimer = setTimeout(function () {
      self._tooltipTimer = null;
      if (self._tooltipEl) self._tooltipEl.hidden = true;
    }, 900);
  };

  // === 2 LEDs Rubí ============================================================

  BlenderHardwareUI.prototype._buildLeds = function () {
    var list = this.layout.leds || [];
    this._ledEls = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var def = list[i];
      var onKey = def.name + '_ON';
      var hasSprite = !!(this.layout.spriteRects && this.layout.spriteRects[onKey] && def.onBox);
      var led = makeEl('span', 'hw-led' + (hasSprite ? ' is-sprite' : ''));
      led.setAttribute('data-hw-name', def.name);
      led.setAttribute('aria-hidden', 'true');
      if (hasSprite) {
        applyBoxPercent(led, def.onBox);
        this._applySprite(led, onKey);
      } else {
        var dome = def.domeCircle;
        if (dome && isFiniteNumber(dome.cx) && isFiniteNumber(dome.cy) && isFiniteNumber(dome.rx)) {
          led.style.left = dome.cx + '%';
          led.style.top = dome.cy + '%';
          led.style.width = (dome.rx * 2) + '%';
          led.style.height = 'auto';
          led.style.setProperty('--led-tilt-y', String(isFiniteNumber(dome.aspectY) ? dome.aspectY : 1));
        } else {
          applyBoxPercent(led, def.box);
        }
      }
      this._controlsRoot.appendChild(led);
      this._ledEls[def.name] = led;
    }
  };

  // === 12 Zonas SonicStrings (trapecio exacto en perspectiva) + MUTE ==========

  BlenderHardwareUI.prototype._buildStrumplate = function () {
    var sp = this.layout.strumplate;
    if (!sp) return;
    var self = this;

    // Capa invisible de captura de puntero/glissando sobre toda la franja de barras
    var strip = makeEl('div', 'hw-strum-strip');
    strip.setAttribute('role', 'group');
    strip.setAttribute('aria-label', 'SonicStrings: 12 contactos capacitivos');
    applyBoxPercent(strip, sp.strip);
    if (sp.stripQuad) {
      applyQuadClip(strip, sp.strip, sp.stripQuad);
    }
    this._strumStripEl = strip;
    this._strumZones = [];

    var zones = (sp.zones || []).slice().sort(function (a, b) { return a.index - b.index; });
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      var band = makeEl('button', 'hw-strum-zone');
      band.type = 'button';
      band.setAttribute('data-band-index', String(z.index));
      band.setAttribute('data-hw-name', z.name);

      // Posicionar cada zona con su propia caja proyectada en 3D y recorte trapezoidal exacto!
      if (z.box && z.quad) {
        applyBoxPercent(band, z.box);
        applyQuadClip(band, z.box, z.quad);
      } else {
        applyBoxPercent(band, z.box || sp.strip);
      }

      var hint = makeEl('span', 'hw-qwerty-hint hw-strum-hint');
      hint.textContent = STRUM_HINTS[z.index] || '';
      band.appendChild(hint);
      band.__hwHint = hint;

      var onClick = (function (idx) {
        return function (event) {
          if (self._destroyed) return;
          if (event && event.detail === 0) {
            self.triggerStrumBand(idx, { source: 'keyboard' });
          }
        };
      })(z.index);
      band.addEventListener('click', onClick);
      this._cleanups.push((function (target, handler) {
        return function () { target.removeEventListener('click', handler); };
      })(band, onClick));

      // Añadir cada banda directamente al viewport para coordenadas exactas 1:1 en perspectiva
      this._controlsRoot.appendChild(band);
      this._strumZones.push(band);
    }

    var onDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      event.preventDefault();
      if (!self._strumPointers || self._strumPointers.has(event.pointerId)) return;
      self._strumRect = strip.getBoundingClientRect();
      var idx = self._bandIndexFromY(event.clientY);
      if (idx < 0) return;
      if (typeof strip.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { strip.setPointerCapture(event.pointerId); } catch (err) { /* noop */ }
      }
      self._strumPointers.set(event.pointerId, idx);
      strip.classList.add('is-dragging');
      self.triggerStrumBand(idx, { source: 'pointer', pointerId: event.pointerId });
    };

    var onMove = function (event) {
      if (self._destroyed || !self._strumPointers || !self._strumPointers.has(event.pointerId)) return;
      event.preventDefault();
      var idx = self._bandIndexFromY(event.clientY);
      if (idx < 0 || idx === self._strumPointers.get(event.pointerId)) return;
      self._strumPointers.set(event.pointerId, idx);
      self.triggerStrumBand(idx, { source: 'pointer', pointerId: event.pointerId });
    };

    var onEnd = function (event) {
      if (!self._strumPointers || !self._strumPointers.has(event.pointerId)) return;
      self._strumPointers.delete(event.pointerId);
      if (typeof strip.releasePointerCapture === 'function') {
        try { strip.releasePointerCapture(event.pointerId); } catch (err) { /* noop */ }
      }
      if (self._strumPointers.size === 0) {
        strip.classList.remove('is-dragging');
        self._strumRect = null;
      }
    };

    var clearStrumHover = function () {
      strip.classList.remove('is-hovered');
      for (var hz = 0; hz < self._strumZones.length; hz++) {
        self._strumZones[hz].classList.remove('is-hovered');
      }
    };

    var updateStrumHover = function (clientY) {
      var hoverIdx = self._bandIndexFromY(clientY);
      for (var hz = 0; hz < self._strumZones.length; hz++) {
        var hoverZone = self._strumZones[hz];
        var hoverZoneIdx = Number(hoverZone.getAttribute('data-band-index'));
        hoverZone.classList.toggle('is-hovered', hoverIdx >= 0 && hoverZoneIdx === hoverIdx);
      }
    };

    var onHoverEnter = function (event) {
      if (self._destroyed) return;
      strip.classList.add('is-hovered');
      updateStrumHover(event && event.clientY);
    };

    var onHoverMove = function (event) {
      if (self._destroyed) return;
      strip.classList.add('is-hovered');
      updateStrumHover(event && event.clientY);
    };

    var onHoverLeave = function () {
      clearStrumHover();
    };

    strip.addEventListener('pointerdown', onDown);
    strip.addEventListener('pointermove', onMove);
    strip.addEventListener('pointerup', onEnd);
    strip.addEventListener('pointercancel', onEnd);
    strip.addEventListener('lostpointercapture', onEnd);
    strip.addEventListener('pointerenter', onHoverEnter);
    strip.addEventListener('pointermove', onHoverMove);
    strip.addEventListener('pointerleave', onHoverLeave);
    this._cleanups.push(function () {
      strip.removeEventListener('pointerdown', onDown);
      strip.removeEventListener('pointermove', onMove);
      strip.removeEventListener('pointerup', onEnd);
      strip.removeEventListener('pointercancel', onEnd);
      strip.removeEventListener('lostpointercapture', onEnd);
      strip.removeEventListener('pointerenter', onHoverEnter);
      strip.removeEventListener('pointermove', onHoverMove);
      strip.removeEventListener('pointerleave', onHoverLeave);
    });

    this._controlsRoot.appendChild(strip);

    if (sp.mute) {
      var mute = makeEl('button', 'hw-mute-pad');
      mute.type = 'button';
      mute.setAttribute('data-hw-name', sp.mute.name || 'STRUM_MUTE');
      mute.setAttribute('aria-label', 'MUTE: silenciar arpa SonicStrings');
      applyBoxPercent(mute, sp.mute);
      if (sp.muteQuad) {
        applyQuadClip(mute, sp.mute, sp.muteQuad);
      }
      var onMute = function (event) {
        if (self._destroyed) return;
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        self.pressMute();
        self._invoke('onMuteHarp');
      };
      mute.addEventListener('click', onMute);
      this._cleanups.push(function () { mute.removeEventListener('click', onMute); });
      this._controlsRoot.appendChild(mute);
      this._muteEl = mute;
    }
  };

  BlenderHardwareUI.prototype._bandIndexFromY = function (clientY) {
    if (!isFiniteNumber(clientY)) return -1;
    var rect = null;
    if (this._viewport && typeof this._viewport.getBoundingClientRect === 'function') {
      rect = this._viewport.getBoundingClientRect();
    } else if (this._strumStripEl && typeof this._strumStripEl.getBoundingClientRect === 'function') {
      rect = this._strumStripEl.getBoundingClientRect();
    }
    if (!rect || rect.height <= 0 || clientY < rect.top || clientY > rect.bottom) return -1;
    var sp = this.layout && this.layout.strumplate;
    var zones = sp && Array.isArray(sp.zones) ? sp.zones : [];
    var yPct = ((clientY - rect.top) / rect.height) * 100;
    for (var i = 0; i < zones.length; i++) {
      var zone = zones[i];
      if (!zone || !zone.box) continue;
      if (yPct >= zone.box.y && yPct <= zone.box.y + zone.box.h) return zone.index;
    }
    return -1;
  };

  // === Sincronización Estado -> DOM ===========================================

  BlenderHardwareUI.prototype._bindStore = function () {
    var self = this;
    var unsub = this.store.subscribeAll(function (id) {
      if (self._destroyed || TRACKED_PARAMS.indexOf(id) === -1) return;
      if (id === 'theme') {
        self.syncTheme();
      } else if (id === 'buttonColorway') {
        self._syncLeftButtons();
      } else if (id === 'playMode' || id === 'melodicMatrixRole' || id === 'soloLayout' ||
                 id === 'soloScale' || id === 'soloRoot' || id === 'octaveShift' || id === 'showQwerty') {
        self.refreshMatrix();
        if (id === 'showQwerty') self._syncStrumHints();
      } else if (id === 'showHovers') {
        // Manejado declarativamente por CSS [data-show-hovers]
      } else if (id === 'masterVolume' || id === 'harpVolume' || id === 'voiceBlend' ||
                 id === 'harpSustain' || id === 'soloVolume' || id === 'chordVolume' ||
                 id === 'tempo' || id === 'rhythmVolume') {
        self._syncKnobs();
      } else {
        self._syncLeftButtons();
        self._syncLeds();
      }
    });
    if (typeof unsub === 'function') this._unsubscribers.push(unsub);
  };

  BlenderHardwareUI.prototype._bindChordMemory = function () {
    if (!this.chordMemory || typeof this.chordMemory.subscribe !== 'function') return;
    var self = this;
    if (this._unsubscribeCm) {
      this._unsubscribeCm();
      this._unsubscribeCm = null;
    }
    this._unsubscribeCm = this.chordMemory.subscribe(function (snap) {
      if (self._destroyed) return;
      self.onChordMemorySnapshot(snap);
    });
    if (typeof this.chordMemory.getSnapshot === 'function') {
      this.onChordMemorySnapshot(this.chordMemory.getSnapshot());
    }
  };

  BlenderHardwareUI.prototype.setChordMemory = function (sequencer) {
    if (!sequencer) return;
    this.chordMemory = sequencer;
    this._bindChordMemory();
  };

  BlenderHardwareUI.prototype.onChordMemorySnapshot = function (snap) {
    if (!snap) return;
    this._cmState = snap.state || 'idle';
    this._syncLeftButtons();
    this._syncLeds();
  };

  BlenderHardwareUI.prototype.syncTheme = function () {
    var assets = this._currentThemeAssets();
    if (this._baseImg) this._baseImg.src = assets.base;
    for (var i = 0; i < this._chordBtns.length; i++) {
      var b = this._chordBtns[i];
      var active = b.classList.contains('is-active');
      this._applySprite(b, b.__hwDef.name + (active ? '_DOWN' : '_UP'));
    }
    for (var k = 0; k < this._knobCapEls.length; k++) {
      var cap = this._knobCapEls[k];
      this._applySprite(cap, cap.__hwName + '_CAP');
    }
    var ledKeys = Object.keys(this._ledEls);
    for (var l = 0; l < ledKeys.length; l++) {
      var lEl = this._ledEls[ledKeys[l]];
      if (lEl && lEl.classList && lEl.classList.contains('is-sprite')) {
        this._applySprite(lEl, ledKeys[l] + '_ON');
      }
    }
    this._syncKnobs();
    this._syncLeftButtons();
  };

  BlenderHardwareUI.prototype._syncLeftButtons = function () {
    var map = this._leftBtnMap;
    var power = this.store.get('power') === true;
    var bank = this.store.get('rhythmBank') === true;
    var style = this.store.get('rhythmStyle');
    var rhythmActive = this.store.get('rhythmPlaying') === true;
    var synchro = this.store.get('synchroStart') === true;
    var autoBass = this.store.get('autoBass') !== false;
    var memMode = this.store.get('chordMemoryMode') === true;
    var memRepeat = this.store.get('chordMemoryRepeat') !== false;

    var setState = function (name, down, pressedAttr, label) {
      var el = map[name];
      if (!el) return;
      el.setAttribute('aria-pressed', pressedAttr !== undefined ? (pressedAttr ? 'true' : 'false') : (down ? 'true' : 'false'));
      el.classList.toggle('is-active', !!down);
      el.classList.toggle('is-latched', !!down);
      if (label) el.setAttribute('aria-label', label);
      var showDown = !!down || !!this._pressedLeft[name];
      this._applySprite(el, this._leftSpriteKey(name, showDown));
    }.bind(this);

    setState('BTN_POWER', power, power, 'POWER: ' + (power ? 'encendido' : 'apagado'));
    setState('BTN_RHYTHM_BANK', bank, bank, 'Banco de ritmos: ' + (bank ? 'inferior (march..waltz)' : 'superior (rock 1..country)'));
    setState('BTN_AUTOBASS', autoBass, autoBass, autoBass ? 'RHYTHM: auto bass sync' : 'RHYTHM: chord only');
    setState('BTN_MEM_POWER', memMode, memMode, memMode ? 'CHORD MEMORY: ON (sustain + record/delete/enter)' : 'CHORD MEMORY: OFF (playback/repeat/step)');

    for (var s = 1; s <= 5; s++) {
      var rName = 'BTN_RHYTHM_0' + s;
      var el = map[rName];
      if (!el || !el.__hwDef || !Array.isArray(el.__hwDef.styles)) continue;
      var activeStyle = bank ? el.__hwDef.styles[1] : el.__hwDef.styles[0];
      var activeLabel = bank ? el.__hwDef.bot_label : el.__hwDef.top_label;
      var isLit = power && style === activeStyle && (rhythmActive || synchro);
      el.classList.toggle('is-synchro', power && style === activeStyle && synchro && !rhythmActive);
      setState(rName, isLit, isLit, 'Ritmo ' + activeLabel);
    }

    if (memMode) {
      var isRec = power && this._cmState === 'recording';
      setState('BTN_MEM_REC', isRec, isRec, 'CHORD MEMORY record');
      setState('BTN_MEM_DEL', false, false, 'CHORD MEMORY delete (Shift o pulsación larga: borrar todo)');
      setState('BTN_MEM_ENTER', false, false, 'CHORD MEMORY enter');
    } else {
      var isPlay = power && this._cmState === 'playing';
      setState('BTN_MEM_REC', isPlay, isPlay, 'CHORD MEMORY playback');
      setState('BTN_MEM_DEL', memRepeat, memRepeat, 'CHORD MEMORY repeat: ' + (memRepeat ? 'ON' : 'OFF'));
      setState('BTN_MEM_ENTER', false, false, 'CHORD MEMORY playback step');
    }
  };

  BlenderHardwareUI.prototype._syncKnobs = function () {
    for (var i = 0; i < this._knobSliders.length; i++) {
      var r = this._knobSliders[i];
      var val = this.store.get(r.paramId);
      if (!isFiniteNumber(val)) continue;
      var clamped = clamp(val, r.min, r.max);
      var norm = r.range > 0 ? clamp((clamped - r.min) / r.range, 0, 1) : 0;
      var angle = r.minDeg + norm * (r.maxDeg - r.minDeg);
      // Fase 15: rotar el anillo completo .hw-knob-ring sobre su centro exacto (50%, 50%),
      // nunca .hw-knob-needle suelto.
      r.el.style.setProperty('--knob-deg', angle.toFixed(2) + 'deg');
      if (r.filmstripEl) this._applyFilmstripFrame(r, norm);
      r.el.setAttribute('aria-valuenow', String(clamped));
      r.el.setAttribute('aria-valuetext', formatKnobValue(r.paramId, clamped));
      r.el.title = r.label + ': ' + formatKnobValue(r.paramId, clamped);
    }
  };

  BlenderHardwareUI.prototype._syncLeds = function () {
    var power = this.store.get('power') === true;
    var powerLed = this._ledEls.LED_POWER;
    if (powerLed) powerLed.classList.toggle('is-on', power);
    var memLed = this._ledEls.LED_MEMORY;
    if (memLed) {
      var on = power && (this.store.get('chordMemoryMode') === true ||
        this.store.get('memory') === true || this._cmState === 'recording');
      memLed.classList.toggle('is-on', on);
      memLed.classList.toggle('is-recording', power && this._cmState === 'recording');
    }
  };

  BlenderHardwareUI.prototype._syncStrumHints = function () {
    var show = this.store.get('showQwerty') !== false;
    for (var i = 0; i < this._strumZones.length; i++) {
      var band = this._strumZones[i];
      var idx = Number(band.getAttribute('data-band-index'));
      var hint = STRUM_HINTS[idx] || '';
      if (band.__hwHint) {
        band.__hwHint.textContent = show ? hint : '';
        band.__hwHint.hidden = !show;
        band.__hwHint.classList.toggle('is-visible', show);
      }
      band.setAttribute('aria-label', 'Banda ' + (idx + 1) + ' de ' + BAND_COUNT + ' SonicStrings' + (show ? ' (tecla ' + hint + ')' : ''));
    }
  };

  BlenderHardwareUI.prototype.refreshMatrix = function () {
    var mode = this.store.get('playMode') || 'chords';
    var actAsChords = this._matrixActsAsChords();
    var show = this.store.get('showQwerty') !== false;
    if (actAsChords) {
      // Mostrar hints QWERTY de acordes solo en modo CHORDS (en KEYBOARD/HARP QWERTY toca el piano inferior).
      var showChordHints = show && mode === 'chords';
      for (var i = 0; i < this._chordBtns.length; i++) {
        var btn = this._chordBtns[i];
        var def = btn.__hwDef;
        var hint = QWERTY_HINTS[def.row][def.col];
        btn.removeAttribute('data-midi');
        btn.removeAttribute('data-note');
        btn.setAttribute('aria-label', 'Acorde ' + def.label + ' ' + ROWS[def.row].label + (showChordHints ? ' (tecla ' + hint + ')' : ''));
        if (btn.__hwHint) {
          btn.__hwHint.textContent = showChordHints ? hint : '';
          btn.__hwHint.hidden = !showChordHints;
          btn.__hwHint.classList.toggle('is-visible', showChordHints);
        }
      }
      return;
    }

    var layout = this.store.get('soloLayout') || 'chromatic';
    var scale = this.store.get('soloScale') || 'major';
    var scaleRoot = this.store.get('soloRoot') || 'C';
    var octaveShift = this.store.get('octaveShift') || 0;
    var midiNotes = (this.theory && typeof this.theory.getSoloMatrixMidi === 'function')
      ? this.theory.getSoloMatrixMidi(layout, scaleRoot, scale, octaveShift)
      : null;

    for (var j = 0; j < this._chordBtns.length; j++) {
      var nb = this._chordBtns[j];
      var d = nb.__hwDef;
      var midi = midiNotes && isFiniteNumber(midiNotes[j]) ? midiNotes[j] : (48 + Math.round(octaveShift) * 12 + j);
      var noteName = (this.theory && typeof this.theory.midiToNoteName === 'function')
        ? this.theory.midiToNoteName(midi) : String(midi);
      var nHint = (layout === 'chromatic' && CHROMATIC_PIANO_HINTS[j] !== undefined)
        ? CHROMATIC_PIANO_HINTS[j] : QWERTY_HINTS[d.row][d.col];
      nb.setAttribute('data-midi', String(midi));
      nb.setAttribute('data-note', noteName);
      nb.setAttribute('aria-label', 'Nota ' + noteName + (show ? ' (tecla ' + nHint + ')' : ''));
      if (nb.__hwHint) {
        nb.__hwHint.textContent = show ? nHint : '';
        nb.__hwHint.hidden = !show;
        nb.__hwHint.classList.toggle('is-visible', show);
      }
    }
  };

  BlenderHardwareUI.prototype.syncAll = function () {
    this.syncTheme();
    this.refreshMatrix();
    this._syncStrumHints();
    this._syncKnobs();
    this._syncLeftButtons();
    this._syncLeds();
  };

  // === API de sincronización externa (OmniUI / app.js / QWERTY / MIDI) ========

  BlenderHardwareUI.prototype.setActiveChord = function (root, quality) {
    if (!root) return;
    var q = quality || 'major';
    this._activeChord = { root: root, quality: q };
    this._activeNote = null;
    this._paintChordButtons(root, QUALITY_ROWS[q] || ['maj']);
  };

  BlenderHardwareUI.prototype.clearActiveChord = function (root) {
    for (var i = 0; i < this._chordBtns.length; i++) {
      var b = this._chordBtns[i];
      if (!root || b.__hwDef.root === root) {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', 'false');
        this._applySprite(b, b.__hwDef.name + '_UP');
      }
    }
    if (!root || (this._activeChord && this._activeChord.root === root)) {
      this._activeChord = null;
      this._rootRows = Object.create(null);
      this._shiftLatchedRoot = null;
    }
  };

  BlenderHardwareUI.prototype.setActiveNote = function (midi) {
    for (var i = 0; i < this._chordBtns.length; i++) {
      var b = this._chordBtns[i];
      if (Number(b.getAttribute('data-midi')) === midi) {
        b.classList.add('is-active');
        b.setAttribute('aria-pressed', 'true');
        this._applySprite(b, b.__hwDef.name + '_DOWN');
      }
    }
  };

  BlenderHardwareUI.prototype.clearActiveNote = function (midi) {
    for (var i = 0; i < this._chordBtns.length; i++) {
      var b = this._chordBtns[i];
      if (midi === undefined || Number(b.getAttribute('data-midi')) === midi) {
        b.classList.remove('is-active');
        b.setAttribute('aria-pressed', 'false');
        this._applySprite(b, b.__hwDef.name + '_UP');
      }
    }
  };

  BlenderHardwareUI.prototype.triggerStrumBand = function (index, meta) {
    var bandIndex = Math.floor(Number(index));
    if (!isFiniteNumber(bandIndex) || bandIndex < 0 || bandIndex >= BAND_COUNT) return;
    var zone = this._strumZones[bandIndex];
    if (zone) {
      if (zone.__hwTimer) clearTimeout(zone.__hwTimer);
      zone.classList.add('is-active');
      zone.__hwTimer = setTimeout(function () {
        zone.classList.remove('is-active');
        zone.__hwTimer = null;
      }, BAND_TRAIL_MS);
      this._bandTimers.push(zone.__hwTimer);
      if (this._bandTimers.length > 40) this._bandTimers.shift();
    }
    if (!meta || meta.fromOmniUI !== true) {
      this._invoke('onStrumBand', bandIndex, {
        index: bandIndex,
        source: (meta && meta.source) || 'hardware3d',
        velocity: meta && isFiniteNumber(meta.velocity) ? meta.velocity : 0.9,
        playMode: this.store.get('playMode') || 'chords',
      });
    }
  };

  BlenderHardwareUI.prototype.pressMute = function () {
    if (!this._muteEl) return;
    var el = this._muteEl;
    el.classList.add('is-active');
    if (this._muteTimer) {
      clearTimeout(this._muteTimer);
      this._muteTimer = null;
    }
    var self = this;
    this._muteTimer = setTimeout(function () {
      self._muteTimer = null;
      el.classList.remove('is-active');
    }, 150);
  };

  BlenderHardwareUI.prototype.destroy = function () {
    this._destroyed = true;
    if (this._delLongTimer) { clearTimeout(this._delLongTimer); this._delLongTimer = null; }
    if (this._tooltipTimer) { clearTimeout(this._tooltipTimer); this._tooltipTimer = null; }
    if (this._muteTimer) { clearTimeout(this._muteTimer); this._muteTimer = null; }
    for (var t = 0; t < this._timers.length; t++) clearTimeout(this._timers[t]);
    this._timers = [];
    for (var b = 0; b < this._bandTimers.length; b++) clearTimeout(this._bandTimers[b]);
    this._bandTimers = [];
    for (var z = 0; z < this._strumZones.length; z++) {
      if (this._strumZones[z].__hwTimer) clearTimeout(this._strumZones[z].__hwTimer);
      this._strumZones[z].__hwTimer = null;
    }
    for (var u = 0; u < this._unsubscribers.length; u++) {
      if (typeof this._unsubscribers[u] === 'function') this._unsubscribers[u]();
    }
    this._unsubscribers = [];
    if (this._unsubscribeCm) {
      this._unsubscribeCm();
      this._unsubscribeCm = null;
    }
    for (var c = 0; c < this._cleanups.length; c++) {
      if (typeof this._cleanups[c] === 'function') this._cleanups[c]();
    }
    this._cleanups = [];
    if (this._strumPointers) {
      this._strumPointers.clear();
      this._strumPointers = null;
    }
    this._strumRect = null;
    this._strumStripEl = null;
    this._muteEl = null;
    if (this._knobPlanes && this._knobPlanes.length) {
      for (var kp = 0; kp < this._knobPlanes.length; kp++) {
        var plane = this._knobPlanes[kp];
        if (plane && plane.style && typeof plane.style.removeProperty === 'function') {
          plane.style.removeProperty('--knob-top-offset-y');
        }
      }
    }
    this._knobPlanes = [];
    this._knobCapEls = [];
    if (this._controlsRoot) {
      if (this._controlsRoot.style && typeof this._controlsRoot.style.removeProperty === 'function') {
        this._controlsRoot.style.removeProperty('--knob-top-offset-y');
      }
      while (this._controlsRoot.firstChild) {
        this._controlsRoot.removeChild(this._controlsRoot.firstChild);
      }
      if (this._controlsRoot.children && this._controlsRoot.children.length) {
        for (var ci = this._controlsRoot.children.length - 1; ci >= 0; ci--) {
          this._controlsRoot.removeChild(this._controlsRoot.children[ci]);
        }
      }
    }
    if (this._tooltipEl) {
      this._tooltipEl.hidden = true;
      this._tooltipEl.textContent = '';
      this._tooltipEl = null;
    }
    this._chordBtns = [];
    this._knobSliders = [];
    this._strumZones = [];
  };

  BlenderHardwareUI.computeSpriteCss = computeSpriteCss;
  BlenderHardwareUI.formatKnobValue = formatKnobValue;
  BlenderHardwareUI.BAND_COUNT = BAND_COUNT;
  BlenderHardwareUI.BlenderHardwareUI = BlenderHardwareUI;
  return BlenderHardwareUI;
});
