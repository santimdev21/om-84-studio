# Fase 19 — Física Real y Textura Eléctrica de `SonicStrings` (`OM-84` y `OM-27`)

> **Origen:** Auditoría forense profunda y calibración auditiva A/B (`V1`–`V12`) post-Fase 18 frente a las grabaciones reales de ambos instrumentos:
> - **OM-84 (1984):** 55 muestras mono limpias (`training/samples/Omnichord om-84/sonicstrings/voice1-100`, `voice2-100`), aislando el empalme interno de `215 ms` (`C4`) / `430 ms` (`C5`) del sampler *Dehli Musikk* para extraer la física pura del hardware de 1984.
> - **OM-27 (1981):** 355 muestras reales de hardware (`training/samples/Omnichord om-27/c/c0..c11.wav`, `c-chord.wav`, etc.).
>
> **Objetivo:** Reemplazar los filtros genéricos y el wah exagerado en fase del hotfix post-Fase 18 por la **física real medida del circuito `SonicStrings`** en ambos hardware:
> 1. **Envolvente cóncava de diodo/BJT con rodilla suave (`soft-knee V_cap - V_be`)** vía 9 segmentos `linearRampToValueAtTime` (cero `setValueCurveAtTime`, 100% seguro en `VoicePool`, `file://` y mocks Node), devolviendo el cuerpo cantante (`-2.5 dB @ 250 ms`) y la caída exacta (`-23/-25 dB @ 1.5 s` en OM-84, cola larga cristalina en OM-27).
> 2. **Esquemáticos reales restaurados ÚNICAMENTE en los buses de arpa** (dejando Master `14/14.5 kHz`, Acordes OM-84/OM-27 `MAE 1.13 dB`, Keyboard `SOLO`, `AUTO-BASS`, Drums y `NEURAL` intactos).
> 3. **Conmutación trapezoidal `4040 Q10` (`4.09 Hz`, 1-polo `12 Hz`) + basculación anti-fase (`0°/180°`) + `AllPass` suave exclusivamente en `OM-84 Voice 1`** (restaura el shimmer líquido eléctrico sin wah nasal y recupera `3.7 dB` de modulación en `C6`; `OM-84 Voice 2` y `OM-27` quedan puros como en el hardware original).
> 4. **Simetrización de diodo por registro (`OM-27` 3 zonas `ev = 0.92 / 0.68 / 0.44`) + textura eléctrica compuertada** (soplo emergente de preamplificador `-40.0 dB` OM-84 `HP 180 → 2-polos LP 4400 Hz` con rampa de entrada `35 ms` sin clic y `-46.5 dB` OM-27 `HP 180 → LP 8500 Hz`; golpe grave RC `105/175 Hz` sin clic agudo; diafonía `-47.5 dB` + IMD `547 Hz` en cuerdas altas `OM-27`; e interruptor dedicado **`HUM 60Hz`** como parámetro aditivo #44 `mainsHumEnabled`, `default: false`).
>
> **Diseño anti-bucles:** Cada tarea `T19.1`–`T19.4` deja **`node scripts/check.js` en `exit 0` (`15/15` suites)** al finalizar, incluye lista blanca exacta de archivos, prohibiciones, constantes Parseval pre-calculadas y líneas exactas de pruebas a actualizar para aprobar `@validator` en **1 ciclo**.

---

## 1. Reglas Operativas Específicas de Fase 19

1. **Orden obligatorio:** ejecutar estrictamente `T19.1` → `T19.2` → `T19.3` → `T19.4`.
   - `T19.1` es 100% aditiva (`PARAM_SCHEMA` #44 + helpers puros en `circuitModels.js`) y deja `check.js` verde.
   - `T19.2` actualiza juntas las funciones `computeHarpVoice1Coeffs` / `computeHarpVoice2Coeffs` (`circuitModels.js`) y su cableado en `synthEngine.js` para evitar desfase de contratos entre tareas.
   - `T19.3` agrega la textura eléctrica compuertada y el interruptor UI `HUM 60Hz` (`index.html` + `omnichordUI.js` + `app.js` + `synthEngine.js`).
   - `T19.4` actualiza `training/verify_authenticity.py`, `docs/VST3_JUCE8_PORTING_GUIDE.md` y cierra Fase 19 en `STATUS.md`.
2. **Alcance estricto por tarea:** no editar archivos fuera de `Archivos permitidos`.
3. **Pre-Flight obligatorio antes de `@validator`:** ejecutar `node scripts/check.js` (y comandos Python en `T19.4`) y confirmar `exit 0`.
4. **Invariantes protegidos (`AGENTS.md` §3 y §4):**
   - **PROHIBIDO** renombrar o alterar cualquiera de los 43 IDs previos de `PARAM_SCHEMA` (solo se añade el #44 aditivo `mainsHumEnabled: { type: 'boolean', default: false }`).
   - **PROHIBIDO** tocar Acordes OM-84/OM-27 (`computePassiveChordCoeffs`), Bajo (`computePassiveBassCoeffs`), Keyboard (`computeSoloKeyboardCoeffs`), Master (`computeMasterStageCoeffs` `14/14.5 kHz`), `rhythmEngine.js` o `neural-stage-worklet.js`.
   - **PROHIBIDO** usar `setValueCurveAtTime` en Web Audio (incompatibilidad de cancelación con `VoicePool` y mocks); usar únicamente rampas `linearRampToValueAtTime` y `exponentialRampToValueAtTime` con `EXP_RAMP_FLOOR = 0.0001`.
   - **PROHIBIDO** instanciar o manipular `AudioNode` en `js/ui/*` o `index.html` (`noAudioNodeInUI` debe pasar en `0`).
   - Preservar `OM84_ROOTS`, `MAX_HARP_VOICES = 18`, compatibilidad dual `http://localhost:8084` y `file://` (UMD sin ES6 `import/export`), headroom `0.5 < peak < 0.9` en `tests/effectsChain.test.js`, y desconexión completa en `onended` / `panicAllNotesOff()` / `destroy()`.

---

## 2. Mapa de Tareas Atómicas (`T19.1`–`T19.4`)

| Bloque | Tarea | Objetivo resumido | Resultado medido / objetivo |
| :--- | :--- | :--- | :--- |
| **A. Contratos Aditivos** | `T19.1` | Parámetro #44 `mainsHumEnabled` (`default: false`) en `PARAM_SCHEMA` + `computeDiodeEnvelopePoints` + `HARP_ELECTRIC_SPECS` en `circuitModels.js` | 44 IDs `APVTS` congelados; envolvente `soft-knee V_cap - V_be` verificada (`< 0.35 dB` error) |
| **B. Física de Filtros y Envolvente** | `T19.2` | Restaurar esquemáticos reales en buses de arpa (`V1` trapezoidal antifase `LowShelf 1050` + `LC 1650` + `AllPass 920`; `V2`/`OM-27` puros + 3 zonas diodo + `makeupGain 2.80/323/61`) + envolvente cóncava + cierre tardío `OM-27` | OM-27 `MAE 0.63 dB` (`C4`) / `0.49 dB` (`C7`), OM-84 V2 `MAE 1.15 dB` (pre-empalme), OM-84 V1 `C6` wah `3.7 dB` sin wah nasal |
| **C. Textura Eléctrica + `HUM 60Hz`** | `T19.3` | Soplo emergente de preamplificador (`HP 180 → 2-polos LP 4400 Hz` `-40 dB` OM-84 con rampa `35 ms`; `HP 180 → LP 8500 Hz` `-46.5 dB` OM-27), golpe RC grave `105/175 Hz`, diafonía + IMD `547 Hz` en `OM-27 C7`, y botón `HUM 60Hz` en `SETUP` | Textura eléctrica real compuertada (silencio absoluto en reposo) + control `HUM 60Hz` VST3-ready |
| **D. Regresión A/B y Cierre** | `T19.4` | Actualizar `training/verify_authenticity.py` (bandas reales `C7 h2`, A/B OM-84 V1/V2 + OM-27 + contrato antifase Q10), `docs/VST3_JUCE8_PORTING_GUIDE.md` y cerrar Fase 19 en `STATUS.md` | `verify_authenticity.py` 100% PASS + `node scripts/check.js` 15/15 PASS + docs sincronizados |

---

## 3. Especificación Detallada de Tareas

---

### `T19.1` — Parámetro #44 `mainsHumEnabled` y Helpers Puros de Envolvente/Textura (`circuitModels.js` + `parameterStore.js`)

- **Objetivo:** Introducir de forma 100% aditiva el parámetro `mainsHumEnabled` (`default: false`) para el zumbido de red `60 Hz` desactivable y las funciones puras deterministas que consumirá `synthEngine.js` en `T19.2`/`T19.3`, sin alterar aún el comportamiento existente de los buses de arpa.
- **Archivos permitidos:** `js/state/parameterStore.js`, `js/audio/circuitModels.js`, `tests/parameterStore.test.js`, `tests/blenderHardwareUI.test.js`, `tests/circuitModels.test.js`.
- **Prohibido tocar:** `js/audio/synthEngine.js`, `js/audio/rhythmEngine.js`, `js/app.js`, `js/ui/**`, `index.html`, `tests/dspContracts.test.js`, `tests/effectsChain.test.js`.
- **Cambios exactos:**
  1. **`js/state/parameterStore.js`:**
     - Añadir al final de `PARAM_SCHEMA` (parámetro aditivo #44, sin tocar ninguno de los 43 IDs existentes):
       ```js
       // --- Textura eléctrica opcional de red 60 Hz (Fase 19 aditivo, T19.1) ---
       mainsHumEnabled:   { type: 'boolean', default: false },
       ```
  2. **`js/audio/circuitModels.js`:**
     - Añadir constante congelada `HARP_ELECTRIC_SPECS`:
       ```js
       var HARP_ELECTRIC_SPECS = Object.freeze({
         om84: Object.freeze({
           hissLevelDb: -40.0,
           hissHpHz: 180.0,
           hissLpHz: 4400.0,
           hissLpOrder: 2,
           hissAttackSec: 0.035,
           hissTailTauSec: 1.55,
           thumpFreq1Hz: 105.0,
           thumpFreq2Hz: 175.0,
           thumpFreq2Weight: 0.35,
           thumpRiseSec: 0.004,
           thumpDecaySec: 0.010,
           thumpLevelDb: -20.5,
           crosstalkLevelDb: -120.0,
           imdMinMidi: 128,
           imdLevelDb: -120.0,
           humLevelDb: -48.0,
           vth: 0.16,
           knee: 0.07,
           tauMult: 1.58,
         }),
         om27: Object.freeze({
           hissLevelDb: -46.5,
           hissHpHz: 180.0,
           hissLpHz: 8500.0,
           hissLpOrder: 1,
           hissAttackSec: 0.035,
           hissTailTauSec: 4.0,
           thumpFreq1Hz: 105.0,
           thumpFreq2Hz: 175.0,
           thumpFreq2Weight: 0.35,
           thumpRiseSec: 0.004,
           thumpDecaySec: 0.010,
           thumpLevelDb: -20.5,
           crosstalkLevelDb: -47.5,
           imdMinMidi: 82,
           imdLevelDb: -27.5,
           humLevelDb: -48.0,
           vth: 0.15,
           knee: 0.06,
           tauMult: 2.88,
         }),
       });
       ```
     - Añadir y exportar función pura `computeDiodeEnvelopePoints(tauCap, vth, knee)`:
       - Normaliza entradas finitas (`tau = clamp(tauCap, 0.08, 6.0)`, `v = clamp(vth, 0.02, 0.5)`, `kn = clamp(knee, 0.01, 0.3)`).
       - Calcula `tKnee = tau * Math.log((1.0 + v) / v)` y `norm = 0.5 * (1.0 + Math.sqrt(1.0 + kn * kn))`.
       - Evalúa los 9 puntos normalizados `fracs = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0, 1.22, 1.48]`:
         - `td = f * tKnee`, `raw = (1.0 + v) * Math.exp(-td / tau) - v`.
         - `val = (0.5 * (raw + Math.sqrt(raw * raw + kn * kn))) / norm`.
         - Si `f > 1.0`, multiplica `val *= Math.exp(-(f - 1.0) * 3.8)` (cola subumbral suave sin corte brusco).
         - Acota `gain = Math.max(0.0001, Math.min(1.0, val))`.
       - Devuelve `{ points: [{ timeSec, gain }, ...], tKneeSec: tKnee, tEndSec: 1.48 * tKnee }`.
     - Añadir y exportar `getHarpElectricSpec(profile)` que devuelve `HARP_ELECTRIC_SPECS[normalizeProfile(profile)]`.
     - Mantener **intactas** en esta tarea `computeHarpVoice1Coeffs` y `computeHarpVoice2Coeffs` (se actualizan en `T19.2` junto con `synthEngine.js`).
  3. **Actualización exacta de pruebas:**
     - `tests/parameterStore.test.js`: actualizar cuenta esperada de `PARAM_SCHEMA` de `43` a **`44`** (`~L25-28`), incluir `'mainsHumEnabled'` en la lista esperada y validar `PARAM_SCHEMA.mainsHumEnabled.type === 'boolean'` y `default === false`.
     - `tests/blenderHardwareUI.test.js:232`: actualizar `assert.strictEqual(Object.keys(PARAM_SCHEMA).length, 43)` → **`44`**.
     - `tests/circuitModels.test.js`: añadir test `T19.1` validando `HARP_ELECTRIC_SPECS` congelada (`om84`/`om27`), `getHarpElectricSpec()`, y `computeDiodeEnvelopePoints(0.78, 0.16, 0.07)` (9 puntos, `points[0].gain === 1`, estrictamente decreciente, todos finitos `>= 0.0001`, concavidad verificada: a `t ≈ 0.25 s` cae `< 4 dB` y a `t ≈ 1.5 s` está entre `-19` y `-26 dB`).
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` (`15/15` suites); 44 parámetros válidos y congelados; `computeDiodeEnvelopePoints` probado.

---

### `T19.2` — Física Real de Filtros `SonicStrings`, `4040 Q10` Trapezoidal Anti-Fase + `AllPass` y Envolvente `V_cap - V_be`

- **Objetivo:** Restaurar las redes exactas del esquemático en los buses de arpa (`OM-84 V1`, `OM-84 V2` y `OM-27`), sustituir el wah en fase exagerado por la basculación anti-fase trapezoidal (`LowShelf 1050 Hz @ 0°` + `LC Peaking 1650 Hz @ 180°` + `AllPass 920 Hz`), añadir la envolvente cóncava `V_cap - V_be` de 9 segmentos `linearRampToValueAtTime`, las 3 zonas de simetrización de diodo en `OM-27` y el cierre tardío suave en agudos `OM-27`.
- **Archivos permitidos:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `tests/circuitModels.test.js`, `tests/dspContracts.test.js`.
- **Prohibido tocar:** `js/audio/rhythmEngine.js`, `js/state/**`, `js/ui/**`, `js/app.js`, `index.html`, `tests/effectsChain.test.js`.
- **Cambios exactos:**
  1. **`js/audio/circuitModels.js`:**
     - **Recalibrar `computeHarpVoice1Coeffs(fs)` (OM-84 Voice 1 — V12 verificado):**
       - `stages`:
         1. `onePoleHighpassCoeffs(54.2, fs)` *(acoplo real `35.8k / 0.082 µF`)*
         2. `onePoleLowpassCoeffs(720.0, fs)` *(salida V1 abierta `22k||50k / 15 nF`)*
         3. `onePoleLowpassCoeffs(2400.0, fs)` *(polo emisor V1)*
         4. `onePoleLowpassCoeffs(3620.0, fs)` *(polo Miller `470 pF × 11` movido al bus de arpa)*
       - Parámetros anti-fase `4040 Q10`:
         - `lowShelfHz: 1050.0`, `q10LowShelfDepthDb: 5.8` *(fase `0°` — recupera `3.7 dB` de wah en `C6`)*
         - `lcCenterHz: 1650.0`, `lcQ: 1.7`, `lcGainDb: 8.6`, `q10LcGainDepthDb: -3.6` *(exacto `180°` antifase!)*
         - `allPassCenterHz: 920.0`, `allPassDepthHz: -190.0`, `allPassQ: 0.55` *(salto de fase eléctrico con `0.0 dB` de error EQ)*
         - `q10LpHz: 12.0` *(1-polo trapezoidal `~25 ms` de transición)*
         - `q10FreqDepthHz: 0`, `q10GainDepthDb: -3.6`, `q10AmpDepth: 0` *(elimina el wah de frecuencia y el AM bombeante)*
         - `makeupGain: 2.80` *(Parseval exacto: `C4 = -5.5 dB` bajo acorde OM-84, empate `±0.3 dB` con V2)*
         - `evenRatio: 0.78`, `fcHighpassHz: 54.2`, `fcLowpassHz: 720.0`, `fcBellCutoffHz: 3620.0`.
     - **Recalibrar `computeHarpVoice2Coeffs(profile, fs)` (esquemáticos puros sin Q10 — V12/V10 verificados):**
       - **`om27`:**
         - `stages`: `[onePoleLowpassCoeffs(159.15, fs), onePoleHighpassCoeffs(3386.3, fs), onePoleLowpassCoeffs(650.0, fs), onePoleLowpassCoeffs(4800.0, fs)]` *(el `EXT OUT HP 132.63 Hz` ya está en Master `om27`)*.
         - `makeupGain: 61.0` *(Parseval exacto contra acorde OM-27)*, `evenRatio: 0.92`, `evenRatioZones: Object.freeze({ low: 0.92, mid: 0.68, high: 0.44 })`, `fcIntegratorHz: 159.15`, `fcHighpassHz: 3386.3`, `fcLowpassHz: 650.0`, `fcBellCutoffHz: 4800.0`.
       - **`om84` (Voice 2 cálida pura de 1984):**
         - `stages`: `[onePoleLowpassCoeffs(48.23, fs), onePoleHighpassCoeffs(3386.3, fs), onePoleLowpassCoeffs(820.0, fs), onePoleLowpassCoeffs(3620.0, fs), onePoleHighpassCoeffs(165.0, fs)]`.
         - `makeupGain: 323.0` *(Parseval exacto: iguala RMS de V1 dentro de `±0.3 dB`)*, `evenRatio: 0.80`, `fcIntegratorHz: 48.23`, `fcHighpassHz: 3386.3`, `fcLowpassHz: 820.0`, `fcBellCutoffHz: 3620.0`.
     - Conservar `computeDiodeGatedHarpFourier(evenRatio, harmonics)` intacto (fase abierta `sin(k·ω·t)`, default `64` armónicos).
  2. **`js/audio/synthEngine.js`:**
     - **Ondas CMOS con puerta de diodo y bancos de 8 fases (`_buildCmosWaves` y `_buildPhaseBanks`):**
       - Mantener `diodeGatedHarp` (`0.82`) para retrocompatibilidad y precalcular bancos ligeros de 8 fases (64 armónicos, fase `sin`):
         - `harpOm84V1` (`ev = 0.78`), `harpOm84V2` (`ev = 0.80`),
         - `harpOm27Low` (`ev = 0.92`, `midi < 70`), `harpOm27Mid` (`ev = 0.68`, `70 <= midi < 82`), `harpOm27High` (`ev = 0.44`, `midi >= 82`).
       - Añadir selector `_selectHarpPhaseWaveForProfile(midi, voiceTag, freq, now)` eligiendo el banco del perfil/zona (cayendo a `diodeGatedHarp` si falta `CircuitModels`).
     - **Cadena `Voice 1` OM-84 anti-fase + `AllPass` + `4040 Q10` trapezoidal:**
       - Crear en constructor:
         - `this.harpV1LowShelf = createFilter(audioCtx, 'lowshelf', 1050, 0.707, 0);`
         - `this.harpLcShaper = createFilter(audioCtx, 'peaking', 1650, 1.7, 8.6);`
         - `this.harpV1AllPass = createFilter(audioCtx, 'allpass', 920, 0.55);`
         - Conservar `this.harpV1Shimmer = createGain(audioCtx, 1.0);` en unidad (bypass limpio para compatibilidad de referencias).
       - Suavizador trapezoidal de `this._q10Osc` (`square`, `4.09 Hz`):
         - Usar filtro 1-polo `12.0 Hz` (`createIirOrFallback(audioCtx, CircuitModels.onePoleLowpassCoeffs(12.0, sr), 'lowpass', 12.0, 0.5)`) como `this._q10Lp`.
         - Conectar en antifase:
           - `this._q10Lp → this._q10LowShelfDepth (+5.8) → this.harpV1LowShelf.gain` (`0°`),
           - `this._q10Lp → this._q10GainDepth (-3.6) → this.harpLcShaper.gain` (`180°` antifase),
           - `this._q10Lp → this._q10AllPassDepth (-190) → this.harpV1AllPass.frequency` (fase eléctrica),
           - Mantener `this._q10Depth` (`0`) y `this._q10AmpDepth` (`0`) en cero (sin wah de frecuencia ni AM en fase).
         - En `_rebuildProfileChains()`:
           - Enlazar `harpVoice1Input → harpV1Hp (54.2) → harpV1LowShelf → harpLcShaper → harpV1AllPass → harpV1Lp (720) → harpV1MidLp (2400) → harpV1MillerLp (3620) → harpV1Shimmer (1.0) → harpV1Makeup (2.80) → harpBus`.
           - Cuando `prof === 'om27'`, poner a `0` las profundidades `_q10LowShelfDepth`, `_q10GainDepth`, `_q10AllPassDepth`, `_q10Depth`, `_q10AmpDepth`; cuando `prof === 'om84'`, restaurar `hv1Def.q10LowShelfDepthDb` (`5.8`), `hv1Def.q10LcGainDepthDb` (`-3.6`), `hv1Def.allPassDepthHz` (`-190`), `0`, `0`.
           - Desconectar `_q10LowShelfDepth`, `_q10AllPassDepth`, `harpV1LowShelf`, `harpV1AllPass` en `destroy()` y en `_rebuildProfileChains()` (solo los nodos de audio en `_rebuildProfileChains()`, manteniendo el cableado de `_q10Lp` igual que antes).
     - **Cadena `Voice 2` OM-84 / `OM-27`:**
       - Reconstruir `_harpV2ChainNodes` iterando todas las `hv2Def.stages` (`5` etapas IIR en `om84`, `4` en `om27`) + `createGain(ctx, hv2Def.makeupGain)` (`323.0` en `om84`, `61.0` en `om27`) conectado `harpVoice2Input → ..._harpV2ChainNodes → harpBus`.
     - **`triggerHarpNote(midi, options)` — Envolvente `V_cap - V_be`, ataque sin clic, `R_OHMS` y cierre tardío `OM-27`:**
       - Ataque físico limpio sin clic: `OM-27 = 3.5 ms` (`0.0035`), `OM-84 V2 = 7.0 ms` (`0.007`), `OM-84 V1 = 10.0 ms` (`0.010`) (en mezcla V1/V2 usar `0.010` para `env` de V1 y `0.007` para `env2` de V2).
       - Compensación por octava `R_OHMS`:
         - `om27`: `rComp = Math.pow(rawR, 0.55)`.
         - `om84`: `rCompV1 = Math.pow(rawR, 0.58)` y `rCompV2 = Math.pow(rawR, 0.42)`.
       - Envolvente cóncava con rodilla suave (`soft-knee V_cap - V_be`) usando `CircuitModels.computeDiodeEnvelopePoints(tauCap, spec.vth, spec.knee)`:
         - `tauBase = CircuitModels.mapHarpSustainToTau(sustain)`.
         - `om27`: `tauCap = tauBase * 2.88 * (midi >= 80 ? 1.25 : 1.0)` (`~1.42 s` a sustain nominal `1.8 s`, `~1.77 s` en `C7/E7`).
         - `om84`: `tauCap = tauBase * 1.58` (`~0.78 s` a sustain nominal `1.8 s` → `-22.4/-25.2 dB @ 1.5 s`, exacto al hardware!).
         - Programar `param.setValueAtTime(EXP_RAMP_FLOOR, now)` → `linearRampToValueAtTime(peak, now + atk)` → bucle sobre los 9 puntos (`i = 1..8`) con `linearRampToValueAtTime(Math.max(EXP_RAMP_FLOOR, peak * pt.gain), now + atk + pt.timeSec)` → `linearRampToValueAtTime(EXP_RAMP_FLOOR, envelopeEnd)` → `linearRampToValueAtTime(0, envelopeEnd + 0.012)`. (Cero `setValueCurveAtTime`, 100% cancelable por `stopHarpVoice` / `fadeParamToZero`).
       - Cierre no-lineal tardío en notas agudas `OM-27` (`isOm27 && midi >= 74 && osc2`):
         - Insertar 1 filtro `lateLp = createFilter(ctx, 'lowpass', 18000, 0.707)` entre `osc2` y `voice2Gain`.
         - Mantener `18000 Hz` intactos hasta `now + atk + tKnee * 0.45` (`~0.65 s` totalmente abierto y cristalino!) y deslizar exponencialmente a `3200 Hz` en `envelopeEnd`. Desconectar `lateLp` en `onended`.
  3. **Actualización exacta de pruebas:**
     - `tests/circuitModels.test.js`:
       - Actualizar el test `T11.2` (`~L217-255`) con los nuevos campos y etapas de `computeHarpVoice1Coeffs(fs)` (4 etapas, `lowShelfHz: 1050`, `q10LowShelfDepthDb: 5.8`, `lcCenterHz: 1650`, `lcQ: 1.7`, `lcGainDb: 8.6`, `q10LcGainDepthDb: -3.6`, `allPassCenterHz: 920`, `allPassDepthHz: -190`, `makeupGain: 2.80`) y `computeHarpVoice2Coeffs('om27'|'om84', fs)` (`4` etapas / `61.0` en `om27`, `5` etapas / `323.0` en `om84`).
     - `tests/dspContracts.test.js`:
       - Actualizar aserciones de `~L518-580`, `~L630` y `~L935-971`:
         - `harpV1LowShelf` (`lowshelf`, `1050 Hz`), `harpLcShaper` (`peaking`, `1650 Hz`, `Q = 1.7`, `gain = 8.6`), `harpV1AllPass` (`allpass`, `920 Hz`, `Q = 0.55`).
         - `_q10LowShelfDepth = 5.8` (OM-84) / `0` (OM-27), `_q10GainDepth = -3.6` (OM-84) / `0` (OM-27), `_q10AllPassDepth = -190` (OM-84) / `0` (OM-27), `_q10Depth = 0`, `_q10AmpDepth = 0`.
         - Verificar aristas antifase (`_q10LowShelfDepth → harpV1LowShelf.gain`, `_q10GainDepth → harpLcShaper.gain`, `_q10AllPassDepth → harpV1AllPass.frequency`) y cadena serie completa `harpVoice1Input → ... → harpBus` y `harpVoice2Input → ... → harpBus`.
         - Añadir prueba de envolvente cóncava `V_cap - V_be`: `env.gain.events` contiene `>= 8` eventos `linear` monotónicos sin `badRamps`, y `stopHarpVoice` / robo en `VoicePool` cancela sin errores.
         - Verificar desconexión de `lateLp` en `onended` (OM-27 `midi = 84`) y de `_q10LowShelfDepth`/`_q10AllPassDepth`/`harpV1LowShelf`/`harpV1AllPass` en `destroy()`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` (`15/15` suites, incluido `tests/effectsChain.test.js` headroom `0.5 < peak < 0.9`); cero `badRamps`; cero fugas de nodos.

---

### `T19.3` — Textura Eléctrica Compuertada (`Preamp Hiss`, Golpe RC Grave, Diafonía + IMD `OM-27`) e Interruptor `HUM 60Hz`

- **Objetivo:** Implementar la textura eléctrica física medida en ambos circuitos (soplo de preamplificador emergente en la cola con rampa suave de `35 ms` y silencio total en reposo, golpe grave RC de condensador sin clic agudo, diafonía + IMD `547 Hz` en agudos `OM-27`) y cablear el botón dedicado **`HUM 60Hz`** desde la UI hasta `synthEngine.setMainsHumEnabled(bool)`.
- **Archivos permitidos:** `js/audio/synthEngine.js`, `index.html`, `js/ui/omnichordUI.js`, `js/app.js`, `tests/dspContracts.test.js`, `tests/appContracts.test.js`.
- **Prohibido tocar:** `js/audio/circuitModels.js`, `js/audio/rhythmEngine.js`, `js/state/parameterStore.js`, `tests/effectsChain.test.js`.
- **Cambios exactos:**
  1. **`js/audio/synthEngine.js`:**
     - **A. Bus de textura eléctrica compuertada (silencio absoluto en reposo, 100% Web Audio + guardas para mocks sin `createBuffer`/`createBufferSource`):**
       - Crear en constructor `this._harpNoiseGate = createGain(audioCtx, 0);` conectado a `this.harpBus`, `this._mainsHumEnabled = false;`, `this._harpGateUntil = 0;`.
       - **Soplo de preamplificador (`_initHarpElectricBuffers()`):**
         - Si `ctx.createBuffer` y `ctx.createBufferSource` existen:
           - Generar **1 buffer reutilizable de 2.0 s** de ruido blanco determinista (LCG con semilla fija `1984`, cero `Math.random()` no determinista) en `this._harpHissBuffer` y **1 buffer corto reutilizable de 35 ms** en `this._harpThumpBuffer` con el impulso grave suavizado `105 Hz + 0.35·175 Hz` (`(1 - exp(-t/0.004)) * exp(-t/0.010)`, normalizado a pico `1.0`).
           - Reproducir `this._harpHissSrc` (`loop = true`) → `this._harpHissHp` (`180 Hz`) → `this._harpHissLp` (`2-polos Butterworth 4400 Hz` en `om84`, `1-polo 8500 Hz` en `om27`, reconstruido al cambiar perfil en `_rebuildProfileChains()`) → `this._harpHissLevel` (`-40.0 dB` en `om84`, `-46.5 dB` en `om27` referenciado al nivel nominal `C4` en `harpBus`) → `this._harpNoiseGate`.
       - **Compuerta emergente en la cola (`_pulseHarpNoiseGate(now, holdSec, tailTauSec)`):**
         - Invocada en `triggerHarpNote()`: abre `this._harpNoiseGate.gain` suavemente con `linearRampToValueAtTime(1.0, now + 0.035)` (**rampa de `35 ms` = cero clic de ataque!**), luego decae lentamente (`setTargetAtTime(0.08, now + 0.035, spec.hissTailTauSec)` — `1.55 s` OM-84, `4.0 s` OM-27 — para que el soplo aflore de forma orgánica en la cola igual que el hardware real), y programa el cierre limpio a `0` al final de la nota más tardía activa (`Math.max(this._harpGateUntil, envelopeEnd + 0.35)`).
         - En `panicAllNotesOff()` y `destroy()`: rampa anti-clic a `0` (`MUTE_FADE_SEC`), y en `destroy()` detener y desconectar `_harpHissSrc`, `_harpHissHp`, `_harpHissLp`, `_harpHissLevel`, `_harpNoiseGate`, y cualquier nodo de hum/crosstalk.
       - **Golpe grave RC de carga del condensador en `triggerHarpNote()`:**
         - Si `this._harpThumpBuffer` existe: disparar 1 `BufferSource` ligero (`this._harpThumpBuffer`) → `GainNode(peak * 0.094)` (`-20.5 dB` rel nota) → `this.harpBus`, con `onended -> safeDisconnect([src, gain])`.
       - **Diafonía PCB + intermodulación BJT en cuerdas altas `OM-27` (`triggerHarpNote()` cuando `isOm27`):**
         - **Diafonía sutil (`-47.5 dB`):** si `this.activeChordNotes.length > 0`, un bus fantasma ultraligero `this._om27CrosstalkGain` (`gain = 0.0042` cuando `prof === 'om27'`, `0` en `om84`) conecta `this.chordPulseGain` (o un tap suave del acorde activo) → `HP 320 Hz → LP 3000 Hz` → `this._om27CrosstalkGain` → `this._harpNoiseGate` (cero osciladores extra, solo suena mientras `harpNoiseGate` está abierto en `om27`!).
         - **Intermodulación `547 Hz` en cuerdas agudas `R = 10 kΩ` (`isOm27 && midi >= 82`):** disparar 1 oscilador `sine` ligero a la frecuencia diferencia real `|f_adj - freq|` (donde `f_adj = this._pitchHz(midi + 4)`, ej. `|E7 - C7| = 547 Hz`), amplitud `-27.5 dB` (`peak * 0.042`) con decaimiento más rápido (`envelopeEnd * 0.72` = `env^1.35`), desconectado y detenido en `onended` (respetando `stopHarpVoice` si la voz es robada!).
       - **Zumbido de red `60 Hz` (`+120 Hz` a `-12 dB`) desactivable (`setMainsHumEnabled(enabled)` / `getMainsHumEnabled()`):**
         - Estado inicial `this._mainsHumEnabled = false`.
         - **Creación perezosa (cero CPU en reposo cuando está apagado!):** solo al llamar `setMainsHumEnabled(true)` crea/arranca `this._humOsc60` (`sine 60 Hz`) + `this._humOsc120` (`sine 120 Hz`, ganancia `0.25`) → `this._humGain` (`0 → target ~0.004` con rampa anti-clic `20 ms`) → `this._harpNoiseGate`.
         - Al llamar `setMainsHumEnabled(false)`: rampa a `0` en `20 ms`, detiene y desconecta limpiamente `_humOsc60`/`_humOsc120`/`_humGain` (poniéndolos en `null`). Limpieza total garantizada en `destroy()`.
  2. **`index.html`:**
     - En el popover `SETUP` (junto a la fila `SALIDA` / `AYUDAS`, `~L167-179`), añadir botón limpio sin `AudioNode`:
       ```html
       <div class="setup-row" role="group" aria-label="Textura eléctrica de red">
         <span class="setup-row-label">RED 60Hz</span>
         <div class="setup-row-controls">
           <button type="button" class="util-btn" data-param="mainsHumEnabled" aria-pressed="false" aria-label="Activar o desactivar zumbido eléctrico de red 60 Hz">HUM 60Hz</button>
         </div>
       </div>
       ```
  3. **`js/ui/omnichordUI.js` y `js/app.js`:**
     - En `js/ui/omnichordUI.js`: añadir `'mainsHumEnabled'` a `TRACKED_PARAMS` (`~L110`) para sincronizar automáticamente `is-active` / `aria-pressed` con `ParameterStore`.
     - En `js/app.js`:
       - En `_handleParamChange(id, value)`: añadir `if (id === 'mainsHumEnabled') { if (this.synth && typeof this.synth.setMainsHumEnabled === 'function') this.synth.setMainsHumEnabled(Boolean(value)); }`.
       - En `_syncInitialState()` (`~L1369`, junto a `vintageTuning`): sincronizar `this.synth.setMainsHumEnabled(Boolean(s.get('mainsHumEnabled')))`.
  4. **Actualización exacta de pruebas:**
     - `tests/dspContracts.test.js`:
       - Añadir soporte `createBuffer(channels, length, sampleRate)` y `createBufferSource()` al `createMockAudioContext()` (`~L100`) registrando `created.bufferSources`.
       - Añadir prueba `T19.3`: verificar creación del buffer de hiss (`2.0 s`), buffer de thump (`35 ms`), rampa de apertura suave `>= 30 ms` en `_harpNoiseGate.gain`, cierre a `0` en `panicAllNotesOff()`, `setMainsHumEnabled(true/false)` creando y deteniendo limpiamente `_humOsc60`/`_humOsc120` (apagado por defecto = `0` osciladores extra en arranque!), intermodulación `547 Hz` en `OM-27 midi = 84` con limpieza en `onended`, y desconexión total en `destroy()`.
     - `tests/appContracts.test.js`: añadir comprobación de que cambiar `mainsHumEnabled` en `ParameterStore` invoca `synth.setMainsHumEnabled(true/false)`.
- **Verificación:**
  ```powershell
  node scripts/check.js
  ```
- **DoD:** `node scripts/check.js` sale en `0` (`15/15` suites, incluido `noAudioNodeInUI`); `HUM 60Hz` inicia en `false` (cero CPU extra); cero fugas de nodos; silencio absoluto en reposo.

---

### `T19.4` — Verificador Espectral A/B Completo (`verify_authenticity.py`), Guía VST3 JUCE 8 y Cierre de Fase 19

- **Objetivo:** Actualizar el verificador científico `training/verify_authenticity.py` para validar los tres circuitos de arpa (`OM-84 V1`, `OM-84 V2` y `OM-27`), el contrato anti-fase `Q10` y las bandas reales `C7 h2` (reemplazando el umbral artificial `< -28 dB`), sincronizar `docs/VST3_JUCE8_PORTING_GUIDE.md` con los 44 IDs `APVTS` y arquitectura Fase 19, y cerrar Fase 19 en `STATUS.md`.
- **Archivos permitidos:** `training/verify_authenticity.py`, `docs/VST3_JUCE8_PORTING_GUIDE.md`, `STATUS.md`.
- **Prohibido tocar:** `js/**`, `index.html`, `css/**`, `assets/**`, `tests/**`.
- **Cambios exactos:**
  1. **`training/verify_authenticity.py`:**
     - En `extract_live_coeffs()`: incluir también `diodeEnvOm84` (`computeDiodeEnvelopePoints(0.78, 0.16, 0.07)`), `diodeEnvOm27` (`computeDiodeEnvelopePoints(1.42, 0.15, 0.06)`) y `electricSpecs`.
     - Reemplazar `check_harp_bell_purity` (que exigía artificialmente `< -28 dB` para las 3 voces) por bandas medidas reales del hardware (incluyendo `evenRatio / 2` de la onda de diodo por perfil/zona y el `lcGainDb` en V1):
       - **OM-84 V1 `C7 h2 (4186 Hz)`:** rango **`[-33.0, -21.0] dB`** (hardware real: `-28.5 dB`).
       - **OM-84 V2 `C7 h2 (4186 Hz)`:** rango **`[-25.0, -16.5] dB`** (hardware real: `-20.1 dB`).
       - **OM-27 `C7 h2 (4186 Hz)`:** rango **`[-27.0, -18.5] dB`** (hardware real: `-23.6 dB`, usando zona aguda `ev = 0.44`).
     - Añadir comprobación siempre activa **`check_v1_antiphase_q10`** (con o sin samples):
       - Verifica que en `computeHarpVoice1Coeffs`: `q10LowShelfDepthDb > 0`, `q10LcGainDepthDb < 0` (antifase exacta `180°`), `q10FreqDepthHz === 0`, `q10AmpDepth === 0`, y que la relación `A - B` de `LowShelf(1050) * Peaking(1650)` cumple `> +8.0 dB` en `261 Hz`, `> +2.0 dB` en `1046 Hz` (`C6`) y `< -3.5 dB` en `1650 Hz`.
       - Verifica que `computeDiodeEnvelopePoints` mantiene cuerpo cóncavo (`> -4.5 dB` a `250 ms`) y cola suave sin corte brusco (`-30 .. -18 dB` a `1.5 s` en OM-84).
     - Ampliar comprobaciones A/B con samples reales (cuando existen localmente):
       - **OM-27 SonicStrings (`C4, C5, C6, C7`, usando zonas `0.92 / 0.68 / 0.44`):** `MAE <= 2.5 dB`.
       - **OM-84 Voice 2 (`C4` ventana limpia `0..190 ms` + `C5, C6, C7`):** `MAE <= 2.5 dB`.
       - **OM-84 Voice 1 (`C4, C5, C6, C7`, evaluando respuesta media entre estado A y B):** `MAE <= 3.5 dB`.
       - Mantener intactas las comprobaciones A/B de Acordes OM-84 (`<= 3.0 dB`), Acordes OM-27 (`<= 2.5 dB`), Keyboard `SOLO` (`<= 2.5 dB`), Auto-Bass (`<= 2.5 dB`), estabilidad IIR y `DRUM_SPECS`.
  2. **`docs/VST3_JUCE8_PORTING_GUIDE.md`:**
     - Añadir adenda **Fase 19 (`SonicStrings True Physics`)**:
       - Actualizar total de parámetros `APVTS` de **43** a **44** (documentando `mainsHumEnabled`, `AudioParameterBool`, default `false`).
       - Documentar la topología DSP exacta C++ (`juce::dsp::IIR::Filter` + `LowShelf 1050` / `Peaking 1650` / `AllPass 920` en antifase por `4040 Q10` trapezoidal `12 Hz`, esquemáticos puros en `V2`/`OM-27`, envolvente `soft-knee V_cap - V_be`, 3 zonas diodo `OM-27`, textura eléctrica compuertada con rampa `35 ms` y `HUM 60Hz`).
  3. **`STATUS.md`:**
     - Marcar `T19.1`–`T19.4` como `[x]`, actualizar Fase 19 a `DONE` (`100%`) y añadir entrada en Session Log (manteniendo `STATUS.md < 15 KB`).
- **Verificación:**
  ```powershell
  python -B -m py_compile training/verify_authenticity.py
  python -B training/verify_authenticity.py
  node scripts/check.js
  ```
- **DoD:** `py_compile`, `verify_authenticity.py` (100% PASS) y `node scripts/check.js` (`15/15` suites) salen todos en `0`; guía VST3 y `STATUS.md` sincronizados.
