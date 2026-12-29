# Fase 17 — Remediación de Auditoría, Estabilidad DSP/UI y Endurecimiento

> **Origen:** Auditoría técnica integral de Fases 0–16 (`5` críticos, `23` altos, `22` medios, `12` bajos).
> **Objetivo:** Corregir todos los bugs funcionales de audio/estado/UI/entradas, recuperar higiene del repositorio, cerrar la brecha de cobertura unitaria y eliminar deuda técnica sin romper ningún invariante de `AGENTS.md` §3.
> **Diseño anti-bucles:** Cada tarea `T17.x` tiene **lista blanca de archivos**, **archivos prohibidos**, **cambios numerados sin ambigüedad**, **pruebas exactas** y **comando único de verificación** para que el agente ejecutor apruebe `@validator` en **1 ciclo**.

---

## 1. Reglas Operativas Específicas de Fase 17

1. **Orden recomendado:** ejecutar `T17.1` primero. Crea `scripts/check.js` (un solo comando para toda la verificación) y aligera `STATUS.md` de `128 KB` a `< 15 KB`, reduciendo drásticamente el consumo de contexto y los falsos fallos en todas las tareas `T17.2`–`T17.14`.
2. **Alcance estricto por tarea:** no editar ningún archivo fuera de `Archivos permitidos` de la tarea activa. Si aparece un bug relacionado en otro archivo, anotarlo como nota en `STATUS.md` Sección 4 en lugar de expandir el alcance.
3. **Pre-Flight obligatorio antes de `@validator`:** ejecutar los comandos de verificación de la tarea y confirmar `exit 0` antes de invocar `@validator`.
4. **Invariantes protegidos (`AGENTS.md` §3):** no renombrar IDs de `PARAM_SCHEMA`, no alterar `OM84_ROOTS`, mantener `EXP_RAMP_FLOOR = 0.0001`, `MAX_HARP_VOICES = 18`, `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, DC-blocker y `LOOKAHEAD_MS = 25` / `SCHEDULE_AHEAD_SEC = 0.1`, cero `AudioNode` en `js/ui/*`, y compatibilidad dual `localhost` + `file://`.

---

## 2. Mapa de Tareas Atómicas (`T17.1`–`T17.14`)

| Bloque | Tarea | Objetivo resumido | Hallazgos cubiertos |
| :--- | :--- | :--- | :--- |
| **A. Infra & Seguridad** | `T17.1` | `scripts/check.js`, aligerar `STATUS.md`, `.gitignore` y limpieza segura | `C-5`, `A-23`, `B-10`, `B-12` |
| | `T17.2` | Endurecer `scripts/serve.js` (`realpath`, lista blanca, MIME) + suite | `A-20`, `A-21`, `M-21` |
| **B. Hotfixes Críticos** | `T17.3` | Conectar `soloBus` (`_soloChainNodes`), fix retrigger/`voicePool`/`chordTilt` | `C-1`, `A-7`, `A-8` |
| | `T17.4` | Fix acordes/notas colgadas (`MEMORY`, ritmo, `mono/poly`, `matrixRole`, `PANIC`/`MUTE`) | `C-2`, `C-3`, `A-10`, `A-12`, `A-13` |
| | `T17.5` | Fix colisión QWERTY, `Tab` accesible, `_activeChord` y Web MIDI + suite | `C-4`, `A-14`, `M-12`, `B-8` |
| | `T17.6` | Guardas `_destroyed` tras `await`, puente `neuralStage` y `destroy()` completo | `A-9`, `A-11`, `M-7`, `B-6` |
| **C. DSP, CPU y Teoría** | `T17.7` | Stereo upmix `file://`, headroom, anti-clic `NEURAL`, `neuralDrive` + suites | `A-1`, `A-2`, `A-3`, `A-4`, `B-1`, `B-2` |
| | `T17.8` | `AUTO-BASS`/`chordPulse` en reloj Web Audio (`when`), rampas y `WavRecorder` + suites | `A-5`, `A-6`, `M-1`, `B-3` |
| | `T17.9` | Precisión DSP (`8253P`, `VINTAGE`, `bandIndex`, *pre-warping*) y CPU 4 hilos | `M-2`, `M-3`, `M-4`, `M-5`, `M-6`, `M-8`, `B-4`, `B-5` |
| | `T17.10` | Teoría (`getChordPadMidi`, bajo, strum), `ChordMemory.deleteStep` y `importSnapshot` | `A-15`, `M-9`, `M-10`, `M-11`, `M-13`, `M-14`, `M-15` |
| **D. UI, Python y Docs** | `T17.11` | Fix `voiceBlend` invertido, arranque único, FOUC/CLS, `.studio-bar` y `fxRackOpen` | `A-16`, `A-17`, `A-19`, `M-19` |
| | `T17.12` | Paridad `COMPACT`/`REAL 3D`, accesibilidad teclado/3D, `BTN_MEM_DEL`, purga CSS Fase 13 | `A-18`, `M-16`, `M-17`, `M-18`, `M-20`, `B-7`, `B-9` |
| | `T17.13` | Fixes scripts Python (`render_assets`, `train_om84_neural`, `generate_silkscreen`, `pack_sprites`) | `A-22`, `M-22`, `B-11` |
| | `T17.14` | Sincronizar `VST3_JUCE8_PORTING_GUIDE.md`, `walkthrough.md`, `MASTER_PLAN.md` y QA final | `A-23`, `M-22` |

---

## 3. Especificación Detallada de Tareas

---

### `T17.1` — Runner `scripts/check.js`, aligeramiento de `STATUS.md`, `.gitignore` y limpieza segura
- **Hallazgos:** `C-5`, `A-23` (`STATUS.md`), `B-10`, `B-12`.
- **Archivos permitidos:** `scripts/check.js` [NEW], `.gitignore`, `STATUS.md`, `docs/CHANGELOG_ARCHIVE.md` [NEW], `assets/sfx/README.txt`.
- **Borrado seguro permitido:** `**/.gitkeep` en carpetas ya pobladas (`assets/models`, `css`, `js/audio/worklets`, `js/input`, `js/models`, `js/music`, `js/state`, `js/ui`, `scripts`, `tests`), `blender/__pycache__/`, `training/__pycache__/`, `blender/out/om84_studio.blend1`, `blender/out/om84_studio_backup.blend`, `training/prototype_out/*.wav`, `training/samples/Omnichord/**/*.asd`, `training/samples/Omnichord/**/.DS_Store`, `training/samples/Omnichord/converter.py`, `assets/sfx/freesound_community-*.mp3`.
- **Prohibido tocar:** `js/**`, `css/**`, `index.html`, `assets/sfx/*.wav`, `assets/ui/*.webp`, `training/samples/Omnichord/**/*.wav`, `blender/out/om84_studio.blend`.
- **Cambios exactos:**
  1. Crear `scripts/check.js` (Node nativo, 0 dependencias) que ejecute en orden:
     - `node --check` sobre todos los `.js` de `scripts/`, `js/`, `tests/` y `assets/` (ignorando `training/` y `node_modules/`).
     - `JSON.parse` de `assets/models/om84-harmonics.json` y `assets/models/om84-neural-weights.json`.
     - Todas las suites `tests/*.test.js` ordenadas alfabéticamente, imprimiendo resumen `PASS/FAIL` y saliendo con código `1` ante cualquier fallo.
  2. Reescribir `.gitignore`:
     - Ignorar `training/samples/**` (excepto `!training/samples/README.md`), `training/prototype_out/`, `blender/out/`, `*.blend1`, `*_backup.blend`, `*.asd`, `assets/sfx/freesound_*.mp3`, `__pycache__/`, `*.pyc`, `.DS_Store`, `Thumbs.db`.
     - Mantener `*.wav` ignorado por seguridad pero **des-ignorar explícitamente** `!assets/sfx/*.wav` (eliminar `!assets/samples-cc0/*.wav`).
  3. Archivar el Session Log histórico y notas cerradas de Fases 0–15 de `STATUS.md` en `docs/CHANGELOG_ARCHIVE.md`, dejando `STATUS.md` por debajo de `15 KB`, sin enlaces `file:///C:/Users/...` rotos y sin notas obsoletas de Fase 1 (`index.html aún no existe`, `training/samples vacío`). Conservar tabla de progreso, checklist de Fase 17, Sección 3 (Contratos Delicados) intacta, Sección 4 (pendientes reales) y últimas sesiones.
  4. Actualizar `assets/sfx/README.txt` con los nombres reales (`chord-down-1..3.wav`, `chord-up-1..3.wav`, `switch-click-1..3.wav`, `power-clunk-1..2.wav` + `foleyData.js`).
  5. Eliminar los archivos temporales/caché listados en *Borrado seguro permitido*.
- **Verificación:**
  ```powershell
  node scripts/check.js
  (Get-Item STATUS.md).Length
  ```
- **DoD:** `node scripts/check.js` sale en `0`; `STATUS.md` pesa `< 16000` bytes; `assets/sfx/*.wav` existen y NO son ignorados por `.gitignore`; `training/samples/Omnichord/converter.py` ya no existe.

---

### `T17.2` — Seguridad y robustez en `scripts/serve.js` + `tests/serve.test.js`
- **Hallazgos:** `A-20`, `A-21`, `M-21`.
- **Archivos permitidos:** `scripts/serve.js`, `tests/serve.test.js` [NEW].
- **Prohibido tocar:** `js/**`, `css/**`, `index.html`.
- **Cambios exactos:**
  1. En `scripts/serve.js`:
     - Exportar funciones puras (`resolveSafePath`, `createServer`, `MIME_TYPES`) cuando se importe como módulo (`if (require.main === module) startServer()`), preservando ejecución directa `node scripts/serve.js`.
     - Añadir a `MIME_TYPES`: `.ico`, `.jpeg`, `.mp3`, `.ogg`, `.woff`, `.woff2`, `.txt`, `.wasm`.
     - Añadir cabecera `'X-Content-Type-Options': 'nosniff'` en respuestas y errores.
     - En `resolveSafePath()`: rechazar cualquier segmento oculto que empiece por `.` (`.git`, `.opencode`, `.gitignore`) y aplicar lista blanca de raíces públicas (`/`, `/index.html`, `/css/`, `/js/`, `/assets/`).
     - En `handleStatic()`: resolver `fs.realpath(target)` y validar contra `REAL_ROOT` (`path.relative(REAL_ROOT, realTarget)` sin `..` ni ruta absoluta) para bloquear *symlink traversal*; diferenciar `ENOENT`/`ENOTDIR` (`404`) de errores de E/S (`500`).
     - En `streamFile()`: añadir `res.on('close', () => stream.destroy())`.
  2. Crear `tests/serve.test.js` levantando servidor efímero en puerto `0`:
     - Probar `200` en `/`, `/index.html`, `/assets/ui/om84-ivory-base.webp` (`image/webp`), `/assets/sfx/chord-down-1.wav` (`audio/wav`) y cabecera `X-Content-Type-Options: nosniff`.
     - Probar `HEAD` (sin cuerpo), `405` en `POST`, `403` en `/../package.json`, `/.gitignore`, `/.opencode/agents/validator.md`, `/scripts/serve.js`, `/blender/om84_spec.py` y `404` en `/assets/no-existe.js`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `tests/serve.test.js` pasa al 100% y `node scripts/check.js` sale en `0`.

---

### `T17.3` — Conectar `soloBus` real (`_soloChainNodes`) y arreglar retrigger/`voicePool`/`chordTilt` en `synthEngine.js`
- **Hallazgos:** `C-1`, `A-7`, `A-8`.
- **Archivos permitidos:** `js/audio/synthEngine.js`, `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/app.js`, `js/state/parameterStore.js`, `js/ui/**`.
- **Cambios exactos:**
  1. **Rama dedicada `SOLO` (`C-1`):**
     - Añadir `this._soloChainNodes = []`.
     - En el constructor y en `_rebuildProfileChains()`: construir una copia del filtro pasivo de acordes del perfil (`computePassiveChordCoeffs(prof, sr)`) para `SOLO` y conectar `this.soloInput -> this.soloMakeup -> ..._soloChainNodes -> this.soloBus` (que ya conecta a `this.mixBus`).
     - Eliminar `this.soloMakeup.connect(this.chordInput)`. Desconectar `this.soloMakeup` y `this._soloChainNodes` en `_rebuildProfileChains()` y `destroy()`.
  2. **Fuga `chordTilt` y anti-clic en cambio de perfil/salida (`A-8`):**
     - Incluir `this.chordTilt` en `safeDisconnect(...)` dentro de `_rebuildProfileChains()`.
     - Aplicar un micro-dip suave (`5 ms` bajada / `8 ms` recuperación) en `this.masterIn.gain` al ejecutar `setCircuitProfile()` y `setOutputMode()` si `setTargetAtTime` existe.
  3. **Retrigger + `voicePool` + `env2` (`A-7`):**
     - En `stopHarpVoice(engine, voice, fadeSec)`: después de `if (!voice || voice.stopped) return; voice.stopped = true;`, aplicar `fadeParamToZero(voice.env.gain, ...)` y `if (voice.env2) fadeParamToZero(voice.env2.gain, ...)`.
     - En `voice.steal` y `voice.stop`: delegar únicamente a `stopHarpVoice(self, voice, fadeSec)` (sin rampear `env2` antes de `voice.stopped`).
     - En `triggerHarpNote()` al hacer retrigger de `prevVoice`: llamar a `this.voicePool.release(prevVoice.id)` inmediatamente antes de `prevVoice.stop(0.006)`.
  4. **Pruebas en `tests/dspContracts.test.js`:**
     - Verificar que `noteOnSolo()` llega a `soloBus` (y no a `chordInput`/`chordPulseGain`/`chordBus`) y que `setVolumes({ solo: 0 })` controla `soloBus.gain`.
     - Verificar que retrigger del mismo MIDI libera el slot previo en `voicePool` y no vuelve a rampear `env2` si `stop()` se llama 2 veces.
     - Verificar que `_rebuildProfileChains()` desconecta `chordTilt` y `_soloChainNodes`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** Todos los grupos nuevos y existentes de `dspContracts.test.js` y `node scripts/check.js` salen en `0`.

---

### `T17.4` — Corregir acordes y notas colgadas (`MEMORY`, ritmo, `keyboardPolyMode`, `melodicMatrixRole`, `PANIC`/`MUTE`) y sync `memory ↔ chordMemoryMode`
- **Hallazgos:** `C-2`, `C-3`, `A-10`, `A-12`, `A-13` (sync).
- **Archivos permitidos:** `js/app.js`, `js/ui/blenderHardwareUI.js`, `js/ui/omnichordUI.js`, `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/audio/**`, `js/input/inputHandlers.js`, `css/**`.
- **Cambios exactos:**
  1. **Emitir siempre `onChordRelease` desde la matriz (`C-2`):**
     - En `js/ui/blenderHardwareUI.js` (`~L639-645`) y `js/ui/omnichordUI.js` (`~L758-766`): al soltar el puntero sobre una tecla de acorde, **no** hacer `return` omitiendo `onChordRelease`; emitir `onChordRelease(root, { source: 'matrix', ... })` para que `app._handleChordRelease` marque `activeChord.latched = true` y limpie `_heldChordSources`/`_heldChordStack`.
  2. **Liberación al parar ritmo (`C-2`):**
     - En `js/app.js:_handleRhythmPlayingChange(false)`: tras `rhythm.stop()`, si `!this._shouldLatchChord() && this.activeChord && this.activeChord.latched && this.activeChord.source !== 'chord-memory' && this._heldChordStack.length === 0`, llamar a `this._stopChordAndClear('rhythm-stop')`.
  3. **Cambio seguro de `keyboardPolyMode` y `melodicMatrixRole` (`C-3`):**
     - Extraer helper `OmniApp.prototype._releaseAllSoloNotes()` que apaga cada nota en `synth.activeSolo` con `noteOffSolo()`, limpia `_strumTimers`, `_monoHeldNotes`, `_monoHeldVelocity` y llama `ui.clearActiveNote()`.
     - Invocar `_releaseAllSoloNotes()` en `id === 'keyboardPolyMode'` y en `id === 'melodicMatrixRole'`.
     - Cuando `melodicMatrixRole === 'notes'`: llamar a `_stopChordAndClear('matrix-role')`, vaciar `_heldChords`/`_heldChordSources`/`_heldChordQuality`/`_heldChordStack` y detener `chordMemory` si estaba en `playing`.
  4. **`PANIC` y `MUTE` sincronizados con `InputHandlers` (`A-10`):**
     - En `_panicAllNotes()`: llamar `if (this.inputHandlers && typeof this.inputHandlers.releaseAll === 'function') this.inputHandlers.releaseAll(reason || 'panic');`.
     - En `_handleMuteHarp()`: llamar también `_releaseAllSoloNotes()` e `inputHandlers.releaseAll('mute')`.
  5. **4 puntos de `melodicMatrixRole: 'chords'` (`A-12`):**
     - Reemplazar comprobación literal `playMode === 'chords'` por `this._chordsAllowedInCurrentMode()` en `_tryTriggerSynchro()`, `_handleChordMemoryStep()`, `_ensureAudio()` (reanudación de acorde pendiente) y `onMatrixKeyUp` (usando `this._shouldLatchChord()`).
  6. **Sincronización bidireccional `memory ↔ chordMemoryMode` (`A-13`):**
     - En `id === 'memory'` dentro de `_onParamChange`, sincronizar `chordMemoryMode` usando el guard `this._syncingMemoryMode` (simétrico a `id === 'chordMemoryMode'`).
  7. **Pruebas en `tests/appContracts.test.js`:**
     - Pulsar/soltar acorde con `MEMORY ON` → apagar `MEMORY` → `activeChord === null` y `stopChord` llamado.
     - Pulsar/soltar acorde con `autoBass + rhythmPlaying` (`MEMORY OFF`) → detener ritmo → acorde se libera y no queda bajo colgado.
     - Cambiar `keyboardPolyMode` y `melodicMatrixRole` con notas activas → `noteOffSolo` llamado, `rhythm.setBassNotes([])` y `ui.clearActiveChord()`.
     - `PANIC` y `MUTE` invocan `inputHandlers.releaseAll()`.
     - En `KEYBOARD` + `melodicMatrixRole: 'chords'`, `SYNCHRO START` y `CHORD MEMORY STEP` funcionan.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` con las 5 pruebas de regresión nuevas en verde.

---

### `T17.5` — Corregir QWERTY (`KEYBOARD`/`HARP`, `Tab`), `_activeChord` y Web MIDI (`CC#123/120`, sustain, `visibilitychange`) + `tests/inputHandlers.test.js`
- **Hallazgos:** `C-4`, `A-14`, `M-12`, `B-8` (MIDI).
- **Archivos permitidos:** `js/input/inputHandlers.js`, `tests/inputHandlers.test.js` [NEW], `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/audio/**`, `css/**`, `index.html`.
- **Cambios exactos:**
  1. **Política limpia de QWERTY en modos melódicos (`C-4`):**
     - En `handleKeyDown()`: activar el mapa piano cromático **únicamente** cuando `activeMode !== 'chords' && activeLayout === 'chromatic'` (respetando `soloLayout === 'scale'` aunque `melodicMatrixRole === 'chords'`).
     - Cuando el modo piano cromático esté activo, **no** hacer fallthrough al mapa de matriz 3×12 para las letras/teclas no mapeadas (solo dejar pasar atajos `Space`/`Escape`/`ArrowUp`/`ArrowDown` y, si se pulsa un dígito no usado por el piano, no mezclar notas de matriz).
     - Mantener contador de referencias por MIDI (`_midiNoteRefCount`) para que soltar `Comma` no corte `C4` (MIDI 60) si `KeyQ` sigue pulsado (y viceversa).
  2. **Accesibilidad de `Tab` (`A-14`):**
     - En `_handleShortcut('memoryToggle', event)`: solo interceptar `Tab` (con `preventDefault`) cuando `this.store.get('power') === true` y el foco esté en `document.body` / contenedor raíz (no sobre botones, enlaces, popovers ni controles interactivos). Si no, devolver `false` para no romper la navegación por teclado.
  3. **Preservar `_activeChord` completo y latch `autoBass && rhythmPlaying` (`A-14`):**
     - En `_releaseChordEntry()`: guardar `previousActive = this._activeChord` completo (con `col`, `rowKey`, `source`, `entry`) y evaluar `latchOn = (memory === true) || (autoBass !== false && rhythmPlaying === true)` para no degradar `Cdim`/`Cmaj7`/`Caug` al soltar una tecla con ritmo + Auto-Bass.
  4. **Web MIDI robusto (`A-14`, `M-12`, `B-8`):**
     - Soportar `CC#123` (All Notes Off) y `CC#120` (All Sound Off) en `handleMidiMessage()`: liberar entradas MIDI + invocar `onPanic`.
     - Rastrear sustain por dispositivo/canal (`_sustainByDevice`) en vez de un único booleano global, limpiando solo las entradas del dispositivo desconectado; en `_releaseAllPressed('blur' | 'visibilitychange' | 'power' | 'destroy')` resetear el estado de sustain.
     - Incluir `deviceId || 'default'` en las claves `midi:chord:` y `midi:note:`.
     - Añadir listener `document.addEventListener('visibilitychange', ...)` (con limpieza en `destroy()`).
     - En `_reportMidiStatus()`: evitar disparar `onMidiConnected`/`onMidiDisconnected` duplicados si la firma `devices.join('|') + ':' + connected` no cambió.
  5. **Crear `tests/inputHandlers.test.js`:** cubrir piano cromático vs `scale`, deduplicación `Comma`/`KeyQ`, `Tab` sobre botón vs `body`, latch de acordes combinados con Auto-Bass, MIDI `NoteOn`/`NoteOff` (vel 0), `CC#64`, `CC#123`/`CC#120`, hot-unplug multi-dispositivo y `visibilitychange`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `tests/inputHandlers.test.js` y `node scripts/check.js` salen en `0`.

---

### `T17.6` — Carreras asíncronas en `destroy()`, puente inicial de `neuralStage` y teardown completo
- **Hallazgos:** `A-9`, `A-11`, `M-7`, `B-6`.
- **Archivos permitidos:** `js/app.js`, `js/audio/neuralStage.js`, `js/audio/wavRecorder.js`, `js/audio/rhythmEngine.js`, `js/input/inputHandlers.js`, `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/ui/**`, `css/**`, `index.html`.
- **Cambios exactos:**
  1. **`NeuralAnalogStage` (`A-9`, `M-7`):**
     - En el constructor, conectar un puente dry temporal (`this._bootBypass = true; this.input.connect(this.output);`) para que el audio suene desde el primer milisegundo antes de que `init()` resuelva; desconectarlo limpiamente justo antes de conectar worklet o fallback.
     - Añadir bandera `this._disconnected = false` (puesta a `true` en `disconnect()`) y comprobarla inmediatamente tras `await loadNeuralWeights()` y `await _createWorkletNode()`; si ya fue desconectado, desmontar y no conectar nodos zombi.
     - Añadir callback opcional `onModeChange(mode)` invocado al resolver `init()` y en `onprocessorerror`.
  2. **`RhythmEngine` (`M-7`):**
     - Implementar `RhythmEngine.prototype.destroy()` (alias `disconnect`): llama `this.stop()`, desconecta `_drumBus`, `_drumDrive`, `_drumAir`, `outputNode` y limpia `_noiseBuffer`, `_synthEngine` y callbacks.
  3. **`WavRecorder` (`M-7`):**
     - Comprobar `if (this.disposed)` justo después de `await ctx.audioWorklet.addModule(...)` y tras `await self._tryInitWorklet()` en `init()`, evitando conectar worklet/fallback tras `dispose()`.
  4. **`InputHandlers.initMIDI()` (`A-11`):**
     - Comprobar `if (self._destroyed) return null;` inmediatamente tras `await navigator.requestMIDIAccess(...)`.
  5. **`OmniApp` (`A-11`, `M-7`, `B-6`):**
     - En `_ensureAudio()`: comprobar `if (self._destroyed)` tras cada `await`; en el `catch`, cerrar `self.audioCtx` y desmontar cualquier módulo parcialmente creado.
     - En `destroy()`: llamar a `this.synth.destroy()` y `this.rhythm.destroy()`, limpiar `_monoHeldNotes`/`_monoHeldVelocity`, poner `this._onFirstGesture = null`, anular referencias de audio y comprobar `if (self._destroyed)` dentro del `.then()` de `_stopRecordingNow()`.
     - Corregir `!!s.get('neuralEnabled')` (`L1094`, `L1303`), añadir `.catch(() => {})` en `ctx.resume()` (`L1209`), y sustituir el polling permanente `setInterval` de 500 ms por `neuralStage.onModeChange` (o detenerlo en `POWER OFF`).
  6. Añadir pruebas de carrera `destroy()` durante `_ensureAudio()` e `initMIDI()`, y verificación de llamada a `synth.destroy()`/`rhythm.destroy()` en `tests/appContracts.test.js`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`, sin timers ni nodos filtrados tras `destroy()`.

---

### `T17.7` — Stereo upmix en `file://`, headroom anti-clipping, anti-clic `NEURAL` y ganancia coherente + suites `neuralWorklet` y `effectsChain`
- **Hallazgos:** `A-1`, `A-2`, `A-3`, `A-4`, `B-1`, `B-2`.
- **Archivos permitidos:** `js/audio/effectsChain.js`, `js/audio/neuralStage.js`, `js/audio/worklets/neural-stage-worklet.js`, `js/audio/synthEngine.js`, `tests/neuralWorklet.test.js` [NEW], `tests/effectsChain.test.js` [NEW].
- **Prohibido tocar:** `assets/models/om84-neural-weights.json`, `js/ui/**`.
- **Cambios exactos:**
  1. **Stereo upmix y spec fix en `effectsChain.js` (`A-1`, `B-2`):**
     - Fijar en `this.input` (dentro de `try/catch`): `channelCount = 2; channelCountMode = 'explicit'; channelInterpretation = 'speakers';` (y en `neuralStage.output`).
     - Establecer `this.reverbConvolver.normalize = true;` **antes** de asignar `this.reverbConvolver.buffer = ...`.
  2. **Headroom anti-clipping en `synthEngine.js` (`A-2`):**
     - Insertar pre-atenuación segura antes de `masterWarmth` (`masterIn.gain.value = 0.55`, compensada en `masterMakeup` para mantener nivel nominal `< 0.9` pico en `outputNode` tanto en `om84` como en `om27` y `speaker`), evitando hard-clip en el `WaveShaperNode` y el recorte de `±1.5` en el worklet.
  3. **Anti-clic y compensación de nivel en `neural-stage-worklet.js` y `neuralStage.js` (`A-3`, `A-4`, `B-1`):**
     - En `neural-stage-worklet.js`: durante bypass, fijar `prevYL = last` y `prevYR = last` (no `0`); implementar rampa suave por muestra (`_wetSmooth`, ~10 ms) en lugar de salto booleano `enabled >= 0.5`; compensar el offset DC estático en reposo (`_dcOffset`) o acotar el escalado de `mix` para que subir `drive` no atenúe `-8 dB` la fundamental; calcular `dcR` dinámicamente desde `sampleRate` global (~20 Hz) con respaldo `DC_BLOCKER_R = 0.995` (preservando la constante exportada/declarada).
     - En `neuralStage.js`: en `setEnabled()`, suavizar solo el parámetro `enabled` sin cancelar rampas de `drive`; añadir `postGain` compensador en `fallback-analog` para que `drive 0..1` mantenga sonoridad coherente con `worklet-gru` (dentro de `±2 dB`).
  4. **Crear `tests/neuralWorklet.test.js`:** instanciar `NeuralStageProcessor` en VM con mock de `AudioWorkletProcessor`, probar `parseWeights` (incl. `Number.MAX_VALUE`/`MIN_VALUE`), inyección de `NaN`/`Infinity`, límites `NEURAL_STATE_CLAMP`/`NEURAL_OUT_CLAMP`, continuidad sin salto al alternar `enabled 0 → 1` y diferencia de ganancia `worklet` vs `fallback`.
  5. **Crear `tests/effectsChain.test.js`:** probar `createSpringSpaceIR` determinista, `channelCountMode: 'explicit'` (2 ch), orden `normalize` antes de `buffer`, `setParams` + clamping, `getOutputLevel()` y `disconnect()`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `tests/neuralWorklet.test.js`, `tests/effectsChain.test.js` y `node scripts/check.js` salen en `0`.

---

### `T17.8` — `AUTO-BASS`/`chordPulse` sin jitter (`when`), anti-clic en rampas y `WavRecorder` sin fuga + suites `rhythmEngine` y `wavRecorder`
- **Hallazgos:** `A-5`, `A-6`, `M-1`, `B-3`.
- **Archivos permitidos:** `js/audio/rhythmEngine.js`, `js/audio/synthEngine.js`, `js/audio/wavRecorder.js`, `js/audio/worklets/recorder-worklet.js`, `tests/rhythmEngine.test.js` [NEW], `tests/wavRecorder.test.js` [NEW].
- **Prohibido tocar:** `js/ui/**`, `css/**`.
- **Cambios exactos:**
  1. **Scheduling sample-accurate en `AUTO-BASS` y `chordPulse` (`A-5`):**
     - Añadir parámetro opcional `when` a `synthEngine.triggerBass(midi, durationSec, velocity, when)` y `synthEngine.pulseChord(intensity, when)` (fallback a `this._now()`).
     - En `rhythmEngine._scheduleStep()`: invocar `synthEngine.triggerBass(midi, duration, 0.9, actualTime)` directamente (sin `_defer` `setTimeout`) leyendo `this._bassNotes` con validación; pasar `actualTime` en `_onChordPulse(0.8, actualTime)`. Dejar `_defer` solo para callbacks visuales `onStep`.
  2. **Anti-clic en `fadeParamToZero`, `fadeOutParam` y `pulseChord` (`M-1`):**
     - En `synthEngine.js:fadeParamToZero()`: si `cancelAndHoldAtTime(now)` tuvo éxito, **no** sobrescribir con `setValueAtTime(currentParamLevel(param), now)`; en fallback sin `cancelAndHoldAtTime`, leer `currentParamLevel(param)` **antes** de `cancelScheduledValues(now)`.
     - Aplicar el mismo patrón en `rhythmEngine.js:fadeOutParam()`.
     - En `synthEngine.js:pulseChord()`: no forzar `setValueAtTime(1.0, now)` si ya hay una rampa previa en curso; usar `cancelAndHold` y rampar desde el valor retenido.
  3. **Optimización de ruido en `rhythmEngine.js` (`B-3`):**
     - Usar un solo `AudioBufferSourceNode` por golpe de snare y hi-hat conectado en paralelo a `noiseLC` y `noiseHP`, y eliminar la llamada redundante `noise.stop(...)` cuando `_startNoise` ya pasó `duration`.
  4. **`WavRecorder` sin fuga de 115 MB + Transferables (`A-6`):**
     - En `wavRecorder.js:_finalizeTake()`: vaciar `this._leftChunks = []; this._rightChunks = []; this._totalFrames = 0;` inmediatamente tras construir el `Blob`.
     - En `recorder-worklet.js:_postFullChunk()`: transferir buffers con `this.port.postMessage(msg, [bufL.buffer, bufR.buffer])`.
  5. **Crear `tests/rhythmEngine.test.js` y `tests/wavRecorder.test.js`:**
     - `rhythmEngine.test.js`: invariantes `LOOKAHEAD_MS = 25` / `SCHEDULE_AHEAD_SEC = 0.1`, 10 patrones (Waltz 12 pasos, Swing 0.28/0.32), `triggerBass` agendado con `when === actualTime`, `stop()` limpia voces y `destroy()` desconecta bus.
     - `wavRecorder.test.js`: cabecera RIFF/WAVE 44 bytes de `encodeWav16Bit`, clamping `[-1, 1]` y `NaN/Infinity → 0`, limpieza de `_leftChunks`/`_rightChunks` tras `stop()`, límite `maxRecordingSec` y `dispose()`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `tests/rhythmEngine.test.js`, `tests/wavRecorder.test.js` y `node scripts/check.js` salen en `0`.

---

### `T17.9` — Precisión DSP (`8253P`, `VINTAGE`, `bandIndex`, *pre-warping*) y optimización CPU 4 hilos
- **Hallazgos:** `M-2`, `M-3`, `M-4`, `M-5`, `M-6`, `M-8`, `B-4`, `B-5`.
- **Archivos permitidos:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `js/audio/effectsChain.js`, `js/audio/wavRecorder.js`, `js/audio/buttonFoley.js`, `js/app.js`, `tests/circuitModels.test.js`, `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/ui/**`, `css/**`, `index.html`.
- **Cambios exactos:**
  1. **`circuitModels.js` (`M-2`, `M-4`, `M-5`):**
     - En `midiToHz8253P()`: calcular el divisor entero en la octava base (`MIDI 48..59`) y escalar por potencias exactas de `2` para las demás octavas (error de octava `0.0 cents` en vez de `14.5 cents`).
     - Aplicar *pre-warping* bilineal (`wc = 2 * sr * Math.tan(Math.PI * Math.min(fcHz, sr * 0.48) / sr)`) en `onePoleLowpassCoeffs`, `onePoleHighpassCoeffs` y `butterworth2ndLowpassCoeffs`.
  2. **`synthEngine.js` (`M-3`, `M-4`, `M-6`, `M-8`, `B-4`, `B-5`):**
     - En `_vintageOffsetCents()`: centrar dispersión en `0` (`analogRand(spread)`), dejando el offset fijo únicamente en `circuitModels.getProfilePitchHz()`.
     - En `triggerHarpNote()`: usar `opts.bandIndex` (`0..11`) cuando sea entero finito (fallback a cálculo por MIDI); crear solo el oscilador activo (`osc1` y/o `osc2`) cuando `g1Target > 0` o `g2Target > 0` (ahorra 50% de osciladores en `OM-27` y en `OM-84` por defecto).
     - En perfil `om27`, poner `_q10Depth.gain.value = 0`.
     - Eliminar propiedades muertas (`soloHp`, `soloLp`, `sustainedBass`, `_chordSeq`, `_harpVoices` no leído), eliminar construcción duplicada de curva BJT en constructor, y en `reloadHarmonics()` respetar el techo `7200 Hz` cuando `vintageTuning === 'vintage'`.
     - En `app.js`: eliminar llamadas legacy a `stopSustainedBass()` (redundante con `stopChord()`).
  3. **Optimización CPU en `effectsChain.js`, `wavRecorder.js` y `buttonFoley.js` (`M-6`, `B-5`):**
     - En `effectsChain.js`: desconectar/reconectar `reverbConvolver` dinámicamente según `reverbMix > 0` (o no conectar en arranque cuando `reverbMix === 0`), ahorrando convolución FFT continua por defecto.
     - En `wavRecorder.js`: en `file://`, conectar `ScriptProcessorNode` bajo demanda en `start()` y desconectarlo tras `_finishStop()`.
     - En `buttonFoley.js`: suavizar `setVolume()` con `setTargetAtTime` si existe.
  4. Actualizar/añadir aserciones en `tests/circuitModels.test.js` (octavas exactas `8253P`, *pre-warping* a 12 kHz) y `tests/dspContracts.test.js` (1 oscilador cuando `voiceBlend === 0`, uso de `opts.bandIndex`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` sin regresiones espectrales.

---

### `T17.10` — Teoría (`getChordPadMidi`, bajo, strum), `ChordMemory.deleteStep`, `Strumplate SOLO` y `ParameterStore`
- **Hallazgos:** `A-15`, `M-9`, `M-10`, `M-11`, `M-13`, `M-14`, `M-15`.
- **Archivos permitidos:** `js/music/theory.js`, `js/music/chordMemory.js`, `js/state/parameterStore.js`, `js/app.js`, `tests/theory.test.js`, `tests/chordMemory.test.js`, `tests/parameterStore.test.js`, `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/audio/**`, `js/ui/**`, `css/**`.
- **Cambios exactos:**
  1. **`theory.js` (`A-15`, `M-14`):**
     - En `getChordPadMidi()`: fijar la octava base por raíz (`pc`) dentro de `F2..F4` sin hacer caer 12 semitonos al pasar de tríada a `maj7` en `G` y `Gb` (plegando la 7.ª o eligiendo base coherente por raíz).
     - En `getBassPatternMidi()`: suavizar el rango para eliminar el salto de 11 semitonos `Eb → E` y evitar que la 4.ª nota supere el pad.
     - En `getSoloStrumplateMidi()`: generar 12 grados consecutivos ascendentes de la escala a partir de `root` + `octaveShift` en `48..96`.
     - Eliminar función muerta `assertInteger`.
  2. **`chordMemory.js` (`M-11`, `B-8`):**
     - Corregir `deleteStep()`: en `STATE_RECORDING` fijar `_index = length - 1`; en `STATE_PLAYING && !this._repeat && _index >= length` pasar a `STATE_IDLE` (`_index = -1`); en `STATE_IDLE` decrementar `_index` si `index <= _index`.
     - En `stop()`: early-return sin `_emit()` si ya estaba en `idle` con `_index === -1`.
  3. **`app.js` (`M-9`, `M-10`, `M-13`):**
     - Indexar `_strumTimersByMidi` cancelando el timer previo por MIDI en `_scheduleSoloRelease()` y respetando notas retenidas / `keyboardPolyMode: 'mono'`.
     - En `_handleChordPress()` durante `REC`: si `meta.update === true` sobre la misma raíz, actualizar el último paso en lugar de empujar pasos espurios `[C, Cdim, C]`.
     - Completar la lista fallback de `_bindSubscriptions()` con `circuitProfile`, `vintageTuning`, `melodicMatrixRole`, `keyboardPolyMode`.
  4. **`parameterStore.js` (`M-15`):**
     - Normalizar `-0 → 0` en `sanitizeValue`.
     - En `importSnapshot()`: aplicar todos los valores válidos en bloque antes de emitir notificaciones (orden independiente de claves).
     - Añadir metadato no-rupturista `persist: false` en `power`, `rhythmPlaying`, `synchroStart` y omitirlos en `saveToStorage()`, añadiendo `{ version: 1, params }` con compatibilidad retroactiva en `loadFromStorage()`.
  5. Actualizar pruebas en `theory.test.js`, `chordMemory.test.js`, `parameterStore.test.js` y `appContracts.test.js`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` con pruebas de no-salto en `G/Gb maj7`, `deleteStep` en los 3 estados e `importSnapshot` independiente de orden.

---

### `T17.11` — Fix `voiceBlend` invertido, arranque único UI, FOUC/CLS, `.studio-bar` y `fxRackOpen`
- **Hallazgos:** `A-16`, `A-17`, `A-19`, `M-19` (`aria-valuenow`, `file://` notice, `fxRackOpen`).
- **Archivos permitidos:** `js/ui/knobControl.js`, `js/ui/omnichordUI.js`, `js/app.js`, `js/state/parameterStore.js`, `index.html`, `css/styles.css`, `tests/parameterStore.test.js`, `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/audio/**`, `js/music/**`.
- **Cambios exactos:**
  1. **`knobControl.js` (`A-16`, `A-17`):**
     - Corregir fórmula `voiceBlend` (`L165-182`): `var v2 = Math.round(value * 100); var v1 = 100 - v2;` (coherente con `synthEngine.js` y `blenderHardwareUI.js`).
     - No ejecutar `autoInit()` inmediatamente si `OmniApp` está presente en la página (deferir a `DOMContentLoaded` solo si `!window.__omniApp && !window.__omniUI`).
  2. **`omnichordUI.js` y `app.js` (`A-17`):**
     - Misma guarda en `OmniUI._autoInit()` para evitar doble construcción/destrucción de >140 nodos DOM al arrancar.
     - En `app.js:2032`: corregir `document.getElementById('omni-app')` → `document.getElementById('om84-app')`, y eliminar la 3ª llamada redundante a `KnobControl.initAll()` si `OmniUI` ya lo ejecutó.
  3. **`fxRackOpen` aditivo + `index.html` + `css/styles.css` (`A-19`, `M-19`):**
     - Añadir `fxRackOpen: { type: 'boolean', default: true }` al final de `PARAM_SCHEMA` (`42 → 43` IDs) y cablear `#fx-rack-toggle` con `data-param="fxRackOpen"`.
     - En `index.html`: añadir `data-ui-layout="real" data-studio-bar="open" data-show-hovers="false"` en `<body>` y `#om84-app` para eliminar FOUC/CLS; alinear los 6 defaults desfasados (`voiceBlend: 0`, `neuralEnabled: false`, `warmth/chorusMix/delayMix/reverbMix: 0`); sacar `#file-protocol-notice` fuera del popover `SETUP` como banner discreto cerrable bajo `.studio-bar`.
     - En `css/styles.css`: subir el breakpoint de `flex-wrap: wrap` de `.studio-bar-content` de `980px` a `1280px`.
  4. Actualizar `tests/parameterStore.test.js` (`43` IDs, `fxRackOpen`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; cero doble inicialización al cargar `index.html`; `voiceBlend=0` muestra `V1 100%`.

---

### `T17.12` — Paridad `COMPACT`/`REAL 3D`, accesibilidad `MelodicKeyboardUI`/`SonicStrings`, `BTN_MEM_DEL` y purga de CSS muerto Fase 13
- **Hallazgos:** `A-18`, `M-16`, `M-17`, `M-18`, `M-20`, `B-7`, `B-9`.
- **Archivos permitidos:** `js/ui/omnichordUI.js`, `js/ui/blenderHardwareUI.js`, `js/ui/melodicKeyboardUI.js`, `js/app.js` (solo sync UI legato mono / `power` guard en `_buildInputCallbacks`), `css/styles.css`, `tests/blenderHardwareUI.test.js`, `tests/melodicKeyboardUI.test.js`.
- **Prohibido tocar:** `js/audio/**`, `js/music/**`, `js/state/**`.
- **Cambios exactos:**
  1. **Paridad `COMPACT` y `POWER OFF` (`A-18`):**
     - En `omnichordUI.js`: respetar `melodicMatrixRole` en `_refreshMatrix()` y `_pressMatrixButton()`; añadir guarda `if (!this.store.get('power')) return;` en `_pressMatrixButton()` y `PLAY` de Chord Memory; usar `_shouldLatchChord()` (`memory || (autoBass && rhythmPlaying)`); no borrar `this._activeChord` en `setActiveNote()` cuando `melodicMatrixRole === 'chords'`.
     - En `app.js`: comprobar `power` antes de pintar UI en `_buildInputCallbacks`; sincronizar `ui.clearActiveNote(prevTop)` y `ui.setActiveNote(prev)` en legato monofónico.
  2. **Accesibilidad y `BTN_MEM_DEL` / `SonicStrings` 3D (`A-18`, `M-16`, `M-17`, `M-18`):**
     - En `melodicKeyboardUI.js`: añadir soporte `keydown`/`keyup` (`Enter`/`Space`), actualizar HUD al tocar con ratón/táctil y limpiar `this.container` en `destroy()`.
     - En `blenderHardwareUI.js`: resetear `_delLongFired = false` en `pointerleave`/`pointercancel` y prevenir `contextmenu` en `BTN_MEM_DEL`; calcular `_bandIndexFromY()` contra `layout.strumplate.zones[i].box` y aplicar `applyQuadClip` a `stripQuad`/`muteQuad`; propagar `.is-hovered` desde `.hw-strum-strip` para que `HOVERS` funcione en `SonicStrings`; limpiar `_strumPointers`/`_controlsRoot`/`_tooltipEl` y usar un solo `_muteTimer` en `destroy()`; limpiar `_knobCapEls`/`--knob-top-offset-y`.
     - En `omnichordUI.js`: destruir instancias `OmniKnobControl` en `destroy()`, gestionar foco al abrir/cerrar `#studio-setup-popover`, respetar `matchMedia('(prefers-reduced-motion: reduce)')` en el bucle `rAF` y limpiar `decorCone`.
  3. **Limpieza `css/styles.css` (`M-16`, `M-20`, `B-9`):**
     - Eliminar el bloque muerto de Fase 13 (`~L2358-2873`, ~480 líneas de `.chassis-decor*` y overrides 2D anulados por Sección 16) y las 5 reglas `[hidden]` redundantes.
     - Añadir `:focus-visible` visible a `.mk-key`, `.hw-mute-pad` y `.hw-strum-zone`; elevar contraste/tamaño mínimo de `.module-footnote` y `.vu-scale` (`>= 4.5:1`, `>= 0.55rem`); limitar scroll horizontal en `<= 760px` a `#om84-stage-3d`.
  4. Ampliar `tests/melodicKeyboardUI.test.js` (teclado `Enter`/`Space`, `destroy()`) y `tests/blenderHardwareUI.test.js` (`_delLongFired`, `zones` no-lineales, `destroy()`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; 0 usos de Web Audio en `js/ui/*`; `css/styles.css` reducido en `>= 10 KB` sin romper ni `REAL` ni `COMPACT`.

---

### `T17.13` — Corrección de scripts Python (`blender/` y `training/`)
- **Hallazgos:** `A-22`, `M-22` (Python), `B-11`.
- **Archivos permitidos:** `blender/render_assets.py`, `blender/generate_silkscreen.py`, `blender/pack_sprites.py`, `training/train_om84_neural.py`, `training/om84_circuit_prototype.py`.
- **Prohibido tocar:** `js/**`, `css/**`, `index.html`, `assets/models/*.json`.
- **Cambios exactos:**
  1. `blender/render_assets.py`: cambiar default de `export_layout_json` y rama `--export-layout-only` a `W=3840, H=2112` preservando `led` y `filmstripMeta`; eliminar imports muertos (`bmesh`, `Matrix`); validar argumentos CLI de forma segura (sin `IndexError`); actualizar docstring a 4K.
  2. `training/train_om84_neural.py`: en `calibrate_harmonics()`, mover el fallback `AUDIBLE_AUTO_BASS` dentro del bloque `if "autoBass" not in updated and "autoBass" not in grouped_samples:` para no pisar muestras reales `bass_*.wav`; eliminar import muerto `wave`; corregir docstrings `16` → `32` coeficientes.
  3. `blender/generate_silkscreen.py`: sustituir `FONT_DIR = r"C:\Windows\Fonts"` por búsqueda multiplataforma (Windows/Linux/macOS + `OM84_FONT_DIR`) y eliminar import muerto `math`.
  4. `blender/pack_sprites.py`: actualizar docstring a 4K + `*-knobs.webp` y añadir `assert` de igualdad de geometría entre `ivory` y `grey`.
  5. `training/om84_circuit_prototype.py`: anotar claramente en docstring su estatus de referencia histórica Fase 8/11 (o reutilizar `read_wav_float32` en `load_any_wav`).
- **Verificación:**
  ```powershell
  python -B -m py_compile blender/render_assets.py blender/generate_silkscreen.py blender/pack_sprites.py training/train_om84_neural.py training/om84_circuit_prototype.py
  python -B training/train_om84_neural.py --demo-self-test
  ```
- **DoD:** `py_compile` y `--demo-self-test` salen en `0` sin modificar archivos del repo.

---

### `T17.14` — Sincronización documental (`VST3_JUCE8_PORTING_GUIDE.md`, `walkthrough.md`, `MASTER_PLAN.md`) y cierre QA de Fase 17
- **Hallazgos:** `A-23` (guía VST3), `M-22` (docs).
- **Archivos permitidos:** `docs/VST3_JUCE8_PORTING_GUIDE.md`, `walkthrough.md`, `docs/MASTER_PLAN.md`, `STATUS.md`.
- **Prohibido tocar:** `js/**`, `css/**`, `index.html`, `scripts/**`.
- **Cambios exactos:**
  1. En `docs/VST3_JUCE8_PORTING_GUIDE.md`: actualizar Tabla 2.2, `createParameterLayout()` y `kParamIds[43]` para coincidir 1:1 con los **43 IDs** y **defaults exactos** de `js/state/parameterStore.js` (corrigiendo `voiceBlend=0`, `neuralEnabled=false`, `reverbMix/chorusMix/delayMix/warmth=0`).
  2. En `walkthrough.md`: actualizar resumen arquitectónico al estado real tras Fase 17 (`43` IDs, `14` suites Node, `scripts/check.js`, motor dual circuito, foley, UI 3D 4K + `COMPACT`, `KEYBOARD`).
  3. En `docs/MASTER_PLAN.md`: actualizar mapa de fases y referencia de Strumplate de `13` → `12` contactos.
  4. Ejecutar `node scripts/check.js` completo y cerrar Fase 17 en `STATUS.md`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; Tabla y C++ de `VST3_JUCE8_PORTING_GUIDE.md` coinciden exactamente con `PARAM_SCHEMA`.
