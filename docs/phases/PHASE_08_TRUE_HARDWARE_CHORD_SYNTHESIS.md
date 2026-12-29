# Fase 8 — Motor de Doble Circuito Analógico Exacto (`OM-84` 1984 + `OM-27` 1981)

> **Objetivo de fase:** Reemplazar las aproximaciones de síntesis actuales por un **motor de modelado de circuito exacto (*White-Box Virtual Analog*)** derivado directamente de los **dos esquemáticos oficiales de Suzuki** (**OM-84 System Two** y **OM-27**), validado acústica y espectralmente contra el hardware real (`c-chord.wav`, `cm-chord.wav`, `f-chord.wav`, `c0–c11.wav`) mediante el prototipo verificado [training/om84_circuit_prototype.py](../../training/om84_circuit_prototype.py).
> **Dependencias:** Fases 0–7 completadas (`DONE`).
> **Compatibilidad obligatoria:** `http://localhost:8084` **Y** apertura directa por `file://` (usa `PeriodicWave` band-limited + `IIRFilterNode` bilineal exacto + `BiquadFilterNode` en el hilo C++ nativo de Web Audio, 0 dependencias npm, y 1:1 portable a C++ JUCE 8 VST3).

---

## 1. Arquitectura Verificada desde los Dos Esquemáticos Oficiales

### Comparativa Exacta de Componentes (Validada al 0.04–1.2 dB / <0.1 cents)

| Bloque | **Perfil `om84` (Suzuki OM-84 System Two, 1984)** | **Perfil `om27` (Suzuki OM-27, 1981)** |
| :--- | :--- | :--- |
| **Generador digital y afinación** | Reloj RC `40H004` (`8 pF`) + `M5L8253P` (16-bit entero `f_clk = 2 MHz`) + `4520` / `4040` (13 cuerdas, 4 octavas). En modo `vintage`: `+2.5¢` + caída RC `-0.14¢`. | Reloj RC `4069` (`47 pF`) + **TOG `IC M083`** (tabla exacta `[478, 451, 426, 402, 379, 358, 338, 319, 301, 284, 268, 253]`, micro-detune real `±2¢`) + `AY-5-1317A` + `2× M747` (12 cuerdas). En modo `vintage`: `+5.62¢` + caída RC `-0.16¢` (`E4` en `+7.40¢` vs `+7.44¢` real). |
| **Acordes (3 voces CMOS)** | 3 cuadradas CMOS fase libre (`duty = 0.500`), ataque `8 ms`, RC `1.5 µF × 220 kΩ` (`330 ms`), red pasiva exacta `10k → 10nF → 10k(GND) → 22k → 22nF(GND) → 10k → RL(31.06k)` (pico cálido `614 Hz`). | 3 cuadradas CMOS plegadas a octava fija **`G3..F#4` (`MIDI 55..66`)** (`duty = 0.5015`) + diafonía real `M747` pin-13 `2×f_root` (`C5 = 525 Hz`, amplitud `0.055`, `-25.6 dB` vs `-25.9 dB` real), ataque `4–8 ms`, RC `1 µF × 220 kΩ` (`220 ms`), red pasiva `10k → 4.7nF → 10k(GND) → 22k → 3.3nF(GND) → 47k → RL(33.3k)` + 4 polos Butterworth `2780 Hz` (muere limpio en `5 kHz` a `-58.5 dB`). |
| **Bajo de Acorde** | `Q6 (÷64, 47k)` + `Q5 (÷32, 100k)` (**2:1**), RC `0.47 µF × 470 kΩ` (`221 ms`), red exacta `52k → 82nF(GND) → 82k` (`~55 Hz`) + `1 µF / 10k` HPF (`16 Hz`). | `M747 ÷8 (C2, 100k)` + `÷4 (C3, 100k)` (**1:1 exacto**), RC `0.47 µF × 1 MΩ` (`470 ms`), red exacta `53k → 82nF(GND) → 100k` (`~52 Hz`) + polo secundario VCA `850 Hz` (armónicos `3×/5×/7×/9× C3` a `0.4–1.2 dB` de `c-chord.wav`). |
| **Arpa (*SonicStrings*)** | Escalado por cuerda **`R1..R13`: `33k (×4), 24k (×3), 18k (×3), 10k (×3)`**, `HARP SUSTAIN` calibrado `0.14 s .. 1.45 s` (natural, sin cola eterna).<br>• **Voice 1:** HPF `54 Hz` + **resonador LC `47 mH / 0.22 µF` (`1565 Hz`)** modulado suavemente (`1320 ↔ 1565 Hz`, `±1 dB`) por **`4040 Q10` (`f_root / 64`, ej. `4.09 Hz` en C4)** filtrado a `3.39 Hz` (`47k + 1 µF`) + LP `22k \|\| 50k / 15nF` (`694 Hz`).<br>• **Voice 2:** Integrador `3.3 MΩ \|\| 1 nF` (`48.2 Hz`) → HPF `10 nF / 4.7 kΩ` (`3386 Hz`) → **LP `47k \|\| 50k / 0.022 µF` (`298.6 Hz`)** *(confirmado en PDF OM-27)*. | Escalado **`R13..R24`: `33k (×3), 24k (×3), 18k (×3), 10k (×3)`**, 1 voz clásica: integrador **`1 MΩ \|\| 1 nF` (`159.2 Hz`)** → HPF `10 nF / 4.7 kΩ` (`3386 Hz`) → **LP `47k \|\| 50k / 0.022 µF` (`298.6 Hz`)**. |
| **Keyboard (`SOLO NOTES`)** | `MCU P03`: cuadrada CMOS → HPF `47 nF / 8.2 kΩ` (`413 Hz`) → LPF `270 kΩ / 10 nF` (`58.9 Hz`) (flauta/órgano cálido polifónico en nuestra versión Studio). | Comparte la voz melódica filtrada con afinación `M083` y salida `EXT OUTPUT`. |
| **Batería Analógica (`IC 4011UBP`)** | 3 resonadores **Twin-T** (`BD 49.8 Hz` con *pitch surge* `68→50 Hz` en `18 ms`; `SD cuerpo 234.1 Hz`; `CL 1560.3 Hz`) + ruido avalancha por **tanque LC `47 mH / 3.3 nF` (`12.78 kHz`, `Q=3.2`)**: `HH` `15 nF` (`55 ms`), `CY` **`.15 µF` (`550 ms`)**. | Mismos 3 Twin-T + ruido LC `12.78 kHz`, con `CY` **`.047 µF` (`180 ms`)** más seco (cambia en vivo al alternar `circuitProfile`). |
| **Preamp Master y Salida** | HPF `18 Hz` → calidez BJT **2.º orden puro (`x + 0.025·x²`, CERO `x³` = CERO trémolo IMD `5.6 Hz`)** → **Miller real `470 pF × 11` (`3.62 kHz`)** + `TA7222AP` `1.5 nF` (`8.5 kHz`) + piso analógico opcional `-76 dB`. | HPF `16 Hz` → calidez BJT **2.º orden puro (`x + 0.032·x²`)** → Miller `3.14 kHz` → **HPF real `EXT OUTPUT` en serie (`0.01 µF + 10 kΩ` sobre interfaz `100 kΩ` = `132.6 Hz`)** + piso analógico `-76 dB`. |
| **Etapa Neuronal (GRU)** | **Conservada intacta** (`neuralEnabled: false` por defecto) aguas abajo como etapa opcional de color de salida/parlante `8 Ω` (*Hybrid White-Box + Black-Box*). | Igual: bypass limpio cuando está apagada; coloración residual opcional al activarla. |

---

## 2. Reglas Críticas e Invariantes Protegidos (LEER ANTES DE TOCAR CÓDIGO)

1. **NO renombrar ni eliminar ninguno de los 28 IDs existentes de `PARAM_SCHEMA` (`js/state/parameterStore.js`):** Solo se **añaden** 2 enums aditivos (`circuitProfile` y `vintageTuning`), manteniendo 100% de compatibilidad con presets guardados y JUCE 8 `APVTS` (30 parámetros en total).
2. **NO usar saturación cúbica (`tanh` fuerte) sobre la suma de las 3 cuadradas de acordes:** El esquemático real atenúa `3×100 kΩ → 220 Ω` (`11 mV`) para evitar intermodulación cúbica (`2·E4 − C4 − G4 = 5.63 Hz`). Usar exclusivamente `createBjtWarmthCurve` de **2.º orden puro (`x + a·x²`)** con remoción de DC.
3. **Compatibilidad estricta `localhost` + `file://` + Mocks Node:**
   - Todos los archivos JS usan patrón **UMD sin `import`/`export` ES6**.
   - Si `audioCtx.createIIRFilter` no existe (p. ej. mocks antiguos), `synthEngine.js` debe caer con gracia a `BiquadFilterNode` equivalentes sin lanzar excepciones. En `tests/dspContracts.test.js`, añadir soporte `createIIRFilter(feedforward, feedback)` al mock de `AudioContext`.
4. **Cero duplicación de `66 Hz` en `AUTO-BASS`:** Cuando el ritmo está detenido, `AUTO-BASS` controla `synthEngine.setChordBassEnabled(true/false)` vía `_syncChordBassBus()` en `js/app.js` — **NUNCA** dispara `startSustainedBass()` encima del bajo del acorde. Cuando el ritmo arranca, `setChordBassEnabled(false)` cede paso limpio al *walking bass* de `rhythmEngine`.
5. **Conservar intactos:** `OM84_ROOTS`, `getChordPadMidi` (`F2..F4` en `theory.js`), `EXP_RAMP_FLOOR = 0.0001`, `MAX_HARP_VOICES = 18`, `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`, combinaciones OM-84 (`C + Cm = Cdim`), teclado cromático de 12 notas en `SOLO NOTES`/`HARP ENV`, y los **2 únicos temas oficiales del chasis (`ivory` y `grey`)**.

---

## 3. Tareas Atómicas y Prompts para OpenCode

### Tarea `T8.1` — Módulo Matemático de Circuitos Exactos (`js/audio/circuitModels.js`) + Parámetros `circuitProfile` y `vintageTuning`

- **Archivos a crear/modificar:**
  - **Crear:** `js/audio/circuitModels.js`, `tests/circuitModels.test.js`
  - **Modificar:** `js/state/parameterStore.js`, `tests/parameterStore.test.js`
- **Especificación exacta:**
  1. Crear `js/audio/circuitModels.js` (UMD `window.OmniCircuitModels` / `module.exports`) con:
     - Constantes congeladas: `PROFILES = ['om84', 'om27']`, `TUNING_MODES = ['studio440', 'vintage']`, `M083_DIVISORS = [478, 451, 426, 402, 379, 358, 338, 319, 301, 284, 268, 253]`, `M083_MASTER_CLK_HZ = 478 * 261.6255653 * 16`, `M5L8253P_MASTER_CLK_HZ = 2000000`, `OM84_HARP_R_OHMS = [33e3,33e3,33e3,33e3, 24e3,24e3,24e3, 18e3,18e3,18e3, 10e3,10e3,10e3]`, `OM27_HARP_R_OHMS = [33e3,33e3,33e3, 24e3,24e3,24e3, 18e3,18e3,18e3, 10e3,10e3,10e3]`, `CHORD_GATE_MIN = 55`, `CHORD_GATE_MAX = 66`.
     - Funciones de afinación real: `midiToHzM083(midi, centsOffset)` y `midiToHz8253P(midi, centsOffset)`, más `getProfilePitchHz(midi, profile, vintageTuning)` (en `'studio440'` usa `centsOffset = 0`; en `'vintage'` usa `+2.5` para `om84` y `+5.62` para `om27`).
     - Transformada bilineal exacta: `bilinearBiquadFromAnalog(b_s, a_s, fs)`, `onePoleLowpassCoeffs(fcHz, fs)`, `onePoleHighpassCoeffs(fcHz, fs)`, `butterworth2ndLowpassCoeffs(fcHz, q, fs)`, `evalIirMagnitude(b, a, freqHz, fs)`.
     - Redes pasivas analíticas exactas (idénticas a `training/om84_circuit_prototype.py`):
       - `computePassiveChordCoeffs(profile, fs)` (`om84`: `10k/10nF/10k/22k/22nF/10k` en `RL=31.06k`; `om27`: `10k/4.7nF/10k/22k/3.3nF/47k` en `RL=33.33k` + 2 etapas Butterworth `2780 Hz` con `Q=0.5412` y `Q=1.3066`).
       - `computePassiveBassCoeffs(profile, fs)` (`om84`: `R_src=52k, C=82nF, R_out=82k, R_pot=19.51k`; `om27`: `R_src=53k, C=82nF, R_out=100k, R_pot=29.0k` + polo secundario `850 Hz`).
       - `computeHarpVoice2Coeffs(profile, fs)` (`om84`: integrador `48.23 Hz` + HPF `3386.3 Hz` + LP `298.6 Hz` (`0.022 µF`); `om27`: integrador `159.15 Hz` + HPF `3386.3 Hz` + LP `298.6 Hz`).
       - `computeMasterStageCoeffs(profile, fs)` (`om84`: HP `18 Hz`, Miller `3620 Hz`, `TA7222AP` `8500 Hz`; `om27`: HP `16 Hz`, Miller `3140 Hz`, **`EXT OUTPUT` HP `132.63 Hz`**).
     - Utilidades DSP compartidas: `foldChordToFixedOctave(midis, lo=55, hi=66)`, `getHarpStringGain(bandIndex, profile)`, `mapHarpSustainToTau(sustainSec)`, `computeCmosSquareFourier(duty=0.5, harmonics=32)` (devuelve `{ real, imag }` `Float32Array` con DC=0 y `a_k = (2/(k*π))*sin(k*π*duty)`), `createCmosPeriodicWave(audioCtx, duty, harmonics)`, `createBjtWarmthCurve(amount=0.032, len=2048)` (2.º orden puro sin término cúbico).
  2. En `js/state/parameterStore.js`: añadir al final de `PARAM_SCHEMA` (sin modificar ninguno de los 28 IDs previos):
     - `circuitProfile: { type: 'enum', default: 'om84', options: ['om84', 'om27'] }`
     - `vintageTuning:  { type: 'enum', default: 'studio440', options: ['studio440', 'vintage'] }`
  3. Crear `tests/circuitModels.test.js` verificando:
     - Tabla `M083` (`E4` es `+2.28¢ ±0.1¢` sobre `C4`, `G3` es `+0.55¢ ±0.1¢` sobre `C4`; modo `vintage` en `om27` pone `C4` en `+5.62¢` y `E4` en `+7.90¢`).
     - Estabilidad de todos los filtros IIR (`|a2| < 1` y `|a1| < 1 + a2`) a `44100 Hz` y `48000 Hz`.
     - Respuestas espectrales exactas: `om84` chord pica en `550–700 Hz`; `om27` bass + `EXT OUTPUT 132.6 Hz` mantiene `65.5 Hz` vs `131 Hz` dentro de `±1.5 dB` y atenúa `655 Hz` `-10` a `-13 dB` respecto a `131 Hz`; `om27` chord cae `>30 dB` en `5000 Hz` respecto a `1500 Hz`.
     - `createBjtWarmthCurve` es finita, acotada en `[-1.2, 1.2]` y no contiene término cúbico negativo.
     - `foldChordToFixedOctave([48, 52, 55, 60])` devuelve `[55, 60, 64]`.
  4. Actualizar `tests/parameterStore.test.js` para validar los 30 parámetros (los 28 originales intactos + `circuitProfile` y `vintageTuning`).
- **Criterios de aceptación:** `node --check js/audio/circuitModels.js js/state/parameterStore.js`, `node tests/circuitModels.test.js`, `node tests/parameterStore.test.js` y todas las suites previas en código `0`; veredicto `@validator` `PASS`/`PASS_WITH_WARNINGS`.

#### Prompt para OpenCode (`T8.1`)
```text
Lee primero STATUS.md, AGENTS.md, training/om84_circuit_prototype.py y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.1:

1. Crea `js/audio/circuitModels.js` (UMD `window.OmniCircuitModels` / `module.exports`, sin ES6 import/export) traduciendo fielmente las constantes y ecuaciones exactas de `training/om84_circuit_prototype.py` para los perfiles `om84` (esquemático OM-84 1984) y `om27` (esquemático OM-27 1981):
   - Divisores exactos `M083_DIVISORS`, `midiToHzM083`, `midiToHz8253P`, `getProfilePitchHz(midi, profile, vintageTuning)`.
   - `bilinearBiquadFromAnalog`, `onePoleLowpassCoeffs`, `onePoleHighpassCoeffs`, `butterworth2ndLowpassCoeffs`, `evalIirMagnitude`.
   - `computePassiveChordCoeffs`, `computePassiveBassCoeffs`, `computeHarpVoice2Coeffs`, `computeMasterStageCoeffs`.
   - `OM84_HARP_R_OHMS`, `OM27_HARP_R_OHMS`, `foldChordToFixedOctave`, `getHarpStringGain`, `mapHarpSustainToTau`, `computeCmosSquareFourier`, `createCmosPeriodicWave`, `createBjtWarmthCurve` (2.º orden puro `x + a*x^2` sin término cúbico).
2. En `js/state/parameterStore.js`, añade únicamente los dos parámetros aditivos al final de `PARAM_SCHEMA` sin tocar ninguno de los 28 IDs existentes:
   - `circuitProfile: { type: 'enum', default: 'om84', options: ['om84', 'om27'] }`
   - `vintageTuning: { type: 'enum', default: 'studio440', options: ['studio440', 'vintage'] }`
3. Crea `tests/circuitModels.test.js` y actualiza `tests/parameterStore.test.js` validando afinación M083/8253P, estabilidad IIR a 44.1/48 kHz, respuestas de frecuencia de ambos circuitos y los 30 parámetros de `PARAM_SCHEMA`.

Verifica con `node --check` y todas las suites `tests/*.test.js`. Pasa obligatoriamente por `@validator` y actualiza STATUS.md.
```

---

### Tarea `T8.2` — Motor Dual Exacto en `js/audio/synthEngine.js` (Acordes, Bajo, Harp Voice 1 LC + `4040 Q10`, Harp Voice 2 `.022 µF`, Keyboard `P03`)

- **Archivos a modificar:** `js/audio/synthEngine.js`, `tests/dspContracts.test.js`
- **Especificación exacta:**
  1. Cargar `OmniCircuitModels` en el wrapper UMD (`require('./circuitModels.js')` en Node, `root.OmniCircuitModels` en navegador) con respaldo seguro si no se inyecta.
  2. Añadir estado y métodos públicos (sin romper ninguno de los métodos existentes):
     - `setCircuitProfile(profile)` (`'om84' | 'om27'`, reconstruye/conmuta limpiamente las ramas de filtros del circuito con crossfade anti-clic de `15 ms` y guarda el perfil activo).
     - `setVintageTuning(mode)` (`'studio440' | 'vintage'`).
     - `setChordBassEnabled(enabled)` (controla con rampa suave de `18 ms` la ganancia de `chordBassBus` para desduplicar `AUTO-BASS` sin matar el acorde superior).
     - `getCircuitProfile()`, `getVintageTuning()`.
  3. **Acordes y Bajo (`_startChordVoices`):**
     - **Eliminar `driftLfo` y `driftGain`** de los acordes (y limpiar cualquier referencia en `_fadeOutChord`).
     - Usar `createCmosPeriodicWave` (`duty = 0.500` en `om84`, `0.5015` en `om27`) y `getProfilePitchHz(midi, profile, vintageTuning)`.
     - En `om27`: plegar notas superiores a octava fija `MIDI 55..66` (`foldChordToFixedOctave`, 3 voces en tríadas sin `G4` extra) + añadir la diafonía sutil real de `M747` (`root + 12` en octava 5, ganancia `0.055`, que reproduce exactamente `525 Hz = -25.6 dB`).
     - En `om84`: 3 voces principales (en acordes de 7.ª del hardware, o 3–4 voces limpias en su octava natural) + actualizar la frecuencia del LFO **`4040 Q10`** a **`f_root_q4 / 64`** (ej. `4.09 Hz` en Do Mayor) para modular el resonador LC de Harp Voice 1.
     - Fases en marcha libre + ataque rápido analógico (`8 ms`) + caída RC (`330 ms` `om84` / `220 ms` `om27`) + micro-caída de voltaje RC en modo `vintage` (`-0.16¢` sobre `1.4 s` con `setTargetAtTime`).
     - **Ruta de bajo dedicada (`chordBassBus`):**
       - `om84`: `Q6 (C2)` peso `1/47k` + `Q5 (C3)` peso `1/100k` (2:1) → `IIRFilterNode` exacto (`47k/82nF` + `16 Hz` HPF).
       - `om27`: `C2` peso `1/100k` + `C3` peso `1/100k` (1:1) → `IIRFilterNode` exacto (`47k/82nF`) + 1 polo `850 Hz`.
     - **Ruta de filtro de acordes:**
       - `om84`: `IIRFilterNode` exacto (`10k/10nF/10k/22k/22nF/10k`, pico `614 Hz`).
       - `om27`: `IIRFilterNode` exacto (`10k/4.7nF/10k/22k/3.3nF/47k`) + 2 biquads Butterworth `2780 Hz` (`Q=0.5412`, `Q=1.3066`).
     - Si `audioCtx.createIIRFilter` no está disponible en un mock, usar un ayudante `_createIirOrBiquadFallback(...)` seguro.
  4. **Arpa (*SonicStrings* y `HARP ENV`) — Doble Voz Real OM-84 + Voz Clásica OM-27:**
     - Mantener `VoicePool(MAX_HARP_VOICES = 18)` y `EXP_RAMP_FLOOR = 0.0001`.
     - Cada nota del arpa usa onda cuadrada CMOS (`duty = 0.500` en `om84`, `0.508` en `om27`), afinación `getProfilePitchHz`, escalado de ganancia `R1..R13` (`getHarpStringGain`), ataque `3.5 ms` y decaimiento exponencial natural calibrado (`mapHarpSustainToTau`).
     - **Bus `harpVoice1` (`om84`):** HPF `54 Hz` → `BiquadFilterNode` peaking LC (`frequency = 1480 Hz`, `Q = 1.9`, `gain = +7.5 dB`) modulado suavemente (`±110 Hz`) por un `OscillatorNode` `4040 Q10` (`f_root / 64`) → LPF `3.39 Hz` (`47k + 1 µF`) → `GainNode(110)` → `LC.frequency`, seguido de LPF `694 Hz` (`22k || 50k + 15 nF`) y LPF `12 kHz`.
     - **Bus `harpVoice2` (`om84`):** cadena exacta `IIRFilterNode` (`48.2 Hz` integrador → `3386 Hz` HPF → `298.6 Hz` LPF `.022 µF`).
     - **En `om27`:** el bus de arpa pasa por la cadena exacta `OM-27` (`159.2 Hz` integrador → `3386 Hz` HPF → `298.6 Hz` LPF `.022 µF`), respetando `harpVolume` y sin depender del shimmer LC de `om84`.
  5. **Voz `SOLO NOTES` (Keyboard `MCU P03`) y `AUTO-BASS` (`MCU P04`):**
     - `SOLO NOTES`: cuadrada CMOS por HPF `413 Hz` + LPF `59 Hz` (ganancia compensada cálida estilo órgano/flauta `P03`) con afinación `getProfilePitchHz`.
     - `triggerBass` (`AUTO-BASS` caminante `P04`): cuadrada CMOS pasando por el filtro de bajo exacto del perfil activo (`~55 Hz` + punch corto `180 ms`).
  6. **Etapa Master por Perfil (antes de `outputNode`):**
     - Calidez BJT 2.º orden puro (`WaveShaperNode` con `createBjtWarmthCurve`, cero IMD `5.6 Hz`) + filtros exactos de salida:
       - `om84`: HP `18 Hz` → Miller `3620 Hz` → `TA7222AP` `8500 Hz`.
       - `om27`: HP `16 Hz` → Miller `3140 Hz` → **`EXT OUTPUT` series HP `132.63 Hz`**.
     - Piso de ruido analógico ultrabajo (`-76 dB`, filtrado `80 Hz–2.8 kHz`) conectado solo cuando hay audio activo o con ganancia `0` al apagar `POWER` / `panicAllNotesOff`.
  7. Actualizar `tests/dspContracts.test.js`: añadir `createIIRFilter` al mock de `AudioContext`, verificar `setCircuitProfile('om84')`/`('om27')`, `setVintageTuning`, `setChordBassEnabled`, ausencia de `driftLfo`, `EXP_RAMP_FLOOR` y limpieza en `onended`/`disconnect`.
- **Criterios de aceptación:** `node --check js/audio/synthEngine.js`, `node tests/dspContracts.test.js` y todas las suites en código `0`; `@validator` `PASS`/`PASS_WITH_WARNINGS`.

#### Prompt para OpenCode (`T8.2`)
```text
Lee primero STATUS.md, AGENTS.md, js/audio/circuitModels.js y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.2:

1. Actualiza `js/audio/synthEngine.js` para usar `OmniCircuitModels` e implementar el motor de doble circuito exacto (`om84` y `om27`):
   - Añade `setCircuitProfile('om84'|'om27')`, `setVintageTuning('studio440'|'vintage')`, `setChordBassEnabled(bool)`, `getCircuitProfile()` y `getVintageTuning()`.
   - Acordes: elimina `driftLfo`, usa cuadradas CMOS (`createCmosPeriodicWave`), afinación `getProfilePitchHz`, ataque 8 ms, RC decay real (330 ms OM-84 / 220 ms OM-27), plegado a octava fija `MIDI 55..66` + diafonía sutil `2×f_root` (`0.055`) en `om27`, y filtros exactos `IIRFilterNode` (con fallback a `BiquadFilterNode` si falta `createIIRFilter`).
   - Bajo de acorde: bus `chordBassBus` independiente controlado por `setChordBassEnabled`, 2:1 (`47k/100k`) en `om84` y 1:1 (`100k/100k` + polo `850 Hz`) en `om27`, pasando por el IIR exacto `47k/82nF`.
   - Arpa (`SonicStrings` / `HARP ENV`): mantiene `VoicePool(18)` y `EXP_RAMP_FLOOR`; aplica escalado `R1..R13`, sustain natural (`mapHarpSustainToTau`), **Voice 1 OM-84** con resonador peaking LC `1480 Hz` modulado suavemente (`±110 Hz`) por LFO `4040 Q10` (`f_root/64` + LP `3.39 Hz`) + LP `694 Hz`, **Voice 2 OM-84** (`48.2 Hz` integrador + `3386 Hz` HP + `298.6 Hz` LP `.022 µF`), y **Harp OM-27** (`159.2 Hz` integrador + `3386 Hz` HP + `298.6 Hz` LP).
   - `SOLO NOTES`: voz Keyboard `MCU P03` (cuadrada CMOS + HP `413 Hz` + LP `59 Hz`).
   - Etapa Master por perfil: `WaveShaperNode` con `createBjtWarmthCurve` (2.º orden puro, CERO saturación cúbica) + filtros exactos (`om84`: Miller `3620 Hz` + `8500 Hz`; `om27`: Miller `3140 Hz` + `EXT OUTPUT` HP `132.63 Hz`).
   - Asegúrate de desconectar todos los osciladores/nodos temporales en `onended` y de detener el LFO `Q10` en `destroy()`/`disconnect()`.
2. Actualiza `tests/dspContracts.test.js` añadiendo `createIIRFilter` al mock y pruebas para `om84`/`om27`, `vintageTuning`, `setChordBassEnabled` y ausencia de `driftLfo`.

Verifica con `node --check` y todas las suites `tests/*.test.js`. Pasa obligatoriamente por `@validator` y actualiza STATUS.md.
```

---

### Tarea `T8.3` — Batería 100% Analógica Twin-T (`IC 4011UBP`) + Ruido LC `12.78 kHz` en `js/audio/rhythmEngine.js`

- **Archivos a modificar:** `js/audio/rhythmEngine.js`, `tests/dspContracts.test.js`
- **Especificación exacta:**
  1. Añadir `setCircuitProfile(profile)` (`'om84' | 'om27'`, default `'om84'`) y `getCircuitProfile()` a `OmniRhythmEngine`.
  2. Afinar las voces analógicas de batería a las frecuencias y circuitos reales de ambos PDFs (`IC 4011UBP` + `NOISE SELECT TRANSISTER` + `47 mH / 3.3 nF` LC):
     - **`kick` (`BD`):** Resonador Twin-T a **`49.8 Hz`** con caída rápida de ataque (`68 Hz → 49.8 Hz` en `18 ms`, sin clic digital artificial, cola exponencial `280 ms`).
     - **`snare` (`SD`):** Cuerpo Twin-T **`234.1 Hz`** (`140 ms`) + ruido blanco por **bandpass LC `12780 Hz` (`Q = 3.2`)** + HP `5500 Hz` (`0.35×`, decaimiento `160 ms`).
     - **`clave` (`CL`):** Resonador Twin-T **`1560.3 Hz`** (`65 ms`).
     - **`hatClosed` (`HH`):** Ruido avalancha por **LC `12780 Hz` (`Q = 3.2`)** + HP `5500 Hz`, decaimiento RC corto `15 nF` (`55 ms`).
     - **`hatOpen` (`CY`):** Mismo tanque LC `12780 Hz` con decaimiento dependiente del perfil: **`550 ms`** en `om84` (`.15 µF`) vs **`180 ms`** en `om27` (`.047 µF`).
     - Mantener `rim` y `conga` limpias para los 10 patrones OM-84 (Latin, Tango, March, etc.).
  3. **Invariantes protegidos:** NO alterar `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`, `EXP_RAMP_FLOOR = 0.0001`, los 10 patrones (incluido Waltz 3/4 de 12 pasos y Swing/Blues), `SYNCHRO START`, `AUTO-BASS`, ni la limpieza de voces en `onended`/`stop()`.
- **Criterios de aceptación:** `node --check js/audio/rhythmEngine.js`, todas las suites `tests/*.test.js` en código `0`; `@validator` `PASS`/`PASS_WITH_WARNINGS`.

#### Prompt para OpenCode (`T8.3`)
```text
Lee primero STATUS.md, AGENTS.md y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.3:

1. En `js/audio/rhythmEngine.js`, actualiza las voces de batería a los valores exactos de los esquemáticos OM-84 / OM-27 (`IC 4011UBP` Twin-T + tanque LC `47 mH / 3.3 nF` = `12.78 kHz`):
   - Añade `setCircuitProfile('om84'|'om27')` y `getCircuitProfile()`.
   - `kick`: Twin-T `68 -> 49.8 Hz` en 18 ms, cola `280 ms`.
   - `snare`: cuerpo Twin-T `234.1 Hz` (140 ms) + ruido filtrado por bandpass `12780 Hz` (`Q=3.2`) + HP `5500 Hz` (160 ms).
   - `clave`: Twin-T `1560.3 Hz` (65 ms).
   - `hatClosed`: ruido LC `12780 Hz` (`Q=3.2`) + HP `5500 Hz`, decaimiento `55 ms` (`15 nF`).
   - `hatOpen`: mismo tanque LC `12780 Hz` con decaimiento `550 ms` en `om84` (`.15 µF`) y `180 ms` en `om27` (`.047 µF`).
   - Conserva intactos `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`, `EXP_RAMP_FLOOR = 0.0001`, los 10 ritmos, Waltz 3/4, Swing/Blues, `SYNCHRO START`, `AUTO-BASS` y la limpieza en `onended`/`stop()`.
2. Añade cobertura para `setCircuitProfile` en `tests/dspContracts.test.js` o `tests/appContracts.test.js`.

Verifica con `node --check` y todas las suites `tests/*.test.js`. Pasa obligatoriamente por `@validator` y actualiza STATUS.md.
```

---

### Tarea `T8.4` — Integración `app.js`, Desduplicación `AUTO-BASS`, y Selectores `CIRCUIT (OM-84 / OM-27)` + `TUNE (440 / VINTAGE)` en UI

- **Archivos a modificar:** `index.html`, `css/styles.css`, `js/ui/omnichordUI.js`, `js/app.js`, `tests/appContracts.test.js`
- **Especificación exacta:**
  1. **`index.html`:**
     - Insertar `<script defer src="js/audio/circuitModels.js"></script>` inmediatamente antes de `js/audio/synthEngine.js`.
     - En `.studio-bar`, añadir dos grupos compactos junto a los controles existentes (sin tocar el chasis `OM-84` ni sus 2 temas `ivory`/`grey`):
       - `CIRCUIT`: botones `OM-84` (`data-param="circuitProfile" data-value="om84"`) y `OM-27` (`data-param="circuitProfile" data-value="om27"`).
       - `TUNE`: botones `440 Hz` (`data-param="vintageTuning" data-value="studio440"`) y `VINTAGE` (`data-param="vintageTuning" data-value="vintage"`).
  2. **`css/styles.css`:** Estilizar los dos selectores compactos coherentemente con `.mode-btn`/`.theme-btn`, garantizando cero desbordamiento horizontal de `1024px` a `4K`.
  3. **`js/ui/omnichordUI.js`:** Garantizar sincronización bidireccional `store <-> UI` para `circuitProfile` y `vintageTuning` (reutilizando el enlace genérico `[data-param][data-value]` y añadiendo atributo `data-circuit="om84|om27"` en `#om84-app` por si se desea mostrar una pista visual discreta en el control `VOICE 1/2` cuando está en `OM-27`, sin romper ninguna perilla).
  4. **`js/app.js`:**
     - Propagar `circuitProfile` y `vintageTuning` en `_applyAllParamsToAudio()` y `store.subscribeAll()` hacia `synthEngine.setCircuitProfile()`, `synthEngine.setVintageTuning()` y `rhythmEngine.setCircuitProfile()`.
     - **Desduplicación definitiva de `AUTO-BASS` (`66 Hz`):** implementar `_syncChordBassBus()` que llama `synth.setChordBassEnabled(Boolean(store.get('autoBass')) && !Boolean(store.get('rhythmPlaying')))` al arrancar audio, al cambiar `autoBass` y al iniciar/detener ritmo; **eliminar** cualquier llamada a `startSustainedBass()` / `stopSustainedBass()` que duplique el `C2` sobre el acorde sostenido.
     - Mantener `neuralStage` conectado aguas abajo (`neuralEnabled: false` por defecto, activable como coloración residual).
  5. Actualizar `tests/appContracts.test.js` verificando: (a) cambio en vivo `circuitProfile` y `vintageTuning` propagado a `synth` y `rhythm`, (b) `AUTO-BASS` ON sin ritmo llama `setChordBassEnabled(true)` y NO duplica `startSustainedBass()`, y al encender ritmo llama `setChordBassEnabled(false)`.
- **Criterios de aceptación:** `node --check` en todos los `.js`, todas las suites `tests/*.test.js` en código `0`; `@validator` `PASS`/`PASS_WITH_WARNINGS`.

#### Prompt para OpenCode (`T8.4`)
```text
Lee primero STATUS.md, AGENTS.md y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.4:

1. En `index.html`:
   - Añade `<script defer src="js/audio/circuitModels.js"></script>` antes de `js/audio/synthEngine.js`.
   - Añade en `.studio-bar` los selectores compactos `CIRCUIT` (`OM-84` / `OM-27`, `data-param="circuitProfile"`) y `TUNE` (`440 Hz` / `VINTAGE`, `data-param="vintageTuning"`). No cambies el nombre en chasis (`OM-84`) ni los 2 temas (`ivory`/`grey`).
2. En `css/styles.css`: ajusta el layout responsivo de `.studio-bar` para que ambos selectores queden limpios de 1024px a 3840px sin desbordes.
3. En `js/ui/omnichordUI.js`: asegura la sincronización bidireccional de `circuitProfile` y `vintageTuning` con `ParameterStore`.
4. En `js/app.js`:
   - Propaga `circuitProfile` y `vintageTuning` en `_applyAllParamsToAudio()` y `subscribeAll` hacia `synthEngine` y `rhythmEngine`.
   - Implementa `_syncChordBassBus()` usando `synth.setChordBassEnabled(autoBass && !rhythmPlaying)` y elimina las llamadas a `startSustainedBass()` sobre acordes sostenidos para que no se duplique el `66 Hz` ni haya conflictos al arrancar/parar el ritmo.
5. Añade pruebas de regresión en `tests/appContracts.test.js` para `circuitProfile`, `vintageTuning` y `_syncChordBassBus`.

Verifica con `node --check` y todas las suites `tests/*.test.js`. Pasa obligatoriamente por `@validator` y actualiza STATUS.md.
```

---

### Tarea `T8.5` — Sincronización de Modelos (`train_om84_neural.py`, `defaultModels.js`) y Actualización de `VST3_JUCE8_PORTING_GUIDE.md`

- **Archivos a modificar:** `training/train_om84_neural.py`, `assets/models/om84-harmonics.json`, `js/models/defaultModels.js`, `docs/VST3_JUCE8_PORTING_GUIDE.md`
- **Especificación exacta:**
  1. En `training/train_om84_neural.py`: actualizar `BRIGHT_CHORD_ORGAN` a onda cuadrada CMOS impar (`imag[k] = round(1/k, 6)` impar, `round(0.035/k, 6)` par, 32 coef., DC=0) y `chordFilterHz = 3200`, preservando `harpVoice1Zones` ya calibradas; regenerar `assets/models/om84-harmonics.json` y ejecutar `--sync-defaults` para mantener `js/models/defaultModels.js` 100% coherente.
  2. Documentar en `docs/VST3_JUCE8_PORTING_GUIDE.md`:
     - Los 2 nuevos parámetros aditivos de `APVTS` (`circuitProfile` y `vintageTuning` → 30 parámetros en total, tabla 1:1 actualizada).
     - Equivalencia directa de `js/audio/circuitModels.js` a C++ (`juce::dsp::IIR::Filter`, tabla `M083_DIVISORS`, resonador LC `4040 Q10`, batería Twin-T) y el rol residual de `RTNeural` (GRU como etapa de coloración de salida `TA7222AP`/parlante).
- **Criterios de aceptación:** `python -m py_compile training/train_om84_neural.py training/om84_circuit_prototype.py`, `python training/train_om84_neural.py --demo-self-test` (`PASS`), `node --check` y todas las suites `tests/*.test.js` en código `0`; `@validator` `PASS`/`PASS_WITH_WARNINGS`.

#### Prompt para OpenCode (`T8.5`)
```text
Lee primero STATUS.md, AGENTS.md y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.5:

1. En `training/train_om84_neural.py`:
   - Actualiza `BRIGHT_CHORD_ORGAN` (32 coeficientes, DC=0) a onda cuadrada CMOS impar (`real = 0`, `imag[k] = round(1.0/k, 6)` para `k` impar y `round(0.035/k, 6)` para `k` par) y `BRIGHT_VOICING_DEFAULTS["chordFilterHz"] = 3200`.
   - Actualiza `assets/models/om84-harmonics.json` preservando intactas `harpVoice1`, `harpVoice1Zones` y `autoBass`, y ejecuta `python training/train_om84_neural.py --sync-defaults` para regenerar `js/models/defaultModels.js`.
2. Actualiza `docs/VST3_JUCE8_PORTING_GUIDE.md` incorporando los 2 parámetros aditivos (`circuitProfile`, `vintageTuning` -> 30 parámetros APVTS en total), la correspondencia C++ de `js/audio/circuitModels.js` (filtros bilineales exactos, tabla `M083`, `4040 Q10` LC shimmer y batería Twin-T) y el rol residual de la etapa GRU (`RTNeural`) en la etapa de salida.

Verifica con `python -m py_compile`, `--demo-self-test`, `node --check` y todas las suites `tests/*.test.js`. Pasa obligatoriamente por `@validator` y actualiza STATUS.md.
```

---

### Tarea `T8.6` — QA Integral de Fase 8 (Regresión, `localhost` + `file://`, Estrés y Cierre)

- **Archivos a modificar:** `STATUS.md` (y solo correcciones mínimas si QA detecta algún defecto)
- **Verificaciones obligatorias:**
  1. `node --check` en **100%** de los archivos `.js` (`scripts/`, `js/`, `tests/`).
  2. Todas las suites Node (`theory`, `parameterStore`, `circuitModels`, `dspContracts`, `chordMemory`, `appContracts`) salen en código `0`.
  3. `python -m py_compile training/train_om84_neural.py training/om84_circuit_prototype.py` + `python training/train_om84_neural.py --demo-self-test` (`PASS`).
  4. Prueba funcional en Chrome headless (o verificación E2E) en **`http://localhost:8084` Y `file://`**:
     - `0` errores de consola en ambos modos; `circuitModels.js` cargado `200 OK`.
     - Cambio en vivo **`OM-84 ↔ OM-27`** y **`440 Hz ↔ VINTAGE`** con acorde sostenido + rasgueo + batería activa sin clics, sin notas colgadas y sin `NaN`.
     - Verificación de `AUTO-BASS` ON/OFF (con y sin ritmo): cero duplicación de `66 Hz`, bombeo limpio con ritmo, cero `C` fantasma al soltar sin `MEMORY`.
     - Verificación de combinaciones OM-84 (`C + Cm = Cdim`), modo cromático 12 notas en `SOLO NOTES`/`HARP ENV`, y `NEURAL ENGINE` OFF por defecto (activable sin errores).
  5. Auditoría final de `@validator (Kimi K3.1 Pro)` y cierre de Fase 8 (`DONE 100%`) en `STATUS.md`.

#### Prompt para OpenCode (`T8.6`)
```text
Lee primero STATUS.md, AGENTS.md y docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md.
Ejecuta únicamente la tarea atómica T8.6 (QA integral y cierre de Fase 8):

1. Ejecuta `node --check` en todos los archivos `.js` del proyecto (`scripts/`, `js/`, `tests/`).
2. Ejecuta todas las suites `node tests/*.test.js` y verifica salida `0` en cada una.
3. Ejecuta `python -m py_compile training/train_om84_neural.py training/om84_circuit_prototype.py` y `python training/train_om84_neural.py --demo-self-test`.
4. Ejecuta verificación E2E en `http://localhost:8084` y `file://` (cero errores de consola, cambio en vivo `circuitProfile` `om84`/`om27`, `vintageTuning` `studio440`/`vintage`, `AUTO-BASS` sin duplicación de `66 Hz`, combinaciones `C+Cm=Cdim`, rasgueo en `Voice 1`/`Voice 2`, batería Twin-T y `NEURAL ENGINE` OFF por defecto).
5. Invoca `@validator` para auditoría final de Fase 8 y actualiza `STATUS.md` cerrando la Fase 8 en `DONE` (100%) con el registro completo en el Session Log.
```
