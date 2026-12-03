// Assets de la prueba de telemetría (TASK-02) + setup-langfuse detect/apply/reset (TASK-04).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMPOSE_TEMPLATE,
  JUDGE_MODEL_DEFAULT,
  LANGFUSE_DIR,
  LANGFUSE_HOST_DEFAULT,
  OPENCODE_PLUGIN_DIR,
  PROJECT_ENV_KEYS,
  RETENTION_DAYS,
  SetupLangfuseError,
  apply,
  detect,
  ensureEnvExample,
  mergeClaudeSandbox,
  mergeCodexSandbox,
  mergeCursorSandbox,
  parseArgs,
  parseEnv,
  reset,
  upsertEnvKeys,
} from "../.apm/skills/setup-langfuse/scripts/setup-langfuse.mjs";
import {
  DATASETS_DIR,
  DATASET_ITEMS_API,
  DATASETS_V2_API,
  SCORES_PATH,
  TRACES_PATH,
  EvalLangfuseError,
  addItemLocal,
  buildJudgePrompt,
  callJudge,
  ensureJudgeConfig,
  experimentContract,
  fetchTraceForItem,
  judgeConfig,
  judgeModel,
  loadDataset,
  parseArgs as parseEvalArgs,
  parseJudgeResponse,
  runCli,
  runExperiment,
  syncDatasetToLangfuse,
  upsertDatasetLocal,
} from "../.apm/skills/setup-langfuse/scripts/eval.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ASSETS = join(root, ".apm/skills/setup-langfuse/assets");
const TOOLS = ["claude", "cursor", "codex", "opencode"];

function project() {
  return mkdtempSync(join(tmpdir(), "setup-langfuse-"));
}

function fakeRun(plan = {}) {
  return async (cmd, args) => {
    const key = `${cmd} ${(args ?? []).join(" ")}`;
    if (typeof plan === "function") return plan(cmd, args);
    for (const [pattern, value] of Object.entries(plan)) {
      if (key.includes(pattern) || `${cmd}`.includes(pattern)) {
        return typeof value === "function" ? value(cmd, args) : value;
      }
    }
    if (cmd === "docker" && args?.[0] === "info") return { ok: true, out: "24.0.0" };
    if (cmd === "docker" && args?.[0] === "compose") return { ok: true, out: "" };
    return { ok: false, out: `no mock: ${key}`, missing: false };
  };
}

function loadJson(name) {
  const path = join(ASSETS, name);
  assert.ok(existsSync(path), `${name}: debe existir`);
  const text = readFileSync(path, "utf8");
  assert.doesNotThrow(() => JSON.parse(text), `${name}: JSON inválido`);
  return JSON.parse(text);
}

test("telemetry-capability-matrix.json existe, es JSON válido y cubre las cuatro herramientas", () => {
  const matrix = loadJson("telemetry-capability-matrix.json");
  assert.equal(matrix.version, 1);
  assert.deepEqual(Object.keys(matrix.tools).sort(), [...TOOLS].sort());
  for (const id of TOOLS) {
    const tool = matrix.tools[id];
    assert.equal(typeof tool.displayName, "string", `${id}: displayName`);
    assert.ok(tool.displayName.length > 0, `${id}: displayName vacío`);
    assert.equal(tool.apmTarget, id, `${id}: apmTarget`);
    assert.ok(tool.extensionSurface, `${id}: extensionSurface`);
    assert.ok(tool.subagentTree, `${id}: subagentTree`);
    assert.ok(tool.tokens, `${id}: tokens`);
  }
});

test("la matriz documenta CB-03, tokens ausentes en Cursor y sesiones hijas en OpenCode", () => {
  const matrix = loadJson("telemetry-capability-matrix.json");
  const limits = matrix.parityLimits ?? [];
  const byId = Object.fromEntries(limits.map((l) => [l.id, l]));

  assert.ok(byId["CB-03-subagent-tree"], "parityLimits debe incluir CB-03-subagent-tree");
  assert.match(byId["CB-03-subagent-tree"].detail, /OpenCode|parentID|subagente/i);
  assert.match(String(matrix.scope ?? ""), /CB-03/);

  assert.ok(byId["tokens-cursor"], "parityLimits debe incluir tokens-cursor");
  assert.equal(matrix.tools.cursor.tokens.inHookPayload, "absent_in_official_schema");
  assert.ok(
    (matrix.tools.cursor.tokens.absentOn ?? []).length > 0,
    "Cursor: absentOn debe listar eventos sin tokens oficiales",
  );

  assert.equal(matrix.tools.opencode.subagentTree.parityWithPackageAgents, "different_model");
  assert.ok(
    (matrix.tools.opencode.subagentTree.identityFields ?? []).includes("parentID"),
    "OpenCode: identityFields debe incluir parentID (sesiones hijas)",
  );
  const openNotes = (matrix.tools.opencode.subagentTree.notes ?? []).join("\n");
  assert.match(openNotes, /CB-03/);
  assert.match(openNotes, /sesiones hijas|parentID/i);
});

test("adapter-design.json existe, es JSON válido y define adaptador por herramienta", () => {
  const design = loadJson("adapter-design.json");
  assert.equal(design.version, 1);
  assert.equal(design.basedOnMatrix, "telemetry-capability-matrix.json");
  assert.deepEqual(Object.keys(design.adapters).sort(), [...TOOLS].sort());
  for (const id of TOOLS) {
    const adapter = design.adapters[id];
    assert.ok(adapter.kind, `${id}: kind`);
    assert.ok(Array.isArray(adapter.eventsToRegister) && adapter.eventsToRegister.length > 0, `${id}: eventsToRegister`);
    assert.ok(Array.isArray(adapter.limits) && adapter.limits.length > 0, `${id}: limits`);
  }
  assert.ok(design.sharedModule?.canonicalEvent, "sharedModule.canonicalEvent");
  assert.deepEqual(design.sharedModule.assignmentParse?.expectedKeys, ["Issue", "Huella", "Ronda", "Task"]);
});

test("el diseño documenta límites CB-03, Cursor sin tokens y OpenCode por sesiones", () => {
  const design = loadJson("adapter-design.json");

  const cursorLimits = (design.adapters.cursor.limits ?? []).join("\n");
  assert.match(cursorLimits, /tokens/i);

  const openLimits = (design.adapters.opencode.limits ?? []).join("\n");
  assert.match(openLimits, /parentID|SubagentStart/i);

  const openEvents = design.adapters.opencode.eventsToRegister ?? [];
  assert.ok(
    openEvents.some((e) => String(e.event).includes("session.created") && /parentID|subagente/i.test(String(e.role))),
    "OpenCode: session.created debe mapear parentID a span de subagente",
  );

  const cursorStop = design.adapters.cursor.eventsToRegister?.find((e) => e.event === "subagentStop");
  assert.ok(cursorStop, "Cursor: subagentStop registrado");
  assert.match(String(cursorStop.role), /tokens null|límite/i);
});

test("la matriz y el diseño documentan que solo session.step.ended da tokens en OpenCode", () => {
  const matrix = loadJson("telemetry-capability-matrix.json");
  const opencode = matrix.tools.opencode;

  assert.match(String(opencode.lifecycleEvents.usageRole), /metadata\.cumulativeUsage|acumulado/i);
  const sources = (opencode.tokens.sources ?? []).join("\n");
  assert.match(sources, /session\.step\.ended/);
  assert.doesNotMatch(sources, /session\.usage\.(updated|recorded)/);
  const absentOn = (opencode.tokens.absentOn ?? []).join("\n");
  assert.match(absentOn, /session\.usage\.(updated|recorded)/);
  assert.match(absentOn, /metadata\.cumulativeUsage/);

  const design = loadJson("adapter-design.json");
  const openLimits = (design.adapters.opencode.limits ?? []).join("\n");
  assert.match(openLimits, /session\.step\.ended/);
  assert.match(openLimits, /metadata\.cumulativeUsage/);
});

test("compose plantilla fija versiones Langfuse v4 y publica solo en 127.0.0.1", () => {
  assert.ok(existsSync(COMPOSE_TEMPLATE), "docker-compose.yml de assets");
  const text = readFileSync(COMPOSE_TEMPLATE, "utf8");
  assert.match(text, /langfuse\/langfuse:4\.90\.0/);
  assert.match(text, /langfuse\/langfuse-worker:4\.90\.0/);
  assert.match(text, /TELEMETRY_ENABLED:\s*"false"/);
  assert.match(text, /127\.0\.0\.1:3000:3000/);
  assert.doesNotMatch(text, /^\s*-\s+3000:3000\s*$/m);
  assert.match(text, /postgres:17\./);
  assert.match(text, /redis:7\./);
  assert.match(text, /# Langfuse v4 requiere ClickHouse 25\.12 como mínimo\./);
  assert.match(text, /clickhouse-server:25\.12\.11\.4/);
});

test("apply inicial copia el pin ClickHouse compatible y mantiene las imágenes del stack", async () => {
  const dir = project();
  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 2) });

  const compose = readFileSync(join(dir, LANGFUSE_DIR, "docker-compose.yml"), "utf8");
  assert.match(compose, /clickhouse-server:25\.12\.11\.4/);
  assert.match(compose, /langfuse\/langfuse:4\.90\.0/);
  assert.match(compose, /langfuse\/langfuse-worker:4\.90\.0/);
  assert.match(compose, /postgres:17\./);
  assert.match(compose, /redis:7\./);
});

test("reaplicar migra solo el tag ClickHouse legado y conserva claves, configuración y volúmenes", async () => {
  const dir = project();
  const langfuseDir = join(dir, LANGFUSE_DIR);
  mkdirSync(langfuseDir, { recursive: true });
  const composePath = join(langfuseDir, "docker-compose.yml");
  const source = readFileSync(COMPOSE_TEMPLATE, "utf8");
  const legacy = source.replace("clickhouse-server:25.12.11.4", "clickhouse-server:24.8.14.39")
    .replace(/^services:\r?\n/m, "services:\n  custom-service:\n    image: example/custom:9.1\n")
    .replace(/^  clickhouse:\r?\n/m, "  clickhouse:\n    labels:\n      local.marker: keep-me\n");
  writeFileSync(composePath, legacy, "utf8");
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://local\nLANGFUSE_PUBLIC_KEY=pk-local\nLANGFUSE_SECRET_KEY=sk-local\n", "utf8");
  const localComposeEnv = "CLICKHOUSE_PASSWORD=local-password\n";
  writeFileSync(join(langfuseDir, ".env"), localComposeEnv, "utf8");

  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 4) });

  const updated = readFileSync(composePath, "utf8");
  assert.equal((updated.match(/clickhouse-server:25\.12\.11\.4/g) ?? []).length, 1);
  assert.doesNotMatch(updated, /clickhouse-server:24\.8\.14\.39/);
  assert.match(updated, /image: example\/custom:9\.1/);
  assert.match(updated, /local\.marker: keep-me/);
  assert.match(updated, /langfuse_clickhouse_data:/);
  assert.equal(readFileSync(join(dir, ".env"), "utf8"), "LANGFUSE_HOST=http://local\nLANGFUSE_PUBLIC_KEY=pk-local\nLANGFUSE_SECRET_KEY=sk-local\n");
  assert.equal(readFileSync(join(langfuseDir, ".env"), "utf8"), localComposeEnv);
});

test("reaplicar conserva tag ClickHouse personalizado aunque el servicio cierre services", async () => {
  const dir = project();
  const langfuseDir = join(dir, LANGFUSE_DIR);
  mkdirSync(langfuseDir, { recursive: true });
  const composePath = join(langfuseDir, "docker-compose.yml");
  const template = readFileSync(COMPOSE_TEMPLATE, "utf8");
  const clickhouseService = template.match(/^  clickhouse:\r?\n[\s\S]*?(?=^  minio:)/m)?.[0];
  assert.ok(clickhouseService, "la plantilla debe declarar el servicio ClickHouse");
  const compose = `services:\n  custom-service:\n    image: example/custom:9.1\n${clickhouseService.replace("25.12.11.4", "24.9.2.1")}\nvolumes:\n  local_data:\n`;
  writeFileSync(composePath, compose, "utf8");

  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 6) });

  const updated = readFileSync(composePath, "utf8");
  assert.match(updated, /clickhouse-server:24\.9\.2\.1/);
  assert.doesNotMatch(updated, /clickhouse-server:25\.12\.11\.4/);
  assert.match(updated, /^volumes:\s*$/m);
});

test("reaplicar migra el tag legado cuando ClickHouse es el último servicio antes de volumes", async () => {
  const dir = project();
  const langfuseDir = join(dir, LANGFUSE_DIR);
  mkdirSync(langfuseDir, { recursive: true });
  const composePath = join(langfuseDir, "docker-compose.yml");
  const template = readFileSync(COMPOSE_TEMPLATE, "utf8");
  const clickhouseService = template.match(/^  clickhouse:\r?\n[\s\S]*?(?=^  minio:)/m)?.[0];
  assert.ok(clickhouseService, "la plantilla debe declarar el servicio ClickHouse");
  writeFileSync(composePath, `services:\n${clickhouseService.replace("25.12.11.4", "24.8.14.39")}\nvolumes:\n  local_data:\n`, "utf8");

  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 8) });

  const updated = readFileSync(composePath, "utf8");
  assert.match(updated, /clickhouse-server:25\.12\.11\.4/);
  assert.doesNotMatch(updated, /clickhouse-server:24\.8\.14\.39/);
  assert.match(updated, /^volumes:\s*$/m);
  assert.match(updated, /local_data:/);
});

test("reaplicar migra el tag legado cuando el bloque clickhouse termina al final del fichero", async () => {
  const dir = project();
  const langfuseDir = join(dir, LANGFUSE_DIR);
  mkdirSync(langfuseDir, { recursive: true });
  const composePath = join(langfuseDir, "docker-compose.yml");
  writeFileSync(
    composePath,
    "services:\n  clickhouse:\n    image: docker.io/clickhouse/clickhouse-server:24.8.14.39",
    "utf8",
  );

  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 9) });

  const updated = readFileSync(composePath, "utf8");
  assert.match(updated, /clickhouse-server:25\.12\.11\.4/);
  assert.doesNotMatch(updated, /clickhouse-server:24\.8\.14\.39/);
});

test("reaplicar limita la migración de ClickHouse ante un encabezado top-level", async () => {
  const dir = project();
  const langfuseDir = join(dir, LANGFUSE_DIR);
  mkdirSync(langfuseDir, { recursive: true });
  const composePath = join(langfuseDir, "docker-compose.yml");
  const compose = [
    "services:",
    "  clickhouse:",
    "    image: docker.io/clickhouse/clickhouse-server:24.8.14.39",
    "x-legacy-example:",
    "    image: docker.io/clickhouse/clickhouse-server:24.8.14.39",
    "",
  ].join("\n");
  writeFileSync(composePath, compose, "utf8");

  await apply({ root: dir, tool: "claude", run: fakeRun(), skipDocker: true, random: (n) => Buffer.alloc(n, 10) });

  const updated = readFileSync(composePath, "utf8");
  assert.match(updated, /services:\n  clickhouse:\n    image: docker\.io\/clickhouse\/clickhouse-server:25\.12\.11\.4/);
  assert.match(updated, /x-legacy-example:\n    image: docker\.io\/clickhouse\/clickhouse-server:24\.8\.14\.39/);
});

test("parseArgs lee detect/apply/reset y opciones", () => {
  assert.deepEqual(parseArgs(["detect", "--tool", "cursor"]), { command: "detect", root: null, tool: "cursor", dropData: false, skipDocker: false });
  assert.deepEqual(parseArgs(["reset", "--drop-data", "--root", "/tmp/x", "--skip-docker"]), {
    command: "reset",
    root: "/tmp/x",
    tool: null,
    dropData: true,
    skipDocker: true,
  });
  assert.throws(() => parseArgs(["apply", "--tool"]), /--tool necesita/);
  assert.throws(() => parseArgs(["detect", "--nope"]), /Argumento desconocido/);
  assert.throws(() => parseArgs(["apply", "--root"]), /--root necesita/);
});

test("upsertEnvKeys y ensureEnvExample documentan LANGFUSE_* sin secretos", () => {
  const env = upsertEnvKeys(null, {
    LANGFUSE_HOST: LANGFUSE_HOST_DEFAULT,
    LANGFUSE_PUBLIC_KEY: "pk-lf-x",
    LANGFUSE_SECRET_KEY: "sk-lf-y",
  });
  const values = parseEnv(env);
  assert.equal(values.LANGFUSE_HOST, LANGFUSE_HOST_DEFAULT);
  assert.equal(values.LANGFUSE_JUDGE_MODEL, undefined);
  const example = ensureEnvExample("# base\n");
  assert.match(example.text, /LANGFUSE_HOST=/);
  assert.match(example.text, /LANGFUSE_JUDGE_MODEL=$/m);
  assert.match(example.text, /LANGFUSE_JUDGE_BASE_URL=$/m);
  assert.match(example.text, /LANGFUSE_JUDGE_API_KEY=$/m);
  assert.doesNotMatch(example.text, /sk-lf-/);
  assert.equal(example.result, "updated");
});

test("merge sandbox añade localhost sin activar sandbox", () => {
  const claude = mergeClaudeSandbox('{"sandbox":{"network":{"allowedDomains":["github.com"]}}}\n');
  assert.ok(claude.added.includes("localhost"));
  const claudeData = JSON.parse(claude.text);
  assert.deepEqual(claudeData.sandbox.network.allowedDomains.slice(-2).sort(), ["127.0.0.1", "localhost"].sort());
  assert.equal(claudeData.sandbox.enabled, undefined);

  const cursor = mergeCursorSandbox(null);
  assert.ok(JSON.parse(cursor.text).networkPolicy.allow.includes("localhost"));

  const codex = mergeCodexSandbox('default_permissions = "github-net"\n\n[permissions.github-net.network.domains]\n"github.com" = "allow"\n');
  assert.match(codex.text, /"localhost" = "allow"/);
  assert.match(codex.text, /"127\.0\.0\.1" = "allow"/);
});

test("sin_apply_no_cambia_comportamiento_base: detect sin Docker ni .langfuse", async () => {
  const dir = project();
  const run = fakeRun({
    "docker info": { ok: false, out: "", missing: true },
  });
  const r = await detect({ root: dir, tool: "claude", run });
  assert.equal(r.docker.ok, false);
  assert.equal(r.langfuseDir.exists, false);
  assert.equal(r.env.exists, false);
  assert.equal(r.hooks.claude.registered, false);
  assert.equal(r.hooks.cursor.registered, false);
  assert.equal(r.retentionDays, RETENTION_DAYS);
  assert.ok(!existsSync(join(dir, LANGFUSE_DIR)));
});

test("apply_escribe_env_sandbox_y_compose sin Docker real", async () => {
  const dir = project();
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(
    join(dir, ".claude", "settings.json"),
    `${JSON.stringify({ sandbox: { network: { allowedDomains: ["github.com"] } } }, null, 2)}\n`,
  );
  const run = fakeRun();
  const r = await apply({ root: dir, tool: "claude", run, skipDocker: true, random: (n) => Buffer.alloc(n, 7) });

  assert.ok(existsSync(join(dir, LANGFUSE_DIR, "docker-compose.yml")));
  assert.ok(existsSync(join(dir, LANGFUSE_DIR, ".env")));
  const compose = readFileSync(join(dir, LANGFUSE_DIR, "docker-compose.yml"), "utf8");
  assert.match(compose, /TELEMETRY_ENABLED:\s*"false"/);
  assert.match(compose, /127\.0\.0\.1:3000:3000/);

  const env = parseEnv(readFileSync(join(dir, ".env"), "utf8"));
  for (const k of ["LANGFUSE_HOST", "LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"]) {
    assert.ok(env[k], k);
  }
  assert.equal(env.LANGFUSE_HOST, LANGFUSE_HOST_DEFAULT);
  for (const k of ["LANGFUSE_JUDGE_BASE_URL", "LANGFUSE_JUDGE_API_KEY", "LANGFUSE_JUDGE_MODEL"]) {
    assert.equal(env[k], undefined, `${k} no debe tener valor por defecto`);
  }
  assert.deepEqual(PROJECT_ENV_KEYS.includes("LANGFUSE_JUDGE_BASE_URL"), true);

  const example = readFileSync(join(dir, ".env.example"), "utf8");
  assert.match(example, /LANGFUSE_JUDGE_MODEL/);

  const settings = JSON.parse(readFileSync(join(dir, ".claude", "settings.json"), "utf8"));
  assert.ok(settings.sandbox.network.allowedDomains.includes("localhost"));
  assert.ok(settings.hooks?.SessionStart);
  assert.equal(settings.sandbox.enabled, undefined);

  // Solo la herramienta pedida.
  assert.ok(!existsSync(join(dir, ".cursor", "hooks.json")));
  assert.ok(!existsSync(join(dir, ".cursor", "sandbox.json")));
  assert.ok(!existsSync(join(dir, ".codex", "hooks.json")));
  assert.ok(!existsSync(join(dir, ".codex", "config.toml")));
  assert.ok(!existsSync(join(dir, OPENCODE_PLUGIN_DIR, "index.ts")));
  assert.equal(r.tool, "claude");

  assert.equal(r.retentionDays, RETENTION_DAYS);
  assert.equal(r.compose.result, "skipped");
});

test("apply exige --tool y registra solo esa herramienta", async () => {
  const dir = project();
  const run = fakeRun();
  await assert.rejects(() => apply({ root: dir, run, skipDocker: true }), (e) => e instanceof SetupLangfuseError && e.code === 2 && /--tool/.test(e.message));
  await assert.rejects(() => detect({ root: dir, run }), (e) => e instanceof SetupLangfuseError && e.code === 2);

  // Un proyecto con los hooks de Claude de una versión anterior pasa a Cursor.
  await apply({ root: dir, tool: "claude", run, skipDocker: true, random: (n) => Buffer.alloc(n, 2) });
  assert.match(readFileSync(join(dir, ".claude", "settings.json"), "utf8"), /adapters\/claude\.mjs/);
  const r = await apply({ root: dir, tool: "cursor", run, skipDocker: true, random: (n) => Buffer.alloc(n, 3) });
  assert.ok(existsSync(join(dir, ".cursor", "hooks.json")));
  assert.doesNotMatch(readFileSync(join(dir, ".claude", "settings.json"), "utf8"), /adapters\/claude\.mjs/);
  assert.doesNotMatch(readFileSync(join(dir, ".claude", "settings.json"), "utf8"), /localhost/);
  assert.equal(r.hooks.claude.result, "updated");
  assert.equal(r.hooks.codex.result, "missing");
  assert.ok(!existsSync(join(dir, ".codex", "hooks.json")));

  const d = await detect({ root: dir, tool: "cursor", run });
  assert.deepEqual(d.otherToolsRegistered, []);
  assert.equal(d.hooks.cursor.registered, true);
});

test("apply sin Docker real falla antes de escribir", async () => {
  const dir = project();
  const run = fakeRun({
    "docker info": { ok: false, out: "", missing: true },
  });
  await assert.rejects(() => apply({ root: dir, tool: "claude", run, skipDocker: false }), (e) => {
    assert.ok(e instanceof SetupLangfuseError);
    assert.match(e.message, /Docker|No se ha escrito/);
    return true;
  });
  assert.ok(!existsSync(join(dir, LANGFUSE_DIR)));
  assert.ok(!existsSync(join(dir, ".env")));
});

test("reset_y_drop_data revierte hooks/sandbox y borra .langfuse", async () => {
  const dir = project();
  const run = fakeRun();
  await apply({ root: dir, tool: "cursor", run, skipDocker: true, random: (n) => Buffer.alloc(n, 3) });
  assert.ok(existsSync(join(dir, LANGFUSE_DIR)));

  const soft = await reset({ root: dir, dropData: false, run, skipDocker: true });
  assert.ok(soft.env.removed.includes("LANGFUSE_HOST"));
  assert.equal(soft.data.dropped, false);
  assert.ok(existsSync(join(dir, LANGFUSE_DIR, "docker-compose.yml")));
  assert.equal(soft.hooks.cursor.result, "removed");

  // Vuelve a apply con otra herramienta y drop-data
  await apply({ root: dir, tool: "opencode", run, skipDocker: true, random: (n) => Buffer.alloc(n, 9) });
  const hard = await reset({ root: dir, dropData: true, run, skipDocker: true });
  assert.equal(hard.hooks.opencode.result, "removed");
  assert.equal(hard.data.dropped, true);
  assert.ok(!existsSync(join(dir, LANGFUSE_DIR)));
});

test("reset --tool quita solo ese adaptador y conserva claves y datos", async () => {
  const dir = project();
  const run = fakeRun();
  await apply({ root: dir, tool: "codex", run, skipDocker: true, random: (n) => Buffer.alloc(n, 4) });
  const r = await reset({ root: dir, tool: "codex", run, skipDocker: true });
  assert.equal(r.hooks.codex.result, "removed");
  assert.deepEqual(r.env.removed, []);
  assert.ok(parseEnv(readFileSync(join(dir, ".env"), "utf8")).LANGFUSE_HOST);
  assert.ok(existsSync(join(dir, LANGFUSE_DIR, "docker-compose.yml")));
});

test("reset conserva hooks.json editado a mano", async () => {
  const dir = project();
  const run = fakeRun();
  await apply({ root: dir, tool: "cursor", run, skipDocker: true, random: (n) => Buffer.alloc(n, 1) });
  writeFileSync(join(dir, ".cursor", "hooks.json"), `${JSON.stringify({ version: 1, hooks: { stop: [] } }, null, 2)}\n`);
  const r = await reset({ root: dir, dropData: true, run, skipDocker: true });
  assert.equal(r.hooks.cursor.result, "conserved");
  assert.ok(existsSync(join(dir, ".cursor", "hooks.json")));
  assert.ok((r.warnings ?? []).some((w) => /hooks\.json/.test(w)));
});

// CB-06 (TASK-15): comparación del hash previo para sandbox y hooks editados a mano.
test("apply_conserva_y_avisa_sandbox_y_hooks_editados_a_mano", async () => {
  const MANAGED = {
    claude: { ".claude/settings.json": "json" },
    cursor: { ".cursor/sandbox.json": "json", ".cursor/hooks.json": "json" },
    codex: { ".codex/config.toml": "toml", ".codex/hooks.json": "json" },
  };
  for (const [tool, managed] of Object.entries(MANAGED)) {
    const dir = project();
    const run = fakeRun();
    await apply({ root: dir, tool, run, skipDocker: true, random: (n) => Buffer.alloc(n, 5) });

    // Un re-apply sin cambios no es edición manual: no avisa ni conserva.
    const clean = await apply({ root: dir, tool, run, skipDocker: true, random: (n) => Buffer.alloc(n, 4) });
    assert.deepEqual(clean.warnings, [], tool);
    assert.equal(clean.sandbox[tool].result, "unchanged", tool);
    assert.equal(clean.hooks[tool].result, "unchanged", tool);

    // Edita a mano cada fichero gestionado entre apply y otro apply.
    for (const [rel, kind] of Object.entries(managed)) {
      const path = join(dir, rel);
      assert.ok(existsSync(path), `${rel}: debe existir tras apply`);
      if (kind === "json") {
        const data = JSON.parse(readFileSync(path, "utf8"));
        data.manualMarker = `manual-${tool}`;
        writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
      } else {
        writeFileSync(path, `${readFileSync(path, "utf8")}manual_marker = "manual-${tool}"\n`);
      }
    }

    const second = await apply({ root: dir, tool, run, skipDocker: true, random: (n) => Buffer.alloc(n, 6) });
    assert.equal(second.sandbox[tool].result, "conserved", tool);
    assert.equal(second.hooks[tool].result, "conserved", tool);
    for (const rel of Object.keys(managed)) {
      assert.ok((second.warnings ?? []).some((w) => w.includes(rel)), `apply: warnings debe avisar de ${rel}`);
      assert.match(readFileSync(join(dir, rel), "utf8"), new RegExp(`manual-${tool}`), `apply: el contenido manual de ${rel} debe sobrevivir`);
    }

    // reset conserva y avisa igual que apply.
    const r = await reset({ root: dir, dropData: false, run, skipDocker: true });
    assert.equal(r.sandbox[tool].result, "conserved", tool);
    assert.equal(r.hooks[tool].result, "conserved", tool);
  }
});

// --- Evaluación local (TASK-07) ---
// Ollama y Langfuse se fakean: ni red, ni contenedores, ni SDK de Langfuse.
function evalFetchFactory(options = {}) {
  const {
    score = 0.8,
    reason = "cumple plantilla",
    trace = null,
    datasetStatus = 201,
    itemStatus = 201,
    rejected = [],
  } = options;
  const calls = [];
  const jsonResponse = (value, status = 200) => ({
    ok: status < 400,
    status,
    json: async () => value,
    text: async () => JSON.stringify(value),
  });
  const impl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body });
    if (u.endsWith("/chat/completions")) {
      return jsonResponse({ choices: [{ message: { content: JSON.stringify({ score, reason }) } }] });
    }
    if (u.includes(DATASETS_V2_API)) return jsonResponse({ id: "ds-1" }, datasetStatus);
    if (u.includes(DATASET_ITEMS_API)) return jsonResponse({ id: "item-lf-1" }, itemStatus);
    if (u.includes("/api/public/otel/v1/traces")) return jsonResponse({});
    if (u.includes(SCORES_PATH)) return jsonResponse({ rejected });
    if (u.includes(TRACES_PATH)) return jsonResponse(trace ?? {});
    throw new Error(`unexpected url ${u}`);
  };
  return { impl, calls };
}

function writeEvalEnv(dir) {
  writeFileSync(
    join(dir, ".env"),
    [
      "LANGFUSE_HOST=http://127.0.0.1:3000",
      "LANGFUSE_PUBLIC_KEY=pk-lf-test",
      "LANGFUSE_SECRET_KEY=sk-lf-test",
      "LANGFUSE_JUDGE_BASE_URL=https://juez.example.com/v1",
      "LANGFUSE_JUDGE_API_KEY=clave-juez-de-prueba",
      "LANGFUSE_JUDGE_MODEL=modelo-juez",
      "EVAL_SECRET=secreto-de-prueba-123",
      "",
    ].join("\n"),
  );
}

test("juez_configurable_sin_default_contrato_experimento", async () => {
  assert.equal(JUDGE_MODEL_DEFAULT, "");

  const dir = project();
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://127.0.0.1:3000\nLANGFUSE_JUDGE_MODEL=mistral\n");
  assert.equal(judgeModel(dir), "mistral");
  writeFileSync(join(dir, ".env"), "LANGFUSE_HOST=http://127.0.0.1:3000\n");
  assert.equal(judgeModel(dir), "");
  assert.throws(
    () => ensureJudgeConfig({ model: "", baseUrl: "https://juez.example.com/v1" }),
    (e) => e instanceof EvalLangfuseError && /Falta LANGFUSE_JUDGE_MODEL/.test(e.message),
  );
  assert.throws(
    () => ensureJudgeConfig({ model: "modelo-juez", baseUrl: "" }),
    (e) => e instanceof EvalLangfuseError && /Falta LANGFUSE_JUDGE_BASE_URL/.test(e.message),
  );
  assert.equal(
    ensureJudgeConfig({ model: "modelo-juez", baseUrl: "https://juez.example.com/v1/" }).baseUrl,
    "https://juez.example.com/v1",
  );

  const created = upsertDatasetLocal({ root: dir, name: "ciclo-spec", description: "casos de spec" });
  assert.equal(created.result, "created");
  const added = addItemLocal({
    root: dir,
    name: "ciclo-spec",
    input: "Issue con huecos",
    expected: "Spec con secciones Spec Plan Tasks",
    id: "i1",
  });
  assert.equal(added.result, "added");

  const { impl: fetchImpl, calls } = evalFetchFactory({
    reason: "acepta sk-lf-test y cumple plantilla",
  });

  writeEvalEnv(dir);
  assert.deepEqual(judgeConfig(dir), {
    model: "modelo-juez",
    baseUrl: "https://juez.example.com/v1",
    apiKey: "clave-juez-de-prueba",
  });

  const run = await runExperiment({
    root: dir,
    name: "ciclo-spec",
    experiment: "exp-unit",
    fetchImpl,
    actualResolver: async () => "Spec Plan Tasks con ghp_abcdefghijklmnopqrstuvwxyz012345",
  });
  assert.equal(run.model, "modelo-juez");
  assert.equal(run.experiment.name, "exp-unit");
  assert.equal(run.experiment.itemCount, 1);
  assert.equal(run.experiment.averageScore, 0.8);
  assert.ok(existsSync(run.path));
  assert.equal(run.scorePosts[0].ok, true);

  const judgeCall = calls.find((c) => c.url.endsWith("/chat/completions"));
  assert.ok(judgeCall, "el juez debe usar un endpoint compatible con OpenAI");
  assert.match(judgeCall.headers.Authorization, /^Bearer clave-juez-de-prueba$/);

  const otlpCall = calls.find((c) => c.url.includes("/api/public/otel/v1/traces"));
  assert.ok(otlpCall, "el experimento debe enviar trazas OTLP");
  const spans = JSON.parse(otlpCall.body).resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, 1);
  const attrs = Object.fromEntries(spans[0].attributes.map((a) => [a.key, Object.values(a.value)[0]]));
  assert.equal(attrs["langfuse.experiment.name"], "exp-unit");
  assert.equal(attrs["gen_ai.request.model"], "modelo-juez");

  const scoreCall = calls.find((c) => c.url.includes(SCORES_PATH));
  assert.ok(scoreCall, "el experimento debe publicar scores");
  const scoreBody = JSON.parse(scoreCall.body);
  assert.ok(Array.isArray(scoreBody));
  assert.equal(scoreBody[0].name, "delivery-workflow-judge");
  assert.equal(scoreBody[0].value, 0.8);
  assert.equal(scoreBody[0].traceId, spans[0].traceId);
  assert.deepEqual(scoreBody[0].metadata, {
    experiment: "exp-unit",
    dataset: "ciclo-spec",
    itemId: "i1",
    model: "modelo-juez",
  });
  assert.match(scoreBody[0].comment, /REDACTED/);
  assert.doesNotMatch(scoreBody[0].comment, /sk-lf-test/);
  const saved = readFileSync(run.path, "utf8");
  assert.doesNotMatch(saved, /ghp_abcdef/);

  const parsed = parseJudgeResponse('```json\n{"score":0.5,"reason":"ok"}\n```');
  assert.equal(parsed.score, 0.5);
  const prompt = buildJudgePrompt({ input: "a", expected: "b", actual: "c" });
  assert.match(prompt, /Entrada/);
  const judged = await callJudge({
    model: "modelo-juez",
    prompt,
    baseUrl: "https://juez.example.com/v1",
    apiKey: "clave-juez-de-prueba",
    fetchImpl,
  });
  assert.equal(judged.score, 0.8);

  const contract = experimentContract({
    name: "e",
    model: "modelo-juez",
    datasetName: "d",
    results: [{ itemId: "1", score: 1, reason: "x" }],
  });
  assert.equal("judgeDefault" in contract, false);
  assert.equal(contract.averageScore, 1);

  const args = parseEvalArgs([
    "run",
    "--name",
    "ciclo-spec",
    "--no-langfuse-scores",
    "--judge-base-url",
    "http://127.0.0.1:11434/v1",
  ]);
  assert.equal(args.command, "run");
  assert.equal(args.judgeBaseUrl, "http://127.0.0.1:11434/v1");
});

test("sincroniza_dataset_e_items_con_langfuse_fakeado", async () => {
  const dir = project();
  writeEvalEnv(dir);
  const { impl: fetchImpl, calls } = evalFetchFactory();

  upsertDatasetLocal({ root: dir, name: "ciclo-spec", description: "casos de spec" });
  addItemLocal({
    root: dir,
    name: "ciclo-spec",
    id: "i1",
    input: "Input secreto-de-prueba-123",
    expected: "Esperado",
    traceId: "tr-1",
  });
  addItemLocal({ root: dir, name: "ciclo-spec", id: "i2", input: "Otro input", expected: "" });

  const synced = await syncDatasetToLangfuse({ root: dir, name: "ciclo-spec", fetchImpl });
  assert.deepEqual(synced, { synced: true, dataset: "ciclo-spec", id: "ds-1", items: 2 });

  const datasetCall = calls.find((c) => c.url.includes(DATASETS_V2_API));
  assert.equal(datasetCall.method, "POST");
  assert.deepEqual(JSON.parse(datasetCall.body), {
    name: "ciclo-spec",
    description: "casos de spec",
    metadata: { source: "delivery-workflow" },
  });
  assert.match(datasetCall.headers.Authorization, /^Basic /);

  const itemCalls = calls.filter((c) => c.url.includes(DATASET_ITEMS_API));
  assert.equal(itemCalls.length, 2);
  const first = JSON.parse(itemCalls[0].body);
  assert.equal(first.datasetName, "ciclo-spec");
  assert.equal(first.id, "ciclo-spec--i1");
  assert.equal(first.input.text, "Input [REDACTED]");
  assert.equal(first.expectedOutput.text, "Esperado");
  assert.equal(first.metadata.source, "manual");
  assert.equal(first.metadata.itemId, "i1");
  assert.equal(first.sourceTraceId, "tr-1");
  assert.deepEqual(JSON.parse(itemCalls[1].body).expectedOutput, {});

  const dataset = loadDataset(dir, "ciclo-spec");
  assert.equal(dataset.items[0].langfuseItemId, "item-lf-1");
  assert.equal(dataset.items[1].langfuseItemId, "item-lf-1");

  // Sin LANGFUSE_HOST no se sincroniza ni se llama a la red.
  const noHost = project();
  upsertDatasetLocal({ root: noHost, name: "d" });
  const neverFetch = () => {
    throw new Error("no debe llamar a Langfuse sin LANGFUSE_HOST");
  };
  const idle = await syncDatasetToLangfuse({ root: noHost, name: "d", fetchImpl: neverFetch });
  assert.equal(idle.synced, false);
  assert.match(idle.reason, /LANGFUSE_HOST/);
  assert.equal(idle.items, 0);

  const noKeys = project();
  writeFileSync(join(noKeys, ".env"), "LANGFUSE_HOST=http://127.0.0.1:3000\n");
  upsertDatasetLocal({ root: noKeys, name: "d" });
  await assert.rejects(
    () => syncDatasetToLangfuse({ root: noKeys, name: "d", fetchImpl: neverFetch }),
    (e) => e instanceof EvalLangfuseError && /Faltan LANGFUSE_PUBLIC_KEY/.test(e.message),
  );

  const badDataset = evalFetchFactory({ datasetStatus: 500 });
  await assert.rejects(
    () => syncDatasetToLangfuse({ root: dir, name: "ciclo-spec", fetchImpl: badDataset.impl }),
    (e) => e instanceof EvalLangfuseError && /rechazó el dataset/.test(e.message),
  );
  const badItem = evalFetchFactory({ itemStatus: 422 });
  await assert.rejects(
    () => syncDatasetToLangfuse({ root: dir, name: "ciclo-spec", fetchImpl: badItem.impl }),
    (e) => e instanceof EvalLangfuseError && /rechazó el ítem/.test(e.message),
  );
});

test("dataset_desde_traza_y_cli_eval_con_fakes", async () => {
  const dir = project();
  writeEvalEnv(dir);
  const trace = { id: "tr-9", name: "claude/Stop", input: "entrada real", output: "salida real" };
  const { impl: fetchImpl, calls } = evalFetchFactory({ trace });
  const config = {
    host: "http://127.0.0.1:3000",
    publicKey: "pk-lf-test",
    secretKey: "sk-lf-test",
    enabled: true,
  };

  const fromTrace = await fetchTraceForItem("tr-9", config, fetchImpl);
  assert.equal(fromTrace.input, "entrada real");
  assert.equal(fromTrace.expected, "salida real");

  const added = await runCli(["add-item", "--name", "desde-traza", "--trace-id", "tr-9", "--root", dir], {
    fetchImpl,
  });
  assert.equal(added.item.source, "trace");
  assert.equal(added.item.traceId, "tr-9");
  assert.equal(added.item.input, "entrada real");
  assert.equal(added.synced.synced, true);
  const itemCalls = calls.filter((c) => c.url.includes(DATASET_ITEMS_API));
  assert.equal(JSON.parse(itemCalls[0].body).sourceTraceId, "tr-9");

  const upsert = await runCli(["upsert-dataset", "--name", "desde-traza", "--root", dir, "--no-langfuse-sync"], {
    fetchImpl,
  });
  assert.equal(upsert.result, "updated");
  assert.equal(upsert.synced, null);

  const localRun = await runCli(["run", "--name", "desde-traza", "--root", dir, "--no-langfuse-scores"], {
    fetchImpl,
  });
  assert.equal(localRun.scorePosts.length, 0);
  assert.equal(localRun.experimentTraces, null);
  assert.ok(existsSync(localRun.path));

  const before = calls.length;
  await assert.rejects(
    () => runCli(["desconocido"], { fetchImpl }),
    (e) => e instanceof EvalLangfuseError && /Uso:/.test(e.message),
  );
  assert.equal(calls.length, before);
});

test("eval_falla_claramente_sin_configuracion_del_juez_sin_host_o_con_scores_rechazados", async () => {
  const dir = project();
  writeEvalEnv(dir);
  upsertDatasetLocal({ root: dir, name: "d", description: "d" });
  addItemLocal({ root: dir, name: "d", input: "a", expected: "b", id: "i1" });

  const sinModelo = project();
  writeFileSync(join(sinModelo, ".env"), "LANGFUSE_JUDGE_BASE_URL=https://juez.example.com/v1\n");
  upsertDatasetLocal({ root: sinModelo, name: "d" });
  addItemLocal({ root: sinModelo, name: "d", input: "a", expected: "b" });
  await assert.rejects(
    () => runExperiment({ root: sinModelo, name: "d", fetchImpl: evalFetchFactory().impl }),
    (e) => e instanceof EvalLangfuseError && /Falta LANGFUSE_JUDGE_MODEL/.test(e.message),
  );

  const sinBase = project();
  writeFileSync(join(sinBase, ".env"), "LANGFUSE_JUDGE_MODEL=modelo-juez\n");
  upsertDatasetLocal({ root: sinBase, name: "d" });
  addItemLocal({ root: sinBase, name: "d", input: "a", expected: "b" });
  await assert.rejects(
    () => runExperiment({ root: sinBase, name: "d", fetchImpl: evalFetchFactory().impl }),
    (e) => e instanceof EvalLangfuseError && /Falta LANGFUSE_JUDGE_BASE_URL/.test(e.message),
  );

  const down = async () => {
    throw new Error("ECONNREFUSED");
  };
  await assert.rejects(
    () => runExperiment({ root: dir, name: "d", fetchImpl: down }),
    (e) => e instanceof EvalLangfuseError && /Fallo al llamar al juez/.test(e.message),
  );

  const rejected = evalFetchFactory({ rejected: [{ id: "s1" }] });
  await assert.rejects(
    () => runExperiment({ root: dir, name: "d", experiment: "exp-rechazo", fetchImpl: rejected.impl }),
    (e) => e instanceof EvalLangfuseError && /rechazó el score/.test(e.message),
  );

  const noHost = project();
  writeFileSync(
    join(noHost, ".env"),
    "LANGFUSE_JUDGE_BASE_URL=https://juez.example.com/v1\nLANGFUSE_JUDGE_MODEL=modelo-juez\n",
  );
  upsertDatasetLocal({ root: noHost, name: "d" });
  addItemLocal({ root: noHost, name: "d", input: "a", expected: "b" });
  const okFetch = evalFetchFactory();
  await assert.rejects(
    () => runExperiment({ root: noHost, name: "d", fetchImpl: okFetch.impl }),
    (e) => e instanceof EvalLangfuseError && /Falta LANGFUSE_HOST/.test(e.message),
  );
  assert.ok(!okFetch.calls.some((c) => c.url.includes(SCORES_PATH)));

  const emptyContract = experimentContract({ name: "e", model: "m", datasetName: "d", results: [] });
  assert.equal(emptyContract.itemCount, 0);
  assert.equal(emptyContract.averageScore, 0);
});
