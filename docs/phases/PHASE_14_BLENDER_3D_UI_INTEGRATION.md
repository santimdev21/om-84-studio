# Fase 14 — Conexión de la UI 3D Fotorrealista (Blender) al Motor de Audio OM-84 Studio

## 1. Resumen Ejecutivo y Decisiones Consensuadas

Esta fase conecta el paquete de assets 3D fotorrealistas ya renderizado y empaquetado en `assets/ui/` (`om84-ivory-base.webp`, `om84-grey-base.webp`, `om84-ivory-sprites.webp`, `om84-grey-sprites.webp`, `studio-desk-walnut.webp`, `om84-layout.json` y `om84Layout.js`, ~`711 KB` totales) al motor DSP de **OM-84 Studio**, preservando **100 % intacto** el motor de audio (Fases 8–12), el foley mecánico real (Fase 13), el contrato `VST3-Ready` (`PARAM_SCHEMA`) y la compatibilidad dual `http://localhost:8084` + `file://`.

Decisiones aprobadas con el usuario:
1. **Vistas (`VIEW` / `uiLayout`):** la nueva UI 3D fotorrealista reemplaza la silueta SVG de `'real'` (`OM-84 REAL`), manteniendo `'compact'` (`COMPACT`) como vista ligera alternativa. No se alteran las opciones de `uiLayout` (`'real' | 'compact'`).
2. **Perilla doble `KNOB_CHORD_DUAL` (`keyboard` / `chords`):** añadir `soloVolume` (`0..1`, default `0.78`) a `PARAM_SCHEMA` para el anillo exterior (`keyboard` → `synth.soloBus`), y `chordVolume` para el capuchón interior (`chords` → `synth.chordBus`). Volumen independiente; el cambio entre `CHORDS` / `SOLO NOTES` / `HARP ENV` se mantiene en la Barra Studio sin saltos automáticos.
3. **Sección `RHYTHM` (`BTN_RHYTHM_BANK` + 5 botones duales + `BTN_AUTOBASS`):**
   - Añadir `rhythmBank` (`boolean`, default `false`) a `PARAM_SCHEMA`.
   - Los 5 botones duales arrancan/detienen el ritmo directamente (inactivo → selecciona según banco y arranca; activo → detiene; cambiar banco en marcha conmuta al ritmo par `rock1 ↔ march`, `rock2 ↔ tango`, `disco ↔ blues`, `latin ↔ swing`, `country ↔ waltz`).
   - `BTN_AUTOBASS` abajo (`auto bass sync`) activa `autoBass = true` y, si se pulsa un ritmo sin acorde sonando, arma `synchroStart = true` (esperando el primer acorde como en el OM-84 real). Además se expone un pill indicador/toggle `SYNCHRO` en la Barra Studio.
4. **Sección `CHORD MEMORY INTERFACE` (4 botones duales) + Chord Hold (`memory`):**
   - Doble función fiel al OM-84 real controlada por `chordMemoryMode` (`BTN_MEM_POWER`, `off`/`on` + `LED_MEMORY`) y `chordMemoryRepeat` (`repeat` ON/OFF en `chordMemory.js`):
     - **`off` (arriba):** `BTN_MEM_REC` = `playback` (`PLAY/STOP`), `BTN_MEM_DEL` = `repeat` (bucle ON/OFF), píldora negra `BTN_MEM_ENTER` = `playback` (`STEP` manual).
     - **`on` (abajo, `LED_MEMORY` encendido):** `BTN_MEM_REC` = `record` (`REC` ON/OFF), `BTN_MEM_DEL` = `delete` (borra último paso; `Shift+clic` o pulsación larga `650 ms` limpia toda la secuencia), píldora negra `BTN_MEM_ENTER` = `enter` (confirma/repite el acorde actual en la secuencia).
   - Retención simple de acorde (`memory` / `HOLD`): disponible como pill en la Barra Studio, teclado (`Tab`) y MIDI, con accesibilidad completa por ratón, táctil y teclado en todos los controles 3D.
5. **Escenario 3D, HUD, Colorway `BR`/`RB` y Fondo Nogal:**
   - Tira HUD discreta en la Barra Studio (`#hud-chord`, `#hud-bpm`, `#hud-memory`).
   - Tooltip flotante `#om84-hw-tooltip` al arrastrar/enfocar perillas (distinguiendo anillo exterior e interior en las 2 perillas dobles).
   - Selector `BTNS` (`buttonColorway`: `'blue-red'` | `'red-blue'`) en la Barra Studio usando los sprites `_BR_` / `_RB_` ya empaquetados.
   - Fondo `assets/ui/studio-desk-walnut.webp` con viñeta radial oscura en `OM-84 REAL`, y etiquetas QWERTY sutiles solo cuando `QWERTY=ON`.

---

## 2. Arquitectura e Invariantes Protegidas

```mermaid
flowchart TB
    ASSETS["assets/ui/ (om84Layout.js + 5 WebP)"] --> B3D["js/ui/blenderHardwareUI.js (Vista OM-84 REAL)"]
    STORE["ParameterStore (34 -> 39 IDs APVTS)"] <--> OUI["js/ui/omnichordUI.js (Orquestador UI + COMPACT)"]
    STORE <--> B3D
    STORE <--> INP["js/input/inputHandlers.js (QWERTY + Web MIDI)"]
    STORE <--> APP["js/app.js (Orquestador Audio)"]
    CM["js/music/chordMemory.js (+repeat ON/OFF, +appendStep)"] <--> OUI
    CM <--> B3D
    CM <--> APP
    OUI <--> B3D
    OUI -- "callbacks" --> APP
    INP -- "callbacks" --> APP
    APP --> AUDIO["synthEngine + rhythmEngine + neuralStage + effectsChain + buttonFoley"]
```

- **Zona protegida (`AGENTS.md` §3):** los **34 IDs existentes** de `PARAM_SCHEMA` no cambian de nombre, tipo, rango ni default. Solo se añaden 5 IDs aditivos (`39` totales).
- **Separación VST3-Ready:** cero nodos `AudioNode` en `js/ui/*` (`blenderHardwareUI.js`, `omnichordUI.js`, `knobControl.js`).
- **Dualidad `localhost` + `file://`:** cero `import/export` ES6, todo UMD con `<script defer>` en `index.html`, y `.webp` / `.jpg` añadidos a `MIME_TYPES` en `scripts/serve.js`.
- **Cero IDs DOM duplicados:** `#om84-stage-3d` (vista `real`) y `.chassis-grid` (vista `compact`) coexisten con IDs estrictamente distintos.
- **No tocar:** `js/audio/circuitModels.js`, `js/audio/synthEngine.js`, `js/audio/rhythmEngine.js`, `js/music/theory.js`, `js/audio/buttonFoley.js` ni `assets/ui/*`.

---

## 3. Tareas Atómicas (`T14.1`–`T14.6`)

### T14.1 — Parámetros Aditivos `PARAM_SCHEMA` (`34 → 39`) y MIME `.webp` en `scripts/serve.js`
- **Archivos:** `scripts/serve.js`, `js/state/parameterStore.js`, `tests/parameterStore.test.js`
- **Cambios:**
  1. En `scripts/serve.js`, añadir `'.webp': 'image/webp'` y `'.jpg': 'image/jpeg'` a `MIME_TYPES`.
  2. En `js/state/parameterStore.js`, añadir al final de `PARAM_SCHEMA`:
     ```js
     // --- Controles Hardware 3D OM-84 (Fase 14 aditivo) ---
     soloVolume:        { type: 'number', default: 0.78, min: 0, max: 1 },
     rhythmBank:        { type: 'boolean', default: false },
     chordMemoryMode:   { type: 'boolean', default: false },
     chordMemoryRepeat: { type: 'boolean', default: true },
     buttonColorway:    { type: 'enum', default: 'blue-red', options: ['blue-red', 'red-blue'] },
     ```
  3. Actualizar `tests/parameterStore.test.js` (conteo `39`, `expectedIds`, `expectedDefaults`, clamping de `soloVolume`, rechazo de enum inválido en `buttonColorway` y tipos no booleanos en los 3 booleanos nuevos).

#### Prompt atómico (T14.1)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.1:
1. En scripts/serve.js, añade '.webp': 'image/webp' y '.jpg': 'image/jpeg' a MIME_TYPES.
2. En js/state/parameterStore.js, añade al final de PARAM_SCHEMA (sin alterar los 34 IDs existentes):
   - soloVolume: { type: 'number', default: 0.78, min: 0, max: 1 }
   - rhythmBank: { type: 'boolean', default: false }
   - chordMemoryMode: { type: 'boolean', default: false }
   - chordMemoryRepeat: { type: 'boolean', default: true }
   - buttonColorway: { type: 'enum', default: 'blue-red', options: ['blue-red', 'red-blue'] }
3. Actualiza tests/parameterStore.test.js (conteo 39, expectedIds, expectedDefaults, clamping de soloVolume, rechazo de enum inválido en buttonColorway y rechazo de tipos inválidos en rhythmBank/chordMemoryMode/chordMemoryRepeat).
4. Valida con:
   node --check scripts/serve.js
   node --check js/state/parameterStore.js
   node tests/parameterStore.test.js
   node tests/appContracts.test.js
```

---

### T14.2 — `ChordMemory` (`repeat` ON/OFF + `appendStep`) y Cableado en `js/app.js`
- **Archivos:** `js/music/chordMemory.js`, `js/app.js`, `tests/chordMemory.test.js`, `tests/appContracts.test.js`
- **Cambios:**
  1. En `js/music/chordMemory.js`:
     - Añadir `this._repeat = true`, `setRepeat(enabled)`, `getRepeat()` e incluir `repeat` en `_emit()` y `getSnapshot()`.
     - En `advanceStep()`: si `this._state === STATE_PLAYING && !this._repeat && this._index >= length - 1`, detener en `idle` (`_index = -1`, `_emit()`, retornar `null`). Mantener el bucle en `idle` (STEP manual) o con `_repeat === true`.
     - Añadir `appendStep(chord)` (valida con `validateChordInput`, respeta `maxSteps`, añade incluso en `idle`, actualiza `_index` y emite).
  2. En `js/app.js`:
     - Añadir `UPPER_RHYTHMS = ['rock1', 'rock2', 'disco', 'latin', 'country']` y `LOWER_RHYTHMS = ['march', 'tango', 'blues', 'swing', 'waltz']` con guarda `_syncingRhythmBank`.
     - `soloVolume`: propagar `{ chord, harp, solo }` en `synth.setVolumes(...)`.
     - `rhythmBank ↔ rhythmStyle`: al cambiar `rhythmBank`, conmutar al estilo par (`rock1 ↔ march`, etc.); al cambiar `rhythmStyle`, sincronizar `rhythmBank = LOWER_RHYTHMS.indexOf(value) !== -1`.
     - `chordMemoryRepeat`: sincronizar con `chordMemory.setRepeat(!!value)` (también al inicializar).
     - `chordMemoryMode`: al pasar a `false` durante `recording`, ejecutar `chordMemory.stop()`.
     - Exponer en `_buildCallbacks()`:
       - `onRhythmButtonPress(slotIndex)` (`0..4`): si el estilo del slot ya está activo y sonando o armado en `synchroStart`, detiene ambos (`rhythmPlaying=false`, `synchroStart=false`, foley `'power'`); si no, selecciona el estilo según `rhythmBank` y arma `synchroStart=true` si `autoBass && !activeChord && !rhythmPlaying`, o arranca `rhythmPlaying=true` (foley `'switch'`).
       - `onChordMemoryHardwareAction(buttonName, meta)` (`'rec' | 'del' | 'enter'`): resuelve doble función según `chordMemoryMode` (`off`: `play`/`repeat`/`step`; `on`: `rec`/`delete` o `clear` si `meta.clearAll || meta.shiftKey`/`enter` usando `activeChord`).
     - En modo `off`, si `togglePlay()` pasa a `'playing'` sin ritmo corriendo, aplicar el primer acorde inmediatamente para feedback inmediato.
  3. Añadir pruebas en `tests/chordMemory.test.js` y `tests/appContracts.test.js`.

#### Prompt atómico (T14.2)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.2:
1. En js/music/chordMemory.js: añade setRepeat/getRepeat (default true), incluye repeat en snapshot, haz que advanceStep() detenga al final en modo playing cuando repeat===false (one-shot) y añade appendStep(chord).
2. En js/app.js:
   - Propaga soloVolume en synth.setVolumes({ chord, harp, solo }) tanto en _onParamChange como en _applyAllParamsToAudio.
   - Sincroniza rhythmBank <-> rhythmStyle con pares rock1/march, rock2/tango, disco/blues, latin/swing, country/waltz (guarda anti-recursión).
   - Sincroniza chordMemoryRepeat -> chordMemory.setRepeat y cierra grabación al bajar chordMemoryMode a false.
   - Añade callbacks onRhythmButtonPress(slotIndex) y onChordMemoryHardwareAction(buttonName, meta) siguiendo exactamente la doble función descrita en PHASE_14.
   - Si togglePlay() entra en 'playing' sin ritmo sonando, dispara el primer acorde de inmediato.
3. Añade pruebas en tests/chordMemory.test.js y tests/appContracts.test.js.
4. Valida con:
   node --check js/music/chordMemory.js
   node --check js/app.js
   node tests/chordMemory.test.js
   node tests/appContracts.test.js
```

---

### T14.3 — Estructura HTML (`index.html`): HUD en Barra Studio, Controles Complementarios y `#om84-stage-3d`
- **Archivos:** `index.html`
- **Cambios:**
  1. En `.studio-bar-content`, añadir:
     - Tira HUD discreta: `#hud-chord` (`CHORDS`), `#hud-bpm` (`112 BPM`), `#hud-memory` (`IDLE [00]`).
     - Pills rápidos: `HOLD` (`data-param="memory"`), `SYNCHRO` (`data-param="synchroStart"`), `BTNS` (`data-param="buttonColorway"`, `BR`=`blue-red` / `RB`=`red-blue`).
  2. Dentro de `#om84-chassis`, reemplazar `.chassis-decor` SVG por `#om84-stage-3d` (`#om84-hw-viewport`, `<img id="om84-hw-base">`, `#om84-hw-controls`, `#om84-hw-tooltip`), conservando intacta `.chassis-grid` para la vista `COMPACT`.
  3. Añadir `<script defer src="assets/ui/om84Layout.js"></script>` y `<script defer src="js/ui/blenderHardwareUI.js"></script>` antes de `js/ui/omnichordUI.js`.

#### Prompt atómico (T14.3)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.3:
1. En index.html, añade en la Barra Studio la tira HUD (#hud-chord, #hud-bpm, #hud-memory) y los pills HOLD (memory), SYNCHRO (synchroStart) y BTNS (buttonColorway: BR=blue-red, RB=red-blue).
2. Dentro de #om84-chassis, reemplaza la capa .chassis-decor SVG de Fase 13 por #om84-stage-3d con #om84-hw-viewport, <img id="om84-hw-base" src="assets/ui/om84-ivory-base.webp" alt="Suzuki Omnichord System Two OM-84" draggable="false">, #om84-hw-controls y #om84-hw-tooltip. Conserva intacta .chassis-grid para COMPACT. No dupliques ningún ID DOM ni data-param de controles existentes.
3. Carga assets/ui/om84Layout.js y js/ui/blenderHardwareUI.js con <script defer> justo antes de js/ui/omnichordUI.js.
4. Verifica que todos los IDs de index.html sean únicos y que todos los data-param pertenezcan a los 39 IDs de PARAM_SCHEMA.
```

---

### T14.4 — Controlador 3D `js/ui/blenderHardwareUI.js` e Integración en `omnichordUI.js` / `inputHandlers.js`
- **Archivos:** `js/ui/blenderHardwareUI.js` (**[NEW]**), `js/ui/omnichordUI.js`, `js/input/inputHandlers.js`
- **Especificación exacta de `js/ui/blenderHardwareUI.js` (UMD `window.OmniBlenderUI` / `module.exports`, CERO `AudioNode`):**
  1. Posiciona cada control usando porcentajes de `OmniBlenderLayout` y recorta sprites sin costuras:
     - `backgroundSize = (sheetW / rect.w * 100)% (sheetH / rect.h * 100)%`
     - `backgroundPosition = (rect.x / (sheetW - rect.w) * 100)% (rect.y / (sheetH - rect.h) * 100)%`
  2. Construye:
     - **36 teclas `BTN_CHORD_*`** (alternando `_UP`/`_DOWN`, `.is-active`, `aria-pressed`, hints QWERTY si `showQwerty`, combinaciones simultáneas OM-84 `Shift+clic`/multi-touch/`MEMORY`, foley `chordDown`/`chordUp`).
     - **12 botones izquierdos** (colorways `_BR_`/`_RB_` en `BTN_RHYTHM_BANK` y `BTN_MEM_POWER`, `onRhythmButtonPress(0..4)` en `BTN_RHYTHM_01..05`, `onChordMemoryHardwareAction` con pulsación larga `650 ms` / `Shift+clic` en `BTN_MEM_DEL` para `clearAll`, y `aria-label` dinámico según `chordMemoryMode`).
     - **6 perillas (4 simples + 2 dobles concéntricas = 8 sliders accesibles)**: `KNOB_SONIC_DUAL` (`harpVolume` ext / `voiceBlend` int) y `KNOB_CHORD_DUAL` (`soloVolume` ext / `chordVolume` int); cada slider con `role="slider"`, `tabindex="0"`, `setPointerCapture` vertical (`Shift` fino `×0.2`), rueda, doble clic reset, flechas/`PageUp`/`PageDown`/`Home`/`End` y tooltip flotante `#om84-hw-tooltip`.
     - **2 LEDs rubí** (`LED_POWER`, `LED_MEMORY` con pulso en `recording`).
     - **12 zonas `SonicStrings`** (`index 0` abajo → `11` arriba, glissando multi-touch, estela lumínica, hints `1..0 - =` si `showQwerty`, **sin foley**) + **`STRUM_MUTE`**.
  3. `destroy()` limpia todos los listeners, timers y suscripciones.
- **En `js/ui/omnichordUI.js`:** añadir los 5 nuevos IDs a `TRACKED_PARAMS`, `onRhythmButtonPress`/`onChordMemoryHardwareAction` a `knownCallbacks`, instanciar/destruir `OmniBlenderUI` si existe `#om84-stage-3d` y `OmniBlenderLayout`, reenviar estado visual (`setActiveChord`/`clearActiveChord`/`setActiveNote`/`clearActiveNote`/`triggerStrumBand`/`pressMute`/`pulseRhythm`/`refreshMatrix`/snapshot `chordMemory`) y actualizar `#hud-chord`, `#hud-bpm` y `#hud-memory`.
- **En `js/input/inputHandlers.js`:** no interceptar teclas de accesibilidad (`ArrowUp`/`ArrowDown`/`Home`/`End`, etc.) cuando `event.target` sea un `[role="slider"]`.

#### Prompt atómico (T14.4)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.4:
1. Crea js/ui/blenderHardwareUI.js (UMD -> window.OmniBlenderUI / module.exports, CERO Web Audio / AudioNode) leyendo window.OmniBlenderLayout:
   - Sprites responsivos por porcentaje (0 costuras) cambiando tema (ivory/grey) y colorway (blue-red/red-blue).
   - 36 teclas de acordes con combinaciones OM-84, hints QWERTY condicionales y foley chordDown/chordUp.
   - 12 botones izquierdos (rhythmBank + 5 ritmos duales + autoBass + chordMemoryMode + rec/del con pulsación larga 650 ms o Shift+clic para clearAll + enter).
   - 6 perillas (4 simples + 2 dobles concéntricas = 8 sliders accesibles por ratón, rueda, doble clic reset y teclado) con agujas independientes y tooltip flotante #om84-hw-tooltip.
   - 2 LEDs rubí (LED_POWER, LED_MEMORY con pulso en REC).
   - 12 zonas SonicStrings (banda 0 abajo -> 11 arriba, glissando multi-touch, sin foley) + pad STRUM_MUTE.
   - destroy() con limpieza total.
2. Actualiza js/ui/omnichordUI.js para instanciar/sincronizar OmniBlenderUI, añadir los 5 nuevos IDs a TRACKED_PARAMS, añadir onRhythmButtonPress/onChordMemoryHardwareAction a knownCallbacks y actualizar #hud-chord, #hud-bpm y #hud-memory.
3. Actualiza js/input/inputHandlers.js para no robar flechas cuando el foco está en un [role="slider"].
4. Valida con:
   node --check js/ui/blenderHardwareUI.js
   node --check js/ui/omnichordUI.js
   node --check js/input/inputHandlers.js
   node tests/appContracts.test.js
```

---

### T14.5 — Estilos 3D Fotorrealistas y Escenario Nogal en `css/styles.css`
- **Archivos:** `css/styles.css`
- **Cambios:**
  1. En `[data-ui-layout="real"]`: ocultar `.chassis-grid` y tornillos sintéticos; mostrar `#om84-stage-3d` centrado sobre `assets/ui/studio-desk-walnut.webp` con viñeta oscura *The Synth Palace*; `.om84-hw-viewport` con `aspect-ratio: 2400 / 1320`, `width: min(96vw, 1380px)`.
  2. Estilizar `.hw-btn`, `.hw-chord-btn`, `.hw-knob`, `.hw-knob-outer`, `.hw-knob-inner`, `.hw-knob-needle`, `.hw-led`, `.hw-strum-strip`, `.hw-strum-zone`, `.hw-mute-pad`, `.hw-qwerty-hint`, `.om84-hw-tooltip` y `.studio-hud`.
  3. Mantener `:focus-visible` claro, `touch-action: none` en perillas y `SonicStrings`, `prefers-reduced-motion`, y vista `[data-ui-layout="compact"]` 100 % intacta.

#### Prompt atómico (T14.5)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.5:
1. En css/styles.css, implementa los estilos de [data-ui-layout="real"] para #om84-stage-3d sobre studio-desk-walnut.webp con viñeta oscura, .om84-hw-viewport (aspect-ratio 2400/1320), botones/sprites 3D, perillas simples y dobles concéntricas con agujas CSS, LEDs rubí, estela lumínica de SonicStrings, hints QWERTY sutiles, tooltip flotante y tira .studio-hud en la Barra Studio.
2. En [data-ui-layout="compact"], oculta #om84-stage-3d y preserva intacto el diseño compacto actual.
3. Respeta :focus-visible, touch-action: none en perillas/strumplate, prefers-reduced-motion y scroll horizontal limpio solo bajo <= 760 px.
4. Verifica visualmente en Chrome headless (1440x900) en vistas REAL (ivory + grey, BR + RB) y COMPACT sin errores de consola.
```

---

### T14.6 — Suite `tests/blenderHardwareUI.test.js`, QA Integral (`localhost` + `file://`), Guía VST3 (`39` IDs) y Cierre
- **Archivos:** `tests/blenderHardwareUI.test.js` (**[NEW]**), `docs/VST3_JUCE8_PORTING_GUIDE.md`, `STATUS.md`
- **Cambios:**
  1. Crear `tests/blenderHardwareUI.test.js` validando UMD `om84Layout.js`, 106 `spriteRects`, conteo 36/12/6 (8 sliders)/2/12, fórmula de sprites, cambio `ivory ↔ grey` y `BR ↔ RB`, doble función `chordMemoryMode` + `repeat`, `rhythmBank` + `onRhythmButtonPress`, `destroy()` y cero APIs Web Audio en `blenderHardwareUI.js`.
  2. Ejecutar `node --check` sobre todos los `.js` y las **8 suites** `tests/*.test.js` (`exit 0`).
  3. Ejecutar QA en navegador (Chrome headless/CDP): `http://localhost:8084` (`200 image/webp`, `GRU`, 0 errores) y `file://` (`ANALOG`, foley base64, 0 errores CORS).
  4. Actualizar `docs/VST3_JUCE8_PORTING_GUIDE.md` a **39 IDs APVTS** + `assets/ui/*.webp` y `assets/ui/om84Layout.js` en `juce_add_binary_data`, y cerrar Fase 14 en `STATUS.md` con veredicto `@validator (Kimi K3.1 Pro)`.

#### Prompt atómico (T14.6)
```text
Lee STATUS.md, AGENTS.md y docs/phases/PHASE_14_BLENDER_3D_UI_INTEGRATION.md.
Ejecuta únicamente T14.6:
1. Crea tests/blenderHardwareUI.test.js cubriendo layout UMD (106 sprites), conteo 36/12/6 (8 sliders)/2/12, fórmula backgroundSize/backgroundPosition, temas ivory/grey, colorways BR/RB, doble modo Chord Memory + repeat, rhythmBank/onRhythmButtonPress, destroy() y ausencia total de AudioContext/createOscillator/createGain en js/ui/blenderHardwareUI.js.
2. Ejecuta node --check en los archivos modificados/creados y todas las suites tests/*.test.js (8/8 exit 0).
3. Ejecuta QA en Chrome headless tanto en http://localhost:8084 (confirmar 200 image/webp y GRU) como en file:// (confirmar carga visual sin CORS, ANALOG y foley base64).
4. Actualiza docs/VST3_JUCE8_PORTING_GUIDE.md con los 39 IDs de PARAM_SCHEMA y los assets de assets/ui/, y cierra Fase 14 en STATUS.md tras el veredicto de @validator.
```

---

## 4. Criterios de Aceptación (DoD)

- [ ] Todos los archivos `.js` pasan `node --check`.
- [ ] Las 8 suites `tests/*.test.js` salen con código `0`.
- [ ] `http://localhost:8084` sirve los 5 `.webp` con `200 image/webp`, `GRU` activo y `0` errores de consola.
- [ ] `file://` renderiza la UI 3D completa a 60 FPS sin errores CORS, con `ANALOG` y foley mecánico base64 activos.
- [ ] Cero `AudioNode` en `js/ui/*`, cero IDs DOM duplicados y combinaciones OM-84 (`C+Cm=Cdim`, `C+Cm+C7=Caug`) 100 % funcionales.
- [ ] Veredicto `PASS` o `PASS_WITH_WARNINGS` de `@validator (Kimi K3.1 Pro)` en cada tarea `T14.1`–`T14.6`.
