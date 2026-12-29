'use strict';

/**
 * OM-84 Studio — Pruebas de InputHandlers (T17.5)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/inputHandlers.test.js
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const InputHandlers = require(path.join(ROOT, 'js', 'input', 'inputHandlers.js'));
const Theory = require(path.join(ROOT, 'js', 'music', 'theory.js'));
const State = require(path.join(ROOT, 'js', 'state', 'parameterStore.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

function makeHandlers(overrides) {
  const store = State.createParameterStore();
  const events = [];
  const callbacks = {
    onChordPress: (root, quality, meta) => events.push(['chordPress', root, quality, meta]),
    onChordRelease: (root, meta) => events.push(['chordRelease', root, meta]),
    onSoloNoteOn: (midi, vel, meta) => events.push(['noteOn', midi, vel, meta]),
    onSoloNoteOff: (midi, meta) => events.push(['noteOff', midi, meta]),
    onStrumBand: (band, meta) => events.push(['strum', band, meta]),
    onPanic: (meta) => events.push(['panic', meta]),
    onSustainPedal: (down, meta) => events.push(['sustain', down, meta]),
    onMidiConnected: (name) => events.push(['midiConnected', name]),
    onMidiDisconnected: (supported) => events.push(['midiDisconnected', supported]),
    onMidiStatus: (label, connected) => events.push(['midiStatus', label, connected]),
    onMatrixKeyDown: (meta) => events.push(['matrixDown', meta]),
    onMatrixKeyUp: (meta) => events.push(['matrixUp', meta]),
  };
  if (overrides && overrides.callbacks) {
    Object.assign(callbacks, overrides.callbacks);
  }
  const ih = new InputHandlers(Object.assign({
    store,
    theory: Theory,
    autoInitMidi: false,
    keyboardTarget: null,
    attachKeyboard: false,
    attachBlur: false,
    callbacks,
  }, overrides || {}));
  return { ih, store, events };
}

function keyEvent(code, key, extra) {
  return Object.assign({
    code,
    key: key !== undefined ? key : code.replace(/^Key/, '').toLowerCase(),
    preventDefault() { this.prevented = true; },
    prevented: false,
  }, extra || {});
}

test('T17.5: piano cromático sólo con layout chromatic; layout scale respeta matriz 3x12', () => {
  const { ih, store, events } = makeHandlers();
  store.set('power', true);
  store.set('playMode', 'solo');
  store.set('soloLayout', 'chromatic');
  store.set('octaveShift', 0);

  // KeyQ en piano cromático -> C4 (60).
  const q = keyEvent('KeyQ', 'q');
  assert.strictEqual(ih.handleKeyDown(q), true);
  assert.strictEqual(q.prevented, true);
  let ons = events.filter((e) => e[0] === 'noteOn');
  assert.strictEqual(ons.length, 1);
  assert.strictEqual(ons[0][1], 60);
  ih.handleKeyUp(keyEvent('KeyQ', 'q'));
  events.length = 0;

  // En modo piano cromático, un dígito no usado por el piano NO cae a strum/matriz.
  assert.strictEqual(ih.handleKeyDown(keyEvent('Digit1', '1')), false);
  assert.ok(!events.some((e) => e[0] === 'strum' || e[0] === 'noteOn'));
  // Una letra no mapeada por el piano tampoco cae a la matriz 3x12.
  assert.strictEqual(ih.handleKeyDown(keyEvent('Period', '.')), false);
  assert.ok(!events.some((e) => e[0] === 'noteOn' || e[0] === 'chordPress'));
  // Atajos globales sí pasan en modo piano cromático.
  assert.strictEqual(ih.handleKeyDown(keyEvent('Space', ' ')), true);
  events.length = 0;

  // En layout scale el mapa piano NO se activa aunque melodicMatrixRole='chords'.
  store.set('soloLayout', 'scale');
  store.set('soloScale', 'major');
  store.set('soloRoot', 'C');
  let roleSet = false;
  try {
    store.set('melodicMatrixRole', 'chords');
    roleSet = true;
  } catch (err) { roleSet = false; }
  assert.strictEqual(roleSet, true);
  const scaleQ = keyEvent('KeyQ', 'q');
  assert.strictEqual(ih.handleKeyDown(scaleQ), true);
  ons = events.filter((e) => e[0] === 'noteOn');
  assert.strictEqual(ons.length, 1);
  // Índice 0 de la matriz en escala C mayor = C3 (48), no piano C4 (60).
  assert.strictEqual(ons[0][1], 48);
  ih.handleKeyUp(scaleQ);
  ih.destroy();
});

test('T17.5: Comma y KeyQ comparten MIDI 60 sin cortar la nota al soltar una sola tecla', () => {
  for (const [firstCode, firstKey, secondCode, secondKey] of [
    ['KeyQ', 'q', 'Comma', ','],
    ['Comma', ',', 'KeyQ', 'q'],
  ]) {
    const { ih, store, events } = makeHandlers();
    store.set('power', true);
    store.set('playMode', 'solo');
    store.set('soloLayout', 'chromatic');
    store.set('octaveShift', 0);

    ih.handleKeyDown(keyEvent(firstCode, firstKey));
    ih.handleKeyDown(keyEvent(secondCode, secondKey));
    const ons = events.filter((e) => e[0] === 'noteOn');
    assert.strictEqual(ons.length, 2);
    assert.strictEqual(ons[0][1], 60);
    assert.strictEqual(ons[1][1], 60);

    events.length = 0;
    ih.handleKeyUp(keyEvent(firstCode, firstKey));
    assert.strictEqual(events.filter((e) => e[0] === 'noteOff').length, 0,
      'soltar la primera tecla no debe cortar C4 si la otra sigue pulsada');
    ih.handleKeyUp(keyEvent(secondCode, secondKey));
    const offs = events.filter((e) => e[0] === 'noteOff');
    assert.strictEqual(offs.length, 1);
    assert.strictEqual(offs[0][1], 60);
    ih.destroy();
  }
});

test('T17.5: Tab sólo se intercepta con POWER ON y foco en body/raíz (no sobre botones/enlaces/popovers)', () => {
  const { ih, store } = makeHandlers();
  store.set('power', true);
  store.set('memory', false);

  const makeTab = (target) => keyEvent('Tab', 'Tab', { target });

  // Sobre botón: no intercepta ni alterna MEMORY.
  const btnTab = makeTab({ tagName: 'BUTTON' });
  assert.strictEqual(ih.handleKeyDown(btnTab), false);
  assert.strictEqual(btnTab.prevented, false);
  assert.strictEqual(store.get('memory'), false);

  // Sobre enlace.
  const linkTab = makeTab({ tagName: 'A' });
  assert.strictEqual(ih.handleKeyDown(linkTab), false);
  assert.strictEqual(linkTab.prevented, false);

  // Sobre popover.
  const popover = { tagName: 'DIV', id: 'studio-setup-popover' };
  const popTab = makeTab(popover);
  assert.strictEqual(ih.handleKeyDown(popTab), false);
  assert.strictEqual(popTab.prevented, false);

  // Sobre body con POWER ON: intercepta y alterna MEMORY.
  const bodyTab = makeTab({ tagName: 'BODY' });
  assert.strictEqual(ih.handleKeyDown(bodyTab), true);
  assert.strictEqual(bodyTab.prevented, true);
  assert.strictEqual(store.get('memory'), true);

  // Contenedor raíz.
  const rootTab = makeTab({ tagName: 'DIV', id: 'om84-app' });
  assert.strictEqual(ih.handleKeyDown(rootTab), true);
  assert.strictEqual(store.get('memory'), false);

  // Con POWER OFF sobre body: no intercepta.
  store.set('power', false);
  const offTab = makeTab({ tagName: 'BODY' });
  assert.strictEqual(ih.handleKeyDown(offTab), false);
  assert.strictEqual(offTab.prevented, false);
  ih.destroy();
});

test('T17.5: Auto-Bass + ritmo conserva acorde combinado completo al soltar una tecla', () => {
  const { ih, store, events } = makeHandlers();
  store.set('power', true);
  store.set('playMode', 'chords');
  store.set('memory', false);
  store.set('autoBass', true);
  store.set('rhythmPlaying', true);

  // KeyY = col 5 (C) fila maj; KeyH = col 5 fila min -> Cdim combinado.
  ih.handleKeyDown(keyEvent('KeyY', 'y'));
  ih.handleKeyDown(keyEvent('KeyH', 'h'));
  let presses = events.filter((e) => e[0] === 'chordPress');
  assert.strictEqual(presses.length, 2);
  assert.strictEqual(presses[presses.length - 1][1], 'C');
  assert.strictEqual(presses[presses.length - 1][2], 'dim');
  const activeBefore = ih.getActiveChord();
  assert.deepStrictEqual(activeBefore.rows, ['maj', 'min']);

  events.length = 0;
  ih.handleKeyUp(keyEvent('KeyY', 'y'));
  const activeAfter = ih.getActiveChord();
  assert.ok(activeAfter, 'el acorde combinado sigue activo con Auto-Bass + ritmo');
  assert.strictEqual(activeAfter.root, 'C');
  assert.strictEqual(activeAfter.quality, 'dim');
  assert.deepStrictEqual(activeAfter.rows, ['maj', 'min']);
  assert.strictEqual(events.filter((e) => e[0] === 'chordPress').length, 0,
    'no debe degradar el acorde emitiendo un press intermedio');
  assert.strictEqual(ih._activeChord.col, 5);
  assert.ok(ih._activeChord.entry, 'preserva _activeChord completo (col/rowKey/source/entry)');
  assert.strictEqual(ih._activeChord.source, 'qwerty');

  ih.handleKeyUp(keyEvent('KeyH', 'h'));
  assert.strictEqual(ih.getActiveChord(), null);
  assert.ok(events.some((e) => e[0] === 'chordRelease' && e[1] === 'C'));
  ih.destroy();
});

test('T17.5: MIDI NoteOn/NoteOff (vel 0) y CC#64 con sustain por dispositivo/canal', () => {
  const { ih, store, events } = makeHandlers();
  store.set('power', true);
  store.set('playMode', 'solo');
  const inputA = { id: 'a', name: 'Keys A' };
  const inputB = { id: 'b', name: 'Keys B' };

  ih.handleMidiMessage(new Uint8Array([0x90, 60, 100]), inputA);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOn').map((e) => e[1]), [60]);
  // Velocity 0 equivalen a NoteOff.
  ih.handleMidiMessage(new Uint8Array([0x90, 60, 0]), inputA);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [60]);
  events.length = 0;

  // CC#64 en A sostiene notas de A, pero no las de B.
  ih.handleMidiMessage(new Uint8Array([0xb0, 64, 127]), inputA);
  assert.strictEqual(ih.isSustainPedalDown(), true);
  ih.handleMidiMessage(new Uint8Array([0x90, 62, 100]), inputA);
  ih.handleMidiMessage(new Uint8Array([0x80, 62, 0]), inputA);
  assert.strictEqual(events.filter((e) => e[0] === 'noteOff').length, 0, 'A queda sostenida por pedal');
  assert.strictEqual(ih.isSustainPedalDown(), true);

  ih.handleMidiMessage(new Uint8Array([0x90, 64, 100]), inputB);
  ih.handleMidiMessage(new Uint8Array([0x80, 64, 0]), inputB);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [64],
    'el pedal de A no debe sostener notas de B');

  events.length = 0;
  ih.handleMidiMessage(new Uint8Array([0xb0, 64, 0]), inputA);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [62],
    'soltar pedal de A libera la nota sostenida de A');
  assert.strictEqual(ih.isSustainPedalDown(), false);

  // POWER OFF libera y resetea el estado de sustain.
  ih.handleMidiMessage(new Uint8Array([0xb0, 64, 127]), inputA);
  assert.strictEqual(ih.isSustainPedalDown(), true);
  store.set('power', false);
  assert.strictEqual(ih.isSustainPedalDown(), false);
  ih.destroy();
});

test('T17.5: CC#123 (All Notes Off) y CC#120 (All Sound Off) liberan MIDI e invocan onPanic', () => {
  const { ih, store, events } = makeHandlers();
  store.set('power', true);
  store.set('playMode', 'solo');
  const input = { id: 'a', name: 'Keys A' };

  ih.handleMidiMessage(new Uint8Array([0x90, 60, 100]), input);
  ih.handleMidiMessage(new Uint8Array([0x90, 64, 100]), input);
  events.length = 0;
  assert.strictEqual(ih.handleMidiMessage(new Uint8Array([0xb0, 123, 0]), input), true);
  assert.deepStrictEqual(
    events.filter((e) => e[0] === 'noteOff').map((e) => e[1]).sort((a, b) => a - b),
    [60, 64]
  );
  assert.deepStrictEqual(events.filter((e) => e[0] === 'panic').map((e) => e[1].reason), ['cc123']);
  assert.deepStrictEqual(ih.getPressedKeys(), []);

  events.length = 0;
  ih.handleMidiMessage(new Uint8Array([0x90, 67, 100]), input);
  events.length = 0;
  assert.strictEqual(ih.handleMidiMessage(new Uint8Array([0xb0, 120, 0]), input), true);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [67]);
  assert.deepStrictEqual(events.filter((e) => e[0] === 'panic').map((e) => e[1].reason), ['cc120']);
  assert.deepStrictEqual(ih.getPressedKeys(), []);
  ih.destroy();
});

test('T17.5: hot-unplug multi-dispositivo limpia sólo entradas/sustain del dispositivo removido y evita callbacks duplicados', () => {
  const { ih, store, events } = makeHandlers();
  store.set('power', true);
  store.set('playMode', 'solo');
  const inputA = { id: 'a', name: 'Keys A', state: 'connected', onmidimessage: null };
  const inputB = { id: 'b', name: 'Keys B', state: 'connected', onmidimessage: null };
  const inputs = new Map([
    ['a', inputA],
    ['b', inputB],
  ]);
  ih._midiAccess = { inputs };
  ih.refreshMidiInputs();
  assert.strictEqual(events.filter((e) => e[0] === 'midiConnected').length, 1);
  ih.refreshMidiInputs();
  assert.strictEqual(events.filter((e) => e[0] === 'midiConnected').length, 1,
    'refrescar sin cambios no duplica onMidiConnected');

  // A: pedal down + nota 60 sostenida. B: pedal down + nota 64 retenida.
  ih.handleMidiMessage(new Uint8Array([0xb0, 64, 127]), inputA);
  ih.handleMidiMessage(new Uint8Array([0x90, 60, 100]), inputA);
  ih.handleMidiMessage(new Uint8Array([0x80, 60, 0]), inputA);
  ih.handleMidiMessage(new Uint8Array([0xb0, 64, 127]), inputB);
  ih.handleMidiMessage(new Uint8Array([0x90, 64, 100]), inputB);
  events.length = 0;

  // Desconectar sólo A.
  inputs.delete('a');
  ih.refreshMidiInputs();
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [60]);
  assert.strictEqual(ih.getPressedKeys().length, 1, 'la nota 64 de B sigue retenida');
  assert.strictEqual(ih.isSustainPedalDown(), true, 'el pedal de B sigue activo');
  assert.strictEqual(Object.keys(ih._sustainByDevice).length, 1);
  assert.ok(events.every((e) => e[0] !== 'midiDisconnected'));

  events.length = 0;
  inputs.delete('b');
  ih.refreshMidiInputs();
  assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [64]);
  assert.strictEqual(ih.isSustainPedalDown(), false);
  assert.strictEqual(events.filter((e) => e[0] === 'midiDisconnected').length, 1);
  assert.ok(events.some((e) => e[0] === 'sustain' && e[1] === false && e[2].reason === 'midi-disconnect'));

  // Refrescar de nuevo sin dispositivos no duplica onMidiDisconnected.
  ih.refreshMidiInputs();
  assert.strictEqual(events.filter((e) => e[0] === 'midiDisconnected').length, 1);
  ih.destroy();
});

test('T17.5: visibilitychange libera notas, resetea sustain y destruye el listener', () => {
  const listeners = Object.create(null);
  const previousDocument = global.document;
  global.document = {
    hidden: false,
    visibilityState: 'visible',
    body: { tagName: 'BODY' },
    activeElement: { tagName: 'BODY' },
    addEventListener(type, fn) {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
  };
  try {
    const store = State.createParameterStore();
    const events = [];
    const callbacks = {
      onSoloNoteOn: (midi) => events.push(['noteOn', midi]),
      onSoloNoteOff: (midi) => events.push(['noteOff', midi]),
      onSustainPedal: (down, meta) => events.push(['sustain', down, meta]),
    };
    const ih = new InputHandlers({
      store,
      theory: Theory,
      autoInitMidi: false,
      keyboardTarget: null,
      attachKeyboard: false,
      attachBlur: false,
      callbacks,
    });
    store.set('power', true);
    store.set('playMode', 'solo');
    store.set('soloLayout', 'chromatic');
    store.set('octaveShift', 0);

    assert.ok(listeners.visibilitychange && listeners.visibilitychange.length === 1);
    ih.handleMidiMessage(new Uint8Array([0xb0, 64, 127]));
    ih.handleKeyDown(keyEvent('KeyZ', 'z'));
    assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOn').map((e) => e[1]), [48]);
    assert.strictEqual(ih.isSustainPedalDown(), true);

    global.document.hidden = true;
    global.document.visibilityState = 'hidden';
    for (const fn of listeners.visibilitychange.slice()) fn();
    assert.deepStrictEqual(events.filter((e) => e[0] === 'noteOff').map((e) => e[1]), [48]);
    assert.strictEqual(ih.isSustainPedalDown(), false);
    assert.ok(events.some((e) => e[0] === 'sustain' && e[1] === false && e[2].reason === 'visibilitychange'));
    assert.deepStrictEqual(ih.getPressedKeys(), []);

    ih.destroy();
    assert.strictEqual(listeners.visibilitychange.length, 0, 'destroy() quita el listener visibilitychange');
  } finally {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  }
});

console.log('\n[PASS] inputHandlers.test.js — ' + checks + ' grupos de pruebas OK');
