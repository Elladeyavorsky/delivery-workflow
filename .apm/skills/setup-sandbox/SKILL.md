---
name: setup-sandbox
description: "Deja en la copia la allowlist mínima de red para Claude Code, Cursor y Codex: escribe sandbox.network.allowedDomains, networkPolicy.allow y el perfil github-net de Codex. Enseña el diff antes, no versiona nada. apply lo lanza la persona en su terminal. Úsala tras apm install o apm update."
---

### Herramienta: SETUP_SANDBOX

- **Descripción**: Úsala para dejar en el proyecto la allowlist mínima de red, solo en las herramientas instaladas (Claude Code, Cursor, Codex). Escribe `.claude/settings.local.json`, `.cursor/sandbox.json` y `.codex/config.toml` según lo que haya, y, con permiso, las rutas en `.gitignore`. No lee `~/.claude` ni `~/.cursor`. No cambia `origin`.
- **Quién ejecuta cada orden**: tú lanzas `detect`. **Nunca lances `apply`**: lo ejecuta la persona en su terminal, fuera de una sesión de Claude Code con sandbox. Dentro de esa sesión, el sandbox protege `.claude/settings.local.json` y `apply` falla.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-sandbox.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`: en opencode, Cursor y Codex, `.agents/skills/setup-sandbox`; en Claude Code, `${CLAUDE_SKILL_DIR}`. La skill configura Claude Code, Cursor y Codex; opencode queda fuera. Un dominio extra, un socket Unix o pasar `origin` a HTTPS es `/expand-sandbox`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve, por fichero, `result` (`nuevo`, `cambiado` o `igual`) y el `diff`; `applyCommand`, el comando exacto de `apply` para la terminal, con las opciones que recibió; el estado de `.gitignore`. Acepta las mismas opciones que `apply`. Nunca escribe credenciales de `origin`: las quita de la URL.
   - `apply`: escribe los ficheros. Lo lanza la persona en su terminal, no tú. Fusiona con lo que ya hay: conserva las demás claves y las entradas de las listas. Escribe todos los ficheros o ninguno. Repetirlo da `igual`.
2. **`--gitignore`** _(Opcional)_: añade a `.gitignore` los ficheros que su `.gitignore` no excluye.
3. **`--target claude|cursor|codex`** _(Opcional)_: una sola herramienta. Por defecto, las que tengan carpeta de agentes (`.claude/agents` o `.claude/skills`, `.cursor/agents`, `.codex/agents` o `.codex`).
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto.

#### Qué escribe

- **Claude Code** (`.claude/settings.local.json`): solo `sandbox.network.allowedDomains`. No escribe `sandbox.enabled`, `failIfUnavailable` ni `permissions.allow`/`ask`.
- **Cursor** (`.cursor/sandbox.json`): solo `networkPolicy.allow`. No escribe `networkPolicy.default`.
- **Codex** (`.codex/config.toml`): entradas `"host" = "allow"` del perfil `github-net`. Si el fichero no existe, crea el esqueleto (`default_permissions = "github-net"`, `features.network_proxy`, `permissions.github-net` con `extends = ":workspace"` y `network.enabled = true`), sin `sandbox_mode`.
- **Dominios**: con forge GitHub, `api.github.com` y `github.com`. Con forge GitLab (`GIT_WORKFLOW_FORGE=gitlab` o `origin` en `gitlab.com`), el host de `origin` y, si hay `GIT_WORKFLOW_FORGE_URL`, el host de esa URL; si difieren, los dos. Sin comodines.
- **Nunca**: configs en `~/.claude` ni `~/.cursor`, `verify`, watchman, ni cambio de `origin`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas con las opciones.
- **Flujo**:
  1. Lanza `detect`. Si falla porque no hay carpeta de agentes, dile a la persona que ejecute `apm install`.
  2. Enseña el `diff` de cada fichero con `result` distinto de `igual`. Di que los ficheros no se versionan: son de su copia.
  3. Si `gitignore.missing` no está vacío, enseña `gitignore.diff` y pregunta si se añade (`--gitignore`). Repite sus `notes`: un fichero ya versionado no sale de git con `.gitignore`.
  4. Pregunta **una vez** si aplica.
  5. **No lances `apply`.** Da a la persona el `applyCommand` de ese `detect`, tal cual: ya lleva las opciones. Pídele que lo lance desde la raíz del proyecto, fuera de la sesión de Claude Code, y que te pegue su salida. Con esa salida, muestra una tabla con fichero y `result`, y el resultado de `.gitignore`.
- **Secretos**: El script no imprime tokens; quita las credenciales de la URL de `origin`. Si una salida trae un secreto, no lo repitas. Lee `GIT_WORKFLOW_FORGE` y `GIT_WORKFLOW_FORGE_URL` del entorno o del `.env`; no lee `GITLAB_TOKEN` ni `GITHUB_TOKEN`.
- **Procesamiento de respuestas**: El script escribe JSON. Si el código de salida no es 0, lee el error y comunícalo: 1 es una ruta fuera del proyecto o un error no previsto, 2 es un argumento mal escrito, 3 es un JSON o TOML inválido, una clave que no es lista ni objeto, o falta la carpeta de agentes. En esos casos no se ha escrito nada. 5 es un fallo al escribir: el mensaje dice qué se escribió y qué no, y si el error es de permisos, que `apply` se lance en la terminal, fuera de la sesión de Claude Code.
