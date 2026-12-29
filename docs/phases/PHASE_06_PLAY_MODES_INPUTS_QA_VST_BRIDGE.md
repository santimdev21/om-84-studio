# Fase 6 — Integración de 3 Modos, QWERTY, Web MIDI, QA y Guía VST3 (JUCE 8)

> **Objetivo de fase:** Conectar todas las piezas en el orquestador central (`app.js`), habilitar ejecución completa con teclado QWERTY y controladores **Web MIDI**, validar los 3 modos (`CHORDS`, `SOLO NOTES`, `HARP ENV`) bajo pruebas automatizadas y de estrés auditivo, y dejar lista la guía de portado al futuro VST3 en JUCE 8.
> **Dependencias:** Fases 1–5 completadas.

---

## Tarea `T6.1` — Entradas QWERTY y Web MIDI (`js/input/inputHandlers.js`)

- **Archivo a crear:** `js/input/inputHandlers.js`
- **Mapeo QWERTY inteligente (sin repeticiones `e.repeat`):**
  - 3 filas de teclas (`Q..]` / `A..'` / `Z../` para las 12 columnas de la matriz de 36 botones — soportando pulsación simultánea de filas en `CHORDS` para los 84 acordes reales!).
  - Fila numérica `1..=` + `Backspace` mapeada a las **13 bandas del Strumplate**.
  - Atajos útiles: `Space` = `RHYTHM START/STOP`, `Tab` = toggle `MEMORY`, `Escape` = `MUTE HARP / PANIC`, `ArrowUp/ArrowDown` = Octava en modos `SOLO NOTES` / `HARP ENV`.
- **Web MIDI API:**
  - Solicita `navigator.requestMIDIAccess()` si está disponible (con manejo limpio si el navegador no lo soporta o está en `file://`).
  - Detecta conexión/desconexión en caliente y reporta el nombre del dispositivo a la Barra Studio.
  - En `SOLO NOTES`: MIDI Note On/Off → notas polifónicas con sensibilidad de velocidad (`velocity`).
  - En `HARP ENV`: MIDI Note On → dispara la envolvente de arpa *SonicStrings* con `velocity` y `HARP SUSTAIN`.
  - En `CHORDS`: notas bajas (`C2..B3`) seleccionan el acorde/calidad y notas altas (`C4+`) tocan el *Strumplate* / arpa!

### Prompt para ejecutar `T6.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T6.1 de docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md.

Implementa `js/input/inputHandlers.js` (`window.OmniInputHandlers`):
1. Mapeo QWERTY para las 3 filas x 12 columnas (36 botones) ignorando `e.repeat` y evitando activar atajos si el foco está en un `<input>`/`<select>`.
2. Fila numérica (13 teclas) conectada al strumplate, más `Space` (ritmo), `Tab` (Memory), `Escape` (Mute/Panic) y `ArrowUp`/`ArrowDown` (octava).
3. En modo `chords`, rastrea filas presionadas simultáneamente por columna para resolver en vivo las combinaciones reales del OM-84 (`Maj7`, `m7`, `dim`, `aug`).
4. Integra **Web MIDI API** con detección automática hot-plug, soporte de `NoteOn`/`NoteOff`/`CC#64` (pedal sustain → Memory/Harp), adaptando su comportamiento según el `playMode` activo (`chords`, `solo`, `harp_env`), y fallback silencioso si `requestMIDIAccess` no existe.

Verifica con `node --check js/input/inputHandlers.js` y actualiza STATUS.md.
```

---

## Tarea `T6.2` — Orquestador Central (`js/app.js`)

- **Archivo a crear:** `js/app.js`
- **Responsabilidades:**
  - Instancia `ParameterStore`, `ChordMemorySequencer`, `OmniUI`, `OmniKnobControl` y `OmniInputHandlers`.
  - Inicializa perezosamente `AudioContext` + `OmniSynthEngine` + `NeuralAnalogStage` + `OmniRhythmEngine` + `OmniEffectsChain` + `OmniWavRecorder` al encender `POWER` (o al primer gesto interactivo del usuario, cumpliendo políticas de autoplay de navegadores).
  - Conecta el grafo maestro completo:
    `SynthEngine + RhythmEngine` → `NeuralAnalogStage` → `EffectsChain` → `AudioContext.destination` (y tap hacia `WavRecorder`).
  - **Conmutación limpia de modos:** Al cambiar `playMode` (`chords` ↔ `solo` ↔ `harp_env`) o apagar `POWER`, ejecuta `panicAllNotesOff()` y actualiza la UI sin dejar notas colgadas ni acordes pegados.
  - Conecta `ChordMemory` con el reloj de `RhythmEngine` para cambiar de acorde exactamente en el primer tiempo de cada compás (`isDownbeat`).

### Prompt para ejecutar `T6.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T6.2 de docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md.

Implementa `js/app.js` como orquestador principal de OM-84 Studio:
1. Inicializa `ParameterStore`, carga modelos (`loadHarmonicsModel` y `loadNeuralWeights` con fallback `file://`), crea la UI (`OmniUI`, `OmniKnobControl`) y los controladores de entrada (`OmniInputHandlers`).
2. Al activar `POWER` (o primer gesto interactivo si se enciende automáticamente), crea/reanuda `AudioContext`, conecta `SynthEngine` + `RhythmEngine` -> `NeuralAnalogStage` -> `EffectsChain` -> `destination` + `WavRecorder`.
3. Implementa la lógica completa de los 3 modos:
   - `chords`: 84 acordes, `MEMORY`, `AUTO-BASS`, `SYNCHRO START`, `CHORD MEMORY` (sincronizado al primer tiempo del compás) y strumplate de 13 bandas.
   - `solo`: 36 botones + strumplate + QWERTY/MIDI tocando `noteOnSolo` / `noteOffSolo`.
   - `harp_env`: 36 botones + strumplate + QWERTY/MIDI disparando `triggerHarpNote` con `HARP SUSTAIN` y `VOICE 1/2`.
4. Ejecuta `panicAllNotesOff()` al cambiar de `playMode` o apagar `POWER`.
5. Sincroniza el estado de `REC WAV` (iniciar/detener/descargar `.wav` con timer en vivo) y el badge `GRU / ANALOG` de la etapa neuronal.

Verifica con `node --check js/app.js` y actualiza STATUS.md.
```

---

## Tarea `T6.3` — Verificación Automatizada Global

- **Comandos de verificación:**
  1. `node --check` sobre todos los archivos en `scripts/*.js` y `js/**/*.js`.
  2. Ejecutar todas las suites de pruebas: `node tests/theory.test.js`, `node tests/parameterStore.test.js`, `node tests/dspContracts.test.js` (y `tests/chordMemory.test.js` si existe).
  3. Verificar Python: `python -m py_compile training/train_om84_neural.py` y `--demo-self-test`.
  4. Validar JSONs (`assets/models/om84-harmonics.json` y `assets/models/om84-neural-weights.json`).

### Prompt para ejecutar `T6.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T6.3 de docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md.

Corre una auditoría automatizada completa sobre todo el repositorio:
1. Verifica sintaxis con `node --check` en cada archivo `.js` del proyecto.
2. Ejecuta todas las pruebas unitarias en `tests/` con `node` y confirma 100% de éxito.
3. Valida el esquema JSON de `assets/models/*.json` y verifica que `js/models/defaultModels.js` esté sincronizado.
4. Ejecuta `python -m py_compile training/train_om84_neural.py` y prueba el pipeline de calibración/entrenamiento.
5. Corrige cualquier fallo encontrado y documenta el resultado en STATUS.md.
```

---

## Tarea `T6.4` — QA de Estrés, Audio y Validación Dual (`localhost` + `file://`)

- **Checklist de QA:**
  1. Arrancar `node scripts/serve.js` y verificar en navegador (`http://localhost:8084`) que la etapa neuronal active `worklet-gru` sin errores en consola.
  2. Verificar también apertura directa `file://` comprobando fallback limpio a `fallback-analog` sin excepciones.
  3. **Estrés de rasgueo:** Poner `HARP SUSTAIN` al máximo (`4.5s`) y rasguear continuamente el *strumplate* con ritmo activo durante 30s; confirmar cero clics, cero `NaN`, cero cortes en CPU de 4 hilos.
  4. Probar los **3 modos** (`CHORDS`, `SOLO NOTES` cromático/escala, `HARP ENV`), los **2 temas oficiales** (`OM-84 Ivory` y `OM-84 Grey`), `CHORD MEMORY`, los **10 ritmos** (verificando 3/4 en Waltz y swing en Swing/Blues), todos los FX y descargar un `.wav` reproducible.

### Prompt para ejecutar `T6.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T6.4 de docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md.

Realiza la verificación de extremo a extremo de la aplicación:
1. Comprueba arranque del servidor `scripts/serve.js`, respuestas HTTP 200 para HTML/CSS/JS/JSON/Worklets y cero errores en consola del navegador.
2. Verifica cada funcionalidad crítica: temas `Ivory` y `Grey`, 3 modos (`CHORDS`, `SOLO NOTES`, `HARP ENV`), 84 acordes, 10 ritmos, `CHORD MEMORY`, etapa `NEURAL ENGINE` ON/OFF, Rack FX y grabación/descarga `.wav`.
3. Verifica ausencia de notas colgadas al cambiar modos y ausencia de errores al abrir por `file://`.
4. Registra cualquier hallazgo o ajuste realizado en STATUS.md.
```

---

## Tarea `T6.5` — Guía de Portado a VST3 con JUCE 8 (`docs/VST3_JUCE8_PORTING_GUIDE.md`)

- **Archivo a crear:** `docs/VST3_JUCE8_PORTING_GUIDE.md`
- **Contenido:**
  - Mapeo 1:1 entre `PARAM_SCHEMA` (`js/state/parameterStore.js`) y `juce::AudioProcessorValueTreeState` (`APVTS`).
  - Cómo incrustar `index.html` + `css/styles.css` + `js/ui/*` dentro de `juce::WebBrowserComponent` (JUCE 8) reemplazando solo los `// VST3-BRIDGE:` por `window.__JUCE__.backend`.
  - Cómo cargar `assets/models/om84-neural-weights.json` directamente en **`RTNeural`** (C++) y portar `synthEngine.js` / `rhythmEngine.js` a `processBlock()`.

### Prompt para ejecutar `T6.5`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T6.5 de docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md.

Crea `docs/VST3_JUCE8_PORTING_GUIDE.md` documentando con precisión técnica cómo llevar OM-84 Studio a un plugin VST3/AU en JUCE 8:
1. Tabla de mapeo exacto entre cada ID de `PARAM_SCHEMA` y `juce::AudioProcessorValueTreeState`.
2. Integración de la UI Web (`index.html`, `css/styles.css`, `js/ui/*`) en `juce::WebBrowserComponent` usando los marcadores `// VST3-BRIDGE:`.
3. Carga del archivo `assets/models/om84-neural-weights.json` en `RTNeural` (C++) y notas de migración de `synthEngine.js`, `rhythmEngine.js` y `effectsChain.js` a C++ real-time safe (`processBlock`).
4. Marca la Fase 6 como DONE en STATUS.md.
```
