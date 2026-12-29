# OM-84 Studio

Emulador web de alta fidelidad del sintetizador analógico **OM-84 (1984)** con perfil conmutable **OM-27 (1981)**, construido en **HTML5 + CSS3 + JavaScript modular** sin dependencias externas ni bundlers, y con arquitectura separada **VST3-Ready** (preparada para portar a JUCE 8).

## Características principales

- **Doble circuito analógico exacto (White-Box Virtual Analog):**
  - **OM-84 (1984):** divisores `M5L8253P` + `4520/4040`, red pasiva de acordes, bajo `G2..F#3`, **SonicStrings** de 12 contactos con Voice 1 (modulación trapezoidal anti-fase `4040 Q10` sobre tanque LC 1650 Hz) y Voice 2, teclado melódico `KEYBOARD` (mono/poly) y batería analógica de 10 ritmos (4/4, Waltz 3/4 y Swing).
  - **OM-27 (1981):** generador de octava superior `M083` con micro-detune real, acordes plegados con diafonía `M747`, bajo doble octava `C2 + C3`, SonicStrings de integrador 1981 con 3 zonas de diodo y etapa de salida `EXT OUTPUT`.
- **Física eléctrica de las SonicStrings:** envolvente cóncava de condensador/diodo (`V_cap - V_be`), ruido de preamplificador calibrado por perfil, impulso RC de ataque y opción de zumbido de red `60 Hz` (`HUM 60Hz`).
- **Etapa neuronal residual opcional (`AudioWorklet`):** red GRU ligera en tiempo real (100% desactivable) con fallback automático para modo `file://`.
- **Rack FX + Grabación:** Lo-Fi Warmth, Dimension Chorus, Tape Echo, Spring/Space Reverb, salida conmutable `LINE OUT` / `SPEAKER 3.5"` y grabador WAV 16-bit estéreo.
- **Interfaz 3D fotorrealista (Blender Cycles):** chasis en los dos acabados clásicos (`ivory` Marfil y `grey` Gris Pizarra), foley mecánico de botones, **Chord Memory** de 64 pasos, **Web MIDI** y control completo por teclado **QWERTY**.
- **Compatibilidad dual:** modo completo en `http://localhost:8084` y ejecución directa abriendo `index.html` por `file://`.

## Inicio rápido

### Modo completo recomendado (Node.js)
Requiere únicamente **Node.js** (sin `npm install`):

```bash
node scripts/serve.js
```

Abre `http://localhost:8084` en tu navegador (habilita `AudioWorklet`, Web MIDI y carga dinámica de modelos JSON).

### Modo directo (`file://`)
También puedes abrir [index.html](index.html) directamente en el navegador; la aplicación cae con gracia a los modelos embebidos y al motor fallback.

## Pruebas y verificación

```bash
# Sintaxis de todos los JS, validación de modelos JSON y 15 suites unitarias
node scripts/check.js

# Verificación matemática de estabilidad IIR y calibración DSP (Python 3 + NumPy)
python training/verify_authenticity.py
```

## Estructura del proyecto

```text
om-84-studio/
├── index.html                 # Punto de entrada principal
├── css/                       # Estilos 3D, temas ivory/grey y vista compacta
├── js/
│   ├── app.js                 # Controlador principal y puente de estado
│   ├── audio/                 # Motor DSP, circuitos bilineales, ritmos, FX, worklets, WAV
│   ├── input/                 # QWERTY, Strumplate y Web MIDI
│   ├── models/                # Modelos embebidos para compatibilidad file://
│   ├── music/                 # Teoría musical exacta (84 acordes, círculo de quintas)
│   ├── state/                 # ParameterStore congelado (44 IDs, contrato APVTS) y Chord Memory
│   └── ui/                    # Capa UI pura (cero AudioNode)
├── assets/                    # Sprites WebP (Blender Cycles), foley SFX y modelos JSON
├── blender/                   # Scripts reproducibles de escena y render 4K en Blender
├── training/                  # Scripts Python + NumPy para entrenamiento y verificación
├── tests/                     # 15 suites unitarias en Node.js
├── scripts/                   # Servidor local (serve.js) y verificador (check.js)
└── docs/                      # Arquitectura, plan por fases y guía de portado JUCE 8 VST3
```

## Aviso legal

Este proyecto es una emulación independiente con fines educativos y creativos. No está afiliado, patrocinado ni respaldado por **Suzuki Musical Instrument Mfg. Co., Ltd.** Todas las marcas mencionadas pertenecen a sus respectivos propietarios. Este repositorio no incluye grabaciones comerciales ni muestras de audio de terceros.

## Licencia

Distribuido bajo licencia **MIT**. Consulta [LICENSE](LICENSE) para más detalles.
