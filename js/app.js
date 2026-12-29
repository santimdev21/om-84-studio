/*!
 * OM-84 Studio — Orquestador Central (T6.2)
 *
 * Conecta todas las piezas de OM-84 Studio:
 *   ParameterStore + ChordMemorySequencer + OmniUI + OmniKnobControl + OmniInputHandlers
 *   + SynthEngine + NeuralAnalogStage + RhythmEngine + EffectsChain + WavRecorder.
 *
 * Responsabilidades:
 *   - Inicialización perezosa de AudioContext y del grafo maestro al encender POWER
 *     o al primer gesto interactivo (política de autoplay de los navegadores):
 *       SynthEngine.outputNode -> NeuralAnalogStage -> EffectsChain
 *       -> AudioContext.destination (tap post-limitador -> WavRecorder).
 *       RhythmEngine.outputNode -> synthEngine.getDrumInputNode() (mixBus)
 *       -> master compartido del SynthEngine -> SynthEngine.outputNode.
 *   - Lógica completa de los 3 modos:
 *       chords   : 84 acordes, MEMORY, AUTO-BASS, SYNCHRO START, CHORD MEMORY
 *                  sincronizado al downbeat, Strumplate de 12 bandas.
 *       solo     : 36 botones + Strumplate + QWERTY/MIDI -> noteOnSolo/noteOffSolo.
 *       harp_env : 36 botones + Strumplate + QWERTY/MIDI -> triggerHarpNote con
 *                  HARP SUSTAIN y VOICE 1/2.
 *   - Conmutación limpia de modo y apagado: panicAllNotesOff() + limpieza de UI.
 *   - Grabación REC WAV (inicio/parada/descarga y temporizador en vivo) y badge
 *     GRU / ANALOG de la etapa neuronal.
 *   - Sincronización bidireccional UI <-> ParameterStore <-> Audio.
 *
 * VST3-Ready: toda la UI y los handlers de entrada solo hablan con ParameterStore
 * y callbacks de alto nivel; este archivo es el único punto de unión con Web Audio.
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniApp = OmniApp (auto-inicialización en DOMContentLoaded)
 *   - Node.js:   module.exports = OmniApp
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root, {
      State: require('./state/parameterStore.js'),
      Theory: require('./music/theory.js'),
      ChordMemory: require('./music/chordMemory.js'),
      DefaultModels: require('./models/defaultModels.js'),
      SynthEngine: require('./audio/synthEngine.js'),
      NeuralStage: require('./audio/neuralStage.js'),
      RhythmEngine: require('./audio/rhythmEngine.js'),
      EffectsChain: require('./audio/effectsChain.js'),
      WavRecorder: require('./audio/wavRecorder.js'),
      ButtonFoley: require('./audio/buttonFoley.js'),
      KnobControl: require('./ui/knobControl.js'),
      OmniUI: require('./ui/omnichordUI.js'),
      InputHandlers: require('./input/inputHandlers.js'),
    });
  } else {
    root.OmniApp = factory(root, null);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, injectedDeps) {
  'use strict';

  var MAX_STRUM_BANDS = 12;
  var SOLO_STRUM_RELEASE_SEC = 0.32;
  var REC_FALLBACK_CHECK_MS = 250;
  var NEURAL_WATCH_MS = 500;
  // INVARIANT (auditoría Fase 13): los clunks de POWER duran 180–185 ms y con
  // micro-pitch −2.5% quedan por debajo de ~190 ms; 220 ms garantiza que el
  // clunk del propio apagado suene completo (ctx running) antes de suspender.
  var POWER_OFF_SUSPEND_DELAY_MS = 220;

  var UPPER_RHYTHMS = Object.freeze(['rock1', 'rock2', 'disco', 'latin', 'country']);
  var LOWER_RHYTHMS = Object.freeze(['march', 'tango', 'blues', 'swing', 'waltz']);

  // === Utilidades =============================================================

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

  function resolveDep(name, rootKey) {
    if (injectedDeps && injectedDeps[name] !== undefined && injectedDeps[name] !== null) {
      return injectedDeps[name];
    }
    if (root && root[rootKey] !== undefined && root[rootKey] !== null) {
      return root[rootKey];
    }
    return null;
  }

  function getLocationProtocol() {
    if (root && root.location && typeof root.location.protocol === 'string') {
      return root.location.protocol;
    }
    if (typeof location !== 'undefined' && location && typeof location.protocol === 'string') {
      return location.protocol;
    }
    return '';
  }

  // === Constructor OmniApp ====================================================

  /**
   * @param {Object} [options] Opciones avanzadas/pruebas:
   *   { store, theory, chordMemory, ui, inputHandlers, autoInitMidi, keyboardTarget,
   *     attachKeyboard, attachBlur, autoBindFirstGesture, buttonFoleyCtor }
   */
  function OmniApp(options) {
    if (!(this instanceof OmniApp)) return new OmniApp(options);
    options = options || {};
    this.options = options;
    this._destroyed = false;
    this._powerOffSuspendTimer = null;

    // --- 1. ParameterStore -------------------------------------------------
    var StateModule = resolveDep('State', 'OmniState');
    if (options.store && isStoreLike(options.store)) {
      this.store = options.store;
    } else if (StateModule) {
      if (typeof StateModule.createParameterStore === 'function') {
        this.store = StateModule.createParameterStore();
      } else if (typeof StateModule.ParameterStore === 'function') {
        this.store = new StateModule.ParameterStore();
      } else {
        throw new Error('OmniApp: ParameterStore no disponible');
      }
    } else {
      throw new Error('OmniApp: OmniState no disponible');
    }
    if (root && typeof root === 'object') root.__omniStore = this.store;

    this.theory = options.theory || resolveDep('Theory', 'OmniTheory') || null;

    // --- 2. ChordMemorySequencer ------------------------------------------
    if (options.chordMemory && typeof options.chordMemory.toggleRecord === 'function') {
      this.chordMemory = options.chordMemory;
    } else {
      var ChordMemoryCtor = resolveDep('ChordMemory', 'OmniChordMemory');
      if (typeof ChordMemoryCtor !== 'function' && ChordMemoryCtor &&
          typeof ChordMemoryCtor.ChordMemorySequencer === 'function') {
        ChordMemoryCtor = ChordMemoryCtor.ChordMemorySequencer;
      }
      this.chordMemory = typeof ChordMemoryCtor === 'function'
        ? new ChordMemoryCtor()
        : null;
    }

    // --- 3. Estado de ejecución / audio -----------------------------------
    this.ui = null;
    this.inputHandlers = null;
    this.audioCtx = null;
    this.synth = null;
    this.neuralStage = null;
    this.effects = null;
    this.rhythm = null;
    this.recorder = null;
    this.buttonFoley = null;

    this._audioPromise = null;
    this._audioReady = false;
    this._audioCleanup = null;
    this._unsubscribers = [];
    this._timers = [];
    this._strumTimers = [];
    this._strumTimersByMidi = Object.create(null);
    this._recTimerId = null;
    this._recBusy = false;
    this._neuralWatchTimer = null;
    this._lastNeuralMode = null;
    this._lastChordMemoryState = this.chordMemory &&
      typeof this.chordMemory.getState === 'function' ? this.chordMemory.getState() : 'idle';
    this._chordMemoryFirstDownbeatPending = false;
    this._syncingRhythmBank = false;
    this._syncingMemoryMode = false;

    // Estado de acordes y notas.
    this.activeChord = null;
    this._heldChords = Object.create(null);
    this._heldChordSources = Object.create(null);
    this._heldChordQuality = Object.create(null);
    this._heldChordStack = [];
    // Fase 16: pila de notas retenidas para prioridad monofónica real OM-84 (KEYBOARD).
    this._monoHeldNotes = [];
    this._monoHeldVelocity = Object.create(null);

    // --- 4. Callbacks de alto nivel (UI + InputHandlers) -------------------
    this.callbacks = this._buildCallbacks();

    // --- 5. UI + perillas --------------------------------------------------
    var OmniUICtor = resolveDep('OmniUI', 'OmniUI');
    var KnobControl = resolveDep('KnobControl', 'OmniKnobControl');
    if (options.ui) {
      this.ui = options.ui;
    } else if (typeof document !== 'undefined' && OmniUICtor) {
      try {
        var uiOpts = {
          store: this.store,
          theory: this.theory,
          chordMemory: this.chordMemory,
          callbacks: this.callbacks,
        };
        if (typeof OmniUICtor.init === 'function') {
          this.ui = OmniUICtor.init(uiOpts);
        } else {
          this.ui = new OmniUICtor(uiOpts);
        }
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[OmniApp] Error al inicializar la UI:', err);
        }
        this.ui = null;
      }
    }
    if (this.ui && typeof this.ui.callbacks !== 'object') {
      try { this.ui.callbacks = this.callbacks; } catch (err) { /* UI mínima */ }
    }
    if (this.ui && typeof this.ui.setChordMemory === 'function' && this.chordMemory &&
        this.ui.chordMemory !== this.chordMemory) {
      try { this.ui.setChordMemory(this.chordMemory); } catch (err) { /* noop */ }
    }
    // T17.11: OmniUI ya ejecutó KnobControl.initAll(); solo es fallback si no hay UI.
    if (!this.ui && typeof document !== 'undefined' && KnobControl &&
        typeof KnobControl.initAll === 'function') {
      try { KnobControl.initAll(this.store, document); } catch (err) { /* perillas opcionales */ }
    }

    // Indicación temprana coherente en file:// (se confirmará con stage.getMode()).
    if (this.ui && typeof this.ui.setNeuralMode === 'function' &&
        getLocationProtocol() === 'file:') {
      try { this.ui.setNeuralMode('fallback-analog'); } catch (err) { /* noop */ }
    }

    // --- 6. Entradas QWERTY / Web MIDI -------------------------------------
    var InputCtor = resolveDep('InputHandlers', 'OmniInputHandlers');
    if (options.inputHandlers) {
      this.inputHandlers = options.inputHandlers;
    } else if (typeof InputCtor === 'function') {
      try {
        this.inputHandlers = new InputCtor({
          store: this.store,
          theory: this.theory,
          callbacks: this._buildInputCallbacks(),
          autoInitMidi: options.autoInitMidi !== false,
          target: options.keyboardTarget !== undefined
            ? options.keyboardTarget
            : (typeof window !== 'undefined' ? window : null),
          attachKeyboard: options.attachKeyboard !== false,
          attachBlur: options.attachBlur !== false,
        });
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[OmniApp] Error al inicializar las entradas:', err);
        }
        this.inputHandlers = null;
      }
    }

    // --- 7. Suscripciones y gesto inicial ----------------------------------
    this._bindChordMemory();
    this._bindSubscriptions();
    if (options.autoBindFirstGesture !== false) this._bindFirstGesture();

    // Exponer instancia para QA / pruebas de integración.
    if (root && typeof root === 'object') {
      root.__omniApp = this;
    }
  }

  // === Callbacks ==============================================================

  OmniApp.prototype._buildCallbacks = function () {
    var self = this;
    return {
      onChordPress: function (rootName, quality, meta) {
        self._handleChordPress(rootName, quality, meta);
      },
      onChordRelease: function (rootName, meta) {
        self._handleChordRelease(rootName, meta);
      },
      onSoloNoteOn: function (midi, velocity, meta) {
        self._handleSoloNoteOn(midi, velocity, meta);
      },
      onSoloNoteOff: function (midi, meta) {
        self._handleSoloNoteOff(midi, meta);
      },
      onStrumBand: function (index, meta) {
        self._handleStrumBand(index, meta);
      },
      onMuteHarp: function () {
        self._handleMuteHarp();
      },
      onRecToggle: function () {
        self.toggleRecording();
      },
      onChordMemoryStep: function (chord) {
        self._handleChordMemoryStep(chord);
      },
      onChordMemoryAction: function () {
        // OmniUI resuelve las acciones directamente sobre ChordMemorySequencer.
      },
      onRhythmButtonPress: function (slotIndex) {
        self._handleRhythmButtonPress(slotIndex);
      },
      onChordMemoryHardwareAction: function (buttonName, meta) {
        self._handleChordMemoryHardwareAction(buttonName, meta);
      },
      onMatrixKeyDown: function (meta) {
        if (meta && meta.source === 'midi') return;
        self._playButtonClick('chordDown');
      },
      onMatrixKeyUp: function (meta) {
        if (meta && (meta.source === 'midi' || meta.latched)) return;
        if (self._shouldLatchChord()) return;
        self._playButtonClick('chordUp');
      },
      onButtonInteract: function (kind) {
        self._playButtonClick(kind === 'power' ? 'power' : 'switch');
      },
      getOutputLevel: function () {
        return self.getOutputLevel();
      },
    };
  };

  OmniApp.prototype._buildInputCallbacks = function () {
    var self = this;
    return {
      onChordPress: function (rootName, quality, meta) {
        self._handleChordPress(rootName, quality, meta);
      },
      onChordRelease: function (rootName, meta) {
        self._handleChordRelease(rootName, meta);
      },
      onSoloNoteOn: function (midi, velocity, meta) {
        if (self.ui && self.store.get('power') === true && meta && meta.source !== 'matrix' &&
            typeof self.ui.setActiveNote === 'function') {
          self.ui.setActiveNote(midi, { index: meta.index });
        }
        self._handleSoloNoteOn(midi, velocity, meta);
      },
      onSoloNoteOff: function (midi, meta) {
        if (self.ui && self.store.get('power') === true && meta && meta.source !== 'matrix' &&
            typeof self.ui.clearActiveNote === 'function') {
          self.ui.clearActiveNote(midi);
        }
        self._handleSoloNoteOff(midi, meta);
      },
      onStrumBand: function (index, meta) {
        // Delegar en OmniUI si existe para reutilizar el flash visual y su callback.
        if (self.ui && typeof self.ui.triggerStrumBand === 'function') {
          self.ui.triggerStrumBand(index, meta);
        } else {
          self._handleStrumBand(index, meta);
        }
      },
      onMuteHarp: function () {
        if (self.ui && typeof self.ui.pressMute === 'function') {
          self.ui.pressMute();
        } else {
          self._handleMuteHarp();
        }
      },
      onPanic: function () {
        self._handlePanic();
      },
      onMatrixKeyDown: function (meta) {
        if (meta && meta.source === 'midi') return;
        self._playButtonClick('chordDown');
      },
      onMatrixKeyUp: function (meta) {
        if (meta && (meta.source === 'midi' || meta.latched)) return;
        if (self._shouldLatchChord()) return;
        self._playButtonClick('chordUp');
      },
      onRhythmToggle: function () {
        // La suscripción a `rhythmPlaying` del store arranca/para el ritmo.
        self._playButtonClick('power');
      },
      onMemoryToggle: function () {
        // La suscripción a `memory` del store suelta el acorde latch si procede.
        self._playButtonClick('switch');
      },
      onOctaveChange: function () {
        // OmniUI refresca la matriz al cambiar `octaveShift` desde el store.
        self._playButtonClick('switch');
      },
      onMidiStatus: function (label, connected) {
        if (self.ui && typeof self.ui.setMidiStatus === 'function') {
          self.ui.setMidiStatus(label, connected);
        }
      },
      onSustainPedal: function () {
        // El pedal sostiene notas en InputHandlers; no requiere nodos adicionales.
      },
    };
  };

  // === Integración con ChordMemory ===========================================

  OmniApp.prototype._bindChordMemory = function () {
    if (!this.chordMemory) return;
    if (typeof this.chordMemory.setRepeat === 'function' && this.store &&
        typeof this.store.get === 'function') {
      try {
        this.chordMemory.setRepeat(this.store.get('chordMemoryRepeat') !== false);
      } catch (err) { /* store mínimo */ }
    }
    if (typeof this.chordMemory.subscribe !== 'function') return;
    var self = this;
    try {
      var unsub = this.chordMemory.subscribe(function (snapshot) {
        self._onChordMemorySnapshot(snapshot);
      });
      if (typeof unsub === 'function') this._unsubscribers.push(unsub);
    } catch (err) {
      // Secuenciador mínimo sin suscripción opcional.
    }
  };

  OmniApp.prototype._onChordMemorySnapshot = function (snapshot) {
    if (this._destroyed || !snapshot) return;
    var state = snapshot.state || 'idle';
    var previous = this._lastChordMemoryState;
    this._lastChordMemoryState = state;

    // togglePlay() deja el índice en 0: el primer downbeat debe sonar el acorde
    // actual sin avanzar; los siguientes compases sí llaman a advanceStep().
    if (state === 'playing' && previous !== 'playing') {
      this._chordMemoryFirstDownbeatPending = true;
    } else if (state !== 'playing') {
      this._chordMemoryFirstDownbeatPending = false;
    }

    if (this.activeChord && this.activeChord.source === 'chord-memory') {
      var shouldStop = false;
      if (state !== 'playing') {
        if (previous === 'playing') shouldStop = true;        // PLAY -> IDLE
        else if (state === 'recording') shouldStop = true;    // REC sobre memoria
        else if (snapshot.count === 0) shouldStop = true;     // CLEAR / vacía
      }
      if (shouldStop) this._stopChordAndClear('chord-memory');
    }
  };

  OmniApp.prototype._handleChordMemoryStep = function (chord) {
    if (this._destroyed || !chord) return;
    if (!this._chordsAllowedInCurrentMode()) return;
    // Un STEP manual ya aplica el acorde actual; el próximo downbeat avanzará.
    this._chordMemoryFirstDownbeatPending = false;
    this._applyChordMemoryChord(chord);
  };

  OmniApp.prototype._applyChordMemoryChord = function (chord) {
    if (this._destroyed || !chord) return;
    if (this.ui && typeof this.ui.setActiveChord === 'function') {
      try { this.ui.setActiveChord(chord.root, chord.quality); } catch (err) { /* noop */ }
    }
    if (!this.store.get('power')) return;
    this._ensureAudio();
    this._playChord(chord.root, chord.quality, { source: 'chord-memory', latched: true });
  };

  // === Suscripciones al ParameterStore =======================================

  OmniApp.prototype._shouldLatchChord = function () {
    if (!this.store || typeof this.store.get !== 'function') return false;
    if (this.store.get('memory') === true) return true;
    return this.store.get('autoBass') !== false && this.store.get('rhythmPlaying') === true;
  };

  OmniApp.prototype._handleRhythmButtonPress = function (slotIndex) {
    if (this._destroyed) return;
    var idx = Math.floor(Number(slotIndex));
    if (!isFiniteNumber(idx) || idx < 0 || idx > 4) return;

    var bankLower = this.store.get('rhythmBank') === true;
    var styleId = bankLower ? LOWER_RHYTHMS[idx] : UPPER_RHYTHMS[idx];
    var currentStyle = this.store.get('rhythmStyle');
    var isPlaying = this.store.get('rhythmPlaying') === true;
    var isSynchro = this.store.get('synchroStart') === true;

    if (!this.store.get('power')) {
      this._playButtonClick('switch');
      this.store.set('rhythmStyle', styleId);
      return;
    }

    if (currentStyle === styleId && (isPlaying || isSynchro)) {
      this._playButtonClick('power');
      this.store.set('synchroStart', false);
      this.store.set('rhythmPlaying', false);
      return;
    }

    this._playButtonClick('switch');
    this.store.set('rhythmStyle', styleId);

    var autoBassOn = this.store.get('autoBass') !== false;
    if (autoBassOn && !this.activeChord && !isPlaying) {
      this.store.set('synchroStart', true);
    } else {
      this.store.set('synchroStart', false);
      this.store.set('rhythmPlaying', true);
    }
  };

  OmniApp.prototype._handleChordMemoryHardwareAction = function (buttonName, meta) {
    if (this._destroyed || !this.chordMemory) return;
    if (!this.store.get('power')) return;
    meta = meta || {};
    var editMode = this.store.get('chordMemoryMode') === true;

    if (!editMode) {
      // Modo OFF (reproducción): playback / repeat / step
      if (buttonName === 'rec') {
        if (typeof this.chordMemory.togglePlay === 'function') {
          var nextState = this.chordMemory.togglePlay();
          var rhythmActive = this.store.get('rhythmPlaying') === true;
          if (nextState === 'playing' && !rhythmActive) {
            var firstChord = typeof this.chordMemory.getCurrentChord === 'function'
              ? this.chordMemory.getCurrentChord() : null;
            if (firstChord) {
              this._chordMemoryFirstDownbeatPending = false;
              this._applyChordMemoryChord(firstChord);
            }
          }
        }
      } else if (buttonName === 'del') {
        this.store.set('chordMemoryRepeat', !this.store.get('chordMemoryRepeat'));
      } else if (buttonName === 'enter') {
        if (typeof this.chordMemory.advanceStep === 'function') {
          var stepChord = this.chordMemory.advanceStep();
          if (stepChord) this._handleChordMemoryStep(stepChord);
        }
      }
      return;
    }

    // Modo ON (programación): record / delete (Shift/long -> clear) / enter
    if (buttonName === 'rec') {
      if (typeof this.chordMemory.toggleRecord === 'function') {
        this.chordMemory.toggleRecord();
      }
    } else if (buttonName === 'del') {
      if (meta.clearAll || meta.shiftKey) {
        if (typeof this.chordMemory.clear === 'function') this.chordMemory.clear();
      } else if (typeof this.chordMemory.eraseLastStep === 'function') {
        this.chordMemory.eraseLastStep();
      }
    } else if (buttonName === 'enter') {
      if (!this.activeChord) return;
      var payload = { root: this.activeChord.root, quality: this.activeChord.quality };
      var cmState = typeof this.chordMemory.getState === 'function'
        ? this.chordMemory.getState() : 'idle';
      if (cmState === 'recording' && typeof this.chordMemory.recordChord === 'function') {
        this.chordMemory.recordChord(payload);
      } else if (typeof this.chordMemory.appendStep === 'function') {
        this.chordMemory.appendStep(payload);
      }
    }
  };

  OmniApp.prototype._bindSubscriptions = function () {
    var self = this;
    if (typeof this.store.subscribeAll === 'function') {
      var unsubAll = this.store.subscribeAll(function (id, value) {
        if (self._destroyed) return;
        self._onParamChange(id, value);
      });
      if (typeof unsubAll === 'function') this._unsubscribers.push(unsubAll);
    } else {
      var ids = ['power', 'playMode', 'rhythmPlaying', 'memory', 'autoBass', 'rhythmStyle',
        'rhythmBank', 'chordMemoryMode', 'chordMemoryRepeat', 'tempo', 'rhythmVolume',
        'synchroStart', 'harpSustain', 'chordVolume', 'harpVolume', 'soloVolume',
        'neuralEnabled', 'neuralDrive', 'warmth', 'chorusMix', 'delayMix', 'delayTime',
        'reverbMix', 'masterVolume', 'outputMode', 'buttonClicks',
        'circuitProfile', 'vintageTuning', 'melodicMatrixRole', 'keyboardPolyMode',
        'mainsHumEnabled'];
      for (var i = 0; i < ids.length; i++) {
        (function (id) {
          if (typeof self.store.subscribe === 'function') {
            var unsub = self.store.subscribe(id, function (value) {
              if (self._destroyed) return;
              self._onParamChange(id, value);
            });
            if (typeof unsub === 'function') self._unsubscribers.push(unsub);
          }
        })(ids[i]);
      }
    }
  };

  OmniApp.prototype._onParamChange = function (id, value) {
    if (id === 'power') {
      if (value) this._handlePowerOn();
      else this._handlePowerOff();
      return;
    }

    if (id === 'playMode') {
      this._handlePlayModeChange(value);
      return;
    }

    if (id === 'rhythmPlaying') {
      this._handleRhythmPlayingChange(!!value);
      return;
    }

    if (id === 'memory') {
      var memoryOn = !!value;
      if (!this._syncingMemoryMode && this.store.get('chordMemoryMode') !== memoryOn) {
        this._syncingMemoryMode = true;
        try { this.store.set('chordMemoryMode', memoryOn); } finally { this._syncingMemoryMode = false; }
      }
      if (!value && this.activeChord && this.activeChord.latched && !this._shouldLatchChord()) {
        this._playButtonClick('chordUp');
        this._stopChordAndClear('memory-off');
      }
      return;
    }

    if (id === 'buttonClicks') {
      if (this.buttonFoley && typeof this.buttonFoley.setEnabled === 'function') {
        try { this.buttonFoley.setEnabled(!!value); } catch (err) { /* noop */ }
      }
      return;
    }

    if (id === 'mainsHumEnabled') {
      if (this.synth && typeof this.synth.setMainsHumEnabled === 'function') {
        this.synth.setMainsHumEnabled(Boolean(value));
      }
      return;
    }

    if (id === 'chordMemoryRepeat') {
      if (this.chordMemory && typeof this.chordMemory.setRepeat === 'function') {
        try { this.chordMemory.setRepeat(!!value); } catch (err) { /* noop */ }
      }
      return;
    }

    if (id === 'chordMemoryMode') {
      var memModeOn = !!value;
      if (!memModeOn && this.chordMemory && typeof this.chordMemory.getState === 'function' &&
          this.chordMemory.getState() === 'recording' &&
          typeof this.chordMemory.stop === 'function') {
        try { this.chordMemory.stop(); } catch (err) { /* noop */ }
      }
      // Fase 15 (2A): BTN_MEM_POWER (ON/OFF) controla directamente el sustain indefinido (memory) desde el OM-84.
      if (!this._syncingMemoryMode && this.store.get('memory') !== memModeOn) {
        this._syncingMemoryMode = true;
        try { this.store.set('memory', memModeOn); } finally { this._syncingMemoryMode = false; }
      }
      return;
    }

    if (id === 'rhythmBank' && !this._syncingRhythmBank) {
      var curStyle = this.store.get('rhythmStyle');
      var upperIdx = UPPER_RHYTHMS.indexOf(curStyle);
      var lowerIdx = LOWER_RHYTHMS.indexOf(curStyle);
      var slotIdx = upperIdx !== -1 ? upperIdx : (lowerIdx !== -1 ? lowerIdx : 0);
      var pairedStyle = value ? LOWER_RHYTHMS[slotIdx] : UPPER_RHYTHMS[slotIdx];
      if (pairedStyle && pairedStyle !== curStyle) {
        this._syncingRhythmBank = true;
        try { this.store.set('rhythmStyle', pairedStyle); } finally { this._syncingRhythmBank = false; }
      }
      return;
    }

    if (id === 'rhythmStyle' && !this._syncingRhythmBank) {
      var shouldBeLower = LOWER_RHYTHMS.indexOf(value) !== -1;
      if (this.store.get('rhythmBank') !== shouldBeLower) {
        this._syncingRhythmBank = true;
        try { this.store.set('rhythmBank', shouldBeLower); } finally { this._syncingRhythmBank = false; }
      }
    }

    if (id === 'autoBass') {
      var autoBassOn = !!value;
      if (this._audioReady) {
        if (this.rhythm) this.rhythm.setAutoBass(autoBassOn);
        this._syncChordBassBus();
      }
      // Fase 15: si estaba armado synchroStart y pasa a chord only, arrancar inmediatamente.
      if (!autoBassOn && this.store.get('synchroStart') && this.store.get('power')) {
        this.store.set('synchroStart', false);
        this.store.set('rhythmPlaying', true);
      }
      // Si el acorde solo estaba sostenido por autoBass+ritmo y se apaga autoBass, liberarlo si no hay teclas pulsadas.
      if (!autoBassOn && !this._shouldLatchChord() && this.activeChord && this.activeChord.latched &&
          this.activeChord.source !== 'chord-memory' && this._heldChordStack.length === 0) {
        this._stopChordAndClear('autobass-off');
      }
      return;
    }

    if (id === 'melodicMatrixRole') {
      this._releaseAllSoloNotes();
      if (value === 'notes') {
        this._stopChordAndClear('matrix-role');
        this._heldChords = Object.create(null);
        this._heldChordSources = Object.create(null);
        this._heldChordQuality = Object.create(null);
        this._heldChordStack = [];
        if (this.chordMemory && typeof this.chordMemory.getState === 'function' &&
            this.chordMemory.getState() === 'playing' &&
            typeof this.chordMemory.stop === 'function') {
          try { this.chordMemory.stop(); } catch (err) { /* noop */ }
        }
      }
      return;
    }

    if (id === 'keyboardPolyMode') {
      this._releaseAllSoloNotes();
      return;
    }

    if (!this._audioReady) return;

    if (id === 'circuitProfile') {
      if (this.synth && typeof this.synth.setCircuitProfile === 'function') this.synth.setCircuitProfile(value);
      if (this.rhythm && typeof this.rhythm.setCircuitProfile === 'function') this.rhythm.setCircuitProfile(value);
      // T12.1: ambos perfiles comparten 3 notas × 4 octavas (12 contactos); las
      // bandas del Strumplate se recalculan al conmutar circuitProfile.
      if (this.theory && typeof this._refreshStrumplateBands === 'function') {
        this._refreshStrumplateBands();
      }
      return;
    }

    if (id === 'vintageTuning') {
      if (this.synth && typeof this.synth.setVintageTuning === 'function') this.synth.setVintageTuning(value);
      return;
    }

    if (id === 'outputMode') {
      if (this.synth && typeof this.synth.setOutputMode === 'function') this.synth.setOutputMode(value);
      return;
    }

    if (id === 'harpSustain') {
      if (this.synth && isFiniteNumber(value)) this.synth.setHarpSustain(value);
    } else if (id === 'chordVolume' || id === 'harpVolume' || id === 'soloVolume') {
      if (this.synth) {
        this.synth.setVolumes({
          chord: this.store.get('chordVolume'),
          harp: this.store.get('harpVolume'),
          solo: this.store.get('soloVolume'),
        });
      }
    } else if (id === 'rhythmStyle') {
      if (this.rhythm) {
        try { this.rhythm.setStyle(value); } catch (err) { /* valor ya validado por store */ }
      }
    } else if (id === 'tempo') {
      if (this.rhythm && isFiniteNumber(value)) this.rhythm.setTempo(value);
    } else if (id === 'rhythmVolume') {
      if (this.rhythm && isFiniteNumber(value)) this.rhythm.setVolume(value);
    } else if (id === 'synchroStart') {
      if (this.rhythm) this.rhythm.setSynchroStart(!!value);
    } else if (id === 'neuralEnabled') {
      if (this.neuralStage) this.neuralStage.setEnabled(!!value);
    } else if (id === 'neuralDrive') {
      if (this.neuralStage && isFiniteNumber(value)) {
        try { this.neuralStage.setDrive(value); } catch (err) { /* noop */ }
      }
    } else if (id === 'warmth' || id === 'chorusMix' || id === 'delayMix' ||
               id === 'delayTime' || id === 'reverbMix' || id === 'masterVolume') {
      if (this.effects) {
        try { this.effects.setParams(this._fxParamsFromStore()); } catch (err) { /* noop */ }
      }
    }
  };

  // === Energía, modos y ritmo =================================================

  OmniApp.prototype._suspendAudioContext = function () {
    var ctx = this.audioCtx;
    if (!ctx || typeof ctx.suspend !== 'function') return;
    try {
      if (ctx.state === 'running') {
        var suspended = ctx.suspend();
        if (suspended && typeof suspended.catch === 'function') suspended.catch(function () {});
      }
    } catch (err) { /* contexto ya cerrado */ }
  };

  /**
   * Aplaza la suspensión del AudioContext tras POWER OFF (220 ms) para que el
   * clunk mecánico del propio interruptor suene completo con el contexto aún
   * running. Si POWER vuelve a ON dentro de la ventana, el temporizador se
   * cancela y el contexto no se suspende.
   */
  OmniApp.prototype._schedulePowerOffSuspend = function () {
    var self = this;
    this._cancelPowerOffSuspend();
    this._powerOffSuspendTimer = setTimeout(function () {
      self._powerOffSuspendTimer = null;
      if (self._destroyed || self.store.get('power')) return;
      self._suspendAudioContext();
    }, POWER_OFF_SUSPEND_DELAY_MS);
  };

  OmniApp.prototype._cancelPowerOffSuspend = function () {
    if (this._powerOffSuspendTimer !== null) {
      clearTimeout(this._powerOffSuspendTimer);
      this._powerOffSuspendTimer = null;
    }
  };

  OmniApp.prototype._handlePowerOn = function () {
    if (this._destroyed) return;
    this._cancelPowerOffSuspend();
    var self = this;
    this._ensureAudio().then(function (ctx) {
      if (!ctx || self._destroyed) return;
      if (!self.store.get('power')) {
        self._schedulePowerOffSuspend();
        return;
      }
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        try {
          var resumed = ctx.resume();
          if (resumed && typeof resumed.then === 'function') {
            resumed.then(function () {
              if (self._destroyed || !self.store.get('power')) self._schedulePowerOffSuspend();
            }).catch(function () {});
          } else if (resumed && typeof resumed.catch === 'function') {
            resumed.catch(function () {});
          }
        } catch (err) { /* política de autoplay */ }
      }
      if (!self.store.get('power')) {
        self._schedulePowerOffSuspend();
        return;
      }
      if (self.store.get('rhythmPlaying') &&
          self.rhythm && !self.rhythm.isRunning()) {
        self.rhythm.start();
      }
      self._syncNeuralBadge(true);
    });
  };

  OmniApp.prototype._handlePowerOff = function () {
    if (this._destroyed) return;
    if (this.recorder && this.recorder.isRecording()) {
      this._stopRecordingNow('power-off');
    }
    if (this.store.get('synchroStart')) {
      try { this.store.set('synchroStart', false); } catch (err) { /* noop */ }
    }
    if (this.chordMemory && typeof this.chordMemory.stop === 'function') {
      try { this.chordMemory.stop(); } catch (err) { /* noop */ }
    }
    this._panicAllNotes('power-off', true);
    // Suspensión diferida: deja el ctx running ~220 ms para que el clunk del
    // propio interruptor POWER (foley 'power') suene completo al apagado.
    this._schedulePowerOffSuspend();
  };

  OmniApp.prototype._handlePlayModeChange = function () {
    var mode = this.store.get('playMode') || 'chords';
    var keepBacking = this.store.get('power') === true &&
      (this.store.get('melodicMatrixRole') || 'chords') === 'chords';

    // Fase 16: al pasar a KEYBOARD o HARP con la matriz 3D en ACORDES, conservar sonando
    // el acorde enclavado, CHORD MEMORY, Ritmo y Auto-Bass; solo liberar notas melódicas previas.
    this._clearStrumTimers();
    this._monoHeldNotes = [];
    this._monoHeldVelocity = Object.create(null);
    if (this.ui && typeof this.ui.clearActiveNote === 'function') {
      try { this.ui.clearActiveNote(); } catch (err) { /* noop */ }
    }
    if (this.synth && typeof this.synth.noteOffSolo === 'function') {
      try {
        var activeSoloKeys = this.synth.activeSolo ? Object.keys(this.synth.activeSolo) : [];
        for (var sk = 0; sk < activeSoloKeys.length; sk++) {
          this.synth.noteOffSolo(Number(activeSoloKeys[sk]));
        }
      } catch (err) { /* noop */ }
    }

    if (keepBacking) {
      return;
    }

    this._panicAllNotes('playMode', false);
    if (this.chordMemory && mode !== 'chords') {
      var state = typeof this.chordMemory.getState === 'function'
        ? this.chordMemory.getState() : 'idle';
      if (state === 'playing' || state === 'recording') {
        try { this.chordMemory.stop(); } catch (err) { /* noop */ }
      }
    }
  };

  OmniApp.prototype._syncChordBassBus = function () {
    if (!this.synth || typeof this.synth.setChordBassEnabled !== 'function') return;
    var autoBassOn = this.store.get('autoBass') !== false;
    var rhythmRunning = Boolean(this.store.get('rhythmPlaying')) ||
      Boolean(this.rhythm && typeof this.rhythm.isRunning === 'function' && this.rhythm.isRunning());
    this.synth.setChordBassEnabled(autoBassOn && !rhythmRunning);
  };

  OmniApp.prototype._handleRhythmPlayingChange = function (playing) {
    var self = this;
    if (!playing) {
      if (this.rhythm) {
        try { this.rhythm.stop(); } catch (err) { /* noop */ }
      }
      if (!this._shouldLatchChord() && this.activeChord && this.activeChord.latched &&
          this.activeChord.source !== 'chord-memory' && this._heldChordStack.length === 0) {
        this._stopChordAndClear('rhythm-stop');
      }
      this._syncChordBassBus();
      return;
    }
    if (!this.store.get('power')) {
      // Ritmo no puede sonar con el chasis apagado: revertir el toggle.
      if (!this._destroyed) {
        try { this.store.set('rhythmPlaying', false); } catch (err) { /* noop */ }
      }
      return;
    }
    this._ensureAudio().then(function () {
      if (self._destroyed || !self.store.get('power') || !self.store.get('rhythmPlaying')) return;
      if (self.rhythm && !self.rhythm.isRunning()) self.rhythm.start();
      self._syncChordBassBus();
    });
  };

  OmniApp.prototype._onRhythmStep = function (stepIndex, isDownbeat) {
    if (this._destroyed) return;
    if (this.ui && typeof this.ui.notifyRhythmStep === 'function') {
      try { this.ui.notifyRhythmStep(stepIndex, isDownbeat); } catch (err) { /* noop */ }
    }
    if (!isDownbeat) return;
    var allowCm = (this.store.get('playMode') || 'chords') === 'chords' ||
      (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
    if (!allowCm) return;
    if (!this.chordMemory || typeof this.chordMemory.getState !== 'function') {
      return;
    }
    if (this.chordMemory.getState() !== 'playing') return;

    var chord = null;
    if (this._chordMemoryFirstDownbeatPending) {
      this._chordMemoryFirstDownbeatPending = false;
      if (typeof this.chordMemory.getCurrentChord === 'function') {
        try { chord = this.chordMemory.getCurrentChord(); } catch (err) { chord = null; }
      }
      if (!chord && typeof this.chordMemory.advanceStep === 'function') {
        try { chord = this.chordMemory.advanceStep(); } catch (err) { chord = null; }
      }
    } else if (typeof this.chordMemory.advanceStep === 'function') {
      try { chord = this.chordMemory.advanceStep(); } catch (err) { chord = null; }
    }
    if (chord) this._applyChordMemoryChord(chord);
  };

  OmniApp.prototype._onChordPulse = function (velocity, when) {
    if (this._destroyed) return;
    if (this.ui && typeof this.ui.pulseRhythm === 'function') {
      try { this.ui.pulseRhythm(false); } catch (err) { /* noop */ }
    }
    var allowChordPulse = (this.store.get('playMode') || 'chords') === 'chords' ||
      (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
    if (this.activeChord && this.store.get('autoBass') !== false &&
        allowChordPulse &&
        this.synth && typeof this.synth.pulseChord === 'function') {
      try {
        if (isFiniteNumber(when)) this.synth.pulseChord(velocity, when);
        else this.synth.pulseChord(velocity);
      } catch (err) { /* noop */ }
    }
  };

  // === Audio perezoso y grafo maestro =========================================

  OmniApp.prototype._ensureAudio = function () {
    if (this._destroyed) return Promise.resolve(null);
    if (this._audioPromise) return this._audioPromise;

    var CtxCtor = root && (root.AudioContext || root.webkitAudioContext);
    if (typeof CtxCtor !== 'function') {
      // Entorno sin Web Audio (Node puro): no romper, simplemente no hay audio.
      this._audioPromise = Promise.resolve(null);
      return this._audioPromise;
    }

    var self = this;
    this._audioPromise = (async function () {
      var ctx = null;
      var synth = null;
      var neuralStage = null;
      var effects = null;
      var rhythm = null;
      var recorder = null;
      var partialDisposed = false;

      function destroyPartial() {
        if (partialDisposed) return;
        partialDisposed = true;
        if (recorder && typeof recorder.dispose === 'function') {
          try { recorder.dispose(); } catch (e) { /* noop */ }
        }
        if (rhythm) {
          if (typeof rhythm.destroy === 'function') {
            try { rhythm.destroy(); } catch (e) { /* noop */ }
          } else if (typeof rhythm.stop === 'function') {
            try { rhythm.stop(); } catch (e) { /* noop */ }
          }
        }
        if (effects && typeof effects.disconnect === 'function') {
          try { effects.disconnect(); } catch (e) { /* noop */ }
        }
        if (neuralStage && typeof neuralStage.disconnect === 'function') {
          try { neuralStage.disconnect(); } catch (e) { /* noop */ }
        }
        if (synth) {
          if (typeof synth.destroy === 'function') {
            try { synth.destroy(); } catch (e) { /* noop */ }
          } else if (typeof synth.panicAllNotesOff === 'function') {
            try { synth.panicAllNotesOff(); } catch (e) { /* noop */ }
          }
        }
        if (self.buttonFoley && typeof self.buttonFoley.destroy === 'function') {
          try { self.buttonFoley.destroy(); } catch (e) { /* noop */ }
        }
        self.buttonFoley = null;
        if (ctx && typeof ctx.close === 'function') {
          try {
            var closing = ctx.close();
            if (closing && typeof closing.catch === 'function') closing.catch(function () {});
          } catch (e) { /* ya cerrado */ }
        }
        if (ctx && self.audioCtx === ctx) self.audioCtx = null;
        if (synth && self.synth === synth) self.synth = null;
        if (neuralStage && self.neuralStage === neuralStage) self.neuralStage = null;
        if (effects && self.effects === effects) self.effects = null;
        if (rhythm && self.rhythm === rhythm) self.rhythm = null;
        if (recorder && self.recorder === recorder) self.recorder = null;
        self._audioReady = false;
      }

      self._audioCleanup = destroyPartial;

      function aborted() {
        if (!self._destroyed) return false;
        destroyPartial();
        self._audioCleanup = null;
        self._audioPromise = null;
        return true;
      }

      try {
        ctx = new CtxCtor();
        self.audioCtx = ctx;

        // Foley mecánico real: bus directo a ctx.destination (fuera de FX/WAV).
        self._initButtonFoley(ctx);

        // Desbloqueo dentro del gesto del usuario (sin promesas sin capturar).
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          try {
            var resumed = ctx.resume();
            if (resumed && typeof resumed.then === 'function') {
              resumed.then(function () {
                // Si POWER se apagó durante la carga, dejar el contexto suspendido
                // (diferido: el clunk del apagado debe poder sonar completo).
                if (self._destroyed || !self.store.get('power')) self._schedulePowerOffSuspend();
              }).catch(function () {});
            } else if (resumed && typeof resumed.catch === 'function') {
              resumed.catch(function () {});
            }
          } catch (err) { /* se reanudará al encender POWER */ }
        }

        var models = resolveDep('DefaultModels', 'OmniDefaultModels');
        var harmonics = null;
        var weights = null;
        if (models) {
          try {
            if (typeof models.loadHarmonicsModel === 'function') {
              harmonics = await models.loadHarmonicsModel();
            }
          } catch (err) { harmonics = null; }
          if (aborted()) return null;
          if (!harmonics && models.DEFAULT_HARMONICS) harmonics = models.DEFAULT_HARMONICS;
          try {
            if (typeof models.loadNeuralWeights === 'function') {
              weights = await models.loadNeuralWeights();
            }
          } catch (err) { weights = null; }
          if (aborted()) return null;
          if (!weights && models.DEFAULT_NEURAL_WEIGHTS) weights = models.DEFAULT_NEURAL_WEIGHTS;
        }
        if (aborted()) return null;

        var SynthCtor = resolveDep('SynthEngine', 'OmniSynthEngine');
        var NeuralCtor = resolveDep('NeuralStage', 'OmniNeuralStage');
        var RhythmCtor = resolveDep('RhythmEngine', 'OmniRhythmEngine');
        var EffectsCtor = resolveDep('EffectsChain', 'OmniEffectsChain');
        var RecorderCtor = resolveDep('WavRecorder', 'OmniWavRecorder');

        if (!harmonics) throw new Error('modelo armónico no disponible');
        if (typeof SynthCtor !== 'function') throw new Error('OmniSynthEngine no disponible');
        if (typeof NeuralCtor !== 'function') throw new Error('OmniNeuralStage no disponible');
        if (typeof RhythmCtor !== 'function') throw new Error('OmniRhythmEngine no disponible');
        if (typeof EffectsCtor !== 'function') throw new Error('OmniEffectsChain no disponible');
        if (typeof RecorderCtor !== 'function') throw new Error('OmniWavRecorder no disponible');

        // --- Grafo maestro ------------------------------------------------
        // SynthEngine.outputNode -> NeuralAnalogStage.input -> .output
        //   -> EffectsChain.input -> .output -> AudioContext.destination
        // RhythmEngine.outputNode -> SynthEngine.getDrumInputNode()/mixBus
        //   -> master compartido del perfil -> SynthEngine.outputNode
        synth = new SynthCtor(ctx, harmonics);
        neuralStage = new NeuralCtor(ctx);
        effects = new EffectsCtor(ctx, { params: self._fxParamsFromStore() });
        rhythm = new RhythmCtor(ctx, {
          synthEngine: synth,
          style: self.store.get('rhythmStyle') || 'rock1',
          tempo: self.store.get('tempo') || 112,
          volume: self.store.get('rhythmVolume'),
          autoBass: self.store.get('autoBass') !== false,
          circuitProfile: self.store.get('circuitProfile') || 'om84',
          bassNotes: self.activeChord ? self._currentBassNotes() : [],
        });

        synth.outputNode.connect(neuralStage.input);
        // T11.4: la batería entra al mixBus del SynthEngine (mismo master TA7222AP, EXT OUT y SPK 3.5").
        var drumTarget = null;
        if (synth && typeof synth.getDrumInputNode === 'function') {
          try { drumTarget = synth.getDrumInputNode(); } catch (err) { drumTarget = null; }
        }
        if (!drumTarget) drumTarget = neuralStage.input || (effects && effects.input) || ctx.destination;
        rhythm.outputNode.connect(drumTarget);
        neuralStage.output.connect(effects.input);
        effects.output.connect(ctx.destination);

        rhythm.setOnStep(function (stepIndex, isDownbeat) {
          self._onRhythmStep(stepIndex, isDownbeat);
        });
        rhythm.setOnChordPulse(function (velocity, when) {
          self._onChordPulse(velocity, when);
        });

        recorder = new RecorderCtor(ctx, effects.getTapNode(), {
          autoDownload: true,
          onAutoStop: function (result) {
            self._onRecorderAutoStop(result);
          },
        });

        self.synth = synth;
        self.neuralStage = neuralStage;
        self.effects = effects;
        self.rhythm = rhythm;
        self.recorder = recorder;
        self._audioReady = true;

        self._applyAllParamsToAudio();
        self._startNeuralBadgeWatch();

        // --- Etapa neuronal GRU / fallback analógico ----------------------
        try { await neuralStage.init(weights); } catch (err) { /* init nunca rechaza */ }
        if (aborted()) return null;
        if (typeof neuralStage.setEnabled === 'function') {
          neuralStage.setEnabled(self.store.get('neuralEnabled') !== false);
        }
        if (typeof neuralStage.setDrive === 'function' &&
            isFiniteNumber(self.store.get('neuralDrive'))) {
          try { neuralStage.setDrive(self.store.get('neuralDrive')); } catch (err) { /* noop */ }
        }
        self._syncNeuralBadge(true);

        // --- WavRecorder: precarga perezosa de worklet/fallback -----------
        if (typeof recorder.init === 'function') {
          try {
            var initResult = recorder.init();
            if (initResult && typeof initResult.catch === 'function') initResult.catch(function () {});
          } catch (err) { /* nunca debe tumbar la app */ }
        }

        // Reanudar acorde pendiente si el usuario tocó durante la carga.
        if (self.store.get('power') && self.activeChord &&
            self._chordsAllowedInCurrentMode()) {
          self._playChord(self.activeChord.root, self.activeChord.quality, {
            source: self.activeChord.source || 'audio-ready',
            latched: !!self.activeChord.latched,
          });
          self._tryTriggerSynchro();
        }

        if (self.store.get('power') && self.store.get('rhythmPlaying') &&
            !rhythm.isRunning()) {
          rhythm.start();
        }

        // Carrera ON->OFF durante la carga: no dejar el contexto sonando
        // (diferido 220 ms para no cortar el clunk del propio apagado).
        if (!self.store.get('power')) self._schedulePowerOffSuspend();

        self._audioCleanup = null;
        return ctx;
      } catch (err) {
        if (typeof console !== 'undefined' && typeof console.error === 'function') {
          console.error('[OmniApp] No se pudo inicializar el audio:', err);
        }
        destroyPartial();
        self._audioCleanup = null;
        self._audioPromise = null;
        return null;
      }
    })();

    return this._audioPromise;
  };

  /**
   * Crea el motor de foley con el AudioContext recién creado, sincroniza
   * `buttonClicks`, precarga los WAV y tolera la ausencia del módulo.
   */
  OmniApp.prototype._initButtonFoley = function (ctx) {
    if (this.buttonFoley && typeof this.buttonFoley.destroy === 'function') {
      try { this.buttonFoley.destroy(); } catch (err) { /* noop */ }
    }
    this.buttonFoley = null;
    if (!ctx) return null;

    var FoleyCtor = this.options && Object.prototype.hasOwnProperty.call(this.options, 'buttonFoleyCtor')
      ? this.options.buttonFoleyCtor
      : resolveDep('ButtonFoley', 'OmniButtonFoley');
    if (typeof FoleyCtor !== 'function') return null;

    try {
      var foley = new FoleyCtor(ctx);
      if (foley && typeof foley.setEnabled === 'function') {
        foley.setEnabled(this.store.get('buttonClicks') !== false);
      }
      if (foley && typeof foley.preload === 'function') {
        var preload = foley.preload();
        if (preload && typeof preload.catch === 'function') preload.catch(function () {});
      }
      this.buttonFoley = foley || null;
      return this.buttonFoley;
    } catch (err) {
      this.buttonFoley = null;
      return null;
    }
  };

  /**
   * Dispara un sonido mecánico de botón ('chordDown' | 'chordUp' | 'switch' | 'power').
   * Funciona incluso con el chasis apagado (POWER OFF): despierta brevemente el
   * AudioContext o inicializa el foley bajo demanda y vuelve a suspender si POWER sigue OFF.
   */
  OmniApp.prototype._playButtonClick = function (kind) {
    if (this._destroyed) return false;
    if (this.store && this.store.get('buttonClicks') === false) return false;

    var self = this;
    var foley = this.buttonFoley;

    // Si el OM nunca se ha encendido todavía en esta sesión (browser real), inicializar
    // el foley bajo demanda al primer clic para que los botones suenen también apagados.
    if (!foley) {
      var hasBrowserAudio = typeof root !== 'undefined' &&
        (typeof root.AudioContext === 'function' || typeof root.webkitAudioContext === 'function');
      if (!hasBrowserAudio || this._audioPromise) return false;
      var ctor = this.options && Object.prototype.hasOwnProperty.call(this.options, 'buttonFoleyCtor')
        ? this.options.buttonFoleyCtor
        : resolveDep('ButtonFoley', 'OmniButtonFoley');
      if (typeof ctor !== 'function') return false;
      this._ensureAudio().then(function () {
        if (self._destroyed || !self.buttonFoley) return;
        if (self.store && self.store.get('buttonClicks') === false) return;
        var p = typeof self.buttonFoley.preload === 'function' ? self.buttonFoley.preload() : null;
        var fire = function () {
          if (self._destroyed || !self.buttonFoley) return;
          if (self.audioCtx && self.audioCtx.state === 'suspended' && typeof self.audioCtx.resume === 'function') {
            try {
              var resumePromise = self.audioCtx.resume();
              if (resumePromise && typeof resumePromise.catch === 'function') {
                resumePromise.catch(function () {});
              }
            } catch (err) { /* noop */ }
          }
          try { self.buttonFoley.play(kind); } catch (err) { /* noop */ }
          if (!self.store.get('power')) self._schedulePowerOffSuspend();
        };
        if (p && typeof p.then === 'function') p.then(fire, fire);
        else fire();
      }).catch(function () {});
      return true;
    }

    if (typeof foley.play !== 'function') return false;

    // Si el chasis está apagado y el AudioContext quedó suspendido, reanudar
    // momentáneamente para el clic físico y reprogramar la suspensión diferida.
    var ctx = this.audioCtx;
    var isPowerOff = this.store && !this.store.get('power');
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        var res = ctx.resume();
        if (res && typeof res.then === 'function') {
          res.then(function () {
            if (self._destroyed || !self.buttonFoley) return;
            try { self.buttonFoley.play(kind); } catch (err) { /* noop */ }
            if (self.store && !self.store.get('power')) self._schedulePowerOffSuspend();
          }).catch(function () {});
          return true;
        }
      } catch (err) { /* noop */ }
    }

    try {
      var played = foley.play(kind);
      if (isPowerOff && ctx) this._schedulePowerOffSuspend();
      return played;
    } catch (err) {
      return false;
    }
  };

  OmniApp.prototype._fxParamsFromStore = function () {
    return {
      warmth: this.store.get('warmth'),
      chorusMix: this.store.get('chorusMix'),
      delayMix: this.store.get('delayMix'),
      delayTime: this.store.get('delayTime'),
      reverbMix: this.store.get('reverbMix'),
      masterVolume: this.store.get('masterVolume'),
    };
  };

  OmniApp.prototype._currentBassNotes = function (rootName, quality) {
    var rootVal = rootName;
    var qualVal = quality;
    if (!rootVal || !qualVal) {
      if (this.activeChord) {
        rootVal = this.activeChord.root;
        qualVal = this.activeChord.quality;
      } else {
        return [];
      }
    }
    if (this.theory && typeof this.theory.getBassPatternMidi === 'function') {
      try { return this.theory.getBassPatternMidi(rootVal, qualVal); } catch (err) { /* fallback */ }
    }
    return [];
  };

  OmniApp.prototype._applyAllParamsToAudio = function () {
    if (!this._audioReady) return;
    var s = this.store;
    if (this.synth) {
      if (typeof this.synth.setCircuitProfile === 'function') {
        this.synth.setCircuitProfile(s.get('circuitProfile') || 'om84');
      }
      if (typeof this.synth.setVintageTuning === 'function') {
        this.synth.setVintageTuning(s.get('vintageTuning') || 'studio440');
      }
      if (typeof this.synth.setMainsHumEnabled === 'function') {
        this.synth.setMainsHumEnabled(Boolean(s.get('mainsHumEnabled')));
      }
      if (typeof this.synth.setOutputMode === 'function') {
        this.synth.setOutputMode(s.get('outputMode') || 'line');
      }
      if (typeof this.synth.setHarpSustain === 'function' && isFiniteNumber(s.get('harpSustain'))) {
        this.synth.setHarpSustain(s.get('harpSustain'));
      }
      if (typeof this.synth.setVolumes === 'function') {
        this.synth.setVolumes({
          chord: s.get('chordVolume'),
          harp: s.get('harpVolume'),
          solo: s.get('soloVolume'),
        });
      }
    }
    if (this.neuralStage) {
      if (typeof this.neuralStage.setEnabled === 'function') {
        this.neuralStage.setEnabled(s.get('neuralEnabled') !== false);
      }
      if (typeof this.neuralStage.setDrive === 'function' && isFiniteNumber(s.get('neuralDrive'))) {
        try { this.neuralStage.setDrive(s.get('neuralDrive')); } catch (err) { /* noop */ }
      }
    }
    if (this.effects) {
      try { this.effects.setParams(this._fxParamsFromStore()); } catch (err) { /* noop */ }
    }
    if (this.buttonFoley && typeof this.buttonFoley.setEnabled === 'function') {
      try { this.buttonFoley.setEnabled(s.get('buttonClicks') !== false); } catch (err) { /* noop */ }
    }
    if (this.rhythm) {
      try {
        if (typeof this.rhythm.getStyle === 'function' &&
            this.rhythm.getStyle() !== s.get('rhythmStyle')) {
          this.rhythm.setStyle(s.get('rhythmStyle'));
        }
      } catch (err) { /* noop */ }
      if (isFiniteNumber(s.get('tempo'))) this.rhythm.setTempo(s.get('tempo'));
      if (isFiniteNumber(s.get('rhythmVolume'))) this.rhythm.setVolume(s.get('rhythmVolume'));
      this.rhythm.setAutoBass(s.get('autoBass') !== false);
      this.rhythm.setSynchroStart(!!s.get('synchroStart'));
      try { this.rhythm.setBassNotes(this._currentBassNotes()); } catch (err) { /* noop */ }
    }
  };

  // === Gestión de acordes (CHORDS) ============================================

  OmniApp.prototype._chordsAllowedInCurrentMode = function () {
    var mode = this.store.get('playMode') || 'chords';
    if (mode === 'chords') return true;
    return (this.store.get('melodicMatrixRole') || 'chords') === 'chords';
  };

  OmniApp.prototype._handleChordPress = function (rootName, quality, meta) {
    if (this._destroyed || !rootName || !quality) return;
    meta = meta || {};
    if (!this._chordsAllowedInCurrentMode()) return;
    // Fase 15: con POWER OFF, las teclas hacen clic mecánico en UI pero no enclavan acordes fantasma ni graban.
    if (!this.store.get('power')) return;

    // ChordMemory: en modo COMPACT, OmniUI graba pulsaciones de su matriz; en 3D real
    // el botón físico `enter` graba el paso. Las entradas QWERTY/MIDI se graban aquí.
    if (this.chordMemory && meta.source !== 'matrix' && !meta.restored &&
        typeof this.chordMemory.getState === 'function' &&
        this.chordMemory.getState() === 'recording' &&
        typeof this.chordMemory.recordChord === 'function') {
      try {
        var payload = { root: rootName, quality: quality };
        var lastRecorded = null;
        if (typeof this.chordMemory.getSequence === 'function') {
          var seq = this.chordMemory.getSequence();
          lastRecorded = seq.length > 0 ? seq[seq.length - 1] : null;
        }
        var updatingSameRoot = meta.update === true && lastRecorded &&
          lastRecorded.root === rootName;
        if (updatingSameRoot) {
          if (lastRecorded.quality !== quality &&
              typeof this.chordMemory.eraseLastStep === 'function') {
            this.chordMemory.eraseLastStep();
            this.chordMemory.recordChord(payload);
          }
        } else {
          this.chordMemory.recordChord(payload);
        }
      } catch (err) { /* noop */ }
    }

    var isMemoryOn = this._shouldLatchChord();
    if (isMemoryOn && this.activeChord && this.activeChord.root !== rootName && meta.source !== 'midi') {
      this._playButtonClick('chordUp');
    }

    if (this.ui && typeof this.ui.setActiveChord === 'function') {
      var alreadyPaintedMatrix = meta.source === 'matrix' &&
        this.ui._activeChord &&
        this.ui._activeChord.root === rootName &&
        this.ui._activeChord.quality === quality;
      if (!alreadyPaintedMatrix) {
        try { this.ui.setActiveChord(rootName, quality); } catch (err) { /* noop */ }
      }
    }

    // Cada fuente (matrix, qwerty, midi) emite una única llamada onChordRelease al
    // soltar todas las filas de una raíz: registrar holds por fuente evita dobles
    // conteos (ej. C -> G -> Cm rápido sin MEMORY) que dejaban un acorde colgado.
    var sourceKey = meta.source || 'manual';
    if (!meta.restored) {
      var sources = this._heldChordSources[rootName];
      if (!sources) {
        sources = Object.create(null);
        this._heldChordSources[rootName] = sources;
      }
      sources[sourceKey] = true;
      this._heldChords[rootName] = Object.keys(sources).length;
      this._heldChordQuality[rootName] = quality;
      var existingIdx = this._heldChordStack.indexOf(rootName);
      if (existingIdx !== -1) this._heldChordStack.splice(existingIdx, 1);
      this._heldChordStack.push(rootName);
    } else {
      this._heldChordQuality[rootName] = quality;
    }

    if (!this.store.get('power')) return;
    this._ensureAudio();
    this._playChord(rootName, quality, {
      source: meta.source || 'manual',
      latched: false,
    });
    this._tryTriggerSynchro();
  };

  OmniApp.prototype._handleChordRelease = function (rootName, meta) {
    if (this._destroyed || !rootName) return;
    meta = meta || {};
    if (!this._chordsAllowedInCurrentMode()) return;

    var sources = this._heldChordSources[rootName];
    if (sources) {
      if (meta.source) {
        delete sources[meta.source];
      } else {
        sources = null;
      }
    }
    var remainingSources = sources ? Object.keys(sources).length : 0;
    if (remainingSources > 0) {
      this._heldChords[rootName] = remainingSources;
      return;
    }
    delete this._heldChordSources[rootName];
    delete this._heldChords[rootName];
    delete this._heldChordQuality[rootName];
    var stackIndex = this._heldChordStack.lastIndexOf(rootName);
    while (stackIndex !== -1) {
      this._heldChordStack.splice(stackIndex, 1);
      stackIndex = this._heldChordStack.lastIndexOf(rootName);
    }

    // Si la raíz liberada no era el acorde activo (p. ej. otra columna seguía
    // sonando), mantener el acorde activo iluminado y no dejar amarillos huérfanos.
    if (!this.activeChord || this.activeChord.root !== rootName) {
      if (this.ui) {
        if (this.activeChord && typeof this.ui.setActiveChord === 'function') {
          try { this.ui.setActiveChord(this.activeChord.root, this.activeChord.quality); } catch (err) { /* noop */ }
        } else if (typeof this.ui.clearActiveChord === 'function') {
          try { this.ui.clearActiveChord(rootName); } catch (err) { /* noop */ }
        }
      }
      return;
    }

    // MEMORY (o AUTO BASS SYNC con ritmo corriendo): el acorde queda enclavado al soltar.
    if (this._shouldLatchChord()) {
      this.activeChord.latched = true;
      if (this.ui && typeof this.ui.setActiveChord === 'function') {
        try { this.ui.setActiveChord(this.activeChord.root, this.activeChord.quality); } catch (err) { /* noop */ }
      }
      return;
    }

    // Sin MEMORY: si otra raíz sigue pulsada, restaurar la última retenida.
    var fallbackRoot = null;
    for (var i = this._heldChordStack.length - 1; i >= 0; i--) {
      var candidate = this._heldChordStack[i];
      if (candidate !== rootName && (this._heldChords[candidate] || 0) > 0) {
        fallbackRoot = candidate;
        break;
      }
    }
    if (fallbackRoot) {
      var fallbackQuality = this._heldChordQuality[fallbackRoot] || 'major';
      if (this.ui && typeof this.ui.setActiveChord === 'function') {
        try { this.ui.setActiveChord(fallbackRoot, fallbackQuality); } catch (err) { /* noop */ }
      }
      if (this.store.get('power')) {
        this._playChord(fallbackRoot, fallbackQuality, {
          source: meta.source || 'manual',
          latched: false,
        });
      }
      return;
    }

    if (this.synth && typeof this.synth.stopChord === 'function') {
      try { this.synth.stopChord(); } catch (err) { /* noop */ }
    }
    if (this.rhythm && typeof this.rhythm.setBassNotes === 'function') {
      try { this.rhythm.setBassNotes([]); } catch (err) { /* noop */ }
    }
    this.activeChord = null;
    if (this.ui && typeof this.ui.clearActiveChord === 'function') {
      try { this.ui.clearActiveChord(rootName); } catch (err) { /* noop */ }
      try { this.ui.clearActiveChord(); } catch (err) { /* noop */ }
    }
  };

  OmniApp.prototype._playChord = function (rootName, quality, options) {
    options = options || {};
    var notes = [];
    if (this.theory && typeof this.theory.getChordPadMidi === 'function') {
      try { notes = this.theory.getChordPadMidi(rootName, quality); } catch (err) { return; }
    }
    if (!this.synth) {
      // Aún cargando el grafo: guardar estado para reproducirlo al estar listo.
      this.activeChord = {
        root: rootName,
        quality: quality,
        notes: notes.slice(),
        latched: !!options.latched,
        source: options.source || 'manual',
      };
      return;
    }

    try { this.synth.setChord(notes); } catch (err) { return; }
    var bassNotes = this._currentBassNotes(rootName, quality);
    if (this.rhythm && typeof this.rhythm.setBassNotes === 'function') {
      try { this.rhythm.setBassNotes(bassNotes); } catch (err) { /* noop */ }
    }
    this._syncChordBassBus();
    this.activeChord = {
      root: rootName,
      quality: quality,
      notes: notes.slice(),
      latched: !!options.latched,
      source: options.source || 'manual',
    };
  };

  OmniApp.prototype._tryTriggerSynchro = function () {
    if (!this.rhythm || !this.store.get('synchroStart')) return false;
    if (!this._chordsAllowedInCurrentMode()) return false;
    if (typeof this.rhythm.isRunning === 'function' && this.rhythm.isRunning()) return false;
    if (typeof this.rhythm.triggerSynchroIfArmed !== 'function') return false;
    var started = false;
    try { started = this.rhythm.triggerSynchroIfArmed(); } catch (err) { started = false; }
    if (!started) return false;
    try { this.store.set('synchroStart', false); } catch (err) { /* noop */ }
    try { this.store.set('rhythmPlaying', true); } catch (err) { /* noop */ }
    return true;
  };

  OmniApp.prototype._stopChordAndClear = function (reason) {
    if (this.synth && typeof this.synth.stopChord === 'function') {
      try { this.synth.stopChord(); } catch (err) { /* noop */ }
    }
    if (this.rhythm && typeof this.rhythm.setBassNotes === 'function') {
      try { this.rhythm.setBassNotes([]); } catch (err) { /* noop */ }
    }
    this.activeChord = null;
    if (this.ui && typeof this.ui.clearActiveChord === 'function') {
      try { this.ui.clearActiveChord(); } catch (err) { /* noop */ }
    }
    return reason;
  };

  // === Notas KEYBOARD (SOLO) / HARP ENV =======================================

  OmniApp.prototype._releaseAllSoloNotes = function () {
    this._clearStrumTimers();
    this._monoHeldNotes = [];
    this._monoHeldVelocity = Object.create(null);
    if (this.synth && typeof this.synth.noteOffSolo === 'function') {
      try {
        var activeKeys = this.synth.activeSolo ? Object.keys(this.synth.activeSolo) : [];
        for (var i = 0; i < activeKeys.length; i++) {
          var midiKey = Number(activeKeys[i]);
          if (isFiniteNumber(midiKey)) this.synth.noteOffSolo(midiKey);
        }
      } catch (err) { /* noop */ }
    }
    if (this.ui && typeof this.ui.clearActiveNote === 'function') {
      try { this.ui.clearActiveNote(); } catch (err) { /* noop */ }
    }
  };

  OmniApp.prototype._handleSoloNoteOn = function (midi, velocity, meta) {
    if (this._destroyed) return;
    if (!isFiniteNumber(midi)) return;
    meta = meta || {};
    var mode = meta.mode || this.store.get('playMode') || 'solo';
    if (mode === 'chords') return;
    if (!this.store.get('power')) return;

    this._ensureAudio();
    var vel = isFiniteNumber(velocity) ? clamp(velocity, 0, 1) : 1;
    if (!this.synth) return;

    if (mode === 'solo') {
      var isMono = (this.store.get('keyboardPolyMode') || 'mono') === 'mono';
      this._cancelStrumTimerForMidi(midi);
      if (isMono) {
        // Prioridad monofónica real OM-84 (última nota pulsada + pila para legato al soltar).
        var key = Math.round(midi);
        var prevTop = this._monoHeldNotes.length > 0
          ? this._monoHeldNotes[this._monoHeldNotes.length - 1]
          : null;
        if (prevTop !== null && prevTop !== key) {
          this._cancelStrumTimerForMidi(prevTop);
          if (this.ui && typeof this.ui.clearActiveNote === 'function') {
            try { this.ui.clearActiveNote(prevTop); } catch (err) { /* noop */ }
          }
          if (typeof this.synth.noteOffSolo === 'function') {
            try { this.synth.noteOffSolo(prevTop); } catch (err) { /* noop */ }
          }
        }
        var existingPos = this._monoHeldNotes.indexOf(key);
        if (existingPos !== -1) this._monoHeldNotes.splice(existingPos, 1);
        this._monoHeldNotes.push(key);
        this._monoHeldVelocity[key] = vel;
      }
      try { this.synth.noteOnSolo(midi, vel); } catch (err) { /* noop */ }
    } else {
      this._triggerHarpNote(midi, vel);
    }
  };

  OmniApp.prototype._handleSoloNoteOff = function (midi, meta) {
    if (this._destroyed || !isFiniteNumber(midi)) return;
    meta = meta || {};
    var mode = meta.mode || this.store.get('playMode') || 'solo';
    if (mode === 'solo' && this.synth && typeof this.synth.noteOffSolo === 'function') {
      this._cancelStrumTimerForMidi(midi);
      var isMono = (this.store.get('keyboardPolyMode') || 'mono') === 'mono';
      if (isMono) {
        var key = Math.round(midi);
        var wasTop = this._monoHeldNotes.length > 0 &&
          this._monoHeldNotes[this._monoHeldNotes.length - 1] === key;
        var pos = this._monoHeldNotes.indexOf(key);
        if (pos !== -1) this._monoHeldNotes.splice(pos, 1);
        delete this._monoHeldVelocity[key];
        try { this.synth.noteOffSolo(midi); } catch (err) { /* noop */ }
        if (wasTop && this._monoHeldNotes.length > 0 && this.store.get('power') &&
            typeof this.synth.noteOnSolo === 'function') {
          var prev = this._monoHeldNotes[this._monoHeldNotes.length - 1];
          var prevVel = isFiniteNumber(this._monoHeldVelocity[prev]) ? this._monoHeldVelocity[prev] : 0.86;
          if (this.ui && typeof this.ui.setActiveNote === 'function') {
            try { this.ui.setActiveNote(prev); } catch (err) { /* noop */ }
          }
          try { this.synth.noteOnSolo(prev, prevVel); } catch (err) { /* noop */ }
        }
        return;
      }
      try { this.synth.noteOffSolo(midi); } catch (err) { /* noop */ }
    }
  };

  OmniApp.prototype._triggerHarpNote = function (midi, velocity, bandIndex) {
    if (!this.synth || typeof this.synth.triggerHarpNote !== 'function') return null;
    var sustain = this.store.get('harpSustain');
    var blend = this.store.get('voiceBlend');
    try {
      return this.synth.triggerHarpNote(midi, {
        sustainSec: sustain,
        voiceBlend: blend,
        velocity: velocity,
        bandIndex: bandIndex,
      });
    } catch (err) {
      return null;
    }
  };

  // === Strumplate =============================================================

  OmniApp.prototype._computeChordStrumplateMidi = function (rootName, quality) {
    if (!this.theory || typeof this.theory.getStrumplateMidi !== 'function') return null;
    var profile = this.store && typeof this.store.get === 'function'
      ? (this.store.get('circuitProfile') || 'om84')
      : 'om84';
    try {
      return this.theory.getStrumplateMidi(rootName, quality, MAX_STRUM_BANDS, profile);
    } catch (err) {
      return null;
    }
  };

  /**
   * Recalcula las bandas del Strumplate del acorde activo al conmutar OM-84 ↔ OM-27.
   * Si la UI expone `setStrumplateNotes`, se sincronizan también sus etiquetas.
   */
  OmniApp.prototype._refreshStrumplateBands = function () {
    if (!this.theory || !this.activeChord) {
      this._activeStrumplateNotes = null;
      return null;
    }
    var notes = this._computeChordStrumplateMidi(this.activeChord.root, this.activeChord.quality);
    this._activeStrumplateNotes = notes;
    if (notes && this.ui && typeof this.ui.setStrumplateNotes === 'function') {
      try { this.ui.setStrumplateNotes(notes); } catch (err) { /* noop */ }
    }
    return notes;
  };

  OmniApp.prototype._handleStrumBand = function (index, meta) {
    if (this._destroyed) return;
    meta = meta || {};
    var bandIndex = clamp(Math.floor(Number(index)), 0, MAX_STRUM_BANDS - 1);
    if (!isFiniteNumber(bandIndex)) return;
    if (!this.store.get('power')) return;

    this._ensureAudio();
    var mode = this.store.get('playMode') || 'chords';
    var velocity = isFiniteNumber(meta.velocity) ? clamp(meta.velocity, 0, 1) : 0.9;

    var notes = null;
    var strumChords = mode === 'chords' ||
      ((this.store.get('melodicMatrixRole') || 'chords') === 'chords' && !!this.activeChord);
    if (strumChords) {
      // Sin acorde activo (ni retenido por MEMORY), el arpa del OM real no suena.
      if (!this.activeChord) return;
      var chord = this.activeChord;
      notes = this._computeChordStrumplateMidi(chord.root, chord.quality);
      this._activeStrumplateNotes = notes;
      var chordMidi = notes && isFiniteNumber(notes[bandIndex]) ? notes[bandIndex] : null;
      if (chordMidi !== null) {
        this._triggerHarpNote(chordMidi, velocity, bandIndex);
      }
      return;
    }

    // SOLO NOTES / HARP ENV: Strumplate melódico según escala, raíz y octava.
    var rootName = this.store.get('soloRoot') || 'C';
    var scale = this.store.get('soloScale') || 'major';
    var octaveShift = this.store.get('octaveShift') || 0;
    if (this.theory && typeof this.theory.getSoloStrumplateMidi === 'function') {
      try {
        notes = this.theory.getSoloStrumplateMidi(rootName, scale, MAX_STRUM_BANDS, octaveShift);
      } catch (err) { notes = null; }
    }
    var noteMidi = notes && isFiniteNumber(notes[bandIndex]) ? notes[bandIndex] : null;
    if (noteMidi === null) return;

    if (mode === 'solo') {
      if (this.synth && typeof this.synth.noteOnSolo === 'function') {
        try { this.synth.noteOnSolo(noteMidi, velocity); } catch (err) { /* noop */ }
        this._scheduleSoloRelease(noteMidi);
      }
    } else {
      this._triggerHarpNote(noteMidi, velocity);
    }
  };

  OmniApp.prototype._cancelStrumTimerForMidi = function (midi) {
    if (!this._strumTimersByMidi) return;
    var key = Math.round(midi);
    var id = this._strumTimersByMidi[key];
    if (id === undefined || id === null) return;
    clearTimeout(id);
    var pos = this._strumTimers.indexOf(id);
    if (pos !== -1) this._strumTimers.splice(pos, 1);
    delete this._strumTimersByMidi[key];
  };

  OmniApp.prototype._scheduleSoloRelease = function (midi) {
    var self = this;
    var key = Math.round(midi);
    // Un solo timer vivo por MIDI: re-disparar la misma banda no deja que el
    // timer anterior corte la nota nueva.
    this._cancelStrumTimerForMidi(key);
    if (!this._strumTimersByMidi) this._strumTimersByMidi = Object.create(null);
    var delayMs = Math.max(40, Math.round(SOLO_STRUM_RELEASE_SEC * 1000));
    var id = setTimeout(function () {
      if (self._strumTimersByMidi && self._strumTimersByMidi[key] === id) {
        delete self._strumTimersByMidi[key];
      }
      var pos = self._strumTimers.indexOf(id);
      if (pos !== -1) self._strumTimers.splice(pos, 1);
      if (self._destroyed) return;
      var isMono = (self.store.get('keyboardPolyMode') || 'mono') === 'mono';
      if (isMono && self._monoHeldNotes.indexOf(key) !== -1) return;
      if (self.synth && typeof self.synth.noteOffSolo === 'function') {
        try { self.synth.noteOffSolo(midi); } catch (err) { /* noop */ }
      }
    }, delayMs);
    this._strumTimers.push(id);
    this._strumTimersByMidi[key] = id;
  };

  OmniApp.prototype._clearStrumTimers = function () {
    for (var i = 0; i < this._strumTimers.length; i++) clearTimeout(this._strumTimers[i]);
    this._strumTimers = [];
    this._strumTimersByMidi = Object.create(null);
  };

  // === Mute (Instant Off OM-84 real) / Panic ==================================

  OmniApp.prototype._handleMuteHarp = function () {
    if (this._destroyed) return;
    // Fase 15 (3A): placa MUTE = INSTANT OFF fiel al Suzuki OM-84 real:
    // corta arpa + acorde sostenido/bajo + Chord Memory + ritmo al instante.
    if (this.synth && typeof this.synth.muteHarp === 'function') {
      try { this.synth.muteHarp(); } catch (err) { /* noop */ }
    }
    this._releaseAllSoloNotes();
    if (this.inputHandlers && typeof this.inputHandlers.releaseAll === 'function') {
      try { this.inputHandlers.releaseAll('mute'); } catch (err) { /* noop */ }
    }
    this._stopChordAndClear('instant-off');
    this._heldChords = Object.create(null);
    this._heldChordSources = Object.create(null);
    this._heldChordQuality = Object.create(null);
    this._heldChordStack = [];
    if (this.store.get('synchroStart')) {
      try { this.store.set('synchroStart', false); } catch (err) { /* noop */ }
    }
    if (this.store.get('rhythmPlaying')) {
      try { this.store.set('rhythmPlaying', false); } catch (err) { /* noop */ }
    } else if (this.rhythm && typeof this.rhythm.stop === 'function') {
      try { this.rhythm.stop(); } catch (err) { /* noop */ }
    }
    if (this.chordMemory && typeof this.chordMemory.getState === 'function' &&
        this.chordMemory.getState() === 'playing' &&
        typeof this.chordMemory.stop === 'function') {
      try { this.chordMemory.stop(); } catch (err) { /* noop */ }
    }
  };

  OmniApp.prototype._handlePanic = function () {
    if (this._destroyed) return;
    this._panicAllNotes('panic', true);
  };

  OmniApp.prototype._panicAllNotes = function (reason, stopRhythm) {
    this._clearStrumTimers();
    if (stopRhythm) {
      if (this.rhythm && typeof this.rhythm.stop === 'function') {
        try { this.rhythm.stop(); } catch (err) { /* noop */ }
      }
      if (this.store.get('synchroStart')) {
        try { this.store.set('synchroStart', false); } catch (err) { /* noop */ }
      }
      if (this.store.get('rhythmPlaying')) {
        try { this.store.set('rhythmPlaying', false); } catch (err) { /* noop */ }
      }
      if (this.chordMemory && typeof this.chordMemory.getState === 'function' &&
          this.chordMemory.getState() === 'playing' &&
          typeof this.chordMemory.stop === 'function') {
        try { this.chordMemory.stop(); } catch (err) { /* noop */ }
      }
    }
    if (this.synth && typeof this.synth.panicAllNotesOff === 'function') {
      try { this.synth.panicAllNotesOff(); } catch (err) { /* noop */ }
    }
    this.activeChord = null;
    this._heldChords = Object.create(null);
    this._heldChordSources = Object.create(null);
    this._heldChordQuality = Object.create(null);
    this._heldChordStack = [];
    this._monoHeldNotes = [];
    this._monoHeldVelocity = Object.create(null);
    if (this.inputHandlers && typeof this.inputHandlers.releaseAll === 'function') {
      try { this.inputHandlers.releaseAll(reason || 'panic'); } catch (err) { /* noop */ }
    }
    if (this.ui) {
      if (typeof this.ui.clearActiveChord === 'function') {
        try { this.ui.clearActiveChord(); } catch (err) { /* noop */ }
      }
      if (typeof this.ui.clearActiveNote === 'function') {
        try { this.ui.clearActiveNote(); } catch (err) { /* noop */ }
      }
    }
    return reason;
  };

  // === Grabación WAV ==========================================================

  OmniApp.prototype.toggleRecording = function () {
    var self = this;
    if (this._destroyed) return;
    if (!this.store.get('power')) return;
    if (!this.recorder) {
      this._ensureAudio().then(function () {
        if (self._destroyed || !self.recorder) return;
        if (!self.store.get('power')) return;
        self._toggleRecordingNow();
      });
      return;
    }
    this._toggleRecordingNow();
  };

  OmniApp.prototype._toggleRecordingNow = function () {
    if (this._destroyed || !this.recorder || this._recBusy) return;
    if (this.recorder.isRecording()) {
      this._stopRecordingNow('user');
      return;
    }
    var started = false;
    try { started = this.recorder.start(); } catch (err) { started = false; }
    if (!started) return;
    if (this.ui && typeof this.ui.setRecording === 'function') {
      try { this.ui.setRecording(true, 0); } catch (err) { /* noop */ }
    }
    this._startRecTimer();
  };

  OmniApp.prototype._stopRecordingNow = function (reason) {
    if (!this.recorder || this._recBusy) return;
    this._recBusy = true;
    this._stopRecTimer();
    var self = this;
    var stopPromise;
    try { stopPromise = this.recorder.stop(); } catch (err) { stopPromise = Promise.resolve(null); }
    Promise.resolve(stopPromise).then(function (result) {
      self._recBusy = false;
      if (self._destroyed) return;
      var duration = result && isFiniteNumber(result.durationSec) ? result.durationSec : 0;
      if (self.ui && typeof self.ui.setRecording === 'function') {
        try { self.ui.setRecording(false, duration); } catch (err) { /* noop */ }
      }
      if (self.recorder && typeof self.recorder.getLastWarning === 'function') {
        var warning = self.recorder.getLastWarning();
        if (warning && typeof self.ui !== 'undefined' && self.ui &&
            typeof self.ui.setDisplayText === 'function' && reason === 'user') {
          // El aviso de límite se refleja en el visor sólo brevemente si aplica.
          try { self.ui.setDisplayText('REC LIMIT ' + Math.round(duration) + 's'); } catch (err) { /* noop */ }
        }
      }
    }).catch(function () {
      self._recBusy = false;
      if (self.ui && typeof self.ui.setRecording === 'function') {
        try { self.ui.setRecording(false, 0); } catch (err) { /* noop */ }
      }
    });
  };

  OmniApp.prototype._onRecorderAutoStop = function (result) {
    this._recBusy = false;
    this._stopRecTimer();
    var duration = result && isFiniteNumber(result.durationSec) ? result.durationSec : 0;
    if (this.ui && typeof this.ui.setRecording === 'function') {
      try { this.ui.setRecording(false, duration); } catch (err) { /* noop */ }
    }
  };

  OmniApp.prototype._startRecTimer = function () {
    var self = this;
    this._stopRecTimer();
    this._recTimerId = setInterval(function () {
      if (self._destroyed || !self.recorder) {
        self._stopRecTimer();
        return;
      }
      if (!self.recorder.isRecording()) {
        self._stopRecTimer();
        return;
      }
      if (self.ui && typeof self.ui.setRecElapsed === 'function') {
        try { self.ui.setRecElapsed(self.recorder.getElapsedSec()); } catch (err) { /* noop */ }
      }
    }, REC_FALLBACK_CHECK_MS);
    if (this._recTimerId && typeof this._recTimerId.unref === 'function') {
      this._recTimerId.unref();
    }
  };

  OmniApp.prototype._stopRecTimer = function () {
    if (this._recTimerId !== null) {
      clearInterval(this._recTimerId);
      this._recTimerId = null;
    }
  };

  // === Badge neuronal =========================================================

  OmniApp.prototype._syncNeuralBadge = function (force) {
    if (!this.neuralStage || !this.ui || typeof this.ui.setNeuralMode !== 'function') return;
    var mode = typeof this.neuralStage.getMode === 'function'
      ? this.neuralStage.getMode()
      : 'fallback-analog';
    if (!force && mode === this._lastNeuralMode) return;
    this._lastNeuralMode = mode;
    try { this.ui.setNeuralMode(mode); } catch (err) { /* noop */ }
  };

  OmniApp.prototype._startNeuralBadgeWatch = function () {
    if (this._neuralWatchTimer !== null) {
      clearInterval(this._neuralWatchTimer);
      this._neuralWatchTimer = null;
    }
    if (!this.neuralStage) return;
    var self = this;
    try {
      this.neuralStage.onModeChange = function () {
        if (self._destroyed) return;
        self._syncNeuralBadge(false);
      };
    } catch (err) { /* noop */ }
  };

  // === Primer gesto interactivo (autoplay) ====================================

  OmniApp.prototype._bindFirstGesture = function () {
    if (typeof document === 'undefined' || !document ||
        typeof document.addEventListener !== 'function' || this._onFirstGesture) {
      return;
    }
    var self = this;
    this._onFirstGesture = function () {
      self._detachFirstGesture();
      if (!self._destroyed) self._ensureAudio();
    };
    try {
      document.addEventListener('pointerdown', this._onFirstGesture, true);
      document.addEventListener('keydown', this._onFirstGesture, true);
    } catch (err) { /* DOM mínimo */ }
  };

  OmniApp.prototype._detachFirstGesture = function () {
    if (!this._onFirstGesture || typeof document === 'undefined' || !document ||
        typeof document.removeEventListener !== 'function') return;
    try {
      document.removeEventListener('pointerdown', this._onFirstGesture, true);
      document.removeEventListener('keydown', this._onFirstGesture, true);
    } catch (err) { /* noop */ }
  };

  // === API pública ============================================================

  OmniApp.prototype.getOutputLevel = function () {
    if (this.effects && typeof this.effects.getOutputLevel === 'function') {
      try { return this.effects.getOutputLevel(); } catch (err) { return 0; }
    }
    return 0;
  };

  OmniApp.prototype.ensureAudio = function () {
    return this._ensureAudio();
  };

  OmniApp.prototype.panic = function () {
    this._handlePanic();
  };

  OmniApp.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;

    this._detachFirstGesture();
    this._onFirstGesture = null;
    this._stopRecTimer();
    this._clearStrumTimers();
    this._cancelPowerOffSuspend();
    if (typeof this._audioCleanup === 'function') {
      try { this._audioCleanup(); } catch (err) { /* noop */ }
      this._audioCleanup = null;
    }
    if (this._neuralWatchTimer !== null) {
      clearInterval(this._neuralWatchTimer);
      this._neuralWatchTimer = null;
    }

    if (this.inputHandlers && typeof this.inputHandlers.destroy === 'function') {
      try { this.inputHandlers.destroy(); } catch (err) { /* noop */ }
    }
    if (this.chordMemory && typeof this.chordMemory.stop === 'function') {
      try { this.chordMemory.stop(); } catch (err) { /* noop */ }
    }
    if (this.recorder && typeof this.recorder.dispose === 'function') {
      try { this.recorder.dispose(); } catch (err) { /* noop */ }
    }
    if (this.rhythm) {
      if (typeof this.rhythm.destroy === 'function') {
        try { this.rhythm.destroy(); } catch (err) { /* noop */ }
      } else if (typeof this.rhythm.stop === 'function') {
        try { this.rhythm.stop(); } catch (err) { /* noop */ }
      }
    }
    if (this.synth) {
      if (typeof this.synth.destroy === 'function') {
        try { this.synth.destroy(); } catch (err) { /* noop */ }
      } else if (typeof this.synth.panicAllNotesOff === 'function') {
        try { this.synth.panicAllNotesOff(); } catch (err) { /* noop */ }
      }
    }
    if (this.effects && typeof this.effects.disconnect === 'function') {
      try { this.effects.disconnect(); } catch (err) { /* noop */ }
    }
    if (this.neuralStage) {
      try { this.neuralStage.onModeChange = null; } catch (err) { /* noop */ }
      if (typeof this.neuralStage.disconnect === 'function') {
        try { this.neuralStage.disconnect(); } catch (err) { /* noop */ }
      }
    }
    if (this.buttonFoley && typeof this.buttonFoley.destroy === 'function') {
      try { this.buttonFoley.destroy(); } catch (err) { /* noop */ }
    }
    this.buttonFoley = null;
    if (this.audioCtx && typeof this.audioCtx.close === 'function') {
      try {
        var closing = this.audioCtx.close();
        if (closing && typeof closing.catch === 'function') closing.catch(function () {});
      } catch (err) { /* ya cerrado */ }
    }
    this.audioCtx = null;
    this.synth = null;
    this.neuralStage = null;
    this.effects = null;
    this.rhythm = null;
    this.recorder = null;
    this._audioReady = false;
    this._audioPromise = null;
    this._onFirstGesture = null;
    this._monoHeldNotes = [];
    this._monoHeldVelocity = Object.create(null);

    for (var i = 0; i < this._unsubscribers.length; i++) {
      if (typeof this._unsubscribers[i] === 'function') this._unsubscribers[i]();
    }
    this._unsubscribers = [];

    this.activeChord = null;
    this._heldChords = Object.create(null);
    this._heldChordSources = Object.create(null);
    this._heldChordQuality = Object.create(null);
    this._heldChordStack = [];

    if (this.ui && typeof this.ui.destroy === 'function' && !this.options.keepUI) {
      try { this.ui.destroy(); } catch (err) { /* noop */ }
    }
    if (root && root.__omniApp === this) root.__omniApp = null;
  };

  // === Auto-inicialización (navegador) ========================================

  OmniApp._autoInit = function () {
    if (typeof window === 'undefined' || typeof document === 'undefined') return null;
    if (root && root.__omniApp) return root.__omniApp;
    if (!document.getElementById('om84-app') && !document.getElementById('chord-matrix')) return null;
    try {
      return new OmniApp();
    } catch (err) {
      if (typeof console !== 'undefined' && typeof console.error === 'function') {
        console.error('[OmniApp] Error de auto-inicialización:', err);
      }
      return null;
    }
  };

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { OmniApp._autoInit(); }, { once: true });
    } else {
      OmniApp._autoInit();
    }
  }

  // Constantes, alias y helpers estáticos.
  OmniApp.MAX_STRUM_BANDS = MAX_STRUM_BANDS;
  OmniApp.SOLO_STRUM_RELEASE_SEC = SOLO_STRUM_RELEASE_SEC;
  OmniApp.NEURAL_WATCH_MS = NEURAL_WATCH_MS;
  OmniApp.POWER_OFF_SUSPEND_DELAY_MS = POWER_OFF_SUSPEND_DELAY_MS;
  OmniApp.OmniApp = OmniApp;
  OmniApp.App = OmniApp;
  OmniApp.createApp = function (options) {
    return new OmniApp(options);
  };

  return OmniApp;
});
