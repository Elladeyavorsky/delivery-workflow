// Lote: issues de un plan, cada una en su worktree, y los scripts que lo preparan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_DIR = join(root, ".apm/skills/delivery-workflow");
const SKILL = join(SKILL_DIR, "SKILL.md");
const referencesDir = join(SKILL_DIR, "references");

// Sección «Lote» de references/flows.md, hasta la sección siguiente o el final.
const loteSection = () => {
  const flows = readFileSync(join(referencesDir, "flows.md"), "utf8");
  return flows.split("## Lote")[1]?.split(/\n## /)[0] ?? "";
};

test("lote_crea_issues_y_worktrees_solo_en_team_mode", () => {
  const lote = loteSection();
  assert.ok(lote, "flows.md debe tener la sección Lote");
  assert.match(lote, /Solo en team mode: con `Mode: simple`, para/);
  assert.match(lote, /no ejecuta ningún ciclo/);
  assert.match(lote, /créalas solo cuando la persona la confirme/);
  assert.match(lote, /`manage-issue` para cada una/);
  assert.match(lote, /`Depende de: #N`/);
  assert.match(lote, /`pull-changes` una vez/);
  assert.match(lote, /`manage-branch` con número, tipo, descripción y `--worktree`/);
  assert.match(lote, /línea `Dependencias:`/);
  assert.match(lote, /pasos 5 a 8 de «Dejarla escrita»/);
  assert.match(lote, /«continúa #N»/);
  assert.match(lote, /«abre el worktree de #N»/);
});

test("lote_en_el_orquestador_y_continuar_una_issue", () => {
  const skill = readFileSync(SKILL, "utf8");
  const description = skill.match(/^description: "(.*)"$/m)?.[1] ?? "";
  assert.match(description, /crear las issues de un plan/);
  assert.match(skill, /\*\*Crear las issues de un plan \(lote\):\*\*[^\n]*Lee y sigue «Lote» de `references\/flows\.md`/);
  assert.match(skill, /El chat del lote es la excepción en `Mode: team`/);
  assert.match(skill, /\*\*Continuar una issue:\*\*[^\n]*una issue de un lote en su worktree, que llega con su rama y su pull request en draft/);
  const flows = readFileSync(join(referencesDir, "flows.md"), "utf8");
  assert.match(flows.split("\n")[2], /`Lote`/, "la cabecera de flows.md nombra Lote");
});

test("manage_branch_worktree_y_pull_changes_documentados", () => {
  const branch = readFileSync(join(root, ".apm/skills/manage-branch/SKILL.md"), "utf8");
  const pull = readFileSync(join(root, ".apm/skills/pull-changes/SKILL.md"), "utf8");
  const issue = readFileSync(join(root, ".apm/skills/manage-issue/SKILL.md"), "utf8");
  assert.match(branch, /\[--worktree\[=RUTA\]\]/);
  assert.match(branch, /`\.\.\/<repositorio>-<NUMERO>`/);
  assert.match(branch, /`Worktree: RUTA`/);
  assert.match(branch, /`Dependencias: COMANDO`/);
  assert.match(pull, /abierta en otro worktree/);
  assert.match(issue, /`Depende de: #N`/);
});
