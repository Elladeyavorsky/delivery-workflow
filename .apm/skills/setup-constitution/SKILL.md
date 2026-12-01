---
name: setup-constitution
description: "Genera la constitución del proyecto (docs/CONSTITUTION.md), AGENTS.md y, con Claude Code, CLAUDE.md. Lee el README, los manifiestos y los documentos que existen, entrevista en tandas con respuesta recomendada y escribe solo lo que falta. Su sección Datos personales activa data-protection-guideline. Úsala tras apm install, antes de /setup-compliance."
---

### Herramienta: SETUP_CONSTITUTION

- **Descripción**: Úsala para dejar escritos los documentos que los agentes leen primero: `docs/CONSTITUTION.md` (objetivo, alcance, principios y, si el proyecto trata datos personales, `## Datos personales`), `AGENTS.md` y, con Claude Code instalado, `CLAUDE.md` con la línea `@AGENTS.md`. Funciona con opencode, Cursor, Claude Code y Codex.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-constitution.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`: en opencode, Cursor y Codex, `.agents/skills/setup-constitution`; en Claude Code, `${CLAUDE_SKILL_DIR}`. La lanzas con `/setup-constitution` (en Codex, `$setup-constitution`). Requiere Node 24 o superior. `apm install` no la ejecuta: la lanza la persona.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve JSON con:
     - `files`: el estado (`ausente` o `existe`) de `docs/CONSTITUTION.md`, `AGENTS.md` y `CLAUDE.md`. Un `AGENTS.md` que fuera del bloque de Context7 solo tiene espacios sale `ausente` y con `context7: true`. De `CLAUDE.md` dice además si tiene `@AGENTS.md` (`importsAgents`).
     - `manifests`: cada manifiesto con `file`, `ecosystem`, `manager` y `commands`; uno ilegible trae `error` y no para el resto.
     - `docs`: cuáles de `README.md`, `docs/ARCHITECTURE.md`, `docs/STYLE.md` y `docs/COMMANDS.md` existen.
     - `tools`: las herramientas instaladas (`opencode`, `claude`, `cursor`, `codex`).
     - `gitignore`: los patrones del `.gitignore` de la raíz.
   - `write`: escribe un documento y devuelve JSON con `doc`, `file` y `result`: `creado`, `conservado`, `actualizado` u `omitido`.
2. **`--doc constitution|agents|claude`** _(con `write`)_: `constitution` escribe `docs/CONSTITUTION.md`, `agents` escribe `AGENTS.md` y `claude` escribe `CLAUDE.md`.
3. **`--from FICHERO`** _(con `write`, obligatorio para `constitution` y `agents`)_: el contenido ya relleno.
4. **`--root RUTA`** _(Opcional)_: la raíz del proyecto, si no es el repositorio actual.

#### Plantillas

Están en `<carpeta de esta skill>/assets/`:

- `CONSTITUTION.template.md`: `## Objetivo`, `## Alcance` y `## Principios`, cada una con su comentario guía.
- `AGENTS.template.md`: título con dos líneas y el enlace a `docs/CONSTITUTION.md`, y `## Documentos`, `## Comandos`, `## Cómo se trabaja`, `## Lo que no se commitea ni se edita a mano` y `## Idioma`.
- `## Datos personales` no está en la plantilla de la constitución: sale de `assets/datos-personales.md` de `data-protection-guideline`, que esta skill no copia. La lees de su carpeta instalada: en opencode, Cursor y Codex, `.agents/skills/data-protection-guideline`; en Claude Code, `.claude/skills/data-protection-guideline`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas el contenido con `--from`.
- **Nunca pisa**: Si el fichero existe, `write` devuelve `conservado` sin tocarlo. La skill no regenera ni completa ficheros que existen.
- **Rechazos**: `write` sale con código distinto de 0, sin escribir, y nombra cada problema en stderr cuando falta una sección `##` de la plantilla, a `AGENTS.md` le falta el enlace a `docs/CONSTITUTION.md` antes de su primera sección, queda un comentario HTML fuera del valor de los campos de `## Datos personales`, un enlace relativo apunta a algo que no existe o a `## Datos personales` le falta uno de sus cuatro campos. Corrige el contenido y repite.
- **Flujo**:
  1. Toma el modo de trabajo y la rama base de `check-status`. Si no da la rama base, pregúntala en la entrevista.
  2. Lanza `detect`. Si falla, comunica el error.
  3. Si los tres ficheros ya existen (y `CLAUDE.md` tiene `@AGENTS.md`, o Claude Code no está instalado), no entrevistes: salta al paso 9 y muestra la tabla con `conservado`.
  4. Entrevista en tandas de 3 a 5 preguntas, solo sobre lo que necesitan los ficheros ausentes. Cada pregunta trae una respuesta recomendada sacada del README, de los manifiestos y de los documentos que existen (`[Enter = recomendada]`), salvo la del rol en el tratamiento. Temas: objetivo, alcance (lo que entra y lo que queda fuera), principios, datos personales, comandos e idioma. No preguntes lo que ya responden `detect` o `check-status`. Los comandos de `AGENTS.md` son los que la persona confirma; si el manifiesto no declara ninguno, propón los del ecosistema como respuesta recomendada.
  5. Datos personales, solo si falta la constitución:
     - Lee `assets/datos-personales.md` de `data-protection-guideline` y pregunta cada campo. El rol en el tratamiento no se deduce ni se recomienda: escribe lo que dice la persona. Escribe la sección con las cuatro etiquetas tal cual y sin el comentario de cabecera.
     - Si la persona dice que el proyecto no trata datos personales, muéstrale antes la definición: datos que identifican a una persona o permiten identificarla, también registros, analítica e identificadores. Si mantiene la negativa, escribe la constitución sin `## Datos personales` y avisa de que `data-protection-guideline` no actúa.
     - Un campo que la persona no sabe queda con el comentario de la plantilla. Avisa de que es un hueco que el ciclo de spec tiene que cerrar.
     - Si `docs/CONSTITUTION.md` ya existe sin `## Datos personales`, no añadas la sección: avisa de que la guía no actúa y de que se añade a mano copiando la plantilla de la guía.
     - Si no encuentras la plantilla de la guía, pide a la persona que ejecute `apm install`.
  6. `AGENTS.md` lleva seis secciones: qué es el proyecto (título, dos líneas y enlace a `docs/CONSTITUTION.md`), qué responde cada documento (solo los que existen), comandos, cómo se trabaja (modo y rama base), qué no se commitea ni se edita a mano (sale de `.gitignore` y de lo que genera APM) e idioma.
  7. Rellena cada plantilla en un fichero temporal, sin los comentarios guía.
  8. Escribe en este orden, porque los enlaces de cada fichero se comprueban contra los anteriores: `write --doc constitution --from FICHERO`, `write --doc agents --from FICHERO` y `write --doc claude`. Un `AGENTS.md` que solo tenía el bloque de Context7 lo conserva al final.
  9. Muestra una tabla con cada fichero y su `result`, los huecos que quedan y, si la constitución no tiene `## Datos personales`, que `data-protection-guideline` no actúa. Recuerda a la persona que revise y commitee los ficheros.
- **Sin commit y sin ejecutar comandos**: La skill no hace commit ni ejecuta los comandos que escribe en `AGENTS.md`.
- **Procesamiento de respuestas**: El script escribe JSON. Si el código de salida no es 0, lee el error y comunícalo; un `write` rechazado no escribe nada. Usa solo los resultados que devuelve el script.
