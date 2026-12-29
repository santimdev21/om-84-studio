# Fase 3 — Etapa Neuronal (`AudioWorklet`) y Pipeline de Entrenamiento en Python (`numpy`)

> **Objetivo de fase:** Construir la capa de modelado neuronal del circuito analógico del OM-84 desde el inicio: una micro-red GRU de 8 unidades ejecutándose en tiempo real dentro de `AudioWorklet` (con protección estricta anti-NaN y formato de pesos compatible con `RTNeural` para el futuro VST3), un fallback automático para `file://`, y un script en Python + `numpy` puro capaz de calibrar los armónicos y entrenar la red en la CPU de 4 hilos de esta PC.
> **Dependencias:** Fase 2 completada.

---

## Tarea `T3.1` — Pesos Neuronales Iniciales Compatibles con `RTNeural` (`assets/models/om84-neural-weights.json`)

- **Archivo a crear:** `assets/models/om84-neural-weights.json` (y sincronizar respaldo en `js/models/defaultModels.js`)
- **Arquitectura de la micro-red:**
  - Entrada escalar (1 muestra de audio) → **Capa GRU de `H = 8` unidades** (`W_z, U_z, b_z, W_r, U_r, b_r, W_h, U_h, b_h`) → **Capa Densa lineal (`8 → 1`)** con conexión residual (`y = x + mix * dense(h)`).
  - Ventaja de la conexión residual: Incluso con pesos iniciales pequeños pre-calibrados, el sonido jamás desaparece ni se vuelve ruido; la red aprende exactamente la **diferencia no lineal analógica** (saturación asimétrica, compresión de rasgueo y color del preamp OM-84).
  - Esquema JSON con metadatos `format: "om84-gru-rtneural-v1"`, `sampleRate: 44100`, `hiddenSize: 8`, `preGain`, `postGain`.

### Prompt para ejecutar `T3.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T3.1 de docs/phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md.

1. Crea `assets/models/om84-neural-weights.json` con el esquema `om84-gru-rtneural-v1`:
   - `hiddenSize`: 8, `sampleRate`: 44100, `residual`: true.
   - Matrices de pesos pre-calibradas suaves y estables (valores acotados con radio espectral < 0.85 para garantizar estabilidad absoluta) que modelen una calidez analógica asimétrica sutil + compresión suave de picos.
2. Actualiza `js/models/defaultModels.js` añadiendo `DEFAULT_NEURAL_WEIGHTS` y `loadNeuralWeights(url)` con fallback automático para `file://`.

Valida que el JSON parsee correctamente y actualiza STATUS.md.
```

---

## Tarea `T3.2` — Procesador `AudioWorklet` Neuronal (`js/audio/worklets/neural-stage-worklet.js`)

- **Archivo a crear:** `js/audio/worklets/neural-stage-worklet.js`
- **Invariantes críticos de seguridad:**
  - `NEURAL_STATE_CLAMP = 4.0` (cada componente de `h[0..7]` se acota a `[-4, 4]`).
  - `NEURAL_OUT_CLAMP = 1.5` (muestra de salida acotada a `[-1.5, 1.5]`).
  - **DC-Blocker** a ~20 Hz (`y[n] = x[n] - x[n-1] + 0.995 * y[n-1]`) por canal.
  - Guarda `if (!Number.isFinite(out))` que resetea estado oculto a `0` y devuelve la señal limpia (*auto-bypass* de emergencia).
  - `AudioParam` suaves para `enabled` (`0|1`) y `drive` (`0..1`), procesando estéreo con dos estados ocultos independientes (`hL`, `hR`) y arreglos `Float32Array` pre-alocados (cero *garbage collection* en el hilo de audio).

### Prompt para ejecutar `T3.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T3.2 de docs/phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md.

Implementa `js/audio/worklets/neural-stage-worklet.js` registrando `om84-neural-stage`:
1. Soporta recepción de pesos JSON vía `this.port.onmessage` (`type: 'loadWeights'`), validando dimensiones y que todos los valores sean finitos antes de activarlos.
2. Pre-aloca todos los `Float32Array` (`hL`, `hR`, `z`, `r`, `hCand`) para cero asignaciones dentro de `process()`.
3. Implementa la celda GRU residual de 8 unidades con `sigmoid` y `tanh`, aplicando estrictamente `NEURAL_STATE_CLAMP = 4.0`, DC-blocker (`R = 0.995`), `NEURAL_OUT_CLAMP = 1.5` y auto-recuperación si apareciera cualquier `NaN`/`Infinity`.
4. `parameterDescriptors`: `enabled` (default 1) y `drive` (default 0.38). Si `enabled < 0.5`, hace bypass limpio manteniendo latencia cero.

Verifica con `node --check js/audio/worklets/neural-stage-worklet.js` y actualiza STATUS.md.
```

---

## Tarea `T3.3` — Envoltorio `NeuralAnalogStage` con Fallback `file://` (`js/audio/neuralStage.js`)

- **Archivo a crear:** `js/audio/neuralStage.js`
- **Comportamiento:**
  - Intenta inicializar `audioCtx.audioWorklet.addModule('js/audio/worklets/neural-stage-worklet.js')`.
  - Si tiene éxito (en `http://localhost:8084` o HTTPS), conecta el `AudioWorkletNode`, carga `om84-neural-weights.json` y reporta `mode = 'worklet-gru'`.
  - Si el navegador bloquea `AudioWorklet` (ej. apertura directa vía `file://`), crea automáticamente un fallback transparente con `WaveShaperNode` (curva asimétrica analógica) + filtro de cuerpo OM-84 (`60 Hz` HPF + `9.8 kHz` LPF) y reporta `mode = 'fallback-analog'` para que el audio nunca falle.

### Prompt para ejecutar `T3.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T3.3 de docs/phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md.

Implementa `js/audio/neuralStage.js` (`window.OmniNeuralStage`):
1. Clase `NeuralAnalogStage(audioCtx)` con `input`, `output` y método `async init(weightsModel)`.
2. Intenta cargar `js/audio/worklets/neural-stage-worklet.js` vía `audioWorklet.addModule`. Si falla (por ejemplo en `file://`), construye automáticamente la cadena de respaldo (`WaveShaperNode` asimétrico + filtro analógico 60Hz..9.8kHz) sin lanzar errores no capturados.
3. Expone `setEnabled(bool)`, `setDrive(0..1)`, `loadWeights(weightsObj)` y `getMode()` (`'worklet-gru'` | `'fallback-analog'`).

Verifica con `node --check js/audio/neuralStage.js` y actualiza STATUS.md.
```

---

## Tarea `T3.4` — Pipeline Offline de Calibración FFT + Entrenamiento GRU en `numpy` Puro (`training/train_om84_neural.py`)

- **Archivo a crear:** `training/train_om84_neural.py`
- **Requisitos estrictos para la PC del usuario (AMD 4 hilos, Python 3.15 + `numpy`, sin PyTorch ni SciPy):**
  - Usa exclusivamente librería estándar de Python (`wave`, `json`, `math`, `pathlib`, `argparse`) + **`numpy`**.
  - **Modo 1 (`--calibrate-harmonics`):** Lee archivos `.wav` de `training/samples/` (por prefijo o subcarpeta: `chord`, `harp1`, `harp2`, `solo`, `bass`), detecta la fundamental por autocorrelación/FFT, mide las magnitudes de los 16 primeros armónicos y actualiza `assets/models/om84-harmonics.json`.
  - **Modo 2 (`--train-neural`):** Genera pares *(señal DSP limpia → señal OM-84 real alineada en fase/nivel)* o usa muestras objetivo, entrena la micro-red GRU residual de 8 unidades con descenso de gradiente / Adam + *gradient clipping* en **`numpy` puro** (tarda ~1–3 min en CPU) y exporta `assets/models/om84-neural-weights.json`.
  - **Sincronización automática (`--sync-defaults`):** Regenera automáticamente `js/models/defaultModels.js` desde ambos `.json`.
  - Incluye modo `--demo-self-test` que sintetiza una señal analógica de prueba en memoria para verificar todo el pipeline aunque `training/samples/` esté vacío.

### Prompt para ejecutar `T3.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T3.4 de docs/phases/PHASE_03_NEURAL_STAGE_AND_TRAINING.md.

Implementa `training/train_om84_neural.py` usando SOLO Python estándar + `numpy` (cero dependencia de PyTorch o SciPy):
1. Lectura robusta de `.wav` PCM 16-bit y 24-bit a `float32` normalizado en `[-1, 1]`.
2. Subcomando/flag `--calibrate-harmonics`: analiza `.wav` en `training/samples/` con `np.fft.rfft`, extrae los primeros 16 armónicos relativos a la fundamental y guarda `assets/models/om84-harmonics.json`.
3. Subcomando/flag `--train-neural`: entrena una celda GRU residual de 8 unidades con BPTT truncado + Adam + clipping de gradientes (garantizando radio espectral seguro y cero NaN) y guarda `assets/models/om84-neural-weights.json` en formato `om84-gru-rtneural-v1`.
4. Flag `--sync-defaults`: actualiza `js/models/defaultModels.js` con el contenido de ambos JSON.
5. Flag `--demo-self-test`: corre una prueba rápida (3 épocas sobre audio sintético de 0.5s) para comprobar que el entrenamiento converge sin NaN y los archivos exportados son válidos.

Verifica con `python -m py_compile training/train_om84_neural.py` y `python training/train_om84_neural.py --demo-self-test` (sin sobreescribir pesos finales o restaurando). Actualiza STATUS.md marcando Fase 3 como DONE.
```
