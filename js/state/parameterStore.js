/*!
 * OM-84 Studio — ParameterStore (T1.2)
 *
 * Contrato congelado de parámetros compatible con el futuro
 * AudioProcessorValueTreeState (APVTS) de JUCE 8 (VST3-Ready).
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniState = { PARAM_SCHEMA, ParameterStore, createParameterStore }
 *   - Node.js:   module.exports = { PARAM_SCHEMA, ParameterStore, createParameterStore }
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniState = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORAGE_KEY = 'om84-studio.params.v1';

  // Orden del círculo de quintas del hardware OM-84 (debe coincidir con OM84_ROOTS en theory.js).
  var ROOT_OPTIONS = Object.freeze(['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']);

  // Orden oficial de los 10 ritmos del OM-84 (fila superior + fila inferior).
  var RHYTHM_OPTIONS = Object.freeze([
    'rock1', 'rock2', 'disco', 'latin', 'country',
    'march', 'tango', 'blues', 'swing', 'waltz',
  ]);

  function deepFreeze(schema) {
    Object.keys(schema).forEach(function (id) {
      var def = schema[id];
      if (def && typeof def === 'object') {
        if (Array.isArray(def.options)) Object.freeze(def.options);
        Object.freeze(def);
      }
    });
    return Object.freeze(schema);
  }

  // INVARIANT: PARAM_SCHEMA es el contrato congelado compartido con JUCE 8 APVTS.
  // Nunca renombrar IDs ni cambiar rangos/significados existentes sin aprobación.
  var PARAM_SCHEMA = deepFreeze({
    // --- Sistema / UI ---
    power:            { type: 'boolean', default: false, persist: false },
    theme:            { type: 'enum', default: 'ivory', options: ['ivory', 'grey'] },
    playMode:         { type: 'enum', default: 'chords', options: ['chords', 'solo', 'harp_env'] },
    soloLayout:       { type: 'enum', default: 'chromatic', options: ['chromatic', 'scale'] },
    soloScale:        { type: 'enum', default: 'major', options: ['major', 'minor', 'pentatonic', 'chromatic'] },
    soloRoot:         { type: 'enum', default: 'C', options: ROOT_OPTIONS },
    octaveShift:      { type: 'number', default: 0, min: -1, max: 1, step: 1 },
    showQwerty:       { type: 'boolean', default: true },

    // --- Controles OM-84 ---
    memory:           { type: 'boolean', default: false },
    autoBass:         { type: 'boolean', default: true },
    chordModifier:    { type: 'enum', default: 'none', options: ['none', 'maj7', 'min7', 'dim', 'aug'] },
    harpSustain:      { type: 'number', default: 1.8, min: 0.2, max: 4.5 },
    voiceBlend:       { type: 'number', default: 0, min: 0, max: 1 },
    harpVolume:       { type: 'number', default: 0.78, min: 0, max: 1 },
    chordVolume:      { type: 'number', default: 0.65, min: 0, max: 1 },
    rhythmStyle:      { type: 'enum', default: 'rock1', options: RHYTHM_OPTIONS },
    rhythmPlaying:    { type: 'boolean', default: false, persist: false },
    synchroStart:     { type: 'boolean', default: false, persist: false },
    tempo:            { type: 'number', default: 112, min: 48, max: 200, step: 1 },
    rhythmVolume:     { type: 'number', default: 0.65, min: 0, max: 1 },
    masterVolume:     { type: 'number', default: 0.8, min: 0, max: 1 },

    // --- Rack FX + Etapa Neuronal (todos apagados por defecto para sonido puro) ---
    neuralEnabled:    { type: 'boolean', default: false },
    neuralDrive:      { type: 'number', default: 0.38, min: 0, max: 1 },
    reverbMix:        { type: 'number', default: 0, min: 0, max: 1 },
    chorusMix:        { type: 'number', default: 0, min: 0, max: 1 },
    delayMix:         { type: 'number', default: 0, min: 0, max: 1 },
    delayTime:        { type: 'number', default: 0.28, min: 0.08, max: 0.65 },
    warmth:           { type: 'number', default: 0, min: 0, max: 1 },

    // --- Perfil de Circuito Analógico y Afinación (Fase 8 aditivo) ---
    circuitProfile:   { type: 'enum', default: 'om84', options: ['om84', 'om27'] },
    vintageTuning:    { type: 'enum', default: 'studio440', options: ['studio440', 'vintage'] },

    // --- Salida de Audio (Fase 10 aditivo) ---
    outputMode:       { type: 'enum', default: 'line', options: ['line', 'speaker'] },

    // --- Vista Hardware y Foley Mecánico (Fase 13 aditivo) ---
    uiLayout:          { type: 'enum', default: 'real', options: ['real', 'compact'] },
    studioBarOpen:     { type: 'boolean', default: true },
    buttonClicks:      { type: 'boolean', default: true },

    // --- Controles Hardware 3D OM-84 (Fase 14 aditivo) ---
    soloVolume:        { type: 'number', default: 0.78, min: 0, max: 1 },
    rhythmBank:        { type: 'boolean', default: false },
    chordMemoryMode:   { type: 'boolean', default: false },
    chordMemoryRepeat: { type: 'boolean', default: true },
    buttonColorway:    { type: 'enum', default: 'blue-red', options: ['blue-red', 'red-blue'] },

    // --- Teclado Melódico KEYBOARD (OM-84 Mono) y Hovers 3D (Fase 16 aditivo) ---
    showHovers:        { type: 'boolean', default: false },
    keyboardPolyMode:  { type: 'enum', default: 'mono', options: ['mono', 'poly'] },
    melodicMatrixRole: { type: 'enum', default: 'chords', options: ['chords', 'notes'] },

    // --- Rack FX visible (Fase 17 aditivo, T17.11) ---
    fxRackOpen:        { type: 'boolean', default: true },

    // --- Textura eléctrica opcional de red 60 Hz (Fase 19 aditivo, T19.1) ---
    mainsHumEnabled:   { type: 'boolean', default: false },
  });

  function hasParam(id) {
    return Object.prototype.hasOwnProperty.call(PARAM_SCHEMA, id);
  }

  /**
   * Valida y normaliza un valor contra la definición de PARAM_SCHEMA.
   * - Números: rechaza no-números/NaN/Infinity y aplica clamping + step.
   * - Booleanos y enums: rechazan cualquier valor fuera de contrato.
   * Devuelve { ok, value } sin lanzar excepciones.
   */
  function sanitizeValue(id, rawValue) {
    var def = PARAM_SCHEMA[id];
    if (!def) return { ok: false, value: undefined };

    if (def.type === 'boolean') {
      if (typeof rawValue !== 'boolean') return { ok: false, value: undefined };
      return { ok: true, value: rawValue };
    }

    if (def.type === 'enum') {
      if (def.options.indexOf(rawValue) === -1) return { ok: false, value: undefined };
      return { ok: true, value: rawValue };
    }

    if (def.type === 'number') {
      if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
        return { ok: false, value: undefined };
      }
      var next = rawValue;
      if (typeof def.min === 'number' && next < def.min) next = def.min;
      if (typeof def.max === 'number' && next > def.max) next = def.max;
      if (typeof def.step === 'number' && def.step > 0) {
        var base = typeof def.min === 'number' ? def.min : 0;
        next = base + Math.round((next - base) / def.step) * def.step;
        // Evitar artefactos de coma flotante en pasos enteros (p. ej. octaveShift/tempo).
        if (def.step === Math.floor(def.step)) next = Math.round(next);
        if (typeof def.min === 'number' && next < def.min) next = def.min;
        if (typeof def.max === 'number' && next > def.max) next = def.max;
      }
      if (Object.is(next, -0)) next = 0;
      return { ok: true, value: next };
    }

    return { ok: false, value: undefined };
  }

  function createDefaultValues() {
    var values = {};
    Object.keys(PARAM_SCHEMA).forEach(function (id) {
      values[id] = PARAM_SCHEMA[id].default;
    });
    return values;
  }

  /**
   * @param {Object} [initialValues] Valores iniciales opcionales (se validan como importSnapshot).
   */
  function ParameterStore(initialValues) {
    if (!(this instanceof ParameterStore)) return new ParameterStore(initialValues);

    this._values = createDefaultValues();
    this._listeners = Object.create(null);
    this._allListeners = [];

    if (initialValues && typeof initialValues === 'object') {
      this.importSnapshot(initialValues);
    }
  }

  ParameterStore.prototype.get = function (id) {
    if (!hasParam(id)) throw new Error('ParameterStore: parámetro desconocido "' + String(id) + '"');
    return this._values[id];
  };

  ParameterStore.prototype.set = function (id, rawValue) {
    if (!hasParam(id)) throw new Error('ParameterStore: parámetro desconocido "' + String(id) + '"');

    var result = sanitizeValue(id, rawValue);
    if (!result.ok) return false;

    var previous = this._values[id];
    var next = result.value;
    if (Object.is(previous, next)) return true;

    this._values[id] = next;

    // VST3-BRIDGE: en la futura versión VST3 (JUCE 8), emitir aquí el cambio de parámetro
    // hacia el host vía window.__JUCE__.backend.emitEvent(...) usando el mismo ID de PARAM_SCHEMA.
    this._notify(id, next);

    return true;
  };

  ParameterStore.prototype.reset = function (id) {
    if (!hasParam(id)) throw new Error('ParameterStore: parámetro desconocido "' + String(id) + '"');
    return this.set(id, PARAM_SCHEMA[id].default);
  };

  ParameterStore.prototype.resetAll = function () {
    var self = this;
    Object.keys(PARAM_SCHEMA).forEach(function (id) {
      self.reset(id);
    });
  };

  /**
   * Suscribe un callback a cambios de un parámetro concreto.
   * Callback: function (value, id) {}
   * Devuelve función unsubscribe().
   */
  ParameterStore.prototype.subscribe = function (id, callback) {
    if (!hasParam(id)) throw new Error('ParameterStore: parámetro desconocido "' + String(id) + '"');
    if (typeof callback !== 'function') throw new TypeError('ParameterStore: callback inválido');

    var self = this;
    if (!this._listeners[id]) this._listeners[id] = [];
    this._listeners[id].push(callback);

    var active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      var list = self._listeners[id];
      if (!list) return;
      var index = list.indexOf(callback);
      if (index !== -1) list.splice(index, 1);
      if (list.length === 0) delete self._listeners[id];
    };
  };

  /**
   * Suscribe un callback a cambios de cualquier parámetro.
   * Callback: function (id, value) {}
   * Devuelve función unsubscribe().
   */
  ParameterStore.prototype.subscribeAll = function (callback) {
    if (typeof callback !== 'function') throw new TypeError('ParameterStore: callback inválido');

    var self = this;
    this._allListeners.push(callback);

    var active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      var index = self._allListeners.indexOf(callback);
      if (index !== -1) self._allListeners.splice(index, 1);
    };
  };

  ParameterStore.prototype._notify = function (id, value) {
    var specific = this._listeners[id];
    if (specific && specific.length > 0) {
      var snapshotSpecific = specific.slice();
      for (var i = 0; i < snapshotSpecific.length; i++) {
        snapshotSpecific[i](value, id);
      }
    }
    if (this._allListeners.length > 0) {
      var snapshotAll = this._allListeners.slice();
      for (var j = 0; j < snapshotAll.length; j++) {
        snapshotAll[j](id, value);
      }
    }
  };

  /**
   * Devuelve una copia plana de todos los parámetros actuales.
   */
  ParameterStore.prototype.exportSnapshot = function () {
    var snapshot = {};
    var self = this;
    Object.keys(PARAM_SCHEMA).forEach(function (id) {
      snapshot[id] = self._values[id];
    });
    return snapshot;
  };

  /**
   * Aplica un snapshot de forma segura: ignora claves desconocidas y valores inválidos,
   * y aplica clamping a los numéricos. Devuelve true si recibió un objeto válido.
   */
  ParameterStore.prototype.importSnapshot = function (snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;

    var self = this;
    var pendingChanges = [];
    // T17.10: aplicar todos los valores válidos en bloque antes de notificar;
    // así los suscriptores observan el snapshot completo sea cual sea el orden de claves.
    Object.keys(snapshot).forEach(function (id) {
      if (!hasParam(id)) return;
      var result = sanitizeValue(id, snapshot[id]);
      if (!result.ok) return;
      if (Object.is(self._values[id], result.value)) return;
      self._values[id] = result.value;
      pendingChanges.push({ id: id, value: result.value });
    });
    for (var i = 0; i < pendingChanges.length; i++) {
      this._notify(pendingChanges[i].id, pendingChanges[i].value);
    }
    return true;
  };

  /**
   * Persistencia segura opcional en un Storage (localStorage/sessionStorage o equivalente).
   * Nunca lanza: captura cuotas, JSON corrupto o bloqueos de file://.
   */
  ParameterStore.prototype.saveToStorage = function (storage, key) {
    var storageKey = key || STORAGE_KEY;
    try {
      var target = storage || (typeof window !== 'undefined' ? window.localStorage : null);
      if (!target || typeof target.setItem !== 'function') return false;
      var params = this.exportSnapshot();
      var schemaKeys = Object.keys(PARAM_SCHEMA);
      for (var i = 0; i < schemaKeys.length; i++) {
        if (PARAM_SCHEMA[schemaKeys[i]].persist === false) delete params[schemaKeys[i]];
      }
      target.setItem(storageKey, JSON.stringify({ version: 1, params: params }));
      return true;
    } catch (err) {
      return false;
    }
  };

  ParameterStore.prototype.loadFromStorage = function (storage, key) {
    var storageKey = key || STORAGE_KEY;
    try {
      var target = storage || (typeof window !== 'undefined' ? window.localStorage : null);
      if (!target || typeof target.getItem !== 'function') return false;
      var raw = target.getItem(storageKey);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
          parsed.params && typeof parsed.params === 'object' && !Array.isArray(parsed.params)) {
        return this.importSnapshot(parsed.params);
      }
      // Compatibilidad retroactiva con snapshots planos anteriores a version:1.
      return this.importSnapshot(parsed);
    } catch (err) {
      return false;
    }
  };

  function createParameterStore(initialValues) {
    return new ParameterStore(initialValues);
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    PARAM_SCHEMA: PARAM_SCHEMA,
    ParameterStore: ParameterStore,
    createParameterStore: createParameterStore,
  };
});
