// Los comandos de las skills: cada skill de .apm/skills/ tiene su .apm/prompts/<skill>.prompt.md
// y el generador los mantiene al día.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CommandsError, DEFAULT_ROOT, diffPrompts, expectedPrompts, promptText, readSkillHeader, run,
} from "../.github/scripts/generate-skill-commands.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Un paquete mínimo: cada skill con su cabecera.
function packageWith(skills) {
  const dir = mkdtempSync(join(tmpdir(), "skill-commands-"));
  for (const [name, header] of Object.entries(skills)) {
    mkdirSync(join(dir, ".apm", "skills", name), { recursive: true });
    writeFileSync(join(dir, ".apm", "skills", name, "SKILL.md"), `---\n${header}\n---\n\n# ${name}\n`);
  }
  return dir;
}
const header = (name, description = `Hace ${name}.`) => `name: ${name}\ndescription: "${description}"`;

test("el generador apunta a la raíz de este repositorio", () => {
  assert.equal(DEFAULT_ROOT, root);
});

test("cada skill del paquete tiene su comando y ningún comando queda sin skill", () => {
  const diff = diffPrompts(root);
  assert.deepEqual(diff, { missing: [], extra: [], different: [] },
    "ejecuta node .github/scripts/generate-skill-commands.mjs y sube los cambios");
  assert.ok(expectedPrompts(root).size > 0);
});

test("el comando lleva la descripción de la skill y carga la skill por su nombre", () => {
  for (const [name, text] of expectedPrompts(root)) {
    const skill = readSkillHeader(join(root, ".apm", "skills", name, "SKILL.md"));
    const file = readFileSync(join(root, ".apm", "prompts", `${name}.prompt.md`), "utf8");
    assert.equal(file, text);
    assert.ok(file.startsWith(`---\ndescription: ${skill.description}\n---\n`), name);
    assert.ok(file.includes(`la skill \`${name}\``), name);
    assert.ok(file.includes("$ARGUMENTS"), name);
  }
});

test("un comando sale de la skill: nombre, descripción y argumentos", () => {
  assert.equal(
    promptText({ name: "demo", description: '"Hace demo."' }),
    '---\ndescription: "Hace demo."\n---\n\nCarga la skill `demo` y ejecútala con estos argumentos: $ARGUMENTS\n',
  );
});

test("--check dice qué comando falta, cuál sobra y cuál no coincide", () => {
  const dir = packageWith({ alfa: header("alfa"), beta: header("beta"), gamma: header("gamma") });
  run([], { root: dir });
  assert.equal(run(["--check"], { root: dir }), "Los comandos están al día con las skills.");

  rmPrompt(dir, "alfa");
  writeFileSync(join(dir, ".apm", "prompts", "fantasma.prompt.md"), promptText({ name: "fantasma", description: '"Ya no existe."' }));
  writeFileSync(join(dir, ".apm", "prompts", "beta.prompt.md"), "editado a mano\n");
  assert.deepEqual(diffPrompts(dir), { missing: ["alfa"], extra: ["fantasma"], different: ["beta"] });
  assert.throws(() => run(["--check"], { root: dir }), (e) => {
    assert.ok(e instanceof CommandsError);
    for (const line of ["falta .apm/prompts/alfa.prompt.md", "sobra .apm/prompts/fantasma.prompt.md", "no coincide con la skill beta"]) {
      assert.ok(e.message.includes(line), line);
    }
    return true;
  });
  assert.equal(existsSync(join(dir, ".apm", "prompts", "alfa.prompt.md")), false, "--check no escribe");
});

test("sin opciones repone lo que falta, corrige lo que difiere y borra lo que sobra", () => {
  const dir = packageWith({ alfa: header("alfa"), beta: header("beta") });
  run([], { root: dir });
  rmPrompt(dir, "alfa");
  writeFileSync(join(dir, ".apm", "prompts", "fantasma.prompt.md"), promptText({ name: "fantasma", description: '"Ya no existe."' }));
  writeFileSync(join(dir, ".apm", "prompts", "beta.prompt.md"), "editado a mano\n");

  assert.equal(run([], { root: dir }), "Comandos escritos: 2. Borrados: 1.");
  assert.deepEqual(diffPrompts(dir), { missing: [], extra: [], different: [] });
  assert.equal(existsSync(join(dir, ".apm", "prompts", "fantasma.prompt.md")), false);
});

test("un comando escrito a mano, sin skill, no se señala ni se borra", () => {
  const dir = packageWith({ alfa: header("alfa") });
  run([], { root: dir });
  const propio = join(dir, ".apm", "prompts", "propio.prompt.md");
  writeFileSync(propio, "---\ndescription: Mío\n---\n\nHaz lo mío.\n");

  assert.deepEqual(diffPrompts(dir), { missing: [], extra: [], different: [] });
  assert.equal(run(["--check"], { root: dir }), "Los comandos están al día con las skills.");
  run([], { root: dir });
  assert.equal(readFileSync(propio, "utf8"), "---\ndescription: Mío\n---\n\nHaz lo mío.\n");
});

test("una skill nueva sin comando hace fallar --check con su nombre", () => {
  const dir = packageWith({ alfa: header("alfa") });
  run([], { root: dir });
  mkdirSync(join(dir, ".apm", "skills", "nueva"));
  writeFileSync(join(dir, ".apm", "skills", "nueva", "SKILL.md"), `---\n${header("nueva")}\n---\n`);
  assert.throws(() => run(["--check"], { root: dir }), /falta \.apm\/prompts\/nueva\.prompt\.md/);
});

test("una cabecera mal escrita para el generador da un error que dice dónde", () => {
  const noName = packageWith({ alfa: 'description: "Hace alfa."' });
  assert.throws(() => run(["--check"], { root: noName }), /faltan name o description/);

  const wrongFolder = packageWith({ alfa: header("otro") });
  assert.throws(() => run(["--check"], { root: wrongFolder }), /name es «otro» y la carpeta se llama «alfa»/);

  const unquoted = packageWith({ alfa: "name: alfa\ndescription: Hace alfa." });
  assert.throws(() => run(["--check"], { root: unquoted }), /entre comillas y en una sola línea/);
});

test("--root sin ruta da un error claro", () => {
  assert.throws(() => run(["--root"]), /--root pide una ruta/);
});

test(".gitignore ignora los comandos que APM copia en cada herramienta", () => {
  const ignored = readFileSync(join(root, ".gitignore"), "utf8").split("\n");
  for (const line of [".opencode/", ".claude/commands/", ".cursor/commands/"]) {
    assert.ok(ignored.includes(line), `${line} falta en .gitignore`);
  }
});

function rmPrompt(dir, name) {
  rmSync(join(dir, ".apm", "prompts", `${name}.prompt.md`));
}
