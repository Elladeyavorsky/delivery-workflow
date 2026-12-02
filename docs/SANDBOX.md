# Sandbox en la copia

Tras `apm install` o `apm update`, `/setup-sandbox` deja en tu copia el sandbox preestablecido de cada herramienta que tengas instalada: Claude Code, Cursor, Codex y opencode. No necesitas saber cuál usas: el preset se aplica a las que tengan local. Supone que no tienes el sandbox activado de forma global, así que el preset lo activa en el fichero local de cada herramienta.

`/expand-sandbox` añade un permiso cuando el sandbox bloquea un comando.

Las lanzas tú; `apm install` no las ejecuta. En Codex, `$setup-sandbox` y `$expand-sandbox` ([cómo llamar a una skill](../README.md#uso)).

Los ficheros se escriben en la copia. El arranque propone `.gitignore`; un fichero ya versionado se avisa y no se escribe ni se saca de git. El arranque no cambia `origin` ni lee configs globales.

## Arranque: `/setup-sandbox`

El script no pregunta. La skill lanza `detect`, enseña el diff y da el comando de `apply`. **No lances `apply` desde una sesión de Claude Code:** su sandbox protege `.claude/settings.local.json`. Lánzalo en la terminal, desde la raíz del proyecto, y pega la salida.

`detect` no escribe. Una segunda `apply` deja los ficheros iguales (`result` `igual`). Tras `apply`, el sandbox se aplica desde la siguiente sesión de cada herramienta.

### Qué escribe

Solo las herramientas con local en el proyecto: `.claude/agents` o `.claude/skills`, `.cursor/agents`, `.codex/agents` o `.codex`, `.opencode/agents` u `opencode.json`.

| Herramienta | Fichero | Qué activa |
|---|---|---|
| Claude Code | `.claude/settings.local.json` | `sandbox.enabled: true` y `sandbox.network.allowedDomains` |
| Cursor | `.cursor/sandbox.json` | `type: "workspace_readwrite"`, `networkPolicy.default: "deny"` y `networkPolicy.allow` |
| Codex | `.codex/config.toml` | `default_permissions = "github-net"`, `[features] network_proxy = true` y el perfil `[permissions.github-net]` con `extends = ":workspace"`, `network.enabled = true` y los dominios en `"host" = "allow"` |
| opencode | `opencode.json` | Reglas `shell` en `permissions` (formato V2): pedir confirmación, permitir `git status` y `git diff`, denegar `rm` y `git push` |

Claude no fija `autoAllowBashIfSandboxed`: queda en `false`, así que Claude pedirá confirmación por cada comando que corra dentro del sandbox.

**opencode no tiene sandbox de sistema.** `shell` corre con la autoridad del usuario sobre ficheros, procesos y red. Las reglas del preset acotan con permisos; no aíslan el proceso. Las reglas van delante de las tuyas: en opencode gana la última que coincide, así que una regla tuya posterior sigue prevaleciendo.

Si `.codex/config.toml` ya existe, solo se añade lo que falta. Si `opencode.json` tiene la sintaxis antigua (`permission`), no se escribe y `detect` lo avisa.

### Elecciones previas

El preset nunca cambia una elección tuya. Si una clave ya tiene otro valor (por ejemplo `sandbox.enabled: false`, `type: "insecure_none"`, o un `default_permissions` de otro perfil), no se toca y `detect` lo deja en `notes`. Las listas se suman sin repetir.

### Dominios

Con forge GitHub: `api.github.com` y `github.com`. Con forge GitLab (`GIT_WORKFLOW_FORGE=gitlab`, o `origin` en `gitlab.com`), esos dos se sustituyen por el host de `origin` y, si hay `GIT_WORKFLOW_FORGE_URL`, el host de esa URL; si difieren, van los dos. Sin host usable, `gitlab.com`. Sin comodines. [GitLab](GITLAB.md).

El script lee `GIT_WORKFLOW_FORGE` y `GIT_WORKFLOW_FORGE_URL` del entorno o del `.env`. No lee `GITLAB_TOKEN` ni `GITHUB_TOKEN`. Quita las credenciales de la URL de `origin` en la salida.

### Ficheros versionados

Si un fichero destino ya está en git, `detect` y `apply` lo marcan `versionado`, no lo escriben y avisan. `.gitignore` no lo saca de git: para dejar de versionarlo, `git rm --cached` esa ruta.

En este repositorio, `.claude/settings.json`, `.cursor/sandbox.json` y `.codex/config.toml` están versionados (son del paquete). Por eso `/setup-sandbox` no los toca aquí, y en un proyecto consumidor escribe solo los ficheros locales.

### `.gitignore`

Si git no ignora esos ficheros con el `.gitignore` del proyecto, `detect` enseña el diff y la skill pregunta. Con el sí, `apply --gitignore` añade las rutas que faltan, con el comentario `# setup-sandbox: configuración personal del sandbox, no se versiona`.

## Ampliar: `/expand-sandbox`

Cuando un comando falle por el sandbox, la skill lanza `detect --error` con el texto del fallo (o `detect` con `--domain`, `--unix-socket` o `--origin-https` si ya está claro). Explica la clave en cada herramienta presente, enseña el diff y, si aceptas, fusiona solo ese cambio.

Si el fallo no se atribuye a un host, un socket Unix o un `origin` SSH, lo dice y no escribe.

| Cambio | Dónde |
|---|---|
| Dominio (URL, `ENOTFOUND`, `Could not resolve`, `blocked`) | Las mismas claves de arranque, en Claude, Cursor y Codex presentes |
| Socket Unix | Solo Claude, `sandbox.network.allowUnixSockets`. La ruta es absoluta y queda dentro del proyecto |
| `origin` SSH | `git remote set-url origin` a la URL HTTPS que propone `detect`, sin credenciales. Un origin que ya es HTTPS no cambia |
| Comando `shell` bloqueado por una regla de opencode | Nada: `detect` te dice qué regla revisar en `permissions` de `opencode.json` |

`apply` de expand se lanza en la terminal cuando toca `.claude/settings.local.json`. Si el cambio es solo Cursor, Codex u `origin`, la skill puede lanzar `apply`. `diagnose` es alias de `detect`; `allow`, de `apply`.

## Verificación manual

El script comprueba los ficheros, no la app. Estas tres cosas hay que verlas en cada herramienta:

- **Claude Code:** abre una sesión nueva y comprueba que el sandbox está activo (`/sandbox`).
- **Cursor:** comprueba que el modo de ejecución del agente usa el sandbox. La documentación de `sandbox.json` no dice si la app lo aplica sin esa activación.
- **Codex:** comprueba que el perfil `github-net` está activo al arrancar, y que `example.com` queda bloqueado y `api.github.com` responde. Si hay `sandbox_mode` en otra capa de configuración, Codex usa los ajustes antiguos en vez del perfil.
- **opencode:** comprueba que la versión instalada lee `permissions` (formato V2). En V1 el preset no se escribe.

Si alguna falla, anótalo en la issue con la herramienta y su versión.

## Comprobar

Sin local de ninguna herramienta: el script sale con error y pide `apm install`. Un JSON o TOML inválido no se modifica. Una ruta o un socket fuera del proyecto se rechaza. `apply` escribe todos los ficheros de esa orden o ninguno.

Tras `apply`, `detect` da `igual` en cada fichero. Con un host fuera de la lista, `/expand-sandbox` lo fusiona y un segundo `detect` con el mismo dominio da `igual`.
