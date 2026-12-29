# Plan Maestro Auditado — OM-84 Studio (Web + Ruta a VST3)

> **Nombre en chasis:** `OM-84`
> **Directorio raíz:** `C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio`
> **Arquitectura de audio:** Motor Híbrido (**DSP Analógico OM-84 + Micro-Red Neuronal `AudioWorklet`** + Calibración/Entrenamiento en Python `numpy`)
> **Diseño visual:** Estética **2D con profundidad de plugin profesional** (inspirada en *The Synth Palace*) respetando los **2 acabados oficiales del Suzuki OM-84** (`Ivory` y `Slate Grey`)

---

## 1. Visión y Objetivo del Producto

Construir un **Omnichord Web propio (`OM-84`)** diseñado para que cualquier persona sin el hardware vintage pueda disfrutar del sonido auténtico del **Suzuki Omnichord OM-84 System Two (1984)** con calidad de plugin moderno, integrando:

1. **Los 84 acordes reales del OM-84** (36 botones bicolores tipo piano + combinaciones simultáneas y modificadores rápidos para `Maj, Min, 7th, Maj7, m7, Dim, Aug`).
2. **Tres modos de ejecución de primer nivel:**
   - **`CHORDS` (OM-84 Clásico):** Matriz de acordes, `MEMORY`, `AUTO-BASS / MANUAL`, `CHORD MEMORY` (grabador de progresiones), 10 ritmos analógicos exactos del OM-84 y *Strumplate* de 12 contactos en 4 octavas con doble voz (`VOICE 1 / VOICE 2`).
   - **`SOLO NOTES` (Notas por Separado):** Matriz de 36 botones como teclado melódico polifónico de 3 octavas (selector **Cromático tipo piano** ↔ **Escala Musical**) + *Strumplate* melódico + teclado QWERTY y Web MIDI.
   - **`HARP ENV` (Envelope de Arpa):** Notas individuales o acordes libres tocados directamente a través del motor de envolvente cristalina de arpa *SonicStrings* (ataque rápido + VCF resonante dinámico + cola regulable en vivo por `HARP SUSTAIN` y mezcla `VOICE 1 / VOICE 2`).
3. **Motor Híbrido DSP + Neuronal desde el Día 1:**
   - Síntesis analógica polifónica fiel al circuito *divide-down* del OM-84 alimentada por perfiles armónicos calibrables (`om84-harmonics.json`).
   - Etapa neuronal ligera (GRU de 8 unidades en `AudioWorklet`) cargando pesos (`om84-neural-weights.json`) en formato compatible con **`RTNeural`** (C++) para modelar la calidez, compresión y saturación no lineal real del hardware.
   - Script de entrenamiento/calibración 100% en **Python + `numpy` puro** (`training/train_om84_neural.py`) optimizado para correr en CPU de 4 hilos sin PyTorch ni GPU.
4. **Arquitectura "VST3-Ready":** Separación estricta `UI` ↔ `ParameterStore` (contrato equivalente a JUCE `APVTS`) ↔ `AudioEngine` para portar la misma interfaz a **JUCE 8 `WebBrowserComponent`** en una futura versión VST3/AU.

---

## 2. Auditoría Técnica y Mejoras Incorporadas

Antes de redactar las fases de desarrollo, se auditó el plan inicial y se detectaron **7 riesgos técnicos críticos**, todos resueltos en esta arquitectura:

| # | Riesgo / Punto Débil Detectado | Impacto | Mitigación Incorporada en el Plan |
| :-: | :--- | :--- | :--- |
| **A1** | `AudioWorklet.addModule()`, `fetch(.json)` y `Web MIDI` fallan por CORS / contexto no seguro si se abre `index.html` por `file://` | La web quedaría muda al hacer doble clic | Incluir servidor local sin dependencias (`scripts/serve.js` en `http://localhost:8084`) **Y** fallback automático (`js/models/defaultModels.js` + `WaveShaperNode`) para que incluso `file://` suene correctamente. |
| **A2** | Rasgueos rápidos de 13 notas con `HARP SUSTAIN` alto generan 30+ osciladores simultáneos | Cortes de audio en CPU de 4 hilos y fugas de memoria | Crear `js/audio/voicePool.js` con tope seguro (`MAX_HARP_VOICES = 18`), *voice stealing* suave de `15 ms` y limpieza obligatoria `.disconnect()` en `onended`. |
| **A3** | En el OM-84 real los acordes `Maj7`, `m7`, `dim`, `aug` se hacen pulsando 2 o 3 botones a la vez, pero con un mouse solo puedes clicar uno | Imposibilidad de acceder a 48 de los 84 acordes usando solo mouse | Soportar **ambos métodos**: pulsación simultánea real (QWERTY/multi-touch) **Y** botones modificadores dedicados (`MAJ7`, `m7`, `DIM`, `AUG`) en la barra Studio. |
| **A4** | `setInterval` produce *jitter* rítmico; además `WALTZ` es **3/4** (12 pasos) y `SWING`/`BLUES` requieren *swing* real | Batería robótica o desincronizada | Usar el patrón *Web Audio Lookahead Scheduler* (`25 ms` lookahead / `100 ms` ventana), `stepsPerBar` por ritmo (12 para Waltz, 16 para 4/4) y desplazamiento *swing* configurable. |
| **A5** | Una red neuronal recurrente (GRU) mal entrenada puede divergir a `NaN` o `Infinity` en audio en tiempo real | Silencio permanente o picos dañinos para oídos/parlantes | Validación estricta de pesos al cargar, `NEURAL_STATE_CLAMP` (`[-4, 4]`), `NEURAL_OUT_CLAMP` (`[-1.5, 1.5]`), DC-blocker a `20 Hz` y auto-bypass seguro ante cualquier valor no finito. |
| **A6** | `MediaRecorder` graba WebM/Opus (no `.wav`) y `ScriptProcessorNode` está obsoleto | Grabaciones incompatibles con DAWs sin conversión | Usar `js/audio/worklets/recorder-worklet.js` capturando PCM flotante limpio y codificando `.wav` estéreo 16-bit con cabecera RIFF estándar (con fallback seguro en `file://`). |
| **A7** | `PyTorch` suele fallar en Python 3.15 y entrenar redes grandes en CPU de 4 hilos toma horas | Bloqueo del flujo de calibración con muestras | Implementar `training/train_om84_neural.py` en **`numpy` puro** (ya instalado en esta PC): calibración espectral FFT en <5s + entrenamiento de micro-GRU/MLP en 1–3 min en CPU. |

---

## 3. Comparativa con Proyectos de Referencia

- **`arcticmatt/online-omnichord` (OM-27 Web / React):** Rápido y fiel al flujo inmediato del OM-27, pero limitado a 27 acordes, samples rígidos, interfaz plana, sin FX, sin *Chord Memory*, sin modo melódico ni MIDI.
- **`benjamindehli/Omni-84` (OM-84 JUCE / Decent Sampler):** Sonido extraordinario (277 samples 24-bit + IRs Roland PA-120 / Fulltone Tape Echo / Dimension D) y 84 acordes, pero fragmentado en 5 presets separados (no tocable como un Omnichord unificado), sin web ni *strumplate* interactivo, código GPL-3.0 y samples no redistribuibles.
- **OM-84 Studio (Este proyecto):** Combina la **experiencia física unificada** en navegador con los **84 acordes, doble voz *SonicStrings*, *Chord Memory*, 10 ritmos y cadena FX boutique** del OM-84, sobre un motor híbrido DSP + Neuronal propio y 100% libre de licencias restrictivas.

---

## 4. Arquitectura Técnica Completa

```mermaid
flowchart TB
    subgraph UI["Capa Visual 2D con Profundidad (Reutilizable en JUCE 8 WebView)"]
        TopBar["Barra Studio (3 Modos, Tema Ivory/Grey, Modificadores 84 Acordes, Escala/Octava, MIDI, REC)"]
        Chassis["Chasis OM-84 (36 Botones Bicolores, Strumplate 12 Contactos, 10 Ritmos, Chord Memory, Knobs SVG, Parlante)"]
        FXRack["Rack FX Boutique (Neural Color, Space Reverb, Dimension Chorus, Tape Echo, Warmth)"]
    end

    subgraph State["Contrato Desacoplado (VST3-Ready)"]
        Store["ParameterStore (Contrato JUCE APVTS)"]
        Theory["OM-84 Theory (84 Acordes, Strumplate 12, Escalas 36)"]
        ChordMem["ChordMemorySequencer (Hasta 64 pasos)"]
        Inputs["InputHandlers (Pointer/Touch, QWERTY, Web MIDI)"]
    end

    subgraph Audio["Motor Híbrido Web Audio API"]
        Pool["VoicePool (Max 18 voces, Stealing 15ms)"]
        Synth["Analog DSP Synth (Chords, Dual SonicStrings, Solo, Auto-Bass)"]
        Drums["RhythmEngine (Lookahead + 10 Ritmos OM-84)"]
        Neural["NeuralAnalogStage (AudioWorklet GRU + Fallback WaveShaper)"]
        FX["EffectsChain (Spring/Space, Chorus, Tape Echo, Warmth, Limiter, Analyser)"]
        Rec["WavRecorder (16-bit PCM Stereo .wav)"]
    end

    subgraph Offline["Calibración Offline (Python + NumPy Puro)"]
        Samples["training/samples/*.wav"]
        Trainer["train_om84_neural.py"]
        JSONs["assets/models/*.json + js/models/defaultModels.js"]
    end

    Samples --> Trainer --> JSONs
    JSONs --> Synth & Neural
    UI <--> Store
    Inputs --> Store & Theory & ChordMem
    Store --> Synth & Drums & Neural & FX
    Theory --> Synth & Drums
    ChordMem --> Store
    Pool <--> Synth
    Synth & Drums --> Neural --> FX --> Rec
    FX --> Out["Salida Audio + Parlante Reactivo"]
```

---

## 5. Estructura de Carpetas del Proyecto

```text
C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio\
├── AGENTS.md                        # Reglas estrictas para agentes de IA y humanos
├── STATUS.md                        # Estado vivo del proyecto, checklist y variables delicadas
├── .gitignore                       # Excluye training/samples/*.wav y temporales
├── index.html                       # (Fase 5) Interfaz principal OM-84
├── assets/
│   └── models/
│       ├── om84-harmonics.json      # (Fase 2) Perfiles armónicos calibrados
│       └── om84-neural-weights.json # (Fase 3) Pesos GRU compatibles con RTNeural
├── css/
│   └── styles.css                   # (Fase 5) Temas oficiales Ivory/Grey + profundidad 2D
├── docs/
│   ├── MASTER_PLAN.md               # Este documento
│   ├── VST3_JUCE8_PORTING_GUIDE.md  # (Fase 6) Guía para portar a JUCE 8 VST3
│   └── phases/
│       ├── PHASE_01_FOUNDATION_AND_THEORY.md
│       ├── PHASE_02_ANALOG_DSP_ENGINE.md
│       ├── PHASE_03_NEURAL_STAGE_AND_TRAINING.md
│       ├── PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md
│       ├── PHASE_05_OM84_2D_DEPTH_UI.md
│       ├── PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md
│       ├── PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md
│       └── PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md
├── js/
│   ├── app.js                       # (Fase 6) Orquestador principal
│   ├── state/
│   │   └── parameterStore.js        # (Fase 1) Estado centralizado contrato APVTS
│   ├── music/
│   │   ├── theory.js                # (Fase 1/12) 84 acordes, 12 contactos y 36 notas Solo/Harp
│   │   └── chordMemory.js           # (Fase 4) Secuenciador Chord Memory
│   ├── models/
│   │   └── defaultModels.js         # (Fase 2/3) Fallback embebido para file://
│   ├── audio/
│   │   ├── circuitModels.js         # (Fase 8) Ecuaciones exactas de circuitos OM-84 + OM-27 (R,L,C + M083)
│   │   ├── voicePool.js             # (Fase 2) Gestor de polifonía y voice stealing
│   │   ├── synthEngine.js           # (Fase 2/8) Motor dual exacto OM-84 / OM-27
│   │   ├── neuralStage.js           # (Fase 3) Cargador AudioWorklet GRU residual + fallback
│   │   ├── rhythmEngine.js          # (Fase 4/8) Lookahead + 10 ritmos Twin-T + LC 12.78 kHz
│   │   ├── effectsChain.js          # (Fase 4) Rack FX + Limiter + Analyser
│   │   ├── wavRecorder.js           # (Fase 4) Codificador WAV PCM 16-bit
│   │   └── worklets/
│   │       ├── neural-stage-worklet.js # (Fase 3) Inferencia GRU + anti-NaN
│   │       └── recorder-worklet.js     # (Fase 4) Captura PCM en hilo de audio
│   ├── input/
│   │   └── inputHandlers.js         # (Fase 6) QWERTY + Web MIDI API
│   └── ui/
│       ├── knobControl.js           # (Fase 5) Perillas vectoriales con anillo LED
│       └── omnichordUI.js           # (Fase 5) Render interactivo del chasis OM-84
├── scripts/
│   └── serve.js                     # (Fase 1) Servidor HTTP local sin dependencias
├── tests/
│   ├── theory.test.js               # (Fase 1) Pruebas 84 acordes y escalas
│   ├── parameterStore.test.js       # (Fase 1) Pruebas contrato APVTS
│   ├── circuitModels.test.js        # (Fase 8) Pruebas bilineales/M083 circuitos OM-84 y OM-27
│   └── dspContracts.test.js         # (Fase 2/8) Pruebas invariantes DSP y voice pool
└── training/
    ├── train_om84_neural.py         # (Fase 3) Calibración FFT + GRU en numpy puro
    ├── om84_circuit_prototype.py    # (Fase 8) Simulador offline verificable OM-84 + OM-27
    └── samples/                     # Carpeta local para muestras .wav (ignorada en Git)
```

---

## 6. Hoja de Ruta por Fases (Resumen)

Cada fase cuenta con su propio subplan detallado en `docs/phases/` (las fases históricas cerradas están resumidas en `docs/CHANGELOG_ARCHIVE.md`) con tareas atómicas (`T1.1` a `T17.14`), criterios de aceptación y **prompts listos para ejecutar**:

1. **[Fase 1 — Fundamentos, Contrato VST3 y Teoría Musical](phases/PHASE_01_FOUNDATION_AND_THEORY.md):** Servidor local `scripts/serve.js`, `ParameterStore` (APVTS), `theory.js` (84 acordes, 12 contactos, 36 notas) y tests en Node.
2. **[Fase 2 — Motor DSP Analógico OM-84](phases/PHASE_02_ANALOG_DSP_ENGINE.md):** Tablas armónicas calibrables, `voicePool.js` (18 voces + stealing suave) y `synthEngine.js` (Acordes *divide-down*, Doble Voz *SonicStrings*, *Harp Envelope*, `SOLO NOTES` y `AUTO-BASS`).
3. **[Fase 3 — Etapa Neuronal (`AudioWorklet`) y Entrenamiento `numpy`](phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md):** Inferencia GRU ligera en hilo de audio con guardas anti-NaN + fallback `file://` + script Python `numpy` puro para calibrar y entrenar con muestras reales.
4. **[Fase 4 — 10 Ritmos OM-84, Chord Memory, Rack FX y WAV](phases/PHASE_04_RHYTHMS_CHORD_MEMORY_FX_WAV.md):** Secuenciador *lookahead* con los 10 ritmos exactos del OM-84 (`Rock 1/2, Disco, Latin, Country, March, Tango, Blues, Swing, Waltz`), `CHORD MEMORY`, Rack FX boutique y grabador `.wav` 16-bit.
5. **[Fase 5 — Interfaz 2D con Profundidad (`OM-84` Ivory / Grey)](phases/PHASE_05_OM84_2D_DEPTH_UI.md):** Chasis `OM-84` System Two con 2 acabados oficiales reales, 36 botones bicolores con recorrido físico, *strumplate* metálico de 12 contactos, perillas SVG con anillo LED, parlante reactivo y Rack FX estilo *The Synth Palace*.
6. **[Fase 6 — Integración 3 Modos, QWERTY, MIDI, QA y Puente VST3](phases/PHASE_06_PLAY_MODES_INPUTS_QA_VST_BRIDGE.md):** Integración completa de `CHORDS` / `SOLO NOTES` / `HARP ENV`, mapeo QWERTY + Web MIDI, pruebas de estrés de audio y guía oficial de portado a JUCE 8 VST3.
7. **[Fase 7 — Fidelidad Sonora Real (Sin Pitch-Shift Artificial), Auto-Bass, Teclado 12 Notas y Fixes de UI](phases/PHASE_07_FIDELITY_AUTOBASS_UI_POLISH.md):** Eliminación de filtros en cascada que apagan el sonido, calibración multi-zona de arpa (grave/media/aguda) + transitorio cristalino + `chordOrgan` brillante con comparador A/B espectral (sin *pitch-shifting* artificial de un solo sample), `AUTO-BASS CHORD` real y audible (con y sin ritmo + bombeo de acorde), teclado QWERTY cromático de 12 notas tipo piano en `SOLO NOTES` / `HARP ENV`, y fixes de resaltado/foco de matriz **preservando las combinaciones OM-84 de misma fundamental (`C + Cm = Cdim`)**.
8. **[Fase 8 — Motor de Doble Circuito Analógico Exacto (`OM-84` + `OM-27`)](phases/PHASE_08_TRUE_HARDWARE_CHORD_SYNTHESIS.md):** Implementación directa de los dos esquemáticos oficiales de Suzuki validados por prototipo offline (`om84_circuit_prototype.py`): `circuitModels.js` (divisores enteros `M083`/`M5L8253P`, filtros bilineales `IIRFilterNode` exactos, `EXT OUTPUT 132.6 Hz` del OM-27, calidez BJT 2.º orden sin IMD `5.6 Hz`, micro-afinación `440 Hz / VINTAGE`), **Harp Voice 1 LC `1565 Hz` modulado por `4040 Q10`** + **Voice 2 `.022 µF`**, Keyboard `P03`, batería analógica Twin-T (`50/234/1560 Hz`) + ruido LC `12.78 kHz`, desduplicación de `AUTO-BASS`, y selectores `CIRCUIT (OM-84 / OM-27)` + `TUNE (440 / VINTAGE)` en la Barra Studio conservando la GRU como etapa opcional residual.
9. **Fase 9 — Wah Polifónico del Arpa, Color Master Analógico y Loudness:** Wah estéreo por voz de arpa, preamp sweetener y bus glue del máster, normalización de loudness y pruebas de respuesta.
10. **Fase 10 — Motor de Arpa Físico, Fase Divide-Down Coherente y Altavoz 3.5":** Modelado físico del arpa, coherencia de fase divide-down y simulación acústica `OUT LINE / SPEAKER 3.5"` (`outputMode`).
11. **Fase 11 — Motor 100% de Circuito Exacto (Validado en Python):** Sustitución final de aproximaciones por ecuaciones exactas de los esquemáticos OM-84/OM-27 (`circuitModels.js`, arpa y batería Twin-T).
12. **Fase 12 — Comportamiento Real de los 12 Contactos del Strumplate (Wrap-Around No Monótono):** 12 contactos trapezoidales en perspectiva 3D, orientación física arriba=banda 11/abajo=banda 0 y patrones musicales reales de 84 acordes y modo melódico.
13. **Fase 13 — Interfaz Real OM-84 (Silueta + Teclas Diagonales), Barra The Synth Palace y Foley Mecánico:** Chasis 2D fiel, 36 teclas diagonales, barra Studio, 10 ritmos/Chord Memory y foley mecánico real (`buttonFoley.js`, `buttonClicks`).
14. **Fase 14 — Conexión de la UI 3D Fotorrealista (Blender `assets/ui/`) al Motor de Audio:** Escenario 3D con 36 teclas, 12 botones, 6 perillas/8 sliders, 2 LEDs, 12 zonas `SonicStrings` + `MUTE`, layout proyectado y controlador UI puro.
15. **Fase 15 — Pulido Lógico/UI y Escena Blender 3D `18°` v6 PRO:** Perillas centradas, botones 2A/3A, filmstrips de 25 frames, sprites LED y barra Studio colapsable.
16. **Fase 16 — Teclado `KEYBOARD` (OM-84 Mono) / `HARP`, Hovers Exactos, `SonicStrings` Trapecio y Render Final 4K:** Dock de 29 teclas, `keyboardPolyMode`, `melodicMatrixRole`, `showHovers`, assets 4K (`3840×2112`) y filmstrips de perillas (`42 → 43` IDs con Fase 17).
17. **Fase 17 — Remediación de Auditoría, Estabilidad DSP/UI y Endurecimiento:** 43 IDs `PARAM_SCHEMA`, `scripts/check.js`, `serve.js` endurecido, correcciones DSP/CPU/teoría/UI/Python y documentación sincronizada; cierre QA con 15 suites Node.
