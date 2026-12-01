#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const ASSETS_DIR = join(here, "..", "assets");

export class SetupConstitutionError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const CONTEXT7_START = "<!-- delivery-workflow:context7 -->";
export const CONTEXT7_END = "<!-- /delivery-workflow:context7 -->";

// --- Ficheros del proyecto (copiados de setup-compliance: la skill es autocontenida) ---

// Sin git se recorren las carpetas hasta MAX_DEPTH niveles, sin ocultas ni de dependencias o build.
export const MAX_DEPTH = 3;
const SKIP_DIRS = new Set(["node_modules", "vendor", "dist", "build", "out", "target", "venv", "coverage", "__pycache__", "apm_modules", "storybook-static"]);
const skipped = (name) => name.startsWith(".") || SKIP_DIRS.has(name);

function walkFiles(root) {
  const files = [];
  let level = [""];
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    const next = [];
    for (const rel of level) {
      let entries = [];
      try {
        entries = readdirSync(join(root, rel), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries.sort((x, y) => x.name.localeCompare(y.name))) {
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) {
          if (!skipped(e.name) && depth < MAX_DEPTH) next.push(path);
        } else if (e.isFile()) files.push(path);
      }
    }
    level = next;
  }
  return files;
}

export function listProjectFiles(root) {
  let out = null;
  try {
    out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    /* sin git */
  }
  const rels = out === null ? walkFiles(root) : out.split("\0").filter(Boolean);
  return [...new Set(rels)].filter((rel) => !rel.split("/").slice(0, -1).some(skipped) && existsSync(join(root, rel))).sort();
}

// --- Manifiestos y sus comandos ---

const lockfileManager = (root, dir, table, fallback) => {
  for (const [lock, manager] of table) if (existsSync(join(root, dir, lock))) return manager;
  return fallback;
};

export function parsePackageScripts(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SetupConstitutionError("package.json no es un JSON válido.", 3);
  }
  return data?.scripts && typeof data.scripts === "object" ? Object.keys(data.scripts) : [];
}

// Lectura sencilla de [project.scripts]. No es un parser TOML completo.
export function parsePyprojectScripts(text) {
  const names = [];
  let table = "";
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      table = header[1].trim();
      continue;
    }
    if (table !== "project.scripts") continue;
    const m = /^["']?([A-Za-z0-9][A-Za-z0-9._-]*)["']?\s*=/.exec(line);
    if (m) names.push(m[1]);
  }
  return names;
}

export function parseMakeTargets(text) {
  const names = new Set();
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const m = /^([^\s#:=%.][^\s:=%]*(?:\s+[^\s:=%]+)*)\s*:(?![=:])/.exec(raw);
    if (!m) continue;
    for (const name of m[1].split(/\s+/)) if (!name.startsWith(".") && !name.includes("%")) names.add(name);
  }
  return [...names];
}

export const MANIFESTS = [
  {
    file: "package.json",
    ecosystem: "npm",
    read: (text, { root, dir }) => {
      const manager = lockfileManager(root, dir, [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lock", "bun"], ["bun.lockb", "bun"]], "npm");
      return { manager, commands: parsePackageScripts(text).map((name) => ({ name, run: `${manager} run ${name}` })) };
    },
  },
  {
    file: "pyproject.toml",
    ecosystem: "python",
    read: (text, { root, dir }) => {
      const manager = lockfileManager(root, dir, [["uv.lock", "uv"], ["poetry.lock", "poetry"]], null);
      return { manager, commands: parsePyprojectScripts(text).map((name) => ({ name, run: manager ? `${manager} run ${name}` : name })) };
    },
  },
  {
    file: "Makefile",
    ecosystem: "make",
    read: (text) => ({ manager: "make", commands: parseMakeTargets(text).map((name) => ({ name, run: `make ${name}` })) }),
  },
  { file: "requirements.txt", ecosystem: "python", read: () => ({ manager: "pip", commands: [] }) },
  { file: "go.mod", ecosystem: "go", read: () => ({ manager: "go", commands: [] }) },
  { file: "Cargo.toml", ecosystem: "rust", read: () => ({ manager: "cargo", commands: [] }) },
];

export function findManifests(root, files = listProjectFiles(root)) {
  const found = [];
  for (const rel of files) {
    const index = MANIFESTS.findIndex((m) => m.file === basename(rel));
    if (index === -1) continue;
    const parts = rel.split("/");
    found.push({ rel, dir: parts.slice(0, -1).join("/"), depth: parts.length - 1, index });
  }
  found.sort((a, b) => a.depth - b.depth || a.dir.localeCompare(b.dir) || a.index - b.index);
  return found.map(({ rel, dir, index }) => ({ rel, dir, ...MANIFESTS[index] }));
}

export function readManifests(root, files = listProjectFiles(root)) {
  return findManifests(root, files).map(({ rel, dir, ecosystem, read }) => {
    try {
      const { manager, commands } = read(readFileSync(join(root, rel), "utf8"), { root, dir });
      return { file: rel, ecosystem, manager, commands };
    } catch (e) {
      return { file: rel, ecosystem, error: e instanceof SetupConstitutionError ? e.message : `No se pudo leer ${rel}.` };
    }
  });
}

// --- Estado de los ficheros ---

export function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export function stripContext7(text) {
  const start = text.indexOf(CONTEXT7_START);
  const end = start === -1 ? -1 : text.indexOf(CONTEXT7_END, start);
  if (end === -1) return { rest: text, block: null };
  const stop = end + CONTEXT7_END.length;
  return { rest: text.slice(0, start) + text.slice(stop), block: text.slice(start, stop) };
}

export const hasAgentsImport = (text) => text.replace(/\r/g, "").split("\n").some((l) => l.trim() === "@AGENTS.md");

export const TOOLS = [
  ["opencode", ".opencode/agents"],
  ["claude", ".claude/agents"],
  ["cursor", ".cursor/agents"],
  ["codex", ".codex/agents"],
];

export const DOC_CANDIDATES = ["README.md", "docs/ARCHITECTURE.md", "docs/STYLE.md", "docs/COMMANDS.md"];

export function detectReport({ root }) {
  const constitution = readIfExists(join(root, "docs", "CONSTITUTION.md"));
  const agents = readIfExists(join(root, "AGENTS.md"));
  const claude = readIfExists(join(root, "CLAUDE.md"));
  const agentsParts = agents === null ? null : stripContext7(agents);
  const files = listProjectFiles(root);
  const gitignore = (readIfExists(join(root, ".gitignore")) ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#"));
  return {
    files: {
      constitution: { file: "docs/CONSTITUTION.md", state: constitution === null ? "ausente" : "existe" },
      agents: {
        file: "AGENTS.md",
        state: agents === null || agentsParts.rest.trim() === "" ? "ausente" : "existe",
        context7: agentsParts !== null && agentsParts.block !== null,
      },
      claude: { file: "CLAUDE.md", state: claude === null ? "ausente" : "existe", importsAgents: claude !== null && hasAgentsImport(claude) },
    },
    manifests: readManifests(root, files),
    docs: DOC_CANDIDATES.filter((d) => existsSync(join(root, d))),
    tools: TOOLS.filter(([, dir]) => existsSync(join(root, dir))).map(([name]) => name),
    gitignore,
  };
}

// --- write ---

export const DOCS = {
  constitution: { file: "docs/CONSTITUTION.md", template: "CONSTITUTION.template.md" },
  agents: { file: "AGENTS.md", template: "AGENTS.template.md" },
  claude: { file: "CLAUDE.md", template: null },
};
export const PERSONAL_DATA_TEMPLATE = join(here, "..", "..", "data-protection-guideline", "assets", "datos-personales.md");
const PERSONAL_DATA_HEADING = "Datos personales";
const FIELD_LINE = /^\s*[-*]\s+\*\*([^*:]+):\*\*(.*)$/;

const withNewline = (text) => (text.endsWith("\n") ? text : `${text}\n`);

function writeAtomic(path, text) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

const headings = (text) =>
  text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\r/g, "")
    .split("\n")
    .filter((l) => /^##\s/.test(l))
    .map((l) => l.replace(/^##\s+/, "").trim());

function personalDataLabels() {
  const text = readIfExists(PERSONAL_DATA_TEMPLATE);
  if (text === null) {
    throw new SetupConstitutionError(`No se encuentra la plantilla de data-protection-guideline en ${PERSONAL_DATA_TEMPLATE}. Ejecuta apm install.`, 3);
  }
  return text
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .map((l) => FIELD_LINE.exec(l))
    .filter(Boolean)
    .map((m) => m[1].trim());
}

// Rango [start, end) de `## Datos personales` en el texto, o null.
function personalDataRange(text) {
  const re = /^##[ \t]+(.+?)[ \t]*$/gm;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] === PERSONAL_DATA_HEADING) {
      const next = /^##[ \t]/gm;
      next.lastIndex = m.index + m[0].length;
      const n = next.exec(text);
      return [m.index, n ? n.index : text.length];
    }
  }
  return null;
}

function linkProblems(text, root, file, { agentsIntro = false } = {}) {
  const problems = [];
  const dir = dirname(join(root, file));
  const firstSection = text.search(/^##[ \t]/m);
  const intro = firstSection === -1 ? text : text.slice(0, firstSection);
  const resolveLink = (target) => {
    if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) return null;
    const path = target.replace(/#.*$/, "");
    return path === "" ? null : resolve(dir, path);
  };
  const re = /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = re.exec(text))) {
    const abs = resolveLink(m[1]);
    if (abs === null) continue;
    const inside = relative(root, abs);
    if (inside.startsWith("..") || !existsSync(abs)) problems.push(`El enlace ${m[1]} no apunta a un fichero ni a una carpeta que exista dentro del proyecto.`);
  }
  if (agentsIntro) {
    const links = [...intro.matchAll(re)].map((x) => resolveLink(x[1]));
    if (!links.some((abs) => abs === join(root, "docs", "CONSTITUTION.md"))) problems.push("Falta el enlace a docs/CONSTITUTION.md antes de la primera sección.");
  }
  return problems;
}

export function validateContent({ root, doc, body }) {
  const { file, template } = DOCS[doc];
  const problems = [];
  const required = headings(readFileSync(join(ASSETS_DIR, template), "utf8"));
  const present = headings(body);
  for (const h of required) if (!present.includes(h)) problems.push(`Falta la sección ## ${h}.`);

  const range = doc === "constitution" ? personalDataRange(body) : null;
  if (range) {
    const section = body.slice(range[0], range[1]).replace(/<!--[\s\S]*?-->/g, "");
    const labels = new Set(section.split("\n").map((l) => FIELD_LINE.exec(l)).filter(Boolean).map((m) => m[1].trim()));
    for (const label of personalDataLabels()) if (!labels.has(label)) problems.push(`Falta el campo «${label}» en ## ${PERSONAL_DATA_HEADING}.`);
  }

  for (const c of body.matchAll(/<!--[\s\S]*?-->/g)) {
    const inField = range && c.index >= range[0] && c.index < range[1] && FIELD_LINE.test(body.slice(body.lastIndexOf("\n", c.index - 1) + 1, c.index + c[0].length).split("\n")[0]);
    if (!inField) problems.push(`Queda un comentario HTML: ${c[0].replace(/\s+/g, " ").slice(0, 60)}`);
  }

  problems.push(...linkProblems(body, root, file, { agentsIntro: doc === "agents" }));
  return problems;
}

function writeClaude(root) {
  const { file } = DOCS.claude;
  if (!existsSync(join(root, ".claude", "agents"))) return "omitido";
  const agents = readIfExists(join(root, "AGENTS.md"));
  if (agents === null || stripContext7(agents).rest.trim() === "") {
    throw new SetupConstitutionError("AGENTS.md falta o solo tiene el bloque de Context7: créalo antes que CLAUDE.md.", 2);
  }
  const path = join(root, file);
  const current = readIfExists(path);
  if (current === null) {
    writeAtomic(path, "@AGENTS.md\n");
    return "creado";
  }
  if (hasAgentsImport(current)) return "conservado";
  writeAtomic(path, `@AGENTS.md\n\n${current}`);
  return "actualizado";
}

export function writeDoc({ root, doc, body }) {
  if (!Object.hasOwn(DOCS, doc)) throw new SetupConstitutionError(`--doc tiene que ser uno de: ${Object.keys(DOCS).join(", ")}.`, 2);
  const { file } = DOCS[doc];
  if (doc === "claude") return { doc, file, result: writeClaude(root) };
  const path = join(root, file);
  const current = readIfExists(path);
  const parts = current === null ? null : stripContext7(current);
  if (current !== null && parts.rest.trim() !== "") return { doc, file, result: "conservado" };
  const problems = validateContent({ root, doc, body });
  if (problems.length) throw new SetupConstitutionError(`${file} rechazado:\n${problems.map((p) => `- ${p}`).join("\n")}`, 2);
  const text = parts?.block ? `${body.trimEnd()}\n\n${parts.block}\n` : withNewline(body);
  writeAtomic(path, text);
  return { doc, file, result: "creado" };
}

// --- Órdenes ---

export const USAGE = [
  "Uso: setup-constitution.mjs <detect|write> [opciones]",
  "  detect                                          Estado de los ficheros, manifiestos, documentos, herramientas y .gitignore (JSON). No escribe nada.",
  "  write --doc constitution|agents --from FICHERO  Crea el documento si falta.",
  "  write --doc claude                              Crea CLAUDE.md con @AGENTS.md, o añade la línea, si Claude Code está instalado.",
  "Opciones: --root RUTA",
].join("\n");

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { command, root: null, doc: null, from: null };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--root") opts.root = rest[++i];
    else if (a === "--doc") opts.doc = rest[++i];
    else if (a === "--from") opts.from = rest[++i];
    else throw new SetupConstitutionError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  try {
    const out = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.trim() || process.cwd();
  } catch {
    return process.cwd();
  }
}

export function run(argv) {
  const opts = parseArgs(argv);
  if (!["detect", "write"].includes(opts.command)) throw new SetupConstitutionError(USAGE, 2);
  const root = resolveRoot(opts);
  if (opts.command === "detect") return JSON.stringify(detectReport({ root }), null, 2);
  if (!opts.doc || !Object.hasOwn(DOCS, opts.doc)) {
    throw new SetupConstitutionError(`Falta --doc con uno de: ${Object.keys(DOCS).join(", ")}.`, 2);
  }
  let body = "";
  if (opts.doc !== "claude") {
    if (!opts.from) throw new SetupConstitutionError("Falta --from con el fichero que trae el contenido.", 2);
    const text = readIfExists(resolve(opts.from));
    if (text === null) throw new SetupConstitutionError(`No existe el fichero ${opts.from}.`, 2);
    body = text.replace(/\r/g, "");
  }
  return JSON.stringify(writeDoc({ root, doc: opts.doc, body }), null, 2);
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(e instanceof SetupConstitutionError ? e.code : 1);
  }
}
