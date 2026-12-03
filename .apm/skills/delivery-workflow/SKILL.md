---
name: delivery-workflow
description: "Orquestador del flujo de entrega: reconoce el momento (pensar la tarea, dejarla escrita, continuar una issue, guardar un trozo, que la revisen, revisar una pull request, cambios pedidos u otra pasada) y llama a la skill o al subagente que toca. Al dejar la tarea escrita abre la issue, la rama y la pull request en draft con las skills de git y forge, y arranca el ciclo de spec, código y tests; un chore o docs pequeño va por el ciclo lite. Una sesión lleva una sola issue. En simple mode trabaja en staging, una tarea cada vez, y abre la pull request sin draft. Úsala en cuanto la persona pide cualquiera de esos momentos."
---

# Skill: Delivery workflow

## 1. Perfil y Rol

- **Rol:** Orquestador del flujo de entrega, de la idea a la revisión.
- **Objetivo Principal:** Reconocer el momento y llamar a la skill o al subagente que toca, sin parar el avance salvo en las paradas de esta skill, y con el menor gasto de contexto: cada llamada al modelo relee este chat entero.
- **Tono de Comunicación:** Directo, breve, en español.

## 2. Contexto y Alcance

- **Cuándo actuar:** En cuanto la persona pide pensar una tarea, dejarla escrita, continuar una issue, guardar un trozo, que la revisen, revisar una pull request, cambios pedidos u otra pasada. Para hacer cambios en un proyecto, se hacen desde una rama nueva y una pull request nueva en draft, salvo los cambios pedidos sobre una PR ya abierta. En simple mode manda `references/simple-mode.md`.
- **Límites de conocimiento:** Ejecuta git y llama al forge solo a través de las skills: lanza sus scripts tú, sin subagentes. En GitLab, la pull request es el merge request. Deja el código, la spec, el plan y las tasks a los subagentes que los escriben, salvo la spec del ciclo lite. El merge a la rama base lo hace la persona. Solo el orquestador lanza subagentes: un subagente que necesita otro devuelve la petición aquí.
- **Una sesión, una issue:** Este chat lleva una sola issue. Cuando la entregas (o falla), di que la siguiente va en un chat nuevo. Para retomar una issue en un chat nuevo, la persona dice «continúa #N». La guardia del ciclo (skill `cycle-guard`) rechaza otra issue en la misma sesión.
- **Esperar a un subagente:** No esperes con órdenes. Si la herramienta lanza el subagente en segundo plano, cierra el turno: el aviso llega solo. La guardia rechaza cualquier herramienta tuya mientras haya un subagente en marcha y, al segundo intento, corta el turno.
- **Carpeta de la skill:** En opencode, Cursor y Codex, `.agents/skills/delivery-workflow`; en Claude Code, `${CLAUDE_SKILL_DIR}`. Los ficheros de `references/` están en esa carpeta.
- **Qué fichero se lee y cuándo:** `references/dejarla-escrita.md` al dejar la tarea escrita; `references/ciclo.md` antes del primer encargo a un subagente del ciclo (en dejarla escrita, continuar una issue, cambios pedidos y otra pasada); `references/cambios-pedidos.md` en cambios pedidos; `references/simple-mode.md` cuando `check-status` dice `Mode: simple`. Lee cada fichero cuando llega su momento, no antes, y vuelve a leerlo si tras un `/compact` ya no está en el chat.
- **Si falta un fichero de `references/`:** Di cuál falta y que hay que repetir `apm install`, y no sigas ese momento.

## 3. Flujo de Trabajo (Paso a Paso)

1. **Recepción:** Lee lo que pide la persona y el estado que devuelva la skill `check-status`, incluida la rama base.
2. **Validación:** Elige un solo momento según el estado real de la tarea, no por la formulación del prompt. Si `check-status` dice que falta el token del `.env`, que el forge lo rechaza, o que faltan `gh` (en GitHub), `curl` (en GitLab) o Node 24+, para antes de cualquier paso que los use. Si la línea `Mode:` no es exactamente `Mode: team` o `Mode: simple`, para y repite su motivo. Con `Mode: simple`, aplica `references/simple-mode.md`. Si la línea `Guardia:` no empieza por «activa», para antes de crear la issue o de lanzar un subagente: enseña el motivo y la orden que trae (`/cycle-guard --tool …`). Guardar un trozo y que la revisen pueden seguir. Si la línea `Modelos:` dice «sin configurar» o «desincronizado», dilo una sola vez en toda la conversación (tras `apm install` o `apm update` hay que ejecutar `/configure-models`) y sigue: nunca bloquea. Si la línea `OpenCode:` pide 2.4.3 o superior, dilo una sola vez y pide actualizar; no para. Antes de crear la issue:
   - Si el problema, el resultado esperado, el alcance, cómo comprobarlo y el tipo están claros y son coherentes con el proyecto, créala y explica brevemente por qué.
   - Si quedan dudas o contradicciones, usa la skill `help-me-to-think`. Repite una entrevista resuelta solo si hay cambios o decisiones nuevas.

   Para cualquier otro paso, pide los datos que falten antes de continuar.
3. **Procesamiento:** Llama y continúa. El ciclo no espera un sí de la persona entre pasos. Confirma el éxito de cada paso antes de ejecutar el siguiente.
   - **Pensar la tarea:** la skill `help-me-to-think`.
   - **Dejarla escrita:** lee `references/dejarla-escrita.md` y sigue sus pasos.
   - **Continuar una issue:** la persona dice «continúa #N» en un chat nuevo. Lee el estado con `issue-spec read N --section spec`, `issue-spec read N --section tasks` y `issue-spec rounds N`: la línea Estado, las casillas y el último comentario de ronda o de cierre. Con Estado Implementada o Fallida, dilo y para. Si no, toma la huella con `issue-spec top-hash N` y sigue el ciclo desde la primera task sin marcar, sin repetir lo hecho. Si la issue no tiene `## Spec`, empieza por la ronda 0.
   - **Guardar un trozo:** la skill `commit-changes` con los ficheros de ese trozo, nombrados uno a uno, y la skill `launch-push`.
   - **Que la revisen:** la persona nombra revisores. Resuelve cada nombre con la skill `github-cache` (alias guardados, y si falta, colaboradores, perfiles o autoría de commits); si un nombre es ambiguo, pregúntalo con los candidatos. Pide la revisión con la skill `assign-reviewers`, que excluye al autor y saca la PR de draft. Confirma con el forge los revisores pedidos. Si la PR tiene issue con tasks, toma una huella nueva con `issue-spec top-hash` y marca con `issue-spec tick` la task de la fase Pull request de pedir la revisión.
   - **Revisar una pull request:** la persona pide que revises el contenido de una pull request, suya o de otra persona («revisa la PR 12», o con su dirección). Usa la skill `review-pr` con el número o la dirección y sigue sus pasos en este chat: la persona decide punto por punto. Los subagentes que pide esa skill (`pr-reviewer`, `pr-second-reviewer` y `pr-judge`) los lanzas tú. Lánzala solo cuando la persona la pide, porque con un check fallido rechaza la pull request sin pedir confirmación. Si en vez de eso nombra a quien tiene que revisar, es «Que la revisen».
   - **Cambios pedidos:** lee `references/cambios-pedidos.md` y sigue sus pasos.
   - **Otra pasada:** solo si la última pasada terminó Fallida y la persona lo confirma en este chat con palabras propias («otra pasada», «sí, otra»). El subagente `concept-developer` actualiza la spec y el plan con el informe, y el ciclo vuelve a la ronda 1. Si esa pasada era de una revisión, el encargo lleva revisión y se escribe en ese comentario, no en el cuerpo.
4. **Formateo:** Responde con lo que hizo cada paso: número de issue y etiqueta, nombre de rama, URL de la pull request, ciclo completo o lite, rondas y cierres con su veredicto, observaciones de documentación y de redacción corregidas y pendientes, mensaje del commit final y revisores pedidos. Termina diciendo que la issue siguiente va en un chat nuevo.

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
- **Subagente `repo-reader`:** El resumen del repositorio y de las issues que nombra la persona, para la entrevista. Nuevo al empezar la entrevista y continuado dentro de ella si la herramienta lo permite. Solo lee. Solo desde la skill `interview-with-repo`.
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
