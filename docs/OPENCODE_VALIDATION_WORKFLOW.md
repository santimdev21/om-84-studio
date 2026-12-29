# Flujo de Validación y Higiene de Sesión en OpenCode (`OM-84 Studio`)

Este repositorio está configurado en [opencode.json](../opencode.json) con una arquitectura de **4 agentes** y **escalada en 3 capas** diseñada para optimizar el consumo de tokens y proteger las cuotas del plan **OpenCode Go base**, sin reducir la calidad técnica ni los permisos de seguridad.

---

## 1. Higiene de Sesión y Contexto

- **`instructions` mínimo:** `opencode.json` inyecta únicamente `AGENTS.md`. `STATUS.md` (y archivos grandes de historial como `docs/CHANGELOG_ARCHIVE.md`) **no** se cargan en cada turno; solo se leen cuando la subtarea exige actualizarlos o consultar el siguiente ítem `[ ]` pendiente.
- **Compactación automática:** `"compaction": { "auto": true, "prune": true }` poda salidas viejas de herramientas, permitiendo ejecutar bloques de varias subtareas en orden sin inflar el contexto.
- **Lectura acotada:** `@ejecutor` lee únicamente la subtarea activa (`Tx.y` en `docs/phases/PHASE_XX_*.md`) y los archivos listados en `Archivos permitidos`, evitando relecturas redundantes.
- **Validadores sin re-escaneo:** Los 3 validadores tienen prohibido re-escanear el repositorio o releer `AGENTS.md` completo. Ejecutan `git status -s; git diff -- <archivos tocados>` en **un solo comando**, revisan solo ese diff + el resumen truncado de checks (máximo 1 check puntual si falta evidencia) y devuelven un informe compacto (máx. 10–15 líneas) cerrado con `VERDICT: APPROVED` o `VERDICT: CHANGES_REQUESTED` + lista numerada `archivo:linea`.

---

## 2. Arquitectura de 4 Agentes y Escalada en 3 Capas

```mermaid
flowchart TD
    A["@ejecutor implementa Tx.y o bloque"] --> B["Capa 0 (siempre)\nnode scripts/check.js (+ py_compile si .py)"]
    B -- "exit != 0" --> A
    B -- "exit 0" --> C{"Nivel de riesgo del cambio"}
    C -- "1-2 archivos: tests, docs, copy o CSS menor" --> D["Capa 1A: @validador-rapido\n(deepseek-v4.1-flash / low / 6 steps)"]
    C -- "js/**, scripts/**, training/**, estado o >=3 archivos" --> E["Capa 1B: @validador\n(glm-5.3 / Default / 8 steps)"]
    C -- "DSP/worklets, PARAM_SCHEMA/OM84_ROOTS,\nmodelos/training, cierre de fase" --> G["Compuerta manual obligatoria\n@ejecutor se detiene y pide autorización"]
    D -- "APPROVED" --> F["Cerrar tarea y actualizar STATUS.md"]
    D -- "CHANGES_REQUESTED / escala" --> E
    E -- "APPROVED" --> F
    E -- "CHANGES_REQUESTED (<2)" --> A
    E -- "2 rechazos" --> G
    G -- "Usuario autoriza" --> H["Capa 2: @validador-pro\n(kimi-k3.1-pro / high / 8 steps)"]
    H -- "APPROVED" --> F
    H -- "CHANGES_REQUESTED" --> A
```

### Tabla de Agentes

| Agente | Modo | Modelo | `variant` | `steps` | Cuándo se invoca | Aprobación manual |
| :--- | :--- | :--- | :---: | :---: | :--- | :---: |
| **`ejecutor`** | `primary` | `opencode-go/deepseek-v4.1-flash` | *(Default)* | *(default)* | Implementación de subtarea(s) o bloque + Capa 0 determinista. | No |
| **`validador-rapido`** | `subagent` | `opencode-go/deepseek-v4.1-flash` | `low` | `6` | **Capa 1A:** tests/fixtures (`tests/`), docs (`docs/`, `STATUS.md`, `AGENTS.md`), copy o CSS menor en 1–2 archivos. | No |
| **`validador`** | `subagent` | `opencode-go/glm-5.3` | *(Default)* | `8` | **Capa 1B:** lógica (`js/**`), `scripts/**`, `training/**`, `assets/models/**`, estado/contratos, ≥3 archivos o rechazo de `@validador-rapido`. | No |
| **`validador-pro`** | `subagent` | `opencode-go/kimi-k3.1-pro` | `high` | `8` | **Capa 2:** núcleo DSP/worklets (`js/audio/**`), contratos protegidos (`PARAM_SCHEMA`, `OM84_ROOTS`), modelos/entrenamiento (`assets/models/*.json`, `training/train_om84_neural.py`), cierre de fase o tras 2 rechazos de `@validador`. | **Sí (obligatoria)** |

---

## 3. Reglas de Seguridad y Permisos

- **`ejecutor`:** `edit: "allow"`, `bash: { "*": "allow" }` con bloqueos explícitos (`"deny"`) sobre lectura de `*.env*` y comandos destructivos (`rm -rf`, `Remove-Item -Recurse -Force`, `git reset --hard`, `git push --force`).
- **Los 3 validadores (`validador-rapido`, `validador`, `validador-pro`):** comparten **exactamente el mismo bloque de permisos de solo lectura**:
  - `edit: "deny"`, `webfetch: "deny"`.
  - `bash` con `"*": "deny"` y lista blanca estricta: `git status*`, `git diff*`, `git log*`, `node scripts/check.js*`, `node --check *`, `node tests/*.test.js*`, `python -m py_compile *`.

---

## 4. Comandos Disponibles

- `/run-task T18.2` — Ejecuta la subtarea con `@ejecutor`, corre Capa 0 (`node scripts/check.js`) y aplica la escalada por capas.
- `/validate <archivos o Tx.y>` — Lanza manualmente `@validador` (Capa 1B) en modo solo lectura sobre el diff actual.
