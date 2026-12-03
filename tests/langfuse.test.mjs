import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildOtlpExport, postOtlp } from "../.apm/skills/setup-langfuse/scripts/telemetry/otlp.mjs";
import { sendTelemetry } from "../.apm/skills/setup-langfuse/scripts/telemetry/send.mjs";
import { mapOpenCodeEvent } from "../.apm/skills/setup-langfuse/assets/opencode-plugin/index.ts";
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
