# STATUS — OM-84 Studio

> **Última actualización:** 2026-12-29
> **Nombre en chasis:** `OM-84`
> **Directorio raíz:** `C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio`
> **Estado actual:** **`FASE 19 DONE + PULIDO POST-F19`** (`4/4`, `100%`) — Fases 0–19 completadas (**44 IDs** `PARAM_SCHEMA`/`APVTS`, `15/15` suites Node `PASS`, `verify_authenticity.py` `13/13 PASS`). Física real de `SonicStrings`, calibración fina de acordes (`OM-84` C/G + `OM-27` C), rediseño industrial de UI 1984 y repositorio Git público preparados.
> **Siguiente paso:** hacer el primer `git commit` / `git push` a GitHub (`santimdev21/om-84-studio`), validación auditiva final y portado VST3/AU (JUCE 8) con los **44 IDs** `APVTS` documentados en [docs/VST3_JUCE8_PORTING_GUIDE.md](docs/VST3_JUCE8_PORTING_GUIDE.md).

---

## 1. Resumen de Progreso por Fases

| Fase | Nombre | Estado | Progreso | Subplan |
| :--- | :--- | :--- | :---: | :--- |
| **Fase 0** | Plan Maestro Auditado, Subplanes, Reglas y Scaffolding | `DONE` | 100% | [MASTER_PLAN.md](docs/MASTER_PLAN.md) |
| **Fase 1** | Servidor Local, `ParameterStore` (APVTS) y Teoría OM-84 (84 acordes + escalas) | `DONE` | 100% | [PHASE_01_FOUNDATION_AND_THEORY.md](docs/phases/PHASE_01_FOUNDATION_AND_THEORY.md) |
| **Fase 2** | Motor DSP Analógico OM-84 (Acordes, SonicStrings Dual, Harp Env, Solo, Auto-Bass) | `DONE` | 100% | [PHASE_02_ANALOG_DSP_ENGINE.md](docs/phases/PHASE_02_ANALOG_DSP_ENGINE.md) |
| **Fase 3** | Etapa Neuronal (`AudioWorklet`) + Pipeline de Calibración/Entrenamiento (`numpy`) | `DONE` | 100% | [PHASE_03_NEURAL_STAGE_AND_TRAINING.md](docs/phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md) |
| **Fase 4** | 10 Ritmos OM-84, `CHORD MEMORY`, Rack FX Boutique y Grabador WAV 16-bit | `DONE` | 100% | [PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md](docs/phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md) |
| **Fase 5** | Interfaz Visual 2D con Profundidad (`OM-84` Ivory / Slate Grey + Rack Studio) | `DONE` | 100% | [PHASE_05_OM84_2D_DEPTH_UI.md](docs/phases/PHASE_05_OM84_2D_DEPTH_UI.md) |
| **Fase 6** | Integración 3 Modos, QWERTY, Web MIDI, QA de Estrés y Verificación Puente VST3 | `DONE` | 100% | [PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md](docs/phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md) |
| **Fase 7** | Fidelidad Sonora Real (Sin Pitch-Shift), Auto-Bass, Teclado 12 Notas y Fixes de UI | `DONE` | 100% | [PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md](docs/phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md) |
| **Fase 8** | Motor de Doble Circuito Analógico Exacto (`OM-84` 1984 + `OM-27` 1981, Twin-T, `M083`/`8253P`) | `DONE` | 100% | [PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md](docs/phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md) |
| **Fase 9** | Wah Polifónico del Arpa, Color Master Analógico (Preamp Sweetener + Bus Glue) y Loudness | `DONE` | 100% | Histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md) |
| **Fase 10** | Motor de Arpa Físico, Fase Divide-Down Coherente y Altavoz 3.5" | `DONE` | 100% | Histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md) |
| **Fase 11** | Motor 100% de Circuito Exacto (Validado en Python) | `DONE` | 100% | Histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md) |
| **Fase 12** | Comportamiento Real de los 12 Contactos del Strumplate (Wrap-Around No-Monótono) | `DONE` | 100% | Histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md) |
| **Fase 13** | Interfaz Real OM-84 (Silueta + Teclas Diagonales), Barra *The Synth Palace* y Foley Mecánico Real | `DONE` | 100% | [PHASE_13_REAL_HARDWARE_UI_AND_FOLEY.md](docs/phases/PHASE_13_REAL_HARDWARE_UI_AND_FOLEY.md) |
| **Fase 14** | Conexión de la UI 3D Fotorrealista (Blender `assets/ui/`) al Motor de Audio | `DONE` | 100% | [PHASE_14_BLENDER_3D_UI_INTEGRATION.md](docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md) |
| **Fase 15** | Pulido Lógico/UI (Barra Studio, Perillas Centradas, 2A/3A) + Escena Blender 3D `18°` v6 PRO (`96 samples`) | `DONE` | 100% | `phase15_final_sculpt_plan.md` (histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md)) |
| **Fase 16** | Teclado `KEYBOARD` (OM-84 Mono) / `HARP`, Hovers Exactos, `SonicStrings` Trapecio y Render Final 4K | `DONE` | 100% | `phase16_keyboard_hovers_and_4k_plan.md` (histórico en [CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md)) |
| **Fase 17** | Remediación de Auditoría, Estabilidad DSP/UI y Endurecimiento (`T17.1`–`T17.14`) | `DONE` | 100% | [PHASE_17_AUDIT_REMEDIATION_AND_HARDENING.md](docs/phases/PHASE_17_AUDIT_REMEDIATION_AND_HARDENING.md) |
| **Fase 18** | Calibración de Autenticidad Sonora Real (`OM-84` y `OM-27`, `T18.1`–`T18.7`) | `DONE` | 100% | [PHASE_18_AUTHENTICITY_CALIBRATION.md](docs/phases/PHASE_18_AUTHENTICITY_CALIBRATION.md) |
| **Fase 19** | Física Real y Textura Eléctrica de `SonicStrings` (`OM-84` y `OM-27`, `T19.1`–`T19.4`) | `DONE` | 100% | [PHASE_19_SONICSTRINGS_TRUE_PHYSICS.md](docs/phases/PHASE_19_SONICSTRINGS_TRUE_PHYSICS.md) |

---

## 2. Checklist de Tareas Atómicas

### Fase 19 — Física Real y Textura Eléctrica de `SonicStrings` (`OM-84` y `OM-27`)
- [x] `T19.1` Parámetro aditivo #44 `mainsHumEnabled` (`default: false`) en `PARAM_SCHEMA` + `HARP_ELECTRIC_SPECS` y `computeDiodeEnvelopePoints` (`soft-knee V_cap - V_be`) en `circuitModels.js`
- [x] `T19.2` Restaurar esquemáticos reales en buses de arpa (`OM-84 V1` trapezoidal `Q10 12 Hz` antifase `LowShelf 1050` + `LC 1650` + `AllPass 920`, `OM-84 V2` cálida pura `LP 820`/`makeup 323`, `OM-27` 3 zonas diodo `0.92/0.68/0.44` + `LP 4800`/`makeup 61`), envolvente cóncava 9 segmentos y cierre tardío `OM-27`
- [x] `T19.3` Textura eléctrica compuertada (soplo emergente `HP 180 → 2-polos LP 4400 Hz` `-40 dB` OM-84 con rampa `35 ms` / `LP 8500 Hz` `-46.5 dB` OM-27, golpe RC grave `105/175 Hz`, diafonía `-47.5 dB` + IMD `547 Hz` en `OM-27 C7`) e interruptor `HUM 60Hz` en `SETUP`
- [x] `T19.4` Verificador espectral A/B completo en `training/verify_authenticity.py` (bandas reales `C7 h2`, antifase `Q10`, A/B OM-84 V1/V2 + OM-27), adenda `VST3_JUCE8_PORTING_GUIDE.md` (44 IDs `APVTS`) y cierre en `STATUS.md`

---

## 3. Variables y Contratos Delicados (NO TOCAR SIN REVISIÓN)

| Identificador | Ubicación prevista | Por qué es delicado |
| :--- | :--- | :--- |
| `PARAM_SCHEMA` (IDs y rangos `0..1` / reales) | `js/state/parameterStore.js` | Contrato congelado compartido entre UI Web y futuro `AudioProcessorValueTreeState` en JUCE 8 VST3. Renombrar un ID rompe presets y automatizaciones. |
| `OM84_ROOTS` (`['Db','Ab','Eb','Bb','F','C','G','D','A','E','B','Gb']`) | `js/music/theory.js` | Orden exacto en círculo de quintas del hardware OM-84. Alterarlo descoordina el teclado bicolor y el mapeo QWERTY. |
| `EXP_RAMP_FLOOR = 0.0001` | `js/audio/synthEngine.js` | Web Audio lanza `RangeError` si `exponentialRampToValueAtTime` recibe `0` o valores negativos. |
| `MAX_HARP_VOICES = 18` | `js/audio/voicePool.js` | Evita saturación de CPU en procesadores de 4 hilos y recorte de bus durante rasgueos rápidos. |
| `NEURAL_STATE_CLAMP` (`[-4, 4]`) y `NEURAL_OUT_CLAMP` (`[-1.5, 1.5]`) | `js/audio/worklets/neural-stage-worklet.js` | Protección crítica contra explosión `NaN`/`Infinity` en redes recurrentes GRU que podrían silenciar o dañar oídos/parlantes. |
| `LOOKAHEAD_MS = 25` / `SCHEDULE_AHEAD_SEC = 0.1` | `js/audio/rhythmEngine.js` | Calibración del reloj Web Audio para evitar *jitter* rítmico y saltos de compás en Waltz 3/4 y Swing. |

---

## 4. Funciones por Resolver / Pendientes Técnicos / Notas Abiertas

- **Histórico:** detalles cerrados de Fases 0–17 archivados en [docs/CHANGELOG_ARCHIVE.md](docs/CHANGELOG_ARCHIVE.md).
- **Modo dual `file://` vs `localhost`:** seguir probando ambos (`AudioWorklet` + Web MIDI en HTTP; fallback `ANALOG`/`ScriptProcessorNode` en `file://`). El warning de deprecación de `ScriptProcessorNode` en `file://` es conocido y no bloqueante.
- **Muestras reales:** `training/samples/` está ignorado por Git (solo se versiona `README.md`); para recalibrar usar `python training/train_om84_neural.py --calibrate-harmonics` / `--train-neural` con muestras locales propias.
- **Validación auditiva humana:** revisar en `http://localhost:8084` (`Ctrl+F5`) los checklists acústicos de fases previas (arpa OM-84/OM-27, `OUT LINE/SPK`, `KEYBOARD` mono/poly y foley).
- **Fases 17 y 18 (`DONE`, 100%):** auditoría/endurecimiento (`scripts/check.js`, 43 IDs `PARAM_SCHEMA`, 15 suites / 201 grupos `PASS`), acordes OM-84/OM-27 (`C2=6.8 nF`, `chLP=2700 Hz`, Master `14/14.5 kHz`), `SOLO` dedicado, `AUTO-BASS` pasivo, batería Twin-T calibrada (`DRUM_SPECS`), `verify_authenticity.py` (8/8 `PASS`), limpieza OM-27 (`355` WAV intactos) y micro-residuo `NEURAL` (`mix 0.0067`, radio espectral `0.00018`, `neuralEnabled: false`). Detalles en [PHASE_18_AUTHENTICITY_CALIBRATION.md](docs/phases/PHASE_18_AUTHENTICITY_CALIBRATION.md).
- **Fase 19 (`DONE`, 100%) + pulido post-Fase 19:** `SonicStrings` con esquemáticos reales (`V1` `LowShelf 1050` / `LC 1650` / `AllPass 920` + `Q10 12 Hz` antifase, `V2`/`OM-27` puros, 3 zonas diodo `0.92/0.68/0.44`), envolvente cóncava `soft-knee V_cap - V_be` de 9 segmentos, cierre tardío `OM-27`, textura eléctrica compuertada (soplo `-46.0 dB` OM-84 / `-52.5 dB` OM-27 con rampa `35 ms`, golpe RC `105/175 Hz`, diafonía `-47.5 dB` + IMD `547 Hz` en `OM-27`) y parámetro aditivo #44 `mainsHumEnabled` (`HUM 60Hz` en `SETUP`). Acordes recalibrados: OM-84 `C1=7.5 nF / C2=4.7 nF`, `CHORD_RELEASE_SEC=0.085`, bajo `G2..F#3` (`MIDI 43..54`, `1.02×`), OM-27 acorde superior `1.05×` / bajo `0.82×`. Rediseño visual industrial 1984 de Barra Studio, Teclado Melódico y Rack FX 19" (`css/styles.css` §18) y preparación de repo GitHub público (`README.md`, `LICENSE` MIT, `.gitignore` excluyendo `docs/references/`, `.opencode/`, `opencode.json`, `walkthrough.md`). Verificado con `node scripts/check.js` (`15/15`), `verify_authenticity.py` (`13/13 PASS`: OM-84 C `1.09 dB`, OM-84 G `1.22 dB`, OM-27 C `1.13 dB`) y `VST3_JUCE8_PORTING_GUIDE.md` (44 IDs `APVTS`).
- **Siguiente hito:** primer `git commit` / `git push` a GitHub (`santimdev21/om-84-studio`) y portado VST3/AU (JUCE 8) con los 44 IDs `APVTS`.

---

## 5. Registro de Sesiones (Session Log)

| Fecha | Agente / Autor | Cambios realizados | Próximo paso |
| :--- | :--- | :--- | :--- |
| 2026-12-28 | DeepSeek (build) + `@validator` | **Fase 17 completada (`T17.1`–`T17.14`, 100% `DONE`):** `scripts/check.js`, `serve.js` endurecido, `soloBus`, fixes de acordes/notas colgadas, QWERTY/MIDI, stereo upmix, headroom `< 0.9`, anti-clic `NEURAL`, `when` sample-accurate, `WavRecorder`, `8253P`/pre-warping, teoría, `fxRackOpen` (43 IDs), paridad 3D/`COMPACT`, scripts Python 4K y `VST3_JUCE8_PORTING_GUIDE.md` sincronizada (`15/15` suites, `189` grupos `PASS`). | Fase 18. |
| 2026-12-28 | DeepSeek (build) + `@validador` | **Fase 18 completada (`T18.1`–`T18.7`, 100% `DONE`, `VERDICT: APPROVED`):** 64 armónicos CMOS, acordes OM-84 (`C2=6.8 nF`, bajo `C3`) y OM-27 (`chLP=2500 Hz`), Master `14/14.5 kHz`, `SOLO` dedicado, `AUTO-BASS` pasivo, batería Twin-T calibrada (`DRUM_SPECS`), `verify_authenticity.py` (`8/8 PASS`), limpieza OM-27 (`355` WAV) y micro-residuo `NEURAL` (`mix 0.0067`, `15/15` suites, `201` grupos `PASS`). | Hotfix de nivelación de buses y auditoría `SonicStrings`. |
| 2026-12-29 | Antigravity | **Hotfix post-Fase 18:** nivelación de buses (`CHORD 0.62`, `CHORD_BASS 0.72`, `HARP 0.115`, `SOLO 0.18`), acordes OM-27 `2700 Hz` (`MAE 1.13 dB`, `MASTER_MAKEUP_OM27 2.0`) y retirada del doble LP `vcaLp1/vcaLp2`. Verificado con `node scripts/check.js` y `verify_authenticity.py`. | Auditoría forense profunda de `SonicStrings`. |
| 2026-12-29 | Antigravity | **Subplan Fase 19 creado (`T19.1`–`T19.4`, `PENDING`):** auditoría forense completa y calibración auditiva A/B (`V1`–`V12` aprobada por el usuario) sobre `SonicStrings` `OM-84` (aislando el empalme de `215 ms` del sampler Dehli Musikk) y `OM-27` (`MAE 0.63 dB` C4 / `0.49 dB` C7). Creado [docs/phases/PHASE_19_SONICSTRINGS_TRUE_PHYSICS.md](docs/phases/PHASE_19_SONICSTRINGS_TRUE_PHYSICS.md) con 4 tareas atómicas anti-bucles (`mainsHumEnabled` #44, envolvente `soft-knee V_cap - V_be`, `Q10` trapezoidal antifase + `AllPass` en V1, esquemáticos puros en V2/OM-27, 3 zonas diodo OM-27, textura eléctrica compuertada con rampa `35 ms` y regresión A/B completa). | `/run-task T19.1` |
| 2026-12-29 | DeepSeek (build) + `@validador` + `@validador-pro` | **Fase 19 completada (`T19.1`–`T19.4`, 100% `DONE`, `VERDICT: APPROVED`):** `PARAM_SCHEMA` #44 `mainsHumEnabled`, `HARP_ELECTRIC_SPECS`/`computeDiodeEnvelopePoints`, esquemáticos reales `SonicStrings` (`V1` antifase `Q10 12 Hz` + `AllPass`, `V2`/`OM-27` puros, 3 zonas diodo), envolvente cóncava 9 segmentos, textura eléctrica compuertada (`35 ms`, RC `105/175 Hz`, diafonía + IMD `547 Hz`, `HUM 60Hz` en `SETUP`), `verify_authenticity.py` (`12/12 PASS`) y guía VST3 con 44 IDs `APVTS`. `node scripts/check.js` `15/15` (`206` grupos). Correcciones finales de `@validador-pro`: ventanas A/B en segundos reales, MUTE cierra la compuerta eléctrica y HUM libera referencias en `onended` (`VERDICT: APPROVED` sin hallazgos). | Validación auditiva humana y portado VST3/AU (JUCE 8). |
| 2026-12-29 | Antigravity | **Pulido post-Fase 19 (Audio + UI + GitHub público):** (1) Ajuste `-6.0 dB` de soplo de preamplificador (`hissLevelDb` `-46.0 dB` OM-84 / `-52.5 dB` OM-27); (2) Calibración forense de acordes OM-84 (`C1=7.5 nF`, `C2=4.7 nF`, `release 85 ms`, bajo plegado a `G2..F#3` MIDI `43..54`, `chordBass 1.02×`) y OM-27 (acorde superior `1.05×`, bajo `0.82×`), llevando `verify_authenticity.py` a **`13/13 PASS`** (OM-84 C `1.09 dB`, OM-84 G `1.22 dB`, OM-27 C `1.13 dB`); (3) Rediseño visual hardware 1984 de Barra Studio, Popover SETUP, Teclado Melódico y Rack FX 19" (`css/styles.css` §18); (4) Preparación de repo público GitHub (`README.md`, `LICENSE` MIT, `.gitignore`, `git init -b main`, `95` archivos / `4.45 MB`). `node scripts/check.js` `15/15 PASS`. | Primer `git push` a GitHub y portado VST3/AU (JUCE 8). |
