#!/usr/bin/env bash
# Aplica el cuerpo nuevo de una pull request en GitHub con fallback REST y verificación read-back.
# Uso: pr-edit-body.sh PR_NUMBER BODY_FILE [CLOSES_N]
#   PR_NUMBER  número de la pull request ([1-9][0-9]*).
#   BODY_FILE  fichero legible con el cuerpo nuevo completo. Se lee, no se ejecuta.
#   CLOSES_N   opcional; número [1-9][0-9]*. Con él se exige la línea propia `Closes #CLOSES_N`.
#
# Intento 1: `gh pr edit N --body-file F` (gh.sh, GITHUB_TOKEN del .env, no la sesión de gh).
# Fallback REST si el intento 1 sale distinto de 0 y stderr contiene `projectCards` o `Projects (classic)`:
#   `gh api -X PATCH repos/{owner}/{repo}/pulls/N -f body=<contenido de BODY_FILE>`
# (`-f`, string crudo, no ejecutado; `{owner}`/`{repo}` placeholders que rellena gh).
# Lo demás se propaga; el patrón exige salida != 0. `gh` obligatorio; sin versión mínima.
#
# Read-back remoto, no solo código de salida: tras aplicar, `gh pr view N --json body --jq .body`
# (no por `gh pr edit`) y exige al menos una línea propia `Closes #[1-9][0-9]*$`
# fuera de bloques de código y comentarios HTML; con CLOSES_N, `Closes #CLOSES_N`.
# `Closes #` sin número no cuenta. No se puede releer o falta `Closes #N` → error.
# Comparación completa normalizada opcional: PR_EDIT_BODY_FULL_COMPARE=1 compara el cuerpo remoto
# con BODY_FILE normalizado (CRLF/LF, salto final, espacios); no sustituye a `Closes #N`.
#
# No toca assign-*, manage-draft ni gh pr create. GitLab no usa este script.

set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=gh.sh
source "${here}/gh.sh"

if [[ $# -lt 2 || $# -gt 3 ]]; then
  echo "Uso: pr-edit-body.sh PR_NUMBER BODY_FILE [CLOSES_N]" >&2
  exit 1
fi

pr_number=$1
body_file=$2
closes_n=${3:-}

# --- Validación de entrada: cualquier fallo → stderr, exit 1, sin llamar a gh. ---

if [[ ! "$pr_number" =~ ^[1-9][0-9]*$ ]]; then
  echo "PR_NUMBER tiene que ser un número de pull request [1-9][0-9]*: ${pr_number}." >&2
  exit 1
fi
if [[ ! -f "$body_file" || ! -r "$body_file" ]]; then
  echo "El fichero del cuerpo debe existir y ser legible: ${body_file}." >&2
  exit 1
fi
if [[ ! -s "$body_file" ]]; then
  echo "El fichero del cuerpo está vacío: ${body_file}." >&2
  exit 1
fi
if [[ -n "$closes_n" && ! "$closes_n" =~ ^[1-9][0-9]*$ ]]; then
  echo "CLOSES_N tiene que ser un número [1-9][0-9]*: ${closes_n}." >&2
  exit 1
fi

# --- gh obligatorio. ---
if ! command -v gh >/dev/null 2>&1; then
  echo "gh no está instalado. En GitHub hace falta gh." >&2
  exit 1
fi

load_github_token

tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/pr-edit-body.XXXXXX")
trap 'rm -rf "$tmpdir"' EXIT

stderr1="${tmpdir}/stderr-1"
stderr2="${tmpdir}/stderr-2"
remote_body="${tmpdir}/remote-body"

# --- Fallo de gh con Projects (classic): stderr contiene projectCards o `Projects (classic)`. ---
classic_projects_failure() {
  grep -Eq 'projectCards|Projects \(classic\)' "$1"
}

# --- Normalización del cuerpo: CRLF/LF, salto final, espacios irrelevantes. ---
normalize_body() {
  local file=$1
  awk '
    { sub(/\r$/, ""); sub(/[ \t]+$/, ""); lines[NR] = $0 }
    END {
      n = NR
      while (n > 0 && lines[n] == "") n--
      start = 1
      while (start <= n && lines[start] == "") start++
      for (i = start; i <= n; i++) print lines[i]
    }
  ' "$file"
}

# --- Marcadores de código/comentarios para no confundir contenido literal. ---

in_fence=0
in_comment=0
fence_char=''
visible=''

# Quita los comentarios HTML <!-- ... --> (también multi-línea); deja el resto en `visible`.
strip_html_comments() {
  local s=$1
  visible=''
  while true; do
    if [[ $in_comment -eq 1 ]]; then
      if [[ "$s" == *'-->'* ]]; then
        s=${s#*'-->'}
        in_comment=0
      else
        return 0
      fi
    elif [[ "$s" == *'<!--'* ]]; then
      visible+=${s%%'<!--'*}
      s=${s#*'<!--'}
      in_comment=1
    else
      visible+=$s
      return 0
    fi
  done
}

# Quita el código en línea `...` de la línea; imprime lo visible.
strip_inline_code() {
  local s=$1 out='' rest=''
  while [[ -n "$s" ]]; do
    if [[ "$s" == *'`'* ]]; then
      out+=${s%%'`'*}
      rest=${s#*'`'}
      if [[ "$rest" == *'`'* ]]; then
        s=${rest#*'`'}
      else
        # backtick sin cerrar: el resto no es código
        out+='`'$rest
        s=''
      fi
    else
      out+=$s
      s=''
    fi
  done
  printf '%s' "$out"
}

ltrim() { local s=$1; printf '%s' "${s#"${s%%[![:space:]]*}"}"; }
rtrim() { local s=$1; printf '%s' "${s%"${s##*[![:space:]]}"}"; }

# --- Verificación read-back: línea propia `Closes #[1-9][0-9]*$` fuera de código/comentarios. ---
# has_own_closes_line FILE [CLOSES_N]
has_own_closes_line() {
  local file=$1 want=${2:-}
  local line trimmed vtrim scanned n=''
  in_fence=0
  in_comment=0
  fence_char=''
  while IFS= read -r line || [[ -n "$line" ]]; do
    line=${line%$'\r'}
    trimmed=$(rtrim "$(ltrim "$line")")
    if [[ $in_fence -eq 1 ]]; then
      if [[ "${trimmed:0:3}" == "$fence_char$fence_char$fence_char" ]]; then
        in_fence=0
      fi
      continue
    fi
    strip_html_comments "$line"
    vtrim=$(rtrim "$(ltrim "$visible")")
    if [[ "${vtrim:0:3}" == '```' || "${vtrim:0:3}" == '~~~' ]]; then
      fence_char=${vtrim:0:1}
      in_fence=1
      continue
    fi
    scanned=$(rtrim "$(strip_inline_code "$visible")")
    if [[ "$scanned" =~ ^Closes\ #[1-9][0-9]*$ ]]; then
      n=${scanned#Closes #}
      if [[ -z "$want" || "$n" == "$want" ]]; then
        return 0
      fi
    fi
  done <"$file"
  return 1
}

# =========================================================================
# 1. Intento 1 + fallback REST.
# =========================================================================

set +e
gh pr edit "$pr_number" --body-file "$body_file" 2>"$stderr1"
status=$?
set -e

if [[ $status -ne 0 ]]; then
  if classic_projects_failure "$stderr1"; then
    # Fallback REST: cuerpo raw con -f, no ejecutado. Marca final para conservar saltos del fichero.
    body_content=$(cat -- "$body_file"; printf '.')
    body_content=${body_content%.}
    set +e
    gh api -X PATCH "repos/{owner}/{repo}/pulls/${pr_number}" -f body="$body_content" 2>"$stderr2"
    status2=$?
    set -e
    if [[ $status2 -ne 0 ]]; then
      echo "gh pr edit falló con Projects (classic)/projectCards y el fallback REST también falló." >&2
      cat "$stderr1" >&2
      cat "$stderr2" >&2
      exit "$status2"
    fi
  else
    # Propagar el resto: sin projectCards/Projects (classic), no REST.
    cat "$stderr1" >&2
    exit "$status"
  fi
fi

# =========================================================================
# 2. Read-back remoto (no por gh pr edit).
# =========================================================================

set +e
gh pr view "$pr_number" --json body --jq .body >"$remote_body" 2>"$stderr2"
status=$?
set -e
if [[ $status -ne 0 ]]; then
  echo "No se pudo releer la pull request ${pr_number} tras editar el cuerpo; no se da por aplicado." >&2
  cat "$stderr2" >&2
  exit 1
fi

if ! has_own_closes_line "$remote_body" "$closes_n"; then
  if [[ -n "$closes_n" ]]; then
    echo "Verificación read-back fallida: el cuerpo remoto no tiene una línea propia 'Closes #${closes_n}' (Closes #[1-9][0-9]*\$). No se da por aplicado." >&2
  else
    echo "Verificación read-back fallida: el cuerpo remoto no tiene una línea propia 'Closes #N' (Closes #[1-9][0-9]*\$, mínimo Closes #N; Closes # sin número no cuenta). No se da por aplicado." >&2
  fi
  exit 1
fi

# =========================================================================
# 3. Comparación completa normalizada opcional.
# =========================================================================

if [[ "${PR_EDIT_BODY_FULL_COMPARE:-0}" == 1 ]]; then
  if ! cmp -s <(normalize_body "$body_file") <(normalize_body "$remote_body"); then
    echo "Verificación read-back fallida: el cuerpo remoto normalizado no coincide con BODY_FILE. No se da por aplicado." >&2
    exit 1
  fi
fi
