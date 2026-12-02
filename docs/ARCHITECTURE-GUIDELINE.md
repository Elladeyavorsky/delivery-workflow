# Arquitectura en capas

La skill `layered-architecture-guideline` fija cuatro capas (presentación, aplicación, dominio e infraestructura) más shared, las dependencias hacia dentro y los errores de dominio, con mínimos de seguridad para toda la arquitectura. Decide dónde va cada pieza y cómo se separa. Respeta la estructura que impone un framework.

La usan `concept-developer` y `code-developer`. `code-tester` y `concept-tester` siguen el plan, no la precargan.

Si falta `docs/ARCHITECTURE.md`, `concept-developer` lo crea desde la plantilla de la skill, elige la intensidad de cada módulo y la organización (petición, mapa, árbol y framework antes que la skill; con un solo dominio, solo por capa; con varios subdominios, por módulo y capa) y deja `Por decidir` el framework, la organización si nada la fija y cómo se entregan los errores de dominio. Si existe, añade las secciones de la plantilla que falten y conserva lo que ya hay; no sustituye el fichero. Escribe en el plan el mapa archivo → capa. `code-developer` coloca el código en su capa.

Cada operación se nombra por lo que hace en el negocio, no como un CRUD: hacer un pedido es `placeOrder` y cancelarlo es `cancelOrder`, no `createOrder` ni `patchOrder`. Vale para casos de uso, métodos de entidad, de repositorio y de puerto, *handlers*, rutas y clientes de API. Un verbo de CRUD solo vale con su objeto y cuando es literalmente la operación del negocio, como `createCountry` en un catálogo; `save` queda para el repositorio de un agregado. Una API HTTP tiene una ruta por operación, sin un `PATCH` genérico. `concept-developer` guarda el vocabulario de operaciones en `docs/ARCHITECTURE.md` y nombra con él las operaciones del plan.

El mapa de capas es independiente del lenguaje. Cada proyecto elige y anota en `docs/ARCHITECTURE.md` la herramienta que verifica las fronteras; los agentes la proponen según el stack.
