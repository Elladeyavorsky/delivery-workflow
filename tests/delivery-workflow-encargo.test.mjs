// Formato fijo del encargo (TASK-03 / Escenario 5): patrón en orquestador y agentes del ciclo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = join(root, ".apm/skills/delivery-workflow/SKILL.md");
const AGENTS = join(root, ".apm/agents");

const CYCLE_AGENTS = [
  "code-developer.agent.md",
  "code-tester.agent.md",
  "concept-developer.agent.md",
  "concept-tester.agent.md",
  "legal-advisor.agent.md",
];

const PARSE_PATTERNS = [
  String.raw`^Issue:\s+([1-9][0-9]*)\s*$`,
  String.raw`^Huella:\s+([0-9a-f]+)\s*$`,
  String.raw`^Ronda:\s+(0|[1-9]|cierre)\s*$`,
  String.raw`^Task:\s+((?:TASK-[0-9]{2}(?:\s+TASK-[0-9]{2})*)|-)\s*$`,
];

const BLOCK_KEYS = ["Issue:", "Huella:", "Ronda:", "Task:"];

test("formato_fijo_issue_huella_ronda_task", () => {
  const skill = readFileSync(SKILL, "utf8");

  assert.match(skill, /#### Formato del encargo/);
  for (const key of BLOCK_KEYS) {
    assert.ok(skill.includes(key), `SKILL debe incluir la clave ${key}`);
  }
  for (const pattern of PARSE_PATTERNS) {
    assert.ok(skill.includes(pattern), `SKILL debe incluir el patrón de parseo ${pattern}`);
  }
  assert.ok(skill.includes("<!-- Ronda N -->"), "SKILL debe correlacionar con <!-- Ronda N -->");
  assert.ok(skill.includes("<!-- Cierre -->"), "SKILL debe correlacionar con <!-- Cierre -->");
  assert.match(
    skill,
    /No usa el nombre de la rama para correlacionar/,
    "SKILL no debe correlacionar por nombre de rama",
  );

  const agents = readdirSync(AGENTS).filter((f) => f.endsWith(".agent.md"));
  for (const file of CYCLE_AGENTS) {
    assert.ok(agents.includes(file), `falta agente del ciclo ${file}`);
    const text = readFileSync(join(AGENTS, file), "utf8");
    for (const key of BLOCK_KEYS) {
      assert.ok(text.includes(`\`${key}\``) || text.includes(key), `${file}: debe citar ${key}`);
    }
    assert.match(text, /Formato del encargo/, `${file}: debe remite a Formato del encargo`);
  }
});
