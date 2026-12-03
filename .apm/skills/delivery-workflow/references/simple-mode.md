### Simple mode

Una persona sola trabaja en `staging`, una tarea cada vez, y lleva cada una a la rama por defecto con una pull request que fusiona ella. La rama por defecto es la de la línea `Rama por defecto:` de `check-status`. El modo se activa y se quita con la skill `setup-simple-mode`: si la persona lo pide, usa esa skill y no escribas `.delivery-workflow.yml` a mano. Los momentos son los de esta skill, con estas diferencias:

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
  - paso 1: `issue-spec reviews N --simple --summary`, que cuenta los hilos sin resolver y lo general posterior a la última revisión, también lo que escribió quien abrió la pull request, sin el texto: tú no lo lees, solo `concept-developer`. Si dice que no hay cambios pedidos, no nombra cuentas omitidas y el mensaje no describe ninguno, para y dilo;
  - paso 2: el encargo de `concept-developer` dice además simple mode y, si el mensaje describe cambios, los lleva con las palabras de la persona;
  - paso 5: no se piden revisiones y la task de la fase Pull request de pedirlas queda sin marcar. Pide a la persona que resuelva los hilos atendidos y di que fusiona con merge commit.
- **Guardar un trozo y otra pasada:** los commits van en `staging`. Antes del commit, comprueba que `check-status` dice esa rama; si dice otra, lanza `pull-changes` con `--simple`.
