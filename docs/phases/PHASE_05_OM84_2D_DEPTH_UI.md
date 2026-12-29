# Fase 5 — Interfaz Visual 2D con Profundidad (`OM-84` Ivory / Slate Grey + Rack Studio)

> **Objetivo de fase:** Construir una interfaz visual de nivel de plugin comercial (estética **2D con profundidad estilo *The Synth Palace***) modelada sobre el chasis icónico del **Suzuki Omnichord OM-84 System Two**, usando exclusivamente los **2 acabados oficiales reales** (`Ivory` y `Slate Grey`), el logo **`OM-84`** en el chasis, matriz de 36 botones bicolores tipo piano, *strumplate* metálico de 13 bandas, perillas SVG con anillo LED, parlante reactivo y Rack FX boutique inferior.
> **Dependencias:** Fases 1–4 completadas (o puede desarrollarse contra `ParameterStore` y `OmniTheory` ya terminados).

---

## Tarea `T5.1` — Estructura Semántica HTML (`index.html`)

- **Archivo a crear:** `index.html`
- **Secciones exactas:**
  1. **Barra Studio Superior (discreta, oscura estilo consola):**
     - Selector de los **3 modos** (`CHORDS` | `SOLO NOTES` | `HARP ENV`).
     - Controles contextuales: en `CHORDS` muestra modificadores rápidos de 84 acordes (`MAJ7`, `m7`, `DIM`, `AUG`); en `SOLO NOTES` / `HARP ENV` muestra selector `CHROMATIC / SCALE`, escala, raíz y octava (`-1 / 0 / +1`).
     - Selector oficial de acabado del chasis: **`OM-84 IVORY`** | **`OM-84 GREY`**.
     - Toggle de etiquetas `QWERTY`, indicador de estado `MIDI`, botón `REC WAV` con temporizador y aviso sutil si corre en `file://` (sugiriendo `node scripts/serve.js` para `AudioWorklet` + `Web MIDI`).
  2. **Chasis Principal `OM-84` (Silueta orgánica contorneada System Two):**
     - **Panel Izquierdo Superior:** `MEMORY` (amarillo), `AUTO-BASS / MANUAL` (rojo), `CHORD MEMORY` (`REC`, `PLAY`, `STEP`, `CLEAR` + mini pantalla LED), y perillas `VOICE 1/2`, `HARP SUSTAIN`, `HARP VOL`, `CHORD VOL`.
     - **Panel Izquierdo Medio (`RHYTHM`):** Los **10 ritmos exactos del OM-84** en 2 filas de 5 (`ROCK 1, ROCK 2, DISCO, LATIN, COUNTRY` / `MARCH, TANGO, BLUES, SWING, WALTZ`), `SYNCHRO START`, `RHYTHM START` (amarillo + LED de tempo), `TEMPO` (con visor BPM) y `RHYTHM VOL`.
     - **Panel Izquierdo Inferior:** `POWER` (rojo + LED encendido) y perilla grande `MASTER VOL`.
     - **Centro:** Matriz inclinada de **36 botones bicolores** (12 columnas `Db..Gb` × 3 filas `MAJOR / MINOR / 7TH`) + visor LED de acorde/nota activa + tipografía retro **`OM-84`** / `SYSTEM TWO`.
     - **Derecha:** **Strumplate metálico de 13 bandas** (con contenedor de zonas táctiles + pad superior derecho `MUTE`) y **rejilla circular perforada del parlante** en SVG.
  3. **Rack FX Boutique Inferior (estilo *The Synth Palace*):**
     - 5 módulos de hardware 2D con profundidad: **`NEURAL ENGINE`** (`ON/OFF` + `DRIVE` + badge `GRU / ANALOG`), **`WARMTH`** (`LO-FI`), **`DIMENSION CHORUS`**, **`TAPE ECHO`** (`MIX` + `TIME`), **`SPACE REVERB`** + vúmetro estéreo LED.
  4. Carga ordenada de todos los scripts en `js/...` (sin `type="module"` para compatibilidad con `file://`).

### Prompt para ejecutar `T5.1`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T5.1 de docs/phases/PHASE_05_OM84_2D_DEPTH_UI.md.

Crea `index.html` limpio, accesible (atributos `aria-label`, `data-param`, `data-theme="ivory"`) y sin dependencias CDN externas:
- Incluye la Barra Studio superior (3 modos `CHORDS / SOLO NOTES / HARP ENV`, controles contextuales, selector oficial `OM-84 Ivory` / `OM-84 Grey`, `QWERTY`, `MIDI`, `REC WAV`).
- Incluye el chasis principal `OM-84` con todos los paneles del System Two: `MEMORY`, `AUTO-BASS`, `CHORD MEMORY`, perillas (`VOICE 1/2`, `HARP SUSTAIN`, `HARP VOL`, `CHORD VOL`, `TEMPO`, `RHYTHM VOL`, `MASTER VOL`), 10 ritmos exactos en 2 filas, `POWER`, contenedor de matriz de 36 botones, logo `OM-84`, strumplate de 13 bandas + pad `MUTE`, y parlante SVG.
- Incluye el Rack FX Boutique inferior (`NEURAL ENGINE`, `WARMTH`, `DIMENSION CHORUS`, `TAPE ECHO`, `SPACE REVERB`, vúmetro LED).
- Incluye las etiquetas `<script defer>` en orden correcto de dependencias hacia `js/app.js`.

Valida que todos los IDs y atributos `data-param` coincidan con `PARAM_SCHEMA` de `js/state/parameterStore.js` y actualiza STATUS.md.
```

---

## Tarea `T5.2` — Hoja de Estilos 2D con Profundidad y 2 Temas Reales (`css/styles.css`)

- **Archivo a crear:** `css/styles.css`
- **Requisitos visuales de alto nivel (inspirado en *The Synth Palace* + hardware OM-84):**
  - **Estudio envolvente:** Fondo oscuro elegante con iluminación cenital radial sutil, micro-textura SVG inline (`feTurbulence` al 2.5%) y sombra de contacto profunda bajo el chasis `OM-84`.
  - **2 Temas Oficiales Reales del OM-84 (y solo estos 2):**
    - `[data-theme="ivory"]`: Marfil cálido satinado (`#F4F1E8` → `#DCD5C4`), líneas de panel azul marino/borgoña, botones naturales crema marfil y botones alterados gris-carbón suave.
    - `[data-theme="grey"]`: Gris pizarra oficial (`#565B64` → `#373B43`), serigrafía nítida plata/marfil, acentos borgoña/ámbar y botones bicolores de alto contraste.
  - **Profundidad física 2D:**
    - Chasis con contorno tipo gota/guitarra OM-84, bisel exterior realista y sombreado superior/inferior.
    - Botones con recorrido físico (`translateY(2px)` al pulsar), *highlight* `1px` superior, sombra base y micro-brillo LED activo.
    - *Strumplate* cobrizo/champagne con textura de franjas metálicas, brillo suave al deslizar el dedo/mouse y rastro reactivo por banda.
    - Rack FX inferior con paneles oscuros cepillados, separadores metálicos, LEDs con `box-shadow` tipo *bloom* y vúmetro segmentado.
  - **Responsividad:** Se adapta fluidamente desde pantallas `1280×720` hasta `4K` sin desbordes ni solapamientos.

### Prompt para ejecutar `T5.2`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T5.2 de docs/phases/PHASE_05_OM84_2D_DEPTH_UI.md.

Crea `css/styles.css` implementando una estética profesional 2D con profundidad (estilo The Synth Palace) para el chasis `OM-84` y su Rack FX:
1. Define estrictamente los 2 temas oficiales reales del OM-84: `[data-theme="ivory"]` y `[data-theme="grey"]` usando variables CSS.
2. Da volumen real en 2D mediante luz cenital, biseles `inset 0 1px 0`, sombras multicapa, micro-textura sutil y recorrido físico (`translateY(2px)`) en todos los botones.
3. Estiliza fielmente la matriz inclinada de 36 botones bicolores (distinguiendo teclas naturales y alteradas como en el OM-84), el strumplate metálico cobrizo de 13 bandas con brillo activo por tira, la rejilla circular perforada del parlante y las pantallas LED retro.
4. Estiliza el Rack FX boutique inferior con estética de hardware moderno oscuro, anillos LED en perillas y vúmetro segmentado.
5. Garantiza layout responsivo limpio sin scroll horizontal en viewports >= 1024px y usabilidad táctil (`touch-action: none` en strumplate y perillas).

Actualiza STATUS.md al terminar.
```

---

## Tarea `T5.3` — Perillas Vectoriales SVG Interactivas (`js/ui/knobControl.js`)

- **Archivo a crear:** `js/ui/knobControl.js`
- **Interacción de nivel de plugin VST:**
  - Arrastre vertical suave (`PointerEvent` + `setPointerCapture`), ajuste fino manteniendo `Shift`, rueda del mouse y **doble clic para volver al valor por defecto** (`store.reset(paramId)`).
  - Renderiza un SVG nítido con sombra proyectada fija (la luz nunca gira con la perilla!), cuerpo cilíndrico rotatorio con línea indicadora y **arco LED progresivo** alrededor (`-135°` a `+135°`).
  - Lee/escribe únicamente a través de `ParameterStore` (respetando la regla VST3-Ready).

### Prompt para ejecutar `T5.3`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T5.3 de docs/phases/PHASE_05_OM84_2D_DEPTH_UI.md.

Implementa `js/ui/knobControl.js` (`window.OmniKnobControl`):
1. Inicializa automáticamente todos los elementos `.omni-knob[data-param]` generando un SVG nítido con: arco de fondo, arco LED progresivo (`-135°..+135°`), sombra base fija (no rota) y capuchón giratorio con indicador.
2. Soporta arrastre vertical con `setPointerCapture`, precisión fina con `Shift`, rueda del mouse y doble clic para `store.reset(paramId)`.
3. Sincronización bidireccional con `ParameterStore` (si cambia el parámetro desde código/MIDI/reset, la perilla actualiza su ángulo y tooltip al instante).

Verifica con `node --check js/ui/knobControl.js` y actualiza STATUS.md.
```

---

## Tarea `T5.4` — Controlador de Interfaz del Chasis OM-84 (`js/ui/omnichordUI.js`)

- **Archivo a crear:** `js/ui/omnichordUI.js`
- **Responsabilidades:**
  - Genera dinámicamente los **36 botones bicolores** de la matriz (etiquetas adaptables: en `CHORDS` muestra raíz + calidad + hint QWERTY; en `SOLO NOTES` / `HARP ENV` muestra el nombre de la nota `C3..B5` + hint QWERTY).
  - Genera las **13 bandas del Strumplate** con detección continua de glissando (`pointerdown` + `pointermove` usando `document.elementFromPoint` / cálculo de índice por coordenada `Y`, funcionando igual con mouse y pantalla táctil sin disparar la misma banda dos veces seguidas hasta cambiar de banda) + estela visual con fade suave + botón `MUTE`.
  - Actualiza LEDs (`POWER`, `MEMORY`, `AUTO-BASS`, `SYNCHRO`, pulso de `RHYTHM`, `CHORD MEMORY` y `REC WAV`), pantallas LED de acorde/nota/BPM, vúmetro del Rack FX y pulso sutil del parlante vía `requestAnimationFrame` solo cuando `power === true`.
  - **Cero llamadas directas a `AudioNode`** — solo invoca callbacks de alto nivel (`onChordPress`, `onChordRelease`, `onSoloNoteOn`, `onSoloNoteOff`, `onStrumBand`, `onMuteHarp`, `onRecToggle`) y `ParameterStore`.

### Prompt para ejecutar `T5.4`
```text
Lee primero STATUS.md y AGENTS.md.
Ejecuta únicamente la tarea atómica T5.4 de docs/phases/PHASE_05_OM84_2D_DEPTH_UI.md.

Implementa `js/ui/omnichordUI.js` (`window.OmniUI`):
1. Construye dinámicamente la matriz inclinada de 36 botones bicolores (12 columnas `OM84_ROOTS` x 3 filas) adaptando sus etiquetas al `playMode` actual (`chords` vs `solo`/`harp_env`) y al toggle `showQwerty`.
2. Construye el strumplate de 13 bandas con soporte de glissando continuo por puntero/touch (dispara cada banda al cruzar su coordenada Y sin repeticiones indeseadas, iluminando con estela fade) + pad `MUTE`.
3. Conecta botones del chasis (`POWER`, `MEMORY`, `AUTO-BASS`, 10 ritmos, `SYNCHRO`, `RHYTHM START`, `CHORD MEMORY` REC/PLAY/STEP/CLEAR) y botones del Rack FX / Barra Studio hacia `ParameterStore` y callbacks del controlador.
4. Implementa bucle `requestAnimationFrame` liviano (activo solo con `power === true`) para animar el vúmetro LED del Rack FX y el pulso sutil del parlante usando `getOutputLevel()`.
5. Respeta la regla estricta VST3-Ready: CERO manipulación de Web Audio dentro de este archivo.

Verifica con `node --check js/ui/omnichordUI.js` y actualiza STATUS.md (marcando Fase 5 como DONE).
```
