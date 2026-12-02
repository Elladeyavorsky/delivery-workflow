# Protección de datos

`data-protection-guideline` es un checklist del RGPD y la LOPDGDD para cada tarea.

La guía la usan `concept-developer`, `concept-tester` y `legal-advisor`. Señala posibles problemas de cada tarea con su artículo. Tanto esta guía como `/setup-compliance` son orientativas: no certifican cumplimiento.

Se activa con `/setup-constitution`, que escribe en `docs/CONSTITUTION.md` la sección `## Datos personales` desde la plantilla `assets/datos-personales.md` de la guía, con sus cuatro campos: rol en el tratamiento, interesados, categorías especiales y estado de la DPIA ([Constitución del proyecto](PROJECT-CONSTITUTION.md)). Si `docs/CONSTITUTION.md` ya existe sin la sección, la skill no la añade: copia tú la plantilla al fichero y rellena los campos. El rol lo decide la persona responsable del proyecto; ni la guía ni la skill lo deducen. Un campo vacío, o con solo el comentario de la plantilla, es un hueco y para el ciclo. Sin la sección, la guía dice en una línea que no actúa.

Con la sección:

- Si la tarea toca datos personales, la spec recoge como requisitos los ítems que aplican, con su artículo. Si el código o la documentación no los cumplen, la comprobación falla como con cualquier otro requisito. `code-tester` y `code-developer` no precargan la guía: siguen la spec.
- Lo que `concept-tester` encuentra fuera de la spec va como nota al comentario de cierre y no cambia el veredicto.
- Sin hallazgos, el reporte dice «Sin hallazgos frente al checklist vX.Y.Z (AAAA-MM-DD).».
- Una duda que el checklist no resuelve va a `legal-advisor` como consulta legal ([LEGAL-CONSULTATIONS.md](LEGAL-CONSULTATIONS.md)).

Los artículos citados viajan en la skill como copia informativa de los textos consolidados, con su fuente y su fecha. El checklist está pendiente de revisión jurídica.

## Registro local de trazas

Cuando el proyecto activa o declara el monitoreo local con Langfuse, las trazas del ciclo quedan en su equipo con una retención documentada de 30 días; `reset --drop-data` las borra de inmediato. `/setup-compliance` refleja ese registro en la señal `traceMonitoring` y lo lleva, con su fuente, a la sección «Registro local de trazas» de la DPIA y a la sección «Evaluación» de la ficha del sistema. Sin señales, deja el hueco. [docs/LANGFUSE.md](LANGFUSE.md) describe qué se guarda, el host local, la retención y los límites por herramienta, y sirve de fuente citable para esos textos.

La guía no decide si ese registro exige una evaluación de impacto ni fija su base jurídica: la persona responsable del proyecto decide. Ni la guía ni `/setup-compliance` afirman que el proyecto cumpla la ley.
