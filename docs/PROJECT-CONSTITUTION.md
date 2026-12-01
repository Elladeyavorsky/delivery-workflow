# Constitución del proyecto

`/setup-constitution` genera los documentos que los agentes leen primero para entender tu proyecto: `docs/CONSTITUTION.md`, `AGENTS.md` y, con Claude Code instalado, `CLAUDE.md`. Escribe los que faltan; de los que existen, solo añade la línea `@AGENTS.md` a `CLAUDE.md`. La lanzas tú tras `apm install` (en Codex, `$setup-constitution`; [cómo llamar a una skill](../README.md#uso)); la instalación no la ejecuta. Lánzala antes de `/setup-compliance`, que lee la sección `## Datos personales` de la constitución.

## Ficheros que genera

| Fichero | Qué trae |
|---|---|
| `docs/CONSTITUTION.md` | `## Objetivo`, `## Alcance` (lo que entra y lo que queda fuera), `## Principios` y, si el proyecto trata datos personales, `## Datos personales`. |
| `AGENTS.md` | Un título con dos líneas sobre el proyecto y el enlace a `docs/CONSTITUTION.md`, y `## Documentos` (qué responde cada documento que existe), `## Comandos`, `## Cómo se trabaja` (modo y rama base), `## Lo que no se commitea ni se edita a mano` (lo que ignora `.gitignore` y lo que genera APM) y `## Idioma`. |
| `CLAUDE.md` | La línea `@AGENTS.md`, para que Claude Code lea `AGENTS.md`. Solo si Claude Code está instalado en el proyecto (`.claude/agents`). |

`## Datos personales` sale de la plantilla `assets/datos-personales.md` de `data-protection-guideline`, con sus cuatro campos: rol en el tratamiento, interesados, categorías especiales y estado de la DPIA. Con esa sección, la guía actúa en cada tarea ([Protección de datos](DATA-PROTECTION.md)).

## Qué lee

La skill toma el modo de trabajo y la rama base de `/check-status`. Después, la orden `detect` de su script lee el proyecto sin escribir nada y sin abrir el `.env`:

- Si existen `docs/CONSTITUTION.md`, `AGENTS.md` y `CLAUDE.md`, y si `CLAUDE.md` ya tiene `@AGENTS.md`.
- Los manifiestos y sus comandos: los `scripts` de `package.json`, con el gestor que indica su lockfile (pnpm, yarn o bun; sin lockfile, npm); `[project.scripts]` de `pyproject.toml`, con uv o poetry si hay lockfile; y los objetivos de un `Makefile`. De `requirements.txt`, `go.mod` y `Cargo.toml` solo saca el ecosistema. En un repositorio git busca en los ficheros que git conoce y no ignora; sin git, recorre hasta 3 niveles.
- Cuáles de `README.md`, `docs/ARCHITECTURE.md`, `docs/STYLE.md` y `docs/COMMANDS.md` existen.
- Las herramientas instaladas (opencode, Claude Code, Cursor y Codex), por la carpeta de agentes que deja `apm install`.
- Los patrones del `.gitignore` de la raíz.

## La entrevista

Si falta algún fichero, la skill pregunta en tandas de 3 a 5 preguntas lo que necesitan los ficheros que faltan: objetivo, alcance, principios, datos personales, comandos e idioma. Cada pregunta trae una respuesta recomendada sacada del README, de los manifiestos y de los documentos que existen, y Enter la acepta. No pregunta lo que ya responden `detect` o `/check-status`; la rama base, solo si `/check-status` no la da. Los comandos de `AGENTS.md` son los que confirmas; si el manifiesto no declara ninguno, la skill propone los del ecosistema.

Si los tres ficheros ya existen, y `CLAUDE.md` tiene `@AGENTS.md` o Claude Code no está instalado, no pregunta nada y muestra la tabla con `conservado`.

### Datos personales

- El rol en el tratamiento no se deduce ni trae respuesta recomendada: la skill escribe lo que dices.
- Si dices que el proyecto no trata datos personales, te muestra antes la definición de la guía: datos que identifican a una persona o permiten identificarla, también registros, analítica e identificadores. Si mantienes la respuesta, la constitución sale sin `## Datos personales` y la skill avisa de que `data-protection-guideline` no actúa.
- Un campo que no sabes queda con el comentario de la plantilla. La skill avisa de que es un hueco que el ciclo de spec tiene que cerrar.
- Si `docs/CONSTITUTION.md` ya existe sin la sección, la skill no la añade: avisa de que la guía no actúa y de que la sección se copia a mano desde la plantilla de la guía.
- Si no encuentra la plantilla de la guía, te pide que ejecutes `apm install`.

## Resultados

La skill escribe la constitución, después `AGENTS.md` y después `CLAUDE.md`, porque los enlaces de cada fichero se comprueban contra los anteriores. Al terminar muestra una tabla con cada fichero y su resultado, los huecos que quedan y, si la constitución no tiene `## Datos personales`, que la guía no actúa.

| Resultado | Significado |
|---|---|
| `creado` | El fichero no existía y la skill lo escribió. |
| `conservado` | El fichero ya existía y la skill no lo tocó. En `CLAUDE.md`, ya tenía la línea `@AGENTS.md`. |
| `actualizado` | Solo en `CLAUDE.md`: existía sin `@AGENTS.md` y la skill añadió la línea arriba, sin cambiar el resto. |
| `omitido` | Solo en `CLAUDE.md`: Claude Code no está instalado y la skill no crea el fichero. |

### Cuándo rechaza un contenido

Un fichero que existe sale `conservado` sin mirar el contenido nuevo. Para uno que falta, el script rechaza el contenido, no escribe nada y nombra cada problema cuando:

- falta una sección `##` de la plantilla;
- a `AGENTS.md` le falta el enlace a `docs/CONSTITUTION.md` antes de su primera sección;
- queda un comentario HTML (`<!-- … -->`) fuera del valor de los campos de `## Datos personales`;
- un enlace relativo no lleva a un fichero o una carpeta del proyecto. Se resuelve desde la carpeta del fichero (`docs/` en la constitución) y sin su ancla; los enlaces con esquema, como `https:` o `mailto:`, y las anclas (`#…`) no se comprueban;
- `## Datos personales` no trae uno de sus cuatro campos.

`CLAUDE.md` no se escribe si `AGENTS.md` falta o solo tiene el bloque de Context7. La skill corrige el contenido y repite.

## El bloque de Context7

`/setup-context7` deja sus librerías en `AGENTS.md` o en `CLAUDE.md`, en un bloque entre `<!-- delivery-workflow:context7 -->` y `<!-- /delivery-workflow:context7 -->`. Un `AGENTS.md` que solo tiene ese bloque cuenta como ausente: el fichero nuevo lleva el contenido y, al final, el bloque tal como estaba. En `CLAUDE.md`, la línea `@AGENTS.md` va arriba y el bloque se queda igual.

## Después de la skill

La skill no regenera ni completa un fichero que existe: para cambiarlo, edítalo a mano, porque al repetirla sale `conservado`. No hace commit ni ejecuta los comandos que escribe en `AGENTS.md`: revisa los ficheros y haz tú el commit.
