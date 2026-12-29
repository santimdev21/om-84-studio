'use strict';

/**
 * OM-84 Studio — Suite de pruebas de ParameterStore (T1.4)
 * Solo `assert` nativo de Node.js (cero dependencias).
 * Ejecutar: node tests/parameterStore.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const STORE_PATH = path.join(__dirname, '..', 'js', 'state', 'parameterStore.js');
const { PARAM_SCHEMA, ParameterStore, createParameterStore, STORAGE_KEY } = require(STORE_PATH);

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

// --- 1. Contrato congelado PARAM_SCHEMA --------------------------------------
test('PARAM_SCHEMA está congelado y contiene los 44 IDs exactos (28 + 2 F8 + 1 F10 + 3 F13 + 5 F14 + 3 F16 + 1 F17 + 1 F19)', () => {
  assert.ok(Object.isFrozen(PARAM_SCHEMA), 'PARAM_SCHEMA debe estar congelado');
  const ids = Object.keys(PARAM_SCHEMA);
  assert.strictEqual(ids.length, 44);
  const expectedIds = [
    'power', 'theme', 'playMode', 'soloLayout', 'soloScale', 'soloRoot', 'octaveShift', 'showQwerty',
    'memory', 'autoBass', 'chordModifier', 'harpSustain', 'voiceBlend', 'harpVolume', 'chordVolume',
    'rhythmStyle', 'rhythmPlaying', 'synchroStart', 'tempo', 'rhythmVolume', 'masterVolume',
    'neuralEnabled', 'neuralDrive', 'reverbMix', 'chorusMix', 'delayMix', 'delayTime', 'warmth',
    'circuitProfile', 'vintageTuning', 'outputMode',
    'uiLayout', 'studioBarOpen', 'buttonClicks',
    'soloVolume', 'rhythmBank', 'chordMemoryMode', 'chordMemoryRepeat', 'buttonColorway',
    'showHovers', 'keyboardPolyMode', 'melodicMatrixRole',
    'fxRackOpen',
    'mainsHumEnabled',
  ];
  assert.deepStrictEqual(ids.slice().sort(), expectedIds.slice().sort());
  for (const id of ids) {
    assert.ok(Object.isFrozen(PARAM_SCHEMA[id]), 'definición congelada: ' + id);
    if (Array.isArray(PARAM_SCHEMA[id].options)) {
      assert.ok(Object.isFrozen(PARAM_SCHEMA[id].options), 'options congeladas: ' + id);
    }
  }
});

test('Valores iniciales coinciden con el contrato', () => {
  const store = createParameterStore();
  const expectedDefaults = {
    power: false, theme: 'ivory', playMode: 'chords', soloLayout: 'chromatic', soloScale: 'major',
    soloRoot: 'C', octaveShift: 0, showQwerty: true,
    memory: false, autoBass: true, chordModifier: 'none', harpSustain: 1.8, voiceBlend: 0,
    harpVolume: 0.78, chordVolume: 0.65, rhythmStyle: 'rock1', rhythmPlaying: false,
    synchroStart: false, tempo: 112, rhythmVolume: 0.65, masterVolume: 0.8,
    neuralEnabled: false, neuralDrive: 0.38, reverbMix: 0, chorusMix: 0, delayMix: 0,
    delayTime: 0.28, warmth: 0,
    circuitProfile: 'om84', vintageTuning: 'studio440', outputMode: 'line',
    uiLayout: 'real', studioBarOpen: true, buttonClicks: true,
    soloVolume: 0.78, rhythmBank: false, chordMemoryMode: false, chordMemoryRepeat: true,
    buttonColorway: 'blue-red',
    showHovers: false, keyboardPolyMode: 'mono', melodicMatrixRole: 'chords',
    fxRackOpen: true,
    mainsHumEnabled: false,
  };
  for (const [id, value] of Object.entries(expectedDefaults)) {
    assert.strictEqual(store.get(id), value, 'default de ' + id);
  }
});

// --- 2. Clamping numérico ----------------------------------------------------
test('Clamping numérico según min/max de PARAM_SCHEMA', () => {
  const store = new ParameterStore();
  assert.strictEqual(store.set('harpSustain', 99), true);
  assert.strictEqual(store.get('harpSustain'), 4.5);
  assert.strictEqual(store.set('harpSustain', -5), true);
  assert.strictEqual(store.get('harpSustain'), 0.2);

  store.set('tempo', 300);
  assert.strictEqual(store.get('tempo'), 200);
  store.set('tempo', 10);
  assert.strictEqual(store.get('tempo'), 48);

  store.set('delayTime', 0.01);
  assert.strictEqual(store.get('delayTime'), 0.08);
  store.set('masterVolume', 2);
  assert.strictEqual(store.get('masterVolume'), 1);
  store.set('voiceBlend', -0.4);
  assert.strictEqual(store.get('voiceBlend'), 0);

  store.set('octaveShift', 5);
  assert.strictEqual(store.get('octaveShift'), 1);
  store.set('octaveShift', -9);
  assert.strictEqual(store.get('octaveShift'), -1);

  assert.strictEqual(store.set('soloVolume', 2.4), true);
  assert.strictEqual(store.get('soloVolume'), 1);
  assert.strictEqual(store.set('soloVolume', -0.2), true);
  assert.strictEqual(store.get('soloVolume'), 0);
});

// --- 3. Rechazo de tipos y enums inválidos -----------------------------------
test('Rechaza valores inválidos en enums (theme, playMode, rhythmStyle) sin corromper', () => {
  const store = new ParameterStore();

  assert.strictEqual(store.set('theme', 'neon'), false);
  assert.strictEqual(store.get('theme'), 'ivory');
  assert.strictEqual(store.set('playMode', 'drums'), false);
  assert.strictEqual(store.get('playMode'), 'chords');
  assert.strictEqual(store.set('rhythmStyle', 'polka'), false);
  assert.strictEqual(store.get('rhythmStyle'), 'rock1');
  assert.strictEqual(store.set('chordModifier', 'sus4'), false);
  assert.strictEqual(store.get('chordModifier'), 'none');
  assert.strictEqual(store.set('soloRoot', 'H'), false);
  assert.strictEqual(store.get('soloRoot'), 'C');
  assert.strictEqual(store.set('outputMode', 'bluetooth'), false);
  assert.strictEqual(store.get('outputMode'), 'line');
  assert.strictEqual(store.set('outputMode', 'speaker'), true);
  assert.strictEqual(store.get('outputMode'), 'speaker');
  assert.strictEqual(store.set('outputMode', 'line'), true);
  assert.strictEqual(store.set('uiLayout', 'studio'), false);
  assert.strictEqual(store.get('uiLayout'), 'real');
  assert.strictEqual(store.set('uiLayout', 'compact'), true);
  assert.strictEqual(store.get('uiLayout'), 'compact');
  assert.strictEqual(store.set('keyboardPolyMode', 'duophonic'), false);
  assert.strictEqual(store.get('keyboardPolyMode'), 'mono');
  assert.strictEqual(store.set('melodicMatrixRole', 'drums'), false);
  assert.strictEqual(store.get('melodicMatrixRole'), 'chords');
  assert.strictEqual(store.set('uiLayout', 'real'), true);
  assert.strictEqual(store.set('studioBarOpen', 'false'), false);
  assert.strictEqual(store.get('studioBarOpen'), true);
  assert.strictEqual(store.set('buttonClicks', 'true'), false);
  assert.strictEqual(store.get('buttonClicks'), true);
  assert.strictEqual(store.set('rhythmBank', 1), false);
  assert.strictEqual(store.get('rhythmBank'), false);
  assert.strictEqual(store.set('chordMemoryMode', 'on'), false);
  assert.strictEqual(store.get('chordMemoryMode'), false);
  assert.strictEqual(store.set('chordMemoryRepeat', 'yes'), false);
  assert.strictEqual(store.get('chordMemoryRepeat'), true);
  assert.strictEqual(store.set('buttonColorway', 'green'), false);
  assert.strictEqual(store.get('buttonColorway'), 'blue-red');
  assert.strictEqual(store.set('buttonColorway', 'red-blue'), true);
  assert.strictEqual(store.get('buttonColorway'), 'red-blue');
  assert.strictEqual(store.set('buttonColorway', 'blue-red'), true);

  // Valores válidos sí se aplican
  assert.strictEqual(store.set('theme', 'grey'), true);
  assert.strictEqual(store.get('theme'), 'grey');
  assert.strictEqual(store.set('playMode', 'harp_env'), true);
  assert.strictEqual(store.get('playMode'), 'harp_env');
  assert.strictEqual(store.set('rhythmStyle', 'waltz'), true);
  assert.strictEqual(store.get('rhythmStyle'), 'waltz');
});

test('T17.11: fxRackOpen es booleano aditivo, default true y persistente', () => {
  const store = new ParameterStore();
  assert.strictEqual(PARAM_SCHEMA.fxRackOpen.type, 'boolean');
  assert.strictEqual(PARAM_SCHEMA.fxRackOpen.default, true);
  assert.strictEqual(store.get('fxRackOpen'), true);
  assert.strictEqual(store.set('fxRackOpen', false), true);
  assert.strictEqual(store.get('fxRackOpen'), false);
  assert.strictEqual(store.set('fxRackOpen', 'false'), false);
  assert.strictEqual(store.get('fxRackOpen'), false);
  assert.strictEqual(store.set('fxRackOpen', 0), false);
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
  };
  assert.strictEqual(store.saveToStorage(storage, STORAGE_KEY), true);
  const saved = JSON.parse(memory.get(STORAGE_KEY));
  assert.strictEqual(saved.params.fxRackOpen, false);
});

test('T19.1: mainsHumEnabled es booleano aditivo, default false y persistente', () => {
  assert.strictEqual(PARAM_SCHEMA.mainsHumEnabled.type, 'boolean');
  assert.strictEqual(PARAM_SCHEMA.mainsHumEnabled.default, false);
  const store = new ParameterStore();
  assert.strictEqual(store.get('mainsHumEnabled'), false);
  assert.strictEqual(store.set('mainsHumEnabled', true), true);
  assert.strictEqual(store.get('mainsHumEnabled'), true);
  assert.strictEqual(store.set('mainsHumEnabled', 'true'), false);
  assert.strictEqual(store.get('mainsHumEnabled'), true);
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
  };
  assert.strictEqual(store.saveToStorage(storage, STORAGE_KEY), true);
  const saved = JSON.parse(memory.get(STORAGE_KEY));
  assert.strictEqual(saved.params.mainsHumEnabled, true);
});

test('T17.10: sanitizeValue normaliza -0 a +0', () => {
  const store = new ParameterStore();
  assert.strictEqual(store.set('voiceBlend', -0), true);
  assert.ok(Object.is(store.get('voiceBlend'), 0), 'debe ser +0');
  assert.ok(!Object.is(store.get('voiceBlend'), -0), 'no debe ser -0');
});

test('Rechaza tipos inválidos y números no finitos; parámetro desconocido lanza error', () => {
  const store = new ParameterStore();
  assert.strictEqual(store.set('power', 'true'), false);
  assert.strictEqual(store.get('power'), false);
  assert.strictEqual(store.set('harpSustain', NaN), false);
  assert.strictEqual(store.set('harpSustain', Infinity), false);
  assert.strictEqual(store.set('harpSustain', '2.0'), false);
  assert.strictEqual(store.get('harpSustain'), 1.8);
  assert.throws(() => store.get('noExiste'));
  assert.throws(() => store.set('noExiste', 1));
  assert.strictEqual(store.set('harpVolume', 0.5), true);
  assert.strictEqual(store.get('harpVolume'), 0.5);
});

// --- 4. reset / resetAll -----------------------------------------------------
test('reset y resetAll restauran defaults', () => {
  const store = new ParameterStore();
  store.set('theme', 'grey');
  store.set('tempo', 150);
  assert.strictEqual(store.reset('theme'), true);
  assert.strictEqual(store.get('theme'), 'ivory');
  assert.strictEqual(store.get('tempo'), 150);

  store.set('harpSustain', 3.0);
  store.set('power', true);
  store.resetAll();
  assert.strictEqual(store.get('tempo'), 112);
  assert.strictEqual(store.get('harpSustain'), 1.8);
  assert.strictEqual(store.get('power'), false);
});

// --- 5. Suscripciones --------------------------------------------------------
test('subscribe(id, cb) notifica cambios y unsubscribe deja de notificar', () => {
  const store = new ParameterStore();
  const calls = [];
  const unsubscribe = store.subscribe('tempo', (value, id) => calls.push([id, value]));

  store.set('tempo', 140);
  store.set('tempo', 140); // mismo valor: no debe notificar
  store.set('tempo', 'invalido'); // rechazado: no debe notificar
  store.set('harpVolume', 0.5); // otro parámetro: no debe notificar
  assert.deepStrictEqual(calls, [['tempo', 140]]);

  unsubscribe();
  store.set('tempo', 150);
  assert.deepStrictEqual(calls, [['tempo', 140]]);
});

test('subscribeAll(cb) notifica cualquier cambio y unsubscribe funciona', () => {
  const store = new ParameterStore();
  const calls = [];
  const unsubscribe = store.subscribeAll((id, value) => calls.push([id, value]));

  store.set('theme', 'grey');
  store.set('harpSustain', 99);
  assert.deepStrictEqual(calls, [['theme', 'grey'], ['harpSustain', 4.5]]);

  unsubscribe();
  store.set('theme', 'ivory');
  assert.strictEqual(calls.length, 2);
});

// --- 6. Snapshots ------------------------------------------------------------
test('T17.10: importSnapshot aplica todo en bloque antes de notificar (independiente del orden)', () => {
  const a = new ParameterStore();
  const observedA = [];
  a.subscribeAll(() => {
    observedA.push([a.get('theme'), a.get('tempo'), a.get('playMode')]);
  });
  a.importSnapshot({ tempo: 140, playMode: 'solo', theme: 'grey' });
  assert.deepStrictEqual(observedA, [
    ['grey', 140, 'solo'],
    ['grey', 140, 'solo'],
    ['grey', 140, 'solo'],
  ]);
  assert.strictEqual(observedA.length, 3);

  const b = new ParameterStore();
  const observedB = [];
  b.subscribeAll(() => {
    observedB.push([b.get('theme'), b.get('tempo'), b.get('playMode')]);
  });
  b.importSnapshot({ theme: 'grey', playMode: 'solo', tempo: 140 });
  assert.deepStrictEqual(observedB, observedA, 'el resultado no depende del orden de claves');
  assert.deepStrictEqual(b.exportSnapshot(), a.exportSnapshot());
});

test('exportSnapshot / importSnapshot son aislados, con clamping y tolerantes', () => {
  const store = new ParameterStore();
  store.set('theme', 'grey');
  store.set('tempo', 140);
  store.set('harpSustain', 2.5);

  const snapshot = store.exportSnapshot();
  assert.strictEqual(snapshot.theme, 'grey');
  assert.strictEqual(snapshot.tempo, 140);
  snapshot.tempo = 999; // mutar la copia no afecta al store
  assert.strictEqual(store.get('tempo'), 140);

  const other = new ParameterStore();
  const imported = other.importSnapshot({
    theme: 'grey',
    tempo: 999,            // clamp a 200
    harpSustain: 'malo',   // ignorado
    rhythmStyle: 'latin',  // válido
    playMode: 'invalido',  // ignorado
    desconocido: 123,      // ignorado
  });
  assert.strictEqual(imported, true);
  assert.strictEqual(other.get('theme'), 'grey');
  assert.strictEqual(other.get('tempo'), 200);
  assert.strictEqual(other.get('harpSustain'), 1.8);
  assert.strictEqual(other.get('rhythmStyle'), 'latin');
  assert.strictEqual(other.get('playMode'), 'chords');
  assert.strictEqual(other.importSnapshot(null), false);
  assert.strictEqual(other.importSnapshot([]), false);
});

// --- 7. Persistencia segura --------------------------------------------------
test('T17.10: saveToStorage versiona {version:1,params}, omite flags de sesión y carga formato legacy', () => {
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
  };
  const store = new ParameterStore();
  store.set('power', true);
  store.set('rhythmPlaying', true);
  store.set('synchroStart', true);
  store.set('theme', 'grey');
  store.set('tempo', 132);
  assert.strictEqual(store.saveToStorage(storage, STORAGE_KEY), true);
  const saved = JSON.parse(memory.get(STORAGE_KEY));
  assert.strictEqual(saved.version, 1);
  assert.ok(saved.params && typeof saved.params === 'object');
  assert.strictEqual(saved.params.theme, 'grey');
  assert.strictEqual(saved.params.tempo, 132);
  assert.strictEqual('power' in saved.params, false);
  assert.strictEqual('rhythmPlaying' in saved.params, false);
  assert.strictEqual('synchroStart' in saved.params, false);

  const restored = new ParameterStore();
  assert.strictEqual(restored.loadFromStorage(storage, STORAGE_KEY), true);
  assert.strictEqual(restored.get('theme'), 'grey');
  assert.strictEqual(restored.get('tempo'), 132);
  assert.strictEqual(restored.get('power'), false);
  assert.strictEqual(restored.get('rhythmPlaying'), false);
  assert.strictEqual(restored.get('synchroStart'), false);

  // Formato legacy plano (sin {version, params}) sigue cargando.
  memory.set(STORAGE_KEY, JSON.stringify({ theme: 'ivory', tempo: 90, power: true }));
  const legacy = new ParameterStore();
  assert.strictEqual(legacy.loadFromStorage(storage, STORAGE_KEY), true);
  assert.strictEqual(legacy.get('theme'), 'ivory');
  assert.strictEqual(legacy.get('tempo'), 90);
  assert.strictEqual(legacy.get('power'), true);
});

test('saveToStorage / loadFromStorage toleran datos corruptos y fallos de storage', () => {
  const memory = new Map();
  const storage = {
    getItem: (k) => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
  };
  const store = new ParameterStore();
  store.set('theme', 'grey');
  store.set('tempo', 132);
  assert.strictEqual(store.saveToStorage(storage, STORAGE_KEY), true);

  const restored = new ParameterStore();
  assert.strictEqual(restored.loadFromStorage(storage, STORAGE_KEY), true);
  assert.strictEqual(restored.get('theme'), 'grey');
  assert.strictEqual(restored.get('tempo'), 132);

  memory.set(STORAGE_KEY, '{json corrupto');
  assert.strictEqual(restored.loadFromStorage(storage, STORAGE_KEY), false);

  const brokenStorage = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
  };
  assert.strictEqual(store.saveToStorage(brokenStorage, STORAGE_KEY), false);
  assert.strictEqual(store.loadFromStorage(brokenStorage, STORAGE_KEY), false);
  assert.strictEqual(store.saveToStorage({}, STORAGE_KEY), false);
  assert.strictEqual(store.loadFromStorage({}, STORAGE_KEY), false);
});

// --- 8. Compatibilidad UMD navegador (sin module.exports) --------------------
test('UMD expone window.OmniState en navegador simulado', () => {
  const source = fs.readFileSync(STORE_PATH, 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'parameterStore.js' });

  assert.ok(sandbox.window.OmniState, 'window.OmniState debe existir');
  assert.ok(Object.isFrozen(sandbox.window.OmniState.PARAM_SCHEMA));
  const browserStore = new sandbox.window.OmniState.ParameterStore();
  assert.strictEqual(browserStore.get('theme'), 'ivory');
  browserStore.set('theme', 'grey');
  assert.strictEqual(browserStore.get('theme'), 'grey');
});

console.log('\n[PASS] parameterStore.test.js — ' + checks + ' grupos de pruebas OK');
