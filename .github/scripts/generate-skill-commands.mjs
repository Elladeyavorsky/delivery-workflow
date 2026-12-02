#!/usr/bin/env node
// Genera un comando por skill: `opencode-commands/.apm/prompts/<skill>.prompt.md`. Es un paquete
// APM aparte, con `targets: [opencode]`, que `apm.yml` declara como `./opencode-commands`: los
// comandos llegan solo a opencode, porque Claude Code y Cursor ya listan las skills como `/skill`.
// La fuente es `.apm/skills/*/SKILL.md`: el nombre y la
// descripción del comando salen de la skill, y los prompts no se editan a mano. Solo para quien
// mantiene el paquete.
//
// Uso: node .github/scripts/generate-skill-commands.mjs [--check] [--root RUTA]
//   sin opciones  escribe los prompts y borra los que generó para skills que ya no existen
//   --check       no escribe: sale con 1 y lista lo que falta, lo que sobra y lo que difiere
// Los comandos escritos a mano en esa carpeta, sin skill, se dejan como están.
//
// Sin parser YAML: el repositorio no tiene `package.json` ni dependencias, y un parser sería una
// dependencia nueva para leer dos campos. En su lugar, `readSkillHeader` rechaza con un error que dice el
// fichero cualquier cabecera que no sabe leer (sin `name` o `description`, sin comillas, en varias
// líneas), y `tests/skill-commands.test.mjs` lo comprueba.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = join(here, "..", "..");
export const PROMPT_SUFFIX = ".prompt.md";
export const PROMPTS_PATH = "opencode-commands/.apm/prompts";

export class CommandsError extends Error {}

// El nombre y la descripción de una skill: las líneas `name:` y `description:` de su cabecera.
// La descripción se copia tal cual, con sus comillas, que ya son un texto YAML válido.
export function readSkillHeader(skillFile) {
  const text = readFileSync(skillFile, "utf8");
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!header) throw new CommandsError(`${skillFile}: falta la cabecera.`);
  const field = (key) => new RegExp(`^${key}:[ \\t]*(.+?)[ \\t]*$`, "m").exec(header[1])?.[1];
  const name = field("name")?.replace(/^(["'])(.*)\1$/, "$2");
  const description = field("description");
  if (!name || !description) throw new CommandsError(`${skillFile}: faltan name o description en la cabecera.`);
  if (!/^(".*"|'.*')$/.test(description)) {
    throw new CommandsError(`${skillFile}: la description va entre comillas y en una sola línea.`);
  }
  return { name, description };
}

export function promptText({ name, description }) {
  return `---\ndescription: ${description}\n---\n\nCarga la skill \`${name}\` y ejecútala con estos argumentos: $ARGUMENTS\n`;
}

// Nombre de cada skill (la carpeta de `.apm/skills/`) y el texto que debe tener su prompt.
export function expectedPrompts(root = DEFAULT_ROOT) {
  const skillsDir = join(root, ".apm", "skills");
  const out = new Map();
  for (const dir of readdirSync(skillsDir, { withFileTypes: true })) {
    const skillFile = join(skillsDir, dir.name, "SKILL.md");
    if (!dir.isDirectory() || !existsSync(skillFile)) continue;
    const header = readSkillHeader(skillFile);
    if (header.name !== dir.name) {
      throw new CommandsError(`${skillFile}: name es «${header.name}» y la carpeta se llama «${dir.name}».`);
    }
    out.set(dir.name, promptText(header));
  }
  return out;
}

function currentPrompts(promptsDir) {
  if (!existsSync(promptsDir)) return new Map();
  return new Map(
    readdirSync(promptsDir)
      .filter((file) => file.endsWith(PROMPT_SUFFIX))
      .map((file) => [file.slice(0, -PROMPT_SUFFIX.length), readFileSync(join(promptsDir, file), "utf8")]),
  );
}

// Un prompt sin skill solo sobra si lo escribió este generador: su cuerpo es el de `promptText`.
// Un comando que alguien escribió a mano en esa carpeta no se toca ni se borra.
const GENERATED_BODY = /^Carga la skill `[^`\n]+` y ejecútala con estos argumentos: \$ARGUMENTS$/m;

// Compara los prompts del disco con los que salen de las skills.
export function diffPrompts(root = DEFAULT_ROOT) {
  const expected = expectedPrompts(root);
  const current = currentPrompts(join(root, PROMPTS_PATH));
  return {
    missing: [...expected.keys()].filter((name) => !current.has(name)),
    extra: [...current].filter(([name, text]) => !expected.has(name) && GENERATED_BODY.test(text)).map(([name]) => name),
    different: [...expected.keys()].filter((name) => current.has(name) && current.get(name) !== expected.get(name)),
  };
}

export function run(argv = [], { root: defaultRoot = DEFAULT_ROOT } = {}) {
  const args = [...argv];
  const check = args.includes("--check");
  const rootIndex = args.indexOf("--root");
  const root = rootIndex === -1 ? defaultRoot : resolve(args[rootIndex + 1] ?? "");
  if (rootIndex !== -1 && !args[rootIndex + 1]) throw new CommandsError("--root pide una ruta.");

  const diff = diffPrompts(root);
  const stale = diff.missing.length + diff.extra.length + diff.different.length > 0;
  if (check) {
    if (!stale) return "Los comandos están al día con las skills.";
    const lines = [
      ...diff.missing.map((name) => `falta ${PROMPTS_PATH}/${name}${PROMPT_SUFFIX}`),
      ...diff.extra.map((name) => `sobra ${PROMPTS_PATH}/${name}${PROMPT_SUFFIX}: no hay skill ${name}`),
      ...diff.different.map((name) => `${PROMPTS_PATH}/${name}${PROMPT_SUFFIX} no coincide con la skill ${name}`),
    ];
    throw new CommandsError(
      `${lines.join("\n")}\nEjecuta node .github/scripts/generate-skill-commands.mjs y sube los cambios.`,
    );
  }

  const promptsDir = join(root, PROMPTS_PATH);
  mkdirSync(promptsDir, { recursive: true });
  for (const [name, text] of expectedPrompts(root)) writeFileSync(join(promptsDir, `${name}${PROMPT_SUFFIX}`), text);
  for (const name of diff.extra) rmSync(join(promptsDir, `${name}${PROMPT_SUFFIX}`));
  return `Comandos escritos: ${expectedPrompts(root).size}. Borrados: ${diff.extra.length}.`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(e instanceof CommandsError ? 1 : 2);
  }
}
