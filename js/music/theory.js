/*!
 * OM-84 Studio — Teoría Musical Exacta OM-84 (T1.3)
 *
 * Patrón UMD ligero:
 *   - Navegador: window.OmniTheory = { ... }
 *   - Node.js:   module.exports = { ... }
 *
 * No usa import/export ES6 para funcionar también abriendo index.html por file://.
 * Depende únicamente de JavaScript estándar (sin Web Audio ni DOM).
 */
(function (root, factory) {
  'use strict';

  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OmniTheory = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // INVARIANT: las 12 raíces en círculo de quintas del hardware OM-84.
  // El orden coordina el teclado bicolor, los 84 acordes y el mapeo QWERTY.
  // PROHIBIDO alterar este arreglo sin aprobación explícita y pruebas de regresión.
  var OM84_ROOTS = Object.freeze(['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']);

  // Las 7 calidades de acorde del OM-84 (7 calidades x 12 raíces = 84 acordes).
  var OM84_QUALITIES = Object.freeze(['major', 'minor', '7th', 'maj7', 'min7', 'dim', 'aug']);

  // Intervalos en semitonos desde la raíz para cada calidad.
  var CHORD_INTERVALS = Object.freeze({
    major: Object.freeze([0, 4, 7]),
    minor: Object.freeze([0, 3, 7]),
    '7th': Object.freeze([0, 4, 7, 10]),
    maj7:  Object.freeze([0, 4, 7, 11]),
    min7:  Object.freeze([0, 3, 7, 10]),
    dim:   Object.freeze([0, 3, 6]),
    aug:   Object.freeze([0, 4, 8]),
  });

  // T12.1: ambos perfiles (OM-84 y OM-27) usan siempre las 3 notas del arpegio
  // [raíz, 3.ª, 5.ª/7.ª]; en séptimas se omite la 5.ª (verificado en samples
  // reales c7/g7: 1-3-♭7), generando 3 notas × 4 octavas = 12 contactos.
  var CHORD_INTERVALS_OM84 = Object.freeze({
    major: Object.freeze([0, 4, 7]),
    minor: Object.freeze([0, 3, 7]),
    '7th': Object.freeze([0, 4, 10]),
    maj7:  Object.freeze([0, 4, 11]),
    min7:  Object.freeze([0, 3, 10]),
    dim:   Object.freeze([0, 3, 6]),
    aug:   Object.freeze([0, 4, 8]),
  });

  // Intervalos de escala (semitonos desde la raíz) para SOLO NOTES / HARP ENV.
  var SCALE_INTERVALS = Object.freeze({
    major:      Object.freeze([0, 2, 4, 5, 7, 9, 11]),
    minor:      Object.freeze([0, 2, 3, 5, 7, 8, 10]),
    pentatonic: Object.freeze([0, 2, 4, 7, 9]),
    chromatic:  Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
  });

  // Los 10 ritmos oficiales del OM-84 (fila superior y fila inferior del panel).
  var OM84_RHYTHMS = Object.freeze([
    Object.freeze({ id: 'rock1',   name: 'Rock 1',  row: 0, column: 0, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'rock2',   name: 'Rock 2',  row: 0, column: 1, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'disco',   name: 'Disco',   row: 0, column: 2, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'latin',   name: 'Latin',   row: 0, column: 3, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'country', name: 'Country', row: 0, column: 4, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'march',   name: 'March',   row: 1, column: 0, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'tango',   name: 'Tango',   row: 1, column: 1, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'blues',   name: 'Blues',   row: 1, column: 2, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'swing',   name: 'Swing',   row: 1, column: 3, timeSignature: '4/4', stepsPerBar: 16 }),
    Object.freeze({ id: 'waltz',   name: 'Waltz',   row: 1, column: 4, timeSignature: '3/4', stepsPerBar: 12 }),
  ]);

  var OM84_RHYTHM_MAP = (function () {
    var map = {};
    for (var i = 0; i < OM84_RHYTHMS.length; i++) {
      map[OM84_RHYTHMS[i].id] = OM84_RHYTHMS[i];
    }
    return Object.freeze(map);
  })();

  // === Utilidades de validación =================================================

  function assertFiniteNumber(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('OmniTheory: ' + label + ' debe ser un número finito');
    }
  }

  var NOTE_TO_PITCH_CLASS = Object.freeze({
    c: 0, 'b#': 0,
    'c#': 1, db: 1,
    d: 2,
    'd#': 3, eb: 3,
    e: 4, fb: 4,
    f: 5, 'e#': 5,
    'f#': 6, gb: 6,
    g: 7,
    'g#': 8, ab: 8,
    a: 9,
    'a#': 10, bb: 10,
    b: 11, cb: 11,
  });

  var BLACK_KEY_ROOTS = Object.freeze({
    'C#': true, Db: true,
    'D#': true, Eb: true,
    'F#': true, Gb: true,
    'G#': true, Ab: true,
    'A#': true, Bb: true,
  });

  var PITCH_CLASS_NAMES = Object.freeze(['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']);

  function pitchClassFromNote(note) {
    if (typeof note !== 'string') {
      throw new TypeError('OmniTheory: la nota debe ser una cadena');
    }
    var key = note.trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(NOTE_TO_PITCH_CLASS, key)) {
      throw new Error('OmniTheory: nota desconocida "' + note + '"');
    }
    return NOTE_TO_PITCH_CLASS[key];
  }

  function canonicalRootName(root) {
    if (typeof root !== 'string') {
      throw new TypeError('OmniTheory: la raíz debe ser una cadena');
    }
    var key = root.trim().toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(NOTE_TO_PITCH_CLASS, key)) {
      throw new Error('OmniTheory: raíz desconocida "' + root + '"');
    }
    // Devuelve la grafía en bemoles usada por el hardware OM-84.
    return PITCH_CLASS_NAMES[NOTE_TO_PITCH_CLASS[key]];
  }

  function getIntervalsForQuality(quality) {
    if (typeof quality !== 'string' || !Object.prototype.hasOwnProperty.call(CHORD_INTERVALS, quality)) {
      throw new Error('OmniTheory: calidad de acorde desconocida "' + String(quality) + '"');
    }
    return CHORD_INTERVALS[quality];
  }

  /**
   * T12.1 — Intervalos del arpegio de acorde (3 notas en ambos perfiles):
   * [raíz, 3.ª, 5.ª/7.ª]; en séptimas se omite la 5.ª (7th=[0,4,10],
   * min7=[0,3,10], maj7=[0,4,11]), tal como confirman los samples reales.
   * @param {string} quality Calidad OM-84 ('major'|'minor'|'7th'|'maj7'|'min7'|'dim'|'aug').
   * @param {'om84'|'om27'} [profile='om84']
   * @returns {readonly number[]}
   */
  function getChordIntervalsForProfile(quality, profile) {
    if (typeof quality !== 'string' || !Object.prototype.hasOwnProperty.call(CHORD_INTERVALS, quality)) {
      throw new Error('OmniTheory: calidad de acorde desconocida "' + String(quality) + '"');
    }
    // Perfil desconocido o cualquier perfil válido comparten las 3 notas del arpegio.
    return CHORD_INTERVALS_OM84[quality];
  }

  function getIntervalsForScale(scale) {
    if (typeof scale !== 'string' || !Object.prototype.hasOwnProperty.call(SCALE_INTERVALS, scale)) {
      throw new Error('OmniTheory: escala desconocida "' + String(scale) + '"');
    }
    return SCALE_INTERVALS[scale];
  }

  // === Resolución de calidad OM-84 ==============================================

  var ROW_ALIASES = Object.freeze({
    maj: 'maj', major: 'maj',
    min: 'min', minor: 'min',
    '7': 'seventh', '7th': 'seventh', seventh: 'seventh', dom7: 'seventh', dominant7: 'seventh',
  });

  function parsePressedRows(pressedRows) {
    var flags = { maj: false, min: false, seventh: false };

    function applyRow(item) {
      if (typeof item !== 'string') return;
      var mapped = ROW_ALIASES[item.trim().toLowerCase()];
      if (mapped) flags[mapped] = true;
    }

    if (Array.isArray(pressedRows)) {
      for (var i = 0; i < pressedRows.length; i++) applyRow(pressedRows[i]);
    } else if (typeof pressedRows === 'string') {
      applyRow(pressedRows);
    } else if (pressedRows && typeof pressedRows === 'object') {
      Object.keys(pressedRows).forEach(function (key) {
        if (!pressedRows[key]) return;
        var mapped = ROW_ALIASES[key.trim().toLowerCase()];
        if (mapped) flags[mapped] = true;
      });
    }

    return flags;
  }

  /**
   * Resuelve la calidad de acorde OM-84 (7 calidades disponibles).
   *
   * Combinaciones reales del hardware (filas Maj / Min / 7th):
   *   Maj           -> 'major'
   *   Min           -> 'minor'
   *   7th           -> '7th'
   *   Maj + 7th     -> 'maj7'
   *   Min + 7th     -> 'min7'
   *   Maj + Min     -> 'dim'
   *   Maj + Min + 7th -> 'aug'
   *
   * @param {string[]|Object|string} pressedRows Filas pulsadas (p. ej. ['maj','7th']).
   * @param {string} [quickModifier] Modificador de barra Studio: 'none' | 'maj7' | 'min7' | 'dim' | 'aug'
   *                                 (también acepta cualquiera de las 7 calidades directamente).
   * @returns {string|null} Calidad de acorde o null si no hay filas ni modificador.
   */
  function resolveOM84Quality(pressedRows, quickModifier) {
    if (quickModifier !== undefined && quickModifier !== null && quickModifier !== '') {
      if (typeof quickModifier !== 'string') {
        throw new TypeError('OmniTheory: quickModifier debe ser una cadena');
      }
      var modifier = quickModifier.trim().toLowerCase();
      if (modifier !== 'none') {
        if (OM84_QUALITIES.indexOf(modifier) === -1) {
          throw new Error('OmniTheory: modificador de acorde desconocido "' + quickModifier + '"');
        }
        return modifier;
      }
    }

    var flags = parsePressedRows(pressedRows);
    var pressedCount = (flags.maj ? 1 : 0) + (flags.min ? 1 : 0) + (flags.seventh ? 1 : 0);
    if (pressedCount === 0) return null;

    if (flags.maj && flags.min && flags.seventh) return 'aug';
    if (flags.maj && flags.min) return 'dim';
    if (flags.maj && flags.seventh) return 'maj7';
    if (flags.min && flags.seventh) return 'min7';
    if (flags.maj) return 'major';
    if (flags.min) return 'minor';
    return '7th';
  }

  // === Conversiones MIDI ========================================================

  function midiToFreq(midi) {
    assertFiniteNumber(midi, 'midi');
    // INVARIANT: referencia estándar A4 = 440 Hz (MIDI 69).
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  function midiToNoteName(midi) {
    assertFiniteNumber(midi, 'midi');
    var rounded = Math.round(midi);
    var pitchClass = ((rounded % 12) + 12) % 12;
    var octave = Math.floor(rounded / 12) - 1;
    return PITCH_CLASS_NAMES[pitchClass] + octave;
  }

  // === Indicador bicolor de teclas (estilo piano OM-84) =======================

  function isAccidentalRoot(root) {
    var canonical = canonicalRootName(root);
    return BLACK_KEY_ROOTS[canonical] === true;
  }

  /**
   * Color visual del botón/tecla para una raíz OM-84: 'black' (tecla negra) o 'white'.
   */
  function getRootColor(root) {
    return isAccidentalRoot(root) ? 'black' : 'white';
  }

  // === Voicings y patrones ======================================================

  // Rango del pad de acordes (F2..F4) en MIDI.
  var CHORD_PAD_MIN = 41; // F2
  var CHORD_PAD_MAX = 65; // F4
  var CHORD_PAD_CENTER = (CHORD_PAD_MIN + CHORD_PAD_MAX) / 2; // F3

  /**
   * Voicing compacto y cálido estilo órgano divide-down para el acorde.
   * Todas las notas quedan dentro de F2..F4 (MIDI 41..65), ascendentes.
   */
  function getChordPadMidi(root, quality) {
    var intervals = getIntervalsForQuality(quality);
    var pc = pitchClassFromNote(root);
    // T17.10: base fija por raíz (independiente de la calidad) que deja sitio
    // hasta la 7.ª mayor (+11) dentro de F2..F4. Evita saltos de octava al pasar
    // de tríada a maj7 en G/Gb.
    var MAX_ANY_CHORD_INTERVAL = 11;
    var baseCap = CHORD_PAD_MAX - MAX_ANY_CHORD_INTERVAL; // F#3? 65-11=54 (Gb3/F#3)
    var bestBase = null;
    var bestDistance = Infinity;

    for (var octave = 0; octave <= 9; octave++) {
      var base = pc + 12 * octave;
      if (base < CHORD_PAD_MIN) continue;
      if (base > baseCap) continue;
      var distance = Math.abs(base - CHORD_PAD_CENTER);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestBase = base;
      }
    }

    if (bestBase === null) {
      throw new Error('OmniTheory: no se encontró voicing válido para ' + root + ' ' + quality);
    }

    var notes = [];
    for (var i = 0; i < intervals.length; i++) {
      notes.push(bestBase + intervals[i]);
    }
    return notes;
  }

  /**
   * Patrón de Auto-Bass: [raíz, 5.ª, 3.ª, 7.ª/8.ª] en registro audible (MIDI 41..52 como raíz, F2..E3).
   * Para acordes sin séptima (major, minor, dim, aug) la cuarta nota es la octava (8.ª),
   * plegada por octavas si excede el techo del pad del acorde.
   */
  function getBassPatternMidi(root, quality) {
    var intervals = getIntervalsForQuality(quality);
    var pc = pitchClassFromNote(root);
    // T17.10: ancla F2..E3 (41..52) en orden cromático continuo para que
    // Eb -> E sea +1 semitono (sin salto de -11). La 4.ª nota se pliega por
    // octavas si supera la nota más aguda del pad del acorde.
    var bassRoot = pc < 5 ? 48 + pc : 36 + pc;
    var third = intervals[1];
    var fifth = intervals[2];
    var last = intervals.length > 3 ? intervals[3] : 12; // 7.ª o 8.ª
    var pad = getChordPadMidi(root, quality);
    var padTop = pad[pad.length - 1];
    var fourth = bassRoot + last;
    while (fourth > padTop) fourth -= 12;
    return [bassRoot, bassRoot + fifth, bassRoot + third, fourth];
  }

  function normalizeBandCount(bandCount) {
    if (bandCount === undefined || bandCount === null) {
      // T12.1: 12 contactos físicos del Strumplate (3 notas × 4 octavas) en ambos perfiles.
      return 12;
    }
    if (typeof bandCount !== 'number' || !Number.isInteger(bandCount) || bandCount < 1) {
      throw new RangeError('OmniTheory: bandCount debe ser un entero positivo');
    }
    return bandCount;
  }

  // T12.1 — Regla física exacta del divisor hardware: cada una de las 3 notas del
  // acorde se pliega a la octava fija F#3..F4 (MIDI 54..65), sin reordenarla por altura.
  //   F#(6)..B(11) -> 54..59 (F#3..B3) ; C(0)..F(5) -> 60..65 (C4..F4)
  function foldPcToHardwareOctave(pc) {
    var norm = ((pc % 12) + 12) % 12;
    return norm >= 6 ? 48 + norm : 60 + norm;
  }

  /**
   * Bandas del Strumplate de acordes (T12.1): las 3 notas del acorde en orden
   * musical fijo [raíz, 3.ª, 5.ª/7.ª] se pliegan a la octava fija F#3..F4
   * (MIDI 54..65) SIN ordenarlas por altura y se repiten en octavas
   * consecutivas (+0, +12, +24, +36) hasta completar `bandCount` (12 por defecto).
   * Produce el patrón no-monótono real de los samples (C: C4, E4, G3...).
   *
   * @param {string} root Raíz del acorde.
   * @param {string} quality Calidad OM-84.
   * @param {number} [bandCount=12] Bandas (default 12 para ambos perfiles).
   * @param {'om84'|'om27'} [profile='om84']
   * @returns {number[]}
   */
  function getStrumplateMidi(root, quality, bandCount, profile) {
    var count = normalizeBandCount(bandCount);
    var intervals = getChordIntervalsForProfile(quality, profile);
    var pc = pitchClassFromNote(root);

    var baseNotes = [];
    for (var i = 0; i < intervals.length; i++) {
      baseNotes.push(foldPcToHardwareOctave(pc + intervals[i]));
    }

    var result = [];
    var oct = 0;
    while (result.length < count) {
      for (var j = 0; j < baseNotes.length && result.length < count; j++) {
        result.push(baseNotes[j] + 12 * oct);
      }
      oct += 1;
    }
    return result;
  }

  // === Mapas de 36 notas para SOLO NOTES / HARP ENV ============================

  /**
   * Matriz de 36 notas MIDI (3 filas x 12 columnas, orden fila por fila).
   *
   * - layout 'chromatic': 3 octavas continuas tipo piano desde C3 (48), +12 por octavaShift.
   * - layout 'scale': cada fila es una octava anclada en la raíz; las 12 columnas
   *   se ajustan (snap hacia abajo) a las notas de la escala (major/minor/pentatonic/chromatic).
   *
   * @param {'chromatic'|'scale'} layout
   * @param {string} root Raíz de la escala (p. ej. 'C').
   * @param {string} scale 'major'|'minor'|'pentatonic'|'chromatic'
   * @param {number} [octaveShift=-1..1]
   * @returns {number[]} 36 valores MIDI.
   */
  function getSoloMatrixMidi(layout, root, scale, octaveShift) {
    var shift = octaveShift === undefined || octaveShift === null ? 0 : octaveShift;
    assertFiniteNumber(shift, 'octaveShift');
    if (shift < -1 || shift > 1) {
      throw new RangeError('OmniTheory: octaveShift debe estar en -1..1');
    }
    var semitoneShift = Math.round(shift) * 12;

    if (layout === 'chromatic') {
      // INVARIANT: C3 = 48; 3 filas x 12 semitonos = 36 notas (C3..B5 con shift 0).
      var chromaticBase = 48 + semitoneShift;
      var chromaticNotes = [];
      for (var i = 0; i < 36; i++) chromaticNotes.push(chromaticBase + i);
      return chromaticNotes;
    }

    if (layout !== 'scale') {
      throw new Error('OmniTheory: layout desconocido "' + String(layout) + '"');
    }

    var intervals = getIntervalsForScale(scale);
    var rootPc = pitchClassFromNote(root);
    var scaleRootBase = 48 + rootPc + semitoneShift;
    var notes = [];

    for (var row = 0; row < 3; row++) {
      for (var col = 0; col < 12; col++) {
        var degree = col;
        while (degree > 0 && intervals.indexOf(degree) === -1) degree--;
        notes.push(scaleRootBase + row * 12 + degree);
      }
    }
    return notes;
  }

  /**
   * 12 bandas melódicas (por defecto, T12.1) para rasgueo/glissando en
   * SOLO NOTES y HARP ENV. Notas de la escala repartidas ascendentemente dentro
   * de C3..C7, desplazando la ventana una octava según octaveShift (-1..1) sin
   * salir del rango.
   */
  function getSoloStrumplateMidi(root, scale, bandCount, octaveShift) {
    var count = normalizeBandCount(bandCount);
    var shift = octaveShift === undefined || octaveShift === null ? 0 : octaveShift;
    assertFiniteNumber(shift, 'octaveShift');
    if (shift < -1 || shift > 1) {
      throw new RangeError('OmniTheory: octaveShift debe estar en -1..1');
    }
    var intervals = getIntervalsForScale(scale);
    var rootPc = pitchClassFromNote(root);
    var SOLO_STRUM_MIN = 48; // C3
    var SOLO_STRUM_MAX = 96; // C7

    // T17.10: 12 grados consecutivos ascendentes de la escala desde la raíz
    // anclada en C3=48 + octaveShift, recolocada por octavas dentro de 48..96.
    var baseRoot = 48 + rootPc + Math.round(shift) * 12;
    while (baseRoot < SOLO_STRUM_MIN) baseRoot += 12;
    while (baseRoot > SOLO_STRUM_MAX) baseRoot -= 12;

    function buildFrom(start) {
      var out = [];
      for (var i = 0; i < count; i++) {
        var octSpan = Math.floor(i / intervals.length);
        var degree = i % intervals.length;
        out.push(start + octSpan * 12 + intervals[degree]);
      }
      return out;
    }

    var notes = buildFrom(baseRoot);
    while (notes.length > 0 && notes[notes.length - 1] > SOLO_STRUM_MAX &&
           notes[0] - 12 >= SOLO_STRUM_MIN) {
      baseRoot -= 12;
      notes = buildFrom(baseRoot);
    }
    return notes;
  }

  return {
    OM84_ROOTS: OM84_ROOTS,
    OM84_QUALITIES: OM84_QUALITIES,
    CHORD_INTERVALS: CHORD_INTERVALS,
    SCALE_INTERVALS: SCALE_INTERVALS,
    OM84_RHYTHMS: OM84_RHYTHMS,
    OM84_RHYTHM_MAP: OM84_RHYTHM_MAP,
    resolveOM84Quality: resolveOM84Quality,
    midiToFreq: midiToFreq,
    midiToNoteName: midiToNoteName,
    pitchClassFromNote: pitchClassFromNote,
    canonicalRootName: canonicalRootName,
    isAccidentalRoot: isAccidentalRoot,
    getRootColor: getRootColor,
    getChordPadMidi: getChordPadMidi,
    getBassPatternMidi: getBassPatternMidi,
    getChordIntervalsForProfile: getChordIntervalsForProfile,
    foldPcToHardwareOctave: foldPcToHardwareOctave,
    getStrumplateMidi: getStrumplateMidi,
    getSoloMatrixMidi: getSoloMatrixMidi,
    getSoloStrumplateMidi: getSoloStrumplateMidi,
  };
});
