'use strict';

/**
 * OM-84 Studio — Pruebas de contratos del orquestador central (T6.2)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/appContracts.test.js
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const App = require(path.join(ROOT, 'js', 'app.js'));
const Theory = require(path.join(ROOT, 'js', 'music', 'theory.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function createFakeUI() {
  const calls = [];
  return {
    calls,
    callbacks: {},
    chordMemory: null,
    setActiveChord(root, quality) { calls.push(['setActiveChord', root, quality]); },
    clearActiveChord(root) { calls.push(['clearActiveChord', root]); },
    setActiveNote(midi) { calls.push(['setActiveNote', midi]); },
    clearActiveNote(midi) { calls.push(['clearActiveNote', midi]); },
    notifyRhythmStep(step, downbeat) { calls.push(['notifyRhythmStep', step, downbeat]); },
    pulseRhythm(downbeat) { calls.push(['pulseRhythm', downbeat]); },
    setNeuralMode(mode) { calls.push(['setNeuralMode', mode]); },
    setMidiStatus(label, connected) { calls.push(['setMidiStatus', label, connected]); },
    setRecording(active, elapsed) { calls.push(['setRecording', active, elapsed]); },
    setRecElapsed(sec) { calls.push(['setRecElapsed', sec]); },
    setDisplayText(text) { calls.push(['setDisplayText', text]); },
    triggerStrumBand(index, meta) { calls.push(['triggerStrumBand', index, meta]); },
    pressMute() { calls.push(['pressMute']); },
    destroy() { calls.push(['destroy']); },
  };
}

function createFakeSynth() {
  return {
    notes: null,
    stopCalls: 0,
    panicCalls: 0,
    harpCalls: 0,
    soloOnCalls: 0,
    soloOffCalls: 0,
    setChord(notes) {
      this.notes = Array.from(notes);
      this.activeChordNotes = Array.from(notes);
    },
    stopChord() {
      this.stopCalls += 1;
      this.notes = null;
      this.activeChordNotes = [];
    },
    panicAllNotesOff() {
      this.panicCalls += 1;
      this.notes = null;
      this.activeChordNotes = [];
    },
    muteHarp() {},
    setHarpSustain() {},
    setVolumes() {},
    triggerHarpNote(midi, options) {
      this.harpCalls += 1;
      return { midi, options };
    },
    noteOnSolo() { this.soloOnCalls += 1; },
    noteOffSolo() { this.soloOffCalls += 1; },
    outputMode: 'line',
    setOutputMode(mode) { this.outputMode = mode; },
    getOutputMode() { return this.outputMode; },
    humEnabled: false,
    setMainsHumEnabled(v) { this.humEnabled = !!v; },
  };
}

function createHarness() {
  const ui = createFakeUI();
  const inputHandlers = { destroy() {} };
  const app = new App({
    ui,
    inputHandlers,
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  const synth = createFakeSynth();
  app.synth = synth;
  app._audioReady = true;
  app.store.set('power', true);
  return { app, ui, synth };
}

test('app instancia store, chordMemory, UI/entradas inyectadas y no deja bucles', () => {
  const { app, ui, synth } = createHarness();
  assert.strictEqual(typeof app.store.get, 'function');
  assert.strictEqual(typeof app.chordMemory.toggleRecord, 'function');
  assert.strictEqual(app.ui, ui);
  assert.strictEqual(app.callbacks.getOutputLevel() >= 0, true);
  app.destroy();
  assert.strictEqual(app._destroyed, true);
  assert.strictEqual(synth.panicCalls >= 1, true);
});

test('regresión combinación matriz Maj+Min: Cdim y liberación total sin hold pegado', () => {
  const { app, synth } = createHarness();
  const presses = [];
  const origSetChord = synth.setChord.bind(synth);
  synth.setChord = (notes) => { presses.push(Array.from(notes)); origSetChord(notes); };

  // Secuencia real de OmniUI: cada fila nueva emite onChordPress sin meta.update.
  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  assert.strictEqual(app._heldChords.C, 1);
  app.callbacks.onChordPress('C', 'dim', { source: 'matrix', row: 'min', rows: ['maj', 'min'] });
  assert.strictEqual(app._heldChords.C, 1, 'una raíz con dos filas retenidas sigue siendo un solo hold');
  assert.deepStrictEqual(app.activeChord.notes, Theory.getChordPadMidi('C', 'dim'));
  assert.deepStrictEqual(presses[presses.length - 1], Theory.getChordPadMidi('C', 'dim'));

  // Al soltar una fila, OmniUI avisa con update:true; al soltar la última, onChordRelease.
  app.callbacks.onChordPress('C', 'minor', { source: 'matrix', row: 'maj', rows: ['min'], update: true });
  assert.deepStrictEqual(app.activeChord.notes, Theory.getChordPadMidi('C', 'minor'));
  app.callbacks.onChordRelease('C', { source: 'matrix' });
  assert.strictEqual(app._heldChords.C, undefined);
  assert.strictEqual(app.activeChord, null);
  assert.strictEqual(synth.notes, null);
  assert.strictEqual(synth.stopCalls, 1);
  app.destroy();
});

test('regresión combinación matriz Maj+Min+7th: Caug y liberación total sin hold pegado', () => {
  const { app, synth } = createHarness();

  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordPress('C', 'dim', { source: 'matrix', row: 'min', rows: ['maj', 'min'] });
  app.callbacks.onChordPress('C', 'aug', { source: 'matrix', row: 'seventh', rows: ['maj', 'min', 'seventh'] });
  assert.strictEqual(app._heldChords.C, 1);
  assert.deepStrictEqual(app.activeChord.notes, Theory.getChordPadMidi('C', 'aug'));

  app.callbacks.onChordPress('C', 'maj7', { source: 'matrix', row: 'min', rows: ['maj', 'seventh'], update: true });
  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'seventh', rows: ['maj'], update: true });
  app.callbacks.onChordRelease('C', { source: 'matrix' });
  assert.strictEqual(app._heldChords.C, undefined);
  assert.strictEqual(app.activeChord, null);
  assert.strictEqual(synth.notes, null);
  assert.strictEqual(synth.stopCalls, 1);
  app.destroy();
});

test('CHORD MEMORY: primer downbeat reproduce el acorde actual (índice 0) sin saltarlo', () => {
  const { app, synth } = createHarness();
  app.chordMemory.toggleRecord();
  app.chordMemory.recordChord({ root: 'C', quality: 'major' });
  app.chordMemory.recordChord({ root: 'G', quality: '7th' });
  app.chordMemory.toggleRecord(); // detener REC -> idle
  assert.strictEqual(app.chordMemory.togglePlay(), 'playing');
  assert.strictEqual(app.chordMemory.getCurrentChord().root, 'C');
  assert.strictEqual(app.chordMemory.getCurrentChord().quality, 'major');

  // Primer downbeat: suena C major (índice 0), sin avanzar.
  app._onRhythmStep(0, true);
  assert.strictEqual(app.activeChord.root, 'C');
  assert.strictEqual(app.activeChord.quality, 'major');
  assert.strictEqual(app.activeChord.source, 'chord-memory');
  assert.deepStrictEqual(synth.notes, Theory.getChordPadMidi('C', 'major'));
  assert.strictEqual(app.chordMemory.getCurrentChord().root, 'C');

  // Paso no-downbeat: no cambia el acorde.
  app._onRhythmStep(4, false);
  assert.strictEqual(app.activeChord.root, 'C');

  // Segundo downbeat: avanza al siguiente acorde (G7).
  app._onRhythmStep(0, true);
  assert.strictEqual(app.activeChord.root, 'G');
  assert.strictEqual(app.activeChord.quality, '7th');
  assert.deepStrictEqual(synth.notes, Theory.getChordPadMidi('G', '7th'));
  assert.strictEqual(app.chordMemory.getCurrentChord().root, 'G');

  // Al detener PLAY se suelta el acorde de Chord Memory.
  app.chordMemory.stop();
  assert.strictEqual(app.activeChord, null);
  assert.strictEqual(synth.notes, null);
  app.destroy();
});

test('T7.1: MEMORY ON cambiando Fm → Dm → G mantiene solo G activo y libera otras raíces sin huérfanos', () => {
  const { app, ui } = createHarness();
  app.store.set('memory', true);
  app.callbacks.onChordPress('F', 'minor', { source: 'matrix', row: 'min', rows: ['min'] });
  app.callbacks.onChordRelease('F', { source: 'matrix' });
  app.callbacks.onChordPress('D', 'minor', { source: 'matrix', row: 'min', rows: ['min'] });
  app.callbacks.onChordRelease('D', { source: 'matrix' });
  app.callbacks.onChordPress('G', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('G', { source: 'matrix' });
  assert.strictEqual(app.activeChord.root, 'G');
  assert.strictEqual(app.activeChord.quality, 'major');
  assert.strictEqual(app.activeChord.latched, true);
  const lastSet = ui.calls.filter(c => c[0] === 'setActiveChord').pop();
  assert.deepStrictEqual(lastSet, ['setActiveChord', 'G', 'major']);

  // Soltar otra raíz cuando MEMORY OFF no apaga el acorde activo actual ni deja huérfanos.
  app.store.set('memory', false);
  app.callbacks.onChordPress('C', 'major', { source: 'qwerty' });
  app.callbacks.onChordPress('G', 'major', { source: 'qwerty' });
  app.callbacks.onChordRelease('C', { source: 'qwerty' });
  assert.strictEqual(app.activeChord.root, 'G');
  const afterRelease = ui.calls.filter(c => c[0] === 'setActiveChord').pop();
  assert.deepStrictEqual(afterRelease, ['setActiveChord', 'G', 'major']);
  app.destroy();
});

test('T7.4/T8.4: AUTO-BASS desduplicado via setChordBassEnabled, bombea con ritmo y limpia al soltar', () => {
  const { app, synth } = createHarness();
  let chordBassEnabled = null;
  let pulsed = 0;
  let lastBassNotes = null;
  synth.setChordBassEnabled = (flag) => { chordBassEnabled = Boolean(flag); };
  synth.pulseChord = () => { pulsed += 1; };
  app.rhythm = {
    isRunning: () => false,
    setAutoBass: () => {},
    setBassNotes: (notes) => { lastBassNotes = notes; },
    stop: () => {},
  };

  app.store.set('autoBass', true);
  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  assert.strictEqual(chordBassEnabled, true, 'chordBassBus habilitado sin ritmo (cero doble 66 Hz)');
  assert.deepStrictEqual(lastBassNotes, [48, 55, 52, 48]);

  app.callbacks.onChordRelease('C', { source: 'matrix' });
  assert.deepStrictEqual(lastBassNotes, [], 'al soltar acorde no queda C fantasma');

  // Con acorde activo y pulso rítmico, AUTO-BASS bombea el acorde; en MANUAL apaga chordBassBus.
  app.callbacks.onChordPress('F', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app._onChordPulse(0.8);
  assert.strictEqual(pulsed, 1);
  app.store.set('autoBass', false);
  app._onChordPulse(0.8);
  assert.strictEqual(pulsed, 1);
  assert.strictEqual(chordBassEnabled, false);
  app.destroy();
});

test('T7.5: Teclado QWERTY cromático de 12 notas en SOLO NOTES / HARP ENV sin alterar CHORDS', () => {
  const InputHandlers = require(path.join(ROOT, 'js', 'input', 'inputHandlers.js'));
  const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const store = State.createParameterStore();
  const events = [];
  const ih = new InputHandlers({
    store,
    theory: Theory,
    autoInitMidi: false,
    keyboardTarget: null,
    attachKeyboard: false,
    attachBlur: false,
    callbacks: {
      onSoloNoteOn: (midi, vel, meta) => events.push(['on', midi, meta.mode]),
      onSoloNoteOff: (midi, meta) => events.push(['off', midi, meta.mode]),
      onChordPress: (r, q) => events.push(['chord', r, q]),
    },
  });

  // 12 notas cromáticas consecutivas: Z S X D C V G B H N J M
  const chromaticCodes = [
    'KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV',
    'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  ];
  store.set('playMode', 'solo');
  store.set('soloLayout', 'chromatic');
  for (const code of chromaticCodes) {
    ih.handleKeyDown({ code, key: code.slice(-1).toLowerCase(), preventDefault() {} });
    ih.handleKeyUp({ code, key: code.slice(-1).toLowerCase(), preventDefault() {} });
  }
  const played = events.filter(e => e[0] === 'on').map(e => e[1]);
  assert.deepStrictEqual(played, [48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59]);

  // En HARP ENV también entrega las 12 notas cromáticas.
  events.length = 0;
  store.set('playMode', 'harp_env');
  ih.handleKeyDown({ code: 'KeyQ', key: 'q', preventDefault() {} });
  ih.handleKeyDown({ code: 'Digit2', key: '2', preventDefault() {} });
  ih.handleKeyUp({ code: 'KeyQ', key: 'q', preventDefault() {} });
  ih.handleKeyUp({ code: 'Digit2', key: '2', preventDefault() {} });
  assert.deepStrictEqual(events.filter(e => e[0] === 'on'), [['on', 60, 'harp_env'], ['on', 61, 'harp_env']]);

  // En CHORDS mantiene intacto el mapeo 3x12 (KeyQ = Db major).
  events.length = 0;
  store.set('playMode', 'chords');
  ih.handleKeyDown({ code: 'KeyQ', key: 'q', preventDefault() {} });
  assert.deepStrictEqual(events[0], ['chord', 'Db', 'major']);
  ih.destroy();
});

test('Fase 8: circuitProfile, vintageTuning y _syncChordBassBus (sin doble 66 Hz)', () => {
  const { createParameterStore } = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const store = createParameterStore({ power: true, autoBass: true, rhythmPlaying: false });
  const calls = [];
  const app = {
    store,
    _audioReady: true,
    synth: {
      setCircuitProfile(v) { calls.push(['synth.circuit', v]); },
      setVintageTuning(v) { calls.push(['synth.tune', v]); },
      setChordBassEnabled(v) { calls.push(['synth.chordBass', v]); },
      startSustainedBass() { throw new Error('no debe llamar startSustainedBass'); },
    },
    rhythm: {
      isRunning() { return store.get('rhythmPlaying'); },
      setCircuitProfile(v) { calls.push(['rhythm.circuit', v]); },
      setAutoBass(v) { calls.push(['rhythm.autoBass', v]); },
    },
  };
  const AppCtor = require(path.join(ROOT, 'js', 'app.js'));
  app._syncChordBassBus = AppCtor.prototype._syncChordBassBus.bind(app);
  app._onParamChange = AppCtor.prototype._onParamChange.bind(app);

  app._onParamChange('circuitProfile', 'om27');
  app._onParamChange('vintageTuning', 'vintage');
  app._syncChordBassBus();
  assert.deepStrictEqual(calls, [
    ['synth.circuit', 'om27'],
    ['rhythm.circuit', 'om27'],
    ['synth.tune', 'vintage'],
    ['synth.chordBass', true],
  ]);

  // Al encender ritmo -> deshabilita chordBassBus para ceder paso al walking bass.
  calls.length = 0;
  store.set('rhythmPlaying', true);
  app._syncChordBassBus();
  assert.deepStrictEqual(calls, [['synth.chordBass', false]]);
  // Sin acorde activo en CHORDS, rasguear el arpa no debe disparar C major por defecto.
  let harpCalls = 0;
  app.synth = { triggerHarpNote() { harpCalls += 1; } };
  app.activeChord = null;
  app.store.set('playMode', 'chords');
  app._ensureAudio = () => Promise.resolve(null);
  app._handleStrumBand = AppCtor.prototype._handleStrumBand.bind(app);
  app._handleStrumBand(0, { velocity: 0.9 });
  assert.strictEqual(harpCalls, 0, 'el strumplate sin acorde activo no debe sonar');
});

test('Fase 10: outputMode (line/speaker) se suscribe y se propaga a synthEngine', () => {
  const { app, synth } = createHarness();
  assert.strictEqual(app.store.get('outputMode'), 'line');
  app.store.set('outputMode', 'speaker');
  assert.strictEqual(synth.outputMode, 'speaker');
  assert.strictEqual(synth.getOutputMode(), 'speaker');

  // Valor inválido rechazado sin alterar el modo actual.
  assert.strictEqual(app.store.set('outputMode', 'bluetooth'), false);
  assert.strictEqual(app.store.get('outputMode'), 'speaker');
  assert.strictEqual(synth.outputMode, 'speaker');

  // _applyAllParamsToAudio reaplica el modo actual al inicializar/reconstruir audio.
  synth.outputMode = null;
  app._applyAllParamsToAudio();
  assert.strictEqual(synth.outputMode, 'speaker');

  app.store.set('outputMode', 'line');
  assert.strictEqual(synth.outputMode, 'line');
  app.destroy();
});

test('T19.3: mainsHumEnabled (default false) se propaga al synth y se reaplica al audio', () => {
  const { app, synth } = createHarness();
  assert.strictEqual(app.store.get('mainsHumEnabled'), false);
  app.store.set('mainsHumEnabled', true);
  assert.strictEqual(synth.humEnabled, true, 'HUM 60Hz debe activar setMainsHumEnabled(true)');
  app.store.set('mainsHumEnabled', false);
  assert.strictEqual(synth.humEnabled, false, 'HUM 60Hz debe desactivar setMainsHumEnabled(false)');

  // _applyAllParamsToAudio reaplica el estado persistido tras reconstruir audio.
  synth.humEnabled = false;
  app.store.set('mainsHumEnabled', true);
  synth.humEnabled = false;
  app._applyAllParamsToAudio();
  assert.strictEqual(synth.humEnabled, true);

  // El botón del popover SETUP está en index.html sin AudioNode y el UI lo rastrea.
  const fs = require('fs');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'), 'utf8');
  assert.ok(/data-param="mainsHumEnabled"[^>]*aria-pressed="false"/.test(html));
  assert.ok(html.includes('>HUM 60Hz</button>'));
  assert.ok(uiSrc.includes("'mainsHumEnabled'"));
  app.destroy();
});

test('Fase 12 (T12.2): orientación física del Strumplate (arriba=banda 11, abajo=banda 0, glissando C major)', () => {
  const fs = require('fs');
  const OmniUI = require(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'));
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');
  const block = css.match(/\.strumplate-bands\s*\{[^}]*\}/);
  assert.ok(block, 'debe existir el bloque .strumplate-bands');
  assert.ok(
    /flex-direction:\s*column-reverse\s*;/.test(block[0]),
    'la banda 0 debe quedar abajo (flex-direction: column-reverse)'
  );
  assert.ok(
    /\.strum-band:first-child\s*\{[^}]*border-bottom:\s*0/.test(css),
    'sin borde inferior exterior en la banda 0 (primera hija en column-reverse)'
  );

  const rect = { top: 100, bottom: 220, height: 120 };
  const fakeUi = {
    refs: { strumBands: { getBoundingClientRect: () => rect } },
    _strumRect: null,
  };
  const bandAt = (y) => OmniUI.prototype._bandIndexFromY.call(fakeUi, y);
  assert.strictEqual(bandAt(rect.top), 11, 'borde superior -> banda 11');
  assert.strictEqual(bandAt(rect.top + 1), 11);
  assert.strictEqual(bandAt(rect.bottom), 0, 'borde inferior -> banda 0');
  assert.strictEqual(bandAt(rect.bottom - 1), 0);

  // Glissando físico de abajo hacia arriba: bandas 0..11 y notas reales de C major.
  const emitted = [];
  for (let y = rect.bottom - 0.5; y >= rect.top + 0.5; y -= 0.5) {
    const band = bandAt(y);
    if (emitted[emitted.length - 1] !== band) emitted.push(band);
  }
  assert.deepStrictEqual(emitted, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepStrictEqual(
    emitted.map((band) => Theory.getStrumplateMidi('C', 'major')[band]),
    [60, 64, 55, 72, 76, 67, 84, 88, 79, 96, 100, 91]
  );
});

test('Fase 12 (T12.2): Strumplate de 12 contactos en app, UI, QWERTY y MIDI (sin Backspace)', () => {
  const InputHandlers = require(path.join(ROOT, 'js', 'input', 'inputHandlers.js'));
  const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const OmniUI = require(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'));
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
  const codes = [
    'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6',
    'Digit7', 'Digit8', 'Digit9', 'Digit0', 'Minus', 'Equal',
  ];

  assert.strictEqual(App.MAX_STRUM_BANDS, 12);
  assert.strictEqual(OmniUI.BAND_COUNT, 12);
  assert.deepStrictEqual(OmniUI.STRUM_HINTS, keys);
  assert.strictEqual(InputHandlers.STRUM_KEY_COUNT, 12);
  assert.deepStrictEqual(InputHandlers.STRUM_CODES, codes);
  assert.deepStrictEqual(InputHandlers.STRUM_KEYS, keys);
  assert.deepStrictEqual(InputHandlers.STRUM_HINTS, keys);

  const store = State.createParameterStore();
  const bands = [];
  const ih = new InputHandlers({
    store,
    theory: Theory,
    autoInitMidi: false,
    keyboardTarget: null,
    attachKeyboard: false,
    attachBlur: false,
    callbacks: { onStrumBand: (index) => bands.push(index) },
  });

  // Fila numérica 1..= -> bandas 0..11; Backspace ya no pertenece al mapeo.
  for (let i = 0; i < keys.length; i++) {
    ih.handleKeyDown({ code: codes[i], key: keys[i], preventDefault() {} });
    ih.handleKeyUp({ code: codes[i], key: keys[i], preventDefault() {} });
  }
  assert.deepStrictEqual(bands, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.strictEqual(
    ih.handleKeyDown({ code: 'Backspace', key: 'Backspace', preventDefault() {} }),
    false,
    'Backspace no debe disparar ninguna banda'
  );

  // MIDI en CHORDS: C4 (60) -> banda 0 ... C7+ (96+) -> banda 11.
  for (const [midi, expected] of [[60, 0], [78, 6], [96, 11], [108, 11]]) {
    bands.length = 0;
    ih.handleMidiMessage(new Uint8Array([0x90, midi, 100]));
    assert.deepStrictEqual(bands, [expected], 'MIDI ' + midi);
    ih.handleMidiMessage(new Uint8Array([0x80, midi, 0]));
  }
  ih.destroy();
});

test('Fase 13 (T13.3): foley se instancia, sincroniza buttonClicks y enruta kinds (matriz/QWERTY/power/switch)', () => {
  const events = [];
  function FakeFoley(ctx) {
    this.ctx = ctx;
    this.enabled = true;
    this.preloaded = 0;
    this.destroyed = 0;
    events.push(['new', ctx]);
  }
  FakeFoley.prototype.preload = function () {
    this.preloaded += 1;
    events.push(['preload']);
    return Promise.resolve({ loaded: 11, total: 11 });
  };
  FakeFoley.prototype.setEnabled = function (value) {
    this.enabled = !!value;
    events.push(['setEnabled', !!value]);
  };
  FakeFoley.prototype.isEnabled = function () { return this.enabled; };
  FakeFoley.prototype.play = function (kind) {
    events.push(['play', kind]);
    return true;
  };
  FakeFoley.prototype.destroy = function () {
    this.destroyed += 1;
    events.push(['destroy']);
  };

  const ui = createFakeUI();
  const app = new App({
    ui,
    inputHandlers: { destroy() {} },
    buttonFoleyCtor: FakeFoley,
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });

  // La suscripción a buttonClicks se sincroniza al crear el foley.
  app.store.set('buttonClicks', false);
  const mockCtx = { destination: {} };
  const foley = app._initButtonFoley(mockCtx);
  assert.ok(foley instanceof FakeFoley);
  assert.strictEqual(foley.ctx, mockCtx);
  assert.strictEqual(foley.enabled, false, 'arranca desactivado si buttonClicks=false');
  assert.strictEqual(foley.preloaded, 1, 'preload se llama al inicializar audio');

  // Suscripción viva buttonClicks -> setEnabled.
  app.store.set('buttonClicks', true);
  assert.strictEqual(foley.enabled, true);
  app.store.set('buttonClicks', false);
  assert.strictEqual(foley.enabled, false);
  app.store.set('buttonClicks', true);
  assert.strictEqual(foley.enabled, true);

  // Callbacks UI: matriz (ratón/táctil) y botones de la barra/chasis.
  events.length = 0;
  app.callbacks.onMatrixKeyDown({ source: 'matrix', index: 0 });
  app.callbacks.onMatrixKeyUp({ source: 'matrix', index: 0 });
  app.callbacks.onButtonInteract('power');
  app.callbacks.onButtonInteract('switch');
  // Callbacks QWERTY/MIDI: matriz y atajos; MIDI no genera clics mecánicos.
  const inputCallbacks = app._buildInputCallbacks();
  inputCallbacks.onMatrixKeyDown({ source: 'qwerty' });
  inputCallbacks.onMatrixKeyDown({ source: 'midi' });
  inputCallbacks.onMatrixKeyUp({ source: 'qwerty' });
  inputCallbacks.onMatrixKeyUp({ source: 'midi' });
  inputCallbacks.onRhythmToggle(true);
  inputCallbacks.onMemoryToggle(true);
  inputCallbacks.onOctaveChange(1);
  assert.deepStrictEqual(events, [
    ['play', 'chordDown'],
    ['play', 'chordUp'],
    ['play', 'power'],
    ['play', 'switch'],
    ['play', 'chordDown'],
    ['play', 'chordUp'],
    ['play', 'power'],
    ['play', 'switch'],
    ['play', 'switch'],
  ]);

  events.length = 0;
  app.destroy();
  assert.strictEqual(foley.destroyed, 1, 'destroy() limpia buttonFoley');
  assert.strictEqual(app.buttonFoley, null);
  assert.strictEqual(app._playButtonClick('chordDown'), false, 'tras destroy no reproduce');
});

test('Fase 13 (T13.3): app opera sin fallar cuando OmniButtonFoley está ausente o lanza', () => {
  const absent = new App({
    ui: createFakeUI(),
    inputHandlers: { destroy() {} },
    buttonFoleyCtor: null,
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  assert.strictEqual(absent._initButtonFoley({ destination: {} }), null);
  assert.strictEqual(absent._playButtonClick('chordDown'), false);
  absent.callbacks.onMatrixKeyDown({ source: 'matrix' });
  absent.callbacks.onMatrixKeyUp({ source: 'matrix' });
  absent.callbacks.onButtonInteract('power');
  absent.store.set('buttonClicks', false);
  absent.store.set('buttonClicks', true);
  absent.destroy();

  function ThrowingFoley() { throw new Error('sin audio'); }
  const broken = new App({
    ui: createFakeUI(),
    inputHandlers: { destroy() {} },
    buttonFoleyCtor: ThrowingFoley,
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  assert.strictEqual(broken._initButtonFoley({ destination: {} }), null);
  assert.strictEqual(broken._playButtonClick('power'), false);
  broken.destroy();
});

test('Fase 13 (T13.3): app integra OmniButtonFoley real con AudioContext mock sin buffers', () => {
  const app = new App({
    ui: createFakeUI(),
    inputHandlers: { destroy() {} },
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  let gains = 0;
  const ctx = {
    destination: {},
    createGain() {
      gains += 1;
      return { gain: { value: 1 }, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return { playbackRate: { value: 1 }, connect() {}, disconnect() {}, start() {} };
    },
    decodeAudioData() { return Promise.resolve({ duration: 0.1 }); },
  };
  const foley = app._initButtonFoley(ctx);
  assert.ok(foley, 'se crea la instancia real');
  assert.strictEqual(typeof foley.play, 'function');
  assert.ok(foley.outputGain, 'bus del foley creado');
  assert.strictEqual(gains >= 1, true);
  assert.strictEqual(foley.isEnabled(), true);
  // Aún sin buffers decodificados (preload async) no falla ni suena.
  assert.strictEqual(app._playButtonClick('chordDown'), false);
  app.destroy();
  assert.strictEqual(app.buttonFoley, null);
});

test('Fase 13 (T13.3): InputHandlers emite onMatrixKeyDown/Up para QWERTY (sin repeat, strum mudo) y UI clasifica power/switch', () => {
  const InputHandlers = require(path.join(ROOT, 'js', 'input', 'inputHandlers.js'));
  const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const OmniUI = require(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'));
  const store = State.createParameterStore();
  const events = [];
  const ih = new InputHandlers({
    store,
    theory: Theory,
    autoInitMidi: false,
    keyboardTarget: null,
    attachKeyboard: false,
    attachBlur: false,
    callbacks: {
      onMatrixKeyDown: (meta) => events.push(['down', meta.source, meta.mode]),
      onMatrixKeyUp: (meta) => events.push(['up', meta.source, meta.mode]),
    },
  });

  // Matriz QWERTY en CHORDS: down/up una sola vez; auto-repeat ignorado.
  assert.strictEqual(ih.handleKeyDown({ code: 'KeyQ', key: 'q', preventDefault() {} }), true);
  assert.strictEqual(ih.handleKeyDown({ code: 'KeyQ', key: 'q', repeat: true, preventDefault() {} }), false);
  ih.handleKeyUp({ code: 'KeyQ', key: 'q', preventDefault() {} });
  assert.deepStrictEqual(events, [
    ['down', 'qwerty', 'chords'],
    ['up', 'qwerty', 'chords'],
  ]);

  // Strumplate capacitivo: silencioso (sin callbacks de matriz).
  events.length = 0;
  ih.handleKeyDown({ code: 'Digit1', key: '1', preventDefault() {} });
  ih.handleKeyUp({ code: 'Digit1', key: '1', preventDefault() {} });
  assert.deepStrictEqual(events, []);

  // Modo melódico cromático (teclas tipo piano): también down/up.
  store.set('playMode', 'solo');
  store.set('soloLayout', 'chromatic');
  ih.handleKeyDown({ code: 'KeyZ', key: 'z', preventDefault() {} });
  ih.handleKeyUp({ code: 'KeyZ', key: 'z', preventDefault() {} });
  assert.deepStrictEqual(events, [
    ['down', 'qwerty', 'solo'],
    ['up', 'qwerty', 'solo'],
  ]);
  ih.destroy();

  // Clasificación de botones UI: POWER y RHYTHM START/STOP -> 'power'; resto -> 'switch'.
  const fakeUi = {};
  const kind = (el, paramId) => OmniUI.prototype._buttonInteractKind.call(fakeUi, el, paramId);
  assert.strictEqual(kind({ id: 'power-btn', getAttribute: () => null }, 'power'), 'power');
  assert.strictEqual(kind({ id: 'rhythm-start-btn', getAttribute: () => null }, 'rhythmPlaying'), 'power');
  assert.strictEqual(kind({ id: 'memory-btn', getAttribute: () => null }, 'memory'), 'switch');
  assert.strictEqual(kind({ getAttribute: () => 'mute-harp' }, null), 'switch');
  assert.strictEqual(kind({ getAttribute: () => null }, null), 'switch');
});

test('Fase 13 (auditoría @validator): POWER OFF difiere la suspensión 220 ms para que el clunk suene con ctx running', () => {
  assert.strictEqual(App.POWER_OFF_SUSPEND_DELAY_MS, 220);
  const ui = createFakeUI();
  const app = new App({
    ui,
    inputHandlers: { destroy() {} },
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  const ctx = {
    state: 'running',
    destination: {},
    suspendCalls: 0,
    suspend() { this.suspendCalls += 1; this.state = 'suspended'; return Promise.resolve(); },
    resume() { this.state = 'running'; return Promise.resolve(); },
  };
  app.audioCtx = ctx;
  const playStates = [];
  app.buttonFoley = {
    play(kind) { playStates.push([kind, ctx.state]); return true; },
    setEnabled() {},
    preload() { return Promise.resolve(); },
    destroy() {},
  };

  // POWER ON: sin suspensión programada.
  app.store.set('power', true);
  assert.strictEqual(app._powerOffSuspendTimer, null);
  assert.strictEqual(ctx.suspendCalls, 0);

  // POWER OFF con el orden real de OmniUI: store.set(power,false) dispara la
  // notificación síncrona (_handlePowerOff) y DESPUÉS la UI reproduce el clunk
  // (onButtonInteract -> play('power')). La suspensión debe quedar diferida.
  const realSetTimeout = global.setTimeout;
  let scheduled = null;
  global.setTimeout = (fn, delay) => { scheduled = { fn, delay }; return 999; };
  app.store.set('power', false);
  global.setTimeout = realSetTimeout;

  assert.ok(scheduled, 'la suspensión se programa diferida, no inmediata');
  assert.strictEqual(scheduled.delay, App.POWER_OFF_SUSPEND_DELAY_MS);
  assert.strictEqual(ctx.suspendCalls, 0, 'el contexto NO se suspende en el acto');
  assert.strictEqual(app._playButtonClick('power'), true);
  assert.deepStrictEqual(playStates, [['power', 'running']], 'el clunk suena con ctx running');

  // Al vencer la ventana (power sigue OFF) el contexto se suspende una sola vez.
  scheduled.fn();
  assert.strictEqual(app._powerOffSuspendTimer, null);
  assert.strictEqual(ctx.suspendCalls, 1);
  assert.strictEqual(ctx.state, 'suspended');

  // POWER ON dentro de la ventana cancela el temporizador pendiente y el
  // callback ya vencido es inocuo (recomprueba power antes de suspender).
  app.store.set('power', true);
  assert.strictEqual(app._powerOffSuspendTimer, null);
  global.setTimeout = (fn, delay) => { scheduled = { fn, delay }; return 998; };
  app.store.set('power', false);
  global.setTimeout = realSetTimeout;
  assert.ok(scheduled, 'POWER OFF reprograma la suspensión diferida');
  assert.notStrictEqual(app._powerOffSuspendTimer, null);
  app.store.set('power', true);
  assert.strictEqual(app._powerOffSuspendTimer, null, 'POWER ON cancela la suspensión pendiente');
  scheduled.fn();
  assert.strictEqual(ctx.suspendCalls, 1, 'el callback vencido no suspende con POWER ON');

  // destroy() limpia el temporizador pendiente sin suspender de más.
  global.setTimeout = (fn, delay) => { scheduled = { fn, delay }; return 997; };
  app.store.set('power', false);
  global.setTimeout = realSetTimeout;
  assert.notStrictEqual(app._powerOffSuspendTimer, null);
  app.destroy();
  assert.strictEqual(app._powerOffSuspendTimer, null, 'destroy() cancela la suspensión pendiente');
  assert.strictEqual(ctx.suspendCalls, 1);
});

test('regresión acordes rápidos solapados sin MEMORY (C -> G -> Cm -> soltar todos) nunca deja acorde pegado', () => {
  const { createParameterStore } = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const store = createParameterStore({ power: true, memory: false });
  const ui = createFakeUI();
  const app = new App({
    store,
    ui,
    theory: Theory,
    autoBindFirstGesture: false,
    autoInitMidi: false,
    attachKeyboard: false,
    attachBlur: false,
    keyboardTarget: null,
  });
  const synth = createFakeSynth();
  app.synth = synth;
  app._audioReady = true;

  const ih = app.inputHandlers;
  const down = (code) => ih.handleKeyDown({ code, preventDefault() {} });
  const up = (code) => ih.handleKeyUp({ code, preventDefault() {} });

  // C maj (KeyY) -> G maj (KeyU) -> C min (KeyH): la columna C recibe 2 filas con G en medio.
  down('KeyY');
  down('KeyU');
  down('KeyH');
  assert.strictEqual(app._heldChords.C, 1, 'misma fuente QWERTY no duplica el contador de la columna C');
  assert.strictEqual(app.activeChord.root, 'C');
  assert.strictEqual(app.activeChord.quality, 'dim');

  up('KeyY');
  up('KeyU');
  up('KeyH');
  assert.strictEqual(app.activeChord, null, 'al soltar todas las teclas no queda acorde activo');
  assert.strictEqual(synth.notes, null, 'el sintetizador debe silenciar el acorde');
  assert.strictEqual(Object.keys(app._heldChords).length, 0);
  assert.strictEqual(app._heldChordStack.length, 0);
  assert.strictEqual(synth.stopCalls >= 1, true);
  app.destroy();
});

test('T14.2: soloVolume, rhythmBank <-> rhythmStyle, onRhythmButtonPress y Chord Memory dual off/on', () => {
  const { app, synth } = createHarness();
  let lastVolumes = null;
  synth.setVolumes = (v) => { lastVolumes = v; };

  // soloVolume se propaga a synth.setVolumes({ chord, harp, solo })
  app.store.set('soloVolume', 0.42);
  assert.ok(lastVolumes, 'setVolumes debe haberse invocado');
  assert.strictEqual(lastVolumes.solo, 0.42);

  // rhythmBank <-> rhythmStyle emparejados
  app.store.set('rhythmBank', true);
  assert.strictEqual(app.store.get('rhythmStyle'), 'march');
  app.store.set('rhythmStyle', 'disco');
  assert.strictEqual(app.store.get('rhythmBank'), false);
  app.store.set('rhythmStyle', 'swing');
  assert.strictEqual(app.store.get('rhythmBank'), true);

  // onRhythmButtonPress con autoBass ON y sin acorde arma synchroStart
  app.store.set('autoBass', true);
  app.store.set('rhythmBank', false);
  app.store.set('rhythmPlaying', false);
  app.store.set('synchroStart', false);
  app.callbacks.onRhythmButtonPress(0); // rock1
  assert.strictEqual(app.store.get('rhythmStyle'), 'rock1');
  assert.strictEqual(app.store.get('synchroStart'), true);
  // Volver a pulsar el botón activo cancela/detiene
  app.callbacks.onRhythmButtonPress(0);
  assert.strictEqual(app.store.get('synchroStart'), false);
  assert.strictEqual(app.store.get('rhythmPlaying'), false);

  // Chord Memory dual: modo ON (record / enter / delete) y modo OFF (playback / repeat / step)
  app.store.set('chordMemoryMode', true);
  app.callbacks.onChordMemoryHardwareAction('rec'); // empieza REC
  assert.strictEqual(app.chordMemory.getState(), 'recording');
  app.activeChord = { root: 'C', quality: 'major', notes: Theory.getChordPadMidi('C', 'major'), latched: true };
  app.callbacks.onChordMemoryHardwareAction('enter');
  app.activeChord = { root: 'G', quality: '7th', notes: Theory.getChordPadMidi('G', '7th'), latched: true };
  app.callbacks.onChordMemoryHardwareAction('enter');
  assert.strictEqual(app.chordMemory.getCount(), 2);

  // Salir de modo ON durante REC cierra la grabación limpiamente
  app.store.set('chordMemoryMode', false);
  assert.strictEqual(app.chordMemory.getState(), 'idle');

  // En modo OFF: DEL alterna repeat
  assert.strictEqual(app.store.get('chordMemoryRepeat'), true);
  app.callbacks.onChordMemoryHardwareAction('del');
  assert.strictEqual(app.store.get('chordMemoryRepeat'), false);
  assert.strictEqual(app.chordMemory.getRepeat(), false);

  // En modo OFF: REC (playback) sin ritmo inicia reproduciendo inmediatamente el primer acorde
  app.callbacks.onChordMemoryHardwareAction('rec');
  assert.strictEqual(app.chordMemory.getState(), 'playing');
  assert.strictEqual(app.activeChord.root, 'C');
  // Píldora negra (STEP) avanza al siguiente y luego detiene por repeat=false
  app.callbacks.onChordMemoryHardwareAction('enter');
  assert.strictEqual(app.activeChord.root, 'G');
  app.callbacks.onChordMemoryHardwareAction('enter');
  assert.strictEqual(app.chordMemory.getState(), 'idle');

  // En modo ON: DEL borra último paso; Shift/clearAll limpia todo
  app.store.set('chordMemoryMode', true);
  app.callbacks.onChordMemoryHardwareAction('del');
  assert.strictEqual(app.chordMemory.getCount(), 1);
  app.callbacks.onChordMemoryHardwareAction('del', { clearAll: true });
  assert.strictEqual(app.chordMemory.getCount(), 0);

  app.destroy();
});

test('Fase 15: MEMORY desde BTN_MEM_POWER (2A), MUTE Instant Off (3A) y guardas POWER OFF', () => {
  const { app, synth } = createHarness();
  let mutedHarp = 0;
  synth.muteHarp = () => { mutedHarp += 1; };

  // 2A: BTN_MEM_POWER (chordMemoryMode) activa memory (sustain indefinido) dentro del OM-84
  app.store.set('chordMemoryMode', true);
  assert.strictEqual(app.store.get('memory'), true);
  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('C', { source: 'matrix' });
  assert.ok(app.activeChord && app.activeChord.root === 'C' && app.activeChord.latched === true);

  // 3A: MUTE (Instant Off) corta arpa + acorde sostenido + ritmo al instante
  app.store.set('rhythmPlaying', true);
  app.callbacks.onMuteHarp();
  assert.strictEqual(mutedHarp, 1);
  assert.strictEqual(app.activeChord, null);
  assert.strictEqual(app.store.get('rhythmPlaying'), false);

  // 2A: autoBass + rhythmPlaying sostiene acorde incluso con chordMemoryMode=false
  app.store.set('chordMemoryMode', false);
  assert.strictEqual(app.store.get('memory'), false);
  app.store.set('autoBass', true);
  app.store.set('rhythmPlaying', true);
  app.callbacks.onChordPress('G', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('G', { source: 'matrix' });
  assert.ok(app.activeChord && app.activeChord.root === 'G' && app.activeChord.latched === true);

  // POWER OFF desarma synchroStart, detiene chordMemory y bloquea nuevos acordes fantasma
  app.store.set('rhythmPlaying', false);
  app.store.set('synchroStart', true);
  app.store.set('power', false);
  assert.strictEqual(app.store.get('synchroStart'), false);
  assert.strictEqual(app.activeChord, null);

  // Botón de ritmo con POWER OFF selecciona estilo pero NO arma synchroStart
  app.callbacks.onRhythmButtonPress(1); // rock2
  assert.strictEqual(app.store.get('rhythmStyle'), 'rock2');
  assert.strictEqual(app.store.get('synchroStart'), false);
  assert.strictEqual(app.store.get('rhythmPlaying'), false);

  // Pulsar acorde con POWER OFF no deja acorde fantasma
  app.callbacks.onChordPress('F', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  assert.strictEqual(app.activeChord, null);

  // Pasar de autoBass=true a false con synchroStart armado (y POWER ON) arranca ritmo inmediatamente
  app.store.set('power', true);
  app.store.set('autoBass', true);
  app.store.set('synchroStart', true);
  app.store.set('autoBass', false);
  assert.strictEqual(app.store.get('synchroStart'), false);
  assert.strictEqual(app.store.get('rhythmPlaying'), true);

  app.destroy();
});

test('Fase 16: KEYBOARD monofónico OM-84 (pila legato), POLY y acompañamiento en vivo conservado', () => {
  const { app, synth } = createHarness();
  const events = [];
  synth.noteOnSolo = (midi, vel) => events.push({ t: 'on', midi, vel });
  synth.noteOffSolo = (midi) => events.push({ t: 'off', midi });

  // Sostener acorde C con MEMORY en CHORDS y pasar a KEYBOARD con matriz en ACORDES -> sigue sonando
  app.store.set('chordMemoryMode', true);
  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('C', { source: 'matrix' });
  app.store.set('playMode', 'solo');
  assert.ok(app.activeChord && app.activeChord.root === 'C', 'el acorde enclavado sigue activo al entrar a KEYBOARD');

  // Prioridad monofónica OM-84 con legato al soltar la última nota
  app.store.set('keyboardPolyMode', 'mono');
  app.callbacks.onSoloNoteOn(60, 0.8, { source: 'piano', mode: 'solo' });
  app.callbacks.onSoloNoteOn(64, 0.9, { source: 'piano', mode: 'solo' });
  assert.deepStrictEqual(
    events.map((e) => `${e.t}:${e.midi}`),
    ['on:60', 'off:60', 'on:64'],
    'mono corta la nota previa al tocar una nueva'
  );
  app.callbacks.onSoloNoteOff(64, { source: 'piano', mode: 'solo' });
  assert.deepStrictEqual(
    events.map((e) => `${e.t}:${e.midi}`),
    ['on:60', 'off:60', 'on:64', 'off:64', 'on:60'],
    'soltar la última nota en mono vuelve legato a la nota previa aún retenida'
  );
  app.callbacks.onSoloNoteOff(60, { source: 'piano', mode: 'solo' });

  // En POLY permite varias notas simultáneas sin cortar la previa
  events.length = 0;
  app.store.set('keyboardPolyMode', 'poly');
  app.callbacks.onSoloNoteOn(60, 0.8, { source: 'piano', mode: 'solo' });
  app.callbacks.onSoloNoteOn(64, 0.8, { source: 'piano', mode: 'solo' });
  assert.deepStrictEqual(events.map((e) => `${e.t}:${e.midi}`), ['on:60', 'on:64']);

  // Cambiar melodicMatrixRole a 'notes' limpia el acorde activo
  app.store.set('melodicMatrixRole', 'notes');
  assert.strictEqual(app.activeChord, null);

  app.destroy();
});

// === T17.4 — Acordes/notas colgadas, PANIC/MUTE y matrixRole ================

test('T17.4: soltar acorde con MEMORY ON marca latched y apagar MEMORY lo libera', () => {
  const { app, synth } = createHarness();
  app.store.set('memory', true);
  assert.strictEqual(app.store.get('chordMemoryMode'), true, 'sync memory -> chordMemoryMode');

  app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('C', { source: 'matrix' });
  assert.ok(app.activeChord);
  assert.strictEqual(app.activeChord.root, 'C');
  assert.strictEqual(app.activeChord.latched, true);
  assert.strictEqual(Object.keys(app._heldChordSources).length, 0);
  assert.strictEqual(app._heldChordStack.length, 0);

  const stopsBefore = synth.stopCalls;
  app.store.set('memory', false);
  assert.strictEqual(app.store.get('chordMemoryMode'), false, 'sync memory -> chordMemoryMode OFF');
  assert.strictEqual(app.activeChord, null);
  assert.ok(synth.stopCalls > stopsBefore, 'stopChord debe ejecutarse al liberar');
  app.destroy();
});

test('T17.4: acorde latcheado por autoBass+ritmo se libera al detener el ritmo (sin bajo colgado)', () => {
  const { app, synth } = createHarness();
  const bassCalls = [];
  let rhythmStops = 0;
  app.rhythm = {
    isRunning: () => false,
    start: () => {},
    stop: () => { rhythmStops += 1; },
    setBassNotes: (notes) => { bassCalls.push(Array.from(notes)); },
    setAutoBass: () => {},
  };
  app.store.set('memory', false);
  app.store.set('autoBass', true);
  app.store.set('rhythmPlaying', true);

  app.callbacks.onChordPress('G', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  app.callbacks.onChordRelease('G', { source: 'matrix' });
  assert.ok(app.activeChord);
  assert.strictEqual(app.activeChord.source, 'matrix');
  assert.strictEqual(app.activeChord.latched, true);
  assert.strictEqual(app._heldChordStack.length, 0);

  const stopsBefore = synth.stopCalls;
  app.store.set('rhythmPlaying', false);
  assert.strictEqual(rhythmStops, 1);
  assert.strictEqual(app.activeChord, null);
  assert.strictEqual(synth.notes, null);
  assert.ok(synth.stopCalls > stopsBefore);
  assert.deepStrictEqual(bassCalls[bassCalls.length - 1], [], 'no queda bajo colgado');
  app.destroy();
});

test('T17.4: cambiar keyboardPolyMode/melodicMatrixRole libera notas solo y acordes', () => {
  const { app, ui, synth } = createHarness();
  const offs = [];
  const bassCalls = [];
  synth.activeSolo = { 60: {}, 64: {} };
  synth.noteOffSolo = function (midi) {
    offs.push(midi);
    delete this.activeSolo[midi];
  };
  app.rhythm = {
    isRunning: () => false,
    stop: () => {},
    setBassNotes: (notes) => { bassCalls.push(Array.from(notes)); },
    setAutoBass: () => {},
  };

  app.callbacks.onChordPress('G', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
  assert.ok(app.activeChord);
  const clearNotesBefore = ui.calls.filter((c) => c[0] === 'clearActiveNote').length;

  app.store.set('keyboardPolyMode', 'poly');
  assert.deepStrictEqual(offs, [60, 64]);
  assert.strictEqual(app._monoHeldNotes.length, 0);
  assert.ok(ui.calls.filter((c) => c[0] === 'clearActiveNote').length > clearNotesBefore);

  offs.length = 0;
  bassCalls.length = 0;
  synth.activeSolo = { 67: {}, 72: {} };
  const stopsBefore = synth.stopCalls;
  const clearChordBefore = ui.calls.filter((c) => c[0] === 'clearActiveChord').length;
  app.store.set('melodicMatrixRole', 'notes');
  assert.deepStrictEqual(offs, [67, 72]);
  assert.ok(synth.stopCalls > stopsBefore);
  assert.strictEqual(app.activeChord, null);
  assert.deepStrictEqual(bassCalls[bassCalls.length - 1], []);
  assert.ok(ui.calls.filter((c) => c[0] === 'clearActiveChord').length > clearChordBefore);
  app.destroy();
});

test('T17.4: PANIC y MUTE invocan inputHandlers.releaseAll y MUTE limpia notas solo', () => {
  const { app, synth } = createHarness();
  const released = [];
  const offs = [];
  app.inputHandlers.releaseAll = (reason) => { released.push(reason); };
  synth.activeSolo = { 60: {} };
  synth.noteOffSolo = function (midi) {
    offs.push(midi);
    delete this.activeSolo[midi];
  };

  app.panic();
  assert.deepStrictEqual(released, ['panic']);

  released.length = 0;
  synth.activeSolo = { 64: {} };
  app.callbacks.onMuteHarp();
  assert.deepStrictEqual(released, ['mute']);
  assert.deepStrictEqual(offs, [64]);
  app.destroy();
});

test('T17.4: KEYBOARD + melodicMatrixRole chords permite SYNCHRO START y CHORD MEMORY STEP', () => {
  const { app, synth } = createHarness();
  let synchroTriggered = 0;
  app.rhythm = {
    isRunning: () => false,
    start: () => {},
    stop: () => {},
    triggerSynchroIfArmed: () => { synchroTriggered += 1; return true; },
    setBassNotes: () => {},
    setSynchroStart: () => {},
    setAutoBass: () => {},
  };
  app.store.set('playMode', 'solo');
  app.store.set('melodicMatrixRole', 'chords');
  app.store.set('synchroStart', true);

  assert.strictEqual(app._tryTriggerSynchro(), true);
  assert.strictEqual(synchroTriggered, 1);
  assert.strictEqual(app.store.get('synchroStart'), false);
  assert.strictEqual(app.store.get('rhythmPlaying'), true);
  app.store.set('rhythmPlaying', false);

  app.callbacks.onChordMemoryStep({ root: 'G', quality: '7th' });
  assert.ok(app.activeChord);
  assert.strictEqual(app.activeChord.root, 'G');
  assert.strictEqual(app.activeChord.quality, '7th');
  assert.strictEqual(app.activeChord.source, 'chord-memory');
  assert.deepStrictEqual(synth.notes, Theory.getChordPadMidi('G', '7th'));
  app.destroy();
});

test('T17.10: REC actualiza el último paso en meta.update de la misma raíz y completa fallback de suscripciones', () => {
  const { app } = createHarness();
  app.chordMemory.toggleRecord();
  app.callbacks.onChordPress('C', 'major', { source: 'qwerty' });
  assert.deepStrictEqual(app.chordMemory.getSequence(), [{ root: 'C', quality: 'major' }]);
  app.callbacks.onChordPress('C', 'dim', { source: 'qwerty', update: true });
  assert.deepStrictEqual(app.chordMemory.getSequence(), [{ root: 'C', quality: 'dim' }],
    'meta.update sobre la misma raíz reemplaza el último paso, no duplica');
  app.callbacks.onChordPress('G', 'major', { source: 'qwerty' });
  assert.deepStrictEqual(app.chordMemory.getSequence(), [
    { root: 'C', quality: 'dim' },
    { root: 'G', quality: 'major' },
  ]);
  app.destroy();

  // Fallback sin store.subscribeAll: incluye los 4 parámetros que faltaban.
  const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
  const realStore = State.createParameterStore();
  const subscribed = [];
  const legacyStore = {
    get: (id) => realStore.get(id),
    set: (id, value) => realStore.set(id, value),
    subscribe(id, cb) {
      subscribed.push(id);
      return realStore.subscribe(id, cb);
    },
  };
  const app2 = new App({
    store: legacyStore,
    ui: createFakeUI(),
    inputHandlers: { destroy() {} },
    autoBindFirstGesture: false,
    autoInitMidi: false,
    keyboardTarget: null,
  });
  for (const id of ['circuitProfile', 'vintageTuning', 'melodicMatrixRole', 'keyboardPolyMode']) {
    assert.ok(subscribed.indexOf(id) !== -1, 'fallback debe suscribir ' + id);
  }
  app2.destroy();
});

test('T17.11: voiceBlend formatea V1 = 100 - V2 y arranque único sin doble init', () => {
  const fs = require('fs');
  const KnobControl = require(path.join(ROOT, 'js', 'ui', 'knobControl.js'));
  assert.strictEqual(KnobControl.formatValue('voiceBlend', 0, 'voice'), 'V1 100%');
  assert.strictEqual(KnobControl.formatValue('voiceBlend', 0.3, 'voice'), 'V1 70%');
  assert.strictEqual(KnobControl.formatValue('voiceBlend', 1, 'voice'), 'V1 0%');

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
  const knobSrc = fs.readFileSync(path.join(ROOT, 'js', 'ui', 'knobControl.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'), 'utf8');

  // FOUC/CLS: layout y barra ya presentes antes de ejecutar JS.
  assert.ok(/<body[^>]*data-ui-layout="real"[^>]*data-studio-bar="open"[^>]*data-show-hovers="false"/.test(html));
  assert.ok(/<div id="om84-app"[^>]*data-ui-layout="real"[^>]*data-studio-bar="open"[^>]*data-show-hovers="false"/.test(html));

  // Arranque único y ruta correcta del root.
  assert.ok(appSrc.includes("document.getElementById('om84-app')"));
  assert.ok(!appSrc.includes("document.getElementById('omni-app')"));
  assert.ok(appSrc.includes('if (!this.ui && typeof document !== \'undefined\' && KnobControl'));
  assert.ok(knobSrc.includes('window.__omniApp || window.__omniUI'));
  assert.ok(knobSrc.includes("document.readyState === 'loading' || document.readyState === 'interactive'"));
  assert.ok(uiSrc.includes('window.__omniApp') && uiSrc.includes('window.OmniApp'));

  // fxRackOpen cableado al botón y al store.
  assert.ok(/id="fx-rack-toggle"[^>]*data-param="fxRackOpen"/.test(html));
  assert.ok(!/id="fx-rack-toggle"[^>]*data-action="toggle-fx-rack"/.test(html));
  assert.ok(uiSrc.includes("'fxRackOpen'"));
});

test('T17.11: defaults estáticos alineados, banner file:// fuera del popover y breakpoint 1280', () => {
  const fs = require('fs');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');

  assert.ok(/data-param="voiceBlend"[^>]*aria-valuenow="0"/.test(html));
  assert.ok(html.includes('data-knob-readout="voiceBlend">V1 100%<'));
  assert.ok(/id="neural-toggle"[^>]*aria-pressed="false"/.test(html));
  for (const id of ['warmth', 'chorusMix', 'delayMix', 'reverbMix']) {
    assert.ok(new RegExp('data-param="' + id + '"[^>]*aria-valuenow="0"').test(html), id + ' valuenow=0');
    assert.ok(html.includes('data-knob-readout="' + id + '">0%<'), id + ' readout 0%');
  }

  // El aviso file:// queda como banner cerrable fuera del popover SETUP y bajo la barra.
  const noticeIndex = html.indexOf('id="file-protocol-notice"');
  const headerEnd = html.indexOf('</header>');
  assert.ok(noticeIndex > headerEnd, 'aviso debe estar fuera de <header> (bajo .studio-bar)');
  assert.ok(html.indexOf('data-action="dismiss-file-notice"') > headerEnd);
  assert.ok(!html.slice(html.indexOf('id="studio-setup-popover"'), headerEnd).includes('id="file-protocol-notice"'));

  assert.ok(/@media \(max-width: 1280px\)\s*\{\s*\.studio-bar-content\s*\{[^}]*flex-wrap:\s*wrap/.test(css));
});

test('T17.11: OmniUI aplica fxRackOpen, omite autoInit con OmniApp y detecta file://', () => {
  const OmniUI = require(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'));
  const fakeUi = { refs: { fxRack: { hidden: false } } };
  OmniUI.prototype._applyFxRack.call(fakeUi, false);
  assert.strictEqual(fakeUi.refs.fxRack.hidden, true);
  OmniUI.prototype._applyFxRack.call(fakeUi, true);
  assert.strictEqual(fakeUi.refs.fxRack.hidden, false);
  OmniUI.prototype._applyFxRack.call(fakeUi, undefined);
  assert.strictEqual(fakeUi.refs.fxRack.hidden, false, 'default true');

  const prevWindow = global.window;
  const prevDocument = global.document;
  try {
    global.window = { OmniApp: function OmniApp() {} };
    global.document = { getElementById() { throw new Error('no debe tocar DOM si OmniApp existe'); } };
    assert.strictEqual(OmniUI._autoInit(), null);

    const notice = { hidden: false };
    global.window = { location: { protocol: 'file:' } };
    OmniUI.prototype._detectFileProtocol.call({ refs: { fileNotice: notice } });
    assert.strictEqual(notice.hidden, false);
    global.window = { location: { protocol: 'http:' } };
    OmniUI.prototype._detectFileProtocol.call({ refs: { fileNotice: notice } });
    assert.strictEqual(notice.hidden, true);
  } finally {
    if (prevWindow === undefined) delete global.window; else global.window = prevWindow;
    if (prevDocument === undefined) delete global.document; else global.document = prevDocument;
  }
});

// === T20.3 / T20.4 — Integración visual Stitch (móvil + deck) ===============

test('T20.3: ritmos duales Bank A/B, barras .knob-fill, deck móvil y cero CDN', () => {
  const fs = require('fs');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');
  const OmniUI = require(path.join(ROOT, 'js', 'ui', 'omnichordUI.js'));

  // Cero URLs https:// ni CDN en HTML y CSS.
  assert.strictEqual(/https:\/\//i.test(html), false, 'index.html sin https://');
  assert.strictEqual(/cdn\.|fonts\.googleapis|tailwindcss/i.test(html), false, 'index.html sin CDN');
  assert.strictEqual(/https:\/\//i.test(css), false, 'styles.css sin https://');
  assert.strictEqual(/cdn\.|fonts\.googleapis|tailwindcss/i.test(css), false, 'styles.css sin CDN');

  // 5 pares reales Bank A / Bank B en el HTML.
  const pairs = [
    ['rock1', 'ROCK 1', 'march', 'MARCH'],
    ['rock2', 'ROCK 2', 'tango', 'TANGO'],
    ['disco', 'DISCO', 'blues', 'BLUES'],
    ['latin', 'LATIN', 'swing', 'SWING'],
    ['country', 'COUNTRY', 'waltz', 'WALTZ'],
  ];
  for (const [a, labelA, b, labelB] of pairs) {
    const pattern = new RegExp(
      'data-bank-a="' + a + '"[^>]*data-label-a="' + labelA +
      '"[^>]*data-bank-b="' + b + '"[^>]*data-label-b="' + labelB + '"'
    );
    assert.ok(pattern.test(html), 'par dual ' + a + '/' + b + ' presente en index.html');
  }

  // Badge neuronal visible y deck móvil con 4 pestañas + toggle CTRL/FX.
  assert.ok(/id="hud-neural-badge"/.test(html), 'badge GRU en el HUD');
  for (const tab of ['live', 'mixer', 'memory', 'fx']) {
    assert.ok(html.includes('data-mobile-tab="' + tab + '"'), 'pestaña ' + tab);
    assert.ok(html.includes('data-mobile-pane="' + tab + '"'), 'panel ' + tab);
  }
  assert.ok(html.includes('data-mobile-toggle="ctrl"'), 'toggle CTRL');
  assert.ok(html.includes('data-mobile-toggle="fx"'), 'toggle FX');
  assert.ok(html.includes('id="mobile-quick-bar"'), 'barra rápida móvil');

  function makeEl(attrs, text) {
    const el = {
      attrs: Object.assign({}, attrs),
      textContent: text || '',
      _classSet: new Set(),
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      },
      setAttribute(name, value) { this.attrs[name] = String(value); },
    };
    el.classList = {
      toggle(name, force) {
        const add = force === undefined ? !el._classSet.has(name) : !!force;
        if (add) el._classSet.add(name); else el._classSet.delete(name);
        return add;
      },
      contains(name) { return el._classSet.has(name); },
    };
    return el;
  }

  // _syncRhythmBank: Bank B actualiza data-value, etiqueta, aria-pressed y título.
  const store = {
    _v: { rhythmBank: true, rhythmStyle: 'march' },
    get(id) { return this._v[id]; },
  };
  const bankBtn = makeEl({ 'data-param': 'rhythmBank' }, 'BANK A');
  const dual = makeEl({
    'data-bank-a': 'rock1', 'data-label-a': 'ROCK 1',
    'data-bank-b': 'march', 'data-label-b': 'MARCH',
    'data-value': 'rock1',
  }, 'ROCK 1');
  const bankLabel = makeEl({ 'data-rhythm-bank-label': '' }, 'RHYTHM · BANK A');
  const fakeUi = {
    store,
    root: {
      querySelectorAll(sel) {
        if (sel === '[data-param="rhythmBank"]') return [bankBtn];
        if (sel === '[data-bank-a][data-bank-b]') return [dual];
        if (sel === '[data-rhythm-bank-label]') return [bankLabel];
        return [];
      },
    },
  };
  OmniUI.prototype._syncRhythmBank.call(fakeUi);
  assert.strictEqual(dual.getAttribute('data-value'), 'march');
  assert.strictEqual(dual.textContent, 'MARCH');
  assert.strictEqual(dual.getAttribute('aria-pressed'), 'true');
  assert.strictEqual(dual.classList.contains('is-active'), true);
  assert.strictEqual(bankBtn.textContent, 'BANK B');
  assert.strictEqual(bankLabel.textContent, 'RHYTHM · BANK B');

  store._v.rhythmBank = false;
  store._v.rhythmStyle = 'rock1';
  OmniUI.prototype._syncRhythmBank.call(fakeUi);
  assert.strictEqual(dual.getAttribute('data-value'), 'rock1');
  assert.strictEqual(dual.textContent, 'ROCK 1');
  assert.strictEqual(bankBtn.textContent, 'BANK A');

  // _updateKnobFill: ancho proporcional 0..100%.
  const fill = { style: { width: '' } };
  const fillUi = {
    store: { get() { return 0.8; } },
    root: {
      querySelectorAll(sel) {
        return sel === '[data-knob-fill="masterVolume"]' ? [fill] : [];
      },
    },
  };
  OmniUI.prototype._updateKnobFill.call(fillUi, 'masterVolume', 0.8);
  assert.strictEqual(fill.style.width, '80%');
  OmniUI.prototype._updateKnobFill.call(fillUi, 'masterVolume', 0.375);
  assert.strictEqual(fill.style.width, '37.5%');
  OmniUI.prototype._updateKnobFill.call(fillUi, 'masterVolume', 1.5);
  assert.strictEqual(fill.style.width, '100%');

  // _bindMobileDeck enlaza pestañas/toggles y registra limpieza en destroy().
  function makeClickable(attrs) {
    const el = makeEl(attrs);
    el._listeners = {};
    el.addEventListener = function (type, fn) {
      (this._listeners[type] = this._listeners[type] || []).push(fn);
    };
    el.removeEventListener = function (type, fn) {
      const arr = this._listeners[type] || [];
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    };
    return el;
  }
  const tabEl = makeClickable({ 'data-mobile-tab': 'fx' });
  const toggleEl = makeClickable({ 'data-mobile-toggle': 'fx' });
  const cleanups = [];
  const mobileUi = {
    _destroyed: false,
    _cleanups: cleanups,
    _lastTab: null,
    _lastToggle: null,
    root: {
      querySelectorAll(sel) {
        if (sel === '[data-mobile-tab]') return [tabEl];
        if (sel === '[data-mobile-toggle]') return [toggleEl];
        return [];
      },
    },
    _selectMobileTab(name) { this._lastTab = name; },
    _toggleMobileDeck(kind) { this._lastToggle = kind; },
  };
  OmniUI.prototype._bindMobileDeck.call(mobileUi);
  assert.strictEqual(mobileUi._lastTab, 'live', 'arranca en LIVE');
  assert.strictEqual((tabEl._listeners.click || []).length, 1);
  assert.strictEqual((toggleEl._listeners.click || []).length, 1);
  assert.strictEqual(cleanups.length >= 2, true);
  tabEl._listeners.click[0]({ preventDefault() {} });
  toggleEl._listeners.click[0]({ preventDefault() {} });
  assert.strictEqual(mobileUi._lastTab, 'fx');
  assert.strictEqual(mobileUi._lastToggle, 'fx');
  for (const fn of cleanups) fn();
  assert.strictEqual((tabEl._listeners.click || []).length, 0, 'destroy limpia pestañas');
  assert.strictEqual((toggleEl._listeners.click || []).length, 0, 'destroy limpia toggles');
});

test('T20.4: responsive móvil <=760px y landscape <=500px (COMPACT automático y scroll táctil)', () => {
  const fs = require('fs');
  const css = fs.readFileSync(path.join(ROOT, 'css', 'styles.css'), 'utf8');

  const mobileIdx = css.lastIndexOf('@media (max-width: 760px)');
  assert.ok(mobileIdx > 0, 'bloque @media (max-width: 760px) presente');
  const mobileCss = css.slice(mobileIdx);

  // Oculta escena 3D real y activa chasis COMPACT de 1 columna por CSS.
  assert.ok(/#om84-stage-3d[\s\S]*?display:\s*none\s*!important/.test(mobileCss));
  assert.ok(/\.chassis-grid[\s\S]*?display:\s*grid\s*!important/.test(mobileCss));
  assert.ok(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s*!important/.test(mobileCss));

  // Barra rápida, deck de 4 pestañas y toggles CTRL/FX visibles en móvil.
  assert.ok(/\.mobile-quick-bar\s*\{[\s\S]*?display:\s*grid/.test(mobileCss));
  assert.ok(/\.mobile-deck\s*\{[\s\S]*?display:\s*flex/.test(mobileCss));
  assert.ok(/\.mobile-deck-toggles\s*\{[\s\S]*?display:\s*inline-flex/.test(mobileCss));

  // Matriz con scroll horizontal suave, etiquetas sticky y degradado derecho.
  assert.ok(/\.no-scrollbar\s*\{[\s\S]*?scrollbar-width:\s*none/.test(css));
  assert.ok(/\.chord-matrix\s*\{[\s\S]*?overflow-x:\s*auto/.test(mobileCss));
  assert.ok(/\.chord-matrix\s*\{[\s\S]*?grid-template-columns:\s*repeat\(12,\s*minmax\(64px,\s*1fr\)\)/.test(mobileCss));
  assert.ok(/\.matrix-row-labels\s*\{[\s\S]*?position:\s*sticky/.test(mobileCss));
  assert.ok(/\.matrix-frame::after\s*\{[\s\S]*?linear-gradient/.test(mobileCss));

  // Piano melódico deslizable C3–E5 con marca sutil en teclas C y Strumplate visible.
  assert.ok(/\.melodic-piano-keys\s*\{[\s\S]*?overflow-x:\s*auto/.test(mobileCss));
  assert.ok(/\[data-midi="48"\][\s\S]*?\[data-midi="60"\][\s\S]*?\[data-midi="72"\][\s\S]*?content:/.test(mobileCss));
  assert.ok(/\.strumplate\s*\{[\s\S]*?min-height:\s*220px/.test(mobileCss));

  // Controles táctiles cómodos 40–44px.
  assert.ok(/min-height:\s*4[0-4]px/.test(mobileCss));

  // Landscape <= 500px: rejilla 2 columnas con Strumplate vertical de 72px.
  const landIdx = css.lastIndexOf('@media (orientation: landscape) and (max-height: 500px)');
  assert.ok(landIdx > mobileIdx, 'bloque landscape presente después del móvil');
  const landCss = css.slice(landIdx);
  assert.ok(/#om84-chassis[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)\s*72px/.test(landCss));
  assert.ok(/grid-template-areas:\s*"center right"\s*!important/.test(landCss));
  assert.ok(/\.chassis-left\s*\{[\s\S]*?display:\s*none/.test(landCss));
  assert.ok(/\.chassis-right\s*\{[\s\S]*?width:\s*72px/.test(landCss));
  assert.ok(/\.mobile-deck\s*\{[\s\S]*?max-height:\s*38vh/.test(landCss));
});

// === T17.6 - Teardown completo, carreras destroy() y puente neuronal =======

async function testAsync(name, fn) {
  await fn();
  checks++;
  console.log('[OK] ' + name);
}

function createMinimalAudioCtx(extra) {
  const created = [];
  function initNode(node, name) {
    node.__name = name || 'node';
    node.disconnected = false;
    node.connect = function (dest) { return dest; };
    node.disconnect = function () { node.disconnected = true; };
    created.push(node);
    return node;
  }
  const makeGain = () => initNode({ gain: { value: 1 }, gainParam: true }, 'gain');
  const ctx = {
    currentTime: 0,
    sampleRate: 44100,
    state: 'running',
    destination: { __name: 'destination' },
    created,
    createGain() { return makeGain(); },
    createOscillator() {
      const osc = initNode({
        type: 'sine',
        frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        detune: { value: 0, setValueAtTime() {}, setTargetAtTime() {} },
        start() {}, stop() {}, onended: null,
      }, 'osc');
      return osc;
    },
    createBiquadFilter() {
      return initNode({
        type: 'lowpass',
        frequency: { value: 350, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} },
        Q: { value: 1 },
        gain: { value: 0 },
      }, 'filter');
    },
    createBufferSource() {
      return initNode({
        buffer: null,
        playbackRate: { value: 1 },
        start() {}, stop() {}, onended: null,
      }, 'source');
    },
    createBuffer(channels, length, sampleRate) {
      const bufs = [];
      for (let c = 0; c < channels; c++) bufs.push(new Float32Array(length));
      return { length, sampleRate, numberOfChannels: channels, getChannelData: (c) => bufs[c] };
    },
    createWaveShaper() {
      return initNode({ curve: null, oversample: 'none' }, 'shaper');
    },
  };
  return Object.assign(ctx, extra || {});
}

(async function runAsyncSuite() {
  await testAsync('T17.6: destroy() llama synth.destroy()/rhythm.destroy() y limpia referencias de audio y estado mono', () => {
    const { app } = createHarness();
    let synthDestroyed = 0;
    let rhythmDestroyed = 0;
    let rhythmStopCalls = 0;
    app.synth.destroy = () => { synthDestroyed += 1; };
    app.rhythm = {
      destroy() { rhythmDestroyed += 1; },
      stop() { rhythmStopCalls += 1; },
    };
    app._monoHeldNotes = [60, 64];
    app._monoHeldVelocity = Object.assign(Object.create(null), { 60: 0.8 });
    app._onFirstGesture = () => {};
    app.audioCtx = { close() { this.closed = true; return Promise.resolve(); } };

    app.destroy();
    assert.strictEqual(synthDestroyed, 1);
    assert.strictEqual(rhythmDestroyed, 1);
    assert.strictEqual(rhythmStopCalls, 0, 'rhythm.destroy() ya detiene internamente');
    assert.strictEqual(app.synth, null);
    assert.strictEqual(app.rhythm, null);
    assert.strictEqual(app.audioCtx, null);
    assert.strictEqual(app._audioReady, false);
    assert.strictEqual(app._onFirstGesture, null);
    assert.strictEqual(app._monoHeldNotes.length, 0);
    assert.strictEqual(Object.keys(app._monoHeldVelocity).length, 0);
  });

  await testAsync('T17.6: destroy() durante _ensureAudio() en curso aborta sin dejar módulos ni contexto zombi', async () => {
    const prevAudioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
    const prevLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
    let closed = 0;
    function FakeAudioContext() {
      this.state = 'running';
      this.destination = {};
    }
    FakeAudioContext.prototype.close = function () {
      closed += 1;
      return Promise.resolve();
    };
    Object.defineProperty(globalThis, 'AudioContext', {
      value: FakeAudioContext,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'location', {
      value: { protocol: 'file:' },
      configurable: true,
      writable: true,
    });
    try {
      const ui = createFakeUI();
      const app = new App({
        ui,
        inputHandlers: { destroy() {} },
        buttonFoleyCtor: null,
        autoBindFirstGesture: false,
        autoInitMidi: false,
        keyboardTarget: null,
      });
      const pending = app._ensureAudio();
      app.destroy();
      const result = await pending;
      assert.strictEqual(result, null);
      assert.strictEqual(closed, 1, 'el AudioContext parcial debe cerrarse');
      assert.strictEqual(app.audioCtx, null);
      assert.strictEqual(app.synth, null);
      assert.strictEqual(app.rhythm, null);
      assert.strictEqual(app.effects, null);
      assert.strictEqual(app.neuralStage, null);
      assert.strictEqual(app.recorder, null);
      assert.strictEqual(app._audioReady, false);
      assert.strictEqual(app._audioPromise, null);
    } finally {
      if (prevAudioContext) Object.defineProperty(globalThis, 'AudioContext', prevAudioContext);
      else delete globalThis.AudioContext;
      if (prevLocation) Object.defineProperty(globalThis, 'location', prevLocation);
      else delete globalThis.location;
    }
  });

  await testAsync('T17.6: destroy() durante initMIDI() ignora el access tardío y no registra callbacks', async () => {
    const InputHandlers = require(path.join(ROOT, 'js', 'input', 'inputHandlers.js'));
    const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let resolveRequest = null;
    const pendingRequest = new Promise((resolve) => { resolveRequest = resolve; });
    Object.defineProperty(globalThis, 'navigator', {
      value: { requestMIDIAccess: () => pendingRequest },
      configurable: true,
      writable: true,
    });
    try {
      const store = State.createParameterStore();
      const events = [];
      const ih = new InputHandlers({
        store,
        theory: Theory,
        autoInitMidi: false,
        keyboardTarget: null,
        attachKeyboard: false,
        attachBlur: false,
        callbacks: { onMidiConnected: () => events.push('connected') },
      });
      const pending = ih.initMIDI();
      ih.destroy();
      resolveRequest({ inputs: new Map(), onstatechange: null });
      const access = await pending;
      assert.strictEqual(access, null);
      assert.strictEqual(ih._midiAccess, null);
      assert.deepStrictEqual(events, []);
    } finally {
      if (prevNavigator) Object.defineProperty(globalThis, 'navigator', prevNavigator);
    }
  });

  await testAsync('T17.6: NeuralAnalogStage conecta puente dry inicial, notifica onModeChange y aborta init tras disconnect()', async () => {
    const NeuralAnalogStage = require(path.join(ROOT, 'js', 'audio', 'neuralStage.js'));
    const DefaultModels = require(path.join(ROOT, 'js', 'models', 'defaultModels.js'));

    const ctx = createMinimalAudioCtx();
    const modes = [];
    const stage = new NeuralAnalogStage(ctx, { onModeChange: (mode) => modes.push(mode) });
    assert.strictEqual(stage._bootBypass, true, 'puente dry conectado al construir');
    const mode = await stage.init(DefaultModels.DEFAULT_NEURAL_WEIGHTS);
    assert.strictEqual(mode, 'fallback-analog');
    assert.strictEqual(stage._bootBypass, false, 'el puente dry se retira al enlazar fallback/worklet');
    assert.deepStrictEqual(modes, ['fallback-analog']);
    stage.disconnect();
    assert.strictEqual(stage._disconnected, true);
    stage.disconnect(); // idempotente

    // Carrera: disconnect() mientras addModule() sigue pendiente.
    const prevWorkletNode = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
    let resolveModule = null;
    function FakeWorkletNode() {
      return {
        port: { postMessage() {}, onmessage: null },
        onprocessorerror: null,
        disconnectCalls: 0,
        disconnect() { this.disconnectCalls += 1; },
      };
    }
    Object.defineProperty(globalThis, 'AudioWorkletNode', {
      value: FakeWorkletNode,
      configurable: true,
      writable: true,
    });
    try {
      const raceCtx = createMinimalAudioCtx({
        audioWorklet: {
          addModule: () => new Promise((resolve) => { resolveModule = resolve; }),
        },
      });
      const raceModes = [];
      const raceStage = new NeuralAnalogStage(raceCtx, {
        onModeChange: (m) => raceModes.push(m),
      });
      const pending = raceStage.init(DefaultModels.DEFAULT_NEURAL_WEIGHTS);
      raceStage.disconnect();
      resolveModule();
      const raceMode = await pending;
      assert.strictEqual(raceStage._workletNode, null, 'no debe conectar nodo worklet zombi');
      assert.strictEqual(raceMode, 'fallback-analog');
      assert.deepStrictEqual(raceModes, []);
      assert.strictEqual(raceStage._bootBypass, false);
    } finally {
      if (prevWorkletNode) Object.defineProperty(globalThis, 'AudioWorkletNode', prevWorkletNode);
      else delete globalThis.AudioWorkletNode;
    }
  });

  await testAsync('T17.10: Strumplate SOLO agenda un timer por MIDI, cancela el previo y respeta notas retenidas', async () => {
    const { app, synth } = createHarness();
    const on = [];
    const off = [];
    synth.noteOnSolo = (midi, vel) => { on.push([midi, vel]); };
    synth.noteOffSolo = (midi) => { off.push(midi); };
    app.store.set('playMode', 'solo');
    app.store.set('soloRoot', 'C');
    app.store.set('soloScale', 'major');
    app.store.set('octaveShift', 0);
    app.store.set('keyboardPolyMode', 'poly');

    app._handleStrumBand(0, { velocity: 0.9 });
    assert.strictEqual(on.length, 1);
    assert.strictEqual(on[0][0], Theory.getSoloStrumplateMidi('C', 'major', 12, 0)[0]);
    const firstTimer = app._strumTimersByMidi[on[0][0]];
    assert.ok(firstTimer, 'debe indexar timer por MIDI');
    app._handleStrumBand(0, { velocity: 0.9 });
    assert.strictEqual(on.length, 2);
    assert.strictEqual(app._strumTimers.length, 1, 'solo un timer vivo por MIDI');
    assert.notStrictEqual(app._strumTimersByMidi[on[0][0]], firstTimer, 'debe cancelar el timer previo');

    await new Promise((resolve) => setTimeout(resolve, 380));
    assert.deepStrictEqual(off, [on[0][0]], 'el timer vigente libera la nota una sola vez');

    // MONO: una nota retenida por el teclado no es apagada por el timer del strum.
    off.length = 0;
    on.length = 0;
    app.store.set('keyboardPolyMode', 'mono');
    app._handleSoloNoteOn(64, 0.8, { mode: 'solo' });
    assert.ok(app._monoHeldNotes.indexOf(64) !== -1);
    app._scheduleSoloRelease(64);
    await new Promise((resolve) => setTimeout(resolve, 380));
    assert.deepStrictEqual(off, [], 'nota retenida en mono no debe recibir noteOff del strum');
    app._handleSoloNoteOff(64, { mode: 'solo' });
    assert.deepStrictEqual(off, [64]);
    app.destroy();
  });

  await testAsync('T17.8: RhythmEngine -> app._onChordPulse -> synth.pulseChord conserva when sample-accurate', () => {
    const RhythmEngine = require(path.join(ROOT, 'js', 'audio', 'rhythmEngine.js'));
    const { app, synth } = createHarness();
    const pulses = [];
    synth.pulseChord = (...args) => { pulses.push(args); };
    app.store.set('autoBass', true);
    app.callbacks.onChordPress('C', 'major', { source: 'matrix', row: 'maj', rows: ['maj'] });
    const ctx = createMinimalAudioCtx();
    const rhythm = new RhythmEngine(ctx, {
      synthEngine: synth,
      style: 'rock1',
      tempo: 120,
      bassNotes: [36, 43, 40, 47],
    });
    rhythm.setOnChordPulse(function (velocity, when) {
      app._onChordPulse(velocity, when);
    });
    rhythm._triggerVoice = function () {}; // el foco es el enrutado temporal, no el mock de batería
    const when = ctx.currentTime + 0.085;
    rhythm._scheduleStep(4, when);
    assert.deepStrictEqual(pulses, [[0.8, when]], 'debe propagar el when exacto del reloj Web Audio');
    app._onChordPulse(0.6);
    assert.deepStrictEqual(pulses[1], [0.6], 'sin when mantiene compatibilidad con llamadas previas');
    rhythm.destroy();
    app.destroy();
  });

  await testAsync('T17.6: RhythmEngine.destroy() detiene, desconecta bus/aire/drive/salida y limpia referencias', () => {
    const RhythmEngine = require(path.join(ROOT, 'js', 'audio', 'rhythmEngine.js'));
    const ctx = createMinimalAudioCtx();
    const synth = { triggerBass() {} };
    const engine = new RhythmEngine(ctx, { synthEngine: synth, style: 'rock1', tempo: 112 });
    engine.setOnStep(() => {});
    engine.setOnBass(() => {});
    engine.setOnChordPulse(() => {});
    assert.strictEqual(engine.disconnect, engine.destroy);
    engine.destroy();
    assert.strictEqual(engine._drumBus.disconnected, true);
    assert.strictEqual(engine._drumDrive.disconnected, true);
    assert.strictEqual(engine._drumAir.disconnected, true);
    assert.strictEqual(engine.outputNode.disconnected, true);
    assert.strictEqual(engine._noiseBuffer, null);
    assert.strictEqual(engine._synthEngine, null);
    assert.strictEqual(engine._onStep, null);
    assert.strictEqual(engine._onBass, null);
    assert.strictEqual(engine._onChordPulse, null);
    engine.destroy();
    assert.strictEqual(engine.isRunning(), false);
  });

  await testAsync('T17.6: WavRecorder.init() no conecta worklet/fallback si dispose() ocurre durante addModule()', async () => {
    const WavRecorder = require(path.join(ROOT, 'js', 'audio', 'wavRecorder.js'));
    const prevWorkletNode = Object.getOwnPropertyDescriptor(globalThis, 'AudioWorkletNode');
    let resolveModule = null;
    function FakeWorkletNode() {
      return {
        port: { postMessage() {}, onmessage: null },
        onprocessorerror: null,
        connect() { throw new Error('no debe conectarse tras dispose'); },
        disconnect() {},
      };
    }
    Object.defineProperty(globalThis, 'AudioWorkletNode', {
      value: FakeWorkletNode,
      configurable: true,
      writable: true,
    });
    try {
      const ctx = {
        sampleRate: 44100,
        destination: {},
        audioWorklet: {
          addModule: () => new Promise((resolve) => { resolveModule = resolve; }),
        },
        createScriptProcessor() {
          throw new Error('no debe crear fallback tras dispose');
        },
        createGain() {
          return { gain: { value: 0 }, connect() {}, disconnect() {} };
        },
      };
      const tap = { connect() {}, disconnect() {} };
      const recorder = new WavRecorder(ctx, tap, { autoDownload: false });
      const pending = recorder.init();
      recorder.dispose();
      resolveModule();
      const mode = await pending;
      assert.strictEqual(mode, WavRecorder.MODE_PENDING);
      assert.strictEqual(recorder._workletNode, null);
      assert.strictEqual(recorder._fallbackNode, null);
    } finally {
      if (prevWorkletNode) Object.defineProperty(globalThis, 'AudioWorkletNode', prevWorkletNode);
      else delete globalThis.AudioWorkletNode;
    }
  });

  console.log('OK — ' + checks + ' grupos de pruebas de contratos de app');
})().catch((err) => {
  console.error('[FAIL] appContracts.test.js');
  console.error(err);
  process.exit(1);
});
