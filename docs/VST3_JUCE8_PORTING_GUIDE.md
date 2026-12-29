# Guía de Portado a VST3/AU con JUCE 8 — OM-84 Studio

> **Estado:** contrato Web completo (Fases 1–19, **44 IDs** `PARAM_SCHEMA`) y guía de portado lista para iniciar el plugin nativo.
> **Chasis:** `OM-84` · **Contrato de parámetros:** `PARAM_SCHEMA` (`js/state/parameterStore.js`)
> **Modelos:** `assets/models/om84-harmonics.json` y `assets/models/om84-neural-weights.json`

Esta guía describe cómo trasladar OM-84 Studio (HTML5 + CSS3 + JavaScript modular + Web Audio + AudioWorklet) a un plugin de audio **VST3/AU en JUCE 8 (C++17/20)** sin romper el contrato congelado de parámetros ni duplicar la lógica musical ya validada.

La estrategia es **dual y gradual**:

1. **Reutilizar tal cual** la capa visual (`index.html`, `css/styles.css`, `js/ui/knobControl.js`, `js/ui/omnichordUI.js`), la teoría musical (`js/music/*`), el contrato de estado (`js/state/parameterStore.js`) y los modelos JSON.
2. **Sustituir el backend Web Audio** (`js/audio/*`, `js/app.js`, worklets) por un motor C++ real-time safe dentro de `juce::AudioProcessor::processBlock()`, conectado a la UI mediante `juce::WebBrowserComponent` y `window.__JUCE__.backend`.

---

## 1. Arquitectura objetivo del plugin

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ JUCE 8 AudioProcessor (pluginProcessor)                                      │
│                                                                              │
│  ┌────────────────────────┐        ┌──────────────────────────────────────┐  │
│  │ APVTS                  │◄──────►│ Omni84Engine (C++ DSP + RTNeural)    │  │
│  │ 44 parámetros =        │        │  SynthVoices (5 timbres)             │  │
│  │ PARAM_SCHEMA 1:1       │        │  RhythmEngine (10 patrones)          │  │
│  │ getStateInformation    │        │  NeuralStage (GRU 8 + DC-blocker)    │  │
│  │ setStateInformation    │        │  EffectsChain (Warmth→…→Limiter)     │  │
│  └───────────┬────────────┘        │  Master / Medidor RMS               │  │
│              │                     └──────────────────────────────────────┘  │
│              │ ParameterListener / bridge    ▲ eventos UI lock-free           │
│              ▼                              │                                 │
│  ┌───────────────────────────────────────────┴─────────────────────────────┐  │
│  │ PluginEditor : juce::AudioProcessorEditor                                │  │
│  │   └─ juce::WebBrowserComponent (JUCE 8)                                  │  │
│  │        ├─ ResourceProvider → index.html, css, js/ui/*, js/music/*, JSON  │  │
│  │        └─ native integration → window.__JUCE__.backend                   │  │
│  └──────────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 1.1 Qué se reutiliza sin cambios y qué se reescribe

| Capa | Archivos | Destino en el plugin |
| :--- | :--- | :--- |
| UI del chasis | `index.html`, `css/styles.css`, `js/ui/knobControl.js`, `js/ui/omnichordUI.js` | **Se incrusta en `WebBrowserComponent`** (BinaryData + ResourceProvider). No debe tocar `AudioNode`; ya cumple la regla VST3-Ready. |
| Estado / contrato | `js/state/parameterStore.js` | **Contrato 1:1 con `APVTS`**. La UI sigue leyendo/escribiendo el mismo objeto `store`; solo cambia el transporte (`localStorage`/evento local → puente `__JUCE__.backend`). |
| Teoría y memoria | `js/music/theory.js`, `js/music/chordMemory.js` | Se mantienen en JS para la UI (84 acordes, mapas de 36 notas, 12 contactos de Strumplate, Chord Memory). En C++ se replica exactamente la teoría para el disparo de voces del motor nativo. |
| Modelos | `assets/models/*.json`, `js/models/defaultModels.js` | `defaultModels.js` sirve de fallback en la vista Web; el C++ lee los JSON desde BinaryData/archivo para construir wavetables y pesos RTNeural. |
| Orquestador Web | `js/app.js`, `js/input/inputHandlers.js` | `inputHandlers.js` puede reutilizarse para QWERTY en la vista; en el plugin los eventos de teclado/MIDI deben canalizarse por el puente y/o por `MidiBuffer` nativo. `app.js` se sustituye por un adaptador Web que emite eventos al backend C++ cuando `window.__JUCE__` está presente. |
| Motor DSP | `js/audio/*.js`, `js/audio/worklets/*.js` | **Se reimplementa en C++** dentro de `processBlock()` (secciones 4–7). |

### 1.2 Regla de oro: el audio thread no se bloquea

- `processBlock()` **no asigna memoria**, no usa `new`/`delete`, no adquiere locks de message thread, no llama a `juce::WebBrowserComponent::evaluateJavascript` ni a `FileChooser`.
- Los eventos de UI (nota on/off, acorde, strum, REC, cambio de modo) entran al audio thread por una cola lock-free preasignada (`juce::AbstractFifo` + array fijo o ring buffer SPSC).
- Los parámetros entran por `APVTS::getRawParameterValue()` (atómicos) y se suavizan en audio thread con `juce::SmoothedValue`.
- La UI se actualiza desde el message thread a ~30 Hz con un `juce::Timer`: medidor RMS/VU, estado del ritmo, visor de Chord Memory y estados de grabación. Nunca se envían mensajes al navegador desde el hilo de audio.

---

## 2. Mapeo 1:1 `PARAM_SCHEMA` ↔ `juce::AudioProcessorValueTreeState` (`APVTS`)

### 2.1 Reglas de mapeo

1. **El ID es el contrato congelado.** Cada clave de `PARAM_SCHEMA` se usa literalmente como `juce::ParameterID { id, 1 }` y como nombre de parámetro del `APVTS`. Nunca renombrar, abreviar ni cambiar mayúsculas/minúsculas.
2. **Booleanos (`type: 'boolean'`)** → `juce::AudioParameterBool`. Valor booleano exacto (`false`/`true`), sin normalización creativa.
3. **Enums (`type: 'enum'`)** → `juce::AudioParameterChoice` con el **mismo array de opciones y en el mismo orden** que `PARAM_SCHEMA[id].options`. El índice por defecto es la posición de `default` en ese array (ojo: `soloRoot` por defecto es `'C'`, índice **5**).
4. **Números (`type: 'number'`)** → `juce::AudioParameterFloat` con `juce::NormalisableRange<float>(min, max, step)` (o intervalo `0` si no hay `step`, es decir continuo). El default es `PARAM_SCHEMA[id].default`. Si el parámetro es entero (p. ej. `octaveShift`, `tempo`), mantener `step = 1` y redondear en el motor si procede.
5. **Versión y presets:** usar `ParameterID { id, 1 }` en todos. El estado del plugin se serializa con `APVTS::copyState()`/`replaceState()` (`getStateInformation`/`setStateInformation`); los presets del host guardan los IDs exactos.
6. **Nombres visibles:** el segundo argumento de `AudioParameter*` puede ser un nombre legible (`"HARP SUSTAIN"`), pero **el ID estable es el primero** (`harpSustain`). Los IDs son sensibles a mayúsculas.

### 2.2 Tabla completa de los 44 parámetros

| # | ID (`PARAM_SCHEMA`) | Tipo JS | Default | Rango / Opciones (orden exacto) | APVTS C++ | Notas de portado |
| :-: | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `power` | boolean | `false` | `false / true` | `AudioParameterBool("power", ..., false)` | Estado de encendido del chasis/editor. En el plugin el procesador existe siempre; se usa para silenciar y resetear voces del motor. No persistir en presets (`persist: false`). |
| 2 | `theme` | enum | `ivory` | `["ivory","grey"]` | `AudioParameterChoice(..., {"ivory","grey"}, 0)` | Solo acabado visual (`data-theme`). |
| 3 | `playMode` | enum | `chords` | `["chords","solo","harp_env"]` | `AudioParameterChoice(..., 3 opciones, 0)` | Cambio de modo → `panicAllNotesOff()` obligatorio en C++. |
| 4 | `soloLayout` | enum | `chromatic` | `["chromatic","scale"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Mapa de 36 notas en SOLO NOTES / HARP ENV. |
| 5 | `soloScale` | enum | `major` | `["major","minor","pentatonic","chromatic"]` | `AudioParameterChoice(..., 4 opciones, 0)` | Escala para layout `scale` y Strumplate melódico. |
| 6 | `soloRoot` | enum | `C` | `["Db","Ab","Eb","Bb","F","C","G","D","A","E","B","Gb"]` | `AudioParameterChoice(..., 12 opciones, 5)` | Orden de círculo de quintas; default `C` = índice **5**. |
| 7 | `octaveShift` | number | `0` | `min -1, max 1, step 1` | `AudioParameterFloat(..., NormalisableRange<float>(-1,1,1), 0)` | Solo modos melódicos (`SOLO NOTES` / `HARP ENV`). |
| 8 | `showQwerty` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | Etiquetas QWERTY visuales. |
| 9 | `memory` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | `MEMORY` del OM-84: enclava el acorde al soltar teclas. Al pasar a `false` soltar acorde latch. |
| 10 | `autoBass` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | `AUTO-BASS` / `MANUAL` en el motor de ritmo. |
| 11 | `chordModifier` | enum | `none` | `["none","maj7","min7","dim","aug"]` | `AudioParameterChoice(..., 5 opciones, 0)` | Modificador rápido de los 84 acordes (complementa pulsación simultánea de filas). |
| 12 | `harpSustain` | number | `1.8` | `min 0.2, max 4.5` (sin step) | `AudioParameterFloat(..., NormalisableRange<float>(0.2f,4.5f), 1.8f)` | Segundos de sustain de nuevas voces de arpa (SonicStrings). |
| 13 | `voiceBlend` | number | `0` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.0f)` | Mezcla equal-power `VOICE 1/VOICE 2`: `v1=cos(blend*pi/2)`, `v2=sin(blend*pi/2)`; `0` = 100% Voice 1. |
| 14 | `harpVolume` | number | `0.78` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.78f)` | Ganancia del bus de arpa. |
| 15 | `chordVolume` | number | `0.65` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.65f)` | Ganancia del bus de acordes divide-down. |
| 16 | `rhythmStyle` | enum | `rock1` | `["rock1","rock2","disco","latin","country","march","tango","blues","swing","waltz"]` | `AudioParameterChoice(..., 10 opciones, 0)` | 10 patrones oficiales; `waltz` = 3/4 de 12 pasos. |
| 17 | `rhythmPlaying` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Transporte del ritmo; al apagar `power` se fuerza `false`. No persistir en presets (`persist: false`). |
| 18 | `synchroStart` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Arma el arranque del ritmo al primer acorde; se desarma al disparar. No persistir en presets (`persist: false`). |
| 19 | `tempo` | number | `112` | `min 48, max 200, step 1` | `AudioParameterFloat(..., NormalisableRange<float>(48,200,1), 112)` | BPM del Lookahead Scheduler (en C++ reloj por muestras/PPQ). |
| 20 | `rhythmVolume` | number | `0.65` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.65f)` | Ganancia del bus de batería/ritmo. |
| 21 | `masterVolume` | number | `0.8` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.8f)` | Ganancia maestra interna (post-Rack FX); el host aporta su propio fader. |
| 22 | `neuralEnabled` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Bypass limpio de la etapa GRU (latencia cero cuando está off); apagada por defecto para sonido puro. |
| 23 | `neuralDrive` | number | `0.38` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.38f)` | Drive de la etapa neuronal; `xIn = x * preGain * (0.5 + 1.5*drive)`. |
| 24 | `reverbMix` | number | `0` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.0f)` | Mezcla dry/wet Spring/Space Reverb; `0` por defecto. |
| 25 | `chorusMix` | number | `0` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.0f)` | Mezcla dry/wet Dimension Chorus; `0` por defecto. |
| 26 | `delayMix` | number | `0` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.0f)` | Mezcla dry/wet Tape Echo; `0` por defecto. |
| 27 | `delayTime` | number | `0.28` | `min 0.08, max 0.65` (sin step) | `AudioParameterFloat(..., NormalisableRange<float>(0.08f,0.65f), 0.28f)` | Segundos del delay izquierdo; el derecho es `delayTime * 1.06`. |
| 28 | `warmth` | number | `0` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.0f)` | Lo-Fi Warmth: HPF 55 Hz, peaking 420 Hz hasta +3.5 dB, LPF 14 kHz→4.5 kHz; `0` por defecto. |
| 29 | `circuitProfile` | enum | `om84` | `["om84","om27"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Doble circuito analógico exacto OM-84 (1984) / OM-27 (1981). |
| 30 | `vintageTuning` | enum | `studio440` | `["studio440","vintage"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Afinación estándar 440 Hz vs reloj RC vintage real. |
| 31 | `outputMode` | enum | `line` | `["line","speaker"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Salida de línea directa vs simulación del altavoz interno 3.5". |
| 32 | `uiLayout` | enum | `real` | `["real","compact"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Vista hardware 3D fotorrealista (`real`) vs vista ligera 2D (`compact`). |
| 33 | `studioBarOpen` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | Estado desplegado/plegado de la barra Studio superior. |
| 34 | `buttonClicks` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | Foley mecánico real de botones (`assets/sfx/`), fuera del grafo DSP/WAV. |
| 35 | `soloVolume` | number | `0.78` | `min 0, max 1` | `AudioParameterFloat(..., NormalisableRange<float>(0,1), 0.78f)` | Volumen de la rama `SOLO`/`KEYBOARD` (`soloBus`). |
| 36 | `rhythmBank` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Banco dual de los 5 botones de ritmo (superior `rock1..country` / inferior `march..waltz`). |
| 37 | `chordMemoryMode` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | `BTN_MEM_POWER`: `false` = reproducción; `true` = grabación. |
| 38 | `chordMemoryRepeat` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | Bucle infinito vs *one-shot* al final de la secuencia en `ChordMemorySequencer`. |
| 39 | `buttonColorway` | enum | `blue-red` | `["blue-red","red-blue"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Acabado cromático de los botones `BTN_RHYTHM_BANK` y `BTN_MEM_POWER`. |
| 40 | `showHovers` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Contornos hover visuales en botones, perillas, zonas `SonicStrings` y `MUTE`. |
| 41 | `keyboardPolyMode` | enum | `mono` | `["mono","poly"]` | `AudioParameterChoice(..., 2 opciones, 0)` | En `KEYBOARD`/`HARP`: prioridad monofónica legato OM-84 (`mono`) o polifonía libre (`poly`). |
| 42 | `melodicMatrixRole` | enum | `chords` | `["chords","notes"]` | `AudioParameterChoice(..., 2 opciones, 0)` | Rol de la matriz 3D de 36 botones en `KEYBOARD`/`HARP`: acordes vivos o notas. |
| 43 | `fxRackOpen` | boolean | `true` | `false / true` | `AudioParameterBool(..., true)` | Visibilidad del Rack FX Boutique (`#fx-rack-toggle`). |
| 44 | `mainsHumEnabled` | boolean | `false` | `false / true` | `AudioParameterBool(..., false)` | Zumbido de red `60 Hz` (`+120 Hz` a `-12 dB`) desactivable; por defecto apagado (cero CPU extra). |

**Resumen aritmético:** 44 IDs = 15 booleanos (`power`, `showQwerty`, `memory`, `autoBass`, `rhythmPlaying`, `synchroStart`, `neuralEnabled`, `studioBarOpen`, `buttonClicks`, `rhythmBank`, `chordMemoryMode`, `chordMemoryRepeat`, `showHovers`, `fxRackOpen`, `mainsHumEnabled`) + 14 enums (`theme`, `playMode`, `soloLayout`, `soloScale`, `soloRoot`, `chordModifier`, `rhythmStyle`, `circuitProfile`, `vintageTuning`, `outputMode`, `uiLayout`, `buttonColorway`, `keyboardPolyMode`, `melodicMatrixRole`) + 15 numéricos.

### 2.3 `createParameterLayout()` en C++ (los 44 IDs)

```cpp
#include <juce_audio_processors/juce_audio_processors.h>

static juce::AudioProcessorValueTreeState::ParameterLayout createParameterLayout()
{
    std::vector<std::unique_ptr<juce::RangedAudioParameter>> p;

    const auto addBool = [&] (const char* id, bool def)
    {
        p.push_back (std::make_unique<juce::AudioParameterBool> (juce::ParameterID { id, 1 }, id, def));
    };
    const auto addChoice = [&] (const char* id, juce::StringArray choices, int defIndex)
    {
        p.push_back (std::make_unique<juce::AudioParameterChoice> (juce::ParameterID { id, 1 }, id,
                                                                   std::move (choices), defIndex));
    };
    const auto addFloat = [&] (const char* id, float minV, float maxV, float step, float def)
    {
        juce::NormalisableRange<float> range (minV, maxV, step);
        p.push_back (std::make_unique<juce::AudioParameterFloat> (juce::ParameterID { id, 1 }, id,
                                                                  range, def));
    };

    // --- Sistema / UI ---
    addBool   ("power", false);
    addChoice ("theme", { "ivory", "grey" }, 0);
    addChoice ("playMode", { "chords", "solo", "harp_env" }, 0);
    addChoice ("soloLayout", { "chromatic", "scale" }, 0);
    addChoice ("soloScale", { "major", "minor", "pentatonic", "chromatic" }, 0);
    addChoice ("soloRoot", { "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "Gb" }, 5);
    addFloat  ("octaveShift", -1.0f, 1.0f, 1.0f, 0.0f);
    addBool   ("showQwerty", true);

    // --- Controles OM-84 ---
    addBool   ("memory", false);
    addBool   ("autoBass", true);
    addChoice ("chordModifier", { "none", "maj7", "min7", "dim", "aug" }, 0);
    addFloat  ("harpSustain", 0.2f, 4.5f, 0.0f, 1.8f);
    addFloat  ("voiceBlend", 0.0f, 1.0f, 0.0f, 0.0f);
    addFloat  ("harpVolume", 0.0f, 1.0f, 0.0f, 0.78f);
    addFloat  ("chordVolume", 0.0f, 1.0f, 0.0f, 0.65f);
    addChoice ("rhythmStyle", { "rock1", "rock2", "disco", "latin", "country",
                                "march", "tango", "blues", "swing", "waltz" }, 0);
    addBool   ("rhythmPlaying", false);
    addBool   ("synchroStart", false);
    addFloat  ("tempo", 48.0f, 200.0f, 1.0f, 112.0f);
    addFloat  ("rhythmVolume", 0.0f, 1.0f, 0.0f, 0.65f);
    addFloat  ("masterVolume", 0.0f, 1.0f, 0.0f, 0.8f);

    // --- Rack FX + Etapa Neuronal ---
    addBool   ("neuralEnabled", false);
    addFloat  ("neuralDrive", 0.0f, 1.0f, 0.0f, 0.38f);
    addFloat  ("reverbMix", 0.0f, 1.0f, 0.0f, 0.0f);
    addFloat  ("chorusMix", 0.0f, 1.0f, 0.0f, 0.0f);
    addFloat  ("delayMix", 0.0f, 1.0f, 0.0f, 0.0f);
    addFloat  ("delayTime", 0.08f, 0.65f, 0.0f, 0.28f);
    addFloat  ("warmth", 0.0f, 1.0f, 0.0f, 0.0f);

    // --- Perfil de Circuito Analógico y Afinación ---
    addChoice ("circuitProfile", { "om84", "om27" }, 0);
    addChoice ("vintageTuning", { "studio440", "vintage" }, 0);

    // --- Salida de Audio ---
    addChoice ("outputMode", { "line", "speaker" }, 0);

    // --- Vista Hardware y Foley Mecánico ---
    addChoice ("uiLayout", { "real", "compact" }, 0);
    addBool   ("studioBarOpen", true);
    addBool   ("buttonClicks", true);

    // --- Controles Hardware 3D OM-84 ---
    addFloat  ("soloVolume", 0.0f, 1.0f, 0.0f, 0.78f);
    addBool   ("rhythmBank", false);
    addBool   ("chordMemoryMode", false);
    addBool   ("chordMemoryRepeat", true);
    addChoice ("buttonColorway", { "blue-red", "red-blue" }, 0);

    // --- Teclado Melódico KEYBOARD (OM-84 Mono) y Hovers 3D ---
    addBool   ("showHovers", false);
    addChoice ("keyboardPolyMode", { "mono", "poly" }, 0);
    addChoice ("melodicMatrixRole", { "chords", "notes" }, 0);

    // --- Rack FX visible (Fase 17 aditivo) ---
    addBool   ("fxRackOpen", true);

    // --- Textura eléctrica de red 60 Hz (Fase 19 aditivo #44) ---
    addBool   ("mainsHumEnabled", false);

    return { p.begin(), p.end() };
}

// En PluginProcessor:
// juce::AudioProcessorValueTreeState apvts { *this, nullptr, "OM84_PARAMS", createParameterLayout() };
```

### 2.4 Sincronización bidireccional `ParameterStore` ↔ `APVTS`

El contrato JS usa IDs y valores **reales** (`tempo = 112`, `soloRoot = "C"`, `power = false`). En JUCE 8:

- `APVTS::getParameter(id)->getValue()` devuelve el valor **normalizado** `0..1`; `getRawParameterValue(id)` devuelve el valor real del float.
- `APVTS::Listener::parameterChanged(id, newValue)` recibe **directamente el valor real desnormalizado** (`newValue`); no se debe aplicar `convertFrom0to1()` otra vez.
- Para traducir un valor real al tipo JS: choices → índice redondeado a `choice->choices[index]` (miembro público `choices` de `juce::AudioParameterChoice`); booleanos → `newValue >= 0.5f`; numéricos → `double`.
- `parameterChanged()` puede ser invocado desde el hilo de audio durante automatización del host: **solo** debe copiar el valor a un espejo atómico. La construcción del `juce::DynamicObject` y la emisión al WebView se hacen en el message thread (Timer del editor).

**JS → C++ (cambio hecho por la UI, QWERTY, MIDI o reset):**

```js
// VST3-BRIDGE: reemplazo del marcador de ParameterStore._notify(id, value)
// (js/state/parameterStore.js, dentro de set())
if (window.__JUCE__ && window.__JUCE__.backend) {
  window.__JUCE__.backend.emitEvent('om84.param', { id: id, value: next });
}
```

**C++ → JS (automatización del host, carga de preset o cambio nativo):**

```cpp
// Catálogo de IDs en el mismo orden que PARAM_SCHEMA (44 entradas).
static const char* const kParamIds[44] = {
    "power", "theme", "playMode", "soloLayout", "soloScale", "soloRoot",
    "octaveShift", "showQwerty", "memory", "autoBass", "chordModifier",
    "harpSustain", "voiceBlend", "harpVolume", "chordVolume", "rhythmStyle",
    "rhythmPlaying", "synchroStart", "tempo", "rhythmVolume", "masterVolume",
    "neuralEnabled", "neuralDrive", "reverbMix", "chorusMix", "delayMix",
    "delayTime", "warmth", "circuitProfile", "vintageTuning", "outputMode",
    "uiLayout", "studioBarOpen", "buttonClicks", "soloVolume", "rhythmBank",
    "chordMemoryMode", "chordMemoryRepeat", "buttonColorway", "showHovers",
    "keyboardPolyMode", "melodicMatrixRole", "fxRackOpen", "mainsHumEnabled"
};

// Convierte el valor REAL (desnormalizado) de APVTS al tipo que espera JS.
static juce::var realParamToJsValue (juce::RangedAudioParameter* param, float realValue)
{
    if (auto* choice = dynamic_cast<juce::AudioParameterChoice*> (param))
    {
        const auto& choices = choice->choices;   // API pública de AudioParameterChoice
        const int index = juce::jlimit (0, choices.size() - 1,
                                        (int) std::lround (realValue));
        return choices[index];
    }
    if (dynamic_cast<juce::AudioParameterBool*> (param) != nullptr)
        return realValue >= 0.5f;
    return (double) realValue;
}

static juce::var makeParamEventPayload (const juce::String& id, const juce::var& value)
{
    auto obj = std::make_unique<juce::DynamicObject>();
    obj->setProperty ("id", id);
    obj->setProperty ("value", value);
    return juce::var (obj.release());
}

// En PluginProcessor: el listener SOLO copia el valor real a un espejo atómico.
// Nunca toca el editor ni el WebView desde este callback (puede venir del audio thread).
void PluginProcessor::parameterChanged (const juce::String& id, float newValue)
{
    const int index = findParamIndex (id); // búsqueda en kParamIds
    if (index >= 0)
    {
        paramMirror[(size_t) index].store (newValue, std::memory_order_relaxed);
        paramsDirty.store (true, std::memory_order_release);
    }
}

// En PluginEditor::timerCallback() (message thread, ~30 Hz):
// drena los cambios reales y emite eventos con DynamicObject { id, value }.
void PluginEditor::timerCallback()
{
    if (! uiReady)
        return;

    proc.drainHostParamChanges ([this] (const juce::String& id, const juce::var& value)
    {
        emitToUi ("om84.param", makeParamEventPayload (id, value));
    });

    proc.pushMeterToUi (*this);
}
```

`drainHostParamChanges()` se ejecuta en el **message thread** del editor (nunca en `processBlock()`): compara el espejo atómico con el último valor enviado, convierte con `realParamToJsValue(apvts.getParameter(id), realValue)` (choices por índice a cadena, bool a booleano, float a número) y construye el `DynamicObject` con `id` y `value`.

En el adaptador JS del plugin (`js/vst3-bridge.js`), el evento `om84.param` llama a `store.set(id, value)` con un flag `_fromHost = true` que evita reenviar el mismo cambio a C++ (anti-eco). La UI y las perillas existentes (`js/ui/knobControl.js`) siguen suscritas al mismo `ParameterStore`, por lo que no hay que tocar ni una línea de los controles visuales.

**Advertencia sobre `power`:** en el plugin el procesador no debe destruir el `AudioContext` ni recargar modelos al cambiar `power`; el equivalente es silenciar/resetear el motor (`panicAllNotesOff()`), detener el ritmo y suspender el procesado del bus de voces, manteniendo el plugin cargado.

---

## 3. Incrustar la UI Web en `juce::WebBrowserComponent` (JUCE 8)

### 3.1 Archivos que deben viajar en BinaryData

Se incrustan en el binario del plugin con `juce_add_binary_data` (CMake) o el recurso equivalente del Projucer:

- `index.html`, `css/styles.css`
- `js/state/parameterStore.js`, `js/music/theory.js`, `js/music/chordMemory.js`, `js/models/defaultModels.js`
- `js/ui/knobControl.js`, `js/ui/omnichordUI.js`
- `js/input/inputHandlers.js` (opcional si se usa QWERTY dentro del WebView)
- `index.html` debe cargar el adaptador `js/vst3-bridge.js` y no cargar los motores Web Audio (`js/audio/*`, `js/app.js`) cuando `window.__JUCE__` esté presente, o bien cargar un `app` adaptado que delegue en el puente.
- Los JSON `assets/models/om84-harmonics.json` y `assets/models/om84-neural-weights.json` pueden servirse por `ResourceProvider` para la UI, pero el motor C++ los lee directamente desde BinaryData / archivo de datos (sección 4).

Ejemplo CMake:

```cmake
juce_add_plugin(OM84Studio
    COMPANY_NAME "OM-84 Studio"
    PRODUCT_NAME "OM-84 Studio"
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT FALSE
    NEEDS_WEBVIEW2 TRUE          # Windows: backend WebView2 para ResourceProvider/UI moderna
    FORMATS VST3 AU Standalone
)

juce_add_binary_data(Om84Assets
    SOURCES
        index.html
        css/styles.css
        js/state/parameterStore.js
        js/music/theory.js
        js/music/chordMemory.js
        js/models/defaultModels.js
        js/ui/knobControl.js
        js/ui/omnichordUI.js
        js/input/inputHandlers.js
        js/vst3-bridge.js
        assets/models/om84-harmonics.json
        assets/models/om84-neural-weights.json
)

target_link_libraries(OM84Studio
    PRIVATE
        juce::juce_audio_utils
        juce::juce_audio_processors
        juce::juce_dsp
        juce::juce_gui_extra      # WebBrowserComponent
        juce::juce_data_structures
        Om84Assets
        # RTNeural (header-only): target o include path
)
```

> **Windows / WebView2:** con `NEEDS_WEBVIEW2 TRUE`, JUCE 8 compila y enlaza el backend WebView2 (el `ResourceProvider` no está disponible con el backend IE antiguo). Si el instalador necesita una carpeta de datos propia para WebView2 (p. ej. `%LOCALAPPDATA%/OM84Studio/WebView2`), configúrala en las opciones `WinWebView2` de `WebBrowserComponent::Options` antes de construir el componente; el runtime Evergreen de WebView2 debe estar presente en la máquina del usuario.

### 3.2 `PluginEditor` con `juce::WebBrowserComponent::Options`

```cpp
#include <optional>
#include <vector>
#include <cstring>

static std::optional<juce::WebBrowserComponent::Resource>
makeResource (const char* data, int size, juce::String mimeType)
{
    std::vector<std::byte> bytes ((size_t) size);
    std::memcpy (bytes.data(), data, (size_t) size);
    return juce::WebBrowserComponent::Resource { std::move (bytes), std::move (mimeType) };
}

// Mapea css/, js/, assets/models/ contra BinaryData y devuelve nullopt si no existe.
static std::optional<juce::WebBrowserComponent::Resource>
makeResourceForPath (const juce::String& path)
{
    if (path == "index.html")
        return makeResource (BinaryData::index_html, BinaryData::index_htmlSize, "text/html");
    if (path == "css/styles.css")
        return makeResource (BinaryData::styles_css, BinaryData::styles_cssSize, "text/css");
    // ... js/state/parameterStore.js, js/ui/*, js/models/defaultModels.js,
    // assets/models/*.json con sus MIME exactos ...
    return std::nullopt;
}

class PluginEditor final : public juce::AudioProcessorEditor,
                           private juce::Timer
{
public:
    explicit PluginEditor (PluginProcessor& p)
        : AudioProcessorEditor (&p), proc (p)
    {
        juce::WebBrowserComponent::Options opts;

#if JUCE_WINDOWS
        // WebView2 solo aplica en Windows; en macOS/Linux se conserva el backend nativo.
        opts = opts.withBackend (juce::WebBrowserComponent::Options::Backend::webview2);
        // Si se necesita carpeta de datos WebView2 propia, configurarla aquí con
        // las opciones WinWebView2 de Options antes de construir el componente.
#endif

        opts = opts
            .withNativeIntegrationEnabled()                     // inyecta window.__JUCE__
            .withResourceProvider ([] (const juce::String& url)
                -> std::optional<juce::WebBrowserComponent::Resource>
            {
                // JUCE entrega el path directo: "/", "/css/styles.css", "/js/app.js", ...
                juce::String path = url;
                if (path.contains ("..") || path.containsChar ('\\'))
                    return std::nullopt;
                if (path.startsWithChar ('/'))
                    path = path.substring (1);                  // quitar solo el '/' inicial
                if (path.isEmpty())
                    path = "index.html";                        // raíz -> index.html
                return makeResourceForPath (path);              // nullopt si no existe
            })
            .withEventListener ("om84.param", [this] (const juce::var& payload)
            {
                // NativeEventListener = std::function<void(juce::var)>: sin valor de retorno.
                // payload = { id: "harpSustain", value: 1.8, ... }
                proc.setParameterFromUi (payload);
            })
            .withEventListener ("om84.event", [this] (const juce::var& payload)
            {
                // noteOn / noteOff / chordPress / chordRelease / strumBand /
                // muteHarp / recToggle / panic / chordMemoryStep ...
                proc.postUiEvent (payload);
            })
            .withEventListener ("om84.ready", [this] (const juce::var&)
            {
                uiReady = true;
                proc.pushFullStateToUi (*this);
            });

        // Comprobar que la configuración de backend elegida está soportada en esta plataforma.
        if (! juce::WebBrowserComponent::areOptionsSupported (opts))
            jassertfalse; // En Windows: NEEDS_WEBVIEW2 TRUE + runtime WebView2 instalado.

        webView = std::make_unique<juce::WebBrowserComponent> (std::move (opts));
        addAndMakeVisible (*webView);
        webView->goToURL (juce::WebBrowserComponent::getResourceProviderRoot());

        setResizable (true, true);
        setResizeLimits (1024, 720, 3840, 2400);
        setSize (1440, 1040);
        startTimerHz (30);
    }

    void emitToUi (const juce::Identifier& eventId, const juce::var& payload)
    {
        // Emitir solo cuando la página ya cargó (evento 'om84.ready' desde JS)
        // y el WebView está visible. Llamar siempre desde el message thread.
        if (! uiReady || webView == nullptr)
            return;
        webView->emitEventIfBrowserIsVisible (eventId, payload);
    }

    void resized() override
    {
        webView->setBounds (getLocalBounds());
    }

private:
    void timerCallback() override
    {
        if (! uiReady)
            return;
        proc.drainHostParamChanges ([this] (const juce::String& id, const juce::var& value)
        {
            emitToUi (juce::Identifier ("om84.param"), makeParamEventPayload (id, value));
        });
        // Medidor RMS/VU y estado de transporte a ~30 Hz (message thread).
        proc.pushMeterToUi (*this);
    }

    PluginProcessor& proc;
    std::unique_ptr<juce::WebBrowserComponent> webView;
    bool uiReady = false;
};
```

> **Nota de compatibilidad JUCE 8.x:** el `NativeEventListener` de `Options::withEventListener` es `std::function<void(juce::var)>`, por lo que los callbacks **no devuelven** `juce::var`. La emisión C++→JS se hace con `WebBrowserComponent::emitEventIfBrowserIsVisible (juce::Identifier(eventId), payload)` una vez recibido `om84.ready`; `WebBrowserComponent::getBackend()` no forma parte de la API pública. Aísla la emisión en `emitToUi` y mantén el `uiReady` para no enviar eventos antes de que `window.__JUCE__.backend` esté inicializado.

### 3.3 Proveedor de recursos y MIME

`WebBrowserComponent::Resource` transporta bytes y MIME. El `ResourceProvider` debe:

- resolver `/` y cadenas vacías a `index.html`;
- rechazar rutas con `..` o barras invertidas (equivalente al bloqueo de `scripts/serve.js`);
- devolver MIME exactos: `.html` → `text/html`, `.css` → `text/css`, `.js` → `text/javascript`, `.json` → `application/json`, `.svg` → `image/svg+xml`;
- servir `js/models/defaultModels.js` y los JSON como recursos embebidos (sin `fetch` a disco ni red);
- funcionar con `index.html` abierto desde el WebView interno (no hay `http://localhost:8084` en un plugin).

### 3.4 Punto exacto de los marcadores `// VST3-BRIDGE:`

En el repositorio actual existen estos marcadores; el portado solo necesita sustituir su cuerpo, manteniendo intactos los IDs de parámetros y la UI:

| Archivo / marcador | Comportamiento Web actual | Sustituto en JUCE 8 |
| :--- | :--- | :--- |
| `js/state/parameterStore.js:169` (`// VST3-BRIDGE:` en `_notify`) | Notifica solo a suscriptores locales | Además de notificar a la UI, emitir `window.__JUCE__.backend.emitEvent('om84.param', { id, value })` cuando exista `window.__JUCE__`. Al recibir cambios del host, aplicar `store.set` con flag anti-eco. |
| `js/ui/knobControl.js:116` (`// VST3-BRIDGE:` en `resolveStore`) | Resuelve `window.__omniStore` o crea `ParameterStore` local | Permitir que el host inyecte un `store` compatible (mismo `get/set/subscribe/reset` + `PARAM_SCHEMA`). La UI de perillas no cambia. |
| `js/audio/synthEngine.js:295` (`// VST3-BRIDGE:` sobre `outputNode`) | `outputNode` se conecta a la etapa neuronal Web Audio | En el plugin el motor JS no se carga; el orquestador Web reconoce `window.__JUCE__` y envía los callbacks de alto nivel por `om84.event` al `Omni84Engine` C++ que renderiza en `processBlock`. |
| `js/audio/worklets/neural-stage-worklet.js:12` (`// VST3-BRIDGE:`) | Celda GRU en AudioWorklet | Misma celda GRU portada a C++ (`Om84GruCell`, sección 4) con paridad muestra a muestra frente al worklet, alimentada por el bus mezclado `Synth + Rhythm` antes del Rack FX. |
| `js/audio/worklets/recorder-worklet.js:13` (`// VST3-BRIDGE:`) | Captura PCM 16-bit y descarga `.wav` desde el navegador | Captura nativa post-limitador en el audio thread y escritura con `juce::AudioFormatWriter` WAV 16-bit estéreo en un hilo de disco, o exportación vía `FileChooser` desde el message thread. |

**Eventos de alto nivel sugeridos para `om84.event` (mismos callbacks de `OmniUI`/`app.js`):**

| Evento UI | Payload | Acción en C++ |
| :--- | :--- | :--- |
| `chordPress` / `chordRelease` | `{ root, quality, source, rows, pedal }` | `setChord(notes, mode)` / latch MEMORY / fallback; aplica `panicAllNotesOff()` scoped al modo. |
| `soloNoteOn` / `soloNoteOff` | `{ midi, velocity, mode, channel }` | En `solo`: voz polifónica ataque 8 ms/release 70 ms. En `harp_env`: `triggerHarpNote(midi, sustainSec, voiceBlend, velocity)`. |
| `strumBand` | `{ index 0..11, source, velocity }` | `CHORDS`: banda de `getStrumplateMidi(activeRoot, quality, 12, profile)` (3 notas plegadas a F#3..F4 × 4 octavas); `SOLO/HARP`: `getSoloStrumplateMidi(root, scale, 12, octaveShift)`. |
| `muteHarp` / `panic` | `{ reason }` | `muteHarp()` / `panicAllNotesOff()` inmediato con fades anti-clic. |
| `memorizeChord` / `chordMemoryStep` | `{ root, quality }` | Actualiza el acorde activo y el patrón de Auto-Bass. |
| `recToggle` | `{ active }` | Inicia/cierra escritura WAV nativa. |
| `uiReady` | `{}` | El editor envía el snapshot inicial de los 44 parámetros al WebView y sincroniza tema/modo. |

La lógica de QWERTY/Web MIDI (`js/input/inputHandlers.js`) puede mantenerse para teclado dentro del WebView, pero para MIDI hardware en un plugin VST3 se recomienda procesar `juce::MidiBuffer` en `processBlock()` y reenviar la misma máquina de estados (`C2..B3` acordes, `C4+` strum en `CHORDS`; `NoteOn/Off` y `CC#64` en `SOLO`/`HARP ENV`). En ambos casos los eventos deben entrar a la cola lock-free desde el hilo correspondiente; nunca tocar voces directamente desde el message thread.

---

## 4. Modelos, etapa neuronal y RTNeural (C++)

### 4.1 `om84-harmonics.json`: tablas de Fourier

El modelo contiene 5 timbres (`chordOrgan`, `harpVoice1`, `harpVoice2`, `soloKeyboard`, `autoBass`) con `real[16]`/`imag[16]` (coeficiente 0 = DC = 0) y `voicing`:

- `chordFilterHz = 1800`
- `harpFilterMultStart = 7`, `harpFilterMultEnd = 1.8`, `harpFilterQ = 2.2`
- `outputLowCutHz = 20`, `outputHighCutHz = 12000`

**En C++:**

1. Leer el JSON (`juce::JSON::parse` desde `BinaryData` o archivo de datos) en `prepareToPlay()`/constructor (message thread) y validar 5 timbres × 16 coeficientes finitos con `coeff[0] == 0`.
2. Construir tablas de onda por síntesis aditiva de Fourier (`sum_k (real[k] cos(kθ) + imag[k] sin(kθ))`) en `prepareToPlay()`. Para evitar aliasing en un motor de wavetable nativo, generar **tablas por octava/mipmap** (una tabla con los armónicos que caben bajo Nyquist para cada rango de frecuencia) o usar directamente síntesis aditiva por voz con osciladores limitados en banda. Reservar las tablas en memoria al preparar; en `processBlock()` solo leer y avanzar fase.
3. `voicing` se aplica a los filtros/jobs del motor C++ con los mismos valores por defecto.

### 4.2 `om84-neural-weights.json`: celda GRU residual de 8 unidades

El archivo usa el formato propio `om84-gru-rtneural-v1` (valores escalares mostrados según el modelo calibrado actual; pueden cambiar si se re-entrena, por lo que el parser debe leerlos siempre del JSON, nunca hardcodearlos):

```json
{
  "format": "om84-gru-rtneural-v1",
  "sampleRate": 44100,
  "hiddenSize": 8,
  "residual": true,
  "preGain": 1.0,
  "postGain": 0.9800000190734863,
  "mix": 1.440591812133789,
  "W_z": "8×1", "W_r": "8×1", "W_h": "8×1",
  "U_z": "8×8", "U_r": "8×8", "U_h": "8×8",
  "b_z": "8",   "b_r": "8",   "b_h": "8",
  "W_d": "1×8", "b_d": "1"
}
```

Las matrices son **row-major** (`M[i][j]`, fila = neurona de salida `i`, columna = entrada `j`). La celda GRU por canal (idéntica a `js/audio/worklets/neural-stage-worklet.js`) es:

```text
xIn = x * preGain * (0.5 + 1.5 * drive)

z_i = sigmoid( W_z[i]*xIn + b_z[i] + Σ_j U_z[i][j] * h_j )
r_i = sigmoid( W_r[i]*xIn + b_r[i] + Σ_j U_r[i][j] * h_j )
hCand_i = tanh( W_h[i]*xIn + b_h[i] + Σ_j U_h[i][j] * (r_j * h_j) )

correction = b_d[0] + Σ_k W_d[0][k] * hNext_k
hNext_k = clamp( (1 - z_k) * h_k + z_k * hCand_k, -4.0, +4.0 )

y = (x + drive * mix * correction) * postGain
dc[n] = y[n] - y[n-1] + R * dc[n-1]      // R = 0.995 (DC-blocker por canal)
salida = clamp(dc[n], -1.5, +1.5)
```

**Invariantes obligatorias del portado (NO eliminar):**

- `NEURAL_STATE_CLAMP = 4.0` sobre cada componente de `h`.
- `NEURAL_OUT_CLAMP = 1.5` sobre la muestra de salida (protección de oídos/parlantes).
- DC-blocker por canal con `R = 0.995` (nunca quitar; en hosts a sample rates distintos se puede conservar `R` o usar un HPF de 20 Hz equivalente, pero el bloqueo DC debe permanecer).
- Guardas `std::isfinite()`: si una entrada/estado/salida no es finita, resetear el estado oculto del canal y devolver bypass limpio `clamp(x, ±1.5)` o `0`.
- Bypass con latencia cero cuando `neuralEnabled == false` o no hay pesos válidos; resetear estados al reanudar para evitar clics.
- Revalidar tras convertir a `float` (un `double` finito puede desbordar a `Infinity` o colapsar a `0`).

**Carga de pesos en C++ (message thread / `prepareToPlay`):**

```cpp
#include <juce_data_structures/juce_data_structures.h>
// #include <RTNeural/RTNeural.h>  // header-only

struct Om84GruWeights
{
    static constexpr int H = 8;
    std::array<std::array<float, 1>, H> Wz, Wr, Wh;
    std::array<std::array<float, H>, H> Uz, Ur, Uh;
    std::array<float, H> bz {}, br {}, bh {};
    std::array<std::array<float, H>, 1> Wd {};
    std::array<float, 1> bd {};
    double sampleRate = 0.0;
    float preGain = 0.0f, postGain = 0.0f, mix = 0.0f;
    bool valid = false;
};

static bool readJsonNumber (const juce::var& v, double& out)
{
    if (! (v.isDouble() || v.isInt() || v.isInt64())) return false;
    out = (double) v;
    return std::isfinite (out);
}

static bool readMatrix (const juce::var& v, float* dst, int rows, int cols)
{
    if (auto* outer = v.getArray(); outer != nullptr && (int) outer->size() == rows)
    {
        for (int r = 0; r < rows; ++r)
        {
            auto* inner = (*outer)[r].getArray();
            if (inner == nullptr || (int) inner->size() != cols) return false;
            for (int c = 0; c < cols; ++c)
            {
                double d = 0.0;
                if (! readJsonNumber ((*inner)[c], d)) return false; // rechaza strings/null/bool
                const float f = (float) d;
                if (! std::isfinite (f)) return false;       // revalidar tras float
                dst[r * cols + c] = f;
            }
        }
        return true;
    }
    return false;
}

static bool readVector (const juce::var& v, float* dst, int len)
{
    auto* arr = v.getArray();
    if (arr == nullptr || (int) arr->size() != len) return false;
    for (int i = 0; i < len; ++i)
    {
        double d = 0.0;
        if (! readJsonNumber ((*arr)[i], d)) return false; // rechaza strings/null/bool
        const float f = (float) d;
        if (! std::isfinite (f)) return false;
        dst[i] = f;
    }
    return true;
}

static Om84GruWeights parseOm84Weights (const juce::String& jsonText)
{
    Om84GruWeights w;
    const juce::var root = juce::JSON::parse (jsonText);
    if (! root.isObject()) return w;

    const auto formatVar = root.getProperty ("format", juce::var());
    if (! formatVar.isString() || formatVar.toString() != "om84-gru-rtneural-v1") return w;

    double hiddenSize = 0.0;
    if (! readJsonNumber (root.getProperty ("hiddenSize", juce::var()), hiddenSize) ||
        std::floor (hiddenSize) != hiddenSize || (int) hiddenSize != 8) return w;

    const auto residualVar = root.getProperty ("residual", juce::var());
    if (! residualVar.isBool() || ! (bool) residualVar) return w;

    // Exigir explícitamente sampleRate/preGain/postGain/mix numéricos y finitos
    // (sin defaults silenciosos): el JSON siempre debe declararlos.
    double sampleRate = 0.0, preD = 0.0, postD = 0.0, mixD = 0.0;
    if (! readJsonNumber (root.getProperty ("sampleRate", juce::var()), sampleRate) ||
        sampleRate <= 0.0) return w;
    if (! readJsonNumber (root.getProperty ("preGain", juce::var()), preD) ||
        ! readJsonNumber (root.getProperty ("postGain", juce::var()), postD) ||
        ! readJsonNumber (root.getProperty ("mix", juce::var()), mixD)) return w;

    const float pre  = (float) preD;
    const float post = (float) postD;
    const float mix  = (float) mixD;
    if (! std::isfinite (pre) || pre <= 0.0f) return w;
    if (! std::isfinite (post) || post <= 0.0f) return w;
    if (! std::isfinite (mix)) return w;

    w.sampleRate = sampleRate;
    w.preGain = pre; w.postGain = post; w.mix = mix;

    // Matrices anidadas (8x1, 8x8, 1x8) y vectores planos de sesgo (8, 1).
    // Si cualquier lectura/validación falla, devolver w con valid=false y
    // dejar la etapa en bypass limpio.
    w.valid = readMatrix (root.getProperty ("W_z", {}), &w.Wz[0][0], 8, 1)
           && readMatrix (root.getProperty ("W_r", {}), &w.Wr[0][0], 8, 1)
           && readMatrix (root.getProperty ("W_h", {}), &w.Wh[0][0], 8, 1)
           && readMatrix (root.getProperty ("U_z", {}), &w.Uz[0][0], 8, 8)
           && readMatrix (root.getProperty ("U_r", {}), &w.Ur[0][0], 8, 8)
           && readMatrix (root.getProperty ("U_h", {}), &w.Uh[0][0], 8, 8)
           && readVector (root.getProperty ("b_z", {}), w.bz.data(), 8)
           && readVector (root.getProperty ("b_r", {}), w.br.data(), 8)
           && readVector (root.getProperty ("b_h", {}), w.bh.data(), 8)
           && readMatrix (root.getProperty ("W_d", {}), &w.Wd[0][0], 1, 8)
           && readVector (root.getProperty ("b_d", {}), w.bd.data(), 1);
    return w;
}
```

**Celda `Om84GruCell` (ruta principal de carga directa del JSON):**

Esta celda es la traducción 1:1 de `_stepGru` del worklet, sin asignaciones y con clamp de estado antes de la capa densa. Es la **ruta recomendada** para cargar `om84-neural-weights.json` en C++ y garantiza paridad numérica con la versión Web.

```cpp
class Om84GruCell
{
public:
    static constexpr int H = 8;

    explicit Om84GruCell (const Om84GruWeights& weights) : w (weights) {}

    void reset() { z.fill (0.0f); r.fill (0.0f); hCand.fill (0.0f); }

    // Devuelve la corrección densa b_d + W_d * hNext, o NaN si diverge.
    float step (std::array<float, H>& h, float xIn)
    {
        for (int i = 0; i < H; ++i)
        {
            float az = w.Wz[i][0] * xIn + w.bz[i];
            float ar = w.Wr[i][0] * xIn + w.br[i];
            for (int j = 0; j < H; ++j)
            {
                az += w.Uz[i][j] * h[j];
                ar += w.Ur[i][j] * h[j];
            }
            z[i] = sigmoid (az);
            r[i] = sigmoid (ar);
        }

        for (int i = 0; i < H; ++i)
        {
            float ah = w.Wh[i][0] * xIn + w.bh[i];
            for (int j = 0; j < H; ++j)
                ah += w.Uh[i][j] * (r[j] * h[j]);   // OM-84: r_j * h_j antes del producto recurrente
            const float cand = std::tanh (ah);
            if (! std::isfinite (cand)) return std::numeric_limits<float>::quiet_NaN();
            hCand[i] = cand;
        }

        float correction = w.bd[0];
        for (int k = 0; k < H; ++k)
        {
            // Convención OM-84: hNext = (1 - z) * h + z * hCand, con clamp antes de W_d.
            float next = (1.0f - z[k]) * h[k] + z[k] * hCand[k];
            next = juce::jlimit (-4.0f, 4.0f, next);  // NEURAL_STATE_CLAMP
            if (! std::isfinite (next)) return std::numeric_limits<float>::quiet_NaN();
            h[k] = next;
            correction += w.Wd[0][k] * next;
        }
        return correction;
    }

private:
    static float sigmoid (float x)
    {
        if (x >= 0.0f) { const float e = std::exp (-x); return 1.0f / (1.0f + e); }
        const float e = std::exp (x);
        return e / (1.0f + e);
    }

    const Om84GruWeights& w;
    std::array<float, H> z {}, r {}, hCand {};
};
```

**Relación con RTNeural (sin saltarse la paridad):**

El archivo `om84-neural-weights.json` es el **contrato propio de OM-84** (`om84-gru-rtneural-v1`, matrices desglosadas), no un modelo JSON de capas nativo de RTNeural. Además, la celda OM-84 **no coincide con la convención GRU estándar de RTNeural**:

- OM-84 calcula `hNext = (1 - z) * h + z * hCand`; la GRU estándar de RTNeural usa la convención de actualización opuesta respecto a `z`/`hCand`.
- OM-84 aplica la compuerta de reset dentro del producto recurrente: `U_h · (r ⊙ h)`; la GRU estándar de RTNeural aplica `r_i` después del producto recurrente.
- OM-84 clampea `hNext` a `±4.0` **antes** de calcular la capa densa `b_d + W_d * hNext`.

Por eso, **volcar estas matrices directamente en `RTNeural::GRULayer` o generar el JSON estándar de RTNeural y usar su parser oficial NO reproduce el worklet**. Con los pesos reales, una carga directa en la GRU estándar produce discrepancias de corrección (~`0.309`) y de estado (~`0.367`).

Rutas válidas:

1. **Principal — `Om84GruCell` + RTNeural para la capa densa/verificación:** cargar el JSON con `parseOm84Weights()` y ejecutar `Om84GruCell::step()` (arriba) tal cual. La capa densa puede implementarse con `RTNeural::DenseT<float, 8, 1>` recibiendo `hNext` (ya clampeado) o con el bucle `correction` de la propia celda; `RTNeural` puede usarse además como referencia cruzada de la capa densa en tests.
2. **Kernel RTNeural personalizado (opcional, solo con paridad demostrada):** si se quiere usar el motor de RTNeural para la recurrencia, implementar una capa/kernel propio en RTNeural que reproduzca **ambas** convenciones OM-84 (compuerta `hNext=(1-z)h+z hCand` y `U_h·(r⊙h)`), aplique el clamp `±4.0` antes de la capa densa y supere un test de paridad **muestra a muestra** contra el worklet JS (tolerancia float `≤ 1e-6`) con los pesos reales. Hasta que exista esa prueba, `Om84GruCell` es la ruta de carga directa recomendada.

**Procesado en `processBlock()` (por bloque, sin asignaciones):**

```cpp
void NeuralStage::process (juce::AudioBuffer<float>& buffer, int numSamples,
                           bool enabled, float drive)
{
    if (! weights.valid || ! enabled)
    {
        resetStates();
        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
            juce::FloatVectorOperations::clip (buffer.getWritePointer (ch),
                                               buffer.getReadPointer (ch),
                                               -1.5f, 1.5f, numSamples);
        return;
    }

    drive = juce::jlimit (0.0f, 1.0f, drive);
    const float preScale  = weights.preGain * (0.5f + 1.5f * drive);
    const float mixScale  = drive * weights.mix;
    const float postGain  = weights.postGain;

    for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
    {
        auto& state = channelState[ch < 2 ? ch : 0];
        auto* data = buffer.getWritePointer (ch);
        for (int n = 0; n < numSamples; ++n)
        {
            const float x = data[n];
            if (! std::isfinite (x)) { resetChannel (state); data[n] = 0.0f; continue; }

            const float correction = gru.step (state.hidden, x * preScale); // incluye bd + Wd*h
            if (! std::isfinite (correction)) { resetChannel (state); data[n] = juce::jlimit (-1.5f, 1.5f, x); continue; }

            const float y = (x + mixScale * correction) * postGain;
            if (! std::isfinite (y)) { resetChannel (state); data[n] = juce::jlimit (-1.5f, 1.5f, x); continue; }

            const float dc = y - state.prevY + 0.995f * state.dc;
            if (! std::isfinite (dc)) { resetChannel (state); data[n] = juce::jlimit (-1.5f, 1.5f, x); continue; }
            state.prevY = y;
            state.dc = dc;
            data[n] = juce::jlimit (-1.5f, 1.5f, dc);
        }
    }
}
```

> Los pesos se leen del JSON una sola vez en `prepareToPlay()` (o al cargar preset si se permitiera), nunca en `processBlock()`. El `sampleRate` del JSON (`44100`) es el usado en la calibración; a otras frecuencias el modelo sigue siendo estable gracias a los clamps y el DC-blocker debe recalibrarse/adaptarse si se busca respuesta idéntica.

---

## 5. Migración de `synthEngine.js` a `processBlock()`

### 5.1 Contrato acústico a preservar

| Voz | Web Audio actual | Implementación C++ recomendada |
| :--- | :--- | :--- |
| Buses / salida | `chordBus`, `harpBus`, `soloBus`, `bassBus` → `mixBus` → HPF 20 Hz → LPF 12 kHz → `outputNode` | 4 buses `float` preasignados + filtros `juce::dsp::IIR`/StateVariable 20 Hz/12 kHz; sumar antes de la etapa neuronal. |
| Acordes divide-down | `setChord(notes)` con `PeriodicWave(chordOrgan)`, crossfade 18 ms, deriva LFO ±1.5 cents, LP 1800 Hz, nivel `0.2/sqrt(n)` | Tabla de onda `chordOrgan` mipmapped; 1 voz por nota del voicing; rampas lineales/exponenciales de 18 ms; LFO por voz ±1.5 cents; filtro LP a 1800 Hz; anti-clic al cambiar voicing. |
| SonicStrings / Harp Env | `triggerHarpNote(midi, {sustainSec, voiceBlend, velocity})` con 2 osciladores (`harpVoice1`/`harpVoice2`), mezcla equal-power, ataque 5 ms, VCF Q=2.2 de `7f→1.8f` durante el sustain, cola exponencial y `VoicePool(18)` | Pool fijo de 18 voces preasignadas (robo de la más antigua con fade 15 ms); 2 fases/osciladores por voz; ganancias `cos/sin(blend*pi/2)`; filtro SVF con Q=2.2 y envolvente de corte; rampa de ataque 5 ms y decaimiento exponencial con piso `0.0001`. |
| SOLO NOTES | `noteOnSolo(midi, velocity)` ataque 8 ms / `noteOffSolo` release 70 ms, `soloKeyboard` | Voces polifónicas preasignadas con mapa MIDI→voz; ataque 8 ms, release 70 ms, tabla `soloKeyboard`; gestión de retrigger y robo si se agotan. |
| AUTO-BASS | `triggerBass(midi, durationSec, velocity)`: `autoBass`, LP 850→160 Hz en 110 ms, peaking 120 Hz (+4.5 dB Q=1), ataque 6 ms, nivel 0.45 | Voz monofónica/última nota o pool pequeño; filtro LP con envolvente de corte, peaking estático 120 Hz +4.5 dB; misma envolvente; alimentado por `AUTO-BASS` del ritmo. |
| Volúmenes | `setVolumes({chord, harp, solo, bass})` desde `chordVolume`/`harpVolume` | `SmoothedValue` 10 ms sobre ganancias de bus; `solo`/`bass` con defaults 0.78/0.6 (sin parámetro dedicado en `PARAM_SCHEMA`). |
| `panicAllNotesOff()` | `stopChord`, `muteHarp`, release de SOLO y BAS en 30 ms | Fade anti-clic de 30 ms y reset de estados de voz; llamar al cambiar `playMode` y al apagar `power`. |

### 5.2 Estructura real-time safe

- `prepareToPlay(double sampleRate, int samplesPerBlock)`: dimensionar buffers/tablas/voces, construir wavetables desde `om84-harmonics.json`, inicializar filtros y `SmoothedValue`, reservar la cola de eventos. **Ninguna** asignación dentro de `processBlock()`.
- `processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)`: `juce::ScopedNoDenormals`; leer parámetros atómicos una vez por bloque; drenar la cola de eventos UI y el `MidiBuffer` con offsets de muestra; renderizar voces y ritmo por bloques internos (p. ej. 32–128 muestras); mezclar; pasar por `NeuralStage`; pasar por `EffectsChain`; escribir en la salida del plugin (estéreo; si el host pide mono, sumar/duplicar según canal).
- `processBlock` no debe leer archivos, ejecutar `juce::JSON::parse`, crear `std::function` en caluroso ni usar `DBG` dentro del audio callback.
- `releaseResources()` libera solo en message thread.

### 5.3 Scheduler y eventos en C++

- Sustituir el `Lookahead Scheduler` de `setInterval`/`setTimeout` (`LOOKAHEAD_MS = 25`, `SCHEDULE_AHEAD_SEC = 0.1` en la web) por un **reloj determinista por muestras** basado en `AudioPlayHead` (posiciones/PPQ) o un contador interno `samplePos`. Los eventos de paso se agendan con offsets de muestra exactos dentro del bloque y se reparten en buffers internos; no se usan timers de sistema operativo en el audio thread.
- Mantener los 10 patrones exactos de `PATTERNS` (`rock1…waltz`), `swing = 0.32` en `swing` y `0.28` en `blues`, `waltz` con 12 pasos (3/4). Los patrones y el mapeo de `bass` (`0..3` → `[raíz, 5.ª, 3.ª, 7.ª/8.ª]`) pueden generarse como tablas `constexpr` desde los mismos strings.
- La batería analógica se sintetiza con las mismas recetas: kick seno 150→48 Hz + clic de ruido HPF 1.5 kHz; snare triángulo 185 Hz + ruido HPF 1.2 kHz/LPF 4 kHz; hi-hat con 6 cuadradas inarmónicas `[205.3, 304.4, 369.6, 522.7, 540, 800]` + HPF 7 kHz; rim 480/1720 Hz; clave 2450 Hz; conga 215→180 Hz. El buffer de ruido determinista (LCG `seed = 0x84`, 1 s) se crea en `prepareToPlay()` (no por disparo).
- **CHORD MEMORY** en C++: en el primer downbeat tras `PLAY` reproducir el acorde actual (índice 0) sin avanzar; en los siguientes downbeats avanzar en bucle con `advanceStep()` (hasta 64 pasos). Los eventos de `REC/PLAY/STEP/CLEAR` entran por la cola de UI y se aplican en límites de bloque/muestra.
- **SYNCHRO START:** al primer evento de acorde en `CHORDS` con `synchroStart` armado, iniciar el reloj del ritmo y desarmar `synchroStart`.

---

## 6. Migración de `rhythmEngine.js`, `effectsChain.js` y `wavRecorder.js`

### 6.1 `rhythmEngine.js` → motor de ritmo C++

- Estructura fija de patrones (`steps`, `swing`, líneas `voices`, `bass`, `chordPulse`) idéntica a `PATTERNS`/`OM84_RHYTHMS`.
- Cada paso se evalúa en su muestra exacta: dispara voces de batería, `AUTO-BASS` (si `autoBass`), `chordPulse` y notifica a la UI el `stepIndex`/`isDownbeat` mediante un contador atómico que el timer de 30 Hz lee (nunca un callback JS desde audio thread).
- Los sonidos de percusión se sintetizan en C++ (tablas de ruido + osciladores senos/triángulos/cuadrados preasignados); las envolventes usan piso seguro `0.0001` antes de rampas exponenciales y cierre lineal a 0, igual que `applyPercussiveEnvelope`/`fadeOutParam`.
- `setTempo`/`setStyle` en caliente deben cancelar la programación pendiente de la ventana lookahead sin solapar pasos (misma semántica que `RhythmEngine.stop()/setStyle()`), ahora mediante sample offsets pendientes.
- `tempo` puede seguir el BPM del host (`AudioPlayHead`) o el parámetro `tempo`; documentar la política elegida (recomendado: parámetro `tempo` como BPM interno por defecto y opción de sincronía al host).

### 6.2 `effectsChain.js` → cadena C++ (`juce::dsp`)

Orden exacto a preservar:

1. **Lo-Fi Warmth:** HPF 55 Hz → peaking 420 Hz (Q 0.9, ganancia `+3.5 dB * warmth`) → LPF `14000 → 4500 Hz` según `warmth`.
2. **Dimension Chorus:** 2 líneas de delay 12 ms (L) y 18 ms (R), LFO seno 0.45 Hz con profundidad ±2.5 ms en contrafase (`+` L, `-` R), dry/wet `1-chorusMix` / `chorusMix`.
3. **Tape Echo:** delays estéreo `delayTime` (L) y `delayTime * 1.06` (R), filtro LP 2.8 kHz y feedback 0.38 por canal, dry/wet `1-delayMix` / `delayMix`.
4. **Spring/Space Reverb:** convolución estéreo con IR generada algorítmicamente (2.4 s, decay 2.6, ruido difuso + 4 parciales metálicos `[311.13, 587.33, 841.99, 1318.51]` pesos `[0.42, 0.28, 0.18, 0.12]`, fade-in 2 ms/fade-out 30 ms). En C++ generar la IR una vez en `prepareToPlay()` (misma fórmula/seed que `createSpringSpaceIR` o embeberla como recurso) y usar `juce::dsp::Convolution` con `loadImpulseResponse` fuera del audio thread; dry/wet `1-reverbMix` / `reverbMix`.
5. **MasterGain** (`masterVolume`) → **Limitador** (`DynamicsCompressor`: threshold -3 dB, knee 6, ratio 12, attack 3 ms, release 150 ms) → **Analyser**/medidor RMS post-limitador para la UI (escala RMS ×2.5, suavizado ataque 0.5 / release 0.12 como referencia visual).

Usar `juce::SmoothedValue` con constante de tiempo ~20 ms para todos los parámetros de mezcla/delay/ganancia, tal como el `setTargetAtTime` web. Evitar `juce::Reverb` si se busca paridad con la IR propia; `juce::dsp::Convolution` es la ruta directa.

### 6.3 `wavRecorder.js` → exportación WAV nativa

- El tap post-limitador/analyser del grafo corresponde al punto de captura nativo (estéreo, tras limitador).
- En `processBlock()`, si la grabación está activa, copiar muestras a un buffer circular/FIFO lock-free preasignado (máximo 5 minutos = `MAX_RECORDING_SEC = 300`; proteger memoria y avisar auto-stop).
- Un hilo de disco (`juce::Thread`/`juce::TimeSliceThread`) consume el FIFO y escribe con `juce::AudioFormatWriter` WAV 16-bit PCM estéreo, cabecera RIFF/WAVE/fmt/data (equivalente a `encodeWav16Bit` y `recorder-worklet.js`). El nombrado `om84-session-YYYYMMDD-HHMMSS.wav` puede mantenerse; en plugin ofrecer `FileChooser` o "reveal in folder" desde el message thread.
- No usar `ScriptProcessorNode`/`AudioWorklet` dentro del plugin; el marcador `js/audio/worklets/recorder-worklet.js:13` indica exactamente este reemplazo.
- La UI sigue mostrando el timer en vivo con `setRecording`/`setRecElapsed` a partir del estado comunicado por C++ (message thread).

---

## 7. Plan de portado paso a paso y validación

1. **Crear proyecto JUCE 8** (`juce_add_plugin` VST3/AU, `IS_SYNTH TRUE`, `NEEDS_MIDI_INPUT TRUE`, `NEEDS_MIDI_OUTPUT FALSE`), con CMake + `juce_dsp` + `juce_gui_extra` + `juce_audio_processors`.
2. **Implementar `PluginProcessor`** con `APVTS` y `createParameterLayout()` de la sección 2.3; verificar que los **44 IDs**, defaults y opciones coinciden con `PARAM_SCHEMA` mediante un test C++ (o script que compare `getParameters()` con `PARAM_SCHEMA` exportado).
3. **Cargar modelos** JSON en `prepareToPlay()`: `om84-harmonics.json` → wavetables; `om84-neural-weights.json` → `Om84GruWeights`/`Om84GruCell` (+ RTNeural para capa densa si se desea) + clamps/DC-blocker.
4. **Portar `Omni84SynthEngine`** (sección 5): buses, 5 timbres, VoicePool 18, envolventes anti-clic, panic.
5. **Portar `RhythmEngine`** (sección 6.1): 10 patrones, reloj por muestras, batería analógica, AUTO-BASS, SYNCHRO START, downbeat para Chord Memory.
6. **Portar `EffectsChain`** (sección 6.2): Warmth → Chorus → Echo → Reverb → Master → Limiter → medidor; IR en `prepareToPlay`.
7. **Integrar `NeuralStage`** entre mezcla Synth+Rhythm y entrada de EffectsChain, con bypass y recuperación anti-NaN.
8. **Montar `PluginEditor` + `WebBrowserComponent`** (sección 3): BinaryData, ResourceProvider, `window.__JUCE__.backend`, adaptador `js/vst3-bridge.js`, eventos de alto nivel lock-free. Sustituir los cinco marcadores `// VST3-BRIDGE:`.
9. **Portar presets/estado** con `APVTS::copyState()`/`replaceState()` en `getStateInformation`/`setStateInformation`; los presets guardan los mismos IDs del contrato Web.
10. **QA del plugin nativo** (paridad con la web):
    - 84 acordes y combinaciones (`Maj+7th`, `Min+7th`, `Maj+Min`, `Maj+Min+7th`) con notas idénticas a `getChordPadMidi`.
    - 12 contactos de Strumplate (3 notas × 4 octavas según `getStrumplateMidi`) y 36 notas de SOLO NOTES en `chromatic` y `scale`.
    - 3 modos y `panicAllNotesOff()` sin notas colgadas; `MEMORY` latch; `SYNCHRO START`.
    - 10 ritmos con Waltz 3/4 de 12 pasos y offsets de swing 0.32/0.28; CHORD MEMORY en downbeat (primer acorde sin saltar).
    - Estrés de rasgueo 30 s con `HARP SUSTAIN=4.5`: máximo 18 voces activas, cero NaN/Inf, salida finita, sin clipping destructivo; CPU estable en 4 hilos.
    - Etapa neuronal: `neuralEnabled` off → bypass exacto; `neuralDrive` varía; entrada corrupta/NaN se recupera; RTNeural coincide con la celda de referencia dentro de tolerancia float.
    - Rack FX: parámetros coinciden con los rangos de la tabla; limitador y medidor post-limitador.
    - WAV 16-bit estéreo escrito por `AudioFormatWriter` con cabecera válida y audio no silencioso; apertura en editor de audio.
    - UI en `WebBrowserComponent`: ambos temas `OM-84 Ivory`/`Grey`, 36 botones/12 bandas/perillas, sin errores de consola, evento `uiReady` sincroniza los 44 parámetros, automatización del host reflejada en la UI y viceversa.

---

## 8. Riesgos, invariantes y notas de licencia

- **No tocar IDs ni rangos:** cualquier cambio en `PARAM_SCHEMA` rompe presets/automatizaciones del plugin y la paridad Web↔VST3. Las versiones de parámetros empiezan en `1` y deben permanecer.
- **Invariantes DSP:** `EXP_RAMP_FLOOR = 0.0001` (nunca rampas exponenciales a 0/negativo), `MAX_HARP_VOICES = 18`, `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, DC-blocker siempre activo, guardas `std::isfinite`; en el scheduler C++ conservar la semántica de no generar ráfagas si el hilo se retrasa.
- **Determinismo y hilo de audio:** evitar `std::mutex`/asignaciones en `processBlock`; los modelos se cargan antes de procesar; la UI nunca bloquea al audio.
- **Muestras OM-27:** el pack usado para calibrar `training/samples/Omnichord` no debe redistribuirse públicamente sin revisar permisos o re-entrenar con fuentes CC0; los pesos/armónicos JSON son parámetros derivados, pero conviene documentar su origen antes de publicar el plugin.
- **`file://` vs plugin:** en el plugin no existe `file://`; el `ResourceProvider` sirve todo embebido. En la versión web se mantiene el fallback `file://` (desactivado `addModule` en `neuralStage.js`/`wavRecorder.js` y modelos embebidos en `defaultModels.js`).

---

## 9. Referencias internas del repositorio

- Contrato de parámetros: [`js/state/parameterStore.js`](../js/state/parameterStore.js)
- Teoría y mapas: [`js/music/theory.js`](../js/music/theory.js) · [`js/music/chordMemory.js`](../js/music/chordMemory.js)
- Modelos: [`assets/models/om84-harmonics.json`](../assets/models/om84-harmonics.json) · [`assets/models/om84-neural-weights.json`](../assets/models/om84-neural-weights.json) · [`js/models/defaultModels.js`](../js/models/defaultModels.js)
- Celda GRU de referencia: [`js/audio/worklets/neural-stage-worklet.js`](../js/audio/worklets/neural-stage-worklet.js)
- Motores a portar: [`js/audio/synthEngine.js`](../js/audio/synthEngine.js) · [`js/audio/rhythmEngine.js`](../js/audio/rhythmEngine.js) · [`js/audio/effectsChain.js`](../js/audio/effectsChain.js) · [`js/audio/wavRecorder.js`](../js/audio/wavRecorder.js) · [`js/audio/voicePool.js`](../js/audio/voicePool.js)
- UI reutilizable: [`index.html`](../index.html) · [`css/styles.css`](../css/styles.css) · [`js/ui/knobControl.js`](../js/ui/knobControl.js) · [`js/ui/omnichordUI.js`](../js/ui/omnichordUI.js)

---

## 10. Adenda Fase 8 — Doble Circuito Analógico Exacto (`OM-84` / `OM-27`)

En la Fase 8 se añadieron **2 parámetros aditivos** al contrato `PARAM_SCHEMA` (30 parámetros totales en `APVTS`, sin modificar ni renombrar ninguno de los 28 originales):

| ID (`PARAM_SCHEMA` / `APVTS`) | Tipo | Opciones | Default | Uso DSP |
| :--- | :--- | :--- | :--- | :--- |
| `circuitProfile` | `AudioParameterChoice` | `["om84", "om27"]` | `"om84"` | Conmuta redes pasivas $R,L,C$, divisores (`M5L8253P` vs `M083`), diafonía `M747`, arpa (`LC 1565 Hz + Q10` vs `1M||1nF`), `EXT OUTPUT 132.63 Hz` y `CY` (`550 ms` vs `180 ms`). |
| `vintageTuning` | `AudioParameterChoice` | `["studio440", "vintage"]` | `"studio440"` | Activa la calibración real del reloj RC (`+2.5¢` OM-84 / `+5.62¢` OM-27 + micro-caída RC `-0.14/-0.16¢`). |

### Correspondencia 1:1 hacia C++ (`JUCE 8`)
- **`js/audio/circuitModels.js`** → cabecera `Om84CircuitModels.h` (`constexpr std::array<int, 12> kM083Divisors`, `bilinearBiquadFromAnalog`, `computePassiveChordCoeffs`, `computePassiveBassCoeffs`, `computeHarpVoice2Coeffs`, `computeMasterStageCoeffs` alimentando `juce::dsp::IIR::Filter<float>`).
- **Calidez BJT de 2.º orden puro (`createBjtWarmthCurve`):** usar `y = x + a * x * x` (sin término cúbico) antes de los filtros Master para evitar intermodulación de `5.6 Hz` sobre acordes de 3 voces.
- **Harp Voice 1 (`OM-84`):** filtro peaking `1480 Hz, Q=1.9, +7.5 dB` modulado en frecuencia por `f_root / 64` filtrado a `3.39 Hz` (1 polo).
- **Batería Twin-T (`rhythmEngine.js`):** resonadores `49.8 Hz`, `234.1 Hz`, `1560.3 Hz` y ruido avalancha filtrado en `12.78 kHz (Q=3.2)` + HP `5.5 kHz`.
- **Etapa Neuronal (`RTNeural` GRU):** queda desactivada por defecto (`neuralEnabled = false`) como etapa residual opcional de coloración de salida (`TA7222AP` / parlante `8 Ω`).

---

## 11. Adenda Fases 10–14 — Salida `SPEAKER 3.5"`, Foley, UI 3D Blender (`39` IDs `APVTS`)

En las Fases 10, 13 y 14 se añadieron **9 parámetros aditivos** al contrato `PARAM_SCHEMA` (total congelado: **39 parámetros** en `APVTS`, sin modificar ni renombrar los 30 previos):

| # | ID (`PARAM_SCHEMA` / `APVTS`) | Fase | Tipo C++ | Rango / Opciones (orden exacto) | Default | Uso |
| :-: | :--- | :-: | :--- | :--- | :--- | :--- |
| 31 | `outputMode` | 10 | `AudioParameterChoice` | `["line", "speaker"]` | `"line"` | Salida directa de línea vs simulación acústica de altavoz interno 3.5". |
| 32 | `uiLayout` | 13 | `AudioParameterChoice` | `["real", "compact"]` | `"real"` | `real` = hardware 3D fotorrealista Blender (`#om84-stage-3d`); `compact` = vista ligera 2D. |
| 33 | `studioBarOpen` | 13 | `AudioParameterBool` | `false / true` | `true` | Estado desplegado/plegado de la barra Studio superior. |
| 34 | `buttonClicks` | 13 | `AudioParameterBool` | `false / true` | `true` | Foley mecánico real de botones (`assets/sfx/`), fuera del grafo DSP/WAV. |
| 35 | `soloVolume` | 14 | `AudioParameterFloat` | `0.0 .. 1.0` | `0.78` | Anillo exterior de `KNOB_CHORD_DUAL` (`keyboard` → `synth.soloBus`). |
| 36 | `rhythmBank` | 14 | `AudioParameterBool` | `false / true` | `false` | Banco dual de los 5 botones de ritmo (`false` = superior `rock1..country`, `true` = inferior `march..waltz`). |
| 37 | `chordMemoryMode` | 14 | `AudioParameterBool` | `false / true` | `false` | `BTN_MEM_POWER`: `false` = reproducción (`PLAY/REPEAT/STEP`), `true` = grabación (`REC/DELETE/ENTER`). |
| 38 | `chordMemoryRepeat` | 14 | `AudioParameterBool` | `false / true` | `true` | Bucle infinito vs *one-shot* al final de la secuencia en `ChordMemorySequencer`. |
| 39 | `buttonColorway` | 14 | `AudioParameterChoice` | `["blue-red", "red-blue"]` | `"blue-red"` | Acabado cromático de los botones `BTN_RHYTHM_BANK` y `BTN_MEM_POWER` (`_BR_` vs `_RB_`). |

### Assets 3D de UI (`juce_add_binary_data`)
Para incrustar la interfaz 3D fotorrealista Blender 5.3.1 dentro de `juce::WebBrowserComponent`, añadir al `BinaryData` y al `ResourceProvider` (MIME exacto `image/webp` y `text/javascript`):
- `assets/ui/om84-ivory-base.webp`
- `assets/ui/om84-grey-base.webp`
- `assets/ui/om84-ivory-sprites.webp`
- `assets/ui/om84-grey-sprites.webp`
- `assets/ui/studio-desk-walnut.webp`
- `assets/ui/om84Layout.js` (UMD `window.OmniBlenderLayout`, `106` sprites, `36` teclas, `12` botones, `6` perillas / `8` sliders, `2` LEDs, `12` zonas `SonicStrings` + `MUTE`)
- `js/ui/blenderHardwareUI.js` (controlador UI puro, **cero** llamadas Web Audio / `AudioNode`)

*(Nota: los 5 archivos `.webp` suman ~`701 KB`; no se requieren los `.png` ni `.blend` de `blender/` dentro del binario VST3.)*

---

## 12. Adenda Fase 16 — `KEYBOARD` (OM-84 Mono), Hovers Exactos y Assets 4K + Filmstrips 3D (`42` IDs `APVTS`)

En la Fase 16 se añadieron **3 parámetros aditivos** al contrato `PARAM_SCHEMA` (42 parámetros en aquel hito; **43** tras `fxRackOpen` de la Fase 17, §13; sin modificar ni renombrar los 39 previos):

| # | ID (`PARAM_SCHEMA` / `APVTS`) | Tipo C++ | Rango / Opciones (orden exacto) | Default | Uso |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 40 | `showHovers` | `AudioParameterBool` | `false / true` | `false` | Activa/desactiva visualmente los contornos hover en botones, perillas, zonas `SonicStrings` y `MUTE` (`⚙ SETUP`). |
| 41 | `keyboardPolyMode` | `AudioParameterChoice` | `["mono", "poly"]` | `"mono"` | En `KEYBOARD` / `HARP`: prioridad a última nota con pila legato (`mono`, comportamiento real OM-84) o polifonía libre (`poly`). |
| 42 | `melodicMatrixRole` | `AudioParameterChoice` | `["chords", "notes"]` | `"chords"` | Rol de la matriz física 3D de 36 botones cuando el usuario está en `KEYBOARD` / `HARP` (permite mantener acordes/acompañamiento vivo). |

### Nuevos assets 4K y módulos UI (`juce_add_binary_data`)
Actualización del paquete `assets/ui/` a **4K (`3840×2112`)** con **7 archivos `.webp` (~`2.2 MB` totales)**:
- `assets/ui/om84-ivory-base.webp` (`3840×2112`, `615 KB`) y `assets/ui/om84-grey-base.webp` (`3840×2112`, `592 KB`)
- `assets/ui/om84-ivory-sprites.webp` (`2048×712`, `175 KB`) y `assets/ui/om84-grey-sprites.webp` (`2048×712`, `163 KB`) — **`108` sprites**, incluyendo LEDs reales Cycles `LED_POWER_ON` y `LED_MEMORY_ON`
- `assets/ui/om84-ivory-knobs.webp` (`3780×1024`, `290 KB`) y `assets/ui/om84-grey-knobs.webp` (`3780×1024`, `290 KB`) — **8 filmstrips × 25 ángulos** renderizados en Cycles 3D con máscaras elípticas/anulares independientes en perillas dobles
- `assets/ui/studio-desk-walnut.webp` (`2560×1440`, `148 KB`)
- `assets/ui/om84Layout.js` (`26 KB`, UMD `window.OmniBlenderLayout`, `capBox`, `quad`, `onBox` y `knobFilmstrips`)
- `js/ui/melodicKeyboardUI.js` (teclado desplegable de 29 teclas `C3..E5`, UMD puro, **cero** Web Audio / `AudioNode`)

---

## 13. Adenda Fase 17 — Remediación, Estabilidad y 43.er Parámetro (`fxRackOpen`)

La Fase 17 añadió **1 parámetro aditivo** (`fxRackOpen`, booleano, default `true`) al final de `PARAM_SCHEMA`, elevando el contrato congelado a **43 IDs** en `APVTS` sin renombrar ni alterar ninguno de los 42 previos. La Tabla 2.2, `createParameterLayout()` y `kParamIds[43]` de las secciones 2.2–2.4 ya reflejan los **43 IDs** y sus **defaults reales** (`voiceBlend = 0`, `neuralEnabled = false`, `reverbMix = chorusMix = delayMix = warmth = 0`, `fxRackOpen = true`); los flags de sesión `power`, `rhythmPlaying` y `synchroStart` llevan `persist: false` en `saveToStorage()`.

| # | ID (`PARAM_SCHEMA` / `APVTS`) | Tipo C++ | Rango / Opciones | Default | Uso |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 43 | `fxRackOpen` | `AudioParameterBool` | `false / true` | `true` | Visibilidad del Rack FX Boutique en la UI Web (`#fx-rack-toggle`). |

---

## 14. Adenda Fase 18 — Calibración de Autenticidad Sonora (`OM-84` / `OM-27`, `43` IDs sin cambios)

La Fase 18 (`T18.1`–`T18.7`) calibra los modelos de circuito contra grabaciones reales de ambos instrumentos Suzuki **sin añadir, renombrar ni alterar ningún ID de `PARAM_SCHEMA` / `APVTS`**: el contrato congelado sigue en exactamente **43 IDs** (`neuralEnabled` continúa `false` por defecto y 100 % desactivable; `PARAM_SCHEMA`, `OM84_ROOTS`, `EXP_RAMP_FLOOR = 0.0001`, `MAX_HARP_VOICES = 18`, `NEURAL_STATE_CLAMP = 4.0`, `NEURAL_OUT_CLAMP = 1.5`, DC-blocker `20 Hz`, `LOOKAHEAD_MS = 25` y `SCHEDULE_AHEAD_SEC = 0.1` permanecen intactos).

### Coeficientes DSP actualizados (`js/audio/circuitModels.js`, `synthEngine.js`, `rhythmEngine.js`)

| Bloque | Coeficientes / topología exacta (portar 1:1 a C++/JUCE `dsp::IIR`) |
| :--- | :--- |
| **Armónicos CMOS** | `computeCmosSquareFourier` y `computeDiodeGatedHarpFourier` con **64 armónicos** por defecto (antes 32). |
| **Acordes OM-84 (`T18.1` + pulido)** | Red pasiva con `C1 = 7.5 nF`, `C2 = 4.7 nF` (`makeupGain 6.0`, `duty 0.500`, ataque `4 ms`, release `85 ms`); bajo de acorde plegado a `G2..F#3` (MIDI `43..54`, `subWeight 0.0`, `rootWeight 1.0`, `makeupGain 10.6 × 1.02`, release `140 ms`). |
| **Acordes OM-27 (`T18.1`)** | 4-polos Butterworth en `2500 Hz` (`Q = 0.5412` y `1.3066`), `makeupGain 4.6`, `duty 0.5015`, ataque `6 ms`, release `45 ms`; bajo `1:1` (`subWeight 0.5`, `rootWeight 0.5`, `makeupGain 14.5`, release `220 ms`). |
| **Master (`T18.1`)** | **OM-84:** HP `18 Hz` + LP **`14000 Hz`** (`millerHz 14000`, `extOutHpHz 18`, `makeupGain 1.0`, `warmth 0.036`). **OM-27:** HP `16 Hz` + HP EXT OUTPUT `132.63 Hz` + LP **`14500 Hz`** (`millerHz 14500`, `makeupGain 1.35`, `warmth 0.044`). `VINTAGE` corta brillo a `11500 Hz`; `VINTAGE` de acordes usa el mismo reloj `chordClockDrift` en todas las voces. |
| **Keyboard `SOLO` (`T18.2`)** | Circuito dedicado `computeSoloKeyboardCoeffs`: **OM-84** HP `120 Hz` + LP `1000 Hz` + LP `1500 Hz`, `evenRatio 0.28`, `makeupGain 1.55`; **OM-27** HP `120 Hz` + LP `900 Hz` + LP `1350 Hz`, `evenRatio 0.30`. Onda `soloKeyboard` + banco de 8 fases; ataque `4 ms`, release `45 ms`. |
| **Auto-Bass (`T18.2`)** | Red pasiva real compartida `computePassiveBassCoeffs` (`autoBassInput → _autoBassChainNodes → bassBus`, `makeupGain × 0.55`) sin biquads sintéticos por voz; onda `bass` CMOS `duty 0.512` (64 armónicos), ataque `9 ms`. |
| **SonicStrings (`T18.3`)** | Topología **1-polo + 4-polos Butterworth**: Voice 1 OM-84 HP `54.2 Hz` → LC `1565 Hz` (`Q 2.4`, `+8 dB`, shimmer `4040 Q10` `±240 Hz` / `±3.8 dB`, solo OM-84) → LP `580 Hz` → 4-polos `2050 Hz` (`Q 0.5412/1.3066`, `makeupGain 1.85`). Voice 2 OM-84 HP `54.2 Hz` / OM-27 HP `140 Hz` → LP `650 Hz` → 4-polos `1750 Hz` (`makeupGain 2.25` OM-84 / `2.15` OM-27). VCA de diodo con LP dinámico por voz (`startCut = clamp(7.5·f, 1600, 12000)`, `endCut = clamp(3·f, 900, 5500)`) y `rComp = rawR^0.25`; `mapHarpSustainToTau = 0.16 + norm^1.2·1.09`. |
| **Batería Twin-T (`T18.4`)** | Tabla congelada `RhythmEngine.DRUM_SPECS` (`om84` / `om27`): BD `88→85.5` / `84→81.8 Hz` (decay `135/125 ms`), SD `276→266` / `256→247 Hz` (`42/40 ms`, ruido BP `12900/12150 Hz`, HP `7500/7200 Hz`), HH `12370/12200 Hz` (`36/42 ms`), CY `195/170 ms` (`12550/12300 Hz`), CL `2090→2048` / `2030→1995 Hz` (`40/38 ms`, tick `13200/12500 Hz`, `0.015 s`); `_drumAir = 16000 Hz` (`Q 0.65`), drive BJT `1.45`. |

### Verificación A/B

`training/verify_authenticity.py` (Python 3 + `numpy` puro, solo lectura) extrae los coeficientes vivos por `node -e`, comprueba estabilidad IIR, rangos de `DRUM_SPECS` y campana pura `C7 h2 < -28 dB`, y —cuando existen muestras locales— exige los MAE A/B de OM-84/OM-27 (`acordes`, `SOLO`, `AUTO-BASS` y `SonicStrings`). En un clon limpio sin `training/samples/` se ejecuta en modo solo contratos. Comandos de cierre: `python -B -m py_compile training/verify_authenticity.py`, `python -B training/verify_authenticity.py` y `node scripts/check.js`.

---

## 15. Adenda Fase 19 — `SonicStrings` True Physics y 44.º Parámetro (`mainsHumEnabled`)

La Fase 19 (`T19.1`–`T19.4`) eleva el contrato congelado a **44 IDs** en `APVTS` añadiendo un único parámetro aditivo al final de `PARAM_SCHEMA`, sin renombrar ni alterar los 43 previos:

| # | ID (`PARAM_SCHEMA` / `APVTS`) | Tipo C++ | Rango / Opciones | Default | Uso |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 44 | `mainsHumEnabled` | `AudioParameterBool` | `false / true` | `false` | Zumbido de red `60 Hz` + `120 Hz` (`-12 dB`) desactivable. Creación perezosa en C++: con `false` no reserva ni procesa osciladores de hum; al activar aplica rampa anti-clic de `20 ms` y al desactivar para y limpia los nodos. Enlazado al botón `HUM 60Hz` del popover `SETUP` (`data-param="mainsHumEnabled"`). |

### Topología DSP exacta a portar 1:1 en C++ (`juce::dsp::IIR::Filter<float>`)

| Bloque | Implementación medida (Fase 19) |
| :--- | :--- |
| **Voice 1 OM-84 (`computeHarpVoice1Coeffs`)** | Cadena serie: HP `54.2 Hz` → `LowShelf 1050 Hz` (`Q 0.707`, fase `0°`) → `Peaking 1650 Hz` (`Q 1.7`, `+8.6 dB`, fase `180°` antifase) → `AllPass 920 Hz` (`Q 0.55`) → LP `720 Hz` → LP `2400 Hz` → LP `3620 Hz` → shimmer `1.0` → makeup `2.80`. `4040 Q10` (`4.09 Hz`, 1-polo trapezoidal `12 Hz`) modula en anti-fase: `LowShelf ±5.8 dB`, `Peaking ∓3.6 dB` (base `8.6 dB` → rango `5.0/12.2 dB`), `AllPass ±190 Hz`; `q10FreqDepthHz = 0` y `q10AmpDepth = 0` (sin wah de frecuencia ni AM bombeante). |
| **Voice 2 OM-84 (`computeHarpVoice2Coeffs('om84')`)** | Esquemático puro sin Q10: LP `48.23 Hz` → HP `3386.3 Hz` → LP `820 Hz` → LP `3620 Hz` → HP `165 Hz` → makeup `323.0`; onda de diodo `evenRatio 0.80`. |
| **OM-27 (`computeHarpVoice2Coeffs('om27')`)** | Esquemático puro: LP `159.15 Hz` → HP `3386.3 Hz` → LP `650 Hz` → LP `4800 Hz` → makeup `61.0`; 3 zonas de simetrización de diodo `evenRatioZones = { low: 0.92, mid: 0.68, high: 0.44 }` para `midi < 70`, `70..81` y `>= 82`. |
| **Envolvente `soft-knee V_cap - V_be`** | `computeDiodeEnvelopePoints(tauCap, vth, knee)` genera 9 puntos `{timeSec, gain}` (`fracs = 0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0, 1.22, 1.48`), rodilla suave y cola subumbral `exp(-(f-1)*3.8)`, piso `0.0001`. En C++: 9 rampas lineales por voz (nunca `setValueCurveAtTime`); ataques `10 ms` V1 OM-84, `7 ms` V2 OM-84 y `3.5 ms` OM-27; `tauCap = mapHarpSustainToTau(sustain) × 1.58` (OM-84) o `× 2.88` (`× 1.25` si `midi >= 80`, OM-27); `R_OHMS` con exponentes `0.58/0.42` (OM-84 V1/V2) y `0.55` (OM-27). |
| **Cierre tardío OM-27** | En notas `midi >= 74` con perfil `om27`, LP dinámico entre oscilador y voz: `18 kHz` abierto hasta `atk + 0.45·tKnee` y rampa exponencial a `3.2 kHz` en `envelopeEnd`; se libera con la voz (`onended` / robo). |
| **Textura eléctrica compuertada** | Compuerta `_harpNoiseGate` (`0` en reposo) → `harpBus` con apertura lineal de `35 ms` al disparar, decaimiento `setTargetAtTime(0.08, ..., hissTailTauSec)` (`1.55 s` OM-84 / `4.0 s` OM-27) y cierre a `0` al final de la nota más tardía (`+0.35 s`). Soplo de preamplificador determinista (LCG semilla `1984`, buffer `2.0 s` reutilizable) por `HP 180 Hz` → `2-polos Butterworth LP 4400 Hz` (`-46.0 dB`, OM-84) o `1-polo LP 8500 Hz` (`-52.5 dB`, OM-27). Golpe RC grave (`35 ms`, `105 Hz + 0.35·175 Hz`, `-20.5 dB`) directo a `harpBus`. Diafonía PCB OM-27 (`-47.5 dB`, `0.0042`) desde `chordPulseGain` por `HP 320 Hz → LP 3000 Hz` hacia la compuerta. IMD BJT OM-27 en `midi >= 82`: seno a `|pitch(midi+4) - pitch(midi)|` (≈ `547 Hz` en `C7/E7`), `-27.5 dB`, decaimiento `0.72` del envelope y limpieza con la voz. |
| **HUM 60 Hz** | `_humOsc60` (`sine 60 Hz`) + `_humOsc120` (`sine 120 Hz` × `0.25`) → `_humGain` (`0 → 0.00398`, `-48 dB`, rampa `20 ms`) → `_harpNoiseGate`; nodos creados solo cuando `mainsHumEnabled == true` (cero CPU en reposo) y limpiados en `destroy()`. |

### Verificación A/B actualizada (`training/verify_authenticity.py`)

El verificador extrae también `diodeEnvOm84`, `diodeEnvOm27` y `HARP_ELECTRIC_SPECS`, comprueba las bandas reales de hardware `C7 h2` (OM-84 V1 `[-33.0, -21.0] dB`, OM-84 V2 `[-25.0, -16.5] dB`, OM-27 `[-27.0, -18.5] dB` con zona `0.44`), el contrato anti-fase `Q10` (`A-B` de `LowShelf 1050 × Peaking 1650`: `> +8.0 dB` en `261 Hz`, `> +2.0 dB` en `1046 Hz`, `< -3.5 dB` en `1650 Hz`) y la envolvente cóncava (`> -4.5 dB` a `250 ms`, `-30..-18 dB` a `1.5 s`), además de los A/B con samples: OM-27 `MAE <= 2.5 dB` (zonas `0.92/0.68/0.44`), OM-84 Voice 2 `MAE <= 2.5 dB` (`C4..C7`, ventana limpia `0..190 ms`) y OM-84 Voice 1 `MAE <= 3.5 dB` (media estados A/B, pre-empalme). En un clon sin `training/samples/` las comprobaciones de contrato siguen activas. Cierre: `python -B -m py_compile training/verify_authenticity.py`, `python -B training/verify_authenticity.py` y `node scripts/check.js`.
