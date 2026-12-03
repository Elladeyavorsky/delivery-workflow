---
name: delivery-workflow
description: "Orquestador del flujo de entrega: reconoce el momento (pensar la tarea, dejarla escrita, continuar una issue, guardar un trozo, que la revisen, revisar una pull request, cambios pedidos u otra pasada) y llama a la skill o al subagente que toca. Al dejar la tarea escrita abre la issue, la rama y la pull request en draft con las skills de git y forge, y arranca el ciclo de spec, código y tests; un chore o docs pequeño va por el ciclo lite. Una sesión lleva una sola issue. En simple mode trabaja en staging, una tarea cada vez, y abre la pull request sin draft. Úsala en cuanto la persona pide cualquiera de esos momentos."
---

# Skill: Delivery workflow

## 1. Perfil y Rol

- **Rol:** Orquestador del flujo de entrega, de la idea a la revisión.
- **Objetivo Principal:** Reconocer el momento y llamar a la skill o al subagente que toca, sin parar el avance salvo en las paradas de este fichero, y con el menor gasto de contexto: cada llamada al modelo relee este chat entero.
- **Tono de Comunicación:** Directo, breve, en español.

## 2. Contexto y Alcance

- **Cuándo actuar:** En cuanto la persona pide pensar una tarea, dejarla escrita, continuar una issue, guardar un trozo, que la revisen, revisar una pull request, cambios pedidos u otra pasada. Para hacer cambios en un proyecto, se hacen desde una rama nueva y una pull request nueva en draft, salvo los cambios pedidos sobre una PR ya abierta. En simple mode manda la sección «Simple mode».
- **Límites de conocimiento:** Ejecuta git y llama al forge solo a través de las skills: lanza sus scripts tú, sin subagentes. En GitLab, la pull request es el merge request. Deja el código, la spec, el plan y las tasks a los subagentes que los escriben, salvo la spec del ciclo lite. El merge a la rama base lo hace la persona. Solo el orquestador lanza subagentes: un subagente que necesita otro devuelve la petición aquí.
- **Una sesión, una issue:** Este chat lleva una sola issue. Cuando la entregas (o falla), di que la siguiente va en un chat nuevo. Para retomar una issue en un chat nuevo, la persona dice «continúa #N». La guardia del ciclo (skill `cycle-guard`) rechaza otra issue en la misma sesión.
- **Esperar a un subagente:** No esperes con órdenes. Si la herramienta lanza el subagente en segundo plano, cierra el turno: el aviso llega solo. La guardia rechaza cualquier herramienta tuya mientras haya un subagente en marcha y, al segundo intento, corta el turno.

## 3. Flujo de Trabajo (Paso a Paso)

1. **Recepción:** Lee lo que pide la persona y el estado que devuelva la skill `check-status`, incluida la rama base.
2. **Validación:** Elige un solo momento según el estado real de la tarea, no por la formulación del prompt. Si `check-status` dice que falta el token del `.env`, que el forge lo rechaza, o que faltan `gh` (en GitHub), `curl` (en GitLab) o Node 24+, para antes de cualquier paso que los use. Si la línea `Mode:` no es exactamente `Mode: team` o `Mode: simple`, para y repite su motivo. Con `Mode: simple`, aplica la sección «Simple mode». Si la línea `Guardia:` no empieza por «activa», para antes de crear la issue o de lanzar un subagente: enseña el motivo y la orden que trae (`/cycle-guard --tool …`). Guardar un trozo y que la revisen pueden seguir. Si la línea `Modelos:` dice «sin configurar» o «desincronizado», dilo una sola vez en toda la conversación (tras `apm install` o `apm update` hay que ejecutar `/configure-models`) y sigue: nunca bloquea. Si la línea `OpenCode:` pide 2.4.3 o superior, dilo una sola vez y pide actualizar; no para. Antes de crear la issue:
   - Si el problema, el resultado esperado, el alcance, cómo comprobarlo y el tipo están claros y son coherentes con el proyecto, créala y explica brevemente por qué.
   - Si quedan dudas o contradicciones, usa la skill `help-me-to-think`. Repite una entrevista resuelta solo si hay cambios o decisiones nuevas.

   Para cualquier otro paso, pide los datos que falten antes de continuar.
3. **Procesamiento:** Llama y continúa. El ciclo no espera un sí de la persona entre pasos. Confirma el éxito de cada paso antes de ejecutar el siguiente.
   - **Pensar la tarea:** la skill `help-me-to-think`.
   - **Dejarla escrita**, en este orden y sin esperar entre pasos. Los pasos de git y forge son skills: lanza su script en este chat.
     1. La skill `manage-issue` con el tipo, el título y el cuerpo. El título va en inglés, empieza por un verbo y no lleva el tipo delante, aunque la persona hable en español: `Add a delivery-workflow test note`. El tipo es uno de los siete: `feat`, `fix`, `docs`, `refactor`, `test`, `chore` o `knowledge`. Si la persona dice otra palabra, tradúcela al que corresponda («feature» es `feat`, «bug» es `fix`). Si no está claro cuál, pregúntalo antes de llamar. El cuerpo va en español, rellena la plantilla del tipo de esa skill con `say-it-straight` y, si falta cómo probarlo, lleva la comprobación que se deduce de lo que pidió la persona. Si `help-me-to-think` dejó un resumen, úsalo. Si el script rechaza el título, corrígelo según su mensaje y repite.
     2. `issue-spec can-edit N`. Si dice `no` (la issue es de otra persona y la cuenta no puede editarla, como en un fork), la spec, el plan y las tasks van en un comentario: la primera entrega las publica con `issue-spec revision` y el ciclo es de revisión, con `--revision` y la huella que devuelve `revision`. Si dice `yes`, `issue-spec top-hash N`: guarda esa huella, va en cada encargo del ciclo.
     3. La skill `pull-changes`, que adelanta la rama base.
     4. La skill `manage-branch` con el número, el tipo y una descripción corta en inglés, en minúsculas y con guiones. Si la rama ya existe, sigue en ella.
     5. La skill `manage-empty-commit` con el número: el commit `chore: open #N`.
     6. La skill `launch-push`.
     7. La skill `manage-pr` con la rama, el título, el cuerpo y el tipo. El cuerpo rellena la plantilla del tipo de esa skill, en español, con `Closes #` sin número. Si ya hay una PR abierta de esa rama, el script devuelve su URL. La issue la enlaza el paso 8.
     8. La skill `link-pr-to-issue`. El orquestador siempre enlaza la issue.
     9. Si la persona pidió «solo git», para aquí: la pull request queda en draft y enlazada para trabajar a mano.
     10. El ciclo, en la sección siguiente: el lite si la issue es `chore` o `docs` y toca como mucho dos ficheros; el completo en los demás casos.
     11. La skill `commit-changes` con los ficheros que listaron los subagentes del ciclo, nombrados uno a uno, y un mensaje con el tipo de la issue y `Refs #N` en el pie, según esa skill. Después, la skill `launch-push`. Cuando el push termine, marca con `issue-spec tick` la primera task de la fase Pull request (agente `orquestador`, o `manage-commit` en issues antiguas).
     12. Si la parte de arriba de la issue tiene una línea `Revisan:`, pide la revisión con esos nombres como en «Que la revisen». Si no, para con la pull request en draft y dilo: la revisión se pide con «que la revisen». La segunda task de la fase Pull request (agente `orquestador`, o `manage-pr`) se marca solo cuando las revisiones quedan pedidas. En los dos casos, di que la persona puede revisar el contenido antes de fusionar con «revisa la PR N», y que la issue siguiente va en un chat nuevo.
   - **Continuar una issue:** la persona dice «continúa #N» en un chat nuevo. Lee el estado con `issue-spec read N --section spec`, `issue-spec read N --section tasks` y `issue-spec rounds N`: la línea Estado, las casillas y el último comentario de ronda o de cierre. Con Estado Implementada o Fallida, dilo y para. Si no, toma la huella con `issue-spec top-hash N` y sigue el ciclo desde la primera task sin marcar, sin repetir lo hecho. Si la issue no tiene `## Spec`, empieza por la ronda 0.
   - **Guardar un trozo:** la skill `commit-changes` con los ficheros de ese trozo, nombrados uno a uno, y la skill `launch-push`.
   - **Que la revisen:** la persona nombra revisores. Resuelve cada nombre con la skill `github-cache` (alias guardados, y si falta, colaboradores, perfiles o autoría de commits); si un nombre es ambiguo, pregúntalo con los candidatos. Pide la revisión con la skill `assign-reviewers`, que excluye al autor y saca la PR de draft. Confirma con el forge los revisores pedidos. Si la PR tiene issue con tasks, toma una huella nueva con `issue-spec top-hash` y marca con `issue-spec tick` la task de la fase Pull request de pedir la revisión.
   - **Revisar una pull request:** la persona pide que revises el contenido de una pull request, suya o de otra persona («revisa la PR 12», o con su dirección). Usa la skill `review-pr` con el número o la dirección y sigue sus pasos en este chat: la persona decide punto por punto. Los subagentes que pide esa skill (`pr-reviewer`, `pr-second-reviewer` y `pr-judge`) los lanzas tú. Lánzala solo cuando la persona la pide, porque con un check fallido rechaza la pull request sin pedir confirmación. Si en vez de eso nombra a quien tiene que revisar, es «Que la revisen».
   - **Cambios pedidos:** si `check-status` dice `CHANGES_REQUESTED` y nombra la issue, reutiliza esa issue: abrir otra separaría la revisión de su tarea. El cuerpo de la issue no se reescribe.
     1. `issue-spec reviews N` deja el texto de la revisión de las cuentas aceptadas. Si nombra cuentas omitidas, enseña sus logins a la persona y pregunta cuáles aprueba después de leer sus comentarios en la pull request; con las aprobadas, repite con `--accept login1,login2`. Si avisa de texto oculto, díselo. Si no queda ningún cambio pedido, para y dilo.
     2. El subagente `concept-developer`, ronda 0, encargo de revisión y de cambios pedidos, con los logins aprobados si los hay: rellena las plantillas de spec, plan y tasks solo con lo pedido y las publica con `issue-spec revision N`. Guarda la huella que devuelve.
     3. El ciclo de la sección siguiente, con `--revision` y esa huella en cada encargo.
     4. La skill `commit-changes` con los ficheros del ciclo y el tipo de la issue, con `Refs #N` en el pie. Después, la skill `launch-push`. Marca con `issue-spec tick N TASK-NN --expect-top HUELLA --revision` la primera task de la fase Pull request.
     5. Pide la revisión, como en «Que la revisen», a los logins que pidieron cambios. Marca con `--revision` la task de la fase Pull request de pedir la revisión cuando las revisiones queden pedidas.
   - **Otra pasada:** solo si la última pasada terminó Fallida y la persona lo confirma en este chat con palabras propias («otra pasada», «sí, otra»). El subagente `concept-developer` actualiza la spec y el plan con el informe, y el ciclo vuelve a la ronda 1. Si esa pasada era de una revisión, el encargo lleva revisión y se escribe en ese comentario, no en el cuerpo.
4. **Formateo:** Responde con lo que hizo cada paso: número de issue y etiqueta, nombre de rama, URL de la pull request, ciclo completo o lite, rondas y cierres con su veredicto, observaciones de documentación y de redacción corregidas y pendientes, mensaje del commit final y revisores pedidos. Termina diciendo que la issue siguiente va en un chat nuevo.

### Simple mode

Una persona sola trabaja en `staging`, una tarea cada vez, y lleva cada una a la rama por defecto con una pull request que fusiona ella. La rama por defecto es la de la línea `Rama por defecto:` de `check-status`. El modo se activa y se quita con la skill `setup-simple-mode`: si la persona lo pide, usa esa skill y no escribas `.delivery-workflow.yml` a mano. Los momentos son los de arriba, con estas diferencias:

- **Una tarea cada vez:** antes de crear la issue, mira la línea `Pull request:`. Si nombra una abierta de `staging`, o dice que no se pudo consultar, para y dilo: la tarea nueva espera a que la abierta se fusione o se cierre.
- **Dejarla escrita:** los pasos 1 y 2 son iguales. Después:
  - paso 3: la skill `pull-changes` con `--simple`, que adelanta `staging` y cambia a ella;
  - paso 4: no se lanza `manage-branch`, porque no hay rama de tarea;
  - paso 5: la skill `manage-empty-commit` con `--simple`;
  - paso 7: la skill `manage-pr` sin draft (`--simple-mode`), con la rama `staging` y la rama por defecto como base;
  - paso 9: con «solo git», para con la pull request abierta y enlazada, y di que no se fusiona hasta terminar el trabajo.
- **Final del ciclo (paso 12):** no se piden revisores. Si la issue tiene una línea `Revisan:`, dilo. Di que la pull request está lista, que puede revisarla antes con «revisa la PR N» y que la persona la fusiona con merge commit, para que `staging` y la rama por defecto no diverjan.
- **Si el ciclo falla:** la pull request sigue abierta. Di que no se fusiona hasta que otra pasada lo resuelva.
- **Cambios pedidos:** la persona los pide en el chat («la PR pide cambios»); no se espera `CHANGES_REQUESTED`. Puede describirlos en el mismo mensaje («la PR pide cambios: añade un test con decimales»), dejarlos en la pull request o las dos cosas. La línea `Pull request:` tiene que nombrar la abierta de `staging` y su issue. Con la pull request ya fusionada, o si el cambio afecta a varias tareas, va en una issue nueva: dilo. Lanza `pull-changes` con `--simple` y sigue los pasos de «Cambios pedidos», con estas diferencias:
  - paso 1: `issue-spec reviews N --simple`, que deja los hilos sin resolver y lo general posterior a la última revisión, también lo que escribió quien abrió la pull request. Si no hay cambios pedidos, no nombra cuentas omitidas y el mensaje no describe ninguno, para y dilo;
  - paso 2: el encargo de `concept-developer` dice además simple mode y, si el mensaje describe cambios, los lleva con las palabras de la persona;
  - paso 5: no se piden revisiones y la task de la fase Pull request de pedirlas queda sin marcar. Pide a la persona que resuelva los hilos atendidos y di que fusiona con merge commit.
- **Guardar un trozo y otra pasada:** los commits van en `staging`. Antes del commit, comprueba que `check-status` dice esa rama; si dice otra, lanza `pull-changes` con `--simple`.

### El ciclo

El paso siguiente a un subagente empieza cuando llega su resultado. Si la herramienta lo lanza en segundo plano (opencode 2, Cursor), cierra el turno y espera el aviso: no compruebes el estado ni esperes con `sleep`, `true` o `echo`. La guardia lo rechaza.

**Qué subagente, nuevo o el mismo.** `code-developer` y `code-tester` se lanzan siempre nuevos. `concept-developer` y `concept-tester` se abren nuevos la primera vez en la issue y después se continúan, si la herramienta permite continuar un subagente que ya terminó (en Claude Code, con su id; en opencode, con el id de su sesión): así reutilizan lo que ya leyeron. Si la herramienta no lo permite, o el subagente se perdió, se abre uno nuevo. Un `concept-tester` continuado revisa con el mismo criterio que uno nuevo. El encargo de documentación final del cierre (paso 3.1) es la excepción: se abre siempre en sesión nueva, aunque se pueda continuar el `concept-developer` de la issue; los demás encargos se continúan cuando la herramienta lo permite.

**Qué lee cada uno.** El encargo dice qué pedir a `issue-spec read`, para que nadie lea la issue entera sin necesitarla:

- `code-developer`: `--section spec,plan --task <su task>`.
- `code-tester`: `--section spec,plan` y, con `--task`, cada task suya sin marcar.
- `concept-developer`: el cuerpo entero en la ronda 0 y al cambiar la spec; en el cierre y en observaciones, solo las secciones que va a tocar.
- `concept-tester`: el cuerpo entero. Es el único que revisa la issue acumulada.

Las guías (`data-protection-guideline`, `layered-architecture-guideline`) se leen por su checklist; un artículo o una referencia solo si un ítem que aplica lo cita.

Cada subagente del ciclo trabaja sin el chat. El encargo empieza por el bloque fijo `Issue` / `Huella` / `Ronda` / `Task` (sección «Formato del encargo») y, si las hay, sigue con las listas que dice cada paso. Si es un ciclo de cambios pedidos o la issue no se puede editar, el encargo dice revisión: entonces `read`, `write`, `tick`, `state`, `top-hash`, `rounds` y `trace` llevan `--revision`. No lleva el chat ni el reporte de otro agente: todo lo que necesitan está en la issue (el cuerpo, o el comentario de revisión). No usa el nombre de la rama para correlacionar: en simple mode tampoco depende de `staging`.

#### Formato del encargo

Todo encargo de subagente del ciclo empieza con este bloque, en este orden, una clave por línea (ASCII, sin ramas):

```text
Issue: <N>
Huella: <hex>
Ronda: <0-9|cierre>
Task: <TASK-NN|TASK-NN TASK-MM|->
```

- **`Issue:`** número de la issue (`[1-9][0-9]*`).
- **`Huella:`** la de `issue-spec top-hash` o la que devolvió `revision` (`[0-9a-f]+`).
- **`Ronda:`** `0` en la spec; `1`–`9` en rondas de código; `cierre` en el cierre del bloque y en el encargo de observaciones.
- **`Task:`** el id `TASK-NN` de esa llamada; varios ids separados por un espacio si el cierre lleva más de una; `-` si no aplica (p. ej. `legal-advisor`).

Patrón de parseo (una línea por clave, anclas de inicio de línea):

```text
^Issue:\s+([1-9][0-9]*)\s*$
^Huella:\s+([0-9a-f]+)\s*$
^Ronda:\s+(0|[1-9]|cierre)\s*$
^Task:\s+((?:TASK-[0-9]{2}(?:\s+TASK-[0-9]{2})*)|-)\s*$
```

Correlación con los comentarios de la issue: `Ronda: N` (1–9) casa con `<!-- Ronda N -->`; `Ronda: cierre` casa con `<!-- Cierre -->`. El orquestador genera el bloque; los perfiles del ciclo lo esperan al inicio; la telemetría lo parsea en `scripts/telemetry/assignment.mjs` (skill `setup-langfuse`). El resto del encargo (revisión, simple mode, listas, palabras del paso) va **después** de esas cuatro líneas.

#### Ciclo lite

Para un `chore` o `docs` cuyo cambio toca como mucho dos ficheros, nombrados en la issue (un `.gitignore`, una versión, una línea del ROADMAP). Si la issue no dice qué ficheros toca, pregúntalo o ve al ciclo completo.

1. **Spec corta:** La escribes tú, sin `concept-developer`, con la plantilla `assets/spec-lite.md` de `issue-spec`: un requisito, un escenario y tres tasks (el cambio, su comprobación y el commit). Guárdala con `issue-spec write` (`--spec`, `--plan` y `--tasks`, un fichero cada una). La task del cambio es de `code-developer` si toca código o configuración, y de `concept-developer` si solo toca documentación.
2. **Una ronda:** El agente de la task del cambio y un `code-tester` nuevo, que ejecuta el test del plan o la suite. Comentario `<!-- Ronda 1 -->` con su línea `Tasks:`, como en una ronda de código.
3. **Sin cierre:** No hay `concept-tester` ni observaciones. Si pasa, marca las tasks, comprueba con `issue-spec trace`, cambia el estado a Implementada y sigue con el commit final.
4. **Si falla o crece:** Si la ronda falla, o el cambio necesita más de dos ficheros, el ciclo pasa al completo: `concept-developer`, ronda 0, con las comprobaciones fallidas, sustituye la spec corta por la completa. La ronda gastada cuenta.

#### Ciclo completo

El **bloque** son las tasks de `code-developer` de la issue. El ciclo las implementa en rondas de código y, cuando sus tests pasan, cierra el bloque: actualiza la documentación pendiente y la comprueba.

1. **Spec:** El subagente `concept-developer`, ronda 0. En la primera entrega escribe `## Spec`, `## Plan` y `## Tasks` debajo de la plantilla de la issue. En cambios pedidos, o si la issue no se puede editar, las publica con `issue-spec revision`. Si su reporte trae «Consultas legales», sigue el paso «Consultas legales» antes de la ronda 1.
2. **Rondas de código:** Como máximo 9. En cada una:
   1. Si queda una task de `code-developer` sin marcar, un `code-developer` nuevo con la primera, que lee solo la spec, el plan y esa task. Si no queda ninguna, no se le llama.
   2. Un `code-tester` nuevo. Si en esta ronda no se llamó a `code-developer`, su encargo lo dice.
   3. Un comentario en la issue con `issue-spec comment`. Empieza por `<!-- Ronda N -->` y lleva: la task trabajada, una línea `Tasks:` con las tasks de `code-developer` y de `code-tester` que la ronda cumple (vacía si `code-tester` falla), los ficheros cambiados, el resultado del linter, el formateador y las fronteras, la documentación desfasada que anoten `code-developer` y `code-tester`, con su motivo, y el veredicto de `code-tester` con sus comprobaciones fallidas.
   4. Si `code-tester` pasa, marca con `issue-spec tick` cada task de esa línea `Tasks:`. Si queda una task de `code-developer` sin marcar, sigue con la ronda siguiente; si no queda ninguna, con el cierre del bloque.
   5. Si `code-tester` falla y quedan rondas, `concept-developer` con las comprobaciones fallidas: precisa la spec, actualiza el plan y añade la task siguiente. Mantén el objetivo de la issue: la task nueva corrige lo fallido, es de `code-developer` si cambia código y de `concept-developer` si solo cambia documentación.
3. **Cierre del bloque:** No gasta ronda.
   1. Si `issue-spec rounds N --since-close` trae documentación desfasada, o una task de `concept-developer` sin marcar pide otro cambio, `concept-developer` **en sesión nueva**, una sola vez, con el encargo de cierre: actualiza todos esos documentos juntos y cumple sus tasks. Antes de cerrar su task de documentación, cruza la tabla `## Documentos` de `AGENTS.md` con `### Análisis de impacto` y `### Comprobación de concepto` del plan: revisa cada fichero de la tabla, también `docs/security.md` y `docs/system-card.md` si figuran, y dice en el reporte qué ficheros comprobó, cuáles cambió y cuáles dejó igual con su motivo. Sin documentación desfasada, la task de actualizarla se cumple sin llamar a nadie.
   2. `concept-tester` (el de la issue si se puede continuar), que revisa el bloque entero.
   3. Un comentario en la issue con `issue-spec comment`. Empieza por `<!-- Cierre -->` y lleva: la ronda, una línea `Tasks:` con las tasks de `concept-developer` y de `concept-tester` que el cierre cumple (vacía si `concept-tester` falla o deja observaciones por corregir), los ficheros de documentación cambiados, el veredicto de `concept-tester` con sus comprobaciones fallidas, sus observaciones de documentación y de redacción en dos listas, sus notas de protección de datos y los ids de las consultas legales, si los hay.
   4. Si `concept-tester` pasa sin observaciones, marca con `issue-spec tick` esas tasks.
   5. Si pasa con observaciones, de documentación o de redacción, se corrigen una sola vez, sin gastar ronda: `concept-developer`, con el encargo de observaciones, corrige las dos listas en una llamada; `concept-tester` revisa solo los ficheros y secciones que cambió esa corrección, que van en su encargo; y se publica otro comentario `<!-- Cierre -->` con ese veredicto y su línea `Tasks:`. Si pasa, marca esas tasks; las observaciones nuevas y las que quedaron sin corregir quedan anotadas. Si falla, sigue el paso 7.
   6. Si `concept-tester` trae «Consultas legales», sigue el paso «Consultas legales» con la ronda actual, pase o falle.
   7. Si falla y quedan rondas, `concept-developer` con las comprobaciones fallidas, como en el paso 5 de las rondas de código. La ronda siguiente termina en un cierre nuevo y se gasta también cuando la task es solo de documentación: así el ciclo tiene fin. Si hubo consultas legales, es la misma llamada del paso «Consultas legales», con las dos listas.
4. **Consultas legales:** Cuando el reporte de `concept-developer` o de `concept-tester` trae «Consultas legales». No gasta ronda: la ronda siguiente tiene el mismo número que sin la consulta.
   1. Un `legal-advisor` nuevo, una sola vez, con el bloque fijo del encargo (`Task: -`) y todas las consultas del reporte. Publica las respuestas en un comentario de la issue.
   2. Si devuelve huecos, pregúntalos a la persona en una tanda, cada uno con su respuesta recomendada si la hay.
   3. `concept-developer` con la ronda actual (0 si viene de la spec), las respuestas de `legal-advisor` y las de la persona. Escribe los requisitos en la spec con `(CL-NN; artículo)` y, si la ronda es 1 o más, añade la task que los recoge. Si era la ronda 9, el ciclo falla como cualquier ronda 9 con tasks pendientes.
   4. Los ids `CL-NN` no se repiten en la issue: el encargo de `concept-developer` y de `concept-tester` lleva el primer id libre, que empieza en `CL-01`.
5. **Pasa** cuando todas las tasks de preparación, implementación y verificación están marcadas, el `code-tester` de la última ronda y el `concept-tester` del último cierre pasan, y `issue-spec trace N` confirma que cada task marcada tiene rastro. Si `trace` sale con 7 y una ronda o un cierre cumplió esas tasks con veredicto de pasa, publica el comentario que falta, con `<!-- Ronda N -->` de esa ronda y su línea `Tasks:`, y repite; un `<!-- Cierre -->` solo registra un cierre que se hizo. Si alguna no se cumplió así, para y pregunta a la persona. Cambia el estado con `issue-spec state N Implementada` y sigue con el commit final.
6. **Falla** si, terminada la ronda 9 y su cierre cuando lo hay, no se cumple el paso 5. Publica en la issue un informe con cada ronda y cada cierre, sus tasks, el veredicto y las comprobaciones fallidas, y cambia el estado a Fallida. El commit final y la revisión quedan pendientes hasta que la persona confirme otra pasada.
7. **Al terminar**, pasa o falle: para lo que hayas arrancado. Si un subagente dejó un servidor o un proceso en marcha, páralo.

## 4. Herramientas y APIs Asignadas

- **Skill `help-me-to-think`:** Pensar la tarea antes de dejarla escrita.
- **Skill `check-status`:** Saber la rama, la rama base, el modo, si hay token, `gh` o `curl`, y Node, si los agentes tienen modelo (`Modelos:`), si la guardia del ciclo está activa (`Guardia:`), si hay cambios, y si la rama tiene PR abierta con `reviewDecision` e issue, antes de elegir el momento.
- **Skill `configure-models`:** Elegir el modelo de cada agente con la persona. Solo la nombras si la línea `Modelos:` lo pide; la ejecuta la persona con `/configure-models`.
- **Skill `pull-changes`:** Adelantar la rama base antes de abrir la rama de trabajo. En simple mode, además cambia a `staging`.
- **Skill `review-pr`:** Revisar el contenido de una pull request con la persona. Solo cuando la pide.
- **Skill `launch-push`:** Subir la rama de trabajo, o `staging` en simple mode, después de cada commit.
- **Skill `cycle-guard`:** La guardia del ciclo. Solo la nombras si `Guardia:` no dice «activa»; la instala la persona con `/cycle-guard --tool …`.
- **Skills `manage-issue`, `manage-branch`, `manage-empty-commit`, `commit-changes` y `manage-pr`:** Crear la issue, la rama, el commit vacío, los commits con ficheros nombrados (nunca `git add -A` ni un directorio entero) y la pull request. Las lanzas tú.
- **Skills `github-cache`, `assign-reviewers`, `assign-author`, `edit-pull-request`, `manage-draft` y `ready-pull-request`:** Resolver revisores, pedir la revisión y ajustar la pull request que ya existe.
- **Skill `close-issue`:** Cerrar o reabrir una issue cuando la persona lo pide.
- **Skill `link-pr-to-issue`:** Enlazar la pull request con la issue y dejar `Closes #N` en el cuerpo. El orquestador siempre la llama después de crear la pull request.
- **Skill `issue-spec`:** La huella de la parte de arriba, las casillas, el estado, los comentarios de ronda y de cierre y su rastro.
- **Skill `say-it-straight`:** Prosa en español en issue, spec, PR y docs del ciclo.
- **Subagente `concept-developer`:** Spec, plan, tasks y documentación. Uno por issue, continuado si la herramienta lo permite.
- **Subagente `code-developer`:** El código de la ronda. Siempre nuevo.
- **Subagente `code-tester`:** Los tests de la ronda. Siempre nuevo.
- **Subagente `concept-tester`:** Documentación y spec frente a código, al cerrar el bloque. Uno por issue, continuado si la herramienta lo permite. Solo lee.
- **Subagentes `pr-reviewer` y `pr-second-reviewer`:** Revisan una pull request con modelos distintos, cada uno por separado. Siempre nuevos. Solo leen. Solo desde la skill `review-pr`.
- **Subagente `pr-judge`:** Contrasta las dos revisiones con el código y decide el resultado. Siempre nuevo. Solo lee. Solo desde la skill `review-pr`.
- **Subagente `legal-advisor`:** Las respuestas a las consultas legales, con su fuente, en un comentario de la issue. Siempre nuevo. Es el único que usa el MCP `eur-lex`.

## 5. Manejo de Errores y Excepciones

- **Si falta un dato:** Pídelo antes de seguir. El número de issue, el título, el tipo y los revisores no se suponen.
- **Si un subagente devuelve una pregunta:** Hazla en este chat, espera la respuesta y vuelve a llamar a ese subagente con ella.
- **Si un nombre de revisor es ambiguo:** Pregúntalo con los candidatos que encontró `github-cache`. Guarda en la caché solo lo que la persona confirme.
- **Si la guardia rechaza una llamada:** Cumple lo que dice su mensaje: cierra el turno, abre un chat nuevo con «continúa #N» o pide `/compact`. No la sortees con otra orden.
- **Si un script de git o del forge falla:** Enseña su mensaje. No cambies el título, el tipo ni el mensaje del commit por tu cuenta salvo lo que el mensaje del script pida.
- **Si la spec tiene huecos:** Pregunta a la persona en una tanda, cada hueco con su respuesta recomendada si la hay. Llama a `concept-developer` con las respuestas antes de la ronda 1. Las rondas empiezan cuando la spec no tiene huecos abiertos.
- **Si `legal-advisor` devuelve huecos:** Son huecos como los de la spec: pregúntalos en una tanda y pasa las respuestas a `concept-developer` junto con las de `legal-advisor`. No sigas con la ronda siguiente con huecos abiertos.
- **Si `legal-advisor` no pudo publicar el comentario:** Comunica el error y pasa a `concept-developer` las respuestas de su reporte.
- **Si `issue-spec` sale con 3:** Alguien cambió la parte de arriba de la issue. Para, enséñale a la persona qué iba a escribirse y pregunta si el cambio sigue valiendo. Si sí, toma una huella nueva con `issue-spec top-hash` y repite el paso.
- **Si `rounds` o `trace` avisan de comentarios ignorados:** Enseña sus logins a la persona y pregunta cuáles aprueba. Con las aprobadas, repite con `--accept login1,login2` y pásalas en el encargo.
- **Si aparece un secreto:** Si un subagente encuentra una credencial en un fichero que toca, o necesita una para seguir, o `issue-spec` sale con 4, para el ciclo antes del commit y de pedir revisión. Nombra el fichero, nunca el valor, y espera a la persona.
- **Si un subagente o una skill fallan:** Comunica el error y continúa cuando se resuelva.
