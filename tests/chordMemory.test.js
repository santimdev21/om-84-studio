'use strict';

/**
 * OM-84 Studio — Pruebas de CHORD MEMORY (T4.2)
 * Solo `assert` y módulos nativos de Node.js (cero dependencias).
 * Ejecutar: node tests/chordMemory.test.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CHORD_MEMORY_PATH = path.join(ROOT, 'js', 'music', 'chordMemory.js');
const ChordMemory = require(CHORD_MEMORY_PATH);
const { ChordMemorySequencer, formatChordName } = ChordMemory;

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

test('exporta ChordMemorySequencer con constantes y alias UMD', () => {
  assert.strictEqual(typeof ChordMemory, 'function');
  assert.strictEqual(ChordMemory.ChordMemorySequencer, ChordMemory);
  assert.strictEqual(ChordMemorySequencer, ChordMemory);
  assert.strictEqual(ChordMemory.DEFAULT_MAX_STEPS, 64);
  assert.deepStrictEqual(Array.from(ChordMemory.STATES), ['idle', 'recording', 'playing']);
  assert.strictEqual(ChordMemory.formatChordName({ root: 'C', quality: 'maj7' }), 'Cmaj7');
  assert.strictEqual(formatChordName({ root: 'C', quality: 'minor' }), 'Cm');
  assert.strictEqual(formatChordName({ root: 'F', quality: '7th' }), 'F7');
  assert.strictEqual(formatChordName({ root: 'D', quality: 'dim' }), 'Ddim');
  assert.strictEqual(formatChordName(null), '--');
  assert.strictEqual(typeof ChordMemory.createChordMemory, 'function');
});

test('estado inicial idle, sin secuencia y texto IDLE [00]', () => {
  const seq = new ChordMemorySequencer();
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getCount(), 0);
  assert.strictEqual(seq.getMaxSteps(), 64);
  assert.deepStrictEqual(seq.getSequence(), []);
  assert.strictEqual(seq.getCurrentChord(), null);
  assert.strictEqual(seq.getStatusText(), 'IDLE [00]');
  assert.strictEqual(seq.advanceStep(), null);
  assert.strictEqual(seq.togglePlay(), 'idle');
});

test('REC graba acordes en secuencia y actualiza REC [nn]', () => {
  const seq = new ChordMemorySequencer();
  const states = [];
  const unsubscribe = seq.subscribe((snapshot) => states.push(snapshot));

  assert.strictEqual(seq.toggleRecord(), 'recording');
  assert.strictEqual(seq.getStatusText(), 'REC [00]');
  assert.strictEqual(seq.recordChord({ root: 'C', quality: 'maj7' }), true);
  assert.strictEqual(seq.recordChord({ root: ' A ', quality: ' minor ' }), true);
  assert.strictEqual(seq.recordChord({ root: 'F', quality: '7th' }), true);
  assert.strictEqual(seq.getCount(), 3);
  assert.strictEqual(seq.getStatusText(), 'REC [03]');
  assert.deepStrictEqual(seq.getSequence(), [
    { root: 'C', quality: 'maj7' },
    { root: 'A', quality: 'minor' },
    { root: 'F', quality: '7th' },
  ]);
  assert.strictEqual(states.length, 4);
  assert.strictEqual(states[3].statusText, 'REC [03]');
  assert.strictEqual(states[3].state, 'recording');

  assert.strictEqual(seq.toggleRecord(), 'idle');
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getStatusText(), 'IDLE [03]');
  unsubscribe();

  // Tras REC no se pueden grabar más acordes.
  assert.strictEqual(seq.recordChord({ root: 'G', quality: 'major' }), false);
  assert.strictEqual(seq.getCount(), 3);
});

test('recordChord valida la entrada y toggleRecord reinicia la toma', () => {
  const seq = new ChordMemorySequencer();
  assert.strictEqual(seq.recordChord({ root: 'C', quality: 'major' }), false);
  seq.toggleRecord();
  assert.throws(() => seq.recordChord(null), TypeError);
  assert.throws(() => seq.recordChord({ root: '', quality: 'major' }), TypeError);
  assert.throws(() => seq.recordChord({ root: 'C', quality: 7 }), TypeError);
  seq.recordChord({ root: 'C', quality: 'major' });
  assert.strictEqual(seq.getCount(), 1);

  // Un nuevo REC empieza de cero.
  seq.stop();
  seq.toggleRecord();
  assert.strictEqual(seq.getCount(), 0);
  assert.strictEqual(seq.getStatusText(), 'REC [00]');
});

test('tope de 64 pasos (y tope configurable) rechaza acordes extra', () => {
  const seq = new ChordMemorySequencer();
  seq.toggleRecord();
  for (let i = 0; i < 64; i++) {
    assert.strictEqual(seq.recordChord({ root: 'C', quality: 'major' }), true);
  }
  assert.strictEqual(seq.getCount(), 64);
  assert.strictEqual(seq.getStatusText(), 'REC [64]');
  assert.strictEqual(seq.recordChord({ root: 'D', quality: 'minor' }), false);
  assert.strictEqual(seq.getCount(), 64);

  const small = new ChordMemorySequencer(3);
  assert.strictEqual(small.getMaxSteps(), 3);
  small.toggleRecord();
  for (let i = 0; i < 3; i++) small.recordChord({ root: 'G', quality: 'major' });
  assert.strictEqual(small.recordChord({ root: 'G', quality: 'major' }), false);
  assert.strictEqual(small.getCount(), 3);

  assert.throws(() => new ChordMemorySequencer(0), RangeError);
  assert.throws(() => new ChordMemorySequencer(2.5), RangeError);
  assert.throws(() => new ChordMemorySequencer('64'), RangeError);
});

test('PLAY reproduce en bucle y muestra PLAY n/total: Acorde', () => {
  const seq = new ChordMemorySequencer();
  seq.toggleRecord();
  seq.recordChord({ root: 'C', quality: 'maj7' });
  seq.recordChord({ root: 'A', quality: 'minor' });
  seq.recordChord({ root: 'F', quality: 'major' });
  seq.toggleRecord();

  assert.strictEqual(seq.togglePlay(), 'playing');
  assert.strictEqual(seq.getStatusText(), 'PLAY 1/3: Cmaj7');
  assert.deepStrictEqual(seq.getCurrentChord(), { root: 'C', quality: 'maj7' });

  assert.deepStrictEqual(seq.advanceStep(), { root: 'A', quality: 'minor' });
  assert.strictEqual(seq.getStatusText(), 'PLAY 2/3: Am');
  assert.deepStrictEqual(seq.advanceStep(), { root: 'F', quality: 'major' });
  assert.strictEqual(seq.getStatusText(), 'PLAY 3/3: F');
  // Bucle: vuelve al primer acorde.
  assert.deepStrictEqual(seq.advanceStep(), { root: 'C', quality: 'maj7' });
  assert.strictEqual(seq.getStatusText(), 'PLAY 1/3: Cmaj7');

  assert.strictEqual(seq.togglePlay(), 'idle');
  assert.strictEqual(seq.getState(), 'idle');

  // STEP manual en idle parte desde el primer acorde y avanza en bucle.
  assert.deepStrictEqual(seq.advanceStep(), { root: 'C', quality: 'maj7' });
  assert.deepStrictEqual(seq.advanceStep(), { root: 'A', quality: 'minor' });
  seq.stop();
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getCurrentChord(), null);
});

test('avance con un solo acorde y durante REC devuelve null', () => {
  const seq = new ChordMemorySequencer();
  seq.toggleRecord();
  seq.recordChord({ root: 'D', quality: 'major' });
  assert.strictEqual(seq.advanceStep(), null);
  seq.togglePlay();
  assert.deepStrictEqual(seq.advanceStep(), { root: 'D', quality: 'major' });
  assert.strictEqual(seq.getStatusText(), 'PLAY 1/1: D');
});

test('deleteStep y eraseLastStep ajustan secuencia e índice', () => {
  const seq = new ChordMemorySequencer();
  seq.toggleRecord();
  seq.recordChord({ root: 'C', quality: 'major' });
  seq.recordChord({ root: 'D', quality: 'minor' });
  seq.recordChord({ root: 'E', quality: 'minor' });
  seq.togglePlay();
  seq.advanceStep(); // índice 1 (Dm)

  assert.strictEqual(seq.deleteStep(1), true);
  assert.strictEqual(seq.getCount(), 2);
  assert.strictEqual(seq.getStatusText(), 'PLAY 2/2: Em');

  assert.strictEqual(seq.deleteStep(5), false);
  assert.throws(() => seq.deleteStep('0'), TypeError);

  assert.strictEqual(seq.eraseLastStep(), true);
  assert.strictEqual(seq.getCount(), 1);
  assert.strictEqual(seq.eraseLastStep(), true);
  assert.strictEqual(seq.getCount(), 0);
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getStatusText(), 'IDLE [00]');
  assert.strictEqual(seq.eraseLastStep(), false);
});

test('T17.10: deleteStep corrige índice en recording/playing one-shot/idle y stop idle no emite', () => {
  // RECORDING: tras borrar, el índice queda en el último paso existente.
  const rec = new ChordMemorySequencer();
  rec.toggleRecord();
  rec.recordChord({ root: 'C', quality: 'major' });
  rec.recordChord({ root: 'D', quality: 'minor' });
  rec.recordChord({ root: 'E', quality: 'minor' });
  assert.strictEqual(rec.getSnapshot().index, 2);
  rec.deleteStep(0);
  assert.strictEqual(rec.getState(), 'recording');
  assert.strictEqual(rec.getSnapshot().index, 1, 'REC index = length - 1');
  assert.strictEqual(rec.getStatusText(), 'REC [02]');
  rec.deleteStep(1);
  assert.strictEqual(rec.getSnapshot().index, 0);
  assert.strictEqual(rec.deleteStep(0), true);
  assert.strictEqual(rec.getState(), 'recording', 'REC sigue activo al vaciar la secuencia');
  assert.strictEqual(rec.getSnapshot().index, -1);
  assert.strictEqual(rec.getStatusText(), 'REC [00]');

  // PLAYING one-shot: borrar el paso activo final detiene la reproducción en idle.
  const oneShot = new ChordMemorySequencer();
  oneShot.appendStep({ root: 'C', quality: 'major' });
  oneShot.appendStep({ root: 'G', quality: '7th' });
  oneShot.setRepeat(false);
  oneShot.togglePlay();
  oneShot.advanceStep(); // índice 1 (último)
  assert.strictEqual(oneShot.deleteStep(1), true);
  assert.strictEqual(oneShot.getState(), 'idle', 'one-shot sin pasos restantes pasa a idle');
  assert.strictEqual(oneShot.getSnapshot().index, -1);

  // IDLE: decrementa el índice si se borra un paso anterior o igual al actual.
  const idle = new ChordMemorySequencer();
  idle.appendStep({ root: 'C', quality: 'major' });
  idle.appendStep({ root: 'D', quality: 'minor' });
  idle.appendStep({ root: 'E', quality: 'minor' });
  assert.strictEqual(idle.getState(), 'idle');
  assert.strictEqual(idle.getSnapshot().index, 2);
  idle.deleteStep(0);
  assert.strictEqual(idle.getSnapshot().index, 1, 'IDLE decrementa índice');
  idle.deleteStep(1);
  assert.strictEqual(idle.getSnapshot().index, 0);
  idle.deleteStep(0);
  assert.strictEqual(idle.getSnapshot().index, -1);

  // stop() idempotente en idle con _index=-1 no emite eventos redundantes.
  const seq = new ChordMemorySequencer();
  seq.appendStep({ root: 'C', quality: 'major' });
  seq.stop(); // idle con índice → emite y limpia índice
  let emits = 0;
  seq.subscribe(() => { emits++; });
  seq.stop();
  seq.stop();
  assert.strictEqual(emits, 0, 'stop en idle[-1] no debe emitir');
});

test('PLAY durante REC con memoria vacía vuelve a idle y notifica a los suscriptores', () => {
  const seq = new ChordMemorySequencer();
  const events = [];
  seq.subscribe((s) => events.push(s.state + ':' + s.statusText));
  seq.toggleRecord();
  assert.strictEqual(seq.togglePlay(), 'idle');
  assert.strictEqual(seq.getState(), 'idle');
  assert.deepStrictEqual(events, ['recording:REC [00]', 'idle:IDLE [00]']);
  // En idle sin cambios no emite eventos redundantes.
  seq.togglePlay();
  assert.strictEqual(events.length, 2);
});

test('clear() vacía la memoria y emite estado idle', () => {
  const seq = new ChordMemorySequencer();
  const events = [];
  seq.subscribe((s) => events.push(s.state + ':' + s.count));
  seq.toggleRecord();
  seq.recordChord({ root: 'G', quality: 'major' });
  seq.recordChord({ root: 'C', quality: 'major' });
  assert.strictEqual(seq.clear(), true);
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getCount(), 0);
  assert.deepStrictEqual(seq.getSequence(), []);
  assert.strictEqual(seq.getStatusText(), 'IDLE [00]');
  assert.strictEqual(events[events.length - 1], 'idle:0');
});

test('subscribe devuelve unsubscribe y valida callback; getSnapshot es independiente', () => {
  const seq = new ChordMemorySequencer();
  assert.throws(() => seq.subscribe(null), TypeError);
  let calls = 0;
  const unsubscribe = seq.subscribe(() => { calls++; });
  seq.toggleRecord();
  seq.recordChord({ root: 'C', quality: 'major' });
  assert.strictEqual(calls, 2);
  unsubscribe();
  unsubscribe(); // idempotente
  seq.recordChord({ root: 'D', quality: 'minor' });
  assert.strictEqual(calls, 2);

  const snap = seq.getSnapshot();
  assert.strictEqual(snap.count, 2);
  snap.sequence.push({ root: 'X', quality: 'major' });
  assert.strictEqual(seq.getCount(), 2);
  assert.strictEqual(seq.getSequence().length, 2);
});

test('UMD expone window.OmniChordMemory en navegador simulado', () => {
  const source = fs.readFileSync(CHORD_MEMORY_PATH, 'utf8');
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'chordMemory.js' });
  assert.strictEqual(typeof sandbox.window.OmniChordMemory, 'function');
  const seq = new sandbox.window.OmniChordMemory.ChordMemorySequencer();
  seq.toggleRecord();
  seq.recordChord({ root: 'C', quality: 'major' });
  assert.strictEqual(seq.getStatusText(), 'REC [01]');
});

test('T14.2: setRepeat(false) detiene al final (one-shot) y appendStep añade en idle respetando maxSteps', () => {
  const seq = new ChordMemorySequencer(3);
  assert.strictEqual(seq.getRepeat(), true);
  assert.strictEqual(seq.getSnapshot().repeat, true);

  assert.strictEqual(seq.appendStep({ root: 'C', quality: 'major' }), true);
  assert.strictEqual(seq.appendStep({ root: 'F', quality: 'major' }), true);
  assert.strictEqual(seq.appendStep({ root: 'G', quality: '7th' }), true);
  assert.strictEqual(seq.appendStep({ root: 'C', quality: 'major' }), false, 'respeta maxSteps=3');
  assert.strictEqual(seq.getCount(), 3);

  assert.strictEqual(seq.setRepeat(false), false);
  assert.strictEqual(seq.getSnapshot().repeat, false);
  assert.strictEqual(seq.togglePlay(), 'playing');
  assert.strictEqual(seq.getCurrentChord().root, 'C');
  assert.strictEqual(seq.advanceStep().root, 'F');
  assert.strictEqual(seq.advanceStep().root, 'G');
  assert.strictEqual(seq.advanceStep(), null, 'one-shot detiene tras el último paso');
  assert.strictEqual(seq.getState(), 'idle');
  assert.strictEqual(seq.getCurrentChord(), null);

  // En modo idle (STEP manual) sí sigue envolviendo en bucle.
  assert.strictEqual(seq.advanceStep().root, 'C');
});

console.log('\n[PASS] chordMemory.test.js — ' + checks + ' grupos de pruebas OK');
