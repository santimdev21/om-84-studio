# Fase 18 — Calibración de Autenticidad Sonora Real (OM-84 y OM-27)

> **Origen:** Auditoría acústica A/B post-Fase 17 frente a grabaciones reales de ambos instrumentos Suzuki:
> - **OM-84 (1984):** 55 muestras mono limpias (Dehli Musikk) en `training/samples/Omnichord om-84/` (`c/g-chord`, `bass`, `keyboard`, `sonicstrings/voice1-2`, `drums`).
> - **OM-27 (1981):** 355 muestras reales restauradas en `training/samples/Omnichord om-27/` (25 acordes `*-chord.wav`, 324 SonicStrings `0..11` y 6 bucles de ritmo analógico).
> **Objetivo:** Cerrar las brechas acústicas medidas (de `8–32 dB` a `1.0–2.5 dB` MAE) en acordes, master de banda completa (`14 kHz`), teclado `SOLO`, `AUTO-BASS` pasivo, `SonicStrings` (`V1/V2` + agudos de campana cristalina), batería Twin-T real para ambos perfiles y micro-residuo opcional `NEURAL` (desactivable).
> **Diseño anti-bucles:** Cada tarea `T18.x` contiene **lista blanca exacta de archivos**, **prohibiciones**, **constantes pre-verificadas en simulación Python**, **aserciones exactas a actualizar en tests** y **verificación única** (`node scripts/check.js`) para aprobar `@validator` en **1 ciclo**.

---

## 1. Reglas Operativas Específicas de Fase 18

1. **Orden recomendado:** ejecutar `T18.1` → `T18.2` → `T18.3` → `T18.4` → `T18.5` → `T18.6` → `T18.7`. (`T18.1` abre el techo maestro a `14 kHz` y estabiliza headroom; `T18.5` valida cuantitativamente todo el DSP contra WAVs reales; `T18.7` entrena el micro-residuo `NEURAL` sobre el motor ya calibrado).
2. **Alcance estricto por tarea:** no editar archivos fuera de `Archivos permitidos`. Las constantes y pruebas listadas en cada tarea ya fueron cruzadas contra las 15 suites de `tests/*.test.js` (incluida la prueba de headroom `tests/effectsChain.test.js`).
3. **Pre-Flight obligatorio antes de `@validator`:** ejecutar `node scripts/check.js` (y los comandos Python cuando aplique) y confirmar `exit 0` antes de invocar `@validator`.
4. **Invariantes protegidos (`AGENTS.md` §3):**
   - **PROHIBIDO** alterar IDs/rangos de `PARAM_SCHEMA` (43 IDs congelados para JUCE 8 APVTS; `neuralEnabled` sigue `false` por defecto y 100% desactivable).
   - **PROHIBIDO** alterar `OM84_ROOTS`, `EXP_RAMP_FLOOR = 0.0001`, `MAX_HARP_VOICES = 18`, `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, DC-blocker `20 Hz`, `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`.
   - **PROHIBIDO** tocar `js/ui/**`, `css/**`, `index.html` o introducir `AudioNode` en capas UI.
   - Mantener compatibilidad dual `http://localhost:8084` y `file://` (UMD sin `import/export` ES6) y bajo consumo CPU (4 hilos).

---

## 2. Mapa de Tareas Atómicas (`T18.1`–`T18.7`)

| Bloque | Tarea | Objetivo resumido | Resultado medido / objetivo |
| :--- | :--- | :--- | :--- |
| **A. Acordes y Master** | `T18.1` | 64 armónicos CMOS, OM-84 `C2=6.8 nF` + bajo acorde `C3` (Opción A), OM-27 `chLP=2500 Hz`, Master `14/14.5 kHz`, release `45 ms`, reloj coherente `VINTAGE` | OM-84 `MAE 1.49 dB` (`80 Hz–18 kHz`), OM-27 `MAE 0.96 dB` (`40 Hz–5.12 kHz`), headroom `< 0.9` |
| **B. Solo y Auto-Bass** | `T18.2` | Circuito `SOLO` dedicado (`evenRatio 0.28` + LP `1000/1500 Hz`) y `triggerBass()` por red pasiva real sin sweep sintético `1150→290 Hz` | Keyboard `C3..G5` `MAE 1.20 dB`, Auto-Bass `C2` `MAE < 2.0 dB` (-2 biquads/nota) |
| **C. SonicStrings** | `T18.3` | Topología 1-polo + 4-polos Butterworth (`2050/1750 Hz`) para agudos de campana pura, shimmer real `Q10` (`±3.8 dB`) en V1 y cierre dinámico VCA | OM-27 `C4..C7` `MAE 2.48 dB` (`C6 h2` error `0.0 dB`), `C7` campana pura en ambos perfiles |
| **D. Batería Twin-T** | `T18.4` | Calibración por perfil (`om84` / `om27`) de `BD`, `SD`, `HH`, `CY`, `CL` y apertura `_drumAir` a `16 kHz` | `BD 85.5/81.8 Hz`, `SD 40–46 ms`, `HH 12.2–12.4 kHz`, `CY 195/170 ms`, `CL 2048/1995 Hz` |
| **E. Regresión y Cierre** | `T18.5` | Suite de regresión espectral A/B `training/verify_authenticity.py` + verificación de balance/headroom final | Regresión A/B automática contra WAVs reales OM-84 y OM-27 |
| | `T18.6` | Borrado seguro no-WAV en `Omnichord om-27/` (`*.asd`, `.DS_Store`, `converter.py`) + sincronización `VST3_JUCE8_PORTING_GUIDE.md` y `STATUS.md` | Repositorio y guía C++/JUCE 8 100% sincronizados |
| **F. Neural Residual** | `T18.7` | Re-entrenamiento micro-residual `NEURAL` (GRU 8u, desactivable, `|mix| <= 0.25`) sobre salida DSP Fase 18 + sync `defaultModels.js` | Micro-color analógico opcional sin caída de fundamental (`< 2 dB`) |

---

## 3. Especificación Detallada de Tareas

---

### `T18.1` — Acordes OM-84/OM-27, Master de Banda Completa (`14 kHz`), 64 Armónicos y Reloj Coherente `VINTAGE`
- **Problema acústico:** Con 32 armónicos el OM-84 corta a cero por encima de `8.1 kHz` (`-134 dB` en `10.2–18 kHz` vs `-44.2 dB` real), y los polos maestros `3.62 kHz + 8.5 kHz` (OM-84) y `3.14 kHz` (OM-27) apagan tanto el brillo del OM-84 como los platillos/hi-hats de `12.3–12.9 kHz` (`-16` a `-20 dB`). Además, en `c-chord.wav`/`g-chord.wav` reales del OM-84 el sub-bajo `C2 (65 Hz)` está ausente (`-53.6 dB`) — solo suena la fundamental de acorde `C3`/`G2`, reservando la octava grave a `AUTO-BASS`. Por último, en `VINTAGE` cada oscilador del acorde recibía un `analogRand(3.2)` distinto, creando batimientos de chorus ajenos al divisor CMOS.
- **Archivos permitidos:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `tests/circuitModels.test.js`, `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/audio/rhythmEngine.js`, `js/app.js`, `js/ui/**`, `js/state/**`, `tests/effectsChain.test.js`.
- **Cambios exactos:**
  1. **`js/audio/circuitModels.js`:**
     - En `computeCmosSquareFourier(duty, harmonics)` y `computeDiodeGatedHarpFourier(evenRatio, harmonics)`: cambiar el default de `harmonics` de `32` a **`64`** (cuando no se pasa argumento o es `< 2`).
     - En `computePassiveChordCoeffs(profile, fs)`:
       - `om84`: cambiar `C2` de `22e-9` a **`6.8e-9`**, `makeupGain: 6.0` (equilibra el mayor paso de banda de `6.8 nF` y mantiene el headroom de `tests/effectsChain.test.js` en `line ≈ 0.76`, `speaker ≈ 0.85`, dentro de `(0.5, 0.9)`), `duty: 0.500`, `attackSec: 0.004`, `releaseSec: 0.045`.
       - `om27`: cambiar el par 4-polos Butterworth de `2780.0` Hz a **`2500.0` Hz** (`Q = 0.5412` y `1.3066`), `makeupGain: 4.6`, `duty: 0.5015`, `attackSec: 0.006`, `releaseSec: 0.045`.
     - En `computePassiveBassCoeffs(profile, fs)`:
       - `om84` (**Decisión #1 Opción A**): `subWeight: 0.0`, `rootWeight: 1.0` (fundamental `C3`/`G2` limpia en acorde igual que `c-chord.wav` y `g-chord.wav` reales; `AUTO-BASS` sigue tocando las octavas graves `F2..E3` / `C2`), `makeupGain: 10.6`, `attackSec: 0.009`, `releaseSec: 0.140`.
       - `om27`: mantener `subWeight: 0.5`, `rootWeight: 0.5`, `makeupGain: 14.5`, `attackSec: 0.006`, `releaseSec: 0.220` y las mismas etapas (`passiveBassNetworkCoeffs` + `onePoleLowpassCoeffs(850.0, fs)`).
     - En `computeMasterStageCoeffs(profile, fs)`:
       - `om84`: `stages: [onePoleHighpassCoeffs(18.0, fs), onePoleLowpassCoeffs(14000.0, fs)]`, `makeupGain: 1.0`, `warmthAmount: 0.036`, `noiseDb: -76.0`, `millerHz: 14000.0`, `extOutHpHz: 18.0`.
       - `om27`: `stages: [onePoleHighpassCoeffs(16.0, fs), onePoleHighpassCoeffs(1.0 / (TWO_PI * 120e3 * 10e-9), fs), onePoleLowpassCoeffs(14500.0, fs)]`, `makeupGain: 1.35`, `warmthAmount: 0.044`, `noiseDb: -76.0`, `millerHz: 14500.0`, `extOutHpHz: 1.0 / (TWO_PI * 120e3 * 10e-9)` (conserva el HPF `EXT OUTPUT 132.63 Hz` y deja intactos los platillos `12.3 kHz`).
  2. **`js/audio/synthEngine.js`:**
     - Añadir constante `var CHORD_RELEASE_SEC = 0.045;` y exportarla como `OmniSynthEngine.CHORD_RELEASE_SEC = CHORD_RELEASE_SEC;` (manteniendo `CHORD_CROSSFADE_SEC = 0.018` intacto para cambios rápidos entre acordes).
     - En `stopChord(fadeSec)`: usar `fadeSec === undefined ? CHORD_RELEASE_SEC : fadeSec` (mientras `setChord()` sigue usando `CHORD_CROSSFADE_SEC` para transiciones entre acordes y `panicAllNotesOff()` sigue usando `MUTE_FADE_SEC`).
     - En `_buildCmosWaves()` y `_buildPhaseBanks()`: construir `om84Chord`, `om27Chord`, `diodeGatedHarp` y `bass` con **`64` armónicos** (`computeCmosSquareFourier(..., 64)`, `computeDiodeGatedHarpFourier(0.82, 64)`).
     - En `_rebuildProfileChains()` sección `2. Bajo de acorde`: escalar la ganancia final de `_chordBassChainNodes` a `bsDef.makeupGain * (prof === 'om84' ? 0.75 : 0.42)` para igualar la proporción medida `C3` vs voces superiores del OM-84 (`MAE = 1.49 dB`) manteniendo el balance exacto de OM-27 (`MAE = 0.96 dB`).
     - En `_startChordVoices()`:
       - Solo empujar `{ midi: subBassMidi, gain: bsParams.subWeight, isBass: true }` si `bsParams.subWeight > 0` (ahorra 1 oscilador innecesario en OM-84 cuando `subWeight === 0` → en séptimas OM-84 suenan `3` puertas superiores + `1` bajo `rootMidi` = **`4` osciladores**; en OM-27 séptimas siguen sonando `4` superiores + `1` bleed + `2` bajo = **`7` osciladores**).
       - En modo `vintage`: usar el **mismo** `chordClockDrift` para todas las voces del acorde (`var voiceDetune = chordClockDrift;` sin `analogRand(3.2)` independiente por oscilador) para reproducir el reloj maestro divide-down coherente sin batimientos artificiales.
     - En `_updateVintageMasterCharacter()` y `reloadHarmonics()`: elevar el techo `vintage` de `outputHighCut` de `7200` a **`11500` Hz** para preservar el brillo de platillos `12 kHz` en modo `VINTAGE`.
  3. **Actualización exacta de pruebas (sin tocar `tests/effectsChain.test.js`, que debe pasar tal cual):**
     - `tests/circuitModels.test.js`:
       - En el test de respuestas espectrales (`~L123`): actualizar el rango del pico pasabanda OM-84 de `550..700` a **`900..1150` Hz** (pico real a `~1020 Hz` con `C2 = 6.8 nF`). Verificar que OM-27 sigue cayendo `> 25 dB` en `5 kHz` (`~28 dB`) y su bajo `65/131/655 Hz` sigue en rango.
       - En el test de `computeDiodeGatedHarpFourier()` sin argumentos (`~L163-167`): actualizar el default esperado de `32` a **`64`** (manteniendo la prueba explícita de `computeDiodeGatedHarpFourier(0.5, 16)` y pasando `32` donde se pruebe `32`).
       - Añadir aserción de `computePassiveBassCoeffs('om84', 48000).subWeight === 0` y `rootWeight === 1`, y `computeMasterStageCoeffs('om84', 48000).millerHz === 14000` / `'om27'` `14500`.
     - `tests/dspContracts.test.js`:
       - En el test de `PeriodicWave` (`~L349-350`): validar que `wave.real.length === 32 || wave.real.length === 64` (32 para `this.waves` del JSON y 64 para ondas CMOS/diode), comprobando que `_cmosWaves.om84Chord.real.length === 64`.
       - En el test T11.3 (`~L645-666`): verificar que `stopChord()` sin argumento usa `CHORD_RELEASE_SEC` (`0.045`), `SynthEngine.CHORD_CROSSFADE_SEC === 0.018`, y que séptima OM-84 genera **`4` osciladores** (`[48, 58, 60, 64]`, sin `55` ni sub-bajo `36`) mientras OM-27 sigue generando **`7` osciladores**.
       - En el test T17.9 (`~L892`): actualizar techo vintage de `7200` a **`11500` Hz**.
       - Añadir prueba de reloj coherente `VINTAGE` en acordes: todas las voces de `activeChord.oscillators` arrancan con exactamente el mismo `detune` inicial (`chordClockDrift`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` (incluido `tests/effectsChain.test.js` headroom `0.5 < peak < 0.9` en `om84`/`om27` × `line`/`speaker`).

---

### `T18.2` — Circuito Dedicado de `KEYBOARD` (`SOLO`) y `AUTO-BASS` Pasivo Real
- **Problema acústico:** `SOLO` comparte actualmente la onda cuadrada simétrica de acordes (`h2 ≈ -64 dB`, faltan `~48 dB` de armónicos pares presentes en `kbd-C3..G5.wav`) y su filtro deja `G5` demasiado agudo; `triggerBass()` emplea un filtro de sintetizador (`1150 → 290 Hz Q=1.6 + Peak 120 Hz +4.5 dB`) que suena `+8` a `+15.4 dB` más rasposo que `bass-C2/C3/F3.wav` real.
- **Archivos permitidos:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `tests/circuitModels.test.js`, `tests/dspContracts.test.js`, `tests/rhythmEngine.test.js`.
- **Prohibido tocar:** `js/audio/rhythmEngine.js`, `js/app.js`, `js/ui/**`, `js/state/**`.
- **Cambios exactos:**
  1. **`js/audio/circuitModels.js`:**
     - Añadir y exportar `computeSoloKeyboardCoeffs(profile, fs)`:
       - `om84`: `stages: [onePoleHighpassCoeffs(120.0, fs), onePoleLowpassCoeffs(1000.0, fs), onePoleLowpassCoeffs(1500.0, fs)]`, `evenRatio: 0.28`, `makeupGain: 1.55`, `attackSec: 0.004`, `releaseSec: 0.045` (pre-verificado: **`MAE = 1.20 dB`** en `kbd-C3, C4, C5, G5`).
       - `om27`: `stages: [onePoleHighpassCoeffs(120.0, fs), onePoleLowpassCoeffs(900.0, fs), onePoleLowpassCoeffs(1350.0, fs)]`, `evenRatio: 0.30`, `makeupGain: 1.55`, `attackSec: 0.005`, `releaseSec: 0.045`.
  2. **`js/audio/synthEngine.js`:**
     - Actualizar `SOLO_ATTACK_SEC = 0.004`, `SOLO_RELEASE_SEC = 0.045` (`tau ≈ 20 ms`), `BASS_ATTACK_SEC = 0.009` (`9 ms`). Mantener los exports estáticos `BASS_FILTER_START_HZ`, `BASS_FILTER_END_HZ`, `BASS_FILTER_DECAY_SEC`, `BASS_WARM_HZ` si se usan por compatibilidad legacy (o actualizar sus aserciones junto con `dspContracts.test.js` manteniendo API pública estable).
     - En `_buildCmosWaves()` y `_buildPhaseBanks()`:
       - Añadir `soloKeyboard` generado con `computeDiodeGatedHarpFourier(0.28, 64)` y su banco de 8 fases `this._phaseBanks.soloKeyboard` (reproduce `h2 = -15..-22 dB`, `h4 = -20..-38 dB` de `kbd-C3..G5.wav`).
       - En `_cmosWaves.bass`: usar `duty = 0.512` (64 armónicos) para generar el ligero 2.º armónico analógico (`h2 ≈ -31 dB`, acorde al `-35 → -24 dB` medido en `bass-C2.wav`).
     - En constructor y `_rebuildProfileChains()`:
       - Para `SOLO`: sustituir `computePassiveChordCoeffs` en `_soloChainNodes` por `CircuitModels.computeSoloKeyboardCoeffs(prof, sr)` (`soloInput -> soloMakeup -> ..._soloChainNodes -> soloBus`).
       - Para `AUTO-BASS`: crear `this.autoBassInput = createGain(audioCtx, 1);` y `this._autoBassChainNodes = [];` en constructor; en `_rebuildProfileChains()` desconectar y reconstruir `_autoBassChainNodes` con `CircuitModels.computePassiveBassCoeffs(prof, sr)` + ganancia `bsDef.makeupGain * 0.55` conectado `autoBassInput -> ..._autoBassChainNodes -> bassBus` (y desconectar ambos en `destroy()`).
     - En `noteOnSolo(midi, velocity)`: seleccionar `this._phaseBanks.soloKeyboard` / `this._cmosWaves.soloKeyboard` en lugar de `om84Chord`/`om27Chord`.
     - En `triggerBass(midi, durationSec, velocity, when)`:
       - Eliminar los biquads sintéticos por voz (`pluck` y `warm`). Conectar `osc -> env -> this.autoBassInput` (ahorra 2 `BiquadFilterNode` por golpe de bajo y usa la red pasiva real del perfil).
       - Mantener ataque `BASS_ATTACK_SEC` (`0.009 s`) y decaimiento exponencial natural a `EXP_RAMP_FLOOR` + cierre lineal en `0`, con limpieza `safeDisconnect([osc, env])` en `osc.onended` y soporte exacto de `when`.
  3. **Pruebas exactas a actualizar/añadir:**
     - `tests/circuitModels.test.js`: validar estabilidad a 44.1/48 kHz y etapas exactas de `computeSoloKeyboardCoeffs('om84'|'om27', fs)`.
     - `tests/dspContracts.test.js`:
       - Actualizar `SOLO_ATTACK_SEC` (`0.004`) y `SOLO_RELEASE_SEC` (`0.045`).
       - En test de `triggerBass` (`~L392`): verificar que `bass.pluck === undefined`, `bass.warm === undefined`, `bass.env` conecta a `engine.autoBassInput`, y `_autoBassChainNodes` conecta a `engine.bassBus` y se desconecta en `_rebuildProfileChains()`/`destroy()`.
       - En test de bancos de fase (`~L610`): verificar que `solo.osc.wave` usa `banks.soloKeyboard` (no `banks.om84Chord`) y que `_soloChainNodes` usa `computeSoloKeyboardCoeffs`.
     - `tests/rhythmEngine.test.js` (`~L309`): reemplazar `bass.pluck.frequency.events...` por la comprobación equivalente sobre `bass.osc.startCalls[0][0] === 5.25` y `bass.env.gain.events` con `t === 5.25` y conexión a `engine.autoBassInput`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; `SOLO` usa onda asimétrica y filtro propio; `triggerBass` usa la red pasiva compartida sin biquads sintéticos por nota.

---

### `T18.3` — SonicStrings Auténtico: Campana Cristalina (`C6/C7/C8`), Contraste Real `V1/V2`, Shimmer `4040 Q10` y Cierre VCA
- **Problema acústico:** En la red previa `LP 159/48 Hz -> HP 3386 Hz -> LP 650 Hz`, el HP cancelaba una pendiente entre `650 Hz` y `3.39 kHz`, dejando `C6/C7` `+10` a `+32 dB` demasiado estridentes tanto en OM-84 como en OM-27. Además, el shimmer `4040 Q10` en Voice 1 modulaba apenas `±0.5 dB` frente al `±3.5 a ±4.7 dB` @ `4.1–4.4 Hz` real, y faltaba el oscurecimiento suave durante el decay del VCA de diodo.
- **Archivos permitidos:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `tests/circuitModels.test.js`, `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/audio/rhythmEngine.js`, `js/app.js`, `js/ui/**`, `js/state/**`.
- **Cambios exactos:**
  1. **`js/audio/circuitModels.js`:**
     - Recalibrar **`computeHarpVoice1Coeffs(fs)`** (OM-84 Voice 1):
       - `stages`: `[onePoleHighpassCoeffs(54.2, fs), onePoleLowpassCoeffs(580.0, fs), butterworth2ndLowpassCoeffs(2050.0, 0.5412, fs), butterworth2ndLowpassCoeffs(2050.0, 1.3066, fs)]`.
       - `lcCenterHz: 1565.0`, `lcQ: 2.4`, `lcGainDb: 8.0`, `q10FreqDepthHz: 240.0`, `q10GainDepthDb: 3.8`, `makeupGain: 1.85`, `fcHighpassHz: 54.2`, `fcLowpassHz: 580.0`, `fcBellCutoffHz: 2050.0`.
     - Recalibrar **`computeHarpVoice2Coeffs(profile, fs)`**:
       - `om27`: `stages: [onePoleHighpassCoeffs(140.0, fs), onePoleLowpassCoeffs(650.0, fs), butterworth2ndLowpassCoeffs(1750.0, 0.5412, fs), butterworth2ndLowpassCoeffs(1750.0, 1.3066, fs)]`, `makeupGain: 2.15`, `fcHighpassHz: 140.0`, `fcLowpassHz: 650.0`, `fcBellCutoffHz: 1750.0` (**`MAE = 2.48 dB`** en `C4..C7` de `Omnichord om-27/c/c0..c9.wav`; `C6 h2 = -20.1 dB`, error `0.0 dB`).
       - `om84` (Voice 2): `stages: [onePoleHighpassCoeffs(54.2, fs), onePoleLowpassCoeffs(650.0, fs), butterworth2ndLowpassCoeffs(1750.0, 0.5412, fs), butterworth2ndLowpassCoeffs(1750.0, 1.3066, fs)]`, `makeupGain: 2.25`, `fcHighpassHz: 54.2`, `fcLowpassHz: 650.0`, `fcBellCutoffHz: 1750.0`.
     - Calibrar **`mapHarpSustainToTau(sustainSec)`**:
       - `norm = clamp((s - 0.2) / (4.5 - 0.2), 0, 1);`
       - `return 0.16 + Math.pow(norm, 1.2) * 1.09;` → `0.2 s` → `0.16 s`, `1.8 s` → `~0.49 s` (~`1.95 s` de cola natural = `c0..c11` OM-27 y `50–100%` OM-84), `4.5 s` → `1.25 s` (cola extendida Studio).
  2. **`js/audio/synthEngine.js`:**
     - **Shimmer real `4040 Q10` (solo Voice 1 OM-84):**
       - Añadir `this._q10GainDepth = createGain(audioCtx, 3.8);`, conectar `this._q10Lp -> this._q10GainDepth -> this.harpLcShaper.gain` (dentro de `try/catch` igual que `this._q10Depth -> this.harpLcShaper.frequency`, y desconectarlo en `destroy()`).
       - En `_rebuildProfileChains()`:
         - Actualizar la cadena V1 para usar las 4 etapas de `computeHarpVoice1Coeffs(sr)`: `harpVoice1Input -> harpV1Hp -> harpLcShaper -> harpV1Lp -> harpV1Bell1 -> harpV1Bell2 -> harpV1Makeup -> harpBus` (almacenando las 5 etapas en `_harpV1ChainNodes`).
         - Fijar `_q10Depth.gain.value = prof === 'om27' ? 0 : hv1Def.q10FreqDepthHz` (`240`) y `_q10GainDepth.gain.value = prof === 'om27' ? 0 : hv1Def.q10GainDepthDb` (`3.8`).
         - Reconstruir `_harpV2ChainNodes` con las 4 etapas de `computeHarpVoice2Coeffs(prof, sr)` + ganancia `hv2Def.makeupGain` (`5` nodos en total → `harpBus`).
     - **Oscurecimiento dinámico del VCA de diodo en `triggerHarpNote()`:**
       - Crear un filtro ligero `vcaLp = createFilter(ctx, 'lowpass', startCut, 0.707)` por voz activa (o uno compartido para ambos env de la misma voz antes de split, o 1 por voz si solo hay 1 osc activo — usar `vcaLp1` si `osc1` existe y `vcaLp2` si `osc2` existe, con `startCut = clamp(freq * 7.5, 1600, 12000)` cayendo exponencialmente a `endCut = clamp(freq * 3.0, 900, 5500)` en `now + tauDecay * 0.75`).
       - Garantizar que **nunca** se pasa `0` ni negativo a `exponentialRampToValueAtTime` y que `vcaLp1`/`vcaLp2` se desconectan siempre en `handleOscEnded`.
     - **Curva natural de nivel por octava:**
       - Cambiar el exponente de compensación `rComp = Math.pow(rawR, 0.25)` y ajustar `highSoften = midi > 86 ? Math.max(0.55, 1.0 - (midi - 86) * 0.025) : 1.0` (el 4-polos `1750/2050 Hz` ya genera el rolloff natural de octavas `C5 → C8`).
  3. **Pruebas exactas a actualizar/añadir:**
     - `tests/circuitModels.test.js`: actualizar el test T11.2 (`~L180-206`) a las nuevas 4 etapas (`HP`, `LP`, `Butter2 a`, `Butter2 b`), `lcQ = 2.4`, `lcGainDb = 8.0`, `makeupGain` (`1.85`, `2.15`, `2.25`), y validar atenuación extra `> 20 dB` a `4186 Hz` (`C7 h2`) frente a `2093 Hz` (`C7 f0`).
     - `tests/dspContracts.test.js`: actualizar el test T11.2 (`~L485-570`) y T17.9 (`~L855-885`) con los nuevos parámetros de V1/V2 (`_harpV1ChainNodes.length === 5`, `_harpV2ChainNodes.length === 5`, `_q10Depth = 240/0`, `_q10GainDepth = 3.8/0`, `Math.pow(..., 0.25)`), y añadir prueba de desconexión de `vcaLp1`/`vcaLp2` en `onended` y de `_q10GainDepth` en `destroy()`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; cero fugas de nodos por voz; V1 OM-84 modula LC en frecuencia + ganancia y OM-27 tiene modulación `0`.

---

### `T18.4` — Calibración Forense de Batería Twin-T (`rhythmEngine.js`) para OM-84 y OM-27
- **Problema acústico:** En los samples reales de ambos hardware (golpes solos OM-84 + 6 ritmos OM-27 segmentados), `BD` suena a `82–86 Hz` constante (`decay ~125–135 ms`, no `49.8 Hz / 270 ms`), `SD` dura `40–46 ms` a `247–266 Hz` (no `135–165 ms`), `CL` suena a `1995–2048 Hz` (`~38–40 ms`, no `1560.3 Hz / 65 ms`), `CY` OM-84 dura `190 ms` (no `550 ms`), y `_drumAir = 11.2 kHz` recorta el tanque avalancha real de `12.2–12.9 kHz`.
- **Archivos permitidos:** `js/audio/rhythmEngine.js`, `tests/rhythmEngine.test.js`.
- **Prohibido tocar:** `js/audio/synthEngine.js`, `js/audio/circuitModels.js`, `js/app.js`, `js/ui/**`.
- **Cambios exactos:**
  1. **`js/audio/rhythmEngine.js`:**
     - Abrir `this._drumAir` de `11200` a **`16000` Hz** (`Q = 0.65`) y suavizar `createAnalogDrumCurve(1.45, 1024)` (en vez de `1.85`) para no aplastar el brillo `12.2–12.9 kHz`.
     - Definir y exportar tabla congelada `DRUM_SPECS` con dos perfiles exactos (`om84` y `om27`):
       ```js
       var DRUM_SPECS = Object.freeze({
         om84: Object.freeze({
           kickStartHz: 88.0, kickEndHz: 85.5, kickSweepSec: 0.008, kickDecaySec: 0.135,
           kickClickStartHz: 165.0, kickClickEndHz: 92.0, kickClickDecaySec: 0.007, kickClickPeak: 0.16,
           snareStartHz: 276.0, snareEndHz: 266.0, snareSweepSec: 0.006, snareBodyDecaySec: 0.042,
           snareNoiseBpHz: 12900.0, snareNoiseBpQ: 3.2, snareNoiseHpHz: 7500.0, snareHissGain: 0.18, snareNoiseDecaySec: 0.046,
           hatClosedBpHz: 12370.0, hatClosedBpQ: 3.6, hatClosedDecaySec: 0.036,
           hatOpenBpHz: 12550.0, hatOpenBpQ: 3.2, hatOpenDecaySec: 0.195,
           hatHpHz: 7800.0, hatHissGain: 0.18,
           claveStartHz: 2090.0, claveEndHz: 2048.0, claveDecaySec: 0.040, claveTickHz: 13200.0, claveTickPeak: 0.08,
         }),
         om27: Object.freeze({
           kickStartHz: 84.0, kickEndHz: 81.8, kickSweepSec: 0.008, kickDecaySec: 0.125,
           kickClickStartHz: 155.0, kickClickEndHz: 88.0, kickClickDecaySec: 0.007, kickClickPeak: 0.15,
           snareStartHz: 256.0, snareEndHz: 247.0, snareSweepSec: 0.006, snareBodyDecaySec: 0.040,
           snareNoiseBpHz: 12150.0, snareNoiseBpQ: 3.0, snareNoiseHpHz: 7200.0, snareHissGain: 0.20, snareNoiseDecaySec: 0.044,
           hatClosedBpHz: 12200.0, hatClosedBpQ: 3.4, hatClosedDecaySec: 0.042,
           hatOpenBpHz: 12300.0, hatOpenBpQ: 3.2, hatOpenDecaySec: 0.170,
           hatHpHz: 7600.0, hatHissGain: 0.18,
           claveStartHz: 2030.0, claveEndHz: 1995.0, claveDecaySec: 0.038, claveTickHz: 12500.0, claveTickPeak: 0.07,
         }),
       });
       ```
     - Actualizar `_triggerKick`, `_triggerSnare`, `_triggerHat` y `_triggerClave` para leer `DRUM_SPECS[this._circuitProfile]`, preservando **un solo `BufferSource`** en snare y hi-hat (`T17.8`), un micro-tick `BufferSource` de `0.015 s` con `start(time, offset, duration)` y registro/desconexión completa en `_triggerClave`, y `EXP_RAMP_FLOOR` en todas las envolventes.
     - Exponer `RhythmEngine.DRUM_SPECS = DRUM_SPECS;`.
  2. **`tests/rhythmEngine.test.js`:**
     - Añadir pruebas que validen `RhythmEngine.DRUM_SPECS` (`om84` y `om27`), `_drumAir.frequency.value === 16000`, frecuencias reales en `_triggerKick` (`~85.5`/`81.8 Hz`), `_triggerSnare` (`~266`/`247 Hz`, `12900`/`12150 Hz`, 1 solo `BufferSource`), `_triggerHat` (open `195`/`170 ms`, 1 solo `BufferSource`), y `_triggerClave` (`~2048`/`1995 Hz` + limpieza en `onended`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0`; todos los invariantes de `LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1`, 10 patrones y limpieza se preservan intactos.

---

### `T18.5` — Regresión Espectral A/B Automatizada (`training/verify_authenticity.py`) y Verificación de Headroom Final
- **Objetivo:** Crear un verificador permanente en Python 3 + `numpy` puro que evalúe los coeficientes reales de `js/audio/circuitModels.js` y `js/audio/rhythmEngine.js` frente a los WAVs locales de OM-84 y OM-27 (o solo contratos si faltan samples en un clon limpio), y confirmar el balance global de buses y headroom (`< 0.9` en `LINE` y `SPEAKER`).
- **Archivos permitidos:** `training/verify_authenticity.py` [NEW], `js/audio/synthEngine.js` (solo si el balance/headroom requiriera un micro-ajuste fino de ganancia), `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/ui/**`, `js/state/**`, `js/app.js`, `assets/models/*.json`.
- **Cambios exactos:**
  1. Crear `training/verify_authenticity.py` (Python 3 + `numpy` puro, solo lectura):
     - Extrae por `node -e` los coeficientes vivos de `circuitModels.js` (`om84` @ 48 kHz y `om27` @ 44.1 kHz) y `DRUM_SPECS` de `rhythmEngine.js`.
     - Verifica siempre (con o sin samples locales):
       - Estabilidad de todos los filtros IIR (polos dentro del círculo unitario).
       - `DRUM_SPECS`: `BD ∈ [80, 90] Hz`, `SD ∈ [240, 280] Hz`, `CL ∈ [1950, 2100] Hz`, `CY ∈ [140, 220] ms`, `HH ∈ [28, 55] ms`.
       - Campana pura en agudos SonicStrings: atenuación `h2(C7)` `< -28 dB` respecto a `f0(C7)` en OM-84 V1, OM-84 V2 y OM-27.
     - Cuando existen `training/samples/Omnichord om-84/` y/o `training/samples/Omnichord om-27/`, ejecuta las comparaciones A/B y exige:
       - OM-84 acorde `C` (`80 Hz – 18 kHz`): `MAE <= 3.0 dB`.
       - OM-27 acorde `C` (`40 Hz – 5.12 kHz`): `MAE <= 2.5 dB`.
       - OM-84 Keyboard `SOLO` (`C3, C4, C5, G5`, `h2..h5`): `MAE <= 2.5 dB`.
       - OM-84 Auto-Bass `C2` (`h3, h5, h7, h9`): `MAE <= 2.5 dB`.
       - OM-27 SonicStrings (`C4, C5, C6, C7`, `h2..h4`): `MAE <= 3.5 dB`.
     - Sale con código `0` solo si todas las comprobaciones activas pasan; imprime tabla resumen clara `PASS/FAIL`.
  2. Si alguna métrica de `verify_authenticity.py` o balance de buses detecta desvío, ajustar únicamente constantes de ganancia en `synthEngine.js` sin violar `tests/effectsChain.test.js` (`0.5 < peak < 0.9`).
- **Verificación:**
  ```powershell
  python -B -m py_compile training/verify_authenticity.py
  python -B training/verify_authenticity.py
  node scripts/check.js
  ```
- **DoD:** `py_compile`, `verify_authenticity.py` y `node scripts/check.js` salen todos en `0`.

---

### `T18.6` — Limpieza Segura de `Omnichord om-27/` y Sincronización Documental VST3/STATUS
- **Archivos permitidos:** `docs/VST3_JUCE8_PORTING_GUIDE.md`, `STATUS.md`.
- **Borrado seguro permitido (Decisión #3):** `training/samples/Omnichord om-27/**/*.asd`, `training/samples/Omnichord om-27/**/.DS_Store`, `training/samples/Omnichord om-27/converter.py`.
- **Prohibido tocar:** `training/samples/**/*.wav`, `js/**`, `css/**`, `index.html`, `assets/**`.
- **Cambios exactos:**
  1. Eliminar únicamente `*.asd`, `.DS_Store` y `converter.py` dentro de `training/samples/Omnichord om-27/` verificando que la cuenta de `.wav` sigue siendo exactamente **`355`**.
  2. Añadir una adenda breve en `docs/VST3_JUCE8_PORTING_GUIDE.md` documentando los coeficientes DSP de Fase 18 (`64` armónicos, `C2 = 6.8 nF`, `chLP = 2500 Hz`, Master `14/14.5 kHz`, `SOLO` dedicado `1000/1500 Hz`, SonicStrings `4-polos 2050/1750 Hz`, `DRUM_SPECS`), confirmando que los **43 IDs** de `PARAM_SCHEMA`/`APVTS` no cambiaron.
  3. Actualizar `STATUS.md` (manteniendo `< 15 KB`).
- **Verificación:**
  ```powershell
  (Get-ChildItem -Path 'training\samples\Omnichord om-27' -Recurse -Filter '*.wav').Count
  (Get-ChildItem -Path 'training\samples\Omnichord om-27' -Recurse -Filter '*.asd').Count
  node scripts/check.js
  ```
- **DoD:** exactamente `355` `.wav` intactos, `0` `.asd`, `converter.py` eliminado, `STATUS.md < 15 KB` y `node scripts/check.js` en `0`.

---

### `T18.7` — Recalibración Micro-Residual de `NEURAL` (GRU 8u Desactivable) sobre Salida DSP Fase 18
- **Objetivo (Decisión #2):** Actualizar `training/train_om84_neural.py` para entrenar la GRU residual de 8 unidades como un **micro-residuo analógico suave** (`|mix| <= 0.25`, desactivable en UI mediante `neuralEnabled`, que sigue `false` por defecto) sobre los samples limpios de `Omnichord om-84/` y `Omnichord om-27/`, exportar `assets/models/om84-neural-weights.json` y sincronizar `js/models/defaultModels.js`.
- **Archivos permitidos:** `training/train_om84_neural.py`, `assets/models/om84-neural-weights.json`, `js/models/defaultModels.js`, `tests/neuralWorklet.test.js`, `STATUS.md`.
- **Prohibido tocar:** `js/audio/worklets/neural-stage-worklet.js` (invariantes `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, `MIX_SCALE_MAX = 0.25` intactos), `js/audio/synthEngine.js`, `js/state/parameterStore.js`, `assets/models/om84-harmonics.json`.
- **Cambios exactos:**
  1. **`training/train_om84_neural.py`:**
     - En `classify_sample()`:
       - Ignorar explícitamente subcarpetas `_raw` y `drums` (junto con `rhythm`), para no contaminar el entrenamiento con pistas sin cortar ni percusión.
       - Reconocer `keyboard` y prefijo `kbd` como `soloKeyboard` (sin romper los prefijos existentes ni el formato OM-27 `<acorde>-chord.wav` / `<acorde>0..11.wav`).
     - En `build_pair_from_real_sample()`:
       - Construir `clean` como la **reconstrucción armónica lineal estacionaria** (`k = 1..31` sobre la fundamental detectada `f0`, alineada en amplitud y fase al clip real `target`) en lugar de una sola sinusoide fundamental — así la GRU aprende únicamente el **micro-residuo no lineal real** (saturación suave, micro-asimetría, calidez transitoria) y no intenta inventar armónicos ni invertir la fundamental.
     - En `train_neural()` / `params_to_weights()`:
       - Acotar `params["mix"]` dentro de **`[-0.25, 0.25]`** (coherente 1:1 con `MIX_SCALE_MAX = 0.25` de `neural-stage-worklet.js`) y fijar `postGain = 1.0`, manteniendo `max_spectral_radius < 0.85` (`TRAINING_SPECTRAL_LIMIT = 0.84`).
  2. Ejecutar el entrenamiento y sincronización (sin modificar `om84-harmonics.json`):
     ```powershell
     python -B training/train_om84_neural.py --train-neural --sync-defaults --epochs 20
     ```
  3. Verificar con `tests/neuralWorklet.test.js` y `node scripts/check.js`:
     - `DEFAULT_NEURAL_WEIGHTS` coincide exactamente con `assets/models/om84-neural-weights.json`.
     - Radio espectral `< 0.85`, `Math.abs(rawWeights.mix) <= 0.25`.
     - `drive 0..1` mantiene la fundamental dentro de `-2.5 .. +1.0 dB` y la paridad fallback vs worklet dentro de `±2.0 dB`.
     - Cero `NaN`/`Infinity`, rampa anti-clic `enabled 0 ↔ 1` (~10 ms) intacta y `neuralEnabled` sigue `false` por defecto.
  4. Cerrar Fase 18 en `STATUS.md` (`100% DONE`).
- **Verificación:**
  ```powershell
  python -B -m py_compile training/train_om84_neural.py
  python -B training/train_om84_neural.py --demo-self-test
  python -B training/verify_authenticity.py
  node scripts/check.js
  ```
- **DoD:** Todos los comandos salen en `0`; `om84-neural-weights.json` tiene `|mix| <= 0.25`, radio espectral `< 0.85` y `neuralEnabled` permanece desactivable (`false` por defecto).
