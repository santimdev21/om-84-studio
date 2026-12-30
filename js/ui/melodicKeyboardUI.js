/*!
 * OM-84 Studio — Teclado Melódico Desplegable (KEYBOARD / HARP) — Fase 16
 *
 * Controlador UMD puro (cero Web Audio / VST3-Ready):
 *   - 29 teclas tipo piano (C3..E5 desplazadas en vivo por octaveShift -1/0/+1)
 *   - 17 teclas blancas + 12 teclas negras alineadas 1:1 con CHROMATIC_PIANO_CODE_MAP
 *   - Interacción con glissando multi-touch por pointerId sin forzar .focus() en clics
 *   - Conteo seguro de voces retenidas por puntero/teclado para evitar noteOff prematuros
 *   - Resaltado discreto de la escala activa (soloRoot + soloScale) y hints QWERTY
 *   - Espejo visual en tiempo real vía setActiveNote(midi) / clearActiveNote(midi)
 *
 * Patrón UMD:
 *   - Navegador: window.OmniMelodicKeyboard = MelodicKeyboardUI
 *   - Node.js:   module.exports = MelodicKeyboardUI
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniMelodicKeyboard = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BASE_MIDI = 48; // C3
  var KEY_COUNT = 29; // C3..E5 (17 blancas + 12 negras)

  var BLACK_PCS = Object.freeze({ 1: true, 3: true, 6: true, 8: true, 10: true });
  var NOTE_NAMES = Object.freeze(['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']);
  var SCALE_INTERVALS = Object.freeze({
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    pentatonic: [0, 2, 4, 7, 9],
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  });
  var ROOT_TO_PC = Object.freeze({
    C: 0, Db: 1, 'C#': 1, D: 2, Eb: 3, 'D#': 3, E: 4, F: 5,
    Gb: 6, 'F#': 6, G: 7, Ab: 8, 'G#': 8, A: 9, Bb: 10, 'A#': 10, B: 11,
  });

  // Alineado 1:1 con CHROMATIC_PIANO_CODE_MAP de js/input/inputHandlers.js
  var QWERTY_LABELS = Object.freeze([
    'Z', 'S', 'X', 'D', 'C', 'V', 'G', 'B', 'H', 'N', 'J', 'M',
    'Q', '2', 'W', '3', 'E', 'R', '5', 'T', '6', 'Y', '7', 'U',
    'I', '9', 'O', '0', 'P',
  ]);

  var TRACKED_PARAMS = Object.freeze([
    'playMode', 'octaveShift', 'soloRoot', 'soloScale', 'showQwerty',
    'keyboardPolyMode', 'melodicMatrixRole',
  ]);

  function isFiniteNumber(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function noteLabel(midi) {
    var r = Math.round(midi);
    var pc = ((r % 12) + 12) % 12;
    var oct = Math.floor(r / 12) - 1;
    return NOTE_NAMES[pc] + oct;
  }

  function makeEl(tag, cls) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    return el;
  }

  function buildScalePcSet(rootName, scaleId) {
    var rootPc = Object.prototype.hasOwnProperty.call(ROOT_TO_PC, rootName) ? ROOT_TO_PC[rootName] : 0;
    var intervals = SCALE_INTERVALS[scaleId] || SCALE_INTERVALS.major;
    var set = Object.create(null);
    for (var i = 0; i < intervals.length; i++) {
      set[(rootPc + intervals[i]) % 12] = true;
    }
    return set;
  }

  function MelodicKeyboardUI(options) {
    if (!(this instanceof MelodicKeyboardUI)) return new MelodicKeyboardUI(options);
    options = options || {};
    if (typeof document === 'undefined') {
      throw new Error('OmniMelodicKeyboard: requiere entorno DOM');
    }

    this.dock = options.dock || document.getElementById('melodic-keyboard-dock');
    this.container = options.container || document.getElementById('melodic-piano-keys');
    this.titleEl = options.titleEl || document.getElementById('melodic-dock-title');
    this.subEl = options.subEl || document.getElementById('melodic-dock-sub');
    this.store = options.store;
    if (!this.store || typeof this.store.get !== 'function') {
      throw new Error('OmniMelodicKeyboard: ParameterStore requerido');
    }
    this.callbacks = options.callbacks && typeof options.callbacks === 'object' ? options.callbacks : {};

    this._destroyed = false;
    this._cleanups = [];
    this._unsubscribers = [];
    this._keyEls = [];
    this._keyByMidi = Object.create(null);
    this._pointerNotes = typeof Map === 'function' ? new Map() : null;
    this._activeMidis = Object.create(null);

    if (this.container) {
      this._buildKeys();
      this._bindPointerGliss();
    }
    this._bindStore();
    this.syncAll();
  }

  MelodicKeyboardUI.prototype._invoke = function (name) {
    var fn = this.callbacks[name];
    if (typeof fn !== 'function') return undefined;
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      return fn.apply(null, args);
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniMelodicKeyboard] Error en ' + name + ':', err);
      }
      return undefined;
    }
  };

  MelodicKeyboardUI.prototype._isMidiStillHeld = function (midi, excludePointerId, excludeBtn) {
    var target = Math.round(midi);
    if (this._pointerNotes) {
      var foundPointer = false;
      this._pointerNotes.forEach(function (heldMidi, pid) {
        if (pid !== excludePointerId && Math.round(heldMidi) === target) {
          foundPointer = true;
        }
      });
      if (foundPointer) return true;
    }
    for (var i = 0; i < this._keyEls.length; i++) {
      var btn = this._keyEls[i];
      if (btn !== excludeBtn && btn.__mkKeyHeld && Math.round(btn.__mkKeyHeldMidi) === target) {
        return true;
      }
    }
    return false;
  };

  MelodicKeyboardUI.prototype._buildKeys = function () {
    while (this.container.firstChild) {
      this.container.removeChild(this.container.firstChild);
    }
    this._keyEls = [];
    this._keyByMidi = Object.create(null);

    var whiteCount = 0;
    for (var i = 0; i < KEY_COUNT; i++) {
      if (!BLACK_PCS[i % 12]) whiteCount += 1;
    }

    var whiteLayer = makeEl('div', 'mk-white-layer');
    var blackLayer = makeEl('div', 'mk-black-layer');
    var whiteWidthPct = 100 / whiteCount;
    var whiteIdx = 0;

    for (var offset = 0; offset < KEY_COUNT; offset++) {
      var pc = offset % 12;
      var isBlack = BLACK_PCS[pc] === true;
      var btn = makeEl('button', 'mk-key ' + (isBlack ? 'is-black' : 'is-white'));
      btn.type = 'button';
      btn.setAttribute('data-offset', String(offset));
      btn.setAttribute('aria-pressed', 'false');

      var scaleDot = makeEl('span', 'mk-scale-dot');
      scaleDot.setAttribute('aria-hidden', 'true');
      var hint = makeEl('span', 'mk-qwerty');
      hint.textContent = QWERTY_LABELS[offset] || '';
      var noteSpan = makeEl('span', 'mk-note');

      btn.appendChild(scaleDot);
      btn.appendChild(hint);
      btn.appendChild(noteSpan);

      btn.__mkOffset = offset;
      btn.__mkIsBlack = isBlack;
      btn.__mkHint = hint;
      btn.__mkNote = noteSpan;
      btn.__mkMidi = BASE_MIDI + offset;
      btn.__mkKeyHeld = false;
      btn.__mkKeyHeldMidi = null;
      this._bindKeyAccessibility(btn);

      if (isBlack) {
        var leftPct = whiteIdx * whiteWidthPct;
        btn.style.left = leftPct.toFixed(4) + '%';
        btn.style.width = (whiteWidthPct * 0.64).toFixed(4) + '%';
        blackLayer.appendChild(btn);
      } else {
        whiteLayer.appendChild(btn);
        whiteIdx += 1;
      }

      this._keyEls.push(btn);
    }

    this.container.appendChild(whiteLayer);
    this.container.appendChild(blackLayer);
  };

  MelodicKeyboardUI.prototype._bindKeyAccessibility = function (btn) {
    var self = this;
    var isActivationKey = function (event) {
      return event && (event.key === 'Enter' || event.key === ' ');
    };
    var releaseHeldKey = function () {
      if (!btn.__mkKeyHeld) return;
      btn.__mkKeyHeld = false;
      var midi = isFiniteNumber(btn.__mkKeyHeldMidi) ? btn.__mkKeyHeldMidi : btn.__mkMidi;
      btn.__mkKeyHeldMidi = null;
      self._releaseKey(midi, null, btn);
    };
    var onKeyDown = function (event) {
      if (self._destroyed || !isActivationKey(event)) return;
      if (event.repeat) return;
      event.preventDefault();
      if (btn.__mkKeyHeld) return;
      btn.__mkKeyHeld = true;
      btn.__mkKeyHeldMidi = btn.__mkMidi;
      self._pressKey(btn, null);
    };
    var onKeyUp = function (event) {
      if (!isActivationKey(event)) return;
      event.preventDefault();
      releaseHeldKey();
    };
    var onBlur = function () { releaseHeldKey(); };

    btn.addEventListener('keydown', onKeyDown);
    btn.addEventListener('keyup', onKeyUp);
    btn.addEventListener('blur', onBlur);
    this._cleanups.push(function () {
      btn.removeEventListener('keydown', onKeyDown);
      btn.removeEventListener('keyup', onKeyUp);
      btn.removeEventListener('blur', onBlur);
      btn.__mkKeyHeld = false;
      btn.__mkKeyHeldMidi = null;
    });
  };

  MelodicKeyboardUI.prototype._keyFromPoint = function (clientX, clientY) {
    if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return null;
    if (!isFiniteNumber(clientX) || !isFiniteNumber(clientY)) return null;
    var target = document.elementFromPoint(clientX, clientY);
    while (target && target !== this.container) {
      if (target.__mkOffset !== undefined) return target;
      target = target.parentNode;
    }
    return null;
  };

  MelodicKeyboardUI.prototype._pressKey = function (keyEl, pointerId) {
    if (!keyEl || this._destroyed) return;
    var midi = keyEl.__mkMidi;
    var mode = this.store.get('playMode') || 'solo';
    if (mode === 'chords') return;
    this.setActiveNote(midi);
    this._invoke('onSoloNoteOn', midi, 0.88, {
      source: 'piano',
      mode: mode,
      note: noteLabel(midi),
      pointerId: pointerId,
    });
  };

  MelodicKeyboardUI.prototype._releaseKey = function (midi, pointerId, excludeBtn) {
    if (!isFiniteNumber(midi) || this._destroyed) return;
    if (this._isMidiStillHeld(midi, pointerId, excludeBtn)) return;
    var mode = this.store.get('playMode') || 'solo';
    this.clearActiveNote(midi);
    this._invoke('onSoloNoteOff', midi, {
      source: 'piano',
      mode: mode,
      note: noteLabel(midi),
      pointerId: pointerId,
    });
  };

  MelodicKeyboardUI.prototype._bindPointerGliss = function () {
    var self = this;
    var el = this.container;

    var onDown = function (event) {
      if (self._destroyed) return;
      if (typeof event.button === 'number' && event.button !== 0) return;
      var keyEl = event.target && event.target.__mkOffset !== undefined
        ? event.target
        : (event.target && event.target.parentNode && event.target.parentNode.__mkOffset !== undefined
          ? event.target.parentNode
          : self._keyFromPoint(event.clientX, event.clientY));
      if (!keyEl) return;
      event.preventDefault();
      if (typeof el.setPointerCapture === 'function' && event.pointerId !== undefined) {
        try { el.setPointerCapture(event.pointerId); } catch (err) { /* noop */ }
      }
      if (self._pointerNotes) {
        self._pointerNotes.set(event.pointerId, keyEl.__mkMidi);
      }
      self._pressKey(keyEl, event.pointerId);
    };

    var onMove = function (event) {
      if (self._destroyed || !self._pointerNotes || !self._pointerNotes.has(event.pointerId)) return;
      event.preventDefault();
      var keyEl = self._keyFromPoint(event.clientX, event.clientY);
      var prevMidi = self._pointerNotes.get(event.pointerId);
      if (!keyEl) return;
      var nextMidi = keyEl.__mkMidi;
      if (nextMidi === prevMidi) return;
      self._pointerNotes.set(event.pointerId, nextMidi);
      self._releaseKey(prevMidi, event.pointerId, null);
      self._pressKey(keyEl, event.pointerId);
    };

    var onEnd = function (event) {
      if (!self._pointerNotes || !self._pointerNotes.has(event.pointerId)) return;
      var midi = self._pointerNotes.get(event.pointerId);
      self._pointerNotes.delete(event.pointerId);
      if (typeof el.releasePointerCapture === 'function' && event.pointerId !== undefined) {
        try { el.releasePointerCapture(event.pointerId); } catch (err) { /* noop */ }
      }
      self._releaseKey(midi, event.pointerId, null);
    };

    var onContextMenu = function (event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onEnd);
    el.addEventListener('pointercancel', onEnd);
    el.addEventListener('lostpointercapture', onEnd);
    el.addEventListener('contextmenu', onContextMenu);

    this._cleanups.push(function () {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onEnd);
      el.removeEventListener('pointercancel', onEnd);
      el.removeEventListener('lostpointercapture', onEnd);
      el.removeEventListener('contextmenu', onContextMenu);
    });
  };

  MelodicKeyboardUI.prototype._bindStore = function () {
    var self = this;
    if (typeof this.store.subscribeAll === 'function') {
      var unsub = this.store.subscribeAll(function (id) {
        if (self._destroyed || TRACKED_PARAMS.indexOf(id) === -1) return;
        self.syncAll();
      });
      if (typeof unsub === 'function') this._unsubscribers.push(unsub);
    }
  };

  MelodicKeyboardUI.prototype.syncAll = function () {
    var mode = this.store.get('playMode') || 'chords';
    var visible = mode !== 'chords';
    if (this.dock) this.dock.hidden = !visible;

    var polyMode = this.store.get('keyboardPolyMode') === 'poly' ? 'poly' : 'mono';
    var matrixRole = this.store.get('melodicMatrixRole') === 'notes' ? 'notes' : 'chords';
    if (this.titleEl) {
      this.titleEl.textContent = mode === 'harp_env' ? 'HARP ENV · SONICSTRINGS' : 'KEYBOARD · OM-84';
    }
    if (this.subEl) {
      var voiceText = mode === 'harp_env' ? 'ENV ARPA' : (polyMode === 'mono' ? 'MONO (OM-84)' : 'POLY');
      var matText = matrixRole === 'chords' ? 'ACORDES EN VIVO' : 'MATRIZ NOTAS';
      this.subEl.textContent = voiceText + ' · ' + matText;
    }

    var octShift = Math.round(Number(this.store.get('octaveShift')) || 0);
    var soloRoot = this.store.get('soloRoot') || 'C';
    var soloScale = this.store.get('soloScale') || 'major';
    var showQwerty = this.store.get('showQwerty') !== false;
    var scalePcs = buildScalePcSet(soloRoot, soloScale);

    this._keyByMidi = Object.create(null);
    for (var i = 0; i < this._keyEls.length; i++) {
      var btn = this._keyEls[i];
      var midi = BASE_MIDI + octShift * 12 + btn.__mkOffset;
      var lbl = noteLabel(midi);
      var pc = ((midi % 12) + 12) % 12;
      btn.__mkMidi = midi;
      this._keyByMidi[midi] = btn;
      btn.setAttribute('data-midi', String(midi));
      btn.setAttribute('data-note', lbl);
      btn.setAttribute('aria-label', 'Tecla ' + lbl + (showQwerty && QWERTY_LABELS[btn.__mkOffset] ? ' (' + QWERTY_LABELS[btn.__mkOffset] + ')' : ''));
      btn.classList.toggle('in-scale', !!scalePcs[pc]);
      btn.classList.toggle('is-root', pc === (ROOT_TO_PC[soloRoot] || 0));
      btn.classList.toggle('is-active', !!this._activeMidis[midi]);
      btn.setAttribute('aria-pressed', this._activeMidis[midi] ? 'true' : 'false');
      if (btn.__mkNote) btn.__mkNote.textContent = btn.__mkIsBlack ? '' : (pc === 0 ? lbl : NOTE_NAMES[pc]);
      if (btn.__mkHint) {
        btn.__mkHint.textContent = showQwerty ? (QWERTY_LABELS[btn.__mkOffset] || '') : '';
        btn.__mkHint.hidden = !showQwerty || !QWERTY_LABELS[btn.__mkOffset];
      }
    }
  };

  MelodicKeyboardUI.prototype.setActiveNote = function (midi) {
    if (!isFiniteNumber(midi)) return;
    var key = Math.round(midi);
    this._activeMidis[key] = true;
    var el = this._keyByMidi[key];
    if (el) {
      el.classList.add('is-active');
      el.setAttribute('aria-pressed', 'true');
    }
  };

  MelodicKeyboardUI.prototype.clearActiveNote = function (midi) {
    if (midi === undefined) {
      this.clearAll();
      return;
    }
    var key = Math.round(midi);
    delete this._activeMidis[key];
    var el = this._keyByMidi[key];
    if (el) {
      el.classList.remove('is-active');
      el.setAttribute('aria-pressed', 'false');
    }
  };

  MelodicKeyboardUI.prototype.clearAll = function () {
    this._activeMidis = Object.create(null);
    for (var i = 0; i < this._keyEls.length; i++) {
      this._keyEls[i].classList.remove('is-active');
      this._keyEls[i].setAttribute('aria-pressed', 'false');
    }
  };

  MelodicKeyboardUI.prototype.destroy = function () {
    this._destroyed = true;
    for (var u = 0; u < this._unsubscribers.length; u++) {
      if (typeof this._unsubscribers[u] === 'function') this._unsubscribers[u]();
    }
    this._unsubscribers = [];
    for (var c = 0; c < this._cleanups.length; c++) {
      if (typeof this._cleanups[c] === 'function') this._cleanups[c]();
    }
    this._cleanups = [];
    if (this._pointerNotes) this._pointerNotes.clear();
    this._activeMidis = Object.create(null);
    this._keyEls = [];
    this._keyByMidi = Object.create(null);
    if (this.container && typeof this.container.removeChild === 'function') {
      while (this.container.firstChild) {
        this.container.removeChild(this.container.firstChild);
      }
    }
  };

  MelodicKeyboardUI.BASE_MIDI = BASE_MIDI;
  MelodicKeyboardUI.KEY_COUNT = KEY_COUNT;
  MelodicKeyboardUI.QWERTY_LABELS = QWERTY_LABELS;
  MelodicKeyboardUI.MelodicKeyboardUI = MelodicKeyboardUI;
  return MelodicKeyboardUI;
});