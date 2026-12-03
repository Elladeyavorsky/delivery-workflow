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
