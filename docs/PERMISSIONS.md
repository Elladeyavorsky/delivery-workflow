# Permisos

Según el agente y su configuración, la primera vez que el flujo lanza `bash`, `node`, `git` o `gh` te pide permiso.

## opencode

opencode 1.19.6, con su configuración por defecto, ejecuta los comandos sin preguntar. El paquete no trae sandbox de sistema para opencode: `/setup-sandbox` añade reglas `shell` en `permissions` (V2): por defecto pide confirmación; permite lo habitual del flujo (`node`, `bash`, git local, `gh`, `npm`); pide confirmación aparte en `rm`, `git push`, `git reset --hard` y `git clean` (no están en allow). Gana la última regla que coincide: puedes añadir reglas al final de `opencode.json` para permitirlos sin preguntar. Úsalo solo en proyectos en los que confíes. Ver [SANDBOX.md](SANDBOX.md).

## Claude Code

En Claude Code puedes aprobarlos de una vez en `.claude/settings.local.json`, solo en proyectos en los que confíes:

```json
{ "permissions": { "allow": ["Bash(bash:*)", "Bash(node:*)", "Bash(git:*)", "Bash(gh:*)"] } }
```

## Cursor

En Cursor, la revisión automática puede pedirte aprobar en cada ronda los comentarios, las marcas de tasks y los pushes. Para que los scripts de las skills corran sin preguntar, añade `terminalAllowlist` a `~/.cursor/permissions.json` ([referencia de `permissions.json`](https://cursor.com/docs/reference/permissions)), solo si en ese equipo abres proyectos en los que confíes:

```json
{
  "terminalAllowlist": [
    "node:.agents/skills/*/scripts/*.mjs*",
    "node:\".agents/skills/*/scripts/*.mjs\"*",
    "bash:.agents/skills/*/scripts/*.sh*",
    "bash:\".agents/skills/*/scripts/*.sh\"*"
  ]
}
```

El paquete no crea ni cambia ese fichero. Antes de usarlo:

- **Alcance:** la lista vale para todos los proyectos que abras: en cualquiera de ellos, un script en esas rutas corre sin preguntar.
- **Sin sandbox:** los comandos permitidos corren fuera del sandbox ([modos de ejecución](https://cursor.com/docs/agent/security/run-modes)), y Cursor no presenta la lista como una barrera de seguridad. `*` abarca cualquier texto. Los patrones incluyen `gh.sh`, que ejecuta cualquier orden de `gh` con tu token.
- **Ajustes de Cursor:** `terminalAllowlist` sustituye a la lista de comandos permitidos de los ajustes. Copia al fichero las entradas que quieras conservar. Si tu equipo administra el modo de ejecución, manda su configuración.
- **Lo que sigue preguntando:** un comando con la ruta absoluta del script, un commit con un mensaje de varias líneas o un script encadenado con comandos que no están en la lista.
- **Fichero del proyecto:** la documentación de Cursor admite también `.cursor/permissions.json`, pero Cursor 3.27.22 solo toma de él las instrucciones de `autoRun`, no la lista.

Los patrones valen para el agente del editor, no para la CLI de Cursor. Se han contrastado con el código de Cursor 3.27.22, sin probarlos en una sesión.

## Guardia del ciclo

La [guardia del ciclo](CYCLE-GUARD.md) es un hook, no un comando del agente: no pide permiso en cada llamada.

- **Claude Code y Cursor:** `apm install` la registra en `.claude/settings.json` o `.cursor/hooks.json`. La herramienta la ejecuta sin preguntar.
- **Codex:** los hooks de proyecto solo corren si confías en el proyecto (`/hooks` en Codex).
- **opencode:** el plugin carga al arrancar opencode; tras `/cycle-guard --tool opencode`, recarga.
- **Gate de ejecutables de APM:** si tu proyecto u organización lo tiene activo, el hook no se instala hasta que lo apruebes con `apm approve venturars/delivery-workflow`. `/check-status` dirá `Guardia: falta` mientras tanto.
