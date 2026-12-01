#!/usr/bin/env node
// Adaptador Codex → send.mjs. SubagentStop/Stop esperan JSON; tokens desde PostModelRequest.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadSessionState,
  mergeSessionState,
  parseAssignment,
  readStdin,
  sendTelemetry,
} from "../send.mjs";

const TOOL = "codex";

const JSON_STDOUT_EVENTS = new Set(["SubagentStop", "Stop"]);

function sessionKey(payload) {
  return payload.session_id || payload.sessionId || "codex-default";
}

export function mapCodexPayload(payload = {}) {
  const event = String(payload.hook_event_name || payload.event || "");
  const sessionId = sessionKey(payload);
  const base = {
    tool: TOOL,
    harnessEvent: event,
    sessionId,
    model: payload.model ?? null,
    raw: payload,
  };

  if (event === "SessionStart") {
    return base;
  }

  if (event === "UserPromptSubmit") {
    const prompt = payload.prompt ?? payload.user_prompt ?? payload.content ?? "";
    const parsed = parseAssignment(prompt);
    return {
      ...base,
      promptText: prompt,
      issue: parsed.issue,
      huella: parsed.huella,
      roundOrClose: parsed.roundOrClose,
      task: parsed.task,
    };
  }

  if (event === "SubagentStart") {
    const prompt = payload.prompt ?? "";
    const parsed = parseAssignment(prompt);
    return {
      ...base,
      subagent: payload.agent_type || payload.agent_id || null,
      parentSpanKey: payload.agent_id || null,
      promptText: prompt,
      issue: parsed.issue,
      huella: parsed.huella,
      roundOrClose: parsed.roundOrClose,
      task: parsed.task,
    };
  }

  if (event === "PostModelRequest") {
    const usage = payload.token_usage ?? payload.usage ?? {};
    return {
      ...base,
      subagent: payload.agent_type || null,
      parentSpanKey: payload.agent_id || null,
      model: payload.model ?? null,
      inputTokens: usage.input_tokens ?? usage.inputTokens ?? null,
      outputTokens: usage.output_tokens ?? usage.outputTokens ?? null,
    };
  }

  if (event === "SubagentStop") {
    return {
      ...base,
      subagent: payload.agent_type || payload.agent_id || null,
      parentSpanKey: payload.agent_id || null,
      // Tokens se agregan en PostModelRequest, no aquí
      inputTokens: null,
      outputTokens: null,
    };
  }

  if (event === "Stop") {
    return base;
  }

  return base;
}

export function stdoutForCodex(eventName) {
  if (JSON_STDOUT_EVENTS.has(eventName)) return "{}\n";
  return "";
}

export async function handleCodex(payload, opts = {}) {
  const mapped = mapCodexPayload(payload);
  const cwd = opts.cwd ?? process.cwd();
  const key = mapped.sessionId || "codex-default";

  if (mapped.harnessEvent === "UserPromptSubmit" || mapped.harnessEvent === "SubagentStart") {
    mergeSessionState(
      key,
      {
        issue: mapped.issue,
        huella: mapped.huella,
        roundOrClose: mapped.roundOrClose,
        task: mapped.task,
        lastSubagent: mapped.subagent,
      },
      cwd,
    );
  }

  if (mapped.harnessEvent === "PostModelRequest") {
    const prev = loadSessionState(key, cwd);
    const inputTokens = (prev.inputTokens ?? 0) + (mapped.inputTokens ?? 0);
    const outputTokens = (prev.outputTokens ?? 0) + (mapped.outputTokens ?? 0);
    mergeSessionState(
      key,
      {
        inputTokens: mapped.inputTokens == null && mapped.outputTokens == null ? prev.inputTokens : inputTokens,
        outputTokens: mapped.inputTokens == null && mapped.outputTokens == null ? prev.outputTokens : outputTokens,
        model: mapped.model ?? prev.model,
        lastAgentId: mapped.parentSpanKey ?? prev.lastAgentId,
      },
      cwd,
    );
  }

  const state = opts.skipState ? {} : loadSessionState(key, cwd);
  const event = {
    ...mapped,
    issue: mapped.issue ?? state.issue ?? null,
    huella: mapped.huella ?? state.huella ?? null,
    roundOrClose: mapped.roundOrClose ?? state.roundOrClose ?? null,
    task: mapped.task ?? state.task ?? null,
  };

  if (mapped.harnessEvent === "SubagentStop" || mapped.harnessEvent === "Stop") {
    event.inputTokens = mapped.inputTokens ?? state.inputTokens ?? null;
    event.outputTokens = mapped.outputTokens ?? state.outputTokens ?? null;
    event.model = mapped.model ?? state.model ?? null;
  }

  return sendTelemetry(event, opts);
}

async function main() {
  let event = "";
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    event = String(payload.hook_event_name || payload.event || "");
    const out = stdoutForCodex(event);
    if (out) process.stdout.write(out);
    await handleCodex(payload);
  } catch {
    if (JSON_STDOUT_EVENTS.has(event)) process.stdout.write("{}\n");
  }
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
