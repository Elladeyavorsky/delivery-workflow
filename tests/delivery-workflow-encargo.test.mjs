// Formato fijo del encargo (TASK-03 / Escenario 5): patrón en orquestador y agentes del ciclo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_DIR = join(root, ".apm/skills/delivery-workflow");
const referencesDir = join(SKILL_DIR, "references");
// La skill entera: SKILL.md y los ficheros de references/.
const readSkill = () =>
  [join(SKILL_DIR, "SKILL.md"), ...(existsSync(referencesDir) ? readdirSync(referencesDir).sort().map((f) => join(referencesDir, f)) : [])]
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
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
  const skill = readSkill();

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

test("cierre_de_bloque_documentacion_sesion_nueva_y_checklist", () => {
  const skill = readSkill();
  const agent = readFileSync(join(AGENTS, "concept-developer.agent.md"), "utf8");

  assert.ok(
    skill.includes("El encargo de documentación final del cierre (paso 3.1) es la excepción: se abre siempre en sesión nueva"),
    "SKILL: el encargo de cierre se abre en sesión nueva",
  );
  assert.ok(
    skill.includes("`concept-developer` **en sesión nueva**, una sola vez, con el encargo de cierre"),
    "SKILL: concept-developer en sesión nueva para el cierre",
  );
  assert.ok(
    skill.includes("Antes de cerrar su task de documentación, cruza la tabla `## Documentos` de `AGENTS.md`"),
    "SKILL: checklist de cruce de la tabla de documentos",
  );
  assert.ok(
    skill.includes("también `docs/security.md` y `docs/system-card.md` si figuran"),
    "SKILL: no olvidar security.md y system-card.md",
  );
  assert.ok(
    skill.includes("dice en el reporte qué ficheros comprobó, cuáles cambió y cuáles dejó igual con su motivo"),
    "SKILL: el reporte lista comprobados, cambiados y sin cambios con motivo",
  );
  assert.ok(skill.includes("**Cierre del bloque:** No gasta ronda."), "SKILL: la literal del cierre sigue intacta");

  assert.ok(
    agent.includes("este encargo llega siempre en sesión nueva, aunque el orquestador pueda continuarte"),
    "concept-developer: el encargo de cierre llega en sesión nueva",
  );
  assert.ok(
    agent.includes("Antes de cerrar tu task de documentación, cruza la tabla `## Documentos` de `AGENTS.md`"),
    "concept-developer: checklist de cruce de la tabla de documentos",
  );
  assert.ok(
    agent.includes("No dejes sin revisar `docs/security.md` ni `docs/system-card.md` cuando figuren en la tabla"),
    "concept-developer: no dejar sin revisar security.md y system-card.md",
  );
  assert.ok(
    agent.includes("los ficheros de documentación comprobados, los que has cambiado y los que has dejado igual con su motivo"),
    "concept-developer: el reporte lista comprobados, cambiados y sin cambios con motivo",
  );
});
