# Fase 2 — Motor DSP Analógico OM-84 (Acordes, SonicStrings Dual, Harp Env, Solo y Auto-Bass)

> **Objetivo de fase:** Implementar el núcleo de síntesis analógica del Suzuki OM-84 en Web Audio API con sonido cálido y fiel al hardware de 1984: perfiles armónicos calibrables (`om84-harmonics.json`), gestión segura de polifonía (`voicePool.js`), órgano *divide-down* para acordes, doble voz *SonicStrings* con filtro dinámico y *Harp Envelope*, teclado polifónico `SOLO NOTES` y `AUTO-BASS`.
> **Dependencias:** Fase 1 completada.

---

## Tarea `T2.1` — Perfiles Armónicos Calibrables (`assets/models/om84-harmonics.json` y `js/models/defaultModels.js`)

- **Archivos a crear:** `assets/models/om84-harmonics.json`, `js/models/defaultModels.js`
- **Contenido:**
  - Coeficientes de Fourier (`real`, `imag` de 16 armónicos) modelados a partir del timbre real del OM-84 para:
    - `chordOrgan` (onda de órgano *divide-down* cálida con caída natural de agudos)
    - `harpVoice1` (*SonicStrings* arpa cristalina: fundamental + 2.º + 3.º + micro-brillo 5.º)
    - `harpVoice2` (*SonicStrings* órgano/guitarra: armónicos impares 1, 3, 5, 7 con cuerpo medio)
    - `soloKeyboard` (teclado melódico OM-84 tipo órgano/reed suave)
    - `autoBass` (bajo analógico redondo con fundamental dominante + 2.º y 3.º suaves)
  - Parámetros acústicos calibrables (`chordFilterHz`, `harpFilterMultStart`, `harpFilterMultEnd`, `harpFilterQ`, `outputLowCutHz`, `outputHighCutHz`).
  - `js/models/defaultModels.js` embebe estos mismos perfiles (y en Fase 3 los pesos neuronales) en `window.OmniDefaultModels` como respaldo automático para `file://`.

### Prompt para ejecutar `T2.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T2.1 de docs/phases/PHASE_02_ANALOG_DSP_ENGINE.md.

1. Crea `assets/models/om84-harmonics.json` con tablas armónicas (`real` y `imag` de 16 coeficientes, índice 0 en 0) y parámetros de filtro calibrados para emular fielmente el Suzuki OM-84: `chordOrgan`, `harpVoice1`, `harpVoice2`, `soloKeyboard`, `autoBass`, más un objeto `voicing` con frecuencias de filtro, Q y corte analógico de salida.
2. Crea `js/models/defaultModels.js` (UMD ligero: `window.OmniDefaultModels` y `module.exports`) que exporte `DEFAULT_HARMONICS` idéntico al JSON y un helper `loadHarmonicsModel(url)` que intente `fetch(url)` y haga fallback silencioso a `DEFAULT_HARMONICS` si falla (por ejemplo en `file://`).

Valida sintaxis del JSON y con `node --check js/models/defaultModels.js`, luego actualiza STATUS.md.
```

---

## Tarea `T2.2` — Gestor de Polifonía y *Voice Stealing* (`js/audio/voicePool.js`)

- **Archivo a crear:** `js/audio/voicePool.js`
- **Invariantes protegidos:**
  - `MAX_HARP_VOICES = 18`
  - `STEAL_FADE_SEC = 0.015` (15 ms de fade-out anti-clic al robar la voz más antigua)
  - `EXP_RAMP_FLOOR = 0.0001`
- **Criterios de aceptación:**
  1. Mantiene una lista ordenada de voces activas con `{ id, midi, createdAt, stop(fadeSec) }`.
  2. Si `voices.length >= maxVoices`, roba suavemente la voz más antigua (`stop(STEAL_FADE_SEC)`).
  3. Expone `add(voice)`, `remove(id)`, `muteAll(fadeSec)` (para el pad de Mute del *strumplate* y `panicAllNotesOff`) y `activeCount()`.
  4. Diseñado de forma agnóstica de Web Audio para que pueda probarse directamente con Node.

### Prompt para ejecutar `T2.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T2.2 de docs/phases/PHASE_02_ANALOG_DSP_ENGINE.md.

Implementa `js/audio/voicePool.js` (patrón UMD ligero: `window.OmniVoicePool` y `module.exports`):
- Constantes exportadas: `MAX_HARP_VOICES = 18`, `STEAL_FADE_SEC = 0.015`.
- Clase `VoicePool(maxVoices = MAX_HARP_VOICES)` con métodos:
  - `register(voiceObj)` (si alcanza `maxVoices`, busca la voz más antigua, invoca `voiceObj.steal(STEAL_FADE_SEC)` y la retira antes de registrar la nueva).
  - `release(id)` (retira por id cuando la voz termina naturalmente).
  - `muteAll(fadeSec = 0.03)` (invoca `steal(fadeSec)` en todas las voces y limpia el pool).
  - `getActiveCount()`.
- Protege todos los callbacks contra excepciones si un nodo ya fue detenido.

Verifica con `node --check js/audio/voicePool.js` y actualiza STATUS.md.
```

---

## Tarea `T2.3` — Sintetizador Analógico OM-84 (`js/audio/synthEngine.js`)

- **Archivo a crear:** `js/audio/synthEngine.js`
- **Voces a implementar (todas con `PeriodicWave` desde `om84-harmonics.json`):**
  1. **Acordes (*Divide-Down Organ*):** Reproducción continua con *crossfade* suave (`18 ms`) al cambiar de acorde, micro-deriva analógica sutil (`±1.5 cents`) y filtro paso-bajo cálido (`~1.8 kHz`).
  2. ***SonicStrings* / *Harp Envelope*:** Oscilador doble (`harpVoice1` + `harpVoice2` mezclados por `voiceBlend`), micro-transitorio inicial de `5 ms`, VCF paso-bajo resonante dinámico (`Q ≈ 2.2`, cae de `7×f` a `1.8×f`), envolvente exponencial regulada en tiempo real por `harpSustain` (`0.2..4.5s`) y gestionada por `VoicePool`. Sirve tanto para el *strumplate* en Modo `CHORDS` como para cualquier nota/acorde libre en Modo `HARP ENV`.
  3. **Voz `SOLO NOTES` (Polifónica):** `noteOn(midi, velocity)` / `noteOff(midi)` con envolvente limpia de órgano/synth OM-84 (ataque `8 ms`, *sustain* mantenido mientras se pulsa, *release* `70 ms`), gestionada por mapa de notas activas.
  4. **`AUTO-BASS`:** `triggerBass(midi, durationSec)` con onda `autoBass`, filtro *pluck* (`850 Hz → 160 Hz` en `110 ms`) y realce cálido en `120 Hz`.
- **Limpieza y seguridad:**
  - Todo oscilador llama a `.disconnect()` en `onended`.
  - Uso estricto de `EXP_RAMP_FLOOR = 0.0001`.
  - Método `panicAllNotesOff()` que silencia acordes, arpa, notas solo y bajo suavemente.
  - Buses separados (`chordBus`, `harpBus`, `soloBus`, `bassBus`) sumando en `outputNode` (que en Fase 3 entra a `NeuralAnalogStage`).

### Prompt para ejecutar `T2.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T2.3 de docs/phases/PHASE_02_ANALOG_DSP_ENGINE.md.

Implementa `js/audio/synthEngine.js` (`window.OmniSynthEngine`):
1. Constructor `new OmniSynthEngine(audioCtx, harmonicsModel)` que construye las 5 `PeriodicWave` desde `harmonicsModel` y crea buses independientes (`chordBus`, `harpBus`, `soloBus`, `bassBus` -> `mixBus` -> `outputNode`).
2. Acordes divide-down: `setChord(midiNotes)` y `stopChord(fadeSec)` con crossfade anti-clic, filtro lowpass cálido y ligera deriva analógica (±1.5 cents).
3. SonicStrings / Harp Envelope: `triggerHarpNote(midi, { sustainSec, voiceBlend, velocity })` usando `VoicePool` (`MAX_HARP_VOICES = 18`), doble oscilador Voice1/Voice2, micro-transitorio de ataque (5ms), VCF resonante descendente y rampa exponencial con piso `EXP_RAMP_FLOOR = 0.0001`. Incluye `muteHarp(fadeSec)`.
4. Modo Notas Solo: `noteOnSolo(midi, velocity)` y `noteOffSolo(midi)` polifónico con ataque 8ms y release 70ms.
5. Auto-Bass: `triggerBass(midi, durationSec, velocity)` con envolvente de filtro 850Hz -> 160Hz.
6. Métodos `setVolumes({ chord, harp, solo, bass })`, `reloadHarmonics(newModel)` y `panicAllNotesOff()`.
7. Garantiza `.disconnect()` en `onended` de todos los nodos efímeros para cero fugas de memoria.

Verifica con `node --check js/audio/synthEngine.js` y actualiza STATUS.md.
```

---

## Tarea `T2.4` — Pruebas de Contratos DSP (`tests/dspContracts.test.js`)

- **Archivo a crear:** `tests/dspContracts.test.js`
- **Criterios de aceptación:**
  1. Valida integridad matemática de `assets/models/om84-harmonics.json` (todos los arrays tienen 16 números finitos, índice 0 en 0).
  2. Valida `VoicePool`: respeta `MAX_HARP_VOICES = 18`, roba exactamente la voz más antigua con `STEAL_FADE_SEC`, `muteAll()` limpia todo a `0` voces activas y tolera errores en callbacks.
  3. Pasa `node tests/dspContracts.test.js` con código `0`.

### Prompt para ejecutar `T2.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T2.4 de docs/phases/PHASE_02_ANALOG_DSP_ENGINE.md.

Crea `tests/dspContracts.test.js` usando `assert` nativo de Node:
1. Carga `assets/models/om84-harmonics.json` y `js/models/defaultModels.js`; verifica que coincidan en estructura, contengan los 5 timbres (`chordOrgan`, `harpVoice1`, `harpVoice2`, `soloKeyboard`, `autoBass`) y todos los coeficientes sean números finitos con componente DC (índice 0) en 0.
2. Prueba `js/audio/voicePool.js`: inserta 25 voces simuladas y comprueba que nunca supere `MAX_HARP_VOICES` (18), que siempre robe la voz más antigua pasando `STEAL_FADE_SEC`, y que `muteAll()` libere todas las voces.

Ejecuta `node tests/dspContracts.test.js`, confirma código 0 y actualiza STATUS.md (marcando Fase 2 como DONE).
```
