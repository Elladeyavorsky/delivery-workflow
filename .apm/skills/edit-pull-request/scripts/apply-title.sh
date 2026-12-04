#!/usr/bin/env bash
# Cambia el título de una pull request en GitHub con fallback REST y verificación read-back.
# Uso: apply-title.sh PR_NUMBER TITLE
#
# Intento 1: `gh pr edit N --title T` (gh.sh, GITHUB_TOKEN del .env, no la sesión de gh).
# Fallback REST si el intento 1 sale distinto de 0 y stderr contiene `projectCards` o `Projects (classic)`:
#   `gh api -X PATCH repos/{owner}/{repo}/pulls/N -f title=T`
# Lo demás se propaga; el patrón exige salida != 0. `gh` obligatorio; sin versión mínima.
#
# Read-back remoto, no solo código de salida: `gh pr view N --json title,body`
# (no por `gh pr edit`) y verifica que el título guardado es TITLE.
# No toca assign-*, manage-draft, assign-author, assign-reviewers ni gh pr create. GitLab no usa este script.

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=gh.sh
source "${here}/gh.sh"

if [[ $# -ne 2 ]]; then
  echo "Uso: apply-title.sh PR_NUMBER TITLE" >&2
  exit 1
fi

pr_number=$1
title=$2

if [[ ! "$pr_number" =~ ^[1-9][0-9]*$ ]]; then
  echo "PR_NUMBER tiene que ser un número de pull request [1-9][0-9]*: ${pr_number}." >&2
  exit 1
fi

if ! command -v gh >/dev/null 2>&1; then
  echo "gh no está instalado. En GitHub hace falta gh." >&2
  exit 1
fi

load_github_token

tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/apply-title.XXXXXX")
trap 'rm -rf "$tmpdir"' EXIT

stderr="${tmpdir}/stderr"

# Fallo de gh con Projects (classic): stderr contiene projectCards o `Projects (classic)`.
classic_projects_failure() {
  grep -Eq 'projectCards|Projects \(classic\)' "$1"
}

set +e
gh pr edit "$pr_number" --title "$title" 2>"$stderr"
status=$?
set -e

if [[ $status -ne 0 ]]; then
  if classic_projects_failure "$stderr"; then
    set +e
    gh api -X PATCH "repos/{owner}/{repo}/pulls/${pr_number}" -f title="$title" 2>>"$stderr"
    status2=$?
    set -e
    if [[ $status2 -ne 0 ]]; then
      echo "gh pr edit falló con Projects (classic)/projectCards y el fallback REST también falló." >&2
      cat "$stderr" >&2
      exit "$status2"
    fi
  else
    cat "$stderr" >&2
    exit "$status"
  fi
fi

# Read-back remoto (no por gh pr edit): `gh pr view N --json title,body`.
set +e
saved_title=$(gh pr view "$pr_number" --json title,body --jq .title 2>"$stderr")
status=$?
set -e
if [[ $status -ne 0 ]]; then
  echo "No se pudo releer la pull request ${pr_number} tras editar el título; no se da por aplicado." >&2
  cat "$stderr" >&2
  exit 1
fi
saved_title=${saved_title%$'\n'}
if [[ "$saved_title" != "$title" ]]; then
  echo "Verificación read-back fallida: el título guardado no es '${title}'. No se da por aplicado." >&2
  exit 1
fi
