'use strict';

/**
 * OM-84 Studio — Suite de pruebas de teoría musical (T1.4)
 * Solo `assert` nativo de Node.js (cero dependencias).
 * Ejecutar: node tests/theory.test.js
 */

const assert = require('assert');
const path = require('path');

const T = require(path.join(__dirname, '..', 'js', 'music', 'theory.js'));

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log('[OK] ' + name);
}

// --- 1. OM84_ROOTS: invariante círculo de quintas ---------------------------
test('OM84_ROOTS tiene las 12 raíces exactas en orden de círculo de quintas', () => {
  assert.deepStrictEqual(
    T.OM84_ROOTS,
    ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']
  );
  assert.strictEqual(T.OM84_ROOTS.length, 12);
  assert.ok(Object.isFrozen(T.OM84_ROOTS), 'OM84_ROOTS debe estar congelado');
});

// --- 2. 84 acordes (12 raíces x 7 calidades) ---------------------------------
test('Existen exactamente 7 calidades oficiales y 84 acordes únicos', () => {
  assert.deepStrictEqual(
    T.OM84_QUALITIES,
    ['major', 'minor', '7th', 'maj7', 'min7', 'dim', 'aug']
  );
  assert.strictEqual(T.OM84_QUALITIES.length, 7);
  assert.ok(Object.isFrozen(T.OM84_QUALITIES));

  const combos = new Set();
  for (const root of T.OM84_ROOTS) {
    for (const quality of T.OM84_QUALITIES) {
      combos.add(root + ':' + quality);
    }
  }
  assert.strictEqual(combos.size, 12 * 7);
  assert.strictEqual(combos.size, 84);
});

test('getChordPadMidi genera voicings válidos F2..F4 para los 84 acordes', () => {
  const uniquePads = new Set();
  for (const root of T.OM84_ROOTS) {
    for (const quality of T.OM84_QUALITIES) {
      const pad = T.getChordPadMidi(root, quality);
      const expectedTones = T.CHORD_INTERVALS[quality].length;
      assert.ok(Array.isArray(pad), 'debe devolver arreglo');
      assert.strictEqual(pad.length, expectedTones, root + ' ' + quality);
      for (let i = 0; i < pad.length; i++) {
        assert.ok(Number.isInteger(pad[i]), 'MIDI entero');
        assert.ok(pad[i] >= 41 && pad[i] <= 65, root + ' ' + quality + ' fuera de F2..F4: ' + pad[i]);
        if (i > 0) assert.ok(pad[i] > pad[i - 1], 'voicing ascendente');
      }
      uniquePads.add(JSON.stringify(pad));
    }
  }
  assert.strictEqual(uniquePads.size, 84, 'los 84 voicings deben ser únicos');
});

// --- 3. resolveOM84Quality ---------------------------------------------------
test('resolveOM84Quality resuelve combinaciones simultáneas reales del OM-84', () => {
  assert.strictEqual(T.resolveOM84Quality(['maj']), 'major');
  assert.strictEqual(T.resolveOM84Quality(['min']), 'minor');
  assert.strictEqual(T.resolveOM84Quality(['7th']), '7th');
  assert.strictEqual(T.resolveOM84Quality(['maj', '7th']), 'maj7');
  assert.strictEqual(T.resolveOM84Quality(['min', '7th']), 'min7');
  assert.strictEqual(T.resolveOM84Quality(['maj', 'min']), 'dim');
  assert.strictEqual(T.resolveOM84Quality(['maj', 'min', '7th']), 'aug');
  // Formato objeto booleano (filas Maj / Min / 7th)
  assert.strictEqual(T.resolveOM84Quality({ maj: true, seventh: true }), 'maj7');
  assert.strictEqual(T.resolveOM84Quality({ min: true, '7th': true }), 'min7');
  assert.strictEqual(T.resolveOM84Quality([]), null);
  assert.strictEqual(T.resolveOM84Quality([], 'none'), null);
});

test('resolveOM84Quality acepta modificador rápido de barra Studio (7 calidades)', () => {
  assert.strictEqual(T.resolveOM84Quality([], 'maj7'), 'maj7');
  assert.strictEqual(T.resolveOM84Quality(['maj'], 'min7'), 'min7');
  assert.strictEqual(T.resolveOM84Quality(['min'], 'dim'), 'dim');
  assert.strictEqual(T.resolveOM84Quality(['maj', 'min', '7th'], 'aug'), 'aug');
  assert.strictEqual(T.resolveOM84Quality([], 'major'), 'major');
  assert.strictEqual(T.resolveOM84Quality(['maj'], 'none'), 'major');
  assert.throws(() => T.resolveOM84Quality([], 'invalido'));
});

// --- 4. Utilidades de notas / color de teclas --------------------------------
test('midiToFreq y midiToNoteName son correctos', () => {
  assert.ok(Math.abs(T.midiToFreq(69) - 440) < 1e-9);
  assert.ok(Math.abs(T.midiToFreq(81) - 880) < 1e-9);
  assert.ok(Math.abs(T.midiToFreq(57) - 220) < 1e-9);
  assert.strictEqual(T.midiToNoteName(60), 'C4');
  assert.strictEqual(T.midiToNoteName(61), 'Db4');
  assert.strictEqual(T.midiToNoteName(69), 'A4');
});

test('isAccidentalRoot / getRootColor marcan teclas negras y blancas', () => {
  for (const root of ['Db', 'Ab', 'Eb', 'Bb', 'Gb']) {
    assert.strictEqual(T.isAccidentalRoot(root), true, root);
    assert.strictEqual(T.getRootColor(root), 'black', root);
  }
  for (const root of ['C', 'F', 'G', 'D', 'A', 'E', 'B']) {
    assert.strictEqual(T.isAccidentalRoot(root), false, root);
    assert.strictEqual(T.getRootColor(root), 'white', root);
  }
});

// --- 5. Auto-Bass ------------------------------------------------------------
test('getBassPatternMidi devuelve [raíz, 5.ª, 3.ª, 7.ª/8.ª] en rango audible para los 84 acordes', () => {
  assert.deepStrictEqual(T.getBassPatternMidi('C', 'major'), [48, 55, 52, 48]);
  assert.deepStrictEqual(T.getBassPatternMidi('C', '7th'), [48, 55, 52, 58]);
  for (const root of T.OM84_ROOTS) {
    for (const quality of T.OM84_QUALITIES) {
      const bass = T.getBassPatternMidi(root, quality);
      assert.strictEqual(bass.length, 4);
      assert.ok(bass.every((n) => Number.isInteger(n) && n >= 40 && n <= 63));
      const pad = T.getChordPadMidi(root, quality);
      assert.ok(bass[3] <= pad[pad.length - 1],
        root + ' ' + quality + ': 4.ª nota de bajo no debe superar el pad');
    }
  }
});

test('T17.10: getChordPadMidi sin salto de octava en G/Gb maj7 y bajo Eb→E suavizado', () => {
  for (const root of ['G', 'Gb']) {
    const major = T.getChordPadMidi(root, 'major');
    const maj7 = T.getChordPadMidi(root, 'maj7');
    assert.ok(Math.abs(maj7[0] - major[0]) < 12, root + ' maj7 no debe caer 12 semitonos');
    assert.strictEqual(maj7[0], major[0], root + ' comparte octava base entre calidades');
    assert.ok(maj7[maj7.length - 1] <= 65);
  }
  // Base fija por raíz: todas las calidades de una raíz empiezan en la misma nota.
  for (const root of T.OM84_ROOTS) {
    const first = T.getChordPadMidi(root, 'major')[0];
    for (const quality of T.OM84_QUALITIES) {
      assert.strictEqual(T.getChordPadMidi(root, quality)[0], first, root + ' ' + quality);
    }
  }
  const eb = T.getBassPatternMidi('Eb', 'major')[0];
  const e = T.getBassPatternMidi('E', 'major')[0];
  assert.strictEqual(e - eb, 1, 'Eb -> E debe ser +1 semitono, no salto de -11');
  const rootsAsc = ['F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B', 'C', 'Db', 'D', 'Eb', 'E'];
  for (let i = 1; i < rootsAsc.length; i++) {
    const prev = T.getBassPatternMidi(rootsAsc[i - 1], 'major')[0];
    const next = T.getBassPatternMidi(rootsAsc[i], 'major')[0];
    assert.strictEqual(next - prev, 1, 'bajo cromático continuo ' + rootsAsc[i - 1] + '->' + rootsAsc[i]);
  }
});

test('T17.10: getSoloStrumplateMidi genera 12 grados consecutivos ascendentes desde la raíz + octava', () => {
  for (const root of T.OM84_ROOTS) {
    for (const scale of ['major', 'minor', 'pentatonic', 'chromatic']) {
      const intervals = T.SCALE_INTERVALS[scale];
      for (const shift of [-1, 0, 1]) {
        const bands = T.getSoloStrumplateMidi(root, scale, 12, shift);
        assert.strictEqual(bands.length, 12);
        assert.ok(bands.every((n) => Number.isInteger(n) && n >= 48 && n <= 96));
        for (let i = 1; i < bands.length; i++) {
          assert.ok(bands[i] > bands[i - 1], root + ' ' + scale + ': ascendente');
        }
        // Cada nota es el siguiente grado consecutivo de la escala.
        for (let i = 1; i < bands.length; i++) {
          const prevPc = ((bands[i - 1] % 12) + 12) % 12;
          const prevIdx = (prevPc - T.pitchClassFromNote(root) + 12) % 12;
          const degreeIdx = intervals.indexOf(prevIdx);
          assert.ok(degreeIdx !== -1, 'nota dentro de la escala');
          const nextDegree = intervals[(degreeIdx + 1) % intervals.length];
          const expectedDelta = ((nextDegree - intervals[degreeIdx]) + 12) % 12;
          assert.strictEqual(bands[i] - bands[i - 1], expectedDelta,
            root + ' ' + scale + ' grado ' + i);
        }
      }
    }
  }
  // Shift 0 y +1 difieren una octava cuando caben en 48..96.
  const c0 = T.getSoloStrumplateMidi('C', 'major', 12, 0);
  const cUp = T.getSoloStrumplateMidi('C', 'major', 12, 1);
  assert.strictEqual(c0[0], 48);
  assert.strictEqual(cUp[0] - c0[0], 12);
  assert.strictEqual(cUp[2] - c0[2], 12);
});

// --- 6. Strumplate de 12 contactos (T12.1: F#3..F4, orden musical) -----------
test('getChordIntervalsForProfile: ambos perfiles usan 3 notas (omite 5.ª en 7as, T12.1)', () => {
  assert.deepStrictEqual(T.getChordIntervalsForProfile('major'), [0, 4, 7]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('minor', 'om84'), [0, 3, 7]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('7th', 'om84'), [0, 4, 10]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('maj7', 'om84'), [0, 4, 11]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('min7', 'om84'), [0, 3, 10]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('dim', 'om84'), [0, 3, 6]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('aug', 'om84'), [0, 4, 8]);

  // OM-27 usa exactamente las mismas 3 notas del arpegio (3 × 4 = 12 contactos).
  for (const quality of T.OM84_QUALITIES) {
    assert.deepStrictEqual(
      T.getChordIntervalsForProfile(quality, 'om27'),
      T.getChordIntervalsForProfile(quality, 'om84'),
      quality + ' OM-27 debe coincidir con OM-84'
    );
    assert.strictEqual(T.getChordIntervalsForProfile(quality, 'om27').length, 3, quality);
  }
  assert.deepStrictEqual(T.getChordIntervalsForProfile('7th', 'om27'), [0, 4, 10]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('maj7', 'om27'), [0, 4, 11]);
  assert.deepStrictEqual(T.getChordIntervalsForProfile('min7', 'om27'), [0, 3, 10]);
  // Perfil desconocido cae a OM-84 (default).
  assert.deepStrictEqual(T.getChordIntervalsForProfile('7th', 'desconocido'), [0, 4, 10]);
  assert.throws(() => T.getChordIntervalsForProfile('invalida'));
});

test('foldPcToHardwareOctave pliega a F#3..F4 (54..65) y getStrumplateMidi da los patrones reales de 12 contactos (T12.1)', () => {
  // Octava fija del divisor hardware: F#3(54)..B3(59), C4(60)..F4(65).
  assert.deepStrictEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((pc) => T.foldPcToHardwareOctave(pc)),
    [60, 61, 62, 63, 64, 65, 54, 55, 56, 57, 58, 59]
  );
  assert.strictEqual(T.foldPcToHardwareOctave(18), 54, 'wrap de pitch class');
  assert.strictEqual(T.foldPcToHardwareOctave(-6), 54, 'pitch class negativa');

  // Secuencias exactas no-monótonas verificadas contra los samples reales.
  assert.deepStrictEqual(
    T.getStrumplateMidi('C', 'major'),
    [60, 64, 55, 72, 76, 67, 84, 88, 79, 96, 100, 91] // C4, E4, G3... (2 suben, 3.ª baja 1 octava)
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('D', 'major'),
    [62, 54, 57, 74, 66, 69, 86, 78, 81, 98, 90, 93] // D4, F#3, A3...
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('F', 'major'),
    [65, 57, 60, 77, 69, 72, 89, 81, 84, 101, 93, 96] // F4, A3, C4...
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('G', 'major'),
    [55, 59, 62, 67, 71, 74, 79, 83, 86, 91, 95, 98] // G3, B3, D4... (ascendente)
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('A', 'major'),
    [57, 61, 64, 69, 73, 76, 81, 85, 88, 93, 97, 100] // A3, C#4, E4... (ascendente)
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('C', '7th'),
    [60, 64, 58, 72, 76, 70, 84, 88, 82, 96, 100, 94] // C4, E4, A#3... (3×4 sin 5.ª)
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('G', '7th'),
    [55, 59, 65, 67, 71, 77, 79, 83, 89, 91, 95, 101] // G3, B3, F4... (3×4 sin 5.ª)
  );
  // Longitud por defecto 12 en ambos perfiles y OM-27 produce el mismo arpegio.
  assert.strictEqual(T.getStrumplateMidi('C', 'major').length, 12);
  assert.strictEqual(T.getStrumplateMidi('C', 'major', undefined, 'om84').length, 12);
  assert.strictEqual(T.getStrumplateMidi('C', 'major', undefined, 'om27').length, 12);
  assert.deepStrictEqual(
    T.getStrumplateMidi('C', 'major', 12, 'om27'),
    T.getStrumplateMidi('C', 'major', 12, 'om84')
  );
  assert.deepStrictEqual(
    T.getStrumplateMidi('G', '7th', 12, 'om27'),
    [55, 59, 65, 67, 71, 77, 79, 83, 89, 91, 95, 101]
  );
});

test('getStrumplateMidi: 84 acordes devuelven 12 notas en 54..101 con salto +12 cada 3 contactos (T12.1)', () => {
  for (const profile of ['om84', 'om27']) {
    for (const root of T.OM84_ROOTS) {
      for (const quality of T.OM84_QUALITIES) {
        const bands = T.getStrumplateMidi(root, quality, undefined, profile);
        const intervals = T.getChordIntervalsForProfile(quality, profile);
        const rootPc = T.pitchClassFromNote(root);
        const chordPcs = new Set(intervals.map((i) => (((rootPc + i) % 12) + 12) % 12));
        const label = root + ' ' + quality + ' ' + profile;

        assert.strictEqual(intervals.length, 3, label + ' intervalos');
        assert.strictEqual(bands.length, 12, label + ' longitud');
        for (let i = 0; i < bands.length; i++) {
          assert.ok(Number.isInteger(bands[i]), label + ' MIDI entero');
          assert.ok(bands[i] >= 54 && bands[i] <= 101, label + ': fuera de F#3..F7: ' + bands[i]);
          assert.ok(chordPcs.has(((bands[i] % 12) + 12) % 12), label + ' contiene nota ajena: ' + bands[i]);
          if (i >= 3) {
            assert.strictEqual(bands[i], bands[i - 3] + 12, label + ' salto de octava en ' + i);
          }
          // Las 3 notas base plegadas caben en la octava fija F#3..F4 (54..65).
          if (i < 3) assert.ok(bands[i] >= 54 && bands[i] <= 65, label + ' base fuera de 54..65');
        }
        // En el 4.º contacto se repite la 1.ª nota exactamente una octava arriba.
        assert.strictEqual(bands[3], bands[0] + 12, label + ' 4.º contacto');
      }
    }
  }
});

// --- 7. Matriz SOLO NOTES / HARP ENV (36 notas) ------------------------------
test('getSoloMatrixMidi devuelve 36 notas válidas en chromatic y scale', () => {
  const chromatic = T.getSoloMatrixMidi('chromatic', 'C', 'major', 0);
  assert.strictEqual(chromatic.length, 36);
  assert.ok(chromatic.every((n) => Number.isInteger(n) && n >= 0 && n <= 127));
  assert.strictEqual(chromatic[0], 48);
  assert.strictEqual(chromatic[35], 83);
  for (const shift of [-1, 1]) {
    const shifted = T.getSoloMatrixMidi('chromatic', 'C', 'major', shift);
    assert.strictEqual(shifted.length, 36);
    assert.ok(shifted.every((n) => Number.isInteger(n) && n >= 0 && n <= 127));
    assert.deepStrictEqual(shifted, chromatic.map((n) => n + shift * 12));
  }

  for (const root of T.OM84_ROOTS) {
    for (const scale of ['major', 'minor', 'pentatonic', 'chromatic']) {
      for (const shift of [-1, 0, 1]) {
        const notes = T.getSoloMatrixMidi('scale', root, scale, shift);
        assert.strictEqual(notes.length, 36, root + ' ' + scale);
        assert.ok(notes.every((n) => Number.isInteger(n) && n >= 0 && n <= 127));
      }
    }
  }
  assert.throws(() => T.getSoloMatrixMidi('otro', 'C', 'major', 0));
  assert.throws(() => T.getSoloMatrixMidi('chromatic', 'C', 'major', 2));
});

test('getSoloStrumplateMidi devuelve 12 bandas melódicas ascendentes por defecto en 48..96 (T12.1)', () => {
  for (const root of T.OM84_ROOTS) {
    for (const scale of ['major', 'minor', 'pentatonic', 'chromatic']) {
      for (const shift of [-1, 0, 1]) {
        // Default 12 bandas y explícito 12 deben coincidir.
        const defaultBands = T.getSoloStrumplateMidi(root, scale, undefined, shift);
        assert.strictEqual(defaultBands.length, 12, 'default 12 bandas');
        assert.deepStrictEqual(T.getSoloStrumplateMidi(root, scale, 12, shift), defaultBands);
        const bands = T.getSoloStrumplateMidi(root, scale, 12, shift);
        for (let i = 0; i < bands.length; i++) {
          assert.ok(Number.isInteger(bands[i]));
          assert.ok(bands[i] >= 48 && bands[i] <= 96, root + ' ' + scale + ': ' + bands[i]);
          if (i > 0) assert.ok(bands[i] > bands[i - 1], 'orden ascendente');
        }
      }
    }
  }
});

// --- 8. Tabla de 10 ritmos oficiales -----------------------------------------
test('OM84_RHYTHMS contiene exactamente los 10 ritmos oficiales del OM-84', () => {
  const expected = ['rock1', 'rock2', 'disco', 'latin', 'country', 'march', 'tango', 'blues', 'swing', 'waltz'];
  assert.deepStrictEqual(T.OM84_RHYTHMS.map((r) => r.id), expected);
  assert.strictEqual(T.OM84_RHYTHMS.length, 10);

  for (const rhythm of T.OM84_RHYTHMS) {
    assert.ok(typeof rhythm.name === 'string' && rhythm.name.length > 0);
    assert.strictEqual(T.OM84_RHYTHM_MAP[rhythm.id], rhythm);
    if (rhythm.id === 'waltz') {
      assert.strictEqual(rhythm.timeSignature, '3/4');
      assert.strictEqual(rhythm.stepsPerBar, 12);
    } else {
      assert.strictEqual(rhythm.timeSignature, '4/4');
      assert.strictEqual(rhythm.stepsPerBar, 16);
    }
  }
  assert.strictEqual(Object.keys(T.OM84_RHYTHM_MAP).length, 10);
});

console.log('\n[PASS] theory.test.js — ' + checks + ' grupos de pruebas OK');
