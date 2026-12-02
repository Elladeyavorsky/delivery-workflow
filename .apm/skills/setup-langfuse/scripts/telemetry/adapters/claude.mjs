#!/usr/bin/env node
// Adaptador Claude Code → send.mjs. Observador: sin JSON de decisión, exit 0.
// Límites: tokens ausentes en Agent async / SubagentStop sin usage (CB-03).
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadSessionState,
  mergeSessionState,
  parseAssignment,
  readStdin,
  sendTelemetry,
} from "../send.mjs";

const TOOL = "claude";

function sessionKey(payload) {
  return payload.session_id || payload.sessionId || "claude-default";
}

export function mapClaudePayload(payload = {}) {
  const event = String(payload.hook_event_name || payload.event || "");
  const sessionId = sessionKey(payload);
  const base = {
    tool: TOOL,
    harnessEvent: event,
    sessionId,
    raw: payload,
  };

  if (event === "SessionStart") {
    return { ...base, model: payload.model ?? null, subagent: null };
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
    const prompt = payload.prompt ?? payload.tool_input?.prompt ?? "";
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

  if (event === "PostToolUse") {
    const response = payload.tool_response ?? payload.response ?? {};
    const completed = response.status === "completed" || response.completed === true;
    const asyncLaunched = response.status === "async_launched" || response.async_launched === true;
    const usage = response.usage ?? {};
    return {
      ...base,
      subagent: payload.agent_type || response.agent_type || null,
      parentSpanKey: payload.agent_id || response.agent_id || null,
      model: response.resolvedModel || response.modelsUsed?.[0] || payload.model || null,
      models: response.modelsUsed ?? null,
      inputTokens: !asyncLaunched && completed ? (usage.input_tokens ?? usage.inputTokens ?? null) : null,
      outputTokens: !asyncLaunched && completed ? (usage.output_tokens ?? usage.outputTokens ?? null) : null,
    };
  }

  if (event === "SubagentStop") {
    return {
      ...base,
      subagent: payload.agent_type || payload.agent_id || null,
      parentSpanKey: payload.agent_id || null,
      inputTokens: null,
      outputTokens: null,
    };
  }

  if (event === "Stop") {
    return { ...base, model: payload.model ?? null };
  }

  return base;
}

export async function handleClaude(payload, opts = {}) {
  const mapped = mapClaudePayload(payload);
  const cwd = opts.cwd ?? process.cwd();
  const key = mapped.sessionId || "claude-default";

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

  const state = opts.skipState ? {} : loadSessionState(key, cwd);
  return sendTelemetry(
    {
      ...mapped,
      issue: mapped.issue ?? state.issue ?? null,
      huella: mapped.huella ?? state.huella ?? null,
      roundOrClose: mapped.roundOrClose ?? state.roundOrClose ?? null,
      task: mapped.task ?? state.task ?? null,
    },
    opts,
  );
}

async function main() {
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    await handleClaude(payload);
  } catch {
    /* no bloquear */
  }
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
