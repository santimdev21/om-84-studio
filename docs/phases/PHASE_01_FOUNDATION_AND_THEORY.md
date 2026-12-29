# Fase 1 — Fundamentos, Servidor Local, `ParameterStore` (VST3-Ready) y Teoría Musical OM-84

> **Objetivo de fase:** Construir la base lógica, el contrato congelado de parámetros (compatible con el futuro VST3 en JUCE 8), el servidor local sin dependencias y toda la teoría musical exacta del Suzuki OM-84 (84 acordes, 13 bandas de *strumplate* y mapas de 36 notas para `SOLO NOTES` y `HARP ENV`), todo validado con pruebas unitarias en Node.
> **Dependencias:** Fase 0 completada.

---

## Tarea `T1.1` — Servidor Local Sin Dependencias (`scripts/serve.js`)

- **Archivo a crear:** `scripts/serve.js`
- **Por qué existe:** `AudioWorklet`, `fetch()` y `Web MIDI API` exigen un contexto seguro (`http://localhost`). Con un servidor en Node nativo (`http`, `fs`, `path`), el usuario arranca con `node scripts/serve.js` sin instalar `npm` ni bundlers.
- **Criterios de aceptación:**
  1. Sirve la raíz del proyecto en `http://localhost:8084` (configurable por variable `PORT`).
  2. Mapea correctamente los MIME types `.html`, `.css`, `.js`, `.json`, `.svg`, `.wav`, `.png`.
  3. Añade cabeceras `Cache-Control: no-store` en desarrollo y bloquea *path traversal* (`..`).
  4. Pasa `node --check scripts/serve.js`.

### Prompt para ejecutar `T1.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T1.1 de docs/phases/PHASE_01_FOUNDATION_AND_THEORY.md.

Crea `scripts/serve.js` usando solo módulos nativos de Node.js (`http`, `fs`, `path`):
- Escucha en `127.0.0.1` puerto `process.env.PORT || 8084`.
- Sirve archivos estáticos desde la raíz del proyecto (resolviendo `/` hacia `index.html`).
- Protección estricta contra path traversal (el path resuelto debe iniciar con la raíz del proyecto).
- MIME types exactos para `.html`, `.css`, `.js`, `.mjs`, `.json`, `.svg`, `.png`, `.wav`.
- Cabecera `Cache-Control: no-store` para que los cambios en worklets y JSON se reflejen de inmediato.
- Imprime en consola una línea clara: `OM-84 Studio listo en http://localhost:8084`.

Verifica con `node --check scripts/serve.js` y actualiza STATUS.md al terminar.
```

---

## Tarea `T1.2` — `ParameterStore` con Contrato Congelado APVTS (`js/state/parameterStore.js`)

- **Archivo a crear:** `js/state/parameterStore.js`
- **Contrato congelado (`PARAM_SCHEMA`):**
  - Sistema/UI: `power` (bool, `false`), `theme` (`'ivory'|'grey'`, `'ivory'`), `playMode` (`'chords'|'solo'|'harp_env'`, `'chords'`), `soloLayout` (`'chromatic'|'scale'`, `'chromatic'`), `soloScale` (`'major'|'minor'|'pentatonic'|'chromatic'`, `'major'`), `soloRoot` (`'C'`), `octaveShift` (`-1..1`, `0`), `showQwerty` (bool, `true`).
  - Controles OM-84: `memory` (bool, `false`), `autoBass` (bool, `true`), `chordModifier` (`'none'|'maj7'|'min7'|'dim'|'aug'`, `'none'`), `harpSustain` (`0.2..4.5`, `1.8`), `voiceBlend` (`0..1`, `0.25`), `harpVolume` (`0..1`, `0.78`), `chordVolume` (`0..1`, `0.65`), `rhythmStyle` (uno de los 10 ritmos OM-84, `'rock1'`), `rhythmPlaying` (bool, `false`), `synchroStart` (bool, `false`), `tempo` (`48..200`, `112`), `rhythmVolume` (`0..1`, `0.65`), `masterVolume` (`0..1`, `0.8`).
  - Rack FX + Neural: `neuralEnabled` (bool, `true`), `neuralDrive` (`0..1`, `0.38`), `reverbMix` (`0..1`, `0.28`), `chorusMix` (`0..1`, `0.22`), `delayMix` (`0..1`, `0.15`), `delayTime` (`0.08..0.65`, `0.28`), `warmth` (`0..1`, `0.35`).
- **Criterios de aceptación:**
  1. Valida tipos y aplica *clamping* automático según `min/max` o `options` del `PARAM_SCHEMA`.
  2. Soporta `get(id)`, `set(id, val)`, `reset(id)`, `subscribe(id, cb)`, `subscribeAll(cb)` y `exportSnapshot()` / `importSnapshot()`.
  3. Incluye gancho marcado con `// VST3-BRIDGE:` para futuro `window.__JUCE__`.
  4. Compatible tanto en navegador (`window.OmniState`) como en Node (`module.exports`) para pruebas unitarias.

### Prompt para ejecutar `T1.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T1.2 de docs/phases/PHASE_01_FOUNDATION_AND_THEORY.md.

Implementa `js/state/parameterStore.js` con patrón UMD ligero (expone `window.OmniState` en navegador y `module.exports` en Node):
1. Define `PARAM_SCHEMA` congelado (`Object.freeze`) con todos los parámetros de OM-84, los 3 modos (`chords`, `solo`, `harp_env`), los 2 temas oficiales (`ivory`, `grey`), los 10 ritmos (`rock1`, `rock2`, `disco`, `latin`, `country`, `march`, `tango`, `blues`, `swing`, `waltz`), FX y etapa neuronal.
2. Implementa `ParameterStore` con validación/clamping, `get`, `set`, `reset`, `resetAll`, `subscribe(id, fn)`, `subscribeAll(fn)` (devolviendo función `unsubscribe`), `exportSnapshot()` e `importSnapshot(obj)`.
3. Deja marcado `// VST3-BRIDGE:` en `set()` para futura emisión a `window.__JUCE__`.
4. No uses imports ES6 que rompan `file://`.

Verifica con `node --check js/state/parameterStore.js` y actualiza STATUS.md al terminar.
```

---

## Tarea `T1.3` — Teoría Musical Exacta del OM-84 (`js/music/theory.js`)

- **Archivo a crear:** `js/music/theory.js`
- **Requisitos exactos:**
  - `OM84_ROOTS = ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']` (12 columnas, orden círculo de quintas, **invariante protegido**).
  - Indicador visual de teclas negras/blancas para los 36 botones (codificación bicolor estilo piano del OM-84).
  - `resolveOM84Quality(pressedRows, modifier)`: soporta combinaciones reales del OM-84 (`Maj+7th → maj7`, `Min+7th → min7`, `Maj+Min → dim`, `Maj+Min+7th → aug`) **Y** modificador de barra Studio para usuarios de mouse (7 calidades × 12 raíces = **84 acordes**).
  - `getChordPadMidi(root, quality)`: *voicing* cálido compacto estilo órgano *divide-down* (rango `F2..F4`).
  - `getBassPatternMidi(root, quality)`: notas raíz, 5.ª, 3.ª, 7.ª/8.ª para *Auto-Bass*.
  - `getStrumplateMidi(root, quality, 13)`: exactamente **13 notas** abarcando ~4 octavas en rango *SonicStrings* (`C3..C7`).
  - `getSoloMatrixMidi(layout, root, scale, octaveShift)`: retorna los **36 valores MIDI** (3 filas × 12 columnas) para `SOLO NOTES` y `HARP ENV`, soportando `chromatic` (3 octavas continuas tipo piano) y `scale` (`major`, `minor`, `pentatonic`).
  - `getSoloStrumplateMidi(root, scale, 13, octaveShift)`: 13 notas melódicas para rasgueo/glissando en modos `SOLO NOTES` y `HARP ENV`.

### Prompt para ejecutar `T1.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T1.3 de docs/phases/PHASE_01_FOUNDATION_AND_THEORY.md.

Implementa `js/music/theory.js` (patrón UMD ligero: `window.OmniTheory` y `module.exports`):
1. Respeta estrictamente el invariante `OM84_ROOTS = ['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']`.
2. Define las 7 calidades de acorde del OM-84 (`major`, `minor`, `7th`, `maj7`, `min7`, `dim`, `aug`) y `resolveOM84Quality(pressedRows, quickModifier)`.
3. Implementa `midiToFreq`, `midiToNoteName`, `isAccidentalRoot`, `getChordPadMidi`, `getBassPatternMidi`, `getStrumplateMidi` (13 bandas), `getSoloMatrixMidi` (36 botones en modo `chromatic` o `scale`) y `getSoloStrumplateMidi` (13 bandas melódicas).
4. Incluye tabla `OM84_RHYTHMS` con los 10 ritmos oficiales del OM-84 (fila superior: `rock1`, `rock2`, `disco`, `latin`, `country`; fila inferior: `march`, `tango`, `blues`, `swing`, `waltz`) con sus nombres visibles, compás (`4/4` o `3/4`) y `stepsPerBar` (16 o 12).

Verifica con `node --check js/music/theory.js` y actualiza STATUS.md al terminar.
```

---

## Tarea `T1.4` — Suite de Pruebas Unitarias Fase 1 (`tests/theory.test.js` y `tests/parameterStore.test.js`)

- **Archivos a crear:** `tests/theory.test.js`, `tests/parameterStore.test.js`
- **Criterios de aceptación:**
  1. Usa `assert` nativo de Node (cero dependencias).
  2. Verifica generación completa de los **84 acordes únicos** (12 × 7), combinaciones simultáneas, 13 bandas ordenadas ascendentemente, 36 notas en `chromatic` y `scale`, y clamping/suscripciones de `ParameterStore`.
  3. `node tests/theory.test.js` y `node tests/parameterStore.test.js` salen con código `0`.

### Prompt para ejecutar `T1.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T1.4 de docs/phases/PHASE_01_FOUNDATION_AND_THEORY.md.

Crea dos suites de pruebas usando únicamente `assert` nativo de Node.js:
1. `tests/theory.test.js`: valida `OM84_ROOTS` (12 elementos exactos), los 84 acordes (12 raíces x 7 calidades), `resolveOM84Quality` con combinaciones simultáneas y modificador rápido, 13 bandas de strumplate válidas en rango MIDI 48..96, 36 notas válidas en modo `chromatic` y `scale`, y que `OM84_RHYTHMS` contenga exactamente los 10 ritmos oficiales (incluyendo `waltz` con 12 pasos).
2. `tests/parameterStore.test.js`: valida valores iniciales, clamping numérico, rechazo de valores inválidos en enums (`theme`, `playMode`, `rhythmStyle`), suscripción/desuscripción y `exportSnapshot`/`importSnapshot`.

Ejecuta ambos archivos con `node`, confirma código de salida 0 y actualiza STATUS.md (marcando Fase 1 como DONE).
```
