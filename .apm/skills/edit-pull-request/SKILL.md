---
name: edit-pull-request
description: "Edita el título o el cuerpo de una pull request que ya existe, conservando la línea Closes #N. La usa el orquestador cuando hay que cambiarlos."
---

### Herramienta: EDIT_PULL_REQUEST

- **Descripción**: Úsala para cambiar el título o el cuerpo de una pull request que ya existe. Para crearla, usa `manage-pr`. Para enlazar la issue, usa `link-pr-to-issue`.
- **Forge**: Antes de llamar, `node "<carpeta de esta skill>/scripts/gitlab.mjs" forge` escribe `github` o `gitlab`. Con `github`, usa los comandos de esta skill con `gh.sh`. Con `gitlab`, los de «En GitLab».
- **GitHub**: `bash "<carpeta de esta skill>/scripts/gh.sh" ARGUMENTOS`, desde la raíz del repositorio git. Lanza `gh` con el `GITHUB_TOKEN` del `.env` del proyecto. Usa siempre este script: así la acción queda a nombre de la cuenta del token.
- **Título**: `bash "<carpeta de esta skill>/scripts/apply-title.sh" N "[TITULO]"`. `apply-title.sh PR_NUMBER TITLE`. El script aplica `gh pr edit N --title T`. **Fallback REST:** si sale distinto de 0 y `stderr` contiene `projectCards` o `Projects (classic)`, `gh api -X PATCH repos/{owner}/{repo}/pulls/N -f title=T`. Si sale distinto de 0 sin ese patrón, propagar. `{owner}`/`{repo}` placeholders de `gh api`. **Read-back** `gh pr view N --json title,body`, no solo código de salida. No se cambia `assign-*`, `manage-draft`, `gh pr create`. `gh` sigue siendo obligatorio; sin requisito de versión mínima. GitLab sin cambios (abajo).
- **Cuerpo**: Antes de cambiarlo, léelo con `bash "<carpeta de esta skill>/scripts/gh.sh" pr view N --json body --jq .body` y escribe el cuerpo nuevo en un fichero temporal. Luego aplica el **mismo mecanismo** que `link-pr-to-issue` (`gh pr edit` + fallback REST + read-back; script `pr-edit-body.sh`, `bash "<carpeta de esta skill>/scripts/pr-edit-body.sh" PR_NUMBER BODY_FILE [CLOSES_N]`, o `gh.sh pr edit N --body-file "[FICHERO]"`). `pr-edit-body.sh PR_NUMBER BODY_FILE [CLOSES_N]`, idéntico en `link-pr-to-issue` y `edit-pull-request`. **Intento 1** `gh pr edit N --body-file F`; **fallback REST** si sale distinto de 0 y `stderr` contiene `projectCards` o `Projects (classic)`: `gh api -X PATCH repos/{owner}/{repo}/pulls/N -f body=<contenido>`; sin ese patrón propagar. **Read-back** `gh pr view N --json title,body`, no solo código de salida. `edit-pull-request` aplica su propio read-back y **no** exige `Closes #N`; `Closes #N`, si está, se conserva; `Closes #` sin número permitido antes de `link-pr-to-issue`. No se cambia `assign-*`/`manage-draft`. GitLab sin cambios.

La carpeta de esta skill es la que contiene este `SKILL.md`: en opencode, Cursor y Codex, `.agents/skills/edit-pull-request`; en Claude Code, `${CLAUDE_SKILL_DIR}`.

#### En GitLab

Abajo, `gitlab.mjs` es `node "<carpeta de esta skill>/scripts/gitlab.mjs"`, desde la raíz del repositorio git. Usa el `GITLAB_TOKEN` del `.env` del proyecto. La pull request es el merge request.

- **Título**: `gitlab.mjs mr edit N --title "[TITULO]"`. El comando conserva el estado draft.
- **Cuerpo**: Léelo en el campo `body` de `gitlab.mjs mr view N`, escribe el cuerpo nuevo en un fichero temporal y guárdalo con `gitlab.mjs mr edit N --body-file "[FICHERO]"`.
- **Confirmar**: `gitlab.mjs mr view N` escribe el título sin el prefijo de draft.

#### Especificación de Argumentos

1. **Pull request** _(Obligatorio)_: El número o la URL de la pull request de la rama actual, o la que indique el encargo.
2. **Título** _(Opcional)_: El título nuevo, en el mismo idioma que el título de la issue.
3. **Cuerpo** _(Opcional)_: Ruta de un fichero temporal con el cuerpo completo, en español.

#### Reglas de Invocación Críticas

- **Closes #N**: El cuerpo nuevo conserva la línea `Closes #N` de la sección Issue. Si el cuerpo que llega pierde esa línea, repónla antes de guardarlo. Si el encargo no trae el número de la issue, pídelo al orquestador. **`Closes #` sin número sigue permitido antes de `link-pr-to-issue`:** no se exige `Closes #N` para guardar; read-back verifica lo guardado; `link-pr-to-issue` rellena `Closes #N`. `Closes #N`, si está, no se pierde.
- **Solo lo pedido**: Cambia solo el título o el cuerpo que indica el encargo. El borrador, la asignación y las revisiones no se tocan aquí.
- **Procesamiento de respuestas (read-back verify)**: Confirma el título o el cuerpo guardados leyéndolos de nuevo: en GitHub, `bash "<carpeta de esta skill>/scripts/gh.sh" pr view N --json title,body`. No se da por aplicado solo por el código de salida. `gh pr view` no pasa por `gh pr edit`. Si falla, comunica el error y deja el cambio pendiente.
