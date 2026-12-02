---
name: setup-sandbox
description: "Activa el sandbox preestablecido en la copia para Claude Code, Cursor, Codex y opencode, solo en las herramientas que tengan local: Claude con sandbox.enabled y allowedDomains, Cursor con type y networkPolicy, Codex con el perfil github-net, opencode con reglas de permiso. Enseña el diff antes, no versiona nada. apply lo lanza la persona en su terminal. Úsala tras apm install o apm update."
---

### Herramienta: SETUP_SANDBOX

- **Descripción**: Úsala tras `apm install` para dejar el sandbox preestablecido en la copia de la persona. No da por hecho que la persona tenga el sandbox activado de forma global: cada herramienta presente recibe su preset local. No pregunta qué herramienta necesita: aplica el preset a todas las que tengan local. Escribe `.claude/settings.local.json`, `.cursor/sandbox.json`, `.codex/config.toml` y `opencode.json`, según lo que haya, y, con permiso, las rutas en `.gitignore`. No lee `~/.claude`, `~/.cursor` ni `~/.codex`. No cambia `origin`.
- **Quién ejecuta cada orden**: tú lanzas `detect`. **Nunca lances `apply`**: lo ejecuta la persona en su terminal, fuera de una sesión de Claude Code con sandbox. Dentro de esa sesión, el sandbox protege `.claude/settings.local.json` y `apply` falla.
- **Comando de Terminal**: `node "<carpeta de esta skill>/scripts/setup-sandbox.mjs" ORDEN [OPCIONES]`, desde la raíz del repositorio.

La carpeta de esta skill es la que contiene este `SKILL.md`: en opencode, Cursor y Codex, `.agents/skills/setup-sandbox`; en Claude Code, `${CLAUDE_SKILL_DIR}`. Un dominio extra, un socket Unix, pasar `origin` a HTTPS o un permiso `shell` que bloquea un comando es `/expand-sandbox`.

#### Especificación de Argumentos

1. **Orden** _(Obligatorio)_:
   - `detect`: no escribe nada. Devuelve, por fichero, `result` (`nuevo`, `cambiado`, `igual`, `versionado` u `omitido`), el `diff` y `notes`; `applyCommand`, el comando exacto de `apply` para la terminal, con las opciones que recibió; el estado de `.gitignore`. Acepta las mismas opciones que `apply`. Nunca escribe credenciales de `origin`: las quita de la URL.
   - `apply`: escribe los ficheros. Lo lanza la persona en su terminal, no tú. Fusiona con lo que ya hay: conserva las demás claves y las entradas de las listas. Escribe todos los ficheros o ninguno. Repetirlo da `igual`.
2. **`--gitignore`** _(Opcional)_: añade a `.gitignore` los ficheros que su `.gitignore` no excluye.
3. **`--target claude|cursor|codex|opencode`** _(Opcional)_: una sola herramienta. Por defecto, las que tengan local (`.claude/agents` o `.claude/skills`, `.cursor/agents`, `.codex/agents` o `.codex`, `.opencode/agents` u `opencode.json`).
4. **`--root RUTA`** _(Opcional)_: raíz del proyecto.

#### Qué escribe

Cada preset activa el sandbox de su herramienta, porque la persona no lo tiene global. El preset nunca cambia una elección de la persona: si una clave ya tiene otro valor (por ejemplo `sandbox.enabled: false` o `type: "insecure_none"`), no se toca y `notes` lo dice.

- **Claude Code** (`.claude/settings.local.json`): `sandbox.enabled: true` y `sandbox.network.allowedDomains`. No fija `autoAllowBashIfSandboxed`, así que queda en `false` y Claude pedirá confirmación por comando sandboxed.
- **Cursor** (`.cursor/sandbox.json`): `type: "workspace_readwrite"`, `networkPolicy.default: "deny"` y `networkPolicy.allow`.
- **Codex** (`.codex/config.toml`): `default_permissions = "github-net"`, `[features] network_proxy = true` y el perfil `[permissions.github-net]` con `extends = ":workspace"`, `network.enabled = true` y `"host" = "allow"` en `network.domains`. Si el fichero ya existe, solo se añade lo que falta. No escribe `sandbox_mode`.
- **opencode** (`opencode.json`): reglas en `permissions` (formato V2). `shell *` pide confirmación; `git status *` y `git diff *` se permiten; `rm *` y `git push *` se deniegan. El preset va delante de las reglas que ya tenga la persona, que siguen ganando si coinciden después. opencode no tiene sandbox de sistema: estas reglas acotan con permisos, no aíslan el proceso. Si el fichero usa el formato V1 (`permission`), no se escribe y `notes` lo dice.
- **Dominios**: con forge GitHub, `api.github.com` y `github.com`. Con forge GitLab (`GIT_WORKFLOW_FORGE=gitlab` o `origin` en `gitlab.com`), el host de `origin` y, si hay `GIT_WORKFLOW_FORGE_URL`, el host de esa URL; si difieren, los dos. Sin comodines.
- **Versionados**: si un fichero destino ya está en git, `result` es `versionado`, no se escribe y `notes` avisa. `.gitignore` no lo saca de git.
- **Nunca**: configs en `~/.claude`, `~/.cursor` o `~/.codex`, `failIfUnavailable`, `permissions.allow`/`ask` de Claude, `verify`, watchman, ni cambio de `origin`.

#### Reglas de Invocación Críticas

- **Tú hablas, el script no**: El script nunca pregunta. Las preguntas las haces tú y le pasas las respuestas con las opciones.
- **Flujo**:
  1. Lanza `detect`. Si falla porque no hay local de ninguna herramienta, dile a la persona que ejecute `apm install`.
  2. Enseña el `diff` de cada fichero con `result` distinto de `igual`, y las `notes` de cada uno. Di que los ficheros no se versionan: son de su copia.
  3. Si `gitignore.missing` no está vacío, enseña `gitignore.diff` y pregunta si se añade (`--gitignore`). Repite sus `notes`.
  4. Pregunta **una vez** si aplica.
  5. **No lances `apply`.** Da a la persona el `applyCommand` de ese `detect`, tal cual: ya lleva las opciones. Pídele que lo lance desde la raíz del proyecto, fuera de la sesión de Claude Code, y que te pegue su salida. Con esa salida, muestra una tabla con herramienta, fichero y `result`, y el resultado de `.gitignore`.
  6. Tras `apply`, di que el sandbox se aplica desde la siguiente sesión de cada herramienta.
  7. Deja como comprobación manual lo que el script no puede ver: en Cursor, que el modo de ejecución del agente use el sandbox; en Codex, que el perfil `github-net` aparece activo al arrancar; en opencode, que la versión instalada usa el formato V2 (`permissions`).
- **Secretos**: El script no imprime tokens; quita las credenciales de la URL de `origin`. Si una salida trae un secreto, no lo repitas. Lee `GIT_WORKFLOW_FORGE` y `GIT_WORKFLOW_FORGE_URL` del entorno o del `.env`; no lee `GITLAB_TOKEN` ni `GITHUB_TOKEN`.
- **Procesamiento de respuestas**: El script escribe JSON. Si el código de salida no es 0, lee el error y comunícalo: 1 es una ruta fuera del proyecto o un error no previsto, 2 es un argumento mal escrito, 3 es un JSON o TOML inválido, una clave que no es lista ni objeto, o falta el local de las herramientas. En esos casos no se ha escrito nada. 5 es un fallo al escribir: el mensaje dice qué se escribió y qué no, y si el error es de permisos, que `apply` se lance en la terminal, fuera de la sesión de Claude Code.
