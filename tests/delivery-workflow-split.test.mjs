// La skill delivery-workflow se parte en SKILL.md y references/*.md.
// tests/fixtures/delivery-workflow/SKILL.md es la copia de 63b570f, la de antes de partirla.
// Una issue posterior que cambie una regla movida actualiza su línea en la copia.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const skillDir = join(root, ".apm/skills/delivery-workflow");
const read = (f) => readFileSync(join(skillDir, f), "utf8");
const frozen = readFileSync(join(root, "tests/fixtures/delivery-workflow/SKILL.md"), "utf8").split("\n");

const FILES = ["SKILL.md", "references/dejarla-escrita.md", "references/ciclo.md", "references/cambios-pedidos.md", "references/simple-mode.md"];

// Líneas de la copia (base 1) y su fichero; el resto va a SKILL.md.
const RANGES = [
  [31, 43, "references/dejarla-escrita.md"],
  [48, 53, "references/cambios-pedidos.md"],
  [57, 74, "references/simple-mode.md"],
  [76, 155, "references/ciclo.md"],
];
// Líneas que se reescriben (paso 1 de cambios pedidos, en team mode y en simple mode): se comprueban aparte.
const REWRITTEN = new Set([49, 71]);

const SUBSTITUTIONS = new Map([
  [11, ["salvo en las paradas de este fichero", "salvo en las paradas de esta skill"]],
  [16, ["En simple mode manda la sección «Simple mode».", "En simple mode manda `references/simple-mode.md`."]],
  [24, ["Con `Mode: simple`, aplica la sección «Simple mode».", "Con `Mode: simple`, aplica `references/simple-mode.md`."]],
  [41, ["El ciclo, en la sección siguiente:", "El ciclo, en `references/ciclo.md`:"]],
  [51, ["El ciclo de la sección siguiente,", "El ciclo de `references/ciclo.md`,"]],
  [59, ["Los momentos son los de arriba,", "Los momentos son los de esta skill,"]],
]);

function normalize(line) {
  const text = line.trim().replace(/^(?:- |\d+\. )/, "").trim();
  if (text === "" || text.startsWith("#") || text.startsWith("```")) return null;
  return text;
}

function fileOf(n) {
  const range = RANGES.find(([from, to]) => n >= from && n <= to);
  return range ? range[2] : "SKILL.md";
}

test("cada línea del SKILL.md de antes está en un solo fichero con el mismo texto", () => {
  const present = new Map(FILES.map((f) => [f, read(f).split("\n").map(normalize).filter((l) => l !== null)]));
  const count = (file, text) => present.get(file).filter((l) => l === text).length;
  const total = (text) => FILES.reduce((sum, f) => sum + count(f, text), 0);

  const expected = new Map();
  frozen.forEach((raw, i) => {
    const n = i + 1;
    if (REWRITTEN.has(n)) return;
    let text = normalize(raw);
    if (text === null) return;
    const sub = SUBSTITUTIONS.get(n);
    if (sub) {
      assert.ok(text.includes(sub[0]), `la copia, línea ${n}, no trae «${sub[0]}»`);
      text = text.replace(sub[0], sub[1]);
    }
    const entry = expected.get(text) ?? { file: fileOf(n), lines: [], times: 0 };
    entry.times += 1;
    entry.lines.push(n);
    expected.set(text, entry);
  });

  const problems = [];
  for (const [text, { file, lines, times }] of expected) {
    if (count(file, text) !== times) problems.push(`falta en ${file} (copia, línea ${lines.join(", ")}): ${text.slice(0, 90)}`);
    else if (total(text) !== times) problems.push(`duplicada o en otro fichero (copia, línea ${lines.join(", ")}): ${text.slice(0, 90)}`);
  }
  assert.deepEqual(problems, []);
});

test("el SKILL.md nombra el fichero de cada momento y la carpeta de la skill", () => {
  const skill = read("SKILL.md");
  assert.match(skill, /\.agents\/skills\/delivery-workflow/);
  assert.match(skill, /\$\{CLAUDE_SKILL_DIR\}/);
  for (const [moment, file] of [
    ["Dejarla escrita", "references/dejarla-escrita.md"],
    ["Cambios pedidos", "references/cambios-pedidos.md"],
  ]) {
    const line = skill.split("\n").find((l) => l.includes(`**${moment}:**`));
    assert.ok(line, `SKILL.md no tiene la línea de «${moment}»`);
    assert.ok(line.includes(file), `la línea de «${moment}» no nombra ${file}`);
  }
  assert.ok(skill.includes("`references/ciclo.md`"), "SKILL.md no nombra ciclo.md");
  assert.ok(skill.includes("`references/simple-mode.md`"), "SKILL.md no nombra simple-mode.md");
  assert.match(skill, /\/compact/);
  assert.match(skill, /Si falta un fichero de `references\/`/);
});

test("cambios pedidos lanza reviews con --summary y concept-developer sin él", () => {
  const team = read("references/cambios-pedidos.md").split("\n");
  const step1 = team.find((l) => l.includes("issue-spec reviews"));
  assert.ok(step1, "cambios-pedidos.md no lanza issue-spec reviews");
  assert.match(step1, /issue-spec reviews N --summary/);
  assert.match(step1, /sin el texto/);
  const step2 = team.find((l) => l.includes("`concept-developer`, ronda 0"));
  assert.ok(step2, "cambios-pedidos.md no lanza concept-developer");
  assert.doesNotMatch(step2, /--summary/);

  const simple = read("references/simple-mode.md").split("\n");
  const simpleStep1 = simple.find((l) => l.includes("issue-spec reviews"));
  assert.ok(simpleStep1, "simple-mode.md no lanza issue-spec reviews");
  assert.match(simpleStep1, /issue-spec reviews N --simple --summary/);
  const simpleStep2 = simple.find((l) => l.includes("paso 2:"));
  assert.ok(simpleStep2);
  assert.doesNotMatch(simpleStep2, /--summary/);

  for (const file of FILES) {
    for (const line of read(file).split("\n")) {
      if (/issue-spec reviews/.test(line)) assert.match(line, /--summary/, `${file}: reviews sin --summary`);
    }
  }
});
