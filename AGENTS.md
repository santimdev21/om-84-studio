# AGENTS.md — Reglas y Guía Operativa para Agentes de IA y Colaboradores

Este archivo define las reglas obligatorias para cualquier agente de IA o desarrollador humano que trabaje en **OM-84 Studio** (`C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio`).

---

## 1. Protocolo Obligatorio al Iniciar una Sesión

Antes de escribir o modificar **una sola línea de código**, todo agente DEBE:
1. **Higiene de contexto:** No leer archivos grandes de estado o historial (como `STATUS.md` o `docs/CHANGELOG_ARCHIVE.md`) salvo que la subtarea pida actualizarlos o consultar el siguiente ítem `[ ]` pendiente.
2. **Lectura acotada a la subtarea:** Leer únicamente la sección de la tarea activa (`Tx.y`) en `docs/phases/PHASE_XX_*.md` y **solo los archivos listados en la subtarea activa**, respetando estrictamente su lista `Archivos permitidos` y `Prohibido tocar` (sin releer archivos que no han cambiado).
3. **Respetar el alcance atómico:** Trabajar en **una tarea atómica a la vez** (o en el bloque explícitamente pedido por el usuario). No mezclar código de fases futuras ni refactorizar archivos fuera de la lista blanca (*zero scope creep*).

---

## 1.5. Protocolo de Eficiencia y Anti-Bucles

Para minimizar retrabajo y evitar iteraciones redundantes entre ejecución y validación:
1. **Ejecución en lotes:** Leer en paralelo solo los archivos necesarios de `Archivos permitidos` antes de editar; aplicar todas las ediciones de `Tx.y` de forma completa antes de correr checks.
2. **Checks deterministas previos (obligatorio antes de validar):**
   - Ejecutar `node scripts/check.js` (y `python -m py_compile training/<archivo>.py` si se tocaron scripts Python) en un solo comando y confirmar `exit 0`.
   - Verificar que **cero** archivos fuera de `Archivos permitidos` fueron tocados.
   - Comprobar invariantes aplicables (`PARAM_SCHEMA`, `EXP_RAMP_FLOOR`, `AudioNode` prohibido en `js/ui/*`, compatibilidad `file://`, limpieza en `onended`/`destroy()`).
   - Nunca enviar código con fallos locales a validación.
3. **Handoff compacto al revisor:** Entregar el ID `Tx.y`, ruta al subplan, lista exacta de archivos modificados y el resumen compacto del resultado de checks (`exit 0`, truncando logs largos).
4. **Regla de parada ante ambigüedad:** Si una especificación tiene una contradicción o decisión de diseño abierta, **detenerse y preguntar al usuario** en vez de adivinar y entrar en bucle.

---

## 2. Protocolo Obligatorio al Terminar o Pausar una Tarea

Antes de cerrar tu turno o entregar resultados, **toda tarea `Tx.y` debe pasar validación independiente** (según la escalada por capas documentada en `docs/OPENCODE_VALIDATION_WORKFLOW.md`) y luego actualizar `STATUS.md`:
1. **Validación independiente obligatoria:** Tras superar los checks deterministas locales (`exit 0`), invocar la validación de solo lectura correspondiente al riesgo del cambio pasándole el ID `Tx.y`, la ruta al subplan, la lista exacta de archivos modificados y el resumen compacto de checks.
   - Si la validación devuelve **`VERDICT: CHANGES_REQUESTED`**, corregir **todos** los hallazgos bloqueantes en un solo lote, re-correr `node scripts/check.js` y re-validar (respetando el límite de ciclos y la compuerta manual para escalada crítica). Si persisten bloqueos tras agotarse los ciclos, **detenerse**, no marcar `[x]`, documentar los hallazgos en `STATUS.md` Sección 4 y consultar al usuario.
   - Solo si devuelve **`VERDICT: APPROVED`**, continuar con el paso 2.
2. Marcar `[x]` únicamente en las tareas que cumplan la **Definición de Terminado (DoD)** (código funcional + checks en `exit 0` + validación aprobada).
3. Actualizar la tabla de **Resumen de Progreso por Fases** (porcentaje y estado `PENDING` / `IN_PROGRESS` / `DONE`).
4. En la sección **Funciones por Resolver / Pendientes Técnicos**, anotar explícitamente:
   - Cualquier función dejada como *stub*, *placeholder* o pendiente de integración en una fase posterior (usando además en el código el comentario `// TODO(Tx.y): descripción breve`).
   - Cualquier advertencia menor, bug detectado, limitación de navegador o decisión técnica nueva.
5. Añadir una fila en el **Registro de Sesiones (Session Log)** con fecha, qué se completó, el resultado de validación y cuál es el siguiente `Tx.y` exacto.

*(Ver flujo completo por capas en `docs/OPENCODE_VALIDATION_WORKFLOW.md`.)*

---

## 3. Variables, Constantes y Contratos Delicados (ZONA PROTEGIDA)

**PROHIBIDO** alterar los siguientes contratos o valores sin aprobación explícita del usuario y prueba de regresión:

1. **`PARAM_SCHEMA` (`js/state/parameterStore.js`):**
   - Los IDs de parámetros (ej. `harpSustain`, `voiceBlend`, `masterVolume`, `neuralEnabled`, etc.) son el contrato compartido con el futuro **VST3 en JUCE 8 (`AudioProcessorValueTreeState`)**.
   - Puedes añadir nuevos parámetros si una fase lo requiere, pero **nunca renombres ni cambies el significado de un ID ya creado**.
2. **`OM84_ROOTS` (`js/music/theory.js`):**
   - Debe mantenerse estrictamente en círculo de quintas del hardware OM-84:
     `['Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'Gb']`.
3. **Constantes de Seguridad de Audio:**
   - `EXP_RAMP_FLOOR = 0.0001`: Nunca pasar `0` o valores negativos a `exponentialRampToValueAtTime` (lanza `RangeError` en Web Audio).
   - `MAX_HARP_VOICES = 18`: Tope protector para CPUs de 4 hilos; cualquier aumento debe probarse bajo rasgueo rápido continuo sin cortes (*glitches*).
   - `NEURAL_STATE_CLAMP = 4.0` y `NEURAL_OUT_CLAMP = 1.5` en `neural-stage-worklet.js`: Impiden explosiones `NaN`/`Infinity` en la red recurrente GRU. **Nunca eliminar el DC-blocker de 20 Hz ni las guardas `Number.isFinite()`.**
   - `LOOKAHEAD_MS = 25` y `SCHEDULE_AHEAD_SEC = 0.1` en `rhythmEngine.js`: Garantizan reloj sin *jitter* para 4/4, Waltz 3/4 y Swing.
4. **Identidad y Temas del Chasis:**
   - El nombre en el chasis es **`OM-84`**.
   - Los temas visuales oficiales del chasis son estrictamente los **2 acabados reales del OM-84**: `ivory` (Marfil) y `grey` (Gris Pizarra). No inventar temas de fantasía fuera de estos dos acabados.
5. **Combinaciones Simultáneas OM-84 (Misma Fundamental):**
   - **PROHIBIDO romper** la combinación de 2 o 3 filas de una misma columna fundamental (`C + Cm = Cdim`, `C + C7 = Cmaj7`, `Cm + C7 = Cm7`, `C + Cm + C7 = Caug`). Al limpiar resaltados en otras columnas, siempre deben permanecer activos todos los botones combinados de la columna actual.
6. **Fidelidad Sonora Real (Sin Pitch-Shifting Artificial):**
   - **PROHIBIDO** estirar/pitchear un único sample a lo largo de varias octavas (deforma formantes y envolventes). Para fidelidad real usar síntesis multi-zona calibrada por registro (grave/media/aguda) + etapa neuronal, o en un futuro opcional *multi-sample* real nota por nota (máximo ±1 semitono).

---

## 4. Reglas de Arquitectura y Calidad de Código

### A. Separación estricta "VST3-Ready"
- La capa UI (`js/ui/*`, `index.html`) **nunca** crea ni manipula nodos `AudioNode` directamente.
- Toda interacción de UI emite cambios al `ParameterStore` o invoca métodos de alto nivel en el controlador (`app.js` -> `synthEngine` / `rhythmEngine` / `effectsChain`).
- Esto asegura que en el futuro toda la UI pueda montarse dentro de `JUCE 8 WebBrowserComponent` reemplazando solo el backend de audio.

### B. Compatibilidad Dual (`http://localhost:8084` y `file://`)
- La aplicación **debe funcionar en modo completo** ejecutando `node scripts/serve.js` (`AudioWorklet` Neural + `Web MIDI` + carga viva de `.json`).
- La aplicación **NO debe romperse** si el usuario abre `index.html` directamente por `file://` (debe caer con gracia a `js/models/defaultModels.js` y un fallback `WaveShaperNode` calibrado, mostrando un aviso discreto si `AudioWorklet` o `Web MIDI` requieren `localhost`).

### C. Higiene de Memoria y Audio sin Clics
- Todos los osciladores y buffers temporales deben llamar a `.disconnect()` en su evento `onended` (o dentro de `voicePool.js`) para evitar fugas de memoria.
- Todo inicio y corte de nota usa rampas cortas anti-clic (`3–15 ms`), nunca cambios instantáneos de ganancia de `0` a `1` o de `1` a `0`.
- Al cambiar entre los 3 modos (`CHORDS`, `SOLO NOTES`, `HARP ENV`) o apagar `POWER`, ejecutar siempre `panicAllNotesOff()` para que ninguna nota quede colgada.

### D. Entorno y Cero Dependencias Pesadas
- **Web App:** HTML5 + CSS3 + JS modular (sin `npm install` obligatorio ni bundlers pesados). Cargar scripts de forma compatible con ejecución local.
- **Entrenamiento / Calibración (`training/`):** Python 3 + **`numpy` puro** (sin exigir `torch`, `scipy` ni GPU, respetando el hardware de 4 hilos de esta PC). Si en el futuro se añade un notebook opcional para Colab/PyTorch, debe ser completamente aparte y producir exactamente el mismo esquema JSON `om84-neural-weights.json`.

---

## 5. Definición de Terminado (Definition of Done — DoD)

Una tarea `Tx.y` solo puede marcarse como `[x]` en `STATUS.md` cuando:
1. Todos los archivos prometidos por la tarea existen y están en su ruta exacta.
2. Todos los archivos `.js` modificados pasan `node --check <archivo>`.
3. Si la tarea tiene pruebas unitarias (`tests/*.test.js`), todas pasan con código de salida `0`.
4. Si la tarea toca Python (`training/*.py`), pasa `python -m py_compile <archivo>`.
5. No se introdujeron regresiones en contratos de `STATUS.md` Sección 3.
6. La validación independiente emitió `VERDICT: APPROVED`.
7. `STATUS.md` fue actualizado (checkbox, progreso, pendientes y *Session Log* con el veredicto).

---

## 6. Sugerencias para Continuidad y Trabajo en Equipo (IA + Humano)

- **Notas de relevo (*Handoff*):** Si una tarea queda a medias por límite de turno o por esperar decisión del usuario, anota exactamente en `STATUS.md` Sección 4 qué falta y en qué archivo/línea quedó.
- **Etiquetas estandarizadas en código:**
  - `// TODO(Tx.y):` trabajo planificado para una tarea posterior.
  - `// INVARIANT:` explica por qué un número o guarda matemática no debe cambiarse.
  - `// VST3-BRIDGE:` marca puntos exactos donde se conectará `window.__JUCE__` en la futura versión VST3.
- **Auditar antes de optimizar:** En DSP y CSS, priorizar primero corrección auditiva/visual y estabilidad en CPU de 4 hilos; nunca sacrificar latencia o legibilidad por efectos cosméticos innecesarios.
- **No inventar samples con derechos de autor:** Nunca incluir archivos `.wav` de terceros dentro del repositorio. Solo almacenar parámetros/pesos aprendidos (`.json`) y mantener `training/samples/` excluido si se usa Git (`.gitignore`).
