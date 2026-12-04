import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildOtlpExport, postOtlp } from "../.apm/skills/setup-langfuse/scripts/telemetry/otlp.mjs";
import { sendTelemetry } from "../.apm/skills/setup-langfuse/scripts/telemetry/send.mjs";
import { mapOpenCodeEvent, parseAssignment } from "../.apm/skills/setup-langfuse/assets/opencode-plugin/index.ts";
import { mapClaudePayload } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/claude.mjs";
import { mapCursorPayload } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/cursor.mjs";
import { mapCodexPayload } from "../.apm/skills/setup-langfuse/scripts/telemetry/adapters/codex.mjs";
import { composeStatus, buildClaudeHooks, buildCodexHooks, buildCursorHooks } from "../.apm/skills/setup-langfuse/scripts/setup-langfuse.mjs";
import { fetchTraceForItem } from "../.apm/skills/setup-langfuse/scripts/eval.mjs";

function attrsOf(span) {
  return Object.fromEntries(
    span.attributes.map((a) => [
      a.key,
      a.value.stringValue ?? (a.value.intValue != null ? Number(a.value.intValue) : a.value.doubleValue ?? a.value.boolValue ?? a.value.arrayValue ?? null),
    ]),
  );
}

test("OpenCode event.data produce GENERATION con session/agent/model/tokens/cost", () => {
  mapOpenCodeEvent({
    type: "session.step.started",
    created: 1000,
    data: { sessionID: "s", assistantMessageID: "m", agent: "code-developer", model: { providerID: "p", id: "x" }, started: 1000 },
  });

  const mapped = mapOpenCodeEvent({
    type: "session.step.ended",
    created: 2000,
    data: {
      sessionID: "s",
      assistantMessageID: "m",
      tokens: { input: 11, output: 7, reasoning: 3, cache: { read: 5, write: 2 } },
      cost: 0.0123,
    },
  });

  assert.equal(mapped.observationType, "GENERATION");
  assert.equal(mapped.sessionId, "s");
  assert.equal(mapped.agent, "code-developer");
  assert.equal(mapped.model, "p/x");
  assert.equal(mapped.inputTokens, 11);
  assert.equal(mapped.outputTokens, 7);
  assert.equal(mapped.reasoningTokens, 3);
  assert.equal(mapped.cacheReadTokens, 5);
  assert.equal(mapped.cacheWriteTokens, 2);
  assert.equal(mapped.cost, 0.0123);
  assert.equal(mapped.startTimeUnixNano, "1000000000");
  assert.equal(mapped.endTimeUnixNano, "2000000000");
});

test("mapOpenCodeEvent no envía tokens ni coste en eventos de uso", () => {
  for (const type of ["session.usage.updated", "session.usage.recorded"]) {
    const mapped = mapOpenCodeEvent({
      type,
      created: 2000,
      data: {
        sessionID: "s",
        tokens: { input: 11, output: 7, reasoning: 3, cache: { read: 5, write: 2 } },
        cost: 0.0123,
      },
    });

    assert.equal(mapped.inputTokens, null);
    assert.equal(mapped.outputTokens, null);
    assert.equal(mapped.reasoningTokens, null);
    assert.equal(mapped.cacheReadTokens, null);
    assert.equal(mapped.cacheWriteTokens, null);
    assert.equal(mapped.cost, null);
    assert.deepEqual(mapped.metadata, {
      cumulativeUsage: { input: 11, output: 7, reasoning: 3, cacheRead: 5, cacheWrite: 2, cost: 0.0123 },
    });
    assert.equal(mapped.observationType, "event");
  }
});

test("buildOtlpExport no genera usage desde eventos de uso", () => {
  const mapped = mapOpenCodeEvent({
    type: "session.usage.updated",
    created: 2000,
    data: {
      sessionID: "s",
      tokens: { input: 11, output: 7, reasoning: 3, cache: { read: 5, write: 2 } },
      cost: 0.0123,
    },
  });
  const body = buildOtlpExport(mapped, {});
  const span = body.resourceSpans[0].scopeSpans[0].spans[0];
  const attrs = attrsOf(span);

  for (const key of [
    "langfuse.observation.usage_details",
    "langfuse.observation.cost_details",
    "gen_ai.usage.input_tokens",
    "gen_ai.usage.output_tokens",
    "gen_ai.usage.cost",
  ]) {
    assert.ok(!span.attributes.some((a) => a.key === key), `${key} no debe emitirse`);
    assert.equal(attrs[key], undefined);
  }
  assert.deepEqual(JSON.parse(attrs["langfuse.observation.metadata.cumulativeUsage"]), {
    input: 11,
    output: 7,
    reasoning: 3,
    cacheRead: 5,
    cacheWrite: 2,
    cost: 0.0123,
  });
});

test("buildOtlpExport emite span completo Langfuse v4 sin raw", () => {
  const body = buildOtlpExport(
    {
      tool: "opencode",
      harnessEvent: "session.step.ended",
      sessionId: "s",
      subagent: "code-developer",
      model: "p/x",
      observationType: "GENERATION",
      inputTokens: 11,
      outputTokens: 7,
      reasoningTokens: 3,
      cacheReadTokens: 5,
      cacheWriteTokens: 2,
      cost: 0.0123,
      input: { prompt: "x" },
      output: "done",
      traceId: "12345678901234567890123456789012",
      spanId: "1234567890123456",
      parentSpanId: "1234567890123457",
      startTimeUnixNano: "1000000000",
      endTimeUnixNano: "2000000000",
      raw: { secret: "x" },
      promptText: "x",
    },
    {},
  );

  const span = body.resourceSpans[0].scopeSpans[0].spans[0];
  const attrs = attrsOf(span);

  assert.equal(span.traceId, "12345678901234567890123456789012");
  assert.equal(span.spanId, "1234567890123456");
  assert.equal(span.parentSpanId, "1234567890123457");
  assert.equal(span.startTimeUnixNano, "1000000000");
  assert.equal(span.endTimeUnixNano, "2000000000");
  assert.equal(attrs["langfuse.observation.type"], "generation");
  assert.equal(attrs["langfuse.observation.input"], '{"prompt":"x"}');
  assert.equal(attrs["langfuse.observation.output"], "done");
  assert.equal(attrs["gen_ai.request.model"], "p/x");
  assert.equal(attrs["langfuse.session.id"], "s");
  assert.equal(attrs["langfuse.observation.metadata.subagent"], "code-developer");

  const usage = JSON.parse(attrs["langfuse.observation.usage_details"]);
  assert.deepEqual(usage, { input: 11, output: 7, reasoning: 3, cache_read: 5, cache_write: 2 });
  assert.deepEqual(JSON.parse(attrs["langfuse.observation.cost_details"]), { total: 0.0123 });
  assert.equal(attrs["gen_ai.usage.input_tokens"], 11);
  assert.equal(attrs["gen_ai.usage.output_tokens"], 7);
  assert.equal(attrs["gen_ai.usage.cost"], 0.0123);
  assert.ok(!span.attributes.some((a) => a.key === "raw"));
  assert.ok(!span.attributes.some((a) => a.key === "promptText"));
});

test("postOtlp envía x-langfuse-ingestion-version=4", async () => {
  let captured;
  await postOtlp({
    host: "http://127.0.0.1:3000",
    publicKey: "pk",
    secretKey: "sk",
    body: {},
    fetchImpl: async (url, opts) => {
      captured = { url, headers: opts.headers };
      return { ok: true, status: 200, text: async () => "" };
    },
  });

  assert.equal(captured.url, "http://127.0.0.1:3000/api/public/otel/v1/traces");
  assert.equal(captured.headers["x-langfuse-ingestion-version"], "4");
  assert.match(captured.headers.Authorization, /^Basic /);
});

test("sendTelemetry no rompe sin host y encola/envía span completo con host", async () => {
  const disabled = await sendTelemetry({ tool: "opencode" }, { config: { enabled: false, host: null, publicKey: null, secretKey: null }, cwd: process.cwd() });
  assert.equal(disabled.sent, false);

  const calls = [];
  const sent = await sendTelemetry(
    { tool: "opencode", observationType: "GENERATION", sessionId: "s", inputTokens: 1, outputTokens: 2, input: "in", output: "out", raw: { x: 1 } },
    {
      config: { enabled: true, host: "http://127.0.0.1:3000", publicKey: "pk", secretKey: "sk" },
      cwd: process.cwd(),
      fetchImpl: async (url, opts) => {
        calls.push(JSON.parse(opts.body));
        return { ok: true, status: 200, text: async () => "" };
      },
    },
  );

  assert.equal(sent.sent, true);
  const span = calls[0].resourceSpans[0].scopeSpans[0].spans[0];
  const attrs = attrsOf(span);
  assert.equal(attrs["langfuse.observation.type"], "generation");
  assert.equal(attrs["langfuse.observation.input"], "in");
  assert.equal(attrs["langfuse.observation.output"], "out");
  assert.ok(!span.attributes.some((a) => a.key === "raw"));
});

test("Claude no inventa tokens en SubagentStop ni async Agent", () => {
  const asyncAgent = mapClaudePayload({
    hook_event_name: "PostToolUse",
    session_id: "s",
    tool_name: "Agent",
    tool_response: { status: "async_launched", async_launched: true, usage: { input_tokens: 11, output_tokens: 7 } },
  });
  assert.equal(asyncAgent.inputTokens, null);
  assert.equal(asyncAgent.outputTokens, null);

  const stop = mapClaudePayload({ hook_event_name: "SubagentStop", session_id: "s", agent_type: "code-developer", agent_id: "a" });
  assert.equal(stop.inputTokens, null);
  assert.equal(stop.outputTokens, null);
});

test("Cursor no inventa token usage ni coste", () => {
  const mapped = mapCursorPayload({ hook_event_name: "subagentStop", conversation_id: "c", subagent_type: "code-developer", subagent_id: "a", duration_ms: 123 });
  assert.equal(mapped.inputTokens, null);
  assert.equal(mapped.outputTokens, null);
  assert.equal(mapped.totalTokens, null);
  assert.equal(mapped.cost, null);
  assert.equal(mapped.durationMs, 123);
});

test("Codex emite GENERATION en PostModelRequest y no cuenta dos veces", () => {
  const gen = mapCodexPayload({ hook_event_name: "PostModelRequest", session_id: "s", model: "m", token_usage: { input_tokens: 11, output_tokens: 7 } });
  assert.equal(gen.observationType, "GENERATION");
  assert.equal(gen.inputTokens, 11);
  assert.equal(gen.outputTokens, 7);

  const stop = mapCodexPayload({ hook_event_name: "Stop", session_id: "s" });
  assert.equal(stop.observationType, "AGENT");
  assert.equal(stop.inputTokens, null);
  assert.equal(stop.outputTokens, null);
});

test("composeStatus entiende array JSON de docker compose", async () => {
  const root = mkdtempSync(join(tmpdir(), "compose-status-"));
  mkdirSync(join(root, ".langfuse"), { recursive: true });
  writeFileSync(join(root, ".langfuse", "docker-compose.yml"), "services: {}\n");
  const run = async () => ({ ok: true, out: JSON.stringify([{ Name: "x", State: "running", Status: "Up", Health: "healthy" }]) });
  const status = await composeStatus(root, run);
  assert.equal(status.running, true);
});

test("hooks generados apuntan a skill real y registro no pisa eventos", () => {
  const claude = buildClaudeHooks();
  assert.match(claude.SessionStart[0].hooks[0].command, /\.agents\/skills\/setup-langfuse\/scripts\/telemetry\/adapters\/claude\.mjs/);
  assert.ok(claude.PostToolUseFailure);
  assert.ok(claude.SessionEnd);

  const codex = buildCodexHooks();
  assert.ok(codex.PreModelRequest);
  assert.ok(codex.PostModelRequest);
  assert.ok(codex.PostToolUse);
  assert.ok(codex.SubagentStop);
  assert.ok(codex.Stop);
  assert.ok(codex.SessionEnd);

  const cursor = buildCursorHooks();
  assert.ok(cursor.hooks.afterAgentResponse);
  assert.ok(cursor.hooks.afterAgentThought);
  assert.ok(cursor.hooks.preToolUse);
  assert.ok(cursor.hooks.postToolUse);
  assert.ok(cursor.hooks.sessionEnd);
});

test("eval lee Langfuse v4 observations no /api/public/traces", async () => {
  let urlSeen;
  const res = await fetchTraceForItem(
    "t",
    { host: "http://127.0.0.1:3000", publicKey: "pk", secretKey: "sk" },
    async (url) => {
      urlSeen = url;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: [{ traceId: "t", isRootObservation: true, input: "in", output: "out", name: "root", metadata: {} }],
          }),
      };
    },
  );

  assert.match(urlSeen, /\/api\/public\/v2\/observations/);
  assert.doesNotMatch(urlSeen, /\/api\/public\/traces/);
  assert.equal(res.input, "in");
  assert.equal(res.expected, "out");
});

const OPENCODE_ASSIGNMENT = "Issue: 271\nHuella: e1f0536c4c624727\nRonda: 2\nTask: TASK-01 TASK-02";

test("parseAssignment del plugin OpenCode lee el bloque fijo y descarta texto sin encargo", () => {
  assert.deepEqual(parseAssignment(OPENCODE_ASSIGNMENT), {
    issue: "271",
    huella: "e1f0536c4c624727",
    roundOrClose: "ronda 2",
    task: "TASK-01 TASK-02",
    parsed: true,
  });
  assert.equal(parseAssignment("hola sin encargo").parsed, false);
  assert.equal(parseAssignment("").parsed, false);
  assert.equal(parseAssignment("Issue: 1\nHuella: abc\nRonda: cierre\nTask: -\n").roundOrClose, "cierre");
});

test("OpenCode V2 inbox item.payload.text captura el encargo en cada observación", () => {
  const inbox = mapOpenCodeEvent({
    type: "session.inbox.enqueued",
    created: 1000,
    data: { sessionID: "v2-root", item: { type: "user", payload: { text: OPENCODE_ASSIGNMENT, delivery: {} } } },
  });

  assert.equal(inbox.promptText, OPENCODE_ASSIGNMENT);
  assert.equal(inbox.issue, "271");
  assert.equal(inbox.huella, "e1f0536c4c624727");
  assert.equal(inbox.roundOrClose, "ronda 2");
  assert.equal(inbox.task, "TASK-01 TASK-02");

  for (const type of ["session.step.ended", "session.tool.success", "session.execution.succeeded", "session.usage.updated"]) {
    const mapped = mapOpenCodeEvent({
      type,
      created: 2000,
      data: { sessionID: "v2-root", assistantMessageID: "m", tokens: { input: 5, output: 3 }, cost: 1 },
    });
    assert.equal(mapped.issue, "271", type);
    assert.equal(mapped.huella, "e1f0536c4c624727", type);
    assert.equal(mapped.roundOrClose, "ronda 2", type);
    assert.equal(mapped.task, "TASK-01 TASK-02", type);
    assert.equal(mapped.traceId, inbox.traceId, type);
    if (type === "session.usage.updated") {
      assert.equal(mapped.inputTokens, null);
      assert.equal(mapped.outputTokens, null);
      assert.equal(mapped.cost, null);
    }
  }

  const span = buildOtlpExport(
    mapOpenCodeEvent({ type: "session.step.ended", created: 3000, data: { sessionID: "v2-root", assistantMessageID: "m2" } }),
    {},
  ).resourceSpans[0].scopeSpans[0].spans[0];
  const attrs = attrsOf(span);
  assert.equal(attrs["langfuse.observation.metadata.issue"], "271");
  assert.equal(attrs["langfuse.observation.metadata.huella"], "e1f0536c4c624727");
  assert.equal(attrs["langfuse.observation.metadata.roundOrClose"], "ronda 2");
  assert.equal(attrs["langfuse.observation.metadata.task"], "TASK-01 TASK-02");
});

test("OpenCode captura el encargo del tool subagent y lo conserva en la continuación por sessionID", () => {
  const assignment = "Issue: 9\nHuella: deadbeef\nRonda: cierre\nTask: TASK-04";
  const root = mapOpenCodeEvent({
    type: "session.inbox.enqueued",
    created: 1,
    data: { sessionID: "orch", item: { payload: { parts: [{ type: "text", text: assignment }] } } },
  });
  assert.equal(root.issue, "9");
  assert.equal(root.roundOrClose, "cierre");

  const called = mapOpenCodeEvent({
    type: "session.tool.called",
    created: 2,
    data: { sessionID: "orch", id: "call-1", input: { sessionID: "child", prompt: assignment } },
  });
  assert.equal(called.issue, "9");

  const child = mapOpenCodeEvent({
    type: "session.step.ended",
    created: 3,
    data: { sessionID: "child", assistantMessageID: "m" },
  });
  assert.equal(child.issue, "9");
  assert.equal(child.huella, "deadbeef");
  assert.equal(child.roundOrClose, "cierre");
  assert.equal(child.task, "TASK-04");
  assert.equal(child.traceId, root.traceId);

  // La continuación pasa solo `sessionID`, sin repetir el bloque.
  const continuation = mapOpenCodeEvent({
    type: "session.tool.called",
    created: 4,
    data: { sessionID: "orch", id: "call-2", input: { sessionID: "child" } },
  });
  assert.equal(continuation.issue, "9");
  const childAgain = mapOpenCodeEvent({
    type: "session.step.ended",
    created: 5,
    data: { sessionID: "child", assistantMessageID: "m2" },
  });
  assert.equal(childAgain.issue, "9");
  assert.equal(childAgain.traceId, root.traceId);
});

test("OpenCode captura el encargo del prompt del subagent aunque no haya inbox previo", () => {
  const assignment = "Issue: 42\nHuella: abc123\nRonda: 1\nTask: TASK-07";
  const called = mapOpenCodeEvent({
    type: "session.tool.called",
    created: 1,
    data: { sessionID: "orch-2", id: "call-3", input: { sessionID: "child-2", prompt: assignment } },
  });
  // La sesión que llama no adopta el encargo de la hija.
  assert.equal(called.issue, null);
  const child = mapOpenCodeEvent({
    type: "session.step.ended",
    created: 2,
    data: { sessionID: "child-2", assistantMessageID: "m" },
  });
  assert.equal(child.issue, "42");
  assert.equal(child.traceId, called.traceId);
});

test("OpenCode no propaga un bloque incompleto a las sesiones hijas", () => {
  const incomplete = "Issue: 77\nHuella: cafe77\nRonda: 1";
  assert.equal(parseAssignment(incomplete).parsed, false);

  const root = mapOpenCodeEvent({
    type: "session.inbox.enqueued",
    created: 1,
    data: { sessionID: "cb1-root", item: { payload: { text: incomplete } } },
  });
  assert.equal(root.issue, null);
  assert.equal(root.huella, null);
  assert.equal(root.roundOrClose, null);
  assert.equal(root.task, null);

  mapOpenCodeEvent({ type: "session.created", created: 2, data: { sessionID: "cb1-child", parentID: "cb1-root" } });
  const child = mapOpenCodeEvent({ type: "session.step.ended", created: 3, data: { sessionID: "cb1-child", assistantMessageID: "m" } });
  assert.equal(child.issue, null);
  assert.equal(child.task, null);
  assert.equal(child.traceId, root.traceId);

  // El prompt incompleto de `subagent` tampoco deja encargo pendiente para la hija.
  mapOpenCodeEvent({
    type: "session.tool.called",
    created: 4,
    data: { sessionID: "cb1-root", id: "cb1-call", name: "subagent", input: { prompt: incomplete } },
  });
  mapOpenCodeEvent({ type: "session.created", created: 5, data: { sessionID: "cb1-child-2", parentID: "cb1-root" } });
  const child2 = mapOpenCodeEvent({ type: "session.step.ended", created: 6, data: { sessionID: "cb1-child-2", assistantMessageID: "m2" } });
  assert.equal(child2.issue, null);
  assert.equal(child2.roundOrClose, null);
});

test("OpenCode continuación por sessionID sin encargo previo no aplica nada y no falla", () => {
  const continuation = mapOpenCodeEvent({
    type: "session.tool.called",
    created: 1,
    data: { sessionID: "cb4-orch", id: "cb4-call", input: { sessionID: "cb4-child" } },
  });
  assert.equal(continuation.issue, null);

  const child = mapOpenCodeEvent({ type: "session.step.ended", created: 2, data: { sessionID: "cb4-child", assistantMessageID: "m" } });
  assert.equal(child.issue, null);
  assert.equal(child.huella, null);
  assert.equal(child.roundOrClose, null);
  assert.equal(child.task, null);
});

test("OpenCode no sustituye el encargo propio de una hija, ni en la continuación", () => {
  const parentText = "Issue: 9\nHuella: 000000aa\nRonda: 1\nTask: TASK-01";
  const ownText = "Issue: 10\nHuella: 000000bb\nRonda: 2\nTask: TASK-02";
  const laterText = "Issue: 11\nHuella: 000000cc\nRonda: 3\nTask: TASK-03";

  const root = mapOpenCodeEvent({
    type: "session.inbox.enqueued",
    created: 1,
    data: { sessionID: "cb5-root", item: { payload: { text: parentText } } },
  });
  mapOpenCodeEvent({
    type: "session.tool.called",
    created: 2,
    data: { sessionID: "cb5-root", id: "cb5-call", name: "subagent", input: { prompt: ownText } },
  });
  mapOpenCodeEvent({ type: "session.created", created: 3, data: { sessionID: "cb5-child", parentID: "cb5-root" } });
  const child = mapOpenCodeEvent({ type: "session.step.ended", created: 4, data: { sessionID: "cb5-child", assistantMessageID: "m" } });
  assert.equal(child.issue, "10");
  assert.equal(child.huella, "000000bb");
  assert.equal(child.roundOrClose, "ronda 2");
  assert.equal(child.task, "TASK-02");

  // Continuación que pasa solo sessionID: la hija conserva el suyo, no hereda el del padre.
  mapOpenCodeEvent({
    type: "session.tool.called",
    created: 5,
    data: { sessionID: "cb5-root", id: "cb5-call-2", input: { sessionID: "cb5-child" } },
  });
  const continuation = mapOpenCodeEvent({ type: "session.step.ended", created: 6, data: { sessionID: "cb5-child", assistantMessageID: "m2" } });
  assert.equal(continuation.issue, "10");
  assert.equal(continuation.huella, "000000bb");

  // Continuación con un prompt propio: tampoco sobrescribe el encargo ya guardado de la hija.
  mapOpenCodeEvent({
    type: "session.tool.called",
    created: 7,
    data: { sessionID: "cb5-root", id: "cb5-call-3", input: { sessionID: "cb5-child", prompt: laterText } },
  });
  const again = mapOpenCodeEvent({ type: "session.step.ended", created: 8, data: { sessionID: "cb5-child", assistantMessageID: "m3" } });
  assert.equal(again.issue, "10");
  assert.equal(again.task, "TASK-02");
  assert.equal(again.traceId, root.traceId);

  // El padre no cambia por lo que hace la hija.
  const rootAgain = mapOpenCodeEvent({ type: "session.step.ended", created: 9, data: { sessionID: "cb5-root", assistantMessageID: "m4" } });
  assert.equal(rootAgain.issue, "9");
  assert.equal(rootAgain.task, "TASK-01");
});

test("OpenCode: el prompt de subagent es el encargo de la hija, no de la sesión que llama", () => {
  const assignment = "Issue: 55\nHuella: f00dfeed\nRonda: 1\nTask: TASK-03";
  const called = mapOpenCodeEvent({
    type: "session.tool.called",
    created: 1,
    data: { sessionID: "sub-orch", id: "sub-call", name: "subagent", input: { prompt: assignment } },
  });
  assert.equal(called.issue, null);

  const caller = mapOpenCodeEvent({ type: "session.step.ended", created: 2, data: { sessionID: "sub-orch", assistantMessageID: "m" } });
  assert.equal(caller.issue, null);
  assert.equal(caller.task, null);

  mapOpenCodeEvent({ type: "session.created", created: 3, data: { sessionID: "sub-child", parentID: "sub-orch" } });
  const child = mapOpenCodeEvent({ type: "session.step.ended", created: 4, data: { sessionID: "sub-child", assistantMessageID: "m" } });
  assert.equal(child.issue, "55");
  assert.equal(child.huella, "f00dfeed");
  assert.equal(child.roundOrClose, "ronda 1");
  assert.equal(child.task, "TASK-03");
  assert.equal(child.traceId, caller.traceId);
});
