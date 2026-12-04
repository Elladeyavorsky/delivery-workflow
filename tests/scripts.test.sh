#!/usr/bin/env bash
# Prueba los scripts del paquete contra un remoto falso y un gh falso.
# Uso: bash tests/scripts.test.sh

set -uo pipefail

package=$(cd "$(dirname "$0")/.." && pwd)
agent_count=$(ls "${package}"/.apm/agents/*.agent.md | wc -l | tr -d ' ')
skills="${package}/.apm/skills"
work=$(mktemp -d "${TMPDIR:-/tmp}/scripts-test.XXXXXX") || exit 1
trap 'rm -rf "$work"' EXIT
failures=0

check() {
  local name=$1
  shift
  if "$@" >/dev/null 2>&1; then
    echo "ok    ${name}"
  else
    echo "FALLA ${name}"
    failures=$((failures + 1))
  fi
}

# gh falso: anota cada llamada y responde lo justo.
mkdir -p "${work}/bin"
cat >"${work}/bin/gh" <<'GH'
#!/usr/bin/env bash
echo "$*" >>"$FAKE_GH_LOG"
echo "${GH_TOKEN:-}" >"$FAKE_GH_TOKEN"
case "$1 $2" in
  "label list") [[ -n "${FAKE_GH_LABELS:-}" ]] && echo "$FAKE_GH_LABELS"; exit 0 ;;
  "label create") [[ "${FAKE_GH_LABEL_DENIED:-}" == 1 ]] && exit 1; exit 0 ;;
  "pr list") [[ "${FAKE_GH_PR_FAIL:-}" == 1 ]] && exit 1; [[ -n "${FAKE_GH_PR_URL:-}" ]] && echo "$FAKE_GH_PR_URL"; exit 0 ;;
  "pr view") echo '{"number":9,"reviewDecision":"CHANGES_REQUESTED","body":"Closes #1"}'; exit 0 ;;
  "issue create") echo "https://github.com/owner/repo/issues/7"; exit 0 ;;
  "issue view") echo '{"body":"hola"}'; exit 0 ;;
  "pr create") echo "https://github.com/owner/repo/pull/9"; exit 0 ;;
  "api user") [[ -n "${FAKE_GH_USER_ERROR:-}" ]] && { echo "$FAKE_GH_USER_ERROR" >&2; exit 1; }; [[ "$*" == *--include* ]] && printf 'HTTP/2.0 200 OK\netag: "u"\n\n{"login":"ada"}\n' || echo ada; exit 0 ;;
  "api repos/owner/repo/collaborators?per_page=100&page=1") printf 'HTTP/2.0 200 OK\netag: "c"\n\n[{"login":"ada"}]\n'; exit 0 ;;
esac
exit 0
GH
chmod +x "${work}/bin/gh"
export PATH="${work}/bin:${PATH}"
export FAKE_GH_LOG="${work}/gh.log"
export FAKE_GH_TOKEN="${work}/gh.token"
unset GIT_WORKFLOW_BASE

git init -q --bare -b main "${work}/origin.git"
git clone -q "${work}/origin.git" "${work}/repo" 2>/dev/null
cd "${work}/repo"
git config user.email test@example.com
git config user.name Test
echo .env >.gitignore
git add .gitignore
git commit -q -m init
echo "GITHUB_TOKEN=token-del-env" >.env
git push -q origin HEAD:main HEAD:staging
git fetch -q origin

# gh.sh: gh con el token del .env, no con el del entorno ni con la sesión de gh.
ghsh="${skills}/manage-issue/scripts/gh.sh"
check "gh.sh lanza gh" env GH_TOKEN=token-de-la-sesion GITHUB_TOKEN=token-de-la-sesion bash "$ghsh" repo view
check "gh.sh pasa el token del .env" test "$(cat "$FAKE_GH_TOKEN")" = token-del-env
printf '# comentario\nexport GITHUB_TOKEN = "token con comillas"\r\n' >.env
check "gh.sh rechaza un token con espacios" bash -c "! bash '$ghsh' repo view 2>/dev/null"
printf '# comentario\nexport GITHUB_TOKEN="token-entre-comillas"\r\n' >.env
bash "$ghsh" repo view >/dev/null 2>&1
check "gh.sh quita export, comillas y retorno de carro" test "$(cat "$FAKE_GH_TOKEN")" = token-entre-comillas
mv .env env.bak
: >"$FAKE_GH_LOG"
check "sin .env, gh.sh falla" bash -c "! bash '$ghsh' repo view 2>/dev/null"
check "sin .env, no se llama a gh" test ! -s "$FAKE_GH_LOG"
check "sin .env, ensure-label sale con 3" bash -c "bash '${skills}/manage-issue/scripts/ensure-label.sh' feat 2>/dev/null; test \$? -eq 3"
mv env.bak .env
git rm -q --cached .gitignore && mv .gitignore gitignore.bak
check "con el .env fuera de .gitignore, gh.sh falla" bash -c "! bash '$ghsh' repo view 2>/dev/null"
mv gitignore.bak .gitignore && git add .gitignore
printf 'GITHUB_TOKEN=token-con-comentario  # mi token\n' >.env
bash "$ghsh" repo view >/dev/null 2>&1
check "gh.sh quita un comentario detrás del token" test "$(cat "$FAKE_GH_TOKEN")" = token-con-comentario
printf 'GITHUB_TOKEN="token-entre-comillas" # mi token\n' >.env
bash "$ghsh" repo view >/dev/null 2>&1
check "gh.sh quita un comentario detrás de las comillas" test "$(cat "$FAKE_GH_TOKEN")" = token-entre-comillas
echo "GITHUB_TOKEN=token-del-env" >.env
check "gh.sh deja el token para GitHub Enterprise" test "$(bash -c "source '$ghsh'; load_github_token; echo \$GH_ENTERPRISE_TOKEN")" = token-del-env
git worktree add -q "${work}/worktree" -b worktree-test 2>/dev/null
check "en un worktree, gh.sh usa el .env de la copia principal" bash -c "cd '${work}/worktree' && bash '$ghsh' repo view"
check "en un worktree, el token es el del .env" test "$(cat "$FAKE_GH_TOKEN")" = token-del-env
git worktree remove --force "${work}/worktree"
git branch -q -D worktree-test
for copy in "${skills}"/*/scripts/gh.sh; do
  check "gh.sh es igual en $(basename "$(dirname "$(dirname "$copy")")")" cmp -s "$ghsh" "$copy"
done

# manage-branch: siete tipos, knowledge incluido; los demás se rechazan.
check "manage-branch acepta knowledge" "${skills}/manage-branch/scripts/manage-branch.sh" 5 knowledge add-notes
check "la rama sale de staging sin seguirla" test -z "$(git config branch.5-knowledge-add-notes.merge)"
check "manage-branch rechaza un tipo mal escrito" bash -c "! '${skills}/manage-branch/scripts/manage-branch.sh' 6 feta x 2>/dev/null"

# manage-empty-commit: abre la rama y se niega en la rama base.
check "manage-empty-commit en la rama de trabajo" "${skills}/manage-empty-commit/scripts/manage-empty-commit.sh" 5
check "el commit vacío es chore: open #5" test "$(git log -1 --format=%s)" = "chore: open #5"
git switch -q -c staging origin/staging 2>/dev/null
check "manage-empty-commit se niega en staging" bash -c "! '${skills}/manage-empty-commit/scripts/manage-empty-commit.sh' 5 2>/dev/null"
git switch -q 5-knowledge-add-notes

# ensure-label: existe, se crea, o no hay permiso (2), o el tipo no vale (1).
label="${skills}/manage-issue/scripts/ensure-label.sh"
FAKE_GH_LABELS=feat check "ensure-label con la etiqueta ya creada" "$label" feat
check "ensure-label crea la que falta" "$label" knowledge
check "ensure-label creó knowledge" grep -q "label create knowledge" "$FAKE_GH_LOG"
FAKE_GH_LABELS=Knowledge FAKE_GH_LABEL_DENIED=1 check "ensure-label acepta la etiqueta con otras mayúsculas" "$label" knowledge
FAKE_GH_LABEL_DENIED=1 "$label" fix >/dev/null 2>&1
check "ensure-label sin permiso sale con 2" test $? -eq 2
"$label" feta >/dev/null 2>&1
check "ensure-label rechaza un tipo mal escrito" test $? -eq 1
check "ensure-label es igual en manage-issue y manage-pr" cmp -s "$label" "${skills}/manage-pr/scripts/ensure-label.sh"

# check-commit: el mensaje se comprueba antes de crear el commit.
commit_check="${skills}/commit-changes/scripts/check-commit.sh"
check "check-commit acepta un commit con desglose" bash "$commit_check" $'perf(web): memoize the formatters\n\nRefs #50'
check "check-commit rechaza un mensaje sin tipo" bash -c "! bash '$commit_check' 'Update files.' 2>/dev/null"
check "check-commit exige BREAKING CHANGE con !" bash -c "! bash '$commit_check' 'feat!: drop the flag' 2>/dev/null"
check "check-commit acepta ! con su pie" bash "$commit_check" $'feat!: drop the flag\n\nBREAKING CHANGE: the flag is gone'
check "check-commit une las líneas del asunto como git" bash -c "! bash '$commit_check' \$'fix: keep the total\\nand more.' 2>/dev/null"
commit_repo=$(mktemp -d)
git -C "$commit_repo" init -q
git -C "$commit_repo" config user.name Test
git -C "$commit_repo" config user.email test@example.com
git -C "$commit_repo" config commit.gpgsign false
git -C "$commit_repo" config core.hooksPath /dev/null
git -C "$commit_repo" commit -q --allow-empty -m "chore: start"
echo uno >"$commit_repo/uno.txt"
check "commit-changes no crea un commit con un mensaje mal formado" bash -c "cd '$commit_repo' && ! bash '${skills}/commit-changes/scripts/commit-changes.sh' 'Update files.' uno.txt >/dev/null 2>&1 && [[ \$(git rev-list --count HEAD) == 1 ]] && git diff --cached --quiet"
check "commit-changes crea el commit con un mensaje válido" bash -c "cd '$commit_repo' && bash '${skills}/commit-changes/scripts/commit-changes.sh' 'ci: add the file' uno.txt >/dev/null && [[ \$(git log -1 --format=%s) == 'ci: add the file' ]]"
rm -rf "$commit_repo"

# check-title: inglés con verbo delante, sin tipo, sin número y con menos de 72 caracteres.
title="${skills}/manage-issue/scripts/check-title.sh"
check "check-title acepta un título bien formado" bash "$title" "Add a delivery-workflow test note"
check "check-title rechaza el tipo delante" bash -c "! bash '$title' 'docs: add a test note' 2>/dev/null"
check "check-title rechaza el tipo con ámbito delante" bash -c "! bash '$title' 'feat(login): add the form' 2>/dev/null"
check "check-title rechaza el número de la issue" bash -c "! bash '$title' 'Add the note for #50' 2>/dev/null"
check "check-title rechaza la minúscula inicial" bash -c "! bash '$title' 'add a test note' 2>/dev/null"
check "check-title rechaza el punto final" bash -c "! bash '$title' 'Add a test note.' 2>/dev/null"
check "check-title rechaza 72 caracteres o más" bash -c "! bash '$title' 'Add $(printf 'x%.0s' {1..68})' 2>/dev/null"
check "check-title rechaza acentos y eñes" bash -c "! bash '$title' 'Añadir nota de prueba' 2>/dev/null"
check "check-title rechaza un salto de línea" bash -c "! bash '$title' \$'Add a note\\nSecond line' 2>/dev/null"
check "check-title rechaza el tipo con barra delante" bash -c "bash '$title' 'docs/ui: add a note' 2>&1 | grep -q 'no lleva el tipo'"
check "check-title rechaza el tipo con espacio antes de los dos puntos" bash -c "bash '$title' 'docs : add a note' 2>&1 | grep -q 'no lleva el tipo'"
check "check-title rechaza el tipo en mayúsculas" bash -c "bash '$title' 'Docs(ui)!: add a note' 2>&1 | grep -q 'no lleva el tipo'"
check "check-title acepta dos puntos que no son un tipo" bash "$title" "Note: update the readme"
check "check-title acepta una palabra que empieza como un tipo" bash "$title" "Fixtures: add the login cases"
check "check-title cuenta igual en cualquier locale" bash -c "LC_ALL=en_US.UTF-8 bash '$title' 'Add $(printf 'x%.0s' {1..67})' && ! LC_ALL=en_US.UTF-8 bash '$title' 'Add $(printf 'x%.0s' {1..68})' 2>/dev/null"
check "check-title es igual en manage-issue y manage-pr" cmp -s "$title" "${skills}/manage-pr/scripts/check-title.sh"

# manage-pr: base detectada, draft, asignada y con etiqueta.
echo "cuerpo" >"${work}/body.md"
: >"$FAKE_GH_LOG"
check "manage-pr abre la PR" "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "Add notes" "${work}/body.md" knowledge
check "la PR va contra staging, en draft, asignada y con etiqueta" grep -q -- "pr create --base staging --head 5-knowledge-add-notes --title Add notes --body-file ${work}/body.md --draft --assignee @me --label knowledge" "$FAKE_GH_LOG"
: >"$FAKE_GH_LOG"
FAKE_GH_LABEL_DENIED=1 "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "Add notes" "${work}/body.md" fix >/dev/null 2>&1
check "sin permiso de etiquetas, la PR sale sin etiqueta" bash -c "grep -q 'pr create' '$FAKE_GH_LOG' && ! grep -q -- '--label' <(grep 'pr create' '$FAKE_GH_LOG')"
: >"$FAKE_GH_LOG"
check "manage-pr no abre la PR con el tipo en el título" bash -c "
  out=\$("${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes 'docs: add notes' '${work}/body.md' knowledge 2>&1)
  [[ \$? -ne 0 && \$out == *'no lleva el tipo'* ]] && ! grep -q 'pr create' '$FAKE_GH_LOG'"
: >"$FAKE_GH_LOG"
existing=$(FAKE_GH_PR_URL=https://github.com/owner/repo/pull/3 "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "docs: añadir notas" "${work}/body.md" knowledge 2>&1)
check "con la PR ya abierta, manage-pr devuelve su URL sin mirar el título" grep -q "ya existía: https://github.com/owner/repo/pull/3" <<<"$existing"
printf 'Closes #\n\nComo pide la issue #12.\n' >"${work}/body-con-numero.md"
check "con la PR ya abierta, manage-pr tampoco mira el cuerpo" bash -c "FAKE_GH_PR_URL=https://github.com/owner/repo/pull/3 "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes 'Add notes' '${work}/body-con-numero.md' knowledge | grep -q 'ya existía'"
check "con la PR ya abierta, no se crea otra" bash -c "! grep -q 'pr create' '$FAKE_GH_LOG'"

: >"$FAKE_GH_LOG"
check "manage-pr rechaza un cuerpo que nombra la issue" bash -c "
  out=\$("${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes 'Add notes' '${work}/body-con-numero.md' knowledge 2>&1)
  [[ \$? -ne 0 && \$out == *'no nombra la issue'* ]] && ! grep -q 'pr create' '$FAKE_GH_LOG'"
# Hallazgo A (RF-21..RF-27): `#N` fuera de `Closes #`/`Closes #N` rechazado; error nombra fichero+línea; no `gh pr create`.
printf '## Por qué\n\nCambio.\n\n## Cómo probarlo\n\nok\n' >"${work}/body-limpio.md"
printf '## Issue\n\nCloses #\n\nEl detalle está en la issue #12.\n' >"${work}/body-issue-num.md"
: >"$FAKE_GH_LOG"
check "manage-pr Hallazgo A rechaza #N fuera de Closes #/Closes #N" bash -c "
  out=\$("${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes 'Add notes' '${work}/body-issue-num.md' knowledge 2>&1)
  [[ \$? -ne 0 ]] && [[ \$out == *'${work}/body-issue-num.md'* ]] && [[ \$out == *':5'* || \$out == *'línea 5'* ]] && ! grep -q 'pr create' '$FAKE_GH_LOG'"
# `Closes #` sin número permitido.
printf '## Por qué\n\nCambio.\n\nCloses #\n' >"${work}/body-closes-vacio.md"
check "manage-pr acepta Closes # sin número" "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "Add notes" "${work}/body-closes-vacio.md" knowledge
# `Closes #N` aceptado y conserva número.
printf '## Por qué\n\nCambio.\n\nCloses #77\n' >"${work}/body-closes-num.md"
check "manage-pr acepta Closes #N" "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "Add notes" "${work}/body-closes-num.md" knowledge
check "manage-pr Closes #N conserva número" grep -qF "Closes #77" "${work}/body-closes-num.md"
GIT_WORKFLOW_BASE=main "${skills}/manage-pr/scripts/manage-pr.sh" 5-knowledge-add-notes "Add notes" "${work}/body.md" feat >/dev/null 2>&1
check "GIT_WORKFLOW_BASE cambia la base" grep -q -- "pr create --base main" "$FAKE_GH_LOG"

# manage-issue: comprueba el título antes de llamar a gh, con etiqueta y asignada.
: >"$FAKE_GH_LOG"
check "manage-issue crea la issue" "${skills}/manage-issue/scripts/manage-issue.sh" "Add notes" "${work}/body.md" knowledge
check "la issue va asignada y con etiqueta" grep -q -- "issue create --title Add notes --body-file ${work}/body.md --assignee @me --label knowledge" "$FAKE_GH_LOG"
: >"$FAKE_GH_LOG"
check "manage-issue no crea la issue con el tipo en el título" bash -c "
  out=\$('${skills}/manage-issue/scripts/manage-issue.sh' 'docs: add notes' '${work}/body.md' knowledge 2>&1)
  [[ \$? -ne 0 && \$out == *'no lleva el tipo'* ]] && test ! -s '$FAKE_GH_LOG'"
: >"$FAKE_GH_LOG"
FAKE_GH_LABEL_DENIED=1 "${skills}/manage-issue/scripts/manage-issue.sh" "Add notes" "${work}/body.md" fix >/dev/null 2>&1
check "sin permiso de etiquetas, la issue sale sin etiqueta" bash -c "grep -q 'issue create' '$FAKE_GH_LOG' && ! grep -q -- '--label' <(grep 'issue create' '$FAKE_GH_LOG')"

# github-cache: el fichero vive en .git/ y no aparece como cambio.
node "${skills}/github-cache/scripts/github-cache.mjs" directory owner/repo >/dev/null
check "la caché se guarda en .git/" test -f .git/.git-workflow-cache.json
check "la caché no se guarda en la raíz" test ! -e .git-workflow-cache.json
check "la caché usa el token del .env" test "$(cat "$FAKE_GH_TOKEN")" = token-del-env
check "git no ve la caché" test -z "$(git status --porcelain)"

# issue-spec: lee la issue con el token del .env.
check "issue-spec lee la issue" test "$(node "${skills}/issue-spec/scripts/issue-spec.mjs" read 1)" = hola
check "issue-spec usa el token del .env" test "$(cat "$FAKE_GH_TOKEN")" = token-del-env
check "ISSUE_SPEC_GH no salta gh.sh" test "$(ISSUE_SPEC_GH=/usr/bin/false node "${skills}/issue-spec/scripts/issue-spec.mjs" read 1)" = hola

# check-status: informa del token del .env, de su cuenta y de Node.
status=$("${skills}/check-status/scripts/check-status.sh")
check "check-status lee el token del .env" grep -q "^Token de GitHub: GITHUB_TOKEN en .env" <<<"$status"
check "check-status dice la cuenta del token" grep -q "^GitHub CLI: cuenta ada" <<<"$status"
check "check-status informa de Node" grep -q "^Node:" <<<"$status"
check "check-status informa de la pull request" grep -q "^Pull request: #9 CHANGES_REQUESTED issue #1" <<<"$status"

# check-status: distingue la red bloqueada del token rechazado.
for rejected in 'gh: Bad credentials (HTTP 401)' 'HTTP 401: Bad credentials (https://api.github.com/user)'; do
  status=$(FAKE_GH_USER_ERROR="$rejected" "${skills}/check-status/scripts/check-status.sh")
  check "check-status con Bad credentials dice que GitHub rechaza el token del .env (${rejected:0:12})" grep -q "^GitHub CLI: GitHub rechaza el token del .env (GITHUB_TOKEN" <<<"$status"
done
# Requires authentication no es un rechazo del token: se repite el error sin inventar la causa.
status=$(FAKE_GH_USER_ERROR='HTTP 401: Requires authentication' "${skills}/check-status/scripts/check-status.sh")
check "check-status con Requires authentication repite el error" grep -qx "GitHub CLI: no se pudo comprobar la cuenta: HTTP 401: Requires authentication" <<<"$status"
check "check-status con Requires authentication no culpa al token del .env" bash -c '! grep -q "rechaza el token" <<<"$1"' _ "$status"
check "check-status con Requires authentication no pide otro token" bash -c '! grep -q "Crea otro" <<<"$1"' _ "$status"
for network_error in 'error connecting to api.github.com' 'Post "https://api.github.com/graphql": proxyconnect tcp: dial tcp 127.0.0.1:9: connect: connection refused'; do
  status=$(FAKE_GH_USER_ERROR="$network_error" "${skills}/check-status/scripts/check-status.sh")
  check "check-status sin red dice que la red está bloqueada (${network_error:0:20})" grep -q "^GitHub CLI: la red está bloqueada" <<<"$status"
  check "check-status sin red no pide otro token (${network_error:0:20})" bash -c '! grep -q "Crea otro" <<<"$1"' _ "$status"
done
status=$(FAKE_GH_USER_ERROR='algo inesperado' "${skills}/check-status/scripts/check-status.sh")
check "check-status con otro error lo repite" grep -qx "GitHub CLI: no se pudo comprobar la cuenta: algo inesperado" <<<"$status"

# mktemp: los tres scripts crean sus temporales bajo TMPDIR, con su nombre.
mkdir -p "${work}/mktemp-shim" "${work}/tmpdir"
cat >"${work}/mktemp-shim/mktemp" <<MKTEMP
#!/usr/bin/env bash
echo "\$*" >>"${work}/mktemp.log"
exec $(command -v mktemp) "\$@"
MKTEMP
chmod +x "${work}/mktemp-shim/mktemp"
: >"${work}/mktemp.log"
mkdir -p "${work}/fake-opencode-mktemp"
cat >"${work}/fake-opencode-mktemp/opencode" <<'OC'
#!/usr/bin/env bash
[[ "$1" == --version ]] && echo "2.4.3" && exit 0
exit 1
OC
chmod +x "${work}/fake-opencode-mktemp/opencode"
PATH="${work}/fake-opencode-mktemp:${work}/mktemp-shim:${PATH}" TMPDIR="${work}/tmpdir" "${skills}/check-status/scripts/check-status.sh" >/dev/null 2>&1
git switch -q -c 8-feat-temp-files 2>/dev/null
PATH="${work}/fake-opencode-mktemp:${work}/mktemp-shim:${PATH}" TMPDIR="${work}/tmpdir" "${skills}/manage-empty-commit/scripts/manage-empty-commit.sh" 8 >/dev/null 2>&1
echo temporal >temporal.txt
PATH="${work}/fake-opencode-mktemp:${work}/mktemp-shim:${PATH}" TMPDIR="${work}/tmpdir" bash "${skills}/commit-changes/scripts/commit-changes.sh" 'test: add a temporal file' temporal.txt >/dev/null 2>&1
for script in check-status manage-empty-commit commit-changes; do
  check "${script} usa mktemp con plantilla bajo TMPDIR" grep -qx "${work}/tmpdir/${script}.XXXXXX" "${work}/mktemp.log"
done
check "mktemp siempre recibe una plantilla" bash -c '! grep -qvE "/(check-status|manage-empty-commit|commit-changes)\.XXXXXX$" "$1"' _ "${work}/mktemp.log"
check "los temporales se borran al terminar" test -z "$(ls -A "${work}/tmpdir")"
git switch -q 5-knowledge-add-notes

# check-status: pide Node 24. El node falso solo responde la versión.
mkdir -p "${work}/fake-node"
cat >"${work}/fake-node/node" <<'NODE'
#!/usr/bin/env bash
[[ "$1" == -p ]] && echo "$FAKE_NODE_VERSION" && exit 0
exit 1
NODE
chmod +x "${work}/fake-node/node"
status=$(PATH="${work}/fake-node:${PATH}" FAKE_NODE_VERSION=23.7.0 "${skills}/check-status/scripts/check-status.sh")
check "check-status pide Node 24 con una versión anterior" grep -qx "Node: 23.7.0. Hace falta Node 24 o superior." <<<"$status"
status=$(PATH="${work}/fake-node:${PATH}" FAKE_NODE_VERSION=24.0.0 "${skills}/check-status/scripts/check-status.sh")
check "check-status acepta Node 24" grep -qx "Node: 24.0.0" <<<"$status"
# check-status: pide OpenCode 2.4.3 o superior. El opencode falso solo responde la versión.
mkdir -p "${work}/fake-opencode"
cat >"${work}/fake-opencode/opencode" <<'OPENCODE'
#!/usr/bin/env bash
[[ "$1" == --version ]] && echo "$FAKE_OPENCODE_VERSION" && exit 0
exit 1
OPENCODE
chmod +x "${work}/fake-opencode/opencode"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=2.4.3 "${skills}/check-status/scripts/check-status.sh")
check "check-status acepta OpenCode 2.4.3" grep -qx "OpenCode: 2.4.3" <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=2.5.0 "${skills}/check-status/scripts/check-status.sh")
check "check-status acepta OpenCode 2.5.0" grep -qx "OpenCode: 2.5.0" <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=2.4.2 "${skills}/check-status/scripts/check-status.sh")
check "check-status pide OpenCode 2.4.3 con una versión anterior" grep -qx "OpenCode: 2.4.2. Hace falta OpenCode 2.4.3 o superior." <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=2.4.10 "${skills}/check-status/scripts/check-status.sh")
check "check-status acepta OpenCode 2.4.10" grep -qx "OpenCode: 2.4.10" <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=3.0.0 "${skills}/check-status/scripts/check-status.sh")
check "check-status acepta OpenCode 3.0.0" grep -qx "OpenCode: 3.0.0" <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=1.99.99 "${skills}/check-status/scripts/check-status.sh")
check "check-status pide OpenCode 2.4.3 con 1.99.99" grep -qx "OpenCode: 1.99.99. Hace falta OpenCode 2.4.3 o superior." <<<"$status"
status=$(PATH="${work}/fake-opencode:${PATH}" FAKE_OPENCODE_VERSION=unknown "${skills}/check-status/scripts/check-status.sh")
check "check-status pide OpenCode 2.4.3 si no lee la versión" grep -qx "OpenCode: no se pudo leer la versión. Hace falta OpenCode 2.4.3 o superior." <<<"$status"
mkdir -p "${work}/fake-opencode-fail"
cat >"${work}/fake-opencode-fail/opencode" <<'OPENCODE'
#!/usr/bin/env bash
[[ "$1" == --version ]] && echo "2.4.3" && exit 1
exit 1
OPENCODE
chmod +x "${work}/fake-opencode-fail/opencode"
status=$(PATH="${work}/fake-opencode-fail:${PATH}" "${skills}/check-status/scripts/check-status.sh")
check "check-status no confía en OpenCode si --version falla" grep -qx "OpenCode: no se pudo leer la versión. Hace falta OpenCode 2.4.3 o superior." <<<"$status"
# Un PATH solo con lo que el script necesita: así no depende de dónde esté instalado node.
mkdir -p "${work}/no-node"
for tool in basename bash cat dirname env git grep mktemp rm sed tail; do
  ln -s "$(command -v "$tool")" "${work}/no-node/${tool}"
done
status=$(PATH="${work}/bin:${work}/no-node" "${skills}/check-status/scripts/check-status.sh" 2>&1)
check "check-status sin Node lo dice" grep -qx "Node: no instalado. Hace falta Node 24 o superior." <<<"$status"
check "check-status sin OpenCode no escribe la línea" bash -c '! grep -q "^OpenCode:" <<< "$1"' _ "$status"
check "check-status sin Node dice que no comprueba la pull request" grep -qx "Pull request: no se pudo comprobar (falta Node)" <<<"$status"
check "check-status sin Node llega al final" grep -q "^Sin seguimiento:" <<<"$status"
status=$("${skills}/check-status/scripts/check-status.sh")

# check-status: la línea de modelos nunca para el script y pasa por sus tres estados.
check "check-status avisa de que no hay agentes de Cursor" grep -q "^Modelos: sin configurar" <<<"$status"
mkdir -p .cursor/agents
for agent in "${package}"/.apm/agents/*.agent.md; do
  cp "$agent" ".cursor/agents/$(basename "${agent%.agent.md}").md"
done
status=$("${skills}/check-status/scripts/check-status.sh")
check "check-status dice sin configurar con agentes y sin elecciones" grep -q "^Modelos: sin configurar" <<<"$status"
# cursor-agent falso con la lista del fixture: la prueba no depende de lo instalado ni de ninguna cuenta.
cat >"${work}/bin/cursor-agent" <<CA
#!/usr/bin/env bash
cat "${package}/tests/fixtures/configure-models/cursor-agent-models.txt"
CA
chmod +x "${work}/bin/cursor-agent"
check "apply funciona con un cursor-agent falso" node "${skills}/configure-models/scripts/configure-models.mjs" apply --basis eee --source https://example.invalid/dpa --set code-tester=composer-2.5
status=$("${skills}/check-status/scripts/check-status.sh")
check "check-status dice configurado" grep -q "^Modelos: configurado (cursor ${agent_count}/${agent_count}" <<<"$status"
cp "${package}/.apm/agents/concept-tester.agent.md" .cursor/agents/concept-tester.md
status=$("${skills}/check-status/scripts/check-status.sh")
check "check-status dice desincronizado" grep -q "^Modelos: desincronizado (cursor $((agent_count - 1))/${agent_count}" <<<"$status"
check "check-status sigue entero tras la línea de modelos" grep -q "^Último commit:" <<<"$status"
mkdir -p "${work}/solo/check-status/scripts"
cp "${skills}/check-status/scripts/"*.sh "${work}/solo/check-status/scripts/"
status=$("${work}/solo/check-status/scripts/check-status.sh")
check "check-status sin la skill configure-models sigue y lo dice" grep -q "^Modelos: no se pudo comprobar" <<<"$status"
check "check-status sin la skill configure-models llega al final" grep -q "^Sin seguimiento:" <<<"$status"

# Simple mode: un clon aparte, para no mover la rama del repositorio de las demás pruebas.
git clone -q "${work}/origin.git" "${work}/solo-repo" 2>/dev/null
cd "${work}/solo-repo"
git config user.email test@example.com
git config user.name Test
echo "GITHUB_TOKEN=token-del-env" >.env
check_status="${skills}/check-status/scripts/check-status.sh"
config=.delivery-workflow.yml
mode_line() { "$check_status" | grep "^Mode:"; }
# check-status lee el modo de origin/staging. Otro clon lo sube, como haría la persona.
git clone -q "${work}/origin.git" "${work}/solo-admin" 2>/dev/null
git -C "${work}/solo-admin" switch -q staging
set_config() {
  (
    cd "${work}/solo-admin" || exit 1
    rm -rf "$config"
    case "$1" in
      --sin) ;;
      --carpeta) mkdir "$config" && touch "${config}/x" ;;
      *) printf "$1" >"$config" ;;
    esac
    git add -A && git -c user.email=test@example.com -c user.name=Test commit -q --allow-empty -m "chore: set the mode" &&
      git push -q origin staging
  ) && git fetch -q origin
}
check "check-status sin fichero de modo dice team" test "$(mode_line)" = "Mode: team"
set_config 'mode: team\n'
check "check-status lee mode: team" test "$(mode_line)" = "Mode: team"
set_config '# Trabajo solo.\r\n\r\nmode: "simple"  # una persona\r\n'
check "check-status admite comillas, comentarios y retorno de carro" test "$(mode_line)" = "Mode: simple"
set_config "mode: 'simple'"
check "check-status admite comillas simples sin salto final" test "$(mode_line)" = "Mode: simple"
check "check-status lee el modo de origin/staging estando en main" test "$(git rev-parse --abbrev-ref HEAD) $(mode_line)" = "main Mode: simple"
for invalid in 'mode: solo\n' '' 'modo: simple\n' 'mode: equipo\n' 'mode:simple\n' 'mode: simple\nmode: team\n' 'mode: simple\notra: x\n' 'mode: "simple\n' '  mode: simple\n'; do
  set_config "$invalid"
  check "check-status rechaza «${invalid}»" bash -c "[[ \$('$check_status' | grep '^Mode:') == 'Mode: no válido.'* ]]"
done
set_config --carpeta
check "check-status rechaza una carpeta como fichero de modo" bash -c "[[ \$('$check_status' | grep '^Mode:') == 'Mode: no válido.'* ]]"
set_config --sin
printf 'mode: simple\n' >"$config"
check "check-status avisa de un fichero de modo que no está en origin" bash -c "[[ \$('$check_status' | grep '^Mode:') == 'Mode: team. .delivery-workflow.yml está en tu copia pero no en origin/staging'* ]]"
rm "$config"
set_config 'mode: simple\n'
own='[{"number":12,"reviewDecision":"","body":"Closes #5","isCrossRepository":false}]'
other='[{"number":13,"reviewDecision":"","body":"Closes #6","isCrossRepository":true}]'
: >"$FAKE_GH_LOG"
status=$(FAKE_GH_PR_URL=$own "$check_status")
check "check-status simple dice la rama por defecto" grep -qx "Rama por defecto: main" <<<"$status"
check "check-status simple nombra la pull request de staging y su issue" grep -qx "Pull request: #12 — issue #5" <<<"$status"
check "check-status simple la busca de staging a la rama por defecto" grep -q -- "pr list --head staging --base main --state open" "$FAKE_GH_LOG"
status=$(FAKE_GH_PR_URL='[]' "$check_status")
check "check-status simple dice que no hay ninguna" grep -qx "Pull request: ninguna abierta de staging a main" <<<"$status"
status=$(FAKE_GH_PR_URL=$other "$check_status")
check "check-status no cuenta la rama staging de un fork" grep -qx "Pull request: ninguna abierta de staging a main" <<<"$status"
status=$(FAKE_GH_PR_FAIL=1 "$check_status")
check "check-status simple dice que no pudo consultar" grep -q "^Pull request: no se pudo consultar" <<<"$status"
check "check-status simple llega al final aunque falle la consulta" grep -q "^Sin seguimiento:" <<<"$status"
status=$(GIT_WORKFLOW_BASE=main "$check_status")
check "check-status simple rechaza otra rama base" grep -q "^Mode: simple. La rama base es main" <<<"$status"
git remote set-head origin staging
check "check-status simple rechaza staging como rama por defecto" bash -c "'$check_status' | grep -q '^Mode: simple. La rama por defecto es staging'"
git remote set-head origin main
# Tras fusionar la primera pull request, el fichero está también en main: así se detecta si borran staging.
git -C "${work}/solo-admin" push -q origin staging:main
git fetch -q origin
git update-ref -d refs/remotes/origin/staging
check "check-status simple avisa si falta staging" bash -c "'$check_status' | grep -q '^Mode: simple. Falta la rama staging'"
git fetch -q origin

# pull-changes --simple: adelanta staging y cambia a ella.
pull="${skills}/pull-changes/scripts/pull-changes.sh"
git switch -q -c staging origin/staging 2>/dev/null || git switch -q staging
git commit -q --allow-empty -m "chore: advance staging"
git push -q origin staging
git reset -q --hard HEAD~1
git switch -q main
check "pull-changes rechaza un argumento desconocido" bash -c "! '$pull' --otro 2>/dev/null"
check "pull-changes --simple rechaza otra rama base" bash -c "! GIT_WORKFLOW_BASE=main '$pull' --simple 2>/dev/null"
check "pull-changes --simple funciona" "$pull" --simple
check "pull-changes --simple deja la rama en staging" test "$(git rev-parse --abbrev-ref HEAD)" = staging
check "pull-changes --simple adelanta staging" test "$(git rev-parse HEAD)" = "$(git rev-parse origin/staging)"

# manage-empty-commit --simple: solo en staging.
empty="${skills}/manage-empty-commit/scripts/manage-empty-commit.sh"
check "manage-empty-commit --simple hace el commit en staging" "$empty" 8 --simple
check "el commit de staging es chore: open #8" test "$(git log -1 --format=%s)" = "chore: open #8"
check "manage-empty-commit sin la opción sigue rechazando staging" bash -c "! '$empty' 8 2>/dev/null"
git switch -q main
check "manage-empty-commit --simple se niega en main" bash -c "! '$empty' 8 --simple 2>/dev/null"
git switch -q -c 8-feat-otra
check "manage-empty-commit --simple se niega en otra rama" bash -c "! '$empty' 8 --simple 2>/dev/null"
check "manage-empty-commit rechaza una opción desconocida" bash -c "! '$empty' 8 --otra 2>/dev/null"

# manage-pr --simple-mode: de staging a la rama por defecto, lista.
: >"$FAKE_GH_LOG"
check "manage-pr --simple-mode abre la PR" "${skills}/manage-pr/scripts/manage-pr.sh" staging "Add notes" "${work}/body.md" feat main --simple-mode
check "la PR va de staging a main, sin draft, asignada y con etiqueta" grep -q -- "pr create --base main --head staging --title Add notes --body-file ${work}/body.md --assignee @me --label feat" "$FAKE_GH_LOG"
check "la PR sin draft no lleva --draft" bash -c "! grep -q -- '--draft' '$FAKE_GH_LOG'"

# setup-simple-mode: un remoto nuevo sin staging, para probar también que la crea.
setup="${skills}/setup-simple-mode/scripts/setup-simple-mode.sh"
git init -q --bare -b main "${work}/setup-origin.git"
git clone -q "${work}/setup-origin.git" "${work}/setup-repo" 2>/dev/null
cd "${work}/setup-repo"
git config user.email test@example.com
git config user.name Test
echo .env >.gitignore
git add .gitignore
git commit -q -m init
git push -q origin main
git remote set-head origin main
echo "GITHUB_TOKEN=token-del-env" >.env
check "setup-simple-mode detect dice que falta staging" bash -c "'$setup' detect | grep -qx 'Staging en origin: no'"
check "setup-simple-mode rechaza una orden desconocida" bash -c "! '$setup' otra 2>/dev/null"
check "setup-simple-mode apply sin staging para" bash -c "! '$setup' apply 2>/dev/null"
check "setup-simple-mode apply sin staging no la crea" bash -c "! git ls-remote --exit-code origin refs/heads/staging >/dev/null"
echo cambio >>.gitignore
check "setup-simple-mode apply con cambios sin commit para" bash -c "! '$setup' apply --crear-staging 2>/dev/null"
git checkout -q -- .gitignore
check "setup-simple-mode apply --crear-staging funciona" "$setup" apply --crear-staging
check "setup-simple-mode deja la rama en staging" test "$(git rev-parse --abbrev-ref HEAD)" = staging
check "setup-simple-mode sube el fichero a origin/staging" test "$(git show origin/staging:.delivery-workflow.yml)" = "mode: simple"
check "setup-simple-mode no toca la rama por defecto" bash -c "! git cat-file -e origin/main:.delivery-workflow.yml 2>/dev/null"
check "check-status dice simple mode tras setup-simple-mode" bash -c "'$check_status' | grep -qx 'Mode: simple'"
commits=$(git rev-list --count origin/staging)
check "setup-simple-mode apply otra vez no hace commit" bash -c "'$setup' apply | grep -qx 'Fichero: sin cambios en origin/staging'"
check "setup-simple-mode apply otra vez deja staging igual" test "$(git rev-list --count origin/staging)" = "$commits"
git switch -q main
check "check-status dice simple mode desde main" bash -c "'$check_status' | grep -qx 'Mode: simple'"
check "setup-simple-mode reset funciona" "$setup" reset
check "setup-simple-mode reset borra el fichero de origin/staging" bash -c "! git cat-file -e origin/staging:.delivery-workflow.yml 2>/dev/null"
check "check-status vuelve a team mode tras reset" bash -c "'$check_status' | grep -qx 'Mode: team'"
check "setup-simple-mode reset sin fichero no hace nada" bash -c "'$setup' reset | grep -q 'Ya está en team mode'"
git remote set-head origin staging
check "setup-simple-mode rechaza staging como rama por defecto" bash -c "! '$setup' apply 2>/dev/null"
git remote set-head origin main
cd "${work}/repo"
rm -rf .cursor

# Las skills lanzan sus scripts con bash o node: así una regla de permisos vale para todos.
commands=$(grep -rhoE '`[^`]*<carpeta de esta skill>/scripts/[^`]*`' "${skills}")
check "las skills nombran sus scripts" test -n "$commands"
check "las skills lanzan sus scripts con bash o node" bash -c '! grep -vE "^\`(bash|node) " <<<"$1"' _ "$commands"

# Skills de gestión: existen, y no quedan nombres create-* ni skills en español.
for skill in edit-pull-request ready-pull-request close-issue; do
  check "la skill ${skill} existe" test -f "${skills}/${skill}/SKILL.md"
done
check "no quedan nombres create-* en .apm" bash -c "! grep -rqE 'create-(issue|branch|commit|pr|draft|empty-commit)' '${package}/.apm'"
check "no quedan skills con nombre en español" bash -c "! ls '${skills}' | grep -qE '^entrevista-'"

# release-version: la versión de apm.yml, sin etiqueta y mayor que la última.
release="${package}/.github/scripts/release-version.sh"
git init -q "${work}/release"
cd "${work}/release"
git config user.email test@example.com
git config user.name Test
echo 'version: "0.1.0"' >apm.yml
git add apm.yml
git commit -q -m init
check "release-version sin etiquetas escribe la versión" test "$(bash "$release")" = 0.1.0
git tag v0.1.0
check "release-version falla si la etiqueta ya existe" bash -c "! bash '$release' 2>/dev/null"
echo 'version: "0.1.1"' >apm.yml
check "release-version acepta la versión siguiente" test "$(bash "$release")" = 0.1.1
git tag v0.10.0
check "release-version falla con una versión menor que la última" bash -c "! bash '$release' 2>/dev/null"
echo 'version: 0.11.0' >apm.yml
check "release-version compara por números y acepta sin comillas" test "$(bash "$release")" = 0.11.0
echo "version: '0.11.1'" >apm.yml
check "release-version acepta comillas simples" test "$(bash "$release")" = 0.11.1
echo "version: '0.11.1\"" >apm.yml
check "release-version falla con comillas que no cierran" bash -c "! bash '$release' 2>/dev/null"
printf 'version: "0.11.2"\nversion: "0.11.3"\n' >apm.yml
check "release-version usa solo la primera línea version" test "$(bash "$release")" = 0.11.2
git tag v0.12.0-rc1
echo 'version: "0.11.2"' >apm.yml
check "release-version no cuenta una etiqueta con sufijo" test "$(bash "$release")" = 0.11.2
echo 'version: "1.0"' >apm.yml
check "release-version falla sin X.Y.Z" bash -c "! bash '$release' 2>/dev/null"

# say-it-straight: skill de prosa sin scripts.
check "say-it-straight existe" test -f "${skills}/say-it-straight/SKILL.md"
check "say-it-straight declara su name" grep -q "^name: say-it-straight" "${skills}/say-it-straight/SKILL.md"
check "say-it-straight deja los commits en inglés fuera de alcance" grep -q "commit-changes" "${skills}/say-it-straight/SKILL.md"
check "say-it-straight prohíbe rastros del forge en docs" grep -q "Sin rastros del forge en el producto" "${skills}/say-it-straight/SKILL.md"
for agent in concept-developer concept-tester code-tester; do
  check "${agent} precarga say-it-straight" grep -q -- "- say-it-straight" "${package}/.apm/agents/${agent}.agent.md"
done
check "concept-developer no cita el forge en docs" grep -q "no citas issues ni pull requests" "${package}/.apm/agents/concept-developer.agent.md"
check "code-developer no cita el forge en comentarios" grep -q "no cites issues, pull requests" "${package}/.apm/agents/code-developer.agent.md"
check "concept-tester detecta citas del forge en docs" grep -q "cita del forge" "${package}/.apm/agents/concept-tester.agent.md"
for agent in pr-reviewer pr-second-reviewer; do
  check "${agent} rechaza el forge en docs y comentarios" grep -q "referencias al forge" "${package}/.apm/agents/${agent}.agent.md"
done

# docker-best-practices: check-docker.sh avisa de lo que no tiene versión fija.
checkdocker="${skills}/docker-best-practices/scripts/check-docker.sh"
mkdir -p "${work}/docker-good" "${work}/docker-bad"
cat >"${work}/docker-good/Dockerfile" <<'DOCKERFILE'
FROM node:24.22.3-trixie AS base
ARG TOOL_SHA256=abc
RUN npm install --global "pnpm@10.33.0"
RUN curl -fsSL -o /tmp/t.tgz https://example.org/t.tgz \
  && echo "${TOOL_SHA256}  /tmp/t.tgz" | sha256sum -c -
USER node
FROM base AS gui
USER root
RUN apt-get update --snapshot 20261116T000000Z \
  && apt-get install -y --no-install-recommends --snapshot 20261116T000000Z \
    libgtk-3-0t64=3.24.49-3 \
  && rm -rf /var/lib/apt/lists/*
USER node
DOCKERFILE
echo '*' >"${work}/docker-good/.dockerignore"
cat >"${work}/docker-bad/Dockerfile" <<'DOCKERFILE'
FROM node:24-bookworm
RUN apt-get update && apt-get install -y python3-venv
RUN npm install --global pnpm
RUN pip install apm-cli
RUN curl -fsSL -o /tmp/t.tgz https://example.org/t.tgz
RUN apt-get update
DOCKERFILE
mkdir -p "${work}/docker-cache"
cat >"${work}/docker-cache/Dockerfile" <<'DOCKERFILE'
FROM debian:trixie-20261104-slim
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
    && apt-get update --snapshot 20261116T000000Z \
    && apt-get install -y --no-install-recommends --snapshot 20261116T000000Z curl=8.14.1-2
USER nobody
DOCKERFILE
echo '*' >"${work}/docker-cache/.dockerignore"
check "check-docker no avisa de un Dockerfile con todo fijado" bash "$checkdocker" "${work}/docker-good/Dockerfile"
bad=$(bash "$checkdocker" "${work}/docker-bad/Dockerfile" 2>&1) && bad_status=0 || bad_status=$?
check "check-docker sale con 1 si hay avisos" test "$bad_status" -eq 1
check "check-docker avisa de FROM sin versión exacta" grep -q ":1: FROM node:24-bookworm" <<<"$bad"
check "check-docker avisa de apt-get sin versión" grep -q "apt-get install sin versión fija: python3-venv" <<<"$bad"
check "check-docker avisa de apt-get sin --snapshot" grep -q "apt-get sin --snapshot" <<<"$bad"
check "check-docker avisa de npm --global sin versión" grep -q "npm install --global sin versión: pnpm" <<<"$bad"
check "check-docker avisa de pip sin versión" grep -q "pip install sin versión: apm-cli" <<<"$bad"
check "check-docker avisa de curl sin sha256sum" grep -q "curl o wget sin comprobar su sha256sum" <<<"$bad"
check "check-docker avisa de apt-get update sin install en el mismo RUN" grep -q ":6: apt-get update sin apt-get install" <<<"$bad"
check "check-docker acepta la caché de apt montada con BuildKit" bash "$checkdocker" "${work}/docker-cache/Dockerfile"
check "check-docker avisa si la imagen termina con root" grep -q "termina con root" <<<"$bad"
check "check-docker avisa si falta .dockerignore" grep -q "no hay .dockerignore" <<<"$bad"
check "check-docker sale con 2 si falta el Dockerfile" bash -c "bash '$checkdocker' '${work}/no-existe' 2>/dev/null; test \$? -eq 2"
for reference in versiones-fijas cache-de-capas compose-y-volumenes devcontainer gui-en-contenedores; do
  check "docker-best-practices enlaza references/${reference}.md" grep -q "references/${reference}.md" "${skills}/docker-best-practices/SKILL.md"
  check "docker-best-practices trae references/${reference}.md" test -f "${skills}/docker-best-practices/references/${reference}.md"
done


# data-protection-guideline: guía orientativa sin scripts.
dpg="${skills}/data-protection-guideline/SKILL.md"
check "data-protection-guideline existe" test -f "$dpg"
check "data-protection-guideline declara su name" grep -q "^name: data-protection-guideline" "$dpg"
check "data-protection-guideline dice que no actúa sin la sección" grep -qF "«Protección de datos: el proyecto no declara datos personales; la guía no actúa.»" "$dpg"
check "data-protection-guideline usa la salida sin hallazgos y no dice cumple" bash -c "grep -qF 'Sin hallazgos frente al checklist vX.Y.Z (AAAA-MM-DD).' '$dpg' && ! grep -qi 'cumple' '$dpg'"
frontmatter() {
  awk 'NR == 1 && $0 == "---" { inside = 1; next } inside && $0 == "---" { exit } inside { print }' "$1"
}
for agent in concept-developer concept-tester legal-advisor; do
  check "${agent} precarga data-protection-guideline" bash -c "$(declare -f frontmatter); frontmatter '${package}/.apm/agents/${agent}.agent.md' | grep -qx '  - data-protection-guideline'"
done
for agent in code-developer code-tester; do
  check "${agent} no precarga data-protection-guideline" bash -c "$(declare -f frontmatter); ! frontmatter '${package}/.apm/agents/${agent}.agent.md' | grep -q 'data-protection-guideline'"
done

# legal-advisor: agente del paquete, sin mcpServers (el MCP va en apm.yml).
la="${package}/.apm/agents/legal-advisor.agent.md"
check "legal-advisor declara su name" bash -c "$(declare -f frontmatter); frontmatter '$la' | grep -qx 'name: legal-advisor'"
for skill in issue-spec say-it-straight; do
  check "legal-advisor precarga ${skill}" bash -c "$(declare -f frontmatter); frontmatter '$la' | grep -qx '  - ${skill}'"
done
check "legal-advisor no declara mcpServers" bash -c "$(declare -f frontmatter); ! frontmatter '$la' | grep -q 'mcpServers'"
check "legal-advisor nombra el MCP eur-lex" grep -q 'eur-lex' "$la"
check "legal-advisor dice que no certifica cumplimiento" grep -qF "Orientativo: no certifica cumplimiento." "$la"
check "legal-advisor avisa sin Node 24" grep -qF "No se usó EUR-Lex: el MCP necesita Node 24 o superior." "$la"
check "legal-advisor está en agent-profiles con nivel pesado" node -e '
  const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  process.exit(p.agents?.["legal-advisor"]?.tier === "heavy" ? 0 : 1);
' "${skills}/configure-models/assets/agent-profiles.json"
check "el paquete tiene agentes" test "${agent_count}" -gt 0
for agent in concept-developer concept-tester; do
  check "${agent} no usa el MCP eur-lex" grep -qF 'No usa el MCP `eur-lex`' "${package}/.apm/agents/${agent}.agent.md"
  check "${agent} devuelve «Consultas legales»" grep -qF "Consultas legales" "${package}/.apm/agents/${agent}.agent.md"
done

# apm.yml: el MCP eur-lex viaja con el paquete, fijado a una versión.
check "apm.yml declara el MCP eur-lex en dependencies.mcp" bash -c "grep -q '^  mcp:' '${package}/apm.yml' && grep -qF -- '- name: eur-lex' '${package}/apm.yml'"
check "apm.yml fija el MCP a 0.21.0" grep -qF '@cyanheads/eur-lex-mcp-server@0.21.0' "${package}/apm.yml"
check "apm.yml no usa latest" bash -c "! grep -q 'eur-lex-mcp-server@latest' '${package}/apm.yml'"

# delivery-workflow: consultas legales sin gastar ronda.
dw="${work}/delivery-workflow.md"
cat "${skills}/delivery-workflow/SKILL.md" "${skills}"/delivery-workflow/references/*.md >"$dw"
check "delivery-workflow llama a legal-advisor sin gastar ronda" bash -c "grep -qF '**Consultas legales:**' '$dw' && grep -qF 'No gasta ronda' '$dw' && grep -qF 'Un \`legal-advisor\` nuevo' '$dw'"
check "delivery-workflow pasa las respuestas a concept-developer" grep -qF '`concept-developer` con la ronda actual (0 si viene de la spec), las respuestas de `legal-advisor`' "$dw"
check "delivery-workflow nombra las consultas en el comentario de la ronda" grep -qF "los ids de las consultas legales" "$dw"
check "delivery-workflow pasa el primer id CL-NN libre a los dos agentes" grep -qF 'el encargo de `concept-developer` y de `concept-tester` lleva el primer id libre, que empieza en `CL-01`' "$dw"
for agent in concept-developer concept-tester; do
  check "${agent} recibe el primer id CL-NN libre sin valor por defecto" bash -c "grep -qF 'primer id \`CL-NN\` libre' '${package}/.apm/agents/${agent}.agent.md' && grep -qF 'desde el primer id libre del encargo' '${package}/.apm/agents/${agent}.agent.md' && ! grep -qiE 'por defecto|CL-01 si|empieza en .?CL-01' '${package}/.apm/agents/${agent}.agent.md'"
done
check "delivery-workflow cierra el bloque sin gastar ronda" bash -c "grep -qF '**Cierre del bloque:** No gasta ronda.' '$dw'"
check "delivery-workflow abre el encargo de cierre de documentación en sesión nueva" grep -qF 'El encargo de documentación final del cierre (paso 3.1) es la excepción: se abre siempre en sesión nueva' "$dw"
check "delivery-workflow pide concept-developer en sesión nueva para el cierre" grep -qF '`concept-developer` **en sesión nueva**, una sola vez, con el encargo de cierre' "$dw"
check "delivery-workflow pide cruzar la tabla de documentos antes de cerrar" grep -qF 'Cruza las entradas de la tabla `## Documentos` de `AGENTS.md`' "$dw"
check "delivery-workflow no olvida security.md y system-card.md" grep -qF 'incluyendo `docs/security.md` y `docs/system-card.md` si figuran' "$dw"
check "delivery-workflow pide el reporte de comprobados, cambiados y sin cambios" grep -qF 'reporta qué ficheros comprobó, cambió o dejó igual y por qué' "$dw"
check "concept-developer recibe el encargo de cierre en sesión nueva" grep -qF 'este encargo llega siempre en sesión nueva, aunque el orquestador pueda continuarte' "${package}/.apm/agents/concept-developer.agent.md"
check "concept-developer cruza la tabla de documentos antes de cerrar" grep -qF 'Cruza las entradas de la tabla `## Documentos` de `AGENTS.md`' "${package}/.apm/agents/concept-developer.agent.md"
check "concept-developer no deja sin revisar security.md y system-card.md" grep -qF 'incluye `docs/security.md` y `docs/system-card.md` si figuran' "${package}/.apm/agents/concept-developer.agent.md"
check "concept-developer reporta comprobados, cambiados y sin cambios con motivo" grep -qF 'los ficheros de documentación comprobados, los que has cambiado y los que has dejado igual con su motivo' "${package}/.apm/agents/concept-developer.agent.md"
check "delivery-workflow comprueba el rastro antes de dar por pasada la spec" grep -qF '`issue-spec trace N` confirma que cada task marcada tiene rastro' "$dw"
check "delivery-workflow corrige las observaciones sin gastar ronda" grep -qF 'La corrección no gasta ronda.' "$dw"
check "delivery-workflow publica las dos listas de observaciones" grep -qF 'sus observaciones de documentación y de redacción en dos listas' "$dw"
check "delivery-workflow y los agentes comparten el encargo de observaciones" bash -c "grep -qF 'el encargo de corrección reúne las dos listas' '$dw' && grep -qF 'la palabra observaciones' '${package}/.apm/agents/concept-developer.agent.md' && grep -qF 'tras una corrección de observaciones' '${package}/.apm/agents/concept-tester.agent.md'"
check "concept-tester separa las dos listas de observaciones" bash -c 'grep -qF "«Observaciones de documentación» y las «Observaciones de redacción» en dos listas separadas" "$1" && grep -qF "**Fallo**, solo en estos casos:" "$1"' _ "${package}/.apm/agents/concept-tester.agent.md"
check "concept-developer fija texto literal solo en contratos" grep -qF 'Fija un texto literal solo si la issue lo pide de forma expresa o si es un contrato' "${package}/.apm/agents/concept-developer.agent.md"
check "la plantilla de plan no pide frases exactas" bash -c '! grep -qF "**Frase:**" "$1" && grep -qF "**Tiene que decir:**" "$1" && grep -qF "→ Comprobación de concepto" "$1"' _ "${skills}/issue-spec/assets/plan.md"
check "code-tester deja la documentación fuera del veredicto" bash -c 'grep -qF "La documentación que falta o está desfasada no lo cambia" "$1" && grep -qF "son de \`concept-tester\`" "$1" && grep -qF "**Si la ronda no tiene task de \`code-developer\`:**" "$1"' _ "${package}/.apm/agents/code-tester.agent.md"
check "la plantilla de tasks no reserva una task al linter" bash -c "! grep -qi 'ejecutar el linter' '${skills}/issue-spec/assets/tasks.md'"
check "delivery-workflow nombra legal-advisor en herramientas" grep -qF '**Subagente `legal-advisor`:**' "$dw"
check "delivery-workflow acepta en simple mode los cambios descritos en el chat" bash -c "grep -qF 'Puede describirlos en el mismo mensaje' '$dw' && grep -qF 'si el mensaje describe cambios, los lleva con las palabras de la persona' '$dw'"
check "concept-developer cuenta los cambios pedidos en el chat" grep -qF 'Si el encargo trae cambios pedidos en el chat, cuentan como pedidos' "${package}/.apm/agents/concept-developer.agent.md"

# setup-discord-notifications: skill instalable y apagada por defecto.
sd="${skills}/setup-discord-notifications"
check "setup-discord-notifications declara su name" grep -qx "name: setup-discord-notifications" "${sd}/SKILL.md"
sacm="${skills}/setup-auto-configure-models"
check "setup-auto-configure-models trae el script" test -f "${sacm}/scripts/setup-auto-configure-models.mjs"
check "configure-models trae post-apm-apply" test -f "${skills}/configure-models/scripts/post-apm-apply.mjs"
check "setup-auto-configure-models trae una description en español" bash -c "$(declare -f frontmatter); frontmatter '${sacm}/SKILL.md' | grep -qE '^description: .*(Activa|Úsala)'"

check "setup-discord-notifications trae una description en español" bash -c "$(declare -f frontmatter); frontmatter '${sd}/SKILL.md' | grep -qE '^description: .*(Activa|Úsala)'"
check "setup-discord-notifications nombra detect" grep -q 'detect' "${sd}/SKILL.md"
check "setup-discord-notifications trae el script y las tres plantillas de workflows" bash -c "test -f '${sd}/scripts/setup-discord-notifications.mjs' && for w in discord-pr-trigger discord-pr-confirmation-trigger discord-pr-publish; do test -f '${sd}/assets/workflows/'\$w.yml || exit 1; done"
check "setup-discord-notifications trae la copia de la acción" test -f "${sd}/assets/discord-pr-notifications/action.yml"
check "apm.yml no declara workflows ni Discord: instalar no activa nada" bash -c "! grep -qiE 'discord|workflows' '${package}/apm.yml'"
check "detect no escribe en el proyecto" bash -c "d=\$(mktemp -d) && git -C \$d init -q && git -C \$d remote add origin https://github.com/acme/app.git && node '${sd}/scripts/setup-discord-notifications.mjs' detect --root \$d >/dev/null 2>&1; [[ -z \$(find \$d -mindepth 1 -not -path '*/.git' -not -path '*/.git/*') ]]"

# setup-compliance: skill instalable con sus plantillas.
sc="${skills}/setup-compliance"
check "setup-compliance declara su name" grep -qx "name: setup-compliance" "${sc}/SKILL.md"
check "setup-compliance trae una description en español" bash -c "$(declare -f frontmatter); frontmatter '${sc}/SKILL.md' | grep -qE '^description: .*(Genera|documentación|Úsala)'"
check "setup-compliance nombra detect y write" bash -c "grep -q 'detect' '${sc}/SKILL.md' && grep -q 'write' '${sc}/SKILL.md'"
for t in ai-act dpia model-card data-card system-card security; do
  check "plantilla ${t} termina con la línea orientativa" bash -c "[[ \"\$(grep -v '^[[:space:]]*\$' '${sc}/assets/${t}.md' | tail -n 1)\" == 'Documento orientativo: no certifica cumplimiento ni es asesoramiento jurídico.' ]]"
  check "plantilla ${t} trae Fuente: y hueco y no dice cumple" bash -c "grep -q '^Fuente:' '${sc}/assets/${t}.md' && grep -qF '> **Hueco:**' '${sc}/assets/${t}.md' && ! grep -qi 'cumple' '${sc}/assets/${t}.md'"
done
check "setup-compliance trae la lista de señales de IA" test -f "${sc}/assets/ai-signals.json"
check "la guía del AI Act cita el CELEX 32024R1689" grep -qF "32024R1689" "${sc}/assets/ai-act-classification.md"
for n in 5 6 50; do
  check "el artículo ${n} del Reglamento de IA está guardado con su CELEX" bash -c "grep -qF 'Artículo ${n}' '${sc}/assets/reglamento-ia/articulo-${n}.md' && grep -qF '32024R1689' '${sc}/assets/reglamento-ia/articulo-${n}.md'"
done
check "el paso del art. 50 cita los apartados 1 a 6 y los dos roles" bash -c "step=\$(sed -n '/^### 5\\. Transparencia/,/^### 6\\./p' '${sc}/assets/ai-act-classification.md'); for a in 50.1 50.2 50.3 50.4 50.5 50.6; do grep -qF \"art. \$a\" <<<\"\$step\" || grep -qF \"\$a)\" <<<\"\$step\" || exit 1; done; grep -qF 'proveedor' <<<\"\$step\" && grep -qF 'responsable del despliegue' <<<\"\$step\""
check "el anexo III del Reglamento de IA está guardado con su CELEX" bash -c "grep -qF 'Anexo III' '${sc}/assets/reglamento-ia/anexo-III.md' && grep -qF '32024R1689' '${sc}/assets/reglamento-ia/anexo-III.md'"
check "el paso 1 recorre las letras a) a h) del art. 5.1 con sus excepciones" bash -c "step=\$(sed -n '/^### 1\\. Prácticas/,/^### 2\\./p' '${sc}/assets/ai-act-classification.md'); for l in a b c d e f g h; do grep -qF -- \"- **\$l)**\" <<<\"\$step\" || exit 1; done; grep -qF 'motivos médicos o de seguridad' <<<\"\$step\" && grep -qF 'hechos objetivos y verificables' <<<\"\$step\""
check "el paso 4 recorre las condiciones a) a d) del art. 6.3 y el registro del 6.4" bash -c "step=\$(sed -n '/^### 4\\. Excepciones/,/^### 5\\./p' '${sc}/assets/ai-act-classification.md'); for l in a b c d; do grep -qF -- \"- **\$l)**\" <<<\"\$step\" || exit 1; done; grep -qF 'art. 49.2' <<<\"\$step\" && grep -qF 'puesta en servicio' <<<\"\$step\" || grep -qF 'ponerlo en servicio' <<<\"\$step\""
check "el paso del art. 50 no se salta en alto riesgo" bash -c "grep -qF 'El paso 5 se evalúa además' '${sc}/assets/ai-act-classification.md' && ! grep -qF 'pasos en este orden y para en el primero' '${sc}/assets/ai-act-classification.md'"

# layered-architecture-guideline: skill, plantilla y precarga; sin verificador de un stack.
lag="${skills}/layered-architecture-guideline"
tpl="${lag}/assets/ARCHITECTURE.template.md"
check "layered-architecture-guideline existe" test -f "${lag}/SKILL.md"
for ref in errors flow-and-validation paradigm-and-signatures tests names-and-folders frameworks; do
  check "layered-architecture-guideline trae references/${ref}.md" test -f "${lag}/references/${ref}.md"
done
check "layered-architecture-guideline trae assets/ARCHITECTURE.template.md" test -f "$tpl"
check "layered-architecture-guideline trae assets/layered-architecture-guide.md" test -f "${lag}/assets/layered-architecture-guide.md"
check "SKILL.md nombra la guía condensada como último recurso" grep -q 'layered-architecture-guide.md' "${lag}/SKILL.md"
check "docs/research no duplica la guía de capas" bash -c "! test -e '${package}/docs/research/arquitectura-en-capas.md'"
for agent in concept-developer code-developer; do
  check "${agent} precarga layered-architecture-guideline" bash -c "$(declare -f frontmatter); frontmatter '${package}/.apm/agents/${agent}.agent.md' | grep -qx '  - layered-architecture-guideline'"
done
for agent in code-tester concept-tester; do
  check "${agent} no precarga layered-architecture-guideline" bash -c "$(declare -f frontmatter); ! frontmatter '${package}/.apm/agents/${agent}.agent.md' | grep -q 'layered-architecture-guideline'"
done
check "la plantilla tiene Herramienta, Comando y R-EST-06 (DEF)" bash -c "grep -q 'Herramienta:' '$tpl' && grep -q 'Comando:' '$tpl' && grep -qF 'R-EST-06 (DEF)' '$tpl'"
check "layered-architecture-guideline no trae scripts ni .cjs de un stack" bash -c "! test -e '${lag}/scripts/check-boundaries.sh' && ! test -e '${lag}/assets/boundaries.typescript.cjs'"
check "SKILL.md no nombra lenguajes ni herramientas concretas" bash -c "! grep -qiE '\\b(rust|nest|php|ruby|spring|django|fastapi|golang|kotlin|python|typescript|javascript)\\b|node\\.js|\\bnpm\\b|dependency-cruiser|depcruise|import-linter|archunit|c#' '${lag}/SKILL.md'"
check "ningún fichero versionado cita check-boundaries.sh ni boundaries.typescript.cjs" bash -c "! git -C '${package}' grep -l -E 'check-boundaries\\.sh|boundaries\\.typescript\\.cjs' -- ':!tests/scripts.test.sh'"
check "la guía condensada define las mismas reglas y etiquetas que la skill" node -e '
  const fs = require("fs");
  const path = require("path");
  const dir = process.argv[1];
  const re = /\*\*(R-[A-Z]{3}-\d{2}) \((INV|DEF|CONV)\)\*\*/g;
  const collect = (files) => {
    const found = new Map();
    const repeated = [];
    for (const file of files) {
      for (const [, id, tag] of fs.readFileSync(file, "utf8").matchAll(re)) {
        if (found.has(id)) repeated.push(id);
        else found.set(id, tag);
      }
    }
    return { found, repeated };
  };
  const refs = fs.readdirSync(path.join(dir, "references")).filter((f) => f.endsWith(".md")).sort().map((f) => path.join(dir, "references", f));
  const skill = collect([path.join(dir, "SKILL.md"), ...refs, path.join(dir, "assets", "ARCHITECTURE.template.md")]);
  const guide = collect([path.join(dir, "assets", "layered-architecture-guide.md")]);
  const problems = [];
  const count = (tag) => [...skill.found.values()].filter((t) => t === tag).length;
  if (count("INV") !== 39 || count("DEF") !== 31 || count("CONV") !== 25) problems.push(`cuentas ${count("INV")}/${count("DEF")}/${count("CONV")} (esperado 39/31/25)`);
  if (skill.repeated.length) problems.push(`definidas dos veces en la skill: ${skill.repeated.join(", ")}`);
  if (guide.repeated.length) problems.push(`definidas dos veces en la guía: ${guide.repeated.join(", ")}`);
  for (const [id, tag] of skill.found) if (guide.found.get(id) !== tag) problems.push(`${id}: skill ${tag}, guía ${guide.found.get(id) ?? "ausente"}`);
  for (const id of guide.found.keys()) if (!skill.found.has(id)) problems.push(`${id}: solo en la guía`);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
' "$lag"
check "la guía condensada repite el texto de las reglas de references" node -e '
  const fs = require("fs");
  const path = require("path");
  const dir = process.argv[1];
  const norm = (s) => s.replace(/\*\*|`|—/g, "").replace(/\s+/g, " ").trim();
  const ruleLines = (file) => fs.readFileSync(file, "utf8").split("\n").filter((l) => /^- \*\*R-[A-Z]{3}-\d{2} \((?:INV|DEF|CONV)\)\*\*/.test(l)).map(norm);
  const refDir = path.join(dir, "references");
  const refLines = fs.readdirSync(refDir).filter((f) => f.endsWith(".md")).sort().flatMap((f) => ruleLines(path.join(refDir, f)).map((l) => [f, l]));
  const guide = new Set(ruleLines(path.join(dir, "assets", "layered-architecture-guide.md")));
  const diff = refLines.filter(([, l]) => !guide.has(l));
  if (diff.length) {
    console.error(diff.map(([f, l]) => `${f}: ${l.slice(0, 70)}…`).join("\n"));
    process.exit(1);
  }
' "$lag"
check "la plantilla contempla varias partes" grep -qF 'varias partes' "$tpl"
check "la plantilla tiene Vocabulario de operaciones y Verbo de lectura" bash -c 'grep -qx "## Vocabulario de operaciones" "$1" && grep -qF "Verbo de lectura:" "$1"' _ "$tpl"
check "R-EST-09 prohíbe nombres genéricos y permite CRUD literal" bash -c 'grep -qE "^\- \*\*R-EST-09 \(DEF\)\*\*.*NO DEBE nombrarse con un verbo sin objeto de negocio.*cuando el negocio tiene un término propio.*\`create\` y \`delete\` con su objeto valen solo si son literalmente la operación del negocio" "$1"' _ "${lag}/references/names-and-folders.md"
check "la guía condensada declara el número real de reglas" node -e '
  const fs = require("fs");
  const text = fs.readFileSync(process.argv[1], "utf8");
  const ids = new Set([...text.matchAll(/\*\*(R-[A-Z]{3}-\d{2}) \((?:INV|DEF|CONV)\)\*\*/g)].map((m) => m[1]));
  const declared = Number((text.match(/^(\d+) reglas\./m) ?? [])[1]);
  if (declared !== ids.size) {
    console.error(`declara ${declared}, define ${ids.size}`);
    process.exit(1);
  }
' "${lag}/assets/layered-architecture-guide.md"
cd_agent="${package}/.apm/agents/concept-developer.agent.md"
check "concept-developer elige intensidad por módulo" bash -c 'grep -qF "Elige la intensidad de cada módulo (o la del proyecto, si no hay módulos) según «Intensidad y variante» de layered-architecture-guideline: ligera si es un CRUD sin reglas de negocio, completa en cuanto hay una; si no está claro y no puedes preguntar, ligera y anotada." "$1" && grep -qF "Lo que no puedas decidir (framework, organización, cómo se entregan los errores de dominio) queda como \`Por decidir\` y va a «Huecos»." "$1" && ! grep -qF "(intensidad, framework" "$1"' _ "$cd_agent"
check "SKILL.md paso 2 imita forma y hueco sin intensidad" bash -c 'grep -qF "imita la forma de los vecinos, no sus incumplimientos" "$1" && grep -qF "Hueco: framework o fronteras." "$1" && ! grep -qF "Hueco: intensidad" "$1" && test "$(wc -w < "$1")" -le 1500' _ "${lag}/SKILL.md"
check "plantilla anota intensidad por módulo" bash -c 'grep -qF "Una línea por módulo (una sola, del proyecto, si no hay módulos), ligera o completa según «Intensidad y variante»." "$1" && grep -qF "\`<módulo>\`: ligera | completa" "$1" && ! grep -qF "Intensidad: Por decidir" "$1"' _ "$tpl"
check "concept-developer usa modules/ solo con varios subdominios y deja la organización como hueco" bash -c 'grep -qF "\`modules/\` solo en ese caso" "$1" && grep -qF "un solo dominio va solo por capa" "$1" && grep -qF "(framework, organización, cómo se entregan" "$1"' _ "$cd_agent"
check "names-and-folders: solo por capa por defecto, módulo con varios subdominios" bash -c 'a=$(grep -n "por defecto): solo por capa" "$1" | head -1 | cut -d: -f1); b=$(grep -n "modules/<módulo>" "$1" | head -1 | cut -d: -f1); test -n "$a" && test -n "$b" && test "$a" -lt "$b" && grep -qF "Varios subdominios con poco en común: por módulo y capa" "$1"' _ "${lag}/references/names-and-folders.md"
check "la plantilla pone solo por capa como default de un dominio" grep -qF "solo por capa si hay un solo dominio" "$tpl"
check "interview-with-repo pregunta dominio o subdominios al crear ARCHITECTURE.md" bash -c 'grep -qF "un solo dominio o varios subdominios con poco en común" "$1" && grep -qF "docs/ARCHITECTURE.md" "$1"' _ "${package}/.apm/skills/interview-with-repo/SKILL.md"
check "R-AGT-03 imita forma no incumplimientos" bash -c 'grep -qE "^\- \*\*R-AGT-03 \(DEF\)\*\*.*Imita la forma, no los incumplimientos de reglas que tengan\." "$1" && test "$(grep -cE "^\- \*\*R-AGT-03 " "$1")" -eq 1' _ "${lag}/assets/layered-architecture-guide.md"
check "grep intensidad sin hueco ni Por decidir" bash -c 'hits=$(git -C "$1" grep -n -i "intensidad" -- .apm) && test -n "$hits" && ! git -C "$1" grep -n -i -E "Intensidad:[[:space:]]*Por decidir|\(intensidad,[[:space:]]*framework|Hueco:[[:space:]]*intensidad" -- .apm' _ "$package"

# =========================================================================
# Issue #262 — fallback REST `pr-edit-body.sh`, `apply-title.sh`, Hallazgo A,
# `check-status gh version`. `gh` falso + remoto falso + sin red.
# =========================================================================

PEB_LINK="${skills}/link-pr-to-issue/scripts/pr-edit-body.sh"
APPLY_BODY="${skills}/edit-pull-request/scripts/apply-body.sh"
APPLY_TITLE="${skills}/edit-pull-request/scripts/apply-title.sh"
MANAGE_PR="${skills}/manage-pr/scripts/manage-pr.sh"
CHECK_STATUS="${skills}/check-status/scripts/check-status.sh"

cd "${work}/repo"

# gh falso para estas pruebas. Registra cada llamada; responde lo justo; sin red.
mkdir -p "${work}/ghfake" "${work}/cap" "${work}/emptybin"
cat >"${work}/ghfake/gh" <<'GH'
#!/usr/bin/env bash
set -u
log="${FAKE_GH_CALLS_LOG:-/dev/null}"
{
  printf 'CALL'
  for a in "$@"; do printf ' %s' "$a"; done
  printf '\n'
} >>"$log" 2>/dev/null || true

args=("$@")
nargs=${#args[@]}
cmd="${args[0]:-}"
sub="${args[1]:-}"
capture="${FAKE_GH_CAPTURE_DIR:-}"

# captura `-f KEY=VALUE` (body= / title=).
prev=""
for ((i = 0; i < nargs; i++)); do
  a="${args[i]}"
  if [[ "$prev" == "-f" || "$prev" == "--field" || "$prev" == "--raw-field" ]]; then
    case "$a" in
      body=*) if [[ -n "$capture" ]]; then printf '%s' "${a#body=}" >"${capture}/body"; fi ;;
      title=*) if [[ -n "$capture" ]]; then printf '%s' "${a#title=}" >"${capture}/title"; fi ;;
    esac
  fi
  prev="$a"
done

json=""
jq=""
for ((i = 0; i < nargs; i++)); do
  case "${args[i]}" in
    --json) json="${args[i+1]:-}" ;;
    --json=*) json="${args[i]#--json=}" ;;
    --jq) jq="${args[i+1]:-}" ;;
    --jq=*) jq="${args[i]#--jq=}" ;;
  esac
done

original_body="${FAKE_GH_REMOTE_BODY:-}"
if [[ -n "${FAKE_GH_REMOTE_BODY_FILE:-}" && -f "${FAKE_GH_REMOTE_BODY_FILE}" ]]; then
  original_body=$(cat "${FAKE_GH_REMOTE_BODY_FILE}")
fi
title="${FAKE_GH_REMOTE_TITLE:-}"

store_body_from_file() {
  local f=$1
  if [[ -n "$capture" && -n "$f" && -f "$f" ]]; then
    cp -- "$f" "${capture}/stored-body"
  fi
}

case "${cmd}${sub:+ $sub}" in
  "pr edit")
    is_body=no
    body_file_arg=""
    for ((i = 0; i < nargs; i++)); do
      [[ "${args[i]}" == "--body-file" || "${args[i]}" == "--body" ]] && is_body=yes
      if [[ "${args[i]}" == "--body-file" && -n "${args[i+1]:-}" ]]; then
        body_file_arg="${args[i+1]}"
      fi
    done
    if [[ "$is_body" == yes ]]; then mode="${FAKE_GH_PR_EDIT_BODY_MODE:-ok}"
    else mode="${FAKE_GH_PR_EDIT_TITLE_MODE:-ok}"; fi
    case "$mode" in
      ok)
        [[ "$is_body" == yes ]] && store_body_from_file "$body_file_arg"
        exit 0
        ;;
      ok-projectCards) echo "warning: field projectCards was removed" >&2; exit 0 ;;
      ok-classic) echo "warning: Projects (classic) is deprecated" >&2; exit 0 ;;
      projectCards) echo "GraphQL: something went wrong; projectCards is not supported" >&2; exit 1 ;;
      classic) echo "GraphQL: Projects (classic) are not supported" >&2; exit 1 ;;
      other) echo "${FAKE_GH_PR_EDIT_STDERR:-some other failure}" >&2; exit "${FAKE_GH_PR_EDIT_EXIT:-1}" ;;
    esac
    ;;
  "api -X")
    if [[ "${args[2]:-}" == "PATCH" ]]; then
      if [[ "${FAKE_GH_API_PATCH_MODE:-ok}" == "fail" ]]; then echo "REST PATCH failed" >&2; exit 1; fi
      if [[ -n "$capture" && -f "${capture}/body" ]]; then
        cp -- "${capture}/body" "${capture}/stored-body"
      fi
      exit 0
    fi
    exit 0
    ;;
  "api graphql") echo '{"data":{}}'; exit 0 ;;
  "api user") echo ada; exit 0 ;;
  "repo view") echo '{"owner":{"login":"owner"},"name":"repo"}'; exit 0 ;;
  "version")
    if [[ "${FAKE_GH_VERSION_MODE:-ok}" == "fail" ]]; then echo "no version" >&2; exit 1; fi
    printf '%s\n' "${FAKE_GH_VERSION_OUTPUT:-gh version 2.82.1}"
    exit 0
    ;;
  "pr view")
    if [[ "${FAKE_GH_PR_VIEW_MODE:-ok}" == "fail" ]]; then echo "cannot read remote" >&2; exit 1; fi
    body="$original_body"
    view_n=0
    if [[ -n "$capture" && -f "${capture}/pr-view-count" ]]; then
      view_n=$(cat "${capture}/pr-view-count")
    fi
    view_n=$((view_n + 1))
    if [[ -n "$capture" ]]; then printf '%s' "$view_n" >"${capture}/pr-view-count"; fi
    if [[ $view_n -ge 2 ]]; then
      if [[ -n "${FAKE_GH_POST_EDIT_BODY_FILE:-}" && -f "${FAKE_GH_POST_EDIT_BODY_FILE}" ]]; then
        body=$(cat "${FAKE_GH_POST_EDIT_BODY_FILE}")
      elif [[ -n "$capture" && -f "${capture}/stored-body" ]]; then
        body=$(cat "${capture}/stored-body")
      fi
    fi
    case "$jq" in
      .body) printf '%s\n' "$body"; exit 0 ;;
      .title) printf '%s\n' "$title"; exit 0 ;;
    esac
    printf '{"number":9,"reviewDecision":"","title":"%s","body":"%s","isCrossRepository":false}\n' "$title" "$body"
    exit 0
    ;;
  "pr list") exit 0 ;;
  "label list") echo ''; exit 0 ;;
  "label create") exit 0 ;;
esac
exit 0
GH
chmod +x "${work}/ghfake/gh"

GHFAKE_BIN="${work}/ghfake"
GH_CALLS="${work}/gh-calls.log"
export FAKE_GH_CAPTURE_DIR="${work}/cap"
export FAKE_GH_CALLS_LOG="$GH_CALLS"

reset_ghfake_state() {
  : >"$GH_CALLS"
  rm -f "${work}/cap/body" "${work}/cap/title" "${work}/cap/stored-body" "${work}/cap/pr-view-count"
}

# PATH sin gh para probar `gh` obligatorio (deja las herramientas base, sin gh).
for tool in bash cat dirname basename env git grep sed awk mktemp rm cmp printf tail head sort tr mkdir ln chmod uname node; do
  ln -sf "$(command -v "$tool")" "${work}/emptybin/${tool}" 2>/dev/null || true
done

# cuerpos de PR de prueba.
printf 'Cuerpo en español.\n\nCloses #5\n' >"${work}/body-closes5.md"
printf 'Closes #5\n' >"${work}/remote-closes5.md"

# ---------- 1. intento 1 + fallback REST + read-back (pr-edit-body.sh / link-pr-to-issue) ----------
for peb in "$PEB_LINK"; do
  skillname=$(basename "$(dirname "$(dirname "$peb")")")

  # gh reciente, sin error: solo `gh pr edit`, sin `api -X PATCH`, salida sin cambios.
  : >"$GH_CALLS"
  check "${skillname}: gh reciente usa gh pr edit, no api -X PATCH" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  check "${skillname}: gh reciente no llama api -X PATCH" bash -c "! grep -q 'api -X PATCH' '$GH_CALLS'"
  check "${skillname}: gh reciente llama gh pr edit 9 --body-file" bash -c "grep -q 'pr edit' '$GH_CALLS' && grep -q 'body-file' '$GH_CALLS' && grep -q '9' '$GH_CALLS'"

  # gh pr edit !=0 + stderr projectCards -> fallback REST `gh api -X PATCH ... -f body=...`.
  : >"$GH_CALLS"; rm -f "${work}/cap/body"
  check "${skillname}: gh pr edit!=0 + projectCards -> api -X PATCH repos/{owner}/{repo}/pulls/N -f body" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=projectCards FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  check "${skillname}: fallback usa api -X PATCH" bash -c "grep -q 'api' '$GH_CALLS' && grep -q 'PATCH' '$GH_CALLS'"
  check "${skillname}: fallback usa repos/{owner}/{repo}/pulls/9" bash -c "grep -qF 'repos/{owner}/{repo}/pulls/9' '$GH_CALLS'"
  check "${skillname}: fallback usa -f body=" bash -c "grep -qF -- '-f' '$GH_CALLS' && grep -qF 'body=' '$GH_CALLS'"
  check "${skillname}: el cuerpo del fallback es raw, no ejecutado" bash -c "[[ \$(cat '${work}/cap/body' 2>/dev/null) == *'Closes #5'* ]]"

  # gh pr edit !=0 + stderr `Projects (classic)` -> fallback.
  : >"$GH_CALLS"
  check "${skillname}: gh pr edit!=0 + Projects (classic) -> fallback" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=classic FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  check "${skillname}: Projects (classic) dispara api -X PATCH" bash -c "grep -q 'PATCH' '$GH_CALLS'"

  # gh pr edit !=0 sin projectCards/Projects (classic) -> propaga, NO api -X PATCH.
  : >"$GH_CALLS"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=other FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
      bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: gh pr edit!=0 sin patrón propaga" test "$nope" -eq 0
  check "${skillname}: sin patrón no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"

  # gh pr edit con projectCards pero exit 0 -> sin fallback (CB-03).
  : >"$GH_CALLS"
  check "${skillname}: projectCards con exit 0 no dispara fallback" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok-projectCards FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  check "${skillname}: projectCards+exit0 no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"
  : >"$GH_CALLS"
  check "${skillname}: Projects (classic) con exit 0 no dispara fallback" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok-classic FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  check "${skillname}: Projects (classic)+exit0 no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"

  # fallback REST !=0 -> propaga (CB-01).
  : >"$GH_CALLS"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=projectCards FAKE_GH_API_PATCH_MODE=fail \
      FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: fallback REST !=0 propaga" test "$nope" -eq 0

  # read-back remoto, no solo exit 0. `gh pr view N --json body --jq .body`, no por `gh pr edit`.
  reset_ghfake_state
  : >"$GH_CALLS"
  printf 'sin closes aquí\n' >"${work}/remote-nocloses.md"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-nocloses.md" \
      bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: gh pr edit+REST 0 pero gh pr view sin Closes #N -> error" test "$nope" -eq 0
  check "${skillname}: read-back usa gh pr view --json body --jq .body" bash -c "grep -q 'pr view' '$GH_CALLS' && grep -q 'body' '$GH_CALLS' && grep -qF '.body' '$GH_CALLS'"
  check "${skillname}: read-back no por gh pr edit" bash -c "! grep -q 'pr view.*pr edit' '$GH_CALLS'"

  # no poder releer -> error (CB-04).
  : >"$GH_CALLS"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_PR_VIEW_MODE=fail \
      bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: no se puede releer -> error" test "$nope" -eq 0

  # Closes # no cuenta; Closes #0 no; minúsculas no; texto extra no; línea propia ^Closes #[1-9][0-9]*$.
  for remoto in 'Closes #' 'Closes #0' 'Closes #5 extra' 'closes #5' ' Closes #5' 'Closes #5 y más'; do
    reset_ghfake_state
    printf 'x\n\n%s\n' "$remoto" >"${work}/remote-x.md"
    if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-x.md" \
        bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
    check "${skillname}: «${remoto}» no satisface Closes #N" test "$nope" -eq 0
  done

  # Closes #N en código/comentario no cuenta.
  reset_ghfake_state
  printf 'dentro de código:\n```\nCloses #5\n```\n<!-- Closes #5 -->\n`Closes #5`\n' >"${work}/remote-code.md"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-code.md" \
      bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: Closes #N en código/comentario no cuenta" test "$nope" -eq 0

  # CLOSES_N: exige Closes #CLOSES_N exacto; Closes #M con M!=CLOSES_N no; CLOSES_N no numérico/0 -> error sin gh.
  reset_ghfake_state
  printf 'Closes #7\n' >"${work}/remote-closes7.md"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes7.md" \
      bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: CLOSES_N exige Closes #CLOSES_N; Closes #M (M!=CLOSES_N) no" test "$nope" -eq 0
  check "${skillname}: con CLOSES_N exige Closes #CLOSES_N" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
    bash "$peb" 9 "${work}/body-closes5.md" 5
  : >"$GH_CALLS"
  for bad in 0 12x -1 abc; do
    if env PATH="${GHFAKE_BIN}:${PATH}" bash "$peb" 9 "${work}/body-closes5.md" "$bad" >/dev/null 2>&1; then nope=1; else nope=0; fi
    check "${skillname}: CLOSES_N «${bad}» no numérico/0 -> error" test "$nope" -eq 0
  done
  check "${skillname}: CLOSES_N inválido no llama a gh" test ! -s "$GH_CALLS"

  # Closes #N mínimo sin CLOSES_N: cualquier Closes #[1-9][0-9]* en línea propia.
  printf 'Closes #123\n' >"${work}/remote-closes123.md"
  check "${skillname}: sin CLOSES_N, Closes #N mínimo" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes123.md" \
    bash "$peb" 9 "${work}/body-closes5.md"

  # normalización opcional de comparación completa (RF-11, CB-07).
  reset_ghfake_state
  printf 'Cuerpo en español.\r\n\r\nCloses #5\r\n' >"${work}/body-crlf.md"
  printf 'Cuerpo en español.\n\nCloses #5' >"${work}/remote-normal.md"
  check "${skillname}: comparación normalizada opcional pasa (CRLF/salto final)" \
    env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok PR_EDIT_BODY_FULL_COMPARE=1 \
    FAKE_GH_REMOTE_BODY_FILE="${work}/remote-normal.md" bash "$peb" 9 "${work}/body-crlf.md" 5
  reset_ghfake_state
  printf 'Cuerpo distinto.\n\nCloses #5\n' >"${work}/remote-otro.md"
  if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok PR_EDIT_BODY_FULL_COMPARE=1 \
      FAKE_GH_REMOTE_BODY_FILE="${work}/remote-otro.md" bash "$peb" 9 "${work}/body-crlf.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: comparación normalizada con contenido distinto -> error" test "$nope" -eq 0

  # validación de entrada: sin llamar a gh.
  : >"$GH_CALLS"
  : >"${work}/body-empty.md"
  check "${skillname}: PR_NUMBER/BODY_FILE/CLOSES_N validados antes de gh" bash -c '
    peb=$1; body=$2; empty=$3; calls=$4; bin=$5
    ! env PATH="$bin:$PATH" bash "$peb" 0 "$body" 2>/dev/null &&
    ! env PATH="$bin:$PATH" bash "$peb" abc "$body" 2>/dev/null &&
    ! env PATH="$bin:$PATH" bash "$peb" 01 "$body" 2>/dev/null &&
    ! env PATH="$bin:$PATH" bash "$peb" 9 "$body.99" 2>/dev/null &&
    ! env PATH="$bin:$PATH" bash "$peb" 9 "$empty" 2>/dev/null &&
    ! test -s "$calls"' _ "$peb" "${work}/body-closes5.md" "${work}/body-empty.md" "$GH_CALLS" "$GHFAKE_BIN"
  check "${skillname}: PR_NUMBER [1-9][0-9]* (no 0, no 01, no alfanumérico, no vacío)" bash -c '
    peb=$1; body=$2; bin=$3
    for n in 0 00 01 -1 1.5 x ""; do ! env PATH="$bin:$PATH" bash "$peb" "$n" "$body" 2>/dev/null || exit 1; done' _ "$peb" "${work}/body-closes5.md" "$GHFAKE_BIN"

  # BODY_FILE existe/legible/no vacío; no ejecutado.
  mkdir -p "${work}/nogh"
  printf 'echo pwned >%s/pwned\nCloses #5\n' "${work}/nogh" >"${work}/body-script.md"
  : >"$GH_CALLS"
  check "${skillname}: BODY_FILE se lee, no se ejecuta" bash -c '
    peb=$1; f=$2; pwned=$3; bin=$4
    env PATH="$bin:$PATH" bash "$peb" 9 "$f" 5 2>/dev/null; test ! -e "$pwned"' \
    _ "$peb" "${work}/body-script.md" "${work}/nogh/pwned" "$GHFAKE_BIN"
  : >"$GH_CALLS"
  if env PATH="${GHFAKE_BIN}:${PATH}" bash "$peb" 9 "${work}/no-existe.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: BODY_FILE inexistente -> error sin gh" test "$nope" -eq 0
  check "${skillname}: BODY_FILE inexistente no llama a gh" test ! -s "$GH_CALLS"
  : >"$GH_CALLS"
  if env PATH="${GHFAKE_BIN}:${PATH}" bash "$peb" 9 "${work}/body-empty.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: BODY_FILE vacío -> error sin gh" test "$nope" -eq 0
  check "${skillname}: BODY_FILE vacío no llama a gh" test ! -s "$GH_CALLS"

  # stderr capturado: el stderr del intento 1 no se mezcla con la salida normal.
  : >"${work}/err.txt"
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=projectCards \
    FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" bash "$peb" 9 "${work}/body-closes5.md" 5 2>"${work}/err.txt" >/dev/null
  check "${skillname}: stderr capturado" test -f "${work}/err.txt"

  # temporales mktemp + trap; gh obligatorio; sin versión mínima.
  check "${skillname}: usa mktemp" grep -q mktemp "$peb"
  check "${skillname}: limpia temporales con trap" grep -q trap "$peb"
  check "${skillname}: TMPDIR para mktemp" grep -q TMPDIR "$peb"
  mkdir -p "${work}/tmpdir-peb"
  check "${skillname}: temporales se borran al terminar" bash -c '
    peb=$1; body=$2; remote=$3; tmp=$4; bin=$5
    env PATH="$bin:$PATH" TMPDIR="$tmp" FAKE_GH_REMOTE_BODY_FILE="$remote" bash "$peb" 9 "$body" 5 2>/dev/null
    test -z "$(ls -A "$tmp")"' _ "$peb" "${work}/body-closes5.md" "${work}/remote-closes5.md" "${work}/tmpdir-peb" "$GHFAKE_BIN"
  : >"$GH_CALLS"
  if env PATH="${work}/emptybin" bash "$peb" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
  check "${skillname}: gh obligatorio" test "$nope" -eq 0
  check "${skillname}: sin versión mínima" bash -c "! grep -qiE 'gh version|2\.82\.1' '$peb'"
done

# no duplicado Closes #N: una sola línea propia; no exige duplicar.
printf 'Closes #5\n\nresto\n' >"${work}/body-no-dup.md"
check "pr-edit-body no exige duplicar Closes #N; no rompe si ya está" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
  bash "$PEB_LINK" 9 "${work}/body-no-dup.md" 5

# ---------- 2. fallback REST --title (apply-title.sh / edit-pull-request) ----------
# gh pr edit N --title T sin error -> sin fallback; read-back gh pr view N --json title,body.
: >"$GH_CALLS"
check "apply-title gh pr edit N --title sin fallback" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=ok FAKE_GH_REMOTE_TITLE="Título nuevo" \
  bash "$APPLY_TITLE" 9 "Título nuevo"
check "apply-title usa gh pr edit N --title" bash -c "grep -q 'pr edit' '$GH_CALLS' && grep -q 'title' '$GH_CALLS'"
check "apply-title sin projectCards no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"
check "apply-title read-back gh pr view N --json title,body" bash -c "grep -q 'pr view' '$GH_CALLS' && grep -q 'title,body' '$GH_CALLS'"

# gh pr edit N --title !=0 + projectCards -> gh api -X PATCH ... -f title=T.
: >"$GH_CALLS"; rm -f "${work}/cap/title"
check "apply-title --title!=0 + projectCards -> -f title" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=projectCards FAKE_GH_REMOTE_TITLE="Título nuevo" \
  bash "$APPLY_TITLE" 9 "Título nuevo"
check "apply-title fallback api -X PATCH -f title=T" bash -c "grep -q 'PATCH' '$GH_CALLS' && grep -qF 'title=' '$GH_CALLS' && [[ \$(cat '${work}/cap/title' 2>/dev/null) == 'Título nuevo' ]]"
check "apply-title fallback repos/{owner}/{repo}/pulls/9" bash -c "grep -qF 'repos/{owner}/{repo}/pulls/9' '$GH_CALLS'"

# `Projects (classic)` dispara; resto propaga; no toca assign-*/manage-draft.
: >"$GH_CALLS"
check "apply-title Projects (classic) -> fallback" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=classic FAKE_GH_REMOTE_TITLE="Título nuevo" \
  bash "$APPLY_TITLE" 9 "Título nuevo"
check "apply-title Projects (classic) api -X PATCH" bash -c "grep -q 'PATCH' '$GH_CALLS'"
: >"$GH_CALLS"
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=other FAKE_GH_REMOTE_TITLE="Título nuevo" \
    bash "$APPLY_TITLE" 9 "Título nuevo" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-title sin patrón propaga" test "$nope" -eq 0
check "apply-title sin patrón no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"
check "apply-title no toca assign-*/manage-draft" bash -c "! grep -qE 'assign|reviewer|draft' '$GH_CALLS'"

# fallback REST !=0 propaga.
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=projectCards FAKE_GH_API_PATCH_MODE=fail \
    FAKE_GH_REMOTE_TITLE="Título nuevo" bash "$APPLY_TITLE" 9 "Título nuevo" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-title fallback REST !=0 propaga" test "$nope" -eq 0
# read-back título guardado != TITLE -> error.
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=ok FAKE_GH_REMOTE_TITLE="otro título" \
    bash "$APPLY_TITLE" 9 "Título nuevo" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-title read-back título no coincide -> error" test "$nope" -eq 0
# no poder releer -> error.
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_TITLE_MODE=ok FAKE_GH_PR_VIEW_MODE=fail \
    bash "$APPLY_TITLE" 9 "Título nuevo" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-title no se puede releer -> error" test "$nope" -eq 0
# gh obligatorio.
if env PATH="${work}/emptybin" bash "$APPLY_TITLE" 9 "Título nuevo" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-title gh obligatorio" test "$nope" -eq 0

# ---------- 3. apply-body.sh (edit-pull-request) ----------
ER_SKILL="${skills}/edit-pull-request/SKILL.md"
check "apply-body.sh existe en edit-pull-request" test -x "$APPLY_BODY"
check "apply-body read-back gh pr view N --json body" \
  bash -c "grep -q 'pr view' '$APPLY_BODY' && grep -F -e '--json body' '$APPLY_BODY'"
reset_ghfake_state
printf 'Cuerpo remoto.\n\nCloses #5\n' >"${work}/ab-remote-closes5.md"
printf 'Cuerpo nuevo.\n\nCloses #5\n' >"${work}/ab-body-closes5.md"
check "apply-body gh reciente usa gh pr edit, no api -X PATCH" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-closes5.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-closes5.md"
check "apply-body gh reciente no llama api -X PATCH" bash -c "! grep -q 'api -X PATCH' '$GH_CALLS'"
check "apply-body lee remoto antes de gh pr edit" bash -c "awk '/pr view/{v=1} /pr edit/{e=1} END{exit !(v&&e)}' '$GH_CALLS' && awk '/pr view/{if(e) exit 1; v=1} /pr edit/{e=1} END{exit !v}' '$GH_CALLS'"
reset_ghfake_state
check "apply-body gh pr edit!=0 + projectCards -> api -X PATCH -f body" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=projectCards FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-closes5.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-closes5.md"
check "apply-body fallback usa repos/{owner}/{repo}/pulls/9" bash -c "grep -qF 'repos/{owner}/{repo}/pulls/9' '$GH_CALLS'"
reset_ghfake_state
check "apply-body Projects (classic) -> fallback" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=classic FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-closes5.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-closes5.md"
reset_ghfake_state
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=other FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-closes5.md" \
    bash "$APPLY_BODY" 9 "${work}/ab-body-closes5.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body sin projectCards propaga" test "$nope" -eq 0
check "apply-body sin patrón no api -X PATCH" bash -c "! grep -q 'PATCH' '$GH_CALLS'"
reset_ghfake_state
printf 'Cuerpo en español.\n\nCloses #\n' >"${work}/ab-remote-sin-closes.md"
printf 'Cuerpo en español.\n\nCloses #\n' >"${work}/ab-body-closes-vacio.md"
check "apply-body no exige Closes #N para guardar" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-sin-closes.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-closes-vacio.md"
check "apply-body Closes # sin número permitido" bash -c "grep -qF 'Closes #' '${work}/cap/stored-body'"
reset_ghfake_state
printf 'Texto libre.\n' >"${work}/ab-remote-libre.md"
printf 'Nuevo texto.\n' >"${work}/ab-body-libre.md"
check "apply-body remoto sin Closes #N original ok" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-libre.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-libre.md"
reset_ghfake_state
printf 'Remoto.\n\nCloses #9\n' >"${work}/ab-remote-keep.md"
printf 'Nuevo.\n\nCloses #9\n' >"${work}/ab-body-keep.md"
check "apply-body conserva Closes #N del remoto original" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-keep.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-keep.md"
printf 'Sin línea de cierre.\n' >"${work}/ab-post-sin-closes.md"
reset_ghfake_state
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok \
    FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-keep.md" FAKE_GH_POST_EDIT_BODY_FILE="${work}/ab-post-sin-closes.md" \
    bash "$APPLY_BODY" 9 "${work}/ab-body-keep.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body pérdida de Closes #N original -> error" test "$nope" -eq 0
printf 'Closes #7\n' >"${work}/ab-post-closes7.md"
reset_ghfake_state
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok \
    FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-keep.md" FAKE_GH_POST_EDIT_BODY_FILE="${work}/ab-post-closes7.md" \
    bash "$APPLY_BODY" 9 "${work}/ab-body-keep.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body Closes #M distinto al remoto original -> error" test "$nope" -eq 0
reset_ghfake_state
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_PR_VIEW_MODE=fail \
    FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-sin-closes.md" \
    bash "$APPLY_BODY" 9 "${work}/ab-body-closes-vacio.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body no se puede releer tras editar -> error" test "$nope" -eq 0
reset_ghfake_state
printf 'Cuerpo en español.\r\n\r\nCloses #\r\n' >"${work}/ab-body-crlf.md"
printf 'Cuerpo en español.\n\nCloses #' >"${work}/ab-remote-normal.md"
check "apply-body comparación normalizada opcional pasa" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok PR_EDIT_BODY_FULL_COMPARE=1 \
  FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-normal.md" bash "$APPLY_BODY" 9 "${work}/ab-body-crlf.md"
reset_ghfake_state
printf 'Cuerpo distinto.\n\nCloses #\n' >"${work}/ab-remote-otro.md"
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok PR_EDIT_BODY_FULL_COMPARE=1 \
    FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-normal.md" FAKE_GH_POST_EDIT_BODY_FILE="${work}/ab-remote-otro.md" \
    bash "$APPLY_BODY" 9 "${work}/ab-body-crlf.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body comparación normalizada distinta -> error" test "$nope" -eq 0
reset_ghfake_state
: >"${work}/body-empty.md"
check "apply-body validación PR_NUMBER/BODY_FILE antes de gh" bash -c '
  ab=$1; body=$2; empty=$3; calls=$4; bin=$5
  ! env PATH="$bin:$PATH" bash "$ab" 2>/dev/null &&
  ! env PATH="$bin:$PATH" bash "$ab" 0 "$body" 2>/dev/null &&
  ! env PATH="$bin:$PATH" bash "$ab" abc "$body" 2>/dev/null &&
  ! env PATH="$bin:$PATH" bash "$ab" 9 "$body.99" 2>/dev/null &&
  ! env PATH="$bin:$PATH" bash "$ab" 9 "$empty" 2>/dev/null &&
  ! test -s "$calls"' _ "$APPLY_BODY" "${work}/ab-body-closes5.md" "${work}/body-empty.md" "$GH_CALLS" "$GHFAKE_BIN"
check "apply-body BODY_FILE se lee, no se ejecuta" bash -c '
  ab=$1; f=$2; pwned=$3; bin=$4
  env PATH="$bin:$PATH" bash "$ab" 9 "$f" 2>/dev/null; test ! -e "$pwned"' \
  _ "$APPLY_BODY" "${work}/body-script.md" "${work}/nogh/pwned" "$GHFAKE_BIN"
reset_ghfake_state
env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/ab-remote-sin-closes.md" \
  bash "$APPLY_BODY" 9 "${work}/ab-body-closes-vacio.md" >/dev/null
check "apply-body no toca assign-*/manage-draft" bash -c "! grep -qE 'assign|reviewer|draft' '$GH_CALLS'"
if env PATH="${work}/emptybin" bash "$APPLY_BODY" 9 "${work}/ab-body-closes5.md" >/dev/null 2>&1; then nope=1; else nope=0; fi
check "apply-body gh obligatorio" test "$nope" -eq 0
# Closes # sin número permitido antes de link-pr-to-issue; no se reescribe Closes # -> Closes #N aquí.
check "Closes # sin número permitido antes de link-pr-to-issue" \
  bash -c "grep -qiF 'sin número' '${skills}/edit-pull-request/SKILL.md' && grep -qiF 'no se exige' '${skills}/edit-pull-request/SKILL.md'"
check "Closes #→Closes #N solo con link-pr-to-issue" \
  bash -c "grep -qiF 'link-pr-to-issue' '${skills}/edit-pull-request/SKILL.md' && grep -qiF 'Closes #N' '${skills}/edit-pull-request/SKILL.md'"
# Closes #N conservado/repuesto; si no se conoce N, pedir al orquestador.
check "edit-pull-request Closes #N conservado/repuesto" \
  bash -c "grep -qiF 'repón' '${skills}/edit-pull-request/SKILL.md' && grep -qiF 'orquestador' '${skills}/edit-pull-request/SKILL.md'"
# no toca draft/asignación/revisiones; solo lo pedido.
check "edit-pull-request no toca assign-* ni manage-draft" bash -c "! grep -qE 'assign|reviewer|draft' '$GH_CALLS'"

# ---------- 4. link-pr-to-issue ----------
LP="${skills}/link-pr-to-issue/SKILL.md"
# gh.sh pr edit M --body-file FICHERO + pr-edit-body.sh M FICHERO N; lee gh.sh pr view M --json body --jq .body.
check "link-pr-to-issue usa gh.sh pr edit M --body-file FICHERO" grep -qF 'pr edit M --body-file FICHERO' "$LP"
check "link-pr-to-issue usa pr-edit-body.sh M FICHERO N" grep -qF 'pr-edit-body.sh' "$LP"
check "link-pr-to-issue lee gh.sh pr view M --json body --jq .body" grep -qF 'pr view M --json body --jq .body' "$LP"
check "link-pr-to-issue con GITHUB_TOKEN del .env (gh.sh)" grep -qF 'GITHUB_TOKEN' "$LP"
# pr-edit-body.sh en link-pr-to-issue: intento + fallback + read-back con CLOSES_N.
: >"$GH_CALLS"
check "link-pr-to-issue pr-edit-body.sh M FICHERO N + fallback + Closes #N verificado remoto" \
  env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=projectCards FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes5.md" \
  bash "$PEB_LINK" 9 "${work}/body-closes5.md" 5
check "link-pr-to-issue remoto Closes #N antes de dar por enlazada" bash -c "grep -q 'pr view' '$GH_CALLS' && grep -qF '.body' '$GH_CALLS'"
# Closes # sin número remoto no enlaza.
reset_ghfake_state
printf 'x\n\nCloses #\n' >"${work}/remote-closes-empty.md"
if env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_PR_EDIT_BODY_MODE=ok FAKE_GH_REMOTE_BODY_FILE="${work}/remote-closes-empty.md" \
    bash "$PEB_LINK" 9 "${work}/body-closes5.md" 5 >/dev/null 2>&1; then nope=1; else nope=0; fi
check "Closes # sin número remoto no enlaza" test "$nope" -eq 0

# Closes # -> Closes #N; Closes #N ya está no se toca; Related to #N -> Closes #N; no duplicado; número solo en Closes.
check "link-pr-to-issue conserva el resto en español" grep -qiF 'español' "$LP"
check "link-pr-to-issue si Closes #N ya está no lo dupliques" grep -qiF 'no lo dupliques' "$LP"
check "link-pr-to-issue Closes #N no se duplica" grep -qiF 'no se duplica' "$LP"
check "link-pr-to-issue Closes # sin número se rellena Closes #N" bash -c "grep -qiF 'sin número se rellena' '$LP' && grep -qF 'Closes #N' '$LP'"
check "link-pr-to-issue Related to #N -> Closes #N" grep -qF 'Related to #N' "$LP"
check "link-pr-to-issue número solo en Closes #/Closes #N" grep -qiE 'n[uú]mero.*solo.*Closes' "$LP"
# no duplicado Closes #N: read-back exige línea propia; Closes #N existente no se toca.
check "Closes #N no duplicado" bash -c "grep -qiF 'no lo dupliques' '$LP' && grep -qiF 'no se duplica' '$LP'"

# addCloseIssueReferences conservado (no sustituido por edición de cuerpo; no cerrar a mano).
check "addCloseIssueReferences conservado" grep -qF 'addCloseIssueReferences' "$LP"
check "addCloseIssueReferences api graphql" grep -qF 'api graphql' "$LP"
check "addCloseIssueReferences issueId" grep -qF 'issueId' "$LP"
check "addCloseIssueReferences pullRequestIds" grep -qF 'pullRequestIds' "$LP"
check "addCloseIssueReferences OWNER" grep -qF 'OWNER' "$LP"
check "addCloseIssueReferences REPO" grep -qF 'REPO' "$LP"
check "addCloseIssueReferences repo view --json owner,name" grep -qF 'repo view --json owner,name' "$LP"
check "addCloseIssueReferences no se sustituye por edición de cuerpo" grep -qiF 'no se sustituye por edición de cuerpo' "$LP"
check "la issue no se cierra a mano" grep -qiF 'no se cierra a mano' "$LP"
check "GitLab link-pr-to-issue sin cambios" bash -c "grep -qF 'gitlab.mjs mr edit M --body-file FICHERO' '$LP'"
# GitLab sin addCloseIssueReferences.
check "GitLab link-pr-to-issue sin addCloseIssueReferences" bash -c "! awk '/#### En GitLab/,/#### Especificación/' '$LP' | grep -qF 'addCloseIssueReferences'"

# GitLab sin cambios en edit-pull-request.
check "GitLab edit-pull-request sin cambios" \
  bash -c "grep -qF 'gitlab.mjs mr edit N --title' '${skills}/edit-pull-request/SKILL.md' && grep -qF 'gitlab.mjs mr edit N --body-file' '${skills}/edit-pull-request/SKILL.md'"

# ---------- 5. manage-pr · Hallazgo A (solo GitHub) ----------
hpr="${work}/repo"
mpbranch=5-knowledge-add-notes
mptype=knowledge
run_manage_pr() {
  local body=$1 log=$2; shift 2
  : >"$log"
  ( cd "$hpr" && env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_CALLS_LOG="$log" \
      "$MANAGE_PR" "$mpbranch" "Add notes" "$body" "$mptype" "$@" )
}

mkdir -p "${work}/hallazgo"
# cuerpo aceptado: Closes #; Closes #N; #N en ## Cómo probarlo; comentarios (HTML y dentro de código); bloques de código cercados/código en línea.
printf '## Por qué\n\nCambio.\n\n## Cómo probarlo\n\nReproduce con #42 y revisa.\n' >"${work}/hallazgo/como-probarlo.md"
printf '## Por qué\n\nCambio.\n\n<!-- referencia interna #7 -->\n\n<!--\nmulti\n#9\n-->\n\nCloses #\n' >"${work}/hallazgo/comentario.md"
printf '## Por qué\n\nCambio.\n\n```\n#123\nCloses #8\n```\n\nTexto con `#99` inline.\n\n<!-- dentro de comentario #5 -->\n\nCloses #\n' >"${work}/hallazgo/codigo.md"
printf '## Por qué\n\nCambio.\n\nCloses #\n' >"${work}/hallazgo/closes-vacio.md"
printf '## Por qué\n\nCambio.\n\nCloses #31\n' >"${work}/hallazgo/closes-num.md"

for f in como-probarlo comentario codigo closes-vacio closes-num; do
  check "manage-pr Hallazgo A acepta ${f}" run_manage_pr "${work}/hallazgo/${f}.md" "${work}/hallazgo/${f}.log"
done
# `#N` en `## Cómo probarlo`, comentarios y código aceptado.
check "manage-pr #N en ## Cómo probarlo aceptado" run_manage_pr "${work}/hallazgo/como-probarlo.md" "${work}/hallazgo/y1.log"
check "manage-pr #N en comentarios aceptado" run_manage_pr "${work}/hallazgo/comentario.md" "${work}/hallazgo/y2.log"
check "manage-pr #N en código aceptado" run_manage_pr "${work}/hallazgo/codigo.md" "${work}/hallazgo/y3.log"
check "manage-pr Closes # sin número se mantiene" run_manage_pr "${work}/hallazgo/closes-vacio.md" "${work}/hallazgo/y4.log"
check "manage-pr Closes #N se acepta y conserva" run_manage_pr "${work}/hallazgo/closes-num.md" "${work}/hallazgo/y5.log"
check "manage-pr Closes #N conserva el número" grep -qF 'Closes #31' "${work}/hallazgo/closes-num.md"

mkcase() { printf '%s' "$2" >"${work}/hallazgo/$1.md"; }
mkcase rej-issue $'## Issue\n\nCloses #\n\nEl detalle está en la issue #12.\n'
mkcase rej-issue2 $'## Issue\n\nRelated to #12\n'
mkcase rej-porque $'## Por qué\n\nArregla #12.\n\n## Cómo probarlo\n\nok\n'
mkcase rej-cambiado $'## Qué ha cambiado\n\nToca #12.\n\n## Cómo probarlo\n\nok\n'
mkcase rej-seccion $'## Otra\n\nMira #12\n'
mkcase rej-closes-extra $'Closes #12 más texto\n'
mkcase rej-num $'Nombra la #12 en prosa\n'
mkcase rej-fuera $'<!-- #5 -->\n```\n#6\n```\n\nTexto #7\n'

for c in rej-issue rej-issue2 rej-porque rej-cambiado rej-seccion rej-closes-extra rej-num rej-fuera; do
  log="${work}/hallazgo/${c}.log"
  : >"$log"
  out=$( ( cd "$hpr" && env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_CALLS_LOG="$log" \
      "$MANAGE_PR" "$mpbranch" "Add notes" "${work}/hallazgo/${c}.md" "$mptype" ) 2>&1 )
  st=$?
  check "manage-pr rechaza ${c}" test "$st" -ne 0
  check "manage-pr ${c} no llama gh pr create" bash -c "! grep -q 'pr create' '$log'"
  check "manage-pr ${c} error nombra fichero" bash -c '[[ $1 == *".md"* ]]' _ "$out"
done

# error nombra fichero + línea (base 1).
printf '## Por qué\n\nCambio.\n\nMira #12\n' >"${work}/hallazgo/linea.md"
out=$( ( cd "$hpr" && env PATH="${GHFAKE_BIN}:${PATH}" FAKE_GH_CALLS_LOG="${work}/hallazgo/linea.log" \
    "$MANAGE_PR" "$mpbranch" "Add notes" "${work}/hallazgo/linea.md" "$mptype" ) 2>&1 )
check "manage-pr error nombra fichero" bash -c '[[ $1 == *linea.md* ]]' _ "$out"
check "manage-pr error nombra línea base 1" bash -c '[[ $1 == *linea.md:5* ]]' _ "$out"
check "manage-pr error dice #N solo va en Closes #/Closes #N" bash -c '[[ $1 == *Closes* ]]' _ "$out"

# `Closes #N` no se confunde con `Closes #`.
printf 'Closes #5\n' >"${work}/hallazgo/no-confundir.md"
check "Closes #N no se confunde con Closes #" run_manage_pr "${work}/hallazgo/no-confundir.md" "${work}/hallazgo/y6.log"

# GitLab sin cambios: `grep -Eq '#[0-9]'` intacto en manage-pr.sh; sin restricciones #N nuevas.
check "GitLab manage-pr grep -Eq #[0-9] intacto" bash -c "grep -qF \"grep -Eq '#[0-9]'\" '$MANAGE_PR'"

# ---------- 6. check-status gh version < 2.82.1 (GitHub, aviso no bloqueante) ----------
reset_ghfake_state
csrepo="${work}/cs-repo"
mkdir -p "$csrepo"
( cd "$csrepo" && git init -q && git config user.email t@e.com && git config user.name T \
    && echo .env >.gitignore && echo 'GITHUB_TOKEN=token-del-env' >.env && git add .gitignore && git commit -q -m init ) 2>/dev/null

run_cs() { local bin=$1; shift; ( cd "$csrepo" && env PATH="${bin}:${PATH}" FAKE_GH_PR_VIEW_MODE=ok "$@" "$CHECK_STATUS" 2>&1 ); }

# gh version legible <2.82.1 -> aviso no bloqueante; versión instalada + 2.82.1.
status_old=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 2.68.0" ) || true
check "check-status gh version <2.82.1 aviso no bloqueante" bash -c '[[ $1 == *2.68.0* && $1 == *2.82.1* ]]' _ "$status_old"
check "check-status gh version <2.82.1 no bloqueante" bash -c '[[ $1 == *"no bloqueante"* || $1 == *"no es obligatorio"* || $1 == *"no obliga"* ]]' _ "$status_old"
check "check-status gh version <2.82.1 no obliga actualizar" bash -c '! [[ $1 == *"Hace falta"*"2.82.1"* ]]' _ "$status_old"

status_new=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 2.82.1" ) || true
status_unread=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_MODE=fail ) || true
status_ge=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 2.83.0" ) || true
status_maj=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 3.0.0" ) || true
status_junk=$( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="no hay versión" ) || true

# 2.82.1 sin aviso; >=2.82.1 sin aviso.
check "check-status gh version 2.82.1 sin aviso" bash -c '! [[ $1 == *"no bloqueante"* ]]' _ "$status_new"
check "check-status gh version >=2.82.1 sin aviso (2.83.0)" bash -c '! [[ $1 == *"no bloqueante"* ]]' _ "$status_ge"
check "check-status gh version >=2.82.1 sin aviso (3.0.0)" bash -c '! [[ $1 == *"no bloqueante"* ]]' _ "$status_maj"
# no legible sin aviso.
check "check-status gh version no legible sin aviso (falla)" bash -c '! [[ $1 == *"no bloqueante"* ]]' _ "$status_unread"
check "check-status gh version no legible sin aviso (formato)" bash -c '! [[ $1 == *"no bloqueante"* ]]' _ "$status_junk"
# código de salida sin cambios.
( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 2.68.0" >/dev/null 2>&1 ); old_exit=$?
( run_cs "${work}/ghfake" env FAKE_GH_VERSION_OUTPUT="gh version 2.82.1" >/dev/null 2>&1 ); new_exit=$?
( run_cs "${work}/ghfake" env FAKE_GH_VERSION_MODE=fail >/dev/null 2>&1 ); unread_exit=$?
check "check-status gh version no cambia el código de salida" test "$old_exit" -eq "$new_exit"
check "check-status gh version no legible no cambia el código de salida" test "$unread_exit" -eq "$new_exit"
# salida sin cambios salvo el aviso.
norm_old=$(printf '%s\n' "$status_old" | grep -v 'no bloqueante')
check "check-status salida sin cambios salvo aviso gh version" test "$norm_old" = "$status_new"

# gh obligatorio; no mínimo (2.68.x funciona); no `gh 2.82.1` mínimo.
status_nogh=$( ( cd "$csrepo" && env PATH="${work}/emptybin" "$CHECK_STATUS" 2>&1 ) ) || true
check "check-status gh obligatorio" bash -c '[[ $1 == *"no instalado"* && $1 == *"Hace falta"* ]]' _ "$status_nogh"
check "check-status no fija gh 2.82.1 mínimo" bash -c '! [[ $1 == *"Hace falta"*"2.82.1"* ]]' _ "$status_nogh"
# no se cambia token/cuenta/gh-requerido ni resto.
check "check-status sigue informando token" bash -c '[[ $1 == *"Token de GitHub"* ]]' _ "$status_new"
check "check-status sigue informando cuenta" bash -c '[[ $1 == *"GitHub CLI"* ]]' _ "$status_new"
check "check-status sigue llegando al final" bash -c '[[ $1 == *"Sin seguimiento"* ]]' _ "$status_new"
check "check-status gh version no cambia GitHub CLI" bash -c '[[ $1 == *"GitHub CLI"* ]]' _ "$status_old"

# no usar gh real: gh falso en PATH.
check "no usar gh real (gh falso en PATH)" test -x "${work}/ghfake/gh"

# GitLab no aplica: el aviso gh version solo vive en la rama forge==github.
check "check-status GitLab no aplica gh version" \
  bash -c "grep -qE 'forge.*github' '$CHECK_STATUS' && ! awk '/forge.*gitlab/,/forge.*github/' '$CHECK_STATUS' | grep -qiF 'no bloqueante'"
check "check-status GitLab no menciona gh version ni 2.82.1" \
  bash -c "! awk '/forge.*gitlab/,/forge.*github/' '$CHECK_STATUS' | grep -qE 'gh version|2\.82\.1'"

# ---------- 7. sin gh real, sin red, gh.sh igual ----------
check "gh.sh idéntico en las skills" bash -c '
  ref='"${skills}/link-pr-to-issue/scripts/gh.sh"'
  for s in link-pr-to-issue edit-pull-request; do cmp -s "$ref" '"${skills}"'/$s/scripts/gh.sh || exit 1; done'
check "GitLab sin cambios: gitlab.mjs igual por skill" bash -c '
  ref='"${skills}/link-pr-to-issue/scripts/gitlab.mjs"'
  for s in edit-pull-request manage-pr; do cmp -s "$ref" '"${skills}"'/$s/scripts/gitlab.mjs || exit 1; done'


echo
if [[ $failures -eq 0 ]]; then
  echo "Todo bien."
else
  echo "${failures} comprobaciones fallidas."
  exit 1
fi
