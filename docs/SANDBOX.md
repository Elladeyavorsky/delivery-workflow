# Sandbox de red en la copia

Tras `apm install` o `apm update`, `/setup-sandbox` deja en tu copia la allowlist mínima de red para las herramientas instaladas: Claude Code, Cursor y Codex (una, dos o las tres). `/expand-sandbox` añade un permiso cuando el sandbox bloquea un comando. opencode queda fuera: el paquete no trae configuración de sandbox para esa herramienta.

Las lanzas tú; `apm install` no las ejecuta. En Codex, `$setup-sandbox` y `$expand-sandbox` ([cómo llamar a una skill](../README.md#uso)).

Los ficheros se escriben en la copia. El arranque propone `.gitignore`; un fichero ya versionado se avisa y no se saca de git. El arranque no activa modos restrictivos ni cambia `origin`.

## Arranque: `/setup-sandbox`

El script no pregunta. La skill lanza `detect`, enseña el diff y da el comando de `apply`. **No lances `apply` desde una sesión de Claude Code:** su sandbox protege `.claude/settings.local.json`. Lánzalo en la terminal, desde la raíz del proyecto, y pega la salida.

`detect` no escribe. Una segunda `apply` con la misma allowlist deja los ficheros iguales (`result` `igual`).

### Qué escribe

Solo las herramientas con carpeta de agentes en el proyecto: `.claude/agents` o `.claude/skills`, `.cursor/agents`, `.codex/agents` o `.codex`.

| Herramienta | Fichero | Clave |
|---|---|---|
| Claude Code | `.claude/settings.local.json` | `sandbox.network.allowedDomains` |
| Cursor | `.cursor/sandbox.json` | `networkPolicy.allow` |
| Codex | `.codex/config.toml` | `"host" = "allow"` en `permissions.github-net.network.domains` |

La fusión suma entradas y conserva el resto de claves, incluido un `type` que ya estuviera en Cursor. No escribe `sandbox.enabled`, `failIfUnavailable`, `permissions.allow`/`ask` ni `networkPolicy.default`. No lee `~/.claude` ni `~/.cursor`.

Si `.codex/config.toml` no existe, crea el esqueleto del perfil `github-net` (`default_permissions = "github-net"`, `features.network_proxy`, `permissions.github-net` con `extends = ":workspace"` y `network.enabled = true`), sin `sandbox_mode`.

En este repositorio, Claude versiona `.claude/settings.json` (hooks y allowlist del paquete). `/setup-sandbox` escribe `.claude/settings.local.json`. Langfuse sigue usando `.claude/settings.json` para `localhost`.

### Dominios

Con forge GitHub: `api.github.com` y `github.com`. Con forge GitLab (`GIT_WORKFLOW_FORGE=gitlab`, o `origin` en `gitlab.com`), esos dos se sustituyen por el host de `origin` y, si hay `GIT_WORKFLOW_FORGE_URL`, el host de esa URL; si difieren, van los dos. Sin host usable, `gitlab.com`. Sin comodines. [GitLab](GITLAB.md).

El script lee `GIT_WORKFLOW_FORGE` y `GIT_WORKFLOW_FORGE_URL` del entorno o del `.env`. No lee `GITLAB_TOKEN` ni `GITHUB_TOKEN`. Quita las credenciales de la URL de `origin` en la salida.

### `.gitignore`

Si git no ignora esos ficheros con el `.gitignore` del proyecto, `detect` enseña el diff y la skill pregunta. Con el sí, `apply --gitignore` añade las rutas que faltan, con el comentario `# setup-sandbox: configuración personal del sandbox, no se versiona`.

Un fichero ya versionado se avisa: `.gitignore` no lo saca de git. Para dejar de versionarlo, `git rm --cached` esa ruta.

## Ampliar: `/expand-sandbox`

Cuando un comando falle por el sandbox, la skill lanza `detect --error` con el texto del fallo (o `detect` con `--domain`, `--unix-socket` o `--origin-https` si ya está claro). Explica la clave en cada herramienta presente, enseña el diff y, si aceptas, fusiona solo ese cambio.

Si el fallo no se atribuye a un host, un socket Unix o un `origin` SSH, lo dice y no escribe.

| Cambio | Dónde |
|---|---|
| Dominio (URL, `ENOTFOUND`, `Could not resolve`, `blocked`) | Las mismas claves de arranque, en las herramientas presentes |
| Socket Unix | Solo Claude, `sandbox.network.allowUnixSockets`. La ruta es absoluta y queda dentro del proyecto |
| `origin` SSH | `git remote set-url origin` a la URL HTTPS que propone `detect`, sin credenciales. Un origin que ya es HTTPS no cambia |

`apply` de expand se lanza en la terminal cuando toca `.claude/settings.local.json`. Si el cambio es solo Cursor, Codex u `origin`, la skill puede lanzar `apply`. `diagnose` es alias de `detect`; `allow`, de `apply`.

## Comprobar

Sin carpeta de agentes: el script sale con error y pide `apm install`. Un JSON o TOML inválido no se modifica. Una ruta o un socket fuera del proyecto se rechaza. `apply` escribe todos los ficheros de esa orden o ninguno.

Tras `apply` de arranque, `detect` da `igual` en cada fichero. Con un host fuera de la lista, `/expand-sandbox` lo fusiona y un segundo `detect` con el mismo dominio da `igual`.
