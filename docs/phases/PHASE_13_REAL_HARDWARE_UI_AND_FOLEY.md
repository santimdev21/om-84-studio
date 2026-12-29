# Fase 13 — Interfaz Real OM-84 (Silueta + Teclas Diagonales), Barra *The Synth Palace* y Foley Mecánico Real

## 1. Resumen Ejecutivo y Decisiones Aprobadas

Esta fase transforma la experiencia física y visual de **OM-84 Studio** manteniendo **100% intacto el motor DSP de Fase 11–12** y conservando la interfaz anterior como vista seleccionable:

1. **Sonidos mecánicos reales de botones (`assets/sfx/*.wav`):**
   - Ya recortados preservando la resonancia natural completa de la carcasa plástica (solo filtro DC suave `25 Hz`, `4 ms` de pre-contacto real y *fade-out* coseno `22 ms`, ~`88 KB` totales) y verificados auditivamente en `assets/sfx/`:
     - **Acordes presionar (3 *round-robin*):** `chord-down-1.wav`, `chord-down-2.wav`, `chord-down-3.wav` (`165–175 ms`)
     - **Acordes soltar (3 *round-robin*):** `chord-up-1.wav`, `chord-up-2.wav`, `chord-up-3.wav` (`150–155 ms`)
     - **Botones de función / ritmo / barra (3 *round-robin*):** `switch-click-1.wav`, `switch-click-2.wav`, `switch-click-3.wav` (`180–185 ms`)
     - **Interruptor firme `POWER` / `STOP` (2 *round-robin*):** `power-clunk-1.wav`, `power-clunk-2.wav` (`180–185 ms`)
   - Suenan al pulsar cualquier botón **tanto con ratón/táctil como con teclado QWERTY**, en bus directo a `audioCtx.destination` (**sin pasar por FX ni ensuciar la grabación WAV**), con botón `CLICKS ON/OFF` para desactivarlos.
2. **Doble diseño seleccionable (`VIEW: OM-84 REAL | COMPACT`):**
   - **`OM-84 REAL` (por defecto):** chasis con la **silueta asimétrica real del Suzuki OM-84 System Two** (lado izquierdo ancho y curvo con los 4 bloques serigrafiados originales `MASTER CONTROL`, `LEVEL/MODE SELECTION`, `RHYTHM`, `CHORD MEMORY INTERFACE`; centro con logo `OMNICHORD SYSTEM TWO`, **matriz diagonal en paralelogramo de 36 teclas** `MAJOR / MINOR / 7th` y logo `SUZUKI`; derecha-centro con **placa vertical metálica `SonicStrings` de 12 contactos**; extremo derecho estrecho con **rejilla vertical ranurada del altavoz** dejando entrever el cono). Compatible con ambos acabados oficiales (`OM-84 IVORY` y `OM-84 GREY`).
   - **`STUDIO COMPACT`:** conserva el diseño rectangular compacto actual para pantallas pequeñas o preferencia del usuario.
3. **Barra superior oscura tipo *The Synth Palace* (visible por defecto y colapsable):**
   - Agrupa exclusivamente los controles **que no vienen en el OM-84 original** (`VIEW`, `FINISH`, `MODE`, `CIRCUIT OM-84/27`, `TUNE 440/VINTAGE`, `OUT LINE/SPK`, `CLICKS`, `QWERTY`, `MIDI`, `REC WAV` y pestaña/toggle `FX RACK`), con un botón discreto para plegar/desplegar la barra y dejar visible únicamente el instrumento físico.

---

## 2. Arquitectura de Módulos y Parámetros

```mermaid
flowchart LR
    subgraph STATE["ParameterStore (31 -> 34 APVTS aditivos)"]
        P1["uiLayout: 'real' | 'compact' (default 'real')"]
        P2["studioBarOpen: boolean (default true)"]
        P3["buttonClicks: boolean (default true)"]
    end

    subgraph FOLEY["js/audio/buttonFoley.js (Bus Directo)"]
        WAV["assets/sfx/*.wav + base64 file:// bundle"]
        RR["Round-Robin + Micro-Pitch ±2.5%"]
        DEST["audioCtx.destination (fuera de FX y WAV Recorder)"]
        WAV --> RR --> DEST
    end

    subgraph UI["Vista Dual sin Duplicar IDs DOM"]
        TOP["Barra Oscura Colapsable (The Synth Palace)"]
        REAL["[data-ui-layout='real']: Silueta SVG OM-84 + Matriz Diagonal + Rejilla Vertical"]
        COMP["[data-ui-layout='compact']: Layout Rectangular Compacto Existente"]
    end

    STATE --> UI
    UI -- "ratón + teclado QWERTY" --> FOLEY
```

### Invariantes Protegidas (`AGENTS.md`)
- Los **31 parámetros existentes** de `PARAM_SCHEMA` no cambian de ID, tipo ni valor por defecto (solo se añaden 3 parámetros aditivos: `uiLayout`, `studioBarOpen`, `buttonClicks`).
- **Cero dependencias npm**, **patrón UMD sin `import/export` ES6**, 100% funcional tanto en `http://localhost:8084` como abriendo `index.html` por `file://`.
- Todos los IDs DOM y `data-param` / `data-action` existentes permanecen únicos (no duplicar controles entre vista `real` y `compact`: la transformación visual se gobierna por `data-ui-layout` en el contenedor raíz).
- No tocar `circuitModels.js`, `synthEngine.js`, `rhythmEngine.js` ni `theory.js`.

---

## 3. Tareas Atómicas (`T13.1`–`T13.5`)

### T13.1 — Parámetros Aditivos en `parameterStore.js` y Pruebas
- **Archivos:** `js/state/parameterStore.js`, `tests/parameterStore.test.js`
- **Cambios:**
  1. Añadir al final de `PARAM_SCHEMA` (sección Fase 13 aditiva):
     ```js
     // --- Vista Hardware y Foley Mecánico (Fase 13 aditivo) ---
     uiLayout:      { type: 'enum', default: 'real', options: ['real', 'compact'] },
     studioBarOpen: { type: 'boolean', default: true },
     buttonClicks:  { type: 'boolean', default: true },
     ```
  2. Actualizar `tests/parameterStore.test.js`: conteo `31 → 34`, añadir los 3 IDs en `expectedIds` y sus defaults en `expectedDefaults`, y añadir una comprobación de rechazo de enum inválido para `uiLayout`.

#### Prompt atómico (T13.1)
```text
Lee STATUS.md y AGENTS.md en C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio.
Ejecuta únicamente T13.1:
1. En js/state/parameterStore.js, añade estos 3 parámetros aditivos al final de PARAM_SCHEMA sin modificar los 31 existentes:
   - uiLayout: { type: 'enum', default: 'real', options: ['real', 'compact'] }
   - studioBarOpen: { type: 'boolean', default: true }
   - buttonClicks: { type: 'boolean', default: true }
2. Actualiza tests/parameterStore.test.js (conteo 34, expectedIds, expectedDefaults y rechazo de valor inválido para uiLayout).
3. Valida con:
   node --check js/state/parameterStore.js
   node tests/parameterStore.test.js
   node tests/appContracts.test.js
```

---

### T13.2 — Motor de Foley Mecánico Real (`js/audio/buttonFoley.js` + Soporte `file://`)
- **Archivos nuevos:** `js/audio/buttonFoley.js`, `assets/sfx/foleyData.js`, `tests/buttonFoley.test.js`
- **Archivos modificados:** `index.html` (cargar `foleyData.js` y `buttonFoley.js` antes de `app.js`)
- **Especificación exacta:**
  1. Generar `assets/sfx/foleyData.js` (UMD ligero `window.OmniFoleyData`) embebiendo en base64 los **11 archivos `.wav` reales** ya recortados en `assets/sfx/` (`chord-down-1..3`, `chord-up-1..3`, `switch-click-1..3`, `power-clunk-1..2`, ~40 KB totales) para que **incluso abriendo `index.html` por `file://`** (donde Chrome bloquea `fetch`) suenen los samples reales grabados!
  2. Crear `js/audio/buttonFoley.js` (UMD `window.OmniButtonFoley`):
     - Constructor `new OmniButtonFoley(audioCtx, options)` con `outputGain` conectado directo a `audioCtx.destination` (nunca al `effectsChain` ni al `wavRecorder`!).
     - Método `preload()`: en `http://` carga los 11 `.wav` desde `assets/sfx/*.wav` (con fallback automático a `OmniFoleyData` base64 en `file://` o si falla `fetch`) y los decodifica con `audioCtx.decodeAudioData()`.
     - Método `play(kind)` donde `kind` ∈ `'chordDown' | 'chordUp' | 'switch' | 'power'`:
       - Si `!enabled` o `!audioCtx` o el buffer aún no decodificó, retorna silenciosamente (`false`).
       - Selecciona la siguiente variación **round-robin** (evitando repetir el mismo índice dos veces seguidas).
       - Aplica micro-variación orgánica de `playbackRate` (`1.0 ± 0.025`) y ganancia (`±6%`).
       - Ganancias calibradas sutiles y realistas: `chordDown: 0.24`, `chordUp: 0.14`, `switch: 0.28`, `power: 0.34`.
       - Limpia nodos en `source.onended`.
     - Métodos `setEnabled(bool)`, `isEnabled()`, `setVolume(0..1)`, `destroy()`.
  3. Crear `tests/buttonFoley.test.js` probando: UMD, `setEnabled(false)` silencia, round-robin sin repetir inmediatamente, manejo seguro de mocks sin `decodeAudioData` y `destroy()`.

#### Prompt atómico (T13.2)
```text
Lee STATUS.md y AGENTS.md en C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio.
Ejecuta únicamente T13.2:
1. Genera assets/sfx/foleyData.js (UMD -> window.OmniFoleyData / module.exports) con las cadenas base64 de los 11 WAV reales ya recortados en assets/sfx/:
   chord-down-1..3.wav, chord-up-1..3.wav, switch-click-1..3.wav, power-clunk-1..2.wav.
2. Crea js/audio/buttonFoley.js (UMD -> window.OmniButtonFoley / module.exports):
   - Conecta su bus directo a audioCtx.destination (fuera de EffectsChain y WavRecorder).
   - preload() carga los 11 WAV desde assets/sfx/ (en http/https) o desde OmniFoleyData base64 (en file:// o fallback) y decodifica con decodeAudioData.
   - play(kind) soporta 'chordDown', 'chordUp', 'switch' y 'power' con round-robin (sin repetir índice consecutivo), micro-pitch ±2.5% y niveles realistas (0.24 / 0.14 / 0.28 / 0.34).
   - Expone setEnabled(bool), isEnabled(), setVolume(v), destroy().
3. Añade <script defer src="assets/sfx/foleyData.js"></script> y <script defer src="js/audio/buttonFoley.js"></script> en index.html antes de js/app.js.
4. Crea tests/buttonFoley.test.js y valida:
   node --check assets/sfx/foleyData.js
   node --check js/audio/buttonFoley.js
   node tests/buttonFoley.test.js
```

---

### T13.3 — Cableado Global de Foley (Ratón + Teclado QWERTY + Toggle `CLICKS`)
- **Archivos:** `js/app.js`, `js/ui/omnichordUI.js`, `js/input/inputHandlers.js`, `tests/appContracts.test.js`
- **Especificación exacta:**
  1. En `js/app.js`:
     - Instanciar `this.buttonFoley = new OmniButtonFoley(ctx)` al arrancar audio (`_ensureAudioReady`), llamar `preload()` y sincronizar `setEnabled(this.store.get('buttonClicks'))`.
     - Suscribir `buttonClicks` en `ParameterStore` → `this.buttonFoley.setEnabled(val)`.
     - Exponer helper `this._playButtonClick(kind)` y dispararlo en:
       - **Botones de acordes / matriz (`onMatrixKeyDown` → `'chordDown'`, `onMatrixKeyUp` → `'chordUp'`),** cubriendo automáticamente **tanto clics de ratón/táctil como teclas QWERTY** (evitando doble disparo en `keydown` repetido `event.repeat`).
       - **`POWER` y `STOP` / `RHYTHM START` → `'power'`**.
       - **Cualquier otro botón/toggle** (`MEMORY`, `AUTO-BASS`, los 10 ritmos, `SYNCHRO`, `CHORD MEMORY` REC/PLAY/STEP/CLEAR, `MUTE`, `NEURAL`, `REC WAV`, y botones de la barra Studio `MODE`, `CIRCUIT`, `TUNE`, `OUT`, `FINISH`, `VIEW`, `CLICKS`) → `'switch'`.
       - **Strumplate capacitivo:** silencioso al roce (fiel al OM-84 real).
  2. Asegurar en `tests/appContracts.test.js` que la app instancia y opera sin fallar cuando `OmniButtonFoley` está presente o ausente en mocks.

#### Prompt atómico (T13.3)
```text
Lee STATUS.md y AGENTS.md en C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio.
Ejecuta únicamente T13.3:
1. En js/app.js:
   - Instancia OmniButtonFoley al inicializar el AudioContext, llama a preload() y sincroniza con store.get('buttonClicks').
   - Suscribe 'buttonClicks' en ParameterStore para activar/desactivar el foley en vivo.
   - Dispara buttonFoley.play('chordDown') / play('chordUp') al presionar y soltar cualquier botón de la matriz (tanto desde UI/mouse como desde teclado QWERTY, ignorando auto-repeat).
   - Dispara buttonFoley.play('power') al pulsar POWER o RHYTHM START/STOP, y play('switch') al pulsar cualquier otro botón del chasis o barra Studio (MEMORY, AUTO-BASS, ritmos, CHORD MEMORY, MUTE, FX toggles, barra superior).
   - No disparar clicks en el Strumplate (es capacitivo).
   - Limpia buttonFoley.destroy() en destroy().
2. En js/ui/omnichordUI.js: añade 'uiLayout', 'studioBarOpen' y 'buttonClicks' a TRACKED_PARAMS y dispara callback onButtonInteract(kind) (opcional) para botones puramente visuales/UI.
3. Valida con:
   node --check js/app.js
   node --check js/ui/omnichordUI.js
   node tests/appContracts.test.js
   node tests/buttonFoley.test.js
```

---

### T13.4 — Barra Superior Estilo *The Synth Palace* (Visible por Defecto y Colapsable) + Estructura HTML Dual
- **Archivos:** `index.html`, `js/ui/omnichordUI.js`, `css/styles.css`
- **Especificación exacta:**
  1. **Barra superior oscura compacta tipo plugin VST (*The Synth Palace*):**
     - Siempre arriba del instrumento, estética oscura satinada (`#121418`, bordes finos `#2a2f38`, tipografía limpia y LEDs sutiles).
     - Contiene **todos los controles no originales del OM-84**:
       - `VIEW`: `OM-84 REAL` | `COMPACT` (`data-param="uiLayout"`)
       - `FINISH`: `IVORY` | `GREY` (`data-param="theme"`)
       - `MODE`: `CHORDS` | `SOLO` | `HARP` (+ subcontroles contextuales `NOTES/SCALE/ROOT/OCT` y modificadores rápidos)
       - `CIRCUIT`: `OM-84` | `OM-27` (`data-param="circuitProfile"`)
       - `TUNE`: `440 Hz` | `VINTAGE` (`data-param="vintageTuning"`)
       - `OUT`: `LINE` | `SPK 3.5"` (`data-param="outputMode"`)
       - `CLICKS`: toggle ON/OFF (`data-param="buttonClicks"`)
       - `QWERTY`, estado `MIDI`, `REC WAV` y botón para plegar/mostrar `FX RACK`.
     - **Botón colapsable discreto** (`data-param="studioBarOpen"`) en una pestaña delgada superior que permite ocultar la barra y dejar solo el OM-84 flotando sobre el fondo del estudio, y volver a desplegarla con un clic.
  2. **Soporte dual en `#om84-chassis`:**
     - En `omnichordUI.js`, sincronizar `data-ui-layout="real" | "compact"` y `data-studio-bar="open" | "collapsed"` en `.studio-shell` / `document.body`.
     - Añadir dentro de `#om84-chassis` (solo visible cuando `data-ui-layout="real"`) el contorno SVG decorativo de la **silueta exacta del OM-84** (`aria-hidden="true"`, con trazado de líneas finas divisorias estilo Suzuki, logo curvo `OMNICHORD SYSTEM TWO` arriba, logo `S SUZUKI` abajo, y la rejilla de ranuras verticales del altavoz a la derecha).

#### Prompt atómico (T13.4)
```text
Lee STATUS.md y AGENTS.md en C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio.
Ejecuta únicamente T13.4 en index.html y js/ui/omnichordUI.js:
1. Refactoriza el <header class="studio-bar"> en index.html hacia una barra oscura compacta estilo The Synth Palace:
   - Visible por defecto y colapsable mediante un botón toggle con data-param="studioBarOpen" (pestaña superior discreta cuando está plegada).
   - Añade el selector VIEW (OM-84 REAL / COMPACT con data-param="uiLayout") y el toggle CLICKS (data-param="buttonClicks").
   - Mantiene todos los IDs y data-param/data-action existentes sin duplicarlos.
2. Dentro de #om84-chassis en index.html, añade el layer decorativo SVG (aria-hidden="true", solo visible en layout 'real') con:
   - la silueta orgánica asimétrica real del Suzuki OM-84 (ancho curvo a la izquierda, estrecho redondeado a la derecha),
   - las líneas finas divisorias de los 4 bloques izquierdos,
   - el emblema OMNICHORD SYSTEM TWO arriba del centro y S SUZUKI debajo de la matriz,
   - y la rejilla de ranuras verticales del altavoz derecho (sin eliminar el #speaker SVG existente para el modo compact).
3. En js/ui/omnichordUI.js, aplica data-ui-layout y data-studio-bar en el elemento raíz (y document.body) al iniciar y al cambiar uiLayout / studioBarOpen.
4. Valida con:
   node --check js/ui/omnichordUI.js
   node tests/appContracts.test.js
```

---

### T13.5 — Diseño CSS 2D Hardware Real (`OM-84 REAL` Silueta + Matriz Diagonal + `STUDIO COMPACT`)
- **Archivos:** `css/styles.css`
- **Especificación exacta (fiel a la foto real del OM-84 + barra *The Synth Palace*):**
  1. **Barra superior *The Synth Palace*:**
     - Fondo oscuro `#111318` con borde inferior `#272b33`, píldoras compactas con estado activo sutil iluminado, transición suave al plegar (`[data-studio-bar="collapsed"]`) dejando una mini-pestaña superior centrada `"▲ STUDIO BAR"`.
  2. **Modo `[data-ui-layout="real"]` (fiel a la imagen de referencia del OM-84 real):**
     - **Silueta real asimétrica del chasis:** `clip-path` / forma SVG con borde moldeado ABS, sombra ambiental realista sobre una mesa/superficie oscura sutil y luz cenital en los dos acabados (`[data-theme="ivory"]` marfil cálido satinado con serigrafía azul marino/gris, y `[data-theme="grey"]` gris ochentero oficial).
     - **Izquierda curva (4 bloques serigrafiados en columna):**
       - Arriba: `MASTER CONTROL` (botón rojo cuadrado `POWER` + perilla `MASTER VOL`).
       - Segundo: `LEVEL / MODE SELECTION` (perillas `VOICE 1/2`, `HARP SUSTAIN`, `CHORD VOL`).
       - Tercero: `RHYTHM` (botón rojo `RHYTHM START`, rejilla compacta 2×5 de ritmos, `AUTO-BASS`, perillas `TEMPO` y `RHYTHM VOL`).
       - Abajo: `CHORD MEMORY INTERFACE` (botón azul `MEMORY`, botones `REC/PLAY/STEP/CLEAR` + display LED).
     - **Centro:**
       - Logo `OMNICHORD SYSTEM TWO` arriba + visor discreto `CHORD / NOTE`.
       - **Matriz diagonal en paralelogramo de 36 botones** (`MAJOR`, `MINOR`, `7th`): cada fila desplazada progresivamente en diagonal (`row 0: 0px`, `row 1: +11px`, `row 2: +22px`) con líneas oblicuas finas separando las 12 columnas (`Db..F#`), teclas cuadradas/verticales con bisel 3D, hundimiento físico real (`translateY(2px)`) al pulsar y diferenciación visual fiel blanco/gris estilo OM-84 real (conservando `data-root-color="black"`/`"white"`).
       - Logo `S SUZUKI` centrado debajo de la matriz.
     - **Derecha-centro:** placa vertical **`SonicStrings` de 12 contactos** con líneas metálicas horizontales finas, 4 puntos guía de octava a la izquierda y botón `MUTE` integrado arriba.
     - **Extremo derecho estrecho:** **rejilla vertical ranurada** del altavoz (las ranuras dejan entrever sutilmente el cono oscuro que pulsa con el nivel de audio!).
     - **Responsividad:** en pantallas `< 980 px` (tablet/móvil), el chasis escala limpiamente (o hace scroll horizontal suave / sugiere `COMPACT`) sin aplastar botones.
  3. **Modo `[data-ui-layout="compact"]`:**
     - Conserva intactos los estilos actuales del diseño rectangular compacto (para que alternar `OM-84 REAL ↔ COMPACT` sea instantáneo y sin regresiones).

#### Prompt atómico (T13.5)
```text
Lee STATUS.md y AGENTS.md en C:\Users\santi\Documents\Proyectos Avanzados\om-84-studio.
Ejecuta únicamente T13.5 en css/styles.css:
1. Estiliza la barra superior estilo The Synth Palace (oscura, ultracompacta, con estado colapsado [data-studio-bar="collapsed"] que muestra una mini pestaña para reabrirla).
2. Implementa las reglas bajo [data-ui-layout="real"] para recrear fielmente la silueta asimétrica real del Suzuki OM-84 System Two:
   - Chasis moldeado con profundidad 2D, luz cenital y soporte completo para [data-theme="ivory"] y [data-theme="grey"].
   - Bloque izquierdo curvo ordenado como el OM-84 real: POWER/MASTER arriba, perillas SonicStrings/Chord en medio-alto, RHYTHM en medio-bajo y CHORD MEMORY abajo.
   - Matriz central de 36 teclas en DIAGONAL (filas escalonadas en paralelogramo con líneas oblicuas separando las 12 raíces Db..F#, botones con bisel 3D y recorrido físico al pulsar, estilo teclas blancas/grises del OM-84 real).
   - Placa vertical SonicStrings de 12 tiras metálicas finas a la derecha de la matriz y rejilla vertical ranurada del parlante en el extremo derecho estrecho.
3. Conserva el diseño rectangular existente completamente funcional bajo [data-ui-layout="compact"].
4. Verifica responsive en escritorio (1280px–1920px) y pantallas estrechas sin desbordamientos.
5. Ejecuta toda la suite de pruebas (todos los tests/*.test.js) y actualiza STATUS.md marcando la Fase 13 (T13.1–T13.5) completada.
```

---

## 4. Plan de Verificación Integral

### Pruebas Automatizadas
```powershell
node --check js/state/parameterStore.js
node --check assets/sfx/foleyData.js
node --check js/audio/buttonFoley.js
node --check js/ui/omnichordUI.js
node --check js/app.js
node tests/parameterStore.test.js
node tests/buttonFoley.test.js
node tests/theory.test.js
node tests/circuitModels.test.js
node tests/chordMemory.test.js
node tests/dspContracts.test.js
node tests/appContracts.test.js
```

### Verificación Manual (`http://localhost:8084` y `file://`)
1. **Foley real (ratón + teclado QWERTY):** pulsar teclas de acordes (con mouse y con `Q/A/Z`), botones de ritmo, `MEMORY`, `POWER` y barra Studio — deben sonar los 11 samples reales con *round-robin*, apagarse al desactivar `CLICKS`, y **NO aparecer** dentro de una grabación `REC WAV`.
2. **Silueta `OM-84 REAL`:** verificar silueta asimétrica, los 4 bloques izquierdos, las 36 teclas en diagonal, las 12 bandas `SonicStrings` y la rejilla vertical del altavoz tanto en `IVORY` como en `GREY`.
3. **Alternar `OM-84 REAL ↔ COMPACT` y plegar la barra superior:** comprobar que todos los controles siguen funcionando sin perder estado ni audio.
