#!/usr/bin/env node
// Deja en el proyecto la allowlist mínima de red para Claude Code, Cursor y Codex.
// Solo escribe dentro del proyecto. No lee configs globales ni cambia origin.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export class SetupSandboxError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const GITHUB_DOMAINS = ["api.github.com", "github.com"];

export const CODEX_FILE = ".codex/config.toml";
export const CODEX_SKELETON = [
  'default_permissions = "github-net"',
  "",
  "[features]",
  "network_proxy = true",
  "",
  "[permissions.github-net]",
  'extends = ":workspace"',
  "",
  "[permissions.github-net.network]",
  "enabled = true",
  "",
  "[permissions.github-net.network.domains]",
].join("\n");

export const TOOLS = {
  claude: { name: "Claude Code", file: ".claude/settings.local.json", marks: [".claude/agents", ".claude/skills"] },
  cursor: { name: "Cursor", file: ".cursor/sandbox.json", marks: [".cursor/agents"] },
  codex: { name: "Codex", file: CODEX_FILE, marks: [".codex/agents", ".codex"] },
};

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toText = (data) => `${JSON.stringify(data, null, 2)}\n`;

export function mergeInto(existing, wanted, path = "") {
  const out = { ...existing };
  for (const [key, value] of Object.entries(wanted)) {
    const here = path ? `${path}.${key}` : key;
    const current = out[key];
    if (Array.isArray(value)) {
      if (current !== undefined && !Array.isArray(current)) throw new SetupSandboxError(`«${here}» no es una lista: no se toca.`, 3);
      const list = [...(current ?? [])];
      for (const item of value) if (!list.some((x) => sameJson(x, item))) list.push(item);
      out[key] = list;
    } else if (isObject(value)) {
      if (current !== undefined && !isObject(current)) throw new SetupSandboxError(`«${here}» no es un objeto: no se toca.`, 3);
      out[key] = mergeInto(current ?? {}, value, here);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export function mergeCursor(existing, wanted) {
  const data = mergeInto(existing, wanted ?? { networkPolicy: { allow: [] } });
  return { data, notes: [] };
}

export function mergeClaude(existing, wanted) {
  const data = mergeInto(existing, wanted);
  return { data, notes: [] };
}

export function lineDiff(before, after, label) {
  const a = before === null ? [] : before.replace(/\n$/, "").split("\n");
  const b = after === null ? [] : after.replace(/\n$/, "").split("\n");
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const lines = [`--- ${before === null ? "/dev/null" : `a/${label}`}`, `+++ b/${label}`];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) lines.push(`  ${a[i++]}`), j++;
    else if (j < m && (i === n || lcs[i][j + 1] > lcs[i + 1][j])) lines.push(`+ ${b[j++]}`);
    else lines.push(`- ${a[i++]}`);
  }
  return `${lines.join("\n")}\n`;
}

export function assertInside(root, path) {
  const rel = relative(root, path);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new SetupSandboxError(`Ruta fuera del proyecto: ${path}. La skill solo escribe dentro del proyecto.`, 1);
}

const REAL_FS = { writeFileSync, renameSync, rmSync, mkdirSync };

export const OUTSIDE_SESSION = "Ejecuta apply en tu terminal, fuera de la sesión de Claude Code: dentro de su sandbox estos ficheros están protegidos.";

export function writeAll(root, writes, fsOps = REAL_FS) {
  for (const w of writes) assertInside(root, w.path);
  const temps = [];
  const committed = [];
  try {
    for (const w of writes) {
      fsOps.mkdirSync(dirname(w.path), { recursive: true });
      const tmp = `${w.path}.${process.pid}.tmp`;
      temps.push(tmp);
      fsOps.writeFileSync(tmp, w.after);
    }
    for (const [i, w] of writes.entries()) {
      try {
        fsOps.renameSync(temps[i], w.path);
      } catch (e) {
        const restored = [];
        const notRestored = [];
        for (const c of committed.reverse()) {
          try {
            if (c.before === null) fsOps.rmSync(c.path, { force: true });
            else fsOps.writeFileSync(c.path, c.before);
            restored.push(c.file);
          } catch {
            notRestored.push(c.file);
          }
        }
        const written = notRestored;
        const untouched = writes.map((x) => x.file).filter((f) => !written.includes(f));
        const err = new SetupSandboxError(
          [
            `No se pudo escribir ${w.file} (${e.code ?? e.message}).`,
            written.length ? `Quedaron escritos y no se pudieron deshacer: ${written.join(", ")}.` : "No se ha escrito nada.",
            untouched.length ? `Sin cambios: ${untouched.join(", ")}.` : "",
            e.code === "EPERM" || e.code === "EACCES" ? OUTSIDE_SESSION : "",
          ]
            .filter(Boolean)
            .join(" "),
          5,
        );
        Object.assign(err, { failed: w.file, written, untouched, restored });
        throw err;
      }
      committed.push(w);
    }
  } catch (e) {
    if (e instanceof SetupSandboxError) throw e;
    const err = new SetupSandboxError(`No se pudo preparar la escritura (${e.code ?? e.message}). No se ha escrito nada.${e.code === "EPERM" || e.code === "EACCES" ? ` ${OUTSIDE_SESSION}` : ""}`, 5);
    Object.assign(err, { failed: null, written: [], untouched: writes.map((x) => x.file), restored: [] });
    throw err;
  } finally {
    for (const tmp of temps) {
      try {
        fsOps.rmSync(tmp, { force: true });
      } catch {
        /* el temporal ya no existe o no se puede borrar: no tapa el error original */
      }
    }
  }
  return writes.map((w) => w.file);
}

export function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export function parseProjectJson(text, file) {
  if (text === null || text.trim() === "") return {};
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new SetupSandboxError(`${file} no es un JSON válido: no se toca. Arréglalo y repite.`, 3);
  }
  if (!isObject(data)) throw new SetupSandboxError(`${file} no es un objeto JSON: no se toca.`, 3);
  return data;
}

function assertToml(text, file) {
  if (text === null || text.trim() === "") return;
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || (trimmed.startsWith("[") && trimmed[1] !== "[" && /"\s*:/.test(trimmed))) {
    throw new SetupSandboxError(`${file} no es un TOML válido: no se toca. Arréglalo y repite.`, 3);
  }
  try {
    JSON.parse(trimmed);
    throw new SetupSandboxError(`${file} no es un TOML válido: no se toca. Arréglalo y repite.`, 3);
  } catch (e) {
    if (e instanceof SetupSandboxError) throw e;
  }
}

export function mergeCodexDomains(text, domains) {
  assertToml(text, CODEX_FILE);
  let current = text ?? `${CODEX_SKELETON}\n`;
  const blockHeader = "[permissions.github-net.network.domains]";
  const lines = String(current).replace(/\r/g, "").split("\n");
  let idx = lines.findIndex((l) => l.trim() === blockHeader);
  if (idx === -1) {
    if (lines.length && lines[lines.length - 1] !== "") lines.push("");
    lines.push(blockHeader);
    idx = lines.length - 1;
  }
  const existing = new Set();
  for (let i = idx + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) break;
    const m = /^\s*"([^"]+)"\s*=\s*"allow"\s*$/.exec(lines[i]);
    if (m) existing.add(m[1]);
  }
  const missing = domains.filter((d) => !existing.has(d));
  if (!missing.length) return { text: text === null ? `${lines.join("\n").replace(/\n*$/, "")}\n` : text, added: text === null };
  let insertAt = idx + 1;
  while (insertAt < lines.length && !/^\s*\[/.test(lines[insertAt])) insertAt++;
  for (const domain of missing) {
    lines.splice(insertAt, 0, `"${domain}" = "allow"`);
    insertAt++;
  }
  return { text: `${lines.join("\n").replace(/\n*$/, "")}\n`, added: true };
}

function jsonPlan(tool, file, path, before, existing, merged) {
  const exists = before !== null;
  const unchanged = exists && sameJson(existing, merged.data);
  const after = unchanged ? before : toText(merged.data);
  const t = TOOLS[tool];
  return {
    tool,
    name: t.name,
    file,
    path,
    before,
    exists,
    result: unchanged ? "igual" : exists ? "cambiado" : "nuevo",
    diff: unchanged ? "" : lineDiff(before, after, file),
    after,
    notes: [...(merged.notes ?? [])],
  };
}

export function planFile(root, tool, opts) {
  const domains = opts.domains;
  const t = TOOLS[tool];
  const path = join(root, t.file);
  const before = readIfExists(path);
  if (tool === "codex") {
    const merged = mergeCodexDomains(before, domains);
    const after = merged.added || before === null ? merged.text : before;
    const unchanged = before !== null && after === before;
    return {
      tool,
      name: t.name,
      file: t.file,
      path,
      before,
      exists: before !== null,
      result: unchanged ? "igual" : before === null ? "nuevo" : "cambiado",
      diff: unchanged ? "" : lineDiff(before, after, t.file),
      after,
      notes: [],
    };
  }
  const existing = parseProjectJson(before, t.file);
  const wanted = tool === "claude" ? { sandbox: { network: { allowedDomains: [...domains] } } } : { networkPolicy: { allow: [...domains] } };
  const merged = tool === "claude" ? mergeClaude(existing, wanted) : mergeCursor(existing, wanted);
  return jsonPlan(tool, t.file, path, before, existing, merged);
}

function git(root, args) {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 20000 });
  return { status: r.status, stdout: (r.stdout ?? "").trim(), stderr: (r.stderr ?? "").trim(), error: r.error };
}

export const isGitRepo = (root) => git(root, ["rev-parse", "--is-inside-work-tree"]).stdout === "true";

export function ignoreState(root, file) {
  const tracked = git(root, ["ls-files", "--error-unmatch", "--", file]).status === 0;
  const r = git(root, ["check-ignore", "-v", "--no-index", "--", file]);
  if (r.status !== 0) return { file, ignored: false, byProject: false, tracked };
  const source = r.stdout.split(":")[0];
  const byProject = !isAbsolute(source) && !source.startsWith(".git/") && source.split("/").pop() === ".gitignore";
  return { file, ignored: true, byProject, source, tracked };
}

export const GITIGNORE_HEADER = "# setup-sandbox: configuración personal del sandbox, no se versiona";

export function gitignorePlan(root, files) {
  if (!isGitRepo(root)) return { git: false, files: [], missing: [], diff: "", notes: ["No es un repositorio git: no hay nada que ignorar."] };
  const states = files.map((f) => ignoreState(root, f));
  const missing = states.filter((s) => !s.byProject).map((s) => s.file);
  const notes = [];
  for (const s of states) {
    if (s.tracked) notes.push(`${s.file} ya está versionado: .gitignore no lo saca de git. Si no quieres compartirlo, «git rm --cached ${s.file}».`);
    if (s.ignored && !s.byProject) notes.push(`${s.file} lo ignora otra regla (${s.source}), no el .gitignore del proyecto.`);
  }
  const before = readIfExists(join(root, ".gitignore"));
  const after = missing.length ? appendGitignore(before, missing) : before;
  return { git: true, files: states, missing, diff: missing.length ? lineDiff(before, after, ".gitignore") : "", after, notes };
}

export function appendGitignore(text, files) {
  const base = text ?? "";
  const lines = base.split(/\r?\n/);
  const add = files.filter((f) => !lines.includes(f));
  if (!add.length) return base;
  const block = [...(lines.includes(GITIGNORE_HEADER) ? [] : [GITIGNORE_HEADER]), ...add].join("\n");
  if (base === "") return `${block}\n`;
  return `${base}${base.endsWith("\n") ? "" : "\n"}\n${block}\n`;
}

export function redactUrl(url) {
  if (!url) return url;
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^@/]*)@/i, (_, scheme, userinfo) => {
    if (!/^ssh/i.test(scheme)) return scheme;
    const user = userinfo.split(":")[0];
    return user ? `${scheme}${user}@` : scheme;
  });
}

export const redactText = (text) => String(text ?? "").replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]*@/gi, "$1");

export function parseOrigin(raw) {
  if (!raw) return { url: null, ssh: false, https: null };
  const url = redactUrl(raw);
  const scp = raw.match(/^(?:[^@/]+@)([^:/]+):(?!\/)(.+?)(?:\.git)?\/?$/);
  const ssh = raw.match(/^ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/);
  const m = scp ?? ssh;
  if (!m) return { url, ssh: false, https: null };
  const host = m[1] === "ssh.github.com" || m[1] === "altssh.gitlab.com" ? m[1].replace(/^(ssh|altssh)\./, "") : m[1];
  return { url, ssh: true, https: `https://${host}/${m[2]}.git` };
}

export function originState(root) {
  const r = git(root, ["remote", "get-url", "origin"]);
  const o = parseOrigin(r.status === 0 ? r.stdout : null);
  const notes = [];
  if (o.ssh) notes.push(`origin es SSH (${o.url}): dentro del sandbox no resuelve. Propuesta: ${o.https}.`);
  return { ...o, raw: r.status === 0 ? r.stdout : null, notes };
}

function envValue(text, name) {
  const pattern = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=(.*)$`);
  let raw = null;
  for (const line of text.split("\n")) {
    const match = line.replace(/\r$/, "").match(pattern);
    if (match) raw = match[1];
  }
  if (raw === null) return null;
  const value = raw.trim();
  const quoted = value.match(/^(?:"([^"]*)"|'([^']*)')(?:\s+#.*)?$/);
  if (quoted) return quoted[1] ?? quoted[2];
  return value.replace(/\s+#.*$/, "");
}

function setting(name, { root, env }) {
  if (env[name]?.trim()) return env[name].trim();
  const file = readIfExists(join(root, ".env"));
  return (file && envValue(file, name)) || null;
}

function originHost(raw) {
  if (!raw) return null;
  const text = String(raw).trim();
  const scp = text.match(/^(?:[^@/\\]+@)?([^/\\:]{2,}):(?!\/\/)(.+)$/);
  if (scp) {
    const host = scp[1].toLowerCase();
    return host === "altssh.gitlab.com" ? "gitlab.com" : host;
  }
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return host === "altssh.gitlab.com" ? "gitlab.com" : host || null;
  } catch {
    return null;
  }
}

function urlHost(value) {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function allowlistDomains(root, env = process.env) {
  const declared = setting("GIT_WORKFLOW_FORGE", { root, env })?.toLowerCase() ?? null;
  const origin = originState(root);
  const host = originHost(origin.raw);
  const forge = declared === "gitlab" || declared === "github" ? declared : host === "gitlab.com" ? "gitlab" : "github";
  if (forge !== "gitlab") return [...GITHUB_DOMAINS];
  const hosts = [];
  if (host) hosts.push(host);
  const extra = urlHost(setting("GIT_WORKFLOW_FORGE_URL", { root, env }));
  if (extra && !hosts.includes(extra)) hosts.push(extra);
  return hosts.length ? hosts : ["gitlab.com"];
}

export function toolsPresent(root) {
  return Object.entries(TOOLS)
    .filter(([, t]) => t.marks.some((m) => existsSync(join(root, m))))
    .map(([tool]) => tool);
}

const SCRIPT = fileURLToPath(import.meta.url);

export function applyCommand(root, opts) {
  const rel = relative(root, SCRIPT);
  const script = rel.startsWith("..") || isAbsolute(rel) ? SCRIPT : rel;
  const args = ["node", JSON.stringify(script), "apply"];
  if (opts.gitignore) args.push("--gitignore");
  if (opts.target) args.push("--target", opts.target);
  return args.join(" ");
}

function publicFiles(plans) {
  return plans.map(({ after, before, path, ...rest }) => rest);
}

export function detectReport({ root, tools, opts, env = process.env }) {
  const domains = allowlistDomains(root, env);
  const files = publicFiles(tools.map((tool) => planFile(root, tool, { domains })));
  const gi = gitignorePlan(
    root,
    tools.map((t) => TOOLS[t].file),
  );
  const { after: _after, ...gitignore } = gi;
  return {
    root,
    files,
    applyCommand: applyCommand(root, opts),
    gitignore,
    origin: originState(root),
  };
}

export function applyAll({ root, tools, opts, env = process.env, fsOps = REAL_FS }) {
  const domains = allowlistDomains(root, env);
  const plans = tools.map((tool) => planFile(root, tool, { domains }));
  const gi = gitignorePlan(
    root,
    tools.map((t) => TOOLS[t].file),
  );
  const writes = plans.filter((p) => p.result !== "igual").map((p) => ({ file: p.file, path: p.path, before: p.before, after: p.after }));
  if (opts.gitignore && gi.missing.length) writes.push({ file: ".gitignore", path: join(root, ".gitignore"), before: readIfExists(join(root, ".gitignore")), after: gi.after });
  writeAll(root, writes, fsOps);
  const files = plans.map(({ after, diff, before, path, ...rest }) => rest);

  let gitignore = { result: "sin cambios" };
  if (opts.gitignore && gi.missing.length) {
    gitignore = { result: "cambiado", added: gi.missing };
  } else if (gi.missing.length) {
    gitignore = { result: "pendiente", missing: gi.missing };
  }
  gitignore.notes = gi.notes;

  return { files, gitignore, notes: [] };
}

export const USAGE = [
  "Uso: setup-sandbox.mjs <detect|apply> [opciones]",
  "  detect    Qué escribiría apply (diff por fichero) y .gitignore (JSON). No escribe nada.",
  "  apply     Escribe la allowlist de red en las herramientas presentes. Se lanza en la terminal si Claude Code protege .claude/settings.local.json.",
  "Opciones: --gitignore  --target claude|cursor|codex  --root RUTA",
].join("\n");

export function parseArgs(argv) {
  const opts = { command: argv[0], gitignore: false, target: null, root: null };
  const value = (i, flag) => {
    if (i >= argv.length || argv[i].startsWith("--")) throw new SetupSandboxError(`${flag} necesita un valor.\n${USAGE}`, 2);
    return argv[i];
  };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--gitignore") opts.gitignore = true;
    else if (a === "--target") {
      const v = value(++i, a);
      if (!TOOLS[v]) throw new SetupSandboxError(`Herramienta desconocida: «${v}». Vale claude, cursor o codex.`, 2);
      opts.target = v;
    } else if (a === "--root") opts.root = value(++i, a);
    else throw new SetupSandboxError(`Argumento desconocido: ${a}\n${USAGE}`, 2);
  }
  return opts;
}

function resolveRoot(opts) {
  if (opts.root) return resolve(opts.root);
  const r = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : process.cwd();
}

export function run(argv, env = process.env) {
  const opts = parseArgs(argv);
  if (!["detect", "apply"].includes(opts.command)) throw new SetupSandboxError(USAGE, 2);
  const root = resolveRoot(opts);
  const present = toolsPresent(root);
  const tools = opts.target ? [opts.target] : present;
  if (!tools.length) {
    throw new SetupSandboxError(
      "No hay carpetas de agentes de Claude Code (.claude/agents, .claude/skills), Cursor (.cursor/agents) ni Codex (.codex/agents o .codex). Ejecuta apm install antes.",
      3,
    );
  }
  if (opts.target && !present.includes(opts.target)) throw new SetupSandboxError(`No hay carpeta de agentes de ${TOOLS[opts.target].name} en este proyecto. ¿Has ejecutado apm install?`, 3);
  const args = { root, tools, opts, env };
  return JSON.stringify(opts.command === "detect" ? detectReport(args) : applyAll(args), null, 2);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exit(e instanceof SetupSandboxError ? e.code : 1);
  }
}
