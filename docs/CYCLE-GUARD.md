# Guardia del ciclo

La guardia es un hook que corre antes de cada herramienta del orquestador de `/delivery-workflow` y para lo que más tokens gasta sin hacer trabajo. Viene activa con el paquete y el ciclo no arranca sin ella.

## Por qué existe

En sesiones reales, el orquestador gastaba la mayor parte de los tokens sin trabajar:

- **Esperas vacías.** Con un subagente en segundo plano, el orquestador no cerraba el turno: ejecutaba `true`, `sleep` o `echo waiting` en bucle. Cada espera es una llamada completa al modelo con todo el chat. En dos horas fueron 842 de unos 1.000 pasos y 312 millones de tokens de caché.
- **Varias issues en un chat.** Al encadenar cinco issues, el orquestador llegó a 600.000 tokens por paso.

El `SKILL.md` del orquestador ya pedía cerrar el turno. Los modelos no lo cumplían. La guardia lo hace cumplir.

## Qué hace

Solo mira las llamadas del orquestador; las de los subagentes pasan siempre. Aplica estas reglas en este orden:

| Regla | Qué rechaza | Qué pasa |
| --- | --- | --- |
| Una sesión, una issue | Un encargo `Issue: N` o un `issue-spec ORDEN N` con otra issue, o crear una issue nueva cuando la sesión ya tiene una. | Pide abrir un chat nuevo y decir «continúa #N». |
| Subagente en marcha | Cualquier herramienta mientras haya un subagente pendiente, salvo lanzar otro subagente. | Primer intento: rechazo con «Cierra el turno: el aviso llega solo». Segundo: corta el turno. |
| Contexto | La siguiente herramienta cuando el contexto del orquestador pasa del umbral de la sesión: max(80.000, punto de partida + 50.000) tokens. | Pide `/compact` o un chat nuevo. |
| Espera vacía | `true`, `:`, `wait`, `sleep N`, `echo …` y `printf …`, solos o encadenados con `;`, `&&` o `||`. | Primer intento: rechazo. Segundo: corta el turno. |

El punto de partida es el contexto del primer mensaje del asistente de la sesión: lo que ocupan el prompt de la herramienta, el paquete y la configuración antes de trabajar. El umbral depende de él porque ese arranque varía: en Claude Code la sesión arranca en unos 30.000 tokens, y en más según la configuración de cada persona. Así, una sesión ligera corta a 80.000 y una pesada tiene 50.000 tokens de margen sobre su arranque. La guardia guarda el punto de partida en el estado de la sesión la primera vez que lo lee; si no puede leerlo, aplica el mínimo y lo vuelve a buscar en la siguiente llamada. La variable de entorno `CYCLE_GUARD_CONTEXT_LIMIT` cambia el mínimo de 80.000; el margen de 50.000 es fijo.

Un subagente pendiente caduca a los 30 minutos, por si la herramienta muere sin avisar. Si la guardia falla por dentro (un JSON que no entiende, un estado ilegible), deja pasar la llamada y escribe el motivo por stderr: un fallo suyo no bloquea al agente.

El estado de cada sesión vive en `.cycle-guard/sessions/`. La carpeta lleva su propio `.gitignore` y no entra en git.

## Por herramienta

| Herramienta | Cómo se instala | Corte del turno | Contexto |
| --- | --- | --- | --- |
| Claude Code | `apm install --target claude` registra el hook en `.claude/settings.json`. | Sí (`continue: false`). | El hook toma el punto de partida del primer mensaje con `usage` del transcript, una vez por sesión, y el contexto actual del último, leyendo solo el final. En los dos suma `input_tokens` y los tokens de caché. |
| Cursor | `apm install --target cursor` registra el hook en `.cursor/hooks.json`. | No: Cursor no deja cortar el turno desde un hook. Se rechaza cada intento. | Cursor no da tokens a los hooks ni permite compactar: manda la regla de una sesión, una issue. |
| Codex | `apm install --target codex` registra el hook en `.codex/hooks.json`. `/cycle-guard --tool codex` fija `model_auto_compact_token_limit = 80000` en `.codex/config.toml`. | No: Codex no admite cortar el turno desde `PreToolUse`. Se rechaza cada intento. | Compactación nativa al pasar 80.000 tokens fijos, sin punto de partida ni `CYCLE_GUARD_CONTEXT_LIMIT`. |
| opencode | APM no instala hooks en opencode: `/cycle-guard --tool opencode` copia el plugin a `.opencode/plugins/delivery-workflow-cycle-guard/`. | Sí (interrumpe la sesión). | El punto de partida es el total de tokens del primer paso con tokens de la sesión raíz. El plugin pide la compactación de la sesión cuando un paso de la sesión raíz pasa del umbral; los pasos de las sesiones hijas no cuentan. |

APM despliega el hook de cada herramienta desde su propio paquete (`cycle-guard-claude/`, `cycle-guard-cursor/`, `cycle-guard-codex/`), que solo llega a esa herramienta. Así un proyecto con Claude Code y Cursor no registra el mismo hook dos veces. Cursor, además, importa los hooks de `.claude/`: la copia de Claude detecta que corre dentro de Cursor y no hace nada.

## Comprobar y reparar

`/check-status` escribe la línea `Guardia:` con una de estas palabras:

- `activa`: el hook o el plugin están registrados en cada herramienta con carpeta de agentes.
- `falta`: alguna herramienta no tiene la guardia. La línea dice cuál y qué orden lanzar.
- `desincronizada`: está registrada a medias, apunta a un script que no existe o, en Codex, falta el umbral.

Con `falta` o `desincronizada`, `/delivery-workflow` no crea la issue ni lanza subagentes. Para repararlo:

```bash
node .agents/skills/cycle-guard/scripts/setup-cycle-guard.mjs apply --tool opencode
```

En Claude Code la skill está en `.claude/skills/cycle-guard/`. `--tool` es obligatorio: la misma herramienta que en `apm install --target`. Si `apm install` no dejó el hook (por ejemplo, porque el gate de ejecutables de APM espera `apm approve`), `apply` registra el de la skill. `reset --tool …` lo quita; el ciclo no arrancará hasta que vuelva.

## Límites

- La guardia distingue al orquestador de un subagente con lo que da cada herramienta: `agent_id` en Claude Code, la conversación principal en Cursor, el transcript de la sesión principal en Codex y la sesión padre en opencode. Si no puede saber quién llama, deja pasar la llamada.
- En Codex, la herramienta `wait` que recoge el resultado de un subagente no cuenta como espera vacía: bloquea hasta que el subagente termina y no gasta una llamada por segundo.
- Un primer mensaje con mucho texto pegado sube el punto de partida y, con él, el umbral; el margen sobre ese arranque sigue siendo de 50.000 tokens.
- El plugin de opencode guarda el punto de partida en memoria. Tras reiniciar opencode, toma como punto de partida el primer paso que ve, también en una sesión retomada.
- El registro con `apm install` está probado con APM 0.39.3 en Claude Code, Cursor y Codex. Las decisiones del hook están probadas con los payloads que documenta cada herramienta, no en una sesión real de cada una.
