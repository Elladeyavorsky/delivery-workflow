// Guardia del ciclo (skill cycle-guard): reglas del hook, salida por herramienta, instalación y check-status.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CONTEXT_LIMIT,
  CONTEXT_MARGIN,
  MESSAGES,
  PENDING_TTL_MS,
  decide,
  detectTool,
  contextLimitFrom,
  contextThreshold,
  emptyState,
  firstInputTokens,
  formatOutput,
  isEmptyWait,
  issueOf,
  lastInputTokens,
  listPending,
  loadState,
  normalize,
  pendingDirOf,
  recordSubagent,
  runHook,
  saveState,
  statePath,
  subagentLogOf,
  SUBAGENT_RESULT,
} from "../.apm/skills/cycle-guard/scripts/guard.mjs";
import {
  apply,
  codexCompactLimit,
  detect,
  reset,
  run,
  statusLine,
  withCodexCompactLimit,
} from "../.apm/skills/cycle-guard/scripts/setup-cycle-guard.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const GUARD = join(root, ".apm/skills/cycle-guard/scripts/guard.mjs");

function project() {
  return mkdtempSync(join(tmpdir(), "cycle-guard-"));
}

const claude = (payload) => normalize("claude", payload);
const pre = (extra = {}) => claude({ hook_event_name: "PreToolUse", session_id: "s1", tool_name: "Bash", ...extra });
const NOW = 1_000_000;

/** RF-01 / RF-02: rechazo por contexto — /compact en este chat, sin chat nuevo ni «continúa #». */
function assertOverflowReason(reason) {
  assert.match(reason, /\/compact/);
  assert.match(reason, /este chat/);
  assert.doesNotMatch(reason, /continúa\s*#/i);
  assert.doesNotMatch(reason, /chat nuevo/i);
}

function withPending() {
  return decide(claude({ hook_event_name: "SubagentStart", session_id: "s1", agent_id: "a1" }), emptyState(), { now: NOW }).state;
}

test("rechaza la primera llamada con subagente pendiente", () => {
  const state = withPending();
  assert.equal(state.pending.length, 1);
  const r = decide(pre({ tool_use_id: "t1", tool_name: "Read", tool_input: { file_path: "x" } }), state, { now: NOW + 1000 });
  assert.equal(r.decision, "deny");
  assert.equal(r.reason, MESSAGES.pending);
  const out = formatOutput("claude", pre(), r);
  assert.equal(out.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(out.continue, undefined);
});

test("corta el turno al segundo intento", () => {
  let state = withPending();
  state = decide(pre({ tool_use_id: "t1", tool_input: { command: "ls" } }), state, { now: NOW + 1 }).state;
  const r = decide(pre({ tool_use_id: "t2", tool_input: { command: "git log" } }), state, { now: NOW + 2 });
  assert.equal(r.decision, "stop");
  const claudeOut = formatOutput("claude", pre(), r);
  assert.equal(claudeOut.continue, false);
  assert.equal(claudeOut.hookSpecificOutput.permissionDecision, "deny");
  // Codex no admite `continue` en PreToolUse: solo se rechaza.
  const codexOut = formatOutput("codex", normalize("codex", { hook_event_name: "PreToolUse" }), r);
  assert.equal(codexOut.continue, undefined);
  assert.equal(codexOut.hookSpecificOutput.permissionDecision, "deny");
  const cursorOut = formatOutput("cursor", normalize("cursor", { hook_event_name: "preToolUse" }), r);
  assert.equal(cursorOut.permission, "deny");
});

test("la misma llamada repetida (dos registros del hook) no suma intentos", () => {
  let state = withPending();
  const first = decide(pre({ tool_use_id: "t1" }), state, { now: NOW + 1 });
  state = first.state;
  const again = decide(pre({ tool_use_id: "t1" }), state, { now: NOW + 2 });
  assert.equal(again.decision, "deny");
  assert.equal(again.state.strikes, 1);
});

test("deja pasar las llamadas del subagente y lanzar otro subagente", () => {
  const state = withPending();
  const sub = decide(pre({ agent_id: "a1", tool_use_id: "t9", tool_input: { command: "sleep 5" } }), state, { now: NOW + 1 });
  assert.equal(sub.decision, "allow");
  const launch = decide(pre({ tool_name: "Agent", tool_use_id: "t10", tool_input: { subagent_type: "code-tester", prompt: "hola" } }), state, { now: NOW + 1 });
  assert.equal(launch.decision, "allow");
});

test("el stop del subagente y un mensaje de la persona liberan la guardia", () => {
  let state = withPending();
  state = decide(pre({ tool_use_id: "t1" }), state, { now: NOW + 1 }).state;
  state = decide(claude({ hook_event_name: "SubagentStop", session_id: "s1", agent_id: "a1" }), state, { now: NOW + 2 }).state;
  assert.equal(state.pending.length, 0);
  assert.equal(state.strikes, 0);
  assert.equal(decide(pre({ tool_use_id: "t2", tool_input: { command: "git status" } }), state, { now: NOW + 3 }).decision, "allow");
});

test("un pendiente caduca a los 30 minutos", () => {
  const state = withPending();
  const r = decide(pre({ tool_use_id: "t1", tool_input: { command: "git status" } }), state, { now: NOW + PENDING_TTL_MS + 1 });
  assert.equal(r.decision, "allow");
  assert.equal(r.state.pending.length, 0);
});

test("varios subagentes: bloquea hasta que paran todos", () => {
  let state = withPending();
  state = decide(claude({ hook_event_name: "SubagentStart", session_id: "s1", agent_id: "a2" }), state, { now: NOW }).state;
  state = decide(claude({ hook_event_name: "SubagentStop", session_id: "s1", agent_id: "a1" }), state, { now: NOW + 1 }).state;
  assert.equal(decide(pre({ tool_use_id: "t1", tool_input: { command: "ls" } }), state, { now: NOW + 2 }).decision, "deny");
});

test("rechaza esperas vacías y deja pasar órdenes reales", () => {
  for (const cmd of ["true", ":", "sleep 5", "sleep 0.5", "echo waiting", "sleep 5 && echo waiting", "sleep 2; true", "wait", "printf ."]) {
    assert.equal(isEmptyWait(cmd), true, cmd);
  }
  for (const cmd of ["git status", "npm test", "echo hola > fichero && git add fichero", "sleep 1 && npm test", "", null]) {
    assert.equal(isEmptyWait(cmd), false, String(cmd));
  }
  let state = emptyState();
  const first = decide(pre({ tool_use_id: "w1", tool_input: { command: "sleep 5 && echo waiting" } }), state, { now: NOW });
  assert.equal(first.decision, "deny");
  assert.equal(first.reason, MESSAGES.wait);
  state = first.state;
  assert.equal(decide(pre({ tool_use_id: "w2", tool_input: { command: "git status" } }), state, { now: NOW }).decision, "allow");
  assert.equal(decide(pre({ tool_use_id: "w3", tool_input: { command: "true" } }), state, { now: NOW }).decision, "stop");
});

test("Escenario 5: rechaza otra issue en la misma sesión", () => {
  const assignment = (n) => `Issue: ${n}\nHuella: abc123\nRonda: 1\nTask: TASK-02\n\nImplementa.`;
  let state = emptyState();
  const first = decide(pre({ tool_name: "Agent", tool_use_id: "l1", tool_input: { subagent_type: "code-developer", prompt: assignment(12) } }), state, { now: NOW });
  assert.equal(first.decision, "allow");
  state = first.state;
  assert.equal(state.issue, "12");
  const other = decide(pre({ tool_name: "Agent", tool_use_id: "l2", tool_input: { subagent_type: "code-developer", prompt: assignment(13) } }), state, { now: NOW });
  assert.equal(other.decision, "deny");
  assert.match(other.reason, /#12/);
  assert.match(other.reason, /continúa #13/);
  assert.match(other.reason, /chat nuevo/);
  assert.doesNotMatch(other.reason, /\/compact/);
  const spec = decide(pre({ tool_use_id: "l3", tool_input: { command: 'node ".agents/skills/issue-spec/scripts/issue-spec.mjs" read 13' } }), state, { now: NOW });
  assert.equal(spec.decision, "deny");
  const statusOther = decide(pre({ tool_use_id: "l3b", tool_input: { command: 'node ".agents/skills/issue-spec/scripts/issue-spec.mjs" status 13' } }), state, { now: NOW });
  assert.equal(statusOther.decision, "deny");
  const closeRoundOther = decide(pre({ tool_use_id: "l3c", tool_input: { command: 'node ".agents/skills/issue-spec/scripts/issue-spec.mjs" close-round 13 /tmp/r.md TASK-01' } }), state, { now: NOW });
  assert.equal(closeRoundOther.decision, "deny");
  const create = decide(pre({ tool_use_id: "l4", tool_input: { command: 'bash ".agents/skills/manage-issue/scripts/manage-issue.sh" "Add x" /tmp/b feat' } }), state, { now: NOW });
  assert.equal(create.decision, "deny");
  assert.equal(decide(pre({ tool_use_id: "l5", tool_input: { command: "node issue-spec.mjs tick 12 TASK-02 --expect-top abc" } }), state, { now: NOW }).decision, "allow");
  assert.equal(issueOf(pre({ tool_input: { command: "git status" } })), null);
});

test("una issue leída por un subagente no ata la sesión", () => {
  const read = (n, extra = {}) => pre({ agent_id: "a1", tool_use_id: `r${n}`, tool_input: { command: `node ".agents/skills/issue-spec/scripts/issue-spec.mjs" read ${n}` }, ...extra });
  const empty = decide(read(40), emptyState(), { now: NOW });
  assert.equal(empty.decision, "allow");
  assert.equal(empty.state.issue, null);
  const bound = decide(pre({ tool_name: "Agent", tool_use_id: "b1", tool_input: { subagent_type: "code-developer", prompt: "Issue: 12\nHuella: abc123\nRonda: 1\nTask: TASK-02\n\nImplementa." } }), emptyState(), { now: NOW });
  const other = decide(read(13), bound.state, { now: NOW });
  assert.equal(other.decision, "allow");
  assert.equal(other.state.issue, "12");
  const launch = decide(pre({ tool_name: "Agent", tool_use_id: "b2", tool_input: { subagent_type: "repo-reader", prompt: "Idea: x" } }), emptyState(), { now: NOW });
  assert.equal(launch.decision, "allow");
  assert.equal(launch.state.issue, null);
});

test("rechaza por encima de 80000 tokens en Claude", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  const line = (input, cache) => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: input, cache_read_input_tokens: cache, cache_creation_input_tokens: 0 } } });
  writeFileSync(transcript, `${line(1000, 2000)}\n${JSON.stringify({ type: "user" })}\n${line(500, 85000)}\n`);
  assert.equal(lastInputTokens(transcript), 85500);
  const r = decide(pre({ tool_use_id: "c1", tool_input: { command: "git status" } }), emptyState(), { now: NOW, contextTokens: 85500 });
  assert.equal(r.decision, "deny");
  assert.match(r.reason, /85500/);
  assertOverflowReason(r.reason);
  assert.equal(decide(pre({ tool_use_id: "c2" }), emptyState(), { now: NOW, contextTokens: CONTEXT_LIMIT }).decision, "allow");
  assert.equal(lastInputTokens(join(dir, "no-existe.jsonl")), null);
});

test("runHook lee el transcript, guarda el estado y calla la copia de Claude dentro de Cursor", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, `${JSON.stringify({ message: { usage: { input_tokens: 10000 } } })}\n${JSON.stringify({ message: { usage: { input_tokens: 90000 } } })}\n`);
  const out = runHook({ hook_event_name: "PreToolUse", session_id: "s9", tool_name: "Bash", tool_use_id: "x", tool_input: { command: "ls" }, transcript_path: transcript }, { tool: "claude", env: {}, root: dir });
  assert.equal(out.decision, "deny");
  assert.ok(existsSync(join(dir, ".cycle-guard", ".gitignore")));
  assert.ok(readdirSync(join(dir, ".cycle-guard", "sessions")).some((f) => f.startsWith("s9")));
  const inCursor = runHook({ hook_event_name: "PreToolUse", session_id: "s9", tool_input: { command: "sleep 1" } }, { tool: "claude", env: { CURSOR_VERSION: "3.0" }, root: dir });
  assert.equal(inCursor.decision, "allow");
  assert.equal(inCursor.skipped, "cursor");
});

const usageLine = (total) => JSON.stringify({ type: "assistant", message: { usage: { input_tokens: total } } });
const hookCall = (dir, transcript, extra = {}, opts = {}) =>
  runHook({ hook_event_name: "PreToolUse", session_id: "sb", tool_name: "Bash", tool_use_id: `c${Math.random()}`, tool_input: { command: "ls" }, transcript_path: transcript, ...extra }, { tool: "claude", env: {}, root: dir, ...opts });
const savedBaseline = (dir, session = "sb") => JSON.parse(readFileSync(join(dir, ".cycle-guard", "sessions", `${session}.json`), "utf8")).contextBaseline;

test("Escenario 6: el umbral numérico no cambia (CONTEXT_LIMIT, margen y CYCLE_GUARD_CONTEXT_LIMIT)", () => {
  assert.equal(CONTEXT_LIMIT, 80000);
  assert.equal(CONTEXT_MARGIN, 50000);
  assert.equal(contextThreshold(null), CONTEXT_LIMIT);
  assert.equal(contextThreshold(13000), 80000);
  assert.equal(contextThreshold(48646), 98646);
  const state = { ...emptyState(), contextBaseline: 13000 };
  assert.equal(decide(pre({ tool_use_id: "e6a" }), state, { now: NOW, contextTokens: 80000 }).decision, "allow");
  assert.equal(decide(pre({ tool_use_id: "e6b" }), state, { now: NOW, contextTokens: 80001 }).decision, "deny");
  assert.equal(contextLimitFrom({ CYCLE_GUARD_CONTEXT_LIMIT: "120000" }), 120000);
  assert.equal(contextLimitFrom({ CYCLE_GUARD_CONTEXT_LIMIT: "abc" }), CONTEXT_LIMIT);
});

test("contextThreshold toma el mayor entre el mínimo y el punto de partida + margen", () => {
  assert.equal(CONTEXT_MARGIN, 50000);
  assert.equal(contextThreshold(null), CONTEXT_LIMIT);
  assert.equal(contextThreshold(0), CONTEXT_LIMIT);
  assert.equal(contextThreshold(13000), 80000);
  assert.equal(contextThreshold(48646), 98646);
  assert.equal(contextThreshold(13000, 120000), 120000);
});

test("con arranque ligero corta a 80000", () => {
  const state = { ...emptyState(), contextBaseline: 13000 };
  assert.equal(decide(pre({ tool_use_id: "a" }), state, { now: NOW, contextTokens: 80000 }).decision, "allow");
  assert.equal(decide(pre({ tool_use_id: "b" }), state, { now: NOW, contextTokens: 80001 }).decision, "deny");
});

test("con arranque pesado corta en el punto de partida + 50000", () => {
  const state = { ...emptyState(), contextBaseline: 48646 };
  assert.equal(decide(pre({ tool_use_id: "a" }), state, { now: NOW, contextTokens: 98646 }).decision, "allow");
  const r = decide(pre({ tool_use_id: "b" }), state, { now: NOW, contextTokens: 98647 });
  assert.equal(r.decision, "deny");
  assert.match(r.reason, /98647/);
  assert.match(r.reason, /98646/);
  assertOverflowReason(r.reason);
});

test("Escenario 1 y 2: el rechazo por contexto pide /compact sin chat nuevo ni continúa #", () => {
  const reason = MESSAGES.context(90001, 80000);
  assertOverflowReason(reason);
  const over = (state) =>
    decide(pre({ tool_use_id: "ctx", tool_input: { command: "git status" } }), state, { now: NOW, contextTokens: 90001 });
  assert.equal(over(emptyState()).decision, "deny");
  assertOverflowReason(over(emptyState()).reason);
  const bound = { ...emptyState(), issue: "281" };
  assert.equal(over(bound).decision, "deny");
  assertOverflowReason(over(bound).reason);
});

test("CB-01: sin issue en el estado el mensaje de contexto tampoco ofrece chat nuevo", () => {
  assert.equal(emptyState().issue, null);
  assertOverflowReason(MESSAGES.context(120000, 80000));
  const r = decide(pre({ tool_use_id: "cb1" }), emptyState(), { now: NOW, contextTokens: 120000 });
  assert.equal(r.decision, "deny");
  assertOverflowReason(r.reason);
});

test("CYCLE_GUARD_CONTEXT_LIMIT cambia el mínimo", () => {
  const limit = contextLimitFrom({ CYCLE_GUARD_CONTEXT_LIMIT: "120000" });
  assert.equal(limit, 120000);
  const at = (baseline, tokens, id) => decide(pre({ tool_use_id: id }), { ...emptyState(), contextBaseline: baseline }, { now: NOW, contextTokens: tokens, contextLimit: limit }).decision;
  assert.equal(at(13000, 100000, "a"), "allow");
  assert.equal(at(13000, 120000, "b"), "allow");
  assert.equal(at(13000, 120001, "c"), "deny");
  assert.equal(at(90000, 140000, "d"), "allow");
  assert.equal(at(90000, 140001, "e"), "deny");
  for (const value of ["", "abc", "0", "-5", undefined]) assert.equal(contextLimitFrom({ CYCLE_GUARD_CONTEXT_LIMIT: value }), CONTEXT_LIMIT, String(value));
});

test("el punto de partida guardado manda sobre el transcript", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, `${usageLine(60000)}\n${usageLine(85000)}\n`);
  hookCall(dir, transcript, { session_id: "sb" }, {});
  assert.equal(savedBaseline(dir), 60000);
  writeFileSync(join(dir, ".cycle-guard", "sessions", "sb.json"), JSON.stringify({ ...emptyState(), contextBaseline: 30000 }));
  const out = hookCall(dir, transcript);
  assert.equal(out.decision, "deny");
  assert.match(out.reason, /80000/);
  assert.equal(savedBaseline(dir), 30000);
});

test("sin punto de partida guardado, runHook lo lee del transcript y lo guarda", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, `${usageLine(48646)}\n${JSON.stringify({ type: "user" })}\n${usageLine(90464)}\n`);
  assert.equal(hookCall(dir, transcript).decision, "allow");
  assert.equal(savedBaseline(dir), 48646);

  const single = project();
  const one = join(single, "t.jsonl");
  writeFileSync(one, `${usageLine(95000)}\n`);
  assert.equal(hookCall(single, one).decision, "allow");
  assert.equal(savedBaseline(single), 95000);

  const old = project();
  mkdirSync(join(old, ".cycle-guard", "sessions"), { recursive: true });
  const { contextBaseline, ...legacy } = emptyState();
  writeFileSync(join(old, ".cycle-guard", "sessions", "sb.json"), JSON.stringify(legacy));
  writeFileSync(join(old, "t.jsonl"), `${usageLine(48646)}\n${usageLine(90464)}\n`);
  assert.equal(hookCall(old, join(old, "t.jsonl")).decision, "allow");
  assert.equal(savedBaseline(old), 48646);

  const none = project();
  assert.equal(hookCall(none, join(none, "no-existe.jsonl")).decision, "allow");
  assert.equal(savedBaseline(none), null);
});

test("el punto de partida se guarda aunque otra regla rechace la llamada", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, `${usageLine(40000)}\n${usageLine(60000)}\n`);
  const sub = runHook({ hook_event_name: "SubagentStart", session_id: "sb", agent_id: "a1" }, { tool: "claude", env: {}, root: dir });
  assert.equal(sub.decision, "allow");
  assert.equal(hookCall(dir, transcript).decision, "deny");
  assert.equal(savedBaseline(dir), 40000);
});

test("solo el orquestador de Claude lee y guarda el punto de partida", () => {
  const dir = project();
  const transcript = join(dir, "t.jsonl");
  writeFileSync(transcript, `${usageLine(40000)}\n${usageLine(60000)}\n`);
  hookCall(dir, transcript, { session_id: "sub", agent_id: "a1" });
  assert.notEqual(savedBaseline(dir, "sub"), 40000);
  const cursor = runHook({ hook_event_name: "beforeShellExecution", conversation_id: "c", command: "ls", transcript_path: transcript }, { tool: "cursor", env: {}, root: dir });
  assert.ok(cursor);
  const codex = runHook({ hook_event_name: "PreToolUse", session_id: "cx", tool_name: "Bash", tool_input: { command: "ls" }, transcript_path: transcript }, { tool: "codex", env: {}, root: dir });
  assert.ok(codex);
  for (const session of ["c", "cx"]) {
    const file = join(dir, ".cycle-guard", "sessions", `${session}.json`);
    if (existsSync(file)) assert.equal(JSON.parse(readFileSync(file, "utf8")).contextBaseline ?? null, null, session);
  }
});

test("firstInputTokens salta líneas rotas, une líneas partidas y devuelve null sin usage", () => {
  const dir = project();
  const file = join(dir, "t.jsonl");
  writeFileSync(file, `no es json "usage"\n${usageLine(0)}\n${JSON.stringify({ type: "user" })}\n${usageLine(1234)}\n${usageLine(9999)}\n`);
  assert.equal(firstInputTokens(file), 1234);

  const filler = JSON.stringify({ type: "user", text: "x".repeat(64 * 1024 - 20) });
  writeFileSync(file, `${filler}\n${usageLine(4321)}\n${usageLine(9999)}`);
  assert.equal(firstInputTokens(file), 4321);

  writeFileSync(file, `${filler}\n${usageLine(777)}`);
  assert.equal(firstInputTokens(file), 777);

  writeFileSync(file, `${JSON.stringify({ type: "user" })}\n`);
  assert.equal(firstInputTokens(file), null);
  assert.equal(firstInputTokens(join(dir, "no-existe.jsonl")), null);
});

test("Cursor y Codex: solo cuenta como orquestador la conversación o el transcript principal", () => {
  let state = decide(normalize("cursor", { hook_event_name: "beforeSubmitPrompt", conversation_id: "main" }), emptyState(), { now: NOW }).state;
  state = decide(normalize("cursor", { hook_event_name: "subagentStart", conversation_id: "main", subagent_id: "sub1", parent_conversation_id: "main" }), state, { now: NOW }).state;
  assert.equal(state.pending.length, 1);
  const fromMain = decide(normalize("cursor", { hook_event_name: "preToolUse", conversation_id: "main", generation_id: "g1", tool_name: "Shell" }), state, { now: NOW });
  assert.equal(fromMain.decision, "deny");
  const fromSub = decide(normalize("cursor", { hook_event_name: "preToolUse", conversation_id: "sub1", generation_id: "g2", tool_name: "Shell" }), state, { now: NOW });
  assert.equal(fromSub.decision, "allow");
  const unknown = decide(normalize("cursor", { hook_event_name: "preToolUse", conversation_id: "otra", generation_id: "g3" }), state, { now: NOW });
  assert.equal(unknown.decision, "allow");

  let codex = decide(normalize("codex", { hook_event_name: "UserPromptSubmit", session_id: "c", transcript_path: "/t/main.jsonl" }), emptyState(), { now: NOW }).state;
  codex = decide(normalize("codex", { hook_event_name: "SubagentStart", session_id: "c", agent_id: "ag" }), codex, { now: NOW }).state;
  assert.equal(decide(normalize("codex", { hook_event_name: "PreToolUse", session_id: "c", transcript_path: "/t/main.jsonl", tool_use_id: "1", tool_name: "shell" }), codex, { now: NOW }).decision, "deny");
  assert.equal(decide(normalize("codex", { hook_event_name: "PreToolUse", session_id: "c", transcript_path: "/t/main.jsonl", tool_use_id: "2", tool_name: "wait" }), codex, { now: NOW }).decision, "allow");
  assert.equal(decide(normalize("codex", { hook_event_name: "PreToolUse", session_id: "c", transcript_path: "/t/agent.jsonl", tool_use_id: "3", tool_name: "shell" }), codex, { now: NOW }).decision, "allow");
});

test("deja pasar con JSON inválido y sin herramienta", () => {
  const bad = spawnSync(process.execPath, [GUARD, "--tool", "claude"], { input: "no es json", encoding: "utf8" });
  assert.equal(bad.status, 0);
  assert.deepEqual(JSON.parse(bad.stdout), {});
  assert.match(bad.stderr, /fallo interno, la llamada pasa/);
  const cursor = spawnSync(process.execPath, [GUARD, "--tool", "cursor"], { input: "{", encoding: "utf8" });
  assert.deepEqual(JSON.parse(cursor.stdout), { permission: "allow" });
  const noTool = spawnSync(process.execPath, [GUARD], { input: "{}", encoding: "utf8" });
  assert.equal(noTool.status, 0);
  assert.match(noTool.stderr, /--tool/);
});

test("la herramienta sale de --tool o de la carpeta donde APM dejó el hook", () => {
  assert.equal(detectTool({ argv: ["--tool", "codex"], scriptPath: "/p/.claude/hooks/x/scripts/guard.mjs" }), "codex");
  assert.equal(detectTool({ scriptPath: "/p/.claude/hooks/cycle-guard-claude/scripts/guard.mjs" }), "claude");
  assert.equal(detectTool({ scriptPath: "/p/.cursor/hooks/cycle-guard-cursor/scripts/guard.mjs" }), "cursor");
  assert.equal(detectTool({ scriptPath: "C:\\p\\.codex\\hooks\\cycle-guard-codex\\scripts\\guard.mjs" }), "codex");
  assert.equal(detectTool({ scriptPath: "/p/.agents/skills/cycle-guard/scripts/guard.mjs" }), null);
});

// ── Instalación ──────────────────────────────────────────────────────────────

function apmClaudeHooks(dir) {
  const cmd = 'node "${CLAUDE_PROJECT_DIR}/.claude/hooks/cycle-guard-claude/scripts/guard.mjs"';
  const hooks = Object.fromEntries(["PreToolUse", "SubagentStart", "SubagentStop", "UserPromptSubmit"].map((e) => [e, [{ matcher: "*", hooks: [{ type: "command", command: cmd }] }]]));
  mkdirSync(join(dir, ".claude/hooks/cycle-guard-claude/scripts"), { recursive: true });
  writeFileSync(join(dir, ".claude/hooks/cycle-guard-claude/scripts/guard.mjs"), "// copia\n");
  writeFileSync(join(dir, ".claude/settings.json"), JSON.stringify({ hooks }));
}

test("check-status dice Guardia falta", () => {
  const dir = project();
  assert.match(statusLine({ root: dir }), /^falta/);
  mkdirSync(join(dir, ".claude/agents"), { recursive: true });
  const line = statusLine({ root: dir });
  assert.match(line, /^falta \(claude: sin hooks/);
  assert.match(line, /\/cycle-guard --tool claude/);
  apmClaudeHooks(dir);
  assert.match(statusLine({ root: dir }), /^activa \(claude\)/);

  const script = join(root, ".apm/skills/check-status/scripts/check-status.sh");
  const text = readFileSync(script, "utf8");
  assert.match(text, /echo "Guardia: /);
  const rel = /guard_script="\$\(dirname "\$\{BASH_SOURCE\[0\]\}"\)\/([^"]+)"/.exec(text)?.[1];
  assert.ok(rel && existsSync(join(dirname(script), rel)), `check-status apunta a un script que no existe: ${rel}`);
});

test("detect distingue activa, falta y desincronizada", () => {
  const dir = project();
  assert.equal(detect({ root: dir, tool: "claude" }).state, "falta");
  apmClaudeHooks(dir);
  assert.equal(detect({ root: dir, tool: "claude" }).state, "activa");
  const settings = JSON.parse(readFileSync(join(dir, ".claude/settings.json"), "utf8"));
  delete settings.hooks.SubagentStop;
  writeFileSync(join(dir, ".claude/settings.json"), JSON.stringify(settings));
  const partial = detect({ root: dir, tool: "claude" });
  assert.equal(partial.state, "desincronizada");
  assert.match(partial.reason, /SubagentStop/);
});

test("setup-cycle-guard exige --tool y registra opencode y codex", () => {
  const dir = project();
  assert.throws(() => run(["apply", "--root", dir]), (e) => e.code === 2 && /--tool/.test(e.message));
  assert.throws(() => run(["detect", "--tool", "vim", "--root", dir]), (e) => e.code === 2);

  mkdirSync(join(dir, ".agents/skills/cycle-guard/scripts"), { recursive: true });
  writeFileSync(join(dir, ".agents/skills/cycle-guard/scripts/guard.mjs"), "// skill\n");
  const oc = apply({ root: dir, tool: "opencode" });
  assert.ok(existsSync(join(dir, ".opencode/plugins/delivery-workflow-cycle-guard/index.ts")));
  assert.equal(oc.status.state, "activa");

  mkdirSync(join(dir, ".codex"), { recursive: true });
  writeFileSync(join(dir, ".codex/config.toml"), 'model = "x"\n\n[features]\nhooks = true\n');
  const cx = apply({ root: dir, tool: "codex" });
  const toml = readFileSync(join(dir, ".codex/config.toml"), "utf8");
  assert.equal(codexCompactLimit(toml), 80000);
  assert.ok(toml.indexOf("model_auto_compact_token_limit") < toml.indexOf("[features]"), "la clave va en la raíz del TOML");
  assert.ok(cx.changes.includes(".codex/hooks.json"), "sin hook de APM, registra el de la skill");
  assert.equal(detect({ root: dir, tool: "codex" }).state, "activa");

  const r = reset({ root: dir, tool: "codex" });
  assert.ok(r.changes.includes(".codex/config.toml"));
  assert.equal(codexCompactLimit(readFileSync(join(dir, ".codex/config.toml"), "utf8")), null);
  assert.equal(detect({ root: dir, tool: "codex" }).state, "falta");
});

test("apply conserva un umbral de Codex que ya existe", () => {
  const result = withCodexCompactLimit("model_auto_compact_token_limit = 120000\n");
  assert.equal(result.changed, false);
  assert.equal(result.kept, 120000);
  const fresh = withCodexCompactLimit(null);
  assert.equal(codexCompactLimit(fresh.text), 80000);
});

// ── Paquete ──────────────────────────────────────────────────────────────────

test("el paquete no trae agentes manage", () => {
  const agents = readdirSync(join(root, ".apm/agents"));
  assert.deepEqual(agents.filter((f) => f.startsWith("manage-")), []);
  const profiles = JSON.parse(readFileSync(join(root, ".apm/skills/configure-models/assets/agent-profiles.json"), "utf8"));
  assert.deepEqual(Object.keys(profiles.agents).filter((a) => a.startsWith("manage-")), []);
  const skillDir = join(root, ".apm/skills/delivery-workflow");
  const orchestrator = [join(skillDir, "SKILL.md"), ...readdirSync(join(skillDir, "references")).map((f) => join(skillDir, "references", f))]
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  assert.doesNotMatch(orchestrator, /subagente `manage-/);
});

test("los paquetes de hooks llevan una copia idéntica de guard.mjs y apm.yml los lista", () => {
  const source = readFileSync(GUARD, "utf8");
  const manifest = readFileSync(join(root, "apm.yml"), "utf8");
  for (const tool of ["claude", "cursor", "codex"]) {
    const pkg = join(root, `cycle-guard-${tool}`);
    assert.equal(readFileSync(join(pkg, ".apm/hooks/scripts/guard.mjs"), "utf8"), source, `${tool}: ejecuta node .github/scripts/sync-cycle-guard.mjs`);
    assert.match(readFileSync(join(pkg, "apm.yml"), "utf8"), new RegExp(`targets: \\[${tool}\\]`));
    const hooks = JSON.parse(readFileSync(join(pkg, ".apm/hooks/cycle-guard.json"), "utf8"));
    assert.ok(Object.keys(hooks.hooks).length >= 4, tool);
    assert.match(manifest, new RegExp(`- \\./cycle-guard-${tool}\\r?\\n`));
  }
});

test("el plugin de opencode aplica las reglas con sesiones hijas, interrumpe y compacta", () => {
  const dir = project();
  mkdirSync(join(dir, ".agents/skills/cycle-guard/scripts"), { recursive: true });
  writeFileSync(join(dir, ".agents/skills/cycle-guard/scripts/guard.mjs"), readFileSync(GUARD, "utf8"));
  const plugin = join(root, ".apm/skills/cycle-guard/assets/opencode-plugin/index.ts");
  const harness = join(dir, "harness.mjs");
  writeFileSync(
    harness,
    `const mod = await import(${JSON.stringify(pathToFileURL(plugin).href)});
const calls = [];
let push;
const ctx = {
  location: { directory: ${JSON.stringify(dir)} },
  event: { subscribe: () => ({ async *[Symbol.asyncIterator]() { while (true) { const e = await new Promise((r) => (push = r)); if (!e) return; yield e; } } }) },
  permission: { hook: async (_n, cb) => { ctx.evaluate = cb; return { dispose() {} }; } },
  session: { interrupt: async (x) => calls.push(["interrupt", x.sessionID]), compact: async (x) => calls.push(["compact", x.sessionID]) },
};
const dispose = await mod.setup(ctx);
const tick = () => new Promise((r) => setTimeout(r, 5));
const send = async (e) => { await tick(); push(e); await tick(); };
const ask = async (sessionID, command) => { const e = { sessionID, tool: "bash", input: { command } }; await ctx.evaluate(e); return e.effect ?? "allow"; };
await send({ type: "session.created", data: { sessionID: "root" } });
await send({ type: "session.created", data: { sessionID: "child", parentID: "root" } });
const out = [await ask("root", "git status"), await ask("root", "ls"), await ask("child", "sleep 3")];
await send({ type: "session.execution.succeeded", data: { sessionID: "child" } });
out.push(await ask("root", "git status"));
const step = (sessionID, input) => send({ type: "session.step.ended", data: { sessionID, tokens: { input, cache: { read: 0 } } } });
await send({ type: "session.created", data: { sessionID: "light" } });
await step("root", 0);
await step("root", 48646);
await step("root", 90464);
const afterHeavy = calls.length;
await step("root", 98646);
await step("root", 98647);
await step("light", 13000);
await step("light", 80000);
await step("light", 81000);
await step("child", 200000);
console.log(JSON.stringify({ out, calls, afterHeavy }));
dispose();
push(null);
`,
  );
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", harness], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { out, calls, afterHeavy } = JSON.parse(r.stdout.trim().split("\n").pop());
  assert.deepEqual(out, ["deny", "deny", "allow", "allow"]);
  assert.equal(afterHeavy, 1, "90464 con arranque de 48646 no compacta");
  assert.deepEqual(calls, [["interrupt", "root"], ["compact", "root"], ["compact", "light"]]);
});
// ── Contexto en OpenCode (#278) ──────────────────────────────────────────────

// Ejecuta el plugin de OpenCode en un proceso hijo. `body` recibe `ask(sid, cmd)`,
// `step(sid, total)` y `create(sid, parent?)`, y debe asignar `result`.
// Devuelve { result, calls }: `calls` son las llamadas a compact/interrupt.
function runOpencodePlugin(body) {
  const dir = project();
  mkdirSync(join(dir, ".agents/skills/cycle-guard/scripts"), { recursive: true });
  writeFileSync(join(dir, ".agents/skills/cycle-guard/scripts/guard.mjs"), readFileSync(GUARD, "utf8"));
  const plugin = join(root, ".apm/skills/cycle-guard/assets/opencode-plugin/index.ts");
  const harness = join(dir, "harness.mjs");
  writeFileSync(
    harness,
    `const mod = await import(${JSON.stringify(pathToFileURL(plugin).href)});
const calls = [];
let push;
const ctx = {
  location: { directory: ${JSON.stringify(dir)} },
  event: { subscribe: () => ({ async *[Symbol.asyncIterator]() { while (true) { const e = await new Promise((r) => (push = r)); if (!e) return; yield e; } } }) },
  permission: { hook: async (_n, cb) => { ctx.evaluate = cb; return { dispose() {} }; } },
  session: { interrupt: async (x) => calls.push(["interrupt", x.sessionID]), compact: async (x) => calls.push(["compact", x.sessionID]) },
};
const dispose = await mod.setup(ctx);
const tick = () => new Promise((r) => setTimeout(r, 5));
const send = async (e) => { await tick(); push(e); await tick(); };
const ask = async (sessionID, command) => { const e = { sessionID, tool: "bash", input: { command } }; await ctx.evaluate(e); return { effect: e.effect ?? "allow", message: e.message ?? null }; };
const create = (sessionID, parentID) => send({ type: "session.created", data: parentID ? { sessionID, parentID } : { sessionID } });
const step = (sessionID, input) => send({ type: "session.step.ended", data: { sessionID, tokens: { input, cache: { read: 0, write: 0 } } } });
let result = null;
${body}
console.log(JSON.stringify({ result, calls }));
dispose();
push(null);
`,
  );
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", harness], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop());
}

test("el plugin de opencode rechaza con el contexto por encima del umbral", () => {
  const { result } = runOpencodePlugin(`
await create("ctx-deny");
await step("ctx-deny", 13000);
await step("ctx-deny", 90000);
result = await ask("ctx-deny", "ls");`);
  assert.equal(result.effect, "deny");
  assert.match(result.message, /90000/);
  assert.match(result.message, /80000/);
  assertOverflowReason(result.message);
});

test("CB-02: OpenCode deniega por contexto con el mismo mensaje que el hook (sin chat nuevo)", () => {
  const { result, calls } = runOpencodePlugin(`
await create("cb02");
await step("cb02", 13000);
await step("cb02", 91000);
result = await ask("cb02", "ls");`);
  assert.equal(result.effect, "deny");
  assertOverflowReason(result.message);
  assert.equal(calls.filter(([kind]) => kind === "compact").length, 1);
});

test("el plugin de opencode deja pasar con el contexto por debajo del umbral", () => {
  const { result, calls } = runOpencodePlugin(`
await create("ctx-allow");
await step("ctx-allow", 13000);
await step("ctx-allow", 70000);
result = await ask("ctx-allow", "ls");`);
  assert.equal(result.effect, "allow");
  assert.deepEqual(calls, []);
});

test("el plugin de opencode pide la compactación una vez y la rearma al bajar del umbral", () => {
  const { calls } = runOpencodePlugin(`
await create("ctx-rearm");
await step("ctx-rearm", 13000);
await step("ctx-rearm", 90000);
await step("ctx-rearm", 91000);
await step("ctx-rearm", 70000);
await step("ctx-rearm", 90000);
result = true;`);
  assert.equal(calls.filter(([kind, sid]) => kind === "compact" && sid === "ctx-rearm").length, 2);
});

test("el plugin de opencode no cuenta los pasos de las sesiones hijas para el contexto", () => {
  const { result, calls } = runOpencodePlugin(`
await create("ctx-child-root");
await step("ctx-child-root", 13000);
await create("ctx-child", "ctx-child-root");
await step("ctx-child", 200000);
await send({ type: "session.execution.succeeded", data: { sessionID: "ctx-child" } });
result = await ask("ctx-child-root", "ls");`);
  assert.equal(result.effect, "allow");
  assert.equal(calls.some(([kind, sid]) => kind === "compact" && sid === "ctx-child"), false);
  assert.equal(calls.some(([kind, sid]) => kind === "compact" && sid === "ctx-child-root"), false);
});

test("el plugin de opencode ignora los pasos sin tokens", () => {
  const { result, calls } = runOpencodePlugin(`
await create("ctx-zero");
await step("ctx-zero", 0);
await step("ctx-zero", 13000);
await step("ctx-zero", 90000);
await step("ctx-zero", 0);
result = await ask("ctx-zero", "ls");`);
  assert.equal(result.effect, "deny", "el paso de 0 tokens no borra el último total");
  assert.equal(calls.filter(([kind, sid]) => kind === "compact" && sid === "ctx-zero").length, 1, "el paso de 0 tokens no rearma la compactación");
});

test("el plugin de opencode usa el mínimo sin punto de partida", () => {
  assert.equal(contextThreshold(null), CONTEXT_LIMIT);
  const { result, calls } = runOpencodePlugin(`
await create("ctx-nobase");
const before = await ask("ctx-nobase", "ls");
await step("ctx-nobase", 0);
const afterZero = await ask("ctx-nobase", "ls");
result = { before: before.effect, afterZero: afterZero.effect };`);
  assert.equal(result.before, "allow");
  assert.equal(result.afterZero, "allow");
  assert.equal(calls.length, 0);
});

// ── Subagentes pendientes por fichero (#271) ─────────────────────────────────

const SESSION = "sp";
const hookAt = (dir, payload, now) => runHook({ session_id: SESSION, ...payload }, { tool: "claude", env: {}, root: dir, now });
const readPre = (id) => ({ hook_event_name: "PreToolUse", tool_use_id: id, tool_name: "Read", tool_input: { file_path: "x" } });
const logEntries = (dir) =>
  readFileSync(subagentLogOf(dir, SESSION), "utf8").trim().split("\n").map((line) => JSON.parse(line));

test("SubagentStart crea el fichero de pendiente y SubagentStop lo borra", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a1" }, NOW);
  const pendingDir = pendingDirOf(dir, SESSION);
  assert.deepEqual(readdirSync(pendingDir), ["a1.json"]);
  assert.deepEqual(JSON.parse(readFileSync(join(pendingDir, "a1.json"), "utf8")), { id: "a1", startedAt: NOW });
  hookAt(dir, { hook_event_name: "SubagentStop", agent_id: "a1" }, NOW + 1);
  assert.deepEqual(readdirSync(pendingDir), []);
  assert.deepEqual(listPending(dir, SESSION, NOW + 2), []);
});

test("el rechazo por subagente pendiente nombra su id, su hora de arranque y la ruta del estado", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "X" }, NOW);
  const r = hookAt(dir, { ...readPre("t1"), tool_name: "Bash", tool_input: { command: "git status" } }, NOW + 1000);
  assert.equal(r.decision, "deny");
  assert.ok(r.reason.startsWith(MESSAGES.pending), r.reason);
  assert.match(r.reason, /Subagente pendiente: X,/);
  assert.ok(r.reason.includes(new Date(NOW).toISOString()), "nombra la hora de arranque");
  assert.ok(r.reason.includes(statePath(dir, SESSION)), "nombra la ruta del estado");
  assert.match(r.reason, /\.cycle-guard[\\/]sessions[\\/]/);
  assert.equal(r.output.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(r.output.hookSpecificOutput.permissionDecisionReason, r.reason);
});

test("una copia antigua del estado no reintroduce un subagente terminado", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a1" }, NOW);
  // Llamada antigua: lee el estado y la lista de pendientes antes de que el subagente termine.
  const stale = loadState(dir, SESSION);
  stale.pending = listPending(dir, SESSION, NOW + 1);
  assert.equal(stale.pending.length, 1, "la copia antigua ve el pendiente");
  // El subagente termina mientras la llamada antigua sigue en marcha.
  hookAt(dir, { hook_event_name: "SubagentStop", agent_id: "a1" }, NOW + 2);
  // La llamada antigua guarda su copia con el pendiente dentro.
  saveState(dir, SESSION, stale);
  assert.equal(JSON.parse(readFileSync(statePath(dir, SESSION), "utf8")).pending.length, 1, "la copia guardada trae el pendiente viejo");
  assert.deepEqual(listPending(dir, SESSION, NOW + 3), [], "la carpeta no tiene ningún pendiente");
  const next = hookAt(dir, readPre("t2"), NOW + 4);
  assert.equal(next.decision, "allow");
});

test("el registro anota el arranque y la parada de cada subagente con su hora", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a1" }, NOW);
  hookAt(dir, { hook_event_name: "SubagentStop", agent_id: "a1" }, NOW + 5000);
  const [start, stop] = logEntries(dir);
  assert.equal(start.event, "SubagentStart");
  assert.equal(start.id, "a1");
  assert.equal(start.result, SUBAGENT_RESULT.created);
  assert.equal(start.at, new Date(NOW).toISOString());
  assert.equal(stop.event, "SubagentStop");
  assert.equal(stop.id, "a1");
  assert.equal(stop.result, SUBAGENT_RESULT.retired);
  assert.equal(stop.at, new Date(NOW + 5000).toISOString());
});

test("un SubagentStop con otro id retira el más antiguo y lo anota", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "X" }, NOW);
  hookAt(dir, { hook_event_name: "SubagentStop", agent_id: "Y" }, NOW + 1);
  assert.deepEqual(readdirSync(pendingDirOf(dir, SESSION)), []);
  const last = logEntries(dir).at(-1);
  assert.equal(last.id, "Y");
  assert.equal(last.result, SUBAGENT_RESULT.oldest);
  assert.equal(hookAt(dir, readPre("t1"), NOW + 2).decision, "allow");
});

test("un SubagentStop sin id retira el más antiguo", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a1" }, NOW);
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a2" }, NOW + 10);
  hookAt(dir, { hook_event_name: "SubagentStop" }, NOW + 20);
  assert.deepEqual(readdirSync(pendingDirOf(dir, SESSION)), ["a2.json"]);
  const last = logEntries(dir).at(-1);
  assert.equal(last.result, SUBAGENT_RESULT.oldest);
  assert.equal(hookAt(dir, readPre("t1"), NOW + 21).decision, "deny", "a2 sigue pendiente");
});

test("un SubagentStop sin pendientes lo anota y no falla", () => {
  const dir = project();
  const r = hookAt(dir, { hook_event_name: "SubagentStop", agent_id: "a9" }, NOW);
  assert.equal(r.decision, "allow");
  assert.equal(logEntries(dir).at(-1).result, SUBAGENT_RESULT.none);
});

test("un fichero de pendiente que no se lee se ignora, se borra y avisa por stderr", () => {
  const dir = project();
  const pendingDir = pendingDirOf(dir, SESSION);
  mkdirSync(pendingDir, { recursive: true });
  writeFileSync(join(pendingDir, "roto.json"), "{no es json");
  const warnings = [];
  const write = process.stderr.write;
  process.stderr.write = (chunk) => {
    warnings.push(String(chunk));
    return true;
  };
  let r;
  try {
    r = hookAt(dir, readPre("t1"), NOW);
  } finally {
    process.stderr.write = write;
  }
  assert.equal(r.decision, "allow", "el fichero ilegible no bloquea");
  assert.equal(existsSync(join(pendingDir, "roto.json")), false, "el fichero se borra");
  assert.match(warnings.join(""), /pendiente ilegible, se ignora y se borra: roto\.json/);
});

test("un pendiente caducado no bloquea y su fichero se borra", () => {
  const dir = project();
  hookAt(dir, { hook_event_name: "SubagentStart", agent_id: "a1" }, NOW);
  const r = hookAt(dir, { ...readPre("t1"), tool_name: "Bash", tool_input: { command: "git status" } }, NOW + PENDING_TTL_MS + 1);
  assert.equal(r.decision, "allow");
  assert.deepEqual(readdirSync(pendingDirOf(dir, SESSION)), []);
});

test("el registro de subagentes conserva solo las últimas 200 líneas", () => {
  const dir = project();
  for (let i = 0; i < 205; i += 1) recordSubagent(dir, SESSION, { event: "SubagentStart", id: `a${i}`, result: SUBAGENT_RESULT.created }, NOW + i);
  const lines = readFileSync(subagentLogOf(dir, SESSION), "utf8").trim().split("\n");
  assert.equal(lines.length, 200);
  assert.equal(JSON.parse(lines[0]).id, "a5");
  assert.equal(JSON.parse(lines.at(-1)).id, "a204");
});

test("el plugin de opencode no cambia por #271: no toca los ficheros de pendientes", () => {
  const source = readFileSync(join(root, ".apm/skills/cycle-guard/assets/opencode-plugin/index.ts"), "utf8");
  assert.doesNotMatch(source, /listPending|writePending|removePending|recordSubagent|pendingDirOf|subagentLogOf|saveState|loadState/);
});

test("CB-03: sync-cycle-guard --check da cero copias desfasadas", () => {
  const r = spawnSync(process.execPath, [join(root, ".github/scripts/sync-cycle-guard.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});
