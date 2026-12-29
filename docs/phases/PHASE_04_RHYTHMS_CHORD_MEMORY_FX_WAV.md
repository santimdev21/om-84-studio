# Fase 4 — 10 Ritmos OM-84, `CHORD MEMORY`, Rack FX Boutique y Grabador WAV 16-bit

> **Objetivo de fase:** Completar la sección musical y de estudio del OM-84: caja de ritmos analógica con reloj *lookahead* preciso para los **10 ritmos exactos del OM-84** (incluyendo Waltz 3/4 y Swing real), secuenciador `CHORD MEMORY`, Rack FX boutique inspirado en la cadena analógica de *Omni-84* (Spring/Space Reverb, Dimension Chorus, Tape Echo, Lo-Fi Warmth) y grabador directo `.wav` 16-bit PCM.
> **Dependencias:** Fases 1, 2 y 3 completadas.

---

## Tarea `T4.1` — Caja de Ritmos Analógica OM-84 y Auto-Bass (`js/audio/rhythmEngine.js`)

- **Archivo a crear:** `js/audio/rhythmEngine.js`
- **Invariantes protegidos:** `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`.
- **Voces de batería analógica sintetizadas en tiempo real:**
  - `kick` (senoidal con pitch drop `150 Hz → 48 Hz` + clic breve)
  - `snare` (cuerpo `185 Hz` + ruido blanco filtrado pasa-banda `1.2–4 kHz`)
  - `hihatClosed` / `hihatOpen` (**6 osciladores cuadrados inarmónicos** tipo CR-78/TR-808 + HPF `7 kHz`)
  - `rim` / `clave` / `conga` (osciladores resonantes *bridged-T* para Latin, Tango y Country)
- **Los 10 ritmos exactos del OM-84:**
  - Fila superior: `rock1` (16), `rock2` (16), `disco` (16), `latin` (16), `country` (16).
  - Fila inferior: `march` (16), `tango` (16), `blues` (16 + swing `0.28`), `swing` (16 + swing `0.32`), `waltz` (**12 pasos / 3/4**).
- **Funciones extra:** `SYNCHRO START` (espera el primer acorde para arrancar al instante), `AUTO-BASS` sincronizado con cada estilo (patrones walking/latin/waltz disparando `synthEngine.triggerBass` y pulso de acorde rítmico), y callback `onStep(stepIndex, isDownbeat)` para el LED de pulso y `ChordMemory`.

### Prompt para ejecutar `T4.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T4.1 de docs/phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md.

Implementa `js/audio/rhythmEngine.js` (`window.OmniRhythmEngine`):
1. Reloj preciso estilo Lookahead Scheduler usando `LOOKAHEAD_MS = 25` y `SCHEDULE_AHEAD_SEC = 0.1` sobre `audioCtx.currentTime`.
2. Síntesis de batería vintage analógica (buffers de ruido pre-generados una sola vez en el constructor): `kick`, `snare`, `hatClosed`, `hatOpen` (6 osciladores cuadrados inarmónicos + HPF 7kHz), `clave` y `conga`. Todos los nodos desconectan en `onended`.
3. Define los 10 patrones exactos del OM-84 (`rock1`, `rock2`, `disco`, `latin`, `country`, `march`, `tango`, `blues`, `swing`, `waltz` con 12 pasos para compás 3/4 y offsets de swing reales en `blues` y `swing`).
4. Integra disparo de `AUTO-BASS` (vía callback hacia `synthEngine.triggerBass`) y soporte `SYNCHRO START` (`triggerSynchroIfArmed()`).
5. Expone `start()`, `stop()`, `setStyle(id)`, `setTempo(bpm)`, `setVolume(0..1)`, `setOnStep(cb)` y `outputNode`.

Verifica con `node --check js/audio/rhythmEngine.js` y actualiza STATUS.md.
```

---

## Tarea `T4.2` — Secuenciador `CHORD MEMORY` del OM-84 (`js/music/chordMemory.js`)

- **Archivo a crear:** `js/music/chordMemory.js`
- **Funcionalidad fiel al OM-84 System Two:**
  - Permite grabar hasta **64 acordes** en secuencia (`REC`), borrar paso o limpiar todo (`CLEAR`), y reproducir la progresión (`PLAY`) avanzando automáticamente en cada compás (si el ritmo está sonando) o con botón `STEP` manual.
  - Emite eventos `onChange(state)` para actualizar el mini visor LED del chasis (`REC [04]` / `PLAY 2/8: Cmaj7`).

### Prompt para ejecutar `T4.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T4.2 de docs/phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md.

Implementa `js/music/chordMemory.js` (UMD ligero: `window.OmniChordMemory` y `module.exports`):
1. Clase `ChordMemorySequencer(maxSteps = 64)` con estados `idle`, `recording`, `playing`.
2. Métodos: `toggleRecord()`, `recordChord({ root, quality })`, `togglePlay()`, `stop()`, `advanceStep()` (devuelve el siguiente acorde en bucle), `clear()`, `getSequence()`, `getStatusText()`, `subscribe(cb)`.
3. Agrega pruebas rápidas dentro de `tests/theory.test.js` o un nuevo `tests/chordMemory.test.js` verificando grabación, tope de 64 pasos, reproducción en bucle y `clear()`.

Verifica con `node --check` y ejecuta el test en Node; actualiza STATUS.md.
```

---

## Tarea `T4.3` — Rack FX Boutique + Limitador + Analizador (`js/audio/effectsChain.js`)

- **Archivo a crear:** `js/audio/effectsChain.js`
- **Cadena inspirada en el hardware analógico de *Omni-84* y la estética de *The Synth Palace*:**
  1. **Lo-Fi Warmth (`warmth`):** EQ analógico suave (HPF `55 Hz`, LPF dinámico `14 kHz → 4.5 kHz` + ligero realce de medios cálidos `420 Hz`).
  2. **Dimension Chorus (`chorusMix`):** Doble línea de retardo estéreo (`12 ms` / `18 ms`) modulada en contrafase por LFO lento (`0.45 Hz`).
  3. **Tape Echo (`delayMix`, `delayTime`):** Delay estéreo con filtro paso-bajo (`2.8 kHz`) dentro del bucle de *feedback* (`0.38`) para ecos cálidos estilo cinta analógica.
  4. **Spring/Space Reverb (`reverbMix`):** `ConvolverNode` alimentado por una respuesta al impulso (IR) estéreo generada algorítmicamente en memoria (decaimiento exponencial difuso + toque metálico tipo *spring* sin archivos externos).
  5. **Master Volume + `DynamicsCompressorNode` (limitador suave protector) + `AnalyserNode`** (provee `getOutputLevel()` normalizado `0..1` para la animación del parlante y vúmetro del Rack FX).

### Prompt para ejecutar `T4.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T4.3 de docs/phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md.

Implementa `js/audio/effectsChain.js` (`window.OmniEffectsChain`):
1. Genera en memoria una IR estéreo musical (`createSpringSpaceIR(audioCtx, duration = 2.4, decay = 2.6)`) para `ConvolverNode`.
2. Conecta en cadena limpia con mezclas dry/wet sin saltos (`setTargetAtTime`): `input` -> `Warmth` -> `Dimension Chorus` -> `Tape Echo` -> `Spring/Space Reverb` -> `MasterGain` -> `MasterLimiter` (`DynamicsCompressorNode`) -> `AnalyserNode` -> `output`.
3. Expone `setParams({ warmth, chorusMix, delayMix, delayTime, reverbMix, masterVolume })`, `getOutputLevel()` (RMS suave `0..1` para animar parlante y LED), y `getTapNode()` (para el grabador WAV).

Verifica con `node --check js/audio/effectsChain.js` y actualiza STATUS.md.
```

---

## Tarea `T4.4` — Grabador Directo `.wav` 16-bit PCM (`recorder-worklet.js` y `wavRecorder.js`)

- **Archivos a crear:** `js/audio/worklets/recorder-worklet.js`, `js/audio/wavRecorder.js`
- **Requisitos:**
  - Captura audio estéreo limpio directamente desde el bus maestro (después del Rack FX y Limitador).
  - En `localhost`, usa `recorder-worklet.js` (cero depreciación); en `file://`, cae a un fallback seguro de buffer PCM para no fallar.
  - Codifica un `Blob` `audio/wav` PCM 16-bit estéreo con cabecera RIFF/WAVE válida y dispara descarga automática `om84-session-YYYYMMDD-HHMMSS.wav`.
  - Límite de seguridad de memoria (ej. 5 minutos máximos por toma con auto-stop y aviso claro).

### Prompt para ejecutar `T4.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T4.4 de docs/phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md.

1. Crea `js/audio/worklets/recorder-worklet.js` registrando `om84-recorder`: cuando `recording === true`, copia canales L/R en chunks `Float32Array` y los envía por `port.postMessage`.
2. Crea `js/audio/wavRecorder.js` (`window.OmniWavRecorder`):
   - Conecta desde el nodo tap de `effectsChain`. Usa `recorder-worklet.js` y fallback automático en `file://`.
   - Implementa `start()`, `stop()` (devuelve `{ blob, url, filename, durationSec }`), `downloadLast()`, `isRecording()` y `getElapsedSec()`.
   - Incluye codificador puro `encodeWav16Bit(leftChunks, rightChunks, sampleRate)` con cabecera RIFF/fmt/data exacta y clamping a `[-1, 1]`.

Verifica con `node --check` en ambos archivos y actualiza STATUS.md (marcando Fase 4 como DONE).
```
