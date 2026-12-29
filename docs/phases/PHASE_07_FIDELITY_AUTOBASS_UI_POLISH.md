# Fase 7 — Fidelidad Sonora Real (Sin Pitch-Shift Artificial), Auto-Bass, Teclado 12 Notas y Fixes de UI

> **Objetivo de fase:** Resolver todos los bugs detectados en pruebas reales en vivo y elevar el sonido de **OM-84 Studio** hasta igualar la presencia, el brillo y la autenticidad del instrumento real **sin recurrir a *pitch-shifting* destructivo de un solo sample**. Incluye:
> 1. Corrección de bugs visuales en la matriz de acordes (`MEMORY` ON/OFF y borde azul de foco), **preservando y protegiendo las combinaciones OM-84 de una misma fundamental** (ej. `C + Cm = Cdim`, `C + C7 = Cmaj7`, `Cm + C7 = Cm7`, `C + Cm + C7 = Caug`).
> 2. Re-calibración multi-zona (grave / media / aguda) y re-voicing analógico de alta fidelidad (eliminando los 5 filtros paso-bajo en cascada que apagan el sonido) + verificación A/B objetiva en Python frente a los `.wav` reales.
> 3. **`AUTO-BASS CHORD` real y audible** (con y sin ritmo, bombeo rítmico de acorde `_onChordPulse` y silencio limpio sin `C` fantasma al soltar).
> 4. **Teclado QWERTY cromático libre de 12 notas tipo piano (2 octavas)** para `SOLO NOTES` y `HARP ENV` sin depender de escalas.
>
> **Dependencias:** Fases 0–6 completadas (`DONE`).

---

## Principios No Negociables de Fase 7

1. **Cero *pitch-shifting* artificial de un solo sample:** Nunca estirar una única grabación a través de múltiples octavas (desplaza formantes y deforma el ataque/decay). La fidelidad real se consigue con **síntesis multi-zona calibrada por registro** (usando notas limpias individuales sin contaminación polifónica) + etapa neuronal (y, en un futuro opcional, solo *multi-sample* real nota por nota con desviación ≤ ±1 semitono).
2. **Protección total de combinaciones OM-84 de misma fundamental:** Juntar 2 o 3 filas de la misma raíz (`C MAJ + C MIN → Cdim`, `C MAJ + C 7TH → Cmaj7`, `C MIN + C 7TH → Cm7`, las 3 → `Caug`) debe seguir funcionando e iluminando **todos los botones activos de esa misma columna**, limpiando únicamente las **otras** columnas.
3. **Compatibilidad con `PARAM_SCHEMA` (VST3/APVTS):** No renombrar ni eliminar ningún ID existente en `js/state/parameterStore.js`.

---

## Tarea `T7.1` — Fixes Visuales de Matriz (Preservando Combos de Misma Raíz) y Foco Residual Azul

- **Archivos a modificar:** `js/ui/omnichordUI.js`, `js/app.js`, `css/styles.css`, `tests/appContracts.test.js`
- **Bugs exactos a resolver:**
  1. En `js/ui/omnichordUI.js` (`_paintChordButtons`): actualmente salta cualquier botón con `data-root !== root`, dejando encendidas en amarillo las columnas de acordes anteriores cuando se cambia de acorde con `MEMORY` activado o al presionar varias teclas sin `MEMORY`.
     - **Solución:** En `_paintChordButtons(root, rowsKeys)`, apagar `.is-active` y `aria-pressed="false"` en **todas las columnas distintas a `root`**, manteniendo iluminados **todos los botones de `rowsKeys` dentro de la misma columna `root`** (para que `C + Cm = Cdim` ilumine `C MAJ` y `C MIN` juntos limpiamente).
  2. En `js/app.js` (`_handleChordRelease`): cuando se suelta una raíz que ya no es `activeChord`, asegurar que su columna quede limpia en la UI (sin botones huérfanos en amarillo) y que al soltar un acorde con `MEMORY` apagado se limpien los estados retenidos coherentemente.
  3. Soporte cómodo con mouse para combinaciones OM-84: mantener `Shift+Click` sobre un segundo botón de la **misma columna** en modo `CHORDS` para poder combinar `C + Cm = Cdim` también con mouse (sin romper clic normal ni combos QWERTY/multi-touch).
  4. En `css/styles.css`: evitar que quede el borde azul (`--focus-ring`) pegado tras hacer clic con mouse sobre `.matrix-key` / `.om84-btn` / `.rhythm-btn` (mostrar anillo de foco únicamente en navegación real por teclado `:focus-visible` y asegurar que el puntero no deje foco azul pegado sobre el botón tras soltarlo).
- **Criterios de aceptación:**
  1. Con `MEMORY` ON: pulsar `Fm`, luego `Dm`, luego `G` deja **solo `G`** iluminado en amarillo (nunca los 3 a la vez).
  2. Con `MEMORY` ON u OFF: pulsar `C MAJ` + `C MIN` simultáneamente (QWERTY, multi-touch o `Shift+Click`) ilumina **ambos** (`C MAJ` y `C MIN`), muestra **`Cdim`** en el visor y suena `Cdim`; al pasar luego a `G MAJ`, se apagan ambos de `C` y queda solo `G MAJ`.
  3. Hacer clic con mouse en la matriz nunca deja un botón con borde azul pegado mientras otro está amarillo.
  4. Pruebas de regresión añadidas en `tests/appContracts.test.js` y `node --check` exit `0`.

### Prompt para ejecutar `T7.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.1 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Corrige los bugs visuales de la matriz de acordes PRESERVANDO intactas las combinaciones OM-84 de una misma fundamental (ej. C + Cm = Cdim):
1. En `js/ui/omnichordUI.js`: actualiza `_paintChordButtons(root, rowsKeys)` para que apague `.is-active` y `aria-pressed="false"` en todas las columnas con `data-root !== root`, mientras mantiene encendidos todos los botones de `rowsKeys` dentro de `root`. Añade soporte `Shift+Click` en la misma columna en modo `chords` para combinar filas con mouse (ej. C + Shift+Cm = Cdim) sin romper clics normales ni combinaciones QWERTY/multi-touch.
2. En `js/app.js`: revisa `_handleChordRelease` para que liberar una raíz que no es `activeChord` limpie su estado visual sin dejar botones huérfanos en amarillo ni apagar el acorde activo actual.
3. En `css/styles.css` (y `blur()` tras pointerup si aplica): evita que el borde azul (`--focus-ring`) quede pegado tras clics de mouse en `.matrix-key`, conservando accesibilidad de foco al navegar con `Tab`.
4. Agrega pruebas de regresión en `tests/appContracts.test.js` cubriendo: (a) MEMORY ON cambiando Fm → Dm → G (solo G activo), (b) combinación misma raíz C + Cm = Cdim (ambas filas de C activas y otras columnas apagadas), (c) soltar tecla no activa sin dejar amarillos pegados.

Verifica con `node --check` y todas las suites en `tests/`, pasa por `@validator` y actualiza STATUS.md.
```

---

## Tarea `T7.2` — Calibración Multi-Zona de Arpa + Corrección de `chordOrgan` + Comparador A/B (`train_om84_neural.py`)

- **Archivos a modificar:** `training/train_om84_neural.py`, `assets/models/om84-harmonics.json`, `js/models/defaultModels.js`
- **Problema raíz detectado en auditoría:**
  - `chordOrgan` fue calibrado promediando FFT sobre `*-chord.wav` (acordes de 3–4 notas simultáneas), lo que diluyó sus armónicos reales y lo dejó apagado.
  - Una sola tabla armónica fija para las 4 octavas del arpa no captura la variación real de brillo entre notas graves, medias y agudas de las 323 grabaciones individuales (`harpVoice1`).
- **Cambios exactos:**
  1. **No sobrescribir `chordOrgan` con FFT de acordes polifónicos:** detectar/excluir `*-chord.wav` del promediado de fundamental única de `chordOrgan` (solo usar `*-chord.wav` para referencia de espectro global/entrenamiento neuronal y mantener un perfil *divide-down* brillante fiel al hardware para `chordOrgan` con armónicos 1..15 nítidos).
  2. **Calibración Multi-Zona de Arpa (`harpVoice1Zones`):** clasificar las notas limpias individuales de `harpVoice1` en 3 zonas por `f0`:
     - `low` (`f0 < 280 Hz`),
     - `mid` (`280 Hz <= f0 < 620 Hz`),
     - `high` (`f0 >= 620 Hz`),
     guardando sus 3 tablas de 16 armónicos (opcional/retrocompatible dentro de `om84-harmonics.json` sin romper los 5 timbres raíz exigidos por `tests/dspContracts.test.js`).
  3. Actualizar `voicing` en `om84-harmonics.json`:
     - `chordFilterHz: 4600` (antes `1800` — recupera presencia nasal/brillante del órgano OM-84)
     - `harpFilterMultStart: 10.0` (antes `7`)
     - `harpFilterMultEnd: 3.4` (antes `1.8` — evita que el arpa muera a senoidal)
     - `harpFilterQ: 2.0`
     - `outputLowCutHz: 25`
     - `outputHighCutHz: 16000` (antes `12000`)
  4. Añadir flag `--compare-ab` en `train_om84_neural.py` que mida y reporte en consola **centroide espectral (Hz)** y **energía relativa en 2–8 kHz** entre los `.wav` reales en `training/samples/` y los perfiles armónicos exportados, y re-sincronizar `js/models/defaultModels.js`.

### Prompt para ejecutar `T7.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.2 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Mejora `training/train_om84_neural.py` (solo stdlib + numpy, cero pitch-shifting artificial):
1. Evita corromper `chordOrgan` midiendo una sola fundamental sobre archivos polifónicos `*-chord.wav`: conserva un perfil `chordOrgan` divide-down brillante fiel al hardware OM-84 y usa los `*-chord.wav` únicamente como referencia espectral / entrenamiento neuronal.
2. Agrega calibración multi-zona sobre notas limpias individuales de `harpVoice1` generando el bloque opcional `harpVoice1Zones` (`low` < 280 Hz, `mid` 280..620 Hz, `high` >= 620 Hz; cada zona con `real`/`imag` de 16 coeficientes y DC=0), manteniendo 100% retrocompatible el esquema de los 5 timbres raíz y `voicing` exigido por `tests/dspContracts.test.js`.
3. Actualiza los defaults de `voicing` a valores brillantes fieles al hardware (`chordFilterHz: 4600`, `harpFilterMultStart: 10`, `harpFilterMultEnd: 3.4`, `harpFilterQ: 2.0`, `outputLowCutHz: 25`, `outputHighCutHz: 16000`) y añade `--compare-ab` para imprimir centroide espectral y energía 2–8 kHz vs muestras reales.
4. Ejecuta la calibración real + `--sync-defaults` + `--compare-ab` + `--demo-self-test`, verifica `py_compile` y todas las suites Node (`tests/*.test.js`), pasa por `@validator` y actualiza STATUS.md.
```

---

## Tarea `T7.3` — Re-voicing de Alta Fidelidad en `synthEngine.js` y Eliminación de Filtros Apilados

- **Archivos a modificar:** `js/audio/synthEngine.js`, `js/audio/effectsChain.js`, `js/audio/neuralStage.js`, `js/state/parameterStore.js`, `tests/dspContracts.test.js`, `tests/parameterStore.test.js`
- **Cambios exactos para igualar la presencia, ataque y brillo de los samples reales:**
  1. **`js/audio/synthEngine.js`:**
     - **Selección multi-zona en `triggerHarpNote`:** si el modelo incluye `harpVoice1Zones` (`low`/`mid`/`high`), elegir automáticamente la `PeriodicWave` de la zona correspondiente a la frecuencia `freq` de la nota (sin ningún *pitch-shifting* destructivo).
     - **Transitorio cristalino de ataque en SonicStrings / `HARP ENV`:** sumar un micro-pulso armónico brillante breve (`4–18 ms`, sin memoria filtrada ni ruido excesivo) que reproduce el chasquido metálico/capacitivo característico de las muestras reales del Omnichord (desconectando en `onended`).
     - **Presencia nasal vintage en `chordBus`:** añadir un ligero filtro `peaking` cálido-brillante (~`2.6 kHz`, `+2.5 dB`, `Q=1.1`) después de `chordFilter` (`4600 Hz`) y elevar `CHORD_NOTE_LEVEL` (`0.2 → 0.30`) y `HARP_NOTE_LEVEL` (`0.32 → 0.44`) para recuperar la pegada real sin saturar el limitador.
  2. **`js/audio/effectsChain.js` y `js/state/parameterStore.js`:**
     - Cambiar el valor por defecto de `warmth` a **`0.0`** (cuando `warmth === 0`, el LPF queda abierto en `18000 Hz` y `peak` en `0 dB` — totalmente transparente; solo oscurece a propósito cuando el usuario sube la perilla `LO-FI WARMTH`).
     - Actualizar `tests/parameterStore.test.js` si verifica el default exacto de `warmth`.
  3. **`js/audio/neuralStage.js`:**
     - En `fallback-analog`, subir el LPF de `9800 Hz` a **`15500 Hz`** y asegurar que al desactivar `NEURAL ENGINE` (`enabled = false`) el bypass sea 100% limpio sin filtrar agudos.
  4. Mantener intactos todos los invariantes (`EXP_RAMP_FLOOR = 0.0001`, `MAX_HARP_VOICES = 18`, `.disconnect()` en `onended`).

### Prompt para ejecutar `T7.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.3 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Elimina el sonido "apagado" manteniendo 100% los invariantes de seguridad (EXP_RAMP_FLOOR, MAX_HARP_VOICES=18, disconnect en onended):
1. En `js/audio/synthEngine.js`:
   - Soporta `harpVoice1Zones` (`low`/`mid`/`high`) seleccionando la `PeriodicWave` según `freq` (fallback a `harpVoice1` si el modelo no trae zonas).
   - Añade un micro-transitorio cristalino de ataque (5–18 ms) en `triggerHarpNote` (con limpieza `.disconnect()` en `onended`) para capturar el chasquido real de SonicStrings.
   - Añade presencia vintage en el bus de acordes (`chordFilter` usando `voicing.chordFilterHz` ~4600 Hz + peaking suave ~2.6 kHz +2.5 dB) y ajusta `CHORD_NOTE_LEVEL` (0.30) y `HARP_NOTE_LEVEL` (0.44) para igualar la presencia de los samples.
2. En `js/state/parameterStore.js` y `js/audio/effectsChain.js`: deja `warmth` por defecto en `0` con bypass transparente en `0` (`warmthLPF` a 18000 Hz, `peak` 0 dB); al subir la perilla sigue bajando hacia 4500 Hz como efecto Lo-Fi voluntario.
3. En `js/audio/neuralStage.js`: en `fallback-analog`, abre el LPF a 15500 Hz y garantiza bypass totalmente transparente cuando `enabled === false`.
4. Actualiza las pruebas afectadas (`tests/parameterStore.test.js`, `tests/dspContracts.test.js`) y agrega validación de selección multi-zona y bypass transparente de `warmth=0`.

Verifica con `node --check` y todas las suites en `tests/`, pasa por `@validator` y actualiza STATUS.md.
```

---

## Tarea `T7.4` — `AUTO-BASS CHORD` Real y Audible (Con Ritmo, Sin Ritmo y Bombeo de Acorde)

- **Archivos a modificar:** `assets/models/om84-harmonics.json`, `js/models/defaultModels.js`, `js/music/theory.js`, `js/audio/synthEngine.js`, `js/audio/rhythmEngine.js`, `js/app.js`, `tests/theory.test.js`, `tests/dspContracts.test.js`, `tests/appContracts.test.js`
- **Problemas exactos a corregir:**
  1. **Timbre y registro inaudibles del bajo:**
     - En `assets/models/om84-harmonics.json` (y `defaultModels.js`): enriquecer `autoBass` con armónicos cálidos/medios audibles en cualquier parlante (`h1=1.0, h2=0.52, h3=0.34, h4=0.18, h5=0.10, h6=0.05`).
     - En `js/music/theory.js` (`getBassPatternMidi`): asegurar que la raíz caiga en rango claramente audible (`MIDI 40..51`, ~`82–155 Hz` en vez de bajar hasta `MIDI 24` que el HPF a `55 Hz` elimina).
     - En `js/audio/synthEngine.js` (`triggerBass`): abrir el filtro *pluck* (`1150 Hz → 290 Hz` en `140 ms`), subir `BASS_NOTE_LEVEL` (`0.45 → 0.62`) y `DEFAULT_BUS_VOLUMES.bass` (`0.60 → 0.80`), y sincronizar `bass` con `chordVolume` / `rhythmVolume` en `app.js`.
  2. **Comportamiento real `AUTO-BASS CHORD` vs `MANUAL CHORD`:**
     - **Sin acorde activo:** `rhythmEngine.setBassNotes([])` debe silenciar el bajo automático (eliminar el `C major` fantasma al arrancar el ritmo sin haber tocado ningún acorde).
     - **Ritmo encendido + `AUTO-BASS` ON + acorde activo:** el bajo camina según el patrón del estilo **Y** `_onChordPulse` en `app.js` / `synthEngine.pulseChord()` articula rítmicamente el acorde (bombeo vintage de acompañamento OM-84).
     - **Ritmo apagado + `AUTO-BASS` ON + acorde activo:** al pulsar un acorde, dispara un bajo fundamental sostenido/cálido acompañando el acorde (y se detiene al soltar si `MEMORY` está OFF) para que `AUTO-BASS` se note y funcione incluso sin batería.
     - **`MANUAL CHORD` (`autoBass === false`):** solo suena el acorde continuo sin bajo automático ni bombeo.

### Prompt para ejecutar `T7.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.4 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Haz que AUTO-BASS funcione realmente y se escuche con claridad en parlantes normales:
1. En `assets/models/om84-harmonics.json` y `js/models/defaultModels.js`: enriquece los armónicos medios de `autoBass` (DC=0, h1..h6 con presencia audible).
2. En `js/music/theory.js`: ajusta `getBassPatternMidi` para que las notas del bajo queden en rango audible (`MIDI 40..63`, raíz en `40..51`) sin perder la estructura `[raíz, 5.ª, 3.ª, 7.ª/8.ª]`.
3. En `js/audio/synthEngine.js`: mejora `triggerBass` (LPF pluck `1150 → 290 Hz` en `140 ms`, `BASS_NOTE_LEVEL = 0.62`, `DEFAULT_BUS_VOLUMES.bass = 0.80`), añade `pulseChord(intensity)` (suave modulación rítmica anti-clic sobre el acorde activo) y `startSustainedBass(midi)` / `stopSustainedBass()` para cuando `AUTO-BASS` está ON con el ritmo detenido.
4. En `js/audio/rhythmEngine.js` y `js/app.js`:
   - Permite `setBassNotes([])` (sin acorde activo no dispara ningún bajo fantasma).
   - Al soltar un acorde sin `MEMORY`, limpia `rhythm.setBassNotes([])` y detiene el bajo sostenido.
   - Con ritmo encendido + `autoBass === true` + acorde activo: dispara walking bass + `synth.pulseChord()` desde `_onChordPulse`.
   - Con ritmo apagado + `autoBass === true` + acorde activo: suena el bajo fundamental acompañando el acorde; al apagar `autoBass` (`MANUAL`) lo detiene limpiamente.
5. Actualiza/agrega pruebas en `tests/theory.test.js`, `tests/dspContracts.test.js` y `tests/appContracts.test.js`.

Verifica con `node --check` y todas las suites en `tests/`, pasa por `@validator` y actualiza STATUS.md.
```

---

## Tarea `T7.5` — Teclado QWERTY Cromático de 12 Notas tipo Piano (2 Octavas) para `SOLO NOTES` y `HARP ENV`

- **Archivos a modificar:** `js/input/inputHandlers.js`, `js/ui/omnichordUI.js`, `tests/appContracts.test.js`
- **Objetivo:** Permitir tocar libremente las **12 notas cromáticas** con el teclado de la PC (sin pensar en escalas ni orden de círculo de quintas) cuando el usuario está en `SOLO NOTES` o `HARP ENV` con `soloLayout === 'chromatic'`:
  - **Octava baja (12 notas + octava):**
    `Z`=C, `S`=Db, `X`=D, `D`=Eb, `C`=E, `V`=F, `G`=Gb, `B`=G, `H`=Ab, `N`=A, `J`=Bb, `M`=B, `,`=C+1
  - **Octava alta (12 notas + extra):**
    `Q`=C+1, `2`=Db+1, `W`=D+1, `3`=Eb+1, `E`=E+1, `R`=F+1, `5`=Gb+1, `T`=G+1, `6`=Ab+1, `Y`=A+1, `7`=Bb+1, `U`=B+1, `I`=C+2, `9`=Db+2, `O`=D+2, `0`=Eb+2, `P`=E+2
  - En modo `SOLO NOTES` / `HARP ENV` con `soloLayout === 'chromatic'`:
    - Las teclas de piano iluminan su botón correspondiente en la matriz de 36 botones (y en `omnichordUI.js` los hints QWERTY reflejan este mapa cromático claro para que el usuario vea qué tecla toca cada nota!).
    - `ArrowUp` / `ArrowDown` siguen desplazando la octava (`-1 / 0 / +1`).
    - El modo `CHORDS` mantiene **100% intacto** su mapeo original 3×12 (con combinaciones simultáneas OM-84) y sus 13 teclas de Strumplate `1..= + Backspace`!
    - En `soloLayout === 'scale'` se conserva el mapeo 3×12 de escala + fila numérica para el Strumplate.

### Prompt para ejecutar `T7.5`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.5 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Implementa el teclado QWERTY cromático de 12 notas tipo piano (2 octavas) en `SOLO NOTES` y `HARP ENV` cuando `soloLayout === 'chromatic'`:
1. En `js/input/inputHandlers.js`: cuando `playMode !== 'chords'` y `soloLayout === 'chromatic'`, mapea las teclas estilo piano DAW (`Z S X D C V G B H N J M ,` para octava base y `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` para octava superior, respetando `octaveShift` -1..+1), emitiendo `onSoloNoteOn` / `onSoloNoteOff` con índice correspondiente en la matriz de 36 notas. Mantén 100% intactos el modo `chords` (3x12 + combos simultáneos + 13 bandas en fila numérica) y el modo `soloLayout === 'scale'`.
2. En `js/ui/omnichordUI.js`: actualiza los hints QWERTY mostrados en los 36 botones cuando `playMode !== 'chords'` y `soloLayout === 'chromatic'` para reflejar las teclas tipo piano (`Z, S, X, D...` / `Q, 2, W, 3...`).
3. Añade pruebas en `tests/appContracts.test.js` verificando las 12 notas cromáticas consecutivas desde teclado QWERTY en `SOLO NOTES` y `HARP ENV` (y confirmando que `CHORDS` no sufrió regresiones).

Verifica con `node --check` y todas las suites en `tests/`, pasa por `@validator` y actualiza STATUS.md.
```

---

## Tarea `T7.6` — QA Integral de Fase 7 (Audio, Espectro A/B, UI y Regresión Dual)

- **Verificaciones obligatorias:**
  1. `node --check` en todos los `.js` del proyecto y todas las suites `tests/*.test.js` en `exit 0`.
  2. `python -m py_compile training/train_om84_neural.py`, `--demo-self-test` y `--compare-ab` mostrando mejora medible de brillo/presencia frente al estado de Fase 6.
  3. Verificación en navegador real (`http://localhost:8084` y `file://`):
     - `MEMORY` ON cambiando varios acordes → solo el acorde actual iluminado.
     - Combinaciones misma fundamental (`C + Cm = Cdim`, `C + C7 = Cmaj7`, `Cm + C7 = Cm7`, 3 filas = `Caug`) → todas las filas combinadas de esa columna iluminadas, otras columnas limpias.
     - Clics con mouse en matriz → cero borde azul pegado.
     - `AUTO-BASS` ON con ritmo (walking bass + bombeo de acorde, silencio sin acorde) y sin ritmo (bajo fundamental acompañando el acorde), vs `MANUAL` (solo acorde).
     - `SOLO NOTES` y `HARP ENV` con teclado cromático de 12 notas (`Z S X D C V G B H N J M` / `Q 2 W 3 E...`).
  4. Actualizar `STATUS.md` (Fase 7 `DONE`) y `walkthrough.md`.

### Prompt para ejecutar `T7.6`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T7.6 de docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md.

Ejecuta el QA completo de Fase 7:
1. Corre `node --check` en todos los `.js`, todas las suites `tests/*.test.js`, `python -m py_compile training/train_om84_neural.py`, `--demo-self-test` y `--compare-ab`.
2. Verifica en navegador (Chrome headless/CDP en `http://localhost:8084` y `file://`):
   - MEMORY ON/OFF sin múltiples columnas encendidas en amarillo.
   - Combinación OM-84 misma fundamental `C + Cm = Cdim` (ambas teclas de C encendidas, cero residuales en otras columnas).
   - Cero borde azul pegado tras clic de mouse en matriz.
   - AUTO-BASS audible y funcional con ritmo (walking bass + chord pulse, sin C fantasma) y sin ritmo (bajo fundamental), y silencioso en MANUAL.
   - Teclado QWERTY cromático de 12 notas funcionando en `SOLO NOTES` y `HARP ENV`.
3. Pasa el reporte por `@validator (Kimi K3.1 Pro)`, marca Fase 7 como `DONE` en `STATUS.md` y actualiza `walkthrough.md`.
```
