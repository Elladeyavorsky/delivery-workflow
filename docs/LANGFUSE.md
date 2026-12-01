# Monitoreo local con Langfuse

`/setup-langfuse` activa de forma opcional un Langfuse privado en el equipo para ver las trazas del ciclo de agentes. Sin lanzarlo, el paquete no cambia: no hay contenedores, ni hooks de telemetría, ni variables `LANGFUSE_*` obligatorias.

El monitoreo se queda en la máquina. Langfuse corre en Docker bajo `.langfuse/`, publica los puertos solo en `127.0.0.1`, y `TELEMETRY_ENABLED=false` apaga la telemetría anónima del producto Langfuse. No hay Langfuse Cloud ni prompt management remoto. Activar el monitoreo implica Docker; no hay camino de feedback hacia el paquete sin Langfuse local.

## Cuándo usarlo y cuándo no

**Actívalo cuando** vayas a depurar una ronda del ciclo que falló o se comporta raro, cuando quieras comparar modelos por latencia y tokens, cuando cambies prompts o la rúbrica y quieras medirlos con `eval.mjs`, cuando necesites un borrador de feedback con evidencia enmascarada para este repositorio, o cuando quieras disponer del registro local de trazas que citan los documentos de compliance.

**No lo actives** en el uso normal sin incidencias: son seis contenedores y consumen CPU y memoria. Tampoco aporta nada si no vas a lanzar agentes, porque no habrá trazas que ver. Si quieres cero carga local, ten en cuenta que el juez de `eval.mjs` puede apoyarse en un modelo local si tú lo configuras; con la configuración por defecto no hay juez hasta que indiques proveedor y modelo. Evítalo también con batería o equipo caliente, y al compartir pantalla o el repositorio públicamente: las trazas quedan en local, pero pueden contener fragmentos de prompts.

Para arrancarlo y pararlo, además de los comandos `apply` y `reset` de abajo, puedes usar directamente el compose:

```bash
docker compose -f .langfuse/docker-compose.yml up -d
docker compose -f .langfuse/docker-compose.yml down
```

Con `LANGFUSE_HOST` vacío en el `.env` del proyecto los hooks dejan de enviar sin borrar nada; `reset` desactiva hooks y plugin conservando los datos, y `reset --drop-data` los borra de inmediato. La web está en `http://127.0.0.1:3000`; el usuario inicial se crea con `LANGFUSE_INIT_USER_EMAIL` y `LANGFUSE_INIT_USER_PASSWORD` en `.langfuse/.env`, que no son las claves API del `.env` del proyecto.

## Activar, comprobar y desactivar

La skill habla con la persona; el script no pregunta y escribe JSON por stdout con claves en inglés. Los comandos se lanzan desde la raíz del proyecto con la carpeta instalada de la skill: `.agents/skills/setup-langfuse/` en opencode, Cursor y Codex, o `.claude/skills/setup-langfuse/` en Claude Code.

```bash
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" detect
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" apply
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" reset
node "<carpeta de la skill>/scripts/setup-langfuse.mjs" reset --drop-data
```

| Orden | Qué hace |
| --- | --- |
| `detect` | Lee sin escribir: Docker, contenedores, hooks o plugin, allowlist de sandbox, presencia de `LANGFUSE_*` sin valores, carpeta `.langfuse/` y retención de 30 días. |
| `apply` | Comprueba Docker antes de escribir; si falta, para sin dejar el monitoreo a medias. Copia el compose a `.langfuse/`, genera secretos, escribe las claves en `.env`, documenta las claves en `.env.example`, registra los adaptadores y arranca los contenedores. |
| `reset` | Quita hooks y plugin, revierte la allowlist de sandbox y retira las claves `LANGFUSE_*` del `.env`. Conserva los datos y el compose. |
| `reset --drop-data` | Lo anterior, más `docker compose down -v` y el borrado inmediato de `.langfuse/`, incluidos datos, datasets y cola. La skill pide confirmación a la persona antes de lanzarlo. |

Opciones: `--root RUTA` elige la raíz del proyecto y `--skip-docker` omite las llamadas a Docker; con `apply`, escribe ficheros pero no arranca contenedores. `--drop-data` solo vale con `reset`. Tras `apply` o `reset`, recarga la herramienta para que lea los hooks o el plugin. Si el manifiesto declara `executables` y APM tiene el gate activo, aprueba los artefactos con `apm approve venturars/delivery-workflow` o `apm approve --pending`.

El compose fija las imágenes de Langfuse v4 (`4.90.0`, web y worker con el mismo tag), Postgres (`17.12`), Redis (`7.4.12`) y ClickHouse (`24.8.14.39`). La imagen de MinIO es `cgr.dev/chainguard/minio` sin etiqueta semver pública, como en el compose de Langfuse. Los puertos publicados van solo en `127.0.0.1`: 3000 (web), 3030 (worker), 8123 y 9000 (ClickHouse), 9090 y 9091 (MinIO), 6379 (Redis) y 5432 (Postgres). `.langfuse/` lleva su propio `.gitignore` con `*`, para que secretos y datos no entren en git. Los ficheros de hooks o sandbox editados a mano se conservan y la skill lo avisa.

### Migración desde v3

Un proyecto que ya tiene v3 conserva sus volúmenes bajo `.langfuse/`, pero debe hacer una copia de seguridad antes de cambiar el compose: las imágenes de v4 usan el mismo esquema de datos, aunque conviene verificar la compatibilidad de la versión concreta antes de arrancar. Tras cambiar las etiquetas a `4.90.0`, levanta de nuevo con `docker compose -f .langfuse/docker-compose.yml up -d` y comprueba la web en `http://127.0.0.1:3000`. Si prefieres empezar limpio, `reset --drop-data` borra datos, datasets y cola; la persona decide cuándo hacerlo. La retención documentada sigue siendo de 30 días.

### Variables del `.env`

`apply` escribe estas claves en el `.env` del proyecto y las deja comentadas en `.env.example`, sin secretos:

| Clave | Uso |
| --- | --- |
| `LANGFUSE_HOST` | Interruptor de envío y dirección del Langfuse local, `http://127.0.0.1:3000` por defecto. Sin ella o vacía, los hooks no envían trazas. |
| `LANGFUSE_PUBLIC_KEY` | Clave pública del proyecto Langfuse local. |
| `LANGFUSE_SECRET_KEY` | Clave secreta del proyecto Langfuse local. |
| `LANGFUSE_JUDGE_BASE_URL` | Punto de acceso compatible con OpenAI del juez de `eval.mjs`. Sin valor por defecto. |
| `LANGFUSE_JUDGE_API_KEY` | Credencial opcional del proveedor del juez; se envía como `Bearer`. |
| `LANGFUSE_JUDGE_MODEL` | Modelo del juez. Sin valor por defecto: configúralo junto a la base URL. |

`apply` no añade valores para el juez si no existen: deja las tres claves documentadas y vacías en `.env.example`. Para usar un Ollama local de forma explícita, pon `LANGFUSE_JUDGE_BASE_URL=http://127.0.0.1:11434/v1` y el modelo que tengas descargado; o pasa `--ollama-host URL`, que usa `${URL}/v1`. El `.env` se queda en el equipo y no se sube al repositorio. `apply` reutiliza las claves que ya existan en lugar de sobrescribirlas.

### Sandbox localhost

`apply` añade `localhost` y `127.0.0.1` a las listas de red del proyecto, sin activar el sandbox:

| Herramienta | Fichero | Clave |
| --- | --- | --- |
| Claude Code | `.claude/settings.json` | `sandbox.network.allowedDomains` |
| Cursor | `.cursor/sandbox.json` | `networkPolicy.allow` |
| Codex | `.codex/config.toml` | `[permissions.github-net.network.domains]` |

OpenCode no tiene una allowlist de sandbox de proyecto equivalente en este paquete: no se inventa un fichero para ella. En Codex, los hooks de proyecto solo corren cuando el proyecto es de confianza.

## Telemetría del ciclo

El orquestador pasa el encargo a cada subagente con cuatro líneas fijas: `Issue:`, `Huella:`, `Ronda:` y `Task:`. Con `<!-- Ronda N -->` y `<!-- Cierre -->` en la issue, el script común correlaciona la traza sin usar el nombre de la rama, que no sirve en simple mode. Una sesión equivale a la issue, una traza a la ejecución del orquestador y un span a un subagente; el modelo va por span.

Cada traza o span incluye versión del paquete, herramienta, issue, ronda o cierre, task, subagente, modelo y tokens de entrada y salida cuando la herramienta los aporta. No se exigen costes en euros. El envío usa OTLP/HTTP contra `LANGFUSE_HOST/api/public/otel`; el payload original del hook no se reenvía entero.

El módulo común `scripts/telemetry/send.mjs` enmascara antes de enviar: sustituye por `[REDACTED]` los patrones de tokens conocidos (GitHub, GitLab, Langfuse, OpenAI y cabeceras `Bearer`) y los valores del `.env` de ocho o más caracteres. Si Langfuse no responde, guarda el evento en `.langfuse/telemetry-queue/`; el siguiente envío vacía la cola y sigue. El script sale siempre con código 0: un fallo de red no bloquea al agente.

### Límites por herramienta

La matriz `assets/telemetry-capability-matrix.json` y el diseño `assets/adapter-design.json` fijan lo que cada herramienta puede observar. No se inventa paridad entre ellas.

| Herramienta | Registro | Subagentes, modelo y tokens | Límite |
| --- | --- | --- | --- |
| Claude Code | Hooks en `.claude/settings.json`, con async en los eventos de telemetría. | `agent_type` / `agent_id` identifican el subagente. Modelo desde `SessionStart`, cambios de modelo o `PostToolUse` del tool `Agent`. Tokens desde `PostToolUse` cuando el subagente terminó en primer plano. | `SubagentStop` no trae usage; los subagentes en background no dan tokens. Claude no reenvía variables `OTEL_*` a los hooks. |
| Cursor | Hooks en `.cursor/hooks.json` (versión 1). | `subagent_id` / `subagent_type` y el texto `task`; el modelo viene en el esquema común. | Sin async nativo: el script encola y sale rápido. Los tokens de generación no están en el esquema oficial de hooks y se envían como nulos u omitidos. Los tipos de subagente no son los nombres `.agent.md` del paquete. |
| Codex | Hooks en `.codex/hooks.json`; requiere confiar el proyecto. | `agent_type` / `agent_id`; modelo y `token_usage` desde `PostModelRequest`, agregados al span activo. | `SubagentStop` no trae token_usage y `Stop` espera JSON válido en stdout. Codex ignora `otel` en la configuración de proyecto: no es camino de envío. |
| OpenCode | Plugin TypeScript en `.opencode/plugins/delivery-workflow-langfuse/`, con eventos de sesión. | Los subagentes son sesiones hijas (`parentID`) con nombre en `agent`; modelo y tokens desde `session.step.ended` y eventos de uso. | No hay eventos `SubagentStart`/`Stop` ni allowlist de sandbox de proyecto. El plugin usa la API V2 `Plugin.define` y traga errores hacia la cola. |

## Feedback desde las trazas

`/report-feedback` lee el Langfuse local y abre un borrador hacia `venturars/delivery-workflow`:

```bash
node "<carpeta de la skill>/scripts/report-feedback.mjs" draft --expected TEXTO --happened TEXTO [--trace-id ID] [--no-open]
node "<carpeta de la skill>/scripts/report-feedback.mjs" ensure-label
```

`draft` comprueba primero que Langfuse responde; si no, falla con mensaje claro y no inventa el borrador. Toma la traza indicada por `--trace-id` o la más reciente del listado (`--limit`, 20 por defecto) y rellena qué se esperaba, qué pasó, subagente, ronda, versión del paquete, herramienta, modelo, issue, task, huella e id de traza. No incluye la transcripción completa del chat y enmascara secretos e valores del `.env`.

Después busca issues abiertas con la etiqueta `feedback` en `venturars/delivery-workflow` con `gh`, lista las parecidas por solapamiento de versión, subagente, herramienta, task, modelo y síntoma, y ofrece reutilizar o comentar una antes de abrir otra. Abre `https://github.com/venturars/delivery-workflow/issues/new` con `title`, `body` y `labels=feedback` en el navegador, salvo `--no-open`. Si la URL supera ~8 KB, acorta el cuerpo y avisa para completar el formulario. La skill no crea la issue por API con el token del consumidor: la publicación la decide la persona en el navegador.

En este repositorio, la plantilla está en `.github/ISSUE_TEMPLATE/feedback.yml` y `ensure-label` crea la etiqueta `feedback` en el destino si falta.

## Evaluación local

`scripts/eval.mjs` trabaja con datasets en `.langfuse/datasets/` y no lanza el ciclo completo:

```bash
node "<carpeta de la skill>/scripts/eval.mjs" upsert-dataset --name NOMBRE [--description TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --input TEXTO --expected TEXTO [--actual TEXTO]
node "<carpeta de la skill>/scripts/eval.mjs" add-item --name NOMBRE --trace-id ID
node "<carpeta de la skill>/scripts/eval.mjs" run --name NOMBRE [--experiment NOMBRE] [--judge-base-url URL] [--judge-api-key CLAVE] [--model NOMBRE]
```

Los ítems se escriben a mano o se toman de una traza real con `--trace-id`, que exige `LANGFUSE_HOST`. Salvo `--no-langfuse-sync`, el dataset y sus ítems se sincronizan con el Langfuse local por su API pública; los textos se enmascaran antes de enviarlos.

`run` exige un juez configurado: `LANGFUSE_JUDGE_BASE_URL` y `LANGFUSE_JUDGE_MODEL` en el `.env`, o `--judge-base-url` y `--model`. `LANGFUSE_JUDGE_API_KEY` es opcional y se envía como `Bearer`. No hay proveedor ni modelo por defecto: si falta alguno, falla con un mensaje claro antes de puntuar. La llamada es compatible con OpenAI (`POST {base}/chat/completions`); `--ollama-host URL` es un alias explícito que usa `${URL}/v1` si se quiere un Ollama local. El juez devuelve un `score` entre 0 y 1 y un motivo breve, enmascarados. El experimento se guarda en `.langfuse/datasets/experiments/` con la media de puntuaciones; salvo `--no-langfuse-scores`, se publican en Langfuse los spans OTLP del experimento y un score por ítem en `/api/public/scores`.

## Retención y compliance

La política de retención documentada para las trazas locales es de **30 días**. El paquete no ejecuta una purga automática: `reset --drop-data` es la orden que borra los datos de inmediato y la persona responsable decide cuándo lanzarla.

`/setup-compliance` detecta el registro local de trazas sin activarlo. Su señal `traceMonitoring` distingue entre proyecto que lo declara y proyecto que lo tiene activo, cita una fuente (`source`) y lista todas (`sources`): `.env`, `.langfuse/docker-compose.yml`, los ficheros de hooks, el plugin de OpenCode, `.env.example` y este documento. Con señales, la DPIA incluye la sección «Registro local de trazas» y la ficha del sistema la sección «Evaluación», con la retención de 30 días y la fuente; sin señales, deja el hueco. Este documento es la fuente citable para esos textos. Ver [COMPLIANCE.md](COMPLIANCE.md) y [DATA-PROTECTION.md](DATA-PROTECTION.md).

Esta documentación describe el comportamiento del paquete. No declara conformidad legal ni sustituye la evaluación que haga la persona responsable del proyecto.
