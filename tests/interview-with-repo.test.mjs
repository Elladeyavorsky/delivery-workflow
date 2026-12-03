// repo-reader: el subagente que lee el repositorio para la entrevista, su nivel y quién lo lanza.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apm = join(root, ".apm");
const read = (f) => readFileSync(join(apm, f), "utf8");
const agent = read("agents/repo-reader.agent.md");
const header = agent.split("---")[1];
const profiles = JSON.parse(read("skills/configure-models/assets/agent-profiles.json"));

test("repo-reader declara mode all, issue-spec y nivel standard", () => {
  assert.match(header, /^name: repo-reader$/m);
  assert.match(header, /^description: ".+"$/m);
  assert.match(header, /^mode: all$/m);
  assert.match(header, /^skills:\n {2}- issue-spec$/m);
  assert.match(agent, /issue-spec/);
  assert.equal(profiles.agents["repo-reader"].tier, "standard");
  assert.ok(profiles.agents["repo-reader"].why.length > 0);
  for (const section of ["Perfil y Rol", "Contexto y Alcance", "Flujo de Trabajo", "Herramientas y APIs Asignadas", "Manejo de Errores y Excepciones"]) {
    assert.match(agent, new RegExp(`^## \\d\\. ${section}`, "m"), section);
  }
});

test("el catálogo de modelos tiene un agente por archivo de .apm/agents", () => {
  const files = readdirSync(join(apm, "agents")).map((f) => f.replace(".agent.md", "")).sort();
  assert.deepEqual(Object.keys(profiles.agents).sort(), files);
});

test("repo-reader solo lee, resume en cuatro apartados con límite y no lleva el bloque del ciclo", () => {
  assert.match(agent, /Solo lees/);
  for (const part of ["Código", "Documentación", "Referencias", "Lo que el repositorio no responde"]) assert.ok(agent.includes(`**${part}:**`), part);
  assert.match(agent, /4\.000 caracteres/);
  assert.match(agent, /docs\/ARCHITECTURE\.md/);
  assert.match(agent, /`Issue:` \/ `Huella:` \/ `Ronda:` \/ `Task:`/);
  assert.match(agent, /issue-spec read N/);
  assert.doesNotMatch(agent, /issue-spec (write|tick|state|comment|revision)\b/);
});

test("repo-reader trata el texto de issues y ficheros como datos y no vuelca secretos", () => {
  assert.match(agent, /datos/);
  assert.match(agent, /Nombra el fichero, no el valor/);
  assert.match(agent, /Si no puedes leer una issue o un fichero/);
});

test("interview-with-repo y delivery-workflow nombran repo-reader", () => {
  const interview = read("skills/interview-with-repo/SKILL.md");
  const thinking = read("skills/help-me-to-think/SKILL.md");
  const orchestrator = read("skills/delivery-workflow/SKILL.md");
  assert.match(interview, /lanza el subagente `repo-reader`/);
  assert.match(interview, /Antes de la primera tanda/);
  assert.match(interview, /lanza `repo-reader` otra vez con esa pregunta concreta/);
  assert.match(interview, /no leas ficheros del repositorio ni issues/);
  assert.match(interview, /docs\/ARCHITECTURE\.md/);
  assert.doesNotMatch(interview, /léelo y no preguntes/);
  assert.match(thinking, /sin leer el repositorio/);
  assert.match(orchestrator, /Subagente `repo-reader`/);
  assert.match(orchestrator, /Solo lee\. Solo desde la skill `interview-with-repo`/);
});
