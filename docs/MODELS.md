# Modelos de los agentes

Cada agente puede ejecutarse con un modelo distinto: uno de mayor capacidad para el que redacta la especificación y uno ligero para el que lanza un script. Como cada persona dispone de una suscripción diferente, el paquete no incluye el modelo: se elige con `/configure-models` ([cómo llamar a una skill](../README.md#uso)). Elegir modelo es opcional. En opencode hay que ejecutarlo antes de usar el flujo, porque además quita `skills:` de los agentes ([opencode](#notas-por-herramienta)).

Funciona con los agentes compatibles que tengan carpeta de agentes en el proyecto.

## Cómo se usa

1. `apm install` (o `apm update`).
2. `/configure-models`: detecta los modelos disponibles, propone uno por agente indicando el motivo y solicita confirmación una sola vez: «¿Los aceptas? [Enter = sí | nombre del agente para cambiarlo]».
3. Para cambiar uno, indica el nombre del agente y el modelo (de la lista o escrito a mano). Enter equivale a no asignar modelo, de modo que el agente hereda el del chat.

Las elecciones se guardan en `.git/delivery-workflow-models.json`: son personales y git no las registra. Sin la skill, desde la raíz del proyecto (la carpeta es `.agents/skills` en opencode, Cursor y Codex, y `.claude/skills` en Claude Code):

```bash
node .agents/skills/configure-models/scripts/configure-models.mjs apply --set code-developer=NOMBRE   # inherit = sin modelo
node .agents/skills/configure-models/scripts/configure-models.mjs reset                                # elimina todo
```

## Niveles

Cada agente tiene asignado un nivel y cada herramienta selecciona, entre los modelos disponibles, el que corresponde. La configuración está en [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json): para modificar el criterio, edita ese archivo (prevalece el primer patrón que coincide).

| Agente | Nivel | Por qué |
|---|---|---|
| `concept-developer` | pesado | Redacta la especificación y el plan: un error se propaga a todas las rondas posteriores. |
| `legal-advisor` | pesado | Responde las consultas legales con su fuente: una respuesta mal leída acaba como requisito en la especificación. |
| `pr-reviewer`, `pr-judge` | pesado | Revisan la pull request y deciden el resultado: un fallo que no ven puede llegar a fusionarse. |
| `pr-second-reviewer` | segunda opinión | Revisa la misma pull request con un modelo distinto del de `pr-reviewer`, que ve otros fallos. |
| `code-developer`, `code-tester`, `concept-tester` | estándar | Escriben código y pruebas y comparan la documentación con el código: un modelo insuficiente puede dar aprobaciones erróneas. |

Los agentes `manage-issue`, `manage-pr`, `manage-branch` y `manage-commit` ya no existen: el orquestador lanza esas skills directamente, sin subagente. Si tu `configure-models` guardó modelos para ellos, se ignoran.

## Modelos fuera de la zona permitida

La zona permitida es Europa (UE/EEE) y EE. UU. Algunos modelos se alojan fuera. opencode los bloquea hasta que eliges «Global» en su configuración de privacidad, y el subagente que los usa no arranca. `region.outside` de [agent-profiles.json](../.apm/skills/configure-models/assets/agent-profiles.json) lista esas familias con patrones, sin distinguir mayúsculas. Es la única fuente: para añadir una familia, añade un patrón.

- La propuesta no incluye un modelo de esa lista, para ningún agente ni herramienta.
- `detect` los devuelve en `outsideRegion` y `/configure-models` no los enseña al preguntar por un modelo.
- Un modelo de fuera de la zona corta el flujo al arrancar el agente, así que `apply --set agente=modelo` con uno de la lista sale con error y no escribe nada. Quien ya eligió «Global» en opencode, y asume que sus datos salgan de la zona, repite con `--allow-outside-region`: entonces se aplica y `notes` avisa.
- Lo guardado: un modelo de fuera que no se escribió a mano se sustituye por la propuesta. Uno escrito a mano se mantiene, con aviso.
- `check-status` muestra `N agentes llevan un modelo fuera de la zona` con los nombres, para verlo antes de lanzar el flujo.

### Comprobación con EUR-Lex

Antes de proponer, `/configure-models` consulta el MCP `eur-lex` ([Consultas legales](LEGAL-CONSULTATIONS.md#el-mcp-de-eur-lex)): el capítulo V del RGPD (`32016R0679`, artículos 44 a 49) y que la decisión de adecuación UE–EE. UU. (`32023D1795`) siga en vigor. La hace el agente que ejecuta la skill, no el script, y deja una línea con los CELEX y la fecha. Si algo no cuadra, lo dice y pregunta antes de seguir proponiendo modelos de EE. UU.

Lo que EUR-Lex no resuelve:

- Solo tiene derecho de la UE: no dice dónde se aloja un modelo ni si su proveedor está certificado en el Marco UE–EE. UU. Eso lo decide `region.outside`, por familia: puede dejar pasar un modelo nuevo de otra región, o excluir uno que un proveedor de EE. UU. sí aloja.
- La decisión cubre solo a las organizaciones de EE. UU. certificadas en el Marco.
- Es orientativo: no certifica cumplimiento.
- Necesita Node 24 o superior. Sin el MCP, solo cuenta `region.outside` y la skill dice que no usó EUR-Lex.
- No amplía la zona: aunque EUR-Lex declare adecuado otro país, hoy no se proponen modelos fuera de Europa y EE. UU.

## El modelo del orquestador

El orquestador no es un agente con fichero propio: es la sesión donde llamas a `/delivery-workflow`, y usa el modelo que elijas en el chat. `/configure-models` no lo puede fijar. Elige un modelo rápido para esa sesión:

- No escribe código: lanza scripts, rellena plantillas y decide el paso siguiente.
- Cada paso relee el chat entero. En sesiones reales, un modelo lento tardaba 8–9 segundos por paso vacío frente a 4 de uno rápido, con el mismo contexto.
- Lo pesado (la spec, el código, la revisión) lo hacen los subagentes con su propio modelo.

Los subagentes sin modelo heredan el de la sesión: si eliges un modelo rápido para el orquestador, ejecuta `/configure-models` para que `concept-developer` y los revisores no lo hereden.

## Dos modelos para revisar pull requests

La [revisión](REVIEW-PR.md) usa dos modelos distintos. Dos versiones de un mismo modelo, como `composer-2.5` y `composer-2.5-fast` o `gpt-5` y `gpt-5-high`, no cuentan como distintos. La propuesta da a `pr-second-reviewer` un modelo diferente del que lleva `pr-reviewer`; si la herramienta no ofrece otro que encaje, lo deja sin modelo y las notas lo dicen. Puedes asignarlo a mano. Para ver qué llevan ahora los agentes de una herramienta, sin escribir nada:

```bash
node .agents/skills/configure-models/scripts/configure-models.mjs review-models --target codex
```

## Después de `apm install` o `apm update`

`apm install` elimina la línea `model` de los agentes sin avisar, y en opencode `apm install` y `apm update` reponen además `skills:`. La eliminación de `model` está verificada con `apm` 0.35.0 en Claude Code, Cursor y Codex. Por ello:

- `check-status` muestra `Modelos: desincronizado (opencode 0/8)`; si ningún agente lleva modelo, muestra `configurado, pero ningún agente lleva modelo`.
- Si los agentes de opencode llevan `skills:`, `check-status` lo dice y pide ejecutar `/configure-models`.
- `/configure-models` parte de lo guardado: con Enter (o `--yes`) se restaura. Sin la skill, `apply` sin argumentos lo hace sin preguntar. Un valor guardado se considera válido si el modelo sigue en la lista actual, si no se pudo leer la lista o si se escribió a mano (en este último caso se emite un aviso, pero se conserva). Si no había nada que proponer (herramienta no disponible, lista vacía), no se guarda nada y el siguiente `apply` vuelve a proponer. Solo `--set agente=inherit` registra «heredar».
- `apm audit` marcará esos agentes como modificados. Es el comportamiento esperado.

**Automatización (opt-in):** `/setup-auto-configure-models` escribe en el `apm.yml` del proyecto entradas `lifecycle` para `post-install` y `post-update` que ejecutan `post-apm-apply.mjs` (equivalente a `configure-models.mjs apply`). Tras el primer `/configure-models`, ejecuta `apm lifecycle trust` en la raíz para autorizar esos scripts en tu máquina. Sin confianza, APM omite el bloque. El paquete no ejecuta `apm lifecycle trust` por ti.

## Por qué no se suben a git

El modelo depende de la suscripción de cada persona: si se versionara, quien no lo tuviera recibiría un agente inoperativo. Por ello los agentes del paquete se tratan como resultado de la instalación y la línea `model` se deja fuera de los commits. Gestionar el `.gitignore` queda fuera del alcance de `/configure-models`.

## Notas por herramienta

Cada comando externo tiene un límite de 10 s, salvo `opencode models`, con 30 s porque la primera llamada puede descargar el catálogo: si no responde (por ejemplo, por falta de sesión iniciada), el resultado es «desconocido» y los agentes heredan el modelo del chat.

**opencode** (verificado con 1.19.6 y 2.4.2, con un modelo simulado)
- Lista de modelos: `opencode models`, lanzado en la raíz del proyecto. Si `opencode` no está en el PATH, en macOS se usa el comando que trae la app de escritorio (`OpenCode.app`).
- Los modelos van como `proveedor/modelo`, y así se escriben en `--set`, en `--models` y en la línea `model:` del agente.
- Con varios proveedores no hay propuesta hasta elegir uno: la skill lo pregunta y lo pasa con `--provider nombre`, que se guarda con las elecciones. Sin proveedor elegido, `--yes` deja que los agentes hereden el modelo del chat. La lista incluye los modelos gratuitos del proveedor `opencode` aunque no tenga credenciales.
- `apply` quita `skills:` de los agentes del paquete en `.opencode/agents/`, haya o no modelos que escribir. opencode no precarga esas skills y envía el campo al proveedor del modelo en las peticiones `openai-compatible`; cada agente carga las skills que su texto nombra. `reset` no lo repone.
- Tras `apply`, `check-status` dice «configurado» aunque ningún agente lleve modelo.
- Un nombre desconocido **falla** al llamar al agente.

**Cursor** (verificado con `cursor-agent` 2026.11.11, plan Plus)
- Lista de modelos: `cursor-agent --list-models` y, si falla, `cursor-agent models`. No se ejecuta `agent`, por ser un nombre demasiado genérico. Sin la CLI no hay lista: se facilita con `--models id1,id2,...` (por ejemplo, la que conoce la sesión de Cursor para subagentes) y la propuesta por nivel funciona igual, o el modelo se indica manualmente con `--set`.
- El nombre exacto que figura en la lista es válido en el frontmatter (`grok-4.7-medium` se ejecutó con ese modelo). Un nombre desconocido **no genera error**: el agente usa el modelo del chat y solo se deja una nota en el resultado.
- La lista incluye modelos que el plan no permite (`grok-4.7-low` y `grok-4.7-high` fallaron como subagente). Los patrones son por familia (`claude-*`, `gpt-5*`, `composer`), sin versiones fijas; si uno falla, se cambia con `--set`. Un administrador Enterprise puede restringir más modelos.
- Un `cursor-agent` de 2025 interpreta `models` como una instrucción al agente. Por ello se ejecuta después de `--list-models`, en una carpeta temporal vacía, con un límite de 10 s, y solo se acepta una salida que empiece por «Available models».
- Hay informes de que el IDE ignora `model` en determinados casos. Solo se verificó la CLI; en el IDE conviene comprobar qué modelo usó el subagente.
- Para comprobar un agente: `cursor-agent -p --trust --output-format stream-json "Usa el subagente X"` y revisar `model` en la llamada `taskToolCall`.

**Claude Code** (verificado con 2.1.322, plan Pro)
- No existe un comando que liste los modelos. Se ofrecen los alias `opus`, `sonnet` y `haiku` si `claude auth status` muestra una sesión activa, limitados por `availableModels` de los ajustes de usuario, proyecto y local cuando estén definidos (Claude Code combina esas listas; la lista gestionada por el administrador **no se lee**). Un nombre completo (`claude-opus-…`) escrito a mano se conserva en los `apply` posteriores, con un aviso si no figura en la lista. **No se filtra por plan** (solo se verificó Pro): la propuesta muestra el plan detectado y, si no incluye `opus`, puede cambiarse con `--set concept-developer=sonnet`.
- Los alias son válidos en el frontmatter: el resultado de `claude -p --output-format stream-json --verbose` incluye en `modelUsage` los modelos utilizados.
- Un nombre desconocido **sí falla** (error 404 al invocar al agente).
- `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` **no sobrescribió** `model: opus` del frontmatter en esa versión.

**Codex** (**no verificado con un Codex real**: no estaba instalado)
- Lista de modelos: `codex debug models` y, si falla, `~/.codex/models_cache.json` (o `$CODEX_HOME`). El lector acepta una lista o un objeto con `models` y reconoce `slug`, `id` o `model`. Los fixtures de las pruebas son manuales y los patrones de nivel (`gpt-N-codex`, `…-mini`) son una hipótesis. Se recomienda revisar la propuesta antes de aceptarla.
- Se escribe `model = "…"` en `.codex/agents/<agente>.toml`, a continuación de `name`. Según su documentación, es la clave que Codex lee como modelo del agente; no se ha comprobado.
