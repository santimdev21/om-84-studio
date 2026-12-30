# PHASE 20 — Integración Visual Google Stitch (Desktop + Móvil)

Subplan atómico para `@ejecutor` siguiendo `docs/OPENCODE_VALIDATION_WORKFLOW.md` y `.opencode/commands/run-task.md`.

## Reglas Globales de la Fase (`Prohibido tocar`)

- `js/state/parameterStore.js` (`PARAM_SCHEMA` congelado; `uiLayout.default` permanece `'real'`).
- `js/music/theory.js` (`OM84_ROOTS` en círculo de quintas).
- `js/audio/**` (DSP, worklets, `voicePool.js`, `rhythmEngine.js`, `neuralStage.js`, `effectsChain.js`).
- `assets/models/**`, `training/**`, `blender/**`, `assets/ui/**`.
- **Cero CDN / Tailwind / Google Fonts / Material Symbols:** HTML5 + CSS3 puro + SVG inline, 100% compatible con `file://` y `http://localhost:8084`.
- **Cero `AudioNode` en `js/ui/*`** (*VST3-Ready*).
- **Combinaciones simultáneas intactas:** `C+Cm=Cdim`, `C+C7=Cmaj7`, `Cm+C7=Cm7`, `C+Cm+C7=Caug`.
- **Asserts obligatorios de `tests/appContracts.test.js`:**
  - Mantener `#om84-app` (nunca `omni-app`).
  - Mantener `#fx-rack-toggle[data-param="fxRackOpen"]` (sin `data-action="toggle-fx-rack"`).
  - Mantener `data-param="mainsHumEnabled" aria-pressed="false"`.
  - Mantener `aria-valuenow="0"` en `voiceBlend` y parámetros FX iniciales (`warmth`, `chorusMix`, `delayMix`, `reverbMix`).
  - Mantener `data-action="dismiss-file-notice"` **después** de `</header>`.

## Referencias de Diseño (solo lectura)

- `C:\Users\santi\AppData\Local\Temp\om_84_studio_design_system.md`
- `C:\Users\santi\AppData\Local\Temp\code.html` (Móvil Compact)
- `C:\Users\santi\AppData\Local\Temp\code (1).html` (Móvil Keyboard)
- `C:\Users\santi\AppData\Local\Temp\code (3).html` (Móvil Harp)
- `C:\Users\santi\AppData\Local\Temp\code (5).html` (Desktop)

---

## `T20.1` — Tokens Stitch y Acabado Limpio en CSS (`IVORY` + `GREY`)

- **Archivos permitidos:** `css/styles.css`
- **Prohibido tocar:** `index.html`, `js/**`, `tests/**`, `assets/**`
- **Capa de validación:** **1A (`@validador-rapido`)**

### Qué hacer
1. Actualizar tokens del estudio al estilo cálido *walnut dark*:
   - Fondo: `#19120C` (con degradado cenital cálido sutil).
   - Superficies: `#221A14` (`low`), `#261E18` (`base`), `#312822` (`high`), borde suave `#514537`.
   - Texto: `#F0DFD5` (primario), `#D6C3B2` (secundario).
   - Acento activo global: `#D69A42` (texto `#2A1700`).
   - Indicadores: `GRU` `#4B6E52`, `REC` `#B84A39`.
2. Actualizar `[data-theme="ivory"]`:
   - Chasis `#EDE4D0`, biseles/paneles `#DDD2BA`, teclas claras `#F3EDE0` (`MAJ` + `Dbm, Bbm, Dm, Bm`), teclas oscuras `#76726A` (resto `MIN` + `7TH`), Strumplate `#C7BDAA` (banda activa `#D69A42`).
   - Botones de hardware armonizados: `POWER` / `MEMORY` `#A44B42` (LED `#E05A47`), `BANK` `#476A80`, `A-BASS` / `PLAY` `#3A3834`, ritmos / `REC` / `STEP` / `CLEAR` `#8E8A82`.
3. Armonizar `[data-theme="grey"]`: mantener gris pizarra oficial (`#565B64 → #373B43`) con la misma jerarquía de sombras suaves, sin bordes grises planos y con micro-LEDs limpios.
4. Tipografía sin CDN:
   - `--font-display: "Space Grotesk", "Segoe UI", "Helvetica Neue", Arial, sans-serif;`
   - `--font-sans: "Geist", "Segoe UI", system-ui, -apple-system, sans-serif;`
   - `--font-mono: "Geist Mono", ui-monospace, "Cascadia Mono", Consolas, monospace;`
5. **Eliminar delineados grises de botones:** quitar `border` gris/verdoso de `.chord-key`, `.om84-btn`, `.rhythm-btn`, `.cm-btn` y usar solo relieve por sombra:
   - Teclas claras: `box-shadow: 0 2px 4px rgba(38, 32, 24, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.35);`
   - Teclas oscuras: `box-shadow: 0 2px 4px rgba(38, 32, 24, 0.25), inset 0 1px 0 rgba(255, 255, 255, 0.12);`
6. **Micro-LEDs `6px` sin contorno:** `.status-led` con `width: 6px; height: 6px; border: 0; border-radius: 9999px;`, brillo cálido al estar activo y texto centrado en `POWER`, `MEMORY`, `A-BASS`.
7. **Cabecera derecha alineada:** visor `CHORD / NOTE` con `width: 100%; border-radius: 10px; display: flex; align-items: center; justify-content: space-between; padding: 10px 14px;` alineado al borde exacto de `#strumplate` (12 bandas uniformes).

### Checks y DoD
- `node scripts/check.js` -> `exit 0`.
- Cero CDN / `https://` nuevos en `css/styles.css`.
- `@validador-rapido` -> `VERDICT: APPROVED`.

---

## `T20.2` — Estructura HTML de Barra Studio y Chasis `COMPACT`

- **Archivos permitidos:** `index.html`, `css/styles.css`
- **Prohibido tocar:** `js/**`, `tests/**`, `assets/**`
- **Capa de validación:** **1B (`@validador`)**

### Qué hacer
1. En `<header class="studio-bar">`: mantener todos los IDs y `data-param` (`#fx-rack-toggle[data-param="fxRackOpen"]`, `#rec-wav-btn`, `#studio-setup-toggle`, `#studio-bar-toggle`), asegurar visible el badge **`#hud-neural-badge`** (`GRU`) en el visor central y sustituir `⚙` por `<svg>` inline.
2. Mantener `#file-protocol-notice` con `data-action="dismiss-file-notice"` **fuera** de `<header>`.
3. Mantener intacto `#om84-stage-3d` (vista `OM-84 3D` Blender).
4. Reorganizar `.chassis-left` (vista `COMPACT`) en la jerarquía Stitch:
   - **System & Master:** `POWER` (micro-LED limpio), display BPM y perilla grande `MASTER VOL` + barra `.knob-fill`.
   - **Mixer:** `CHD VOL` (`chordVolume`), `KEYB VOL` (`soloVolume`), `HARP VOL` (`harpVolume`), `RHY VOL` (`rhythmVolume`).
   - **Tone & Timing:** `TEMPO` (`tempo`), `SUSTAIN` (`harpSustain`), `VOICE 1/2` (`voiceBlend`) y mini-visor `#chord-memory-display`.
   - **Control & Memory:** `MEMORY`, `A-BASS`, `REC`, `PLAY`, `STEP`, `CLEAR`.
   - **Rhythm:** `BANK` (`data-param="rhythmBank"`), 5 botones duales de ritmo (Bank A: `ROCK 1`, `ROCK 2`, `DISCO`, `LATIN`, `COUNTRY`; Bank B: `MARCH`, `TANGO`, `BLUES`, `SWING`, `WALTZ`), `SYNCHRO START`, `RHYTHM START`.
5. Mantener `aria-valuenow="0"` en `voiceBlend` y en perillas FX iniciales (`warmth`, `chorusMix`, `delayMix`, `reverbMix`).
6. Mantener `#melodic-keyboard-dock` y `.fx-rack` funcionales.
7. En `.chassis-right`: ubicar `.active-display-wrap` (`CHORD / NOTE`) justo encima de `#strumplate` con ancho idéntico.

### Checks y DoD
- `node scripts/check.js` -> `exit 0` (incluye `tests/appContracts.test.js`).
- Cero CDN / `https://` en `index.html`.
- `@validador` -> `VERDICT: APPROVED`.

---

## `T20.3` — Lógica UI: Ritmos Duales Bank A/B, `.knob-fill` y Deck Móvil

- **Archivos permitidos:** `index.html`, `js/ui/omnichordUI.js`, `tests/appContracts.test.js`
- **Prohibido tocar:** `js/audio/**`, `js/state/parameterStore.js`, `js/music/theory.js`, `js/ui/blenderHardwareUI.js`
- **Capa de validación:** **1B (`@validador`)**

### Qué hacer
1. En `js/ui/omnichordUI.js` (cero `AudioNode`, solo DOM + `ParameterStore`):
   - Sincronizar los 5 botones duales de ritmo con `rhythmBank`:
     - `false` = **Bank A** (`rock1`/`ROCK 1`, `rock2`/`ROCK 2`, `disco`/`DISCO`, `latin`/`LATIN`, `country`/`COUNTRY`).
     - `true` = **Bank B** (`march`/`MARCH`, `tango`/`TANGO`, `blues`/`BLUES`, `swing`/`SWING`, `waltz`/`WALTZ`).
   - Actualizar el ancho de barras `.knob-fill` al cambiar `masterVolume`, `chordVolume`, `soloVolume`, `harpVolume`, `rhythmVolume` y `voiceBlend`.
   - Añadir conmutador de las **4 pestañas del deck móvil** (`LIVE`, `MIXER`, `MEMORY`, `FX`) y el toggle plegable `CTRL` / `FX` (usando atributos `data-mobile-tab` / `aria-selected` / `hidden`, sin tocar `PARAM_SCHEMA`).
   - Verificar limpieza de listeners en `destroy()`.
2. Añadir pruebas en `tests/appContracts.test.js` verificando:
   - Cero URLs `https://` / CDN en `index.html` y `css/styles.css`.
   - Presencia de los 5 pares reales Bank A/B y el badge `#hud-neural-badge`.

### Checks y DoD
- `node scripts/check.js` -> `exit 0`.
- `@validador` -> `VERDICT: APPROVED`.

---

## `T20.4` — Responsive Móvil (`<= 760px`) y `Landscape` (`<= 500px` alto)

- **Archivos permitidos:** `css/styles.css`, `tests/appContracts.test.js`
- **Prohibido tocar:** `js/audio/**`, `js/state/parameterStore.js`, `js/music/theory.js`
- **Capa de validación:** **1B (`@validador`)**

### Qué hacer
1. En `@media (max-width: 760px)`:
   - Ocultar `#om84-stage-3d` y activar automáticamente el chasis `COMPACT` de 1 columna (sin cambiar `PARAM_SCHEMA.uiLayout.default`).
   - Mostrar la barra rápida móvil (`MEM`, `A-BASS`, `RHYTHM`, `MUTE`) y el deck inferior de 4 pestañas (`LIVE`, `MIXER`, `MEMORY`, `FX`).
   - Matriz de 36 botones con scroll horizontal suave (`.no-scrollbar`), etiquetas `MAJ`/`MIN`/`7TH` *sticky* a la izquierda y degradado sutil en el borde derecho indicando scroll.
   - Piano melódico deslizable (`C3–E5`) en `KEYBOARD` / `HARP` con marca sutil superior en teclas `C` (`C3`, `C4`, `C5`) y `STRUMPLATE` de 12 bandas visible en `CHORDS` y `HARP`.
   - Botones táctiles cómodos (`min-height: 40–44px` en controles principales).
2. En `@media (orientation: landscape) and (max-height: 500px)`:
   - Rejilla de 2 columnas en `#om84-chassis`: izquierda = matriz/piano, derecha = `STRUMPLATE` vertical de 12 bandas (`72px`).
   - Header y deck inferior compactos para maximizar el área de toque.

### Checks y DoD
- `node scripts/check.js` -> `exit 0`.
- `@validador` -> `VERDICT: APPROVED`.
- QA manual en escritorio (`OM-84 3D` y `COMPACT`, `IVORY`/`GREY`) y móvil (`390×844` y `844×390`).

---

## `T20.5` — Limpieza Total de Rastros del Diseño Anterior (Global + `COMPACT` + `OM-84 3D` Chrome)

- **Archivos permitidos:** `index.html`, `css/styles.css`, `js/ui/omnichordUI.js`
- **Prohibido tocar:** `js/audio/**`, `js/state/parameterStore.js`, `js/music/theory.js`, `js/ui/blenderHardwareUI.js`, `assets/ui/**`, `#om84-stage-3d` (solo su marco/entorno, no sprites/canvas 3D)
- **Capa de validación:** **1B (`@validador`)**

### Qué hacer (fiel a `C:\Users\santi\AppData\Local\Temp\code (5).html`)

**A. Chrome global compartido (visible también en la página normal `OM-84 3D`):**
1. **Barra Studio superior (`.studio-bar`):**
   - Fondo plano `#221A14` con `border-bottom: 1px solid #514537` (sin brillos/biseles viejos ni gradientes metálicos).
   - Pestañas de modo (`CHORDS`, `KEYBOARD`, `HARP`) en contenedor `#261E18`; activa en `#D69A42` con texto `#2A1700`.
   - Visor OLED central en `#19120C` con badge `GRU` (`#4B6E52`).
   - Botón `▾ STUDIO BAR` (`#studio-bar-toggle`) **centrado debajo** de la barra superior (no flotando a la derecha).
2. **Popover `SETUP` y Rack FX (`.fx-rack`):**
   - Reemplazar estilos skeuomórficos/gradientes metálicos y perillas 3D claras por superficies planas Stitch (`#221A14` / `#261E18` / `#312822`, bordes `1px solid #514537`).
   - **Perillas de todo el estudio (`.omni-knob` en `COMPACT` y `FX RACK`):** círculo plano oscuro `#261E18` con **una sola aguja ámbar `#D69A42`** (sin aro 3D blanco, sin arco exterior viejo, sin aguja roja borgoña). Quitar las cajitas grises con borde alrededor del readout (`80%`, `65%`, `78%`).
3. **Teclado melódico desplegable (`#melodic-keyboard-dock`):**
   - Estilo plano Stitch a juego con `#EDE4D0` / `#DDD2BA` (en `ivory`) o gris pizarra plano (en `grey`), acentos `#D69A42`.

**B. Chasis `COMPACT` (eliminar todo rastro del diseño 2D anterior):**
1. **Eliminar/ocultar elementos viejos:** los 4 `.chassis-screw`, todas las rayas `.panel-rule`, la leyenda `.matrix-legend` (`NATURAL / ALTERADA · 3 filas × 12 raíces · 84 acordes`), la sección `.speaker-section` (`SPEAKER`), la textura metálica cepillada y los números `01..12` de `#strumplate`, y los biseles/sombras 3D pesadas.
2. **Superficies tonales planas:** chasis `#EDE4D0`, bandejas `#DDD2BA` (sin `border`), subtarjetas `#EDE4D0` con sombra mínima (`0 1px 2px rgba(34, 26, 20, 0.08)`).
3. **Panel izquierdo:** `POWER` + `112 BPM` compactos a la izquierda junto al módulo `MASTER`; `MIXER` (`CHD VOL`, `KEYB VOL`, `HARP VOL`, `RHY VOL`) y `TONE & TIMING` (`TEMPO`, `SUSTAIN`, `VOICE 1/2`, `IDLE [00]`) con perillas oscuras planas + `.knob-fill` limpia (y solo texto plano tabular en `TEMPO` y `SUSTAIN`).
4. **Matriz de 36 botones fiel a Stitch / OM-84 real:**
   - **Patrón de color real:** toda la fila `MAJ` clara (`#F3EDE0`); en `MIN` **solo** `Dbm, Bbm, Dm, Bm` claras y el resto oscuras (`#76726A`); toda la fila `7TH` oscura (`#76726A`). Cero bordes/delineados grises.
   - Encabezados de columna (`Db Ab Eb Bb F C G D A E B Gb`) arriba y `MAJ / MIN / 7TH` a la izquierda.
   - Hacer que la matriz **llene toda la altura** del panel central (sin espacio vacío debajo).
5. **`STRUMPLATE` y `MUTE`:** placa lisa mate `#C7BDAA` con **exactamente 12 bandas horizontales limpias**; mover visualmente el botón `MUTE` **debajo** del `STRUMPLATE` (ancho completo, estilo marfil claro `#EDE4D0`).
6. **Cabecera derecha y título:** `SUZUKI · SYSTEM TWO / OM-84` compacto a la izquierda sobre la matriz y visor `CHORD / NOTE` alineado a la derecha con el mismo ancho y radio (`8px–10px`) que el `STRUMPLATE`.
7. **Micro-LEDs `6px` sin contorno** en `POWER`, `MEMORY`, `A-BASS` con texto centrado y sin bordes verdes/grises.

### Checks y DoD
- `node scripts/check.js` -> `exit 0`.
- `@validador` -> `VERDICT: APPROVED`.
- QA visual comparando lado a lado con `code (5).html`: cero tornillos, cero perillas 3D blancas, cero rayas `.panel-rule`, cero `SPEAKER` en `COMPACT`, patrón real de 36 teclas y `STUDIO BAR` centrado en ambas vistas (`OM-84 3D` y `COMPACT`).

---

## `T20.6` — Correcciones Críticas de Proporciones, Barra Plegada, Alineación y Tema `GREY`

- **Archivos permitidos:** `index.html`, `css/styles.css`
- **Prohibido tocar:** `js/**`, `tests/**`, `assets/**`, `#om84-stage-3d` (sprites/canvas 3D)
- **Capa de validación:** **1B (`@validador`)**

### Regla anti-bucle (obligatoria)
- **Reemplazar directamente** las reglas conflictivas del bloque `PHASE 20` existente en `css/styles.css` (NO añadir una nueva capa de overrides al final que vuelva a chocar en especificidad).

### Qué hacer (causas raíz exactas)
1. **Corregir caja negra fantasma al plegar `STUDIO BAR`** (`css/styles.css:4586-4598`):
   - En `[data-studio-bar="collapsed"] .studio-bar`: `background: transparent; border: 0; padding: 0; min-height: 0; height: auto; box-shadow: none;`.
   - En `[data-studio-bar="collapsed"] .studio-bar-content`: `display: none !important;`.
   - En `[data-studio-bar="collapsed"] .studio-bar-toggle`: `margin-top: 0; border-radius: 0 0 8px 8px; border: 1px solid #514537; border-top: 0; background: #261E18; color: #D6C3B2;` (solo queda la pestaña `▲ STUDIO BAR` centrada arriba).
2. **Corregir teclas rascacielos y encajar `COMPACT` en 1 pantalla (`~640–720px`):**
   - En `.chord-matrix`: `flex: 0 0 auto; grid-template-rows: repeat(3, clamp(58px, 7.2vh, 80px)); gap: 6px;`.
   - En `.matrix-frame`: `align-items: center; align-content: center;`.
   - En `.matrix-key`: `height: clamp(58px, 7.2vh, 80px); min-height: 0; max-height: 84px; border-radius: 4px;`.
   - Limitar las 12 bandas de `#strumplate` a altura proporcional para que el chasis completo quepa en escritorio (`1440×900` / `1920×1080`) sin scroll excesivo.
   - Compactar `.chassis-left` (`gap: 8px`, padding `10px`): **`POWER` + `112 BPM`** compactos a la izquierda junto a `MASTER`; **`SYNCHRO` y `START`** compactos en la cabecera derecha de `RHYTHM · BANK A`.
3. **Alinear cabecera derecha `CHORD / NOTE` con `SUZUKI · SYSTEM TWO / OM-84`:**
   - Asegurar que `.active-display-wrap` (`CHORD / NOTE`) quede a la **misma altura** que el título `OM-84`, con el mismo ancho (`width: 100%`) y `border-radius: 8px–10px` que `#strumplate`, haciendo que las bandejas `CHORDS` y `STRUMPLATE` arranquen **al mismo nivel horizontal**.
4. **No romper tema `[data-theme="grey"]`:**
   - Reemplazar los colores hardcodeados `#F3EDE0`, `#76726A` y `#C7BDAA` en la matriz y `#strumplate` por `var(--key-white-hi)`, `var(--key-black-hi)` y `var(--strum-mid)` definidos en ambos temas (`ivory` y `grey`).
5. **LED de `A-BASS` verde sage** (`#4B6E52` / `#45DC78`) cuando `aria-pressed="true"`, y **LED de `POWER` rojo rubí** (`#E05A47`) cuando `power === true`.
6. **Tamaño de perillas `.omni-knob`:** `48px × 48px` en `MASTER VOL` y `40px × 40px` en `MIXER` / `TONE & TIMING`, aguja ámbar `#D69A42` sobre círculo `#261E18` sin cajitas grises en el readout.

### Checks y DoD
- `node scripts/check.js` -> `exit 0`.
- `@validador` -> `VERDICT: APPROVED`.
- QA manual en escritorio (`1440×900` y `1920×1080`): barra plegada sin caja negra, `COMPACT` completo en 1 pantalla, 36 teclas proporcionadas, `CHORDS` y `STRUMPLATE` alineados arriba, `A-BASS` verde y tema `GREY` funcionando.


