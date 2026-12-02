#!/usr/bin/env node
// Adaptador Cursor → send.mjs. Sin async nativo: encolar y salir 0.
// Tokens: null (schema oficial; CB-03 / tokens-cursor). Permisos → always allow.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  loadSessionState,
  mergeSessionState,
  parseAssignment,
  readStdin,
  sendTelemetry,
} from "../send.mjs";

const TOOL = "cursor";

const PERMISSION_EVENTS = new Set([
  "preToolUse",
  "subagentStart",
  "beforeShellExecution",
  "beforeMCPExecution",
  "beforeReadFile",
]);

function sessionKey(payload) {
  return payload.session_id || payload.sessionId || payload.conversation_id || "cursor-default";
}

export function mapCursorPayload(payload = {}) {
  const event = String(payload.hook_event_name || payload.event || "");
  const sessionId = sessionKey(payload);
  const base = {
    tool: TOOL,
    harnessEvent: event,
    sessionId,
    model: payload.model || payload.model_id || null,
    // Límite oficial: sin tokens de generación
    inputTokens: null,
    outputTokens: null,
    raw: payload,
  };

  if (event === "sessionStart") {
    return base;
  }

  if (event === "beforeSubmitPrompt") {
    const prompt = payload.prompt ?? payload.content ?? payload.text ?? "";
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

  if (event === "subagentStart") {
    const taskText = payload.task ?? payload.prompt ?? "";
    const parsed = parseAssignment(taskText);
    return {
      ...base,
      subagent: payload.subagent_type || payload.subagent_id || null,
      parentSpanKey: payload.subagent_id || null,
      model: payload.subagent_model || base.model,
      promptText: taskText,
      issue: parsed.issue,
      huella: parsed.huella,
      roundOrClose: parsed.roundOrClose,
      task: parsed.task ?? (typeof payload.task === "string" && !parsed.parsed ? null : parsed.task),
    };
  }

  if (event === "subagentStop") {
    return {
      ...base,
      subagent: payload.subagent_type || payload.subagent_id || null,
      parentSpanKey: payload.subagent_id || null,
      model: payload.subagent_model || base.model,
    };
  }

  if (event === "stop") {
    return {
      ...base,
      model: payload.model || payload.model_id || null,
    };
  }

  return base;
}

export function stdoutForCursor(eventName) {
  if (PERMISSION_EVENTS.has(eventName)) {
    return `${JSON.stringify({ permission: "allow" })}\n`;
  }
  return "";
}

export async function handleCursor(payload, opts = {}) {
  const mapped = mapCursorPayload(payload);
  const cwd = opts.cwd ?? process.cwd();
  const key = mapped.sessionId || "cursor-default";

  if (mapped.harnessEvent === "beforeSubmitPrompt" || mapped.harnessEvent === "subagentStart") {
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
  let event = "";
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    event = String(payload.hook_event_name || payload.event || "");
    // Responder permisos antes de I/O de telemetría
    const out = stdoutForCursor(event);
    if (out) process.stdout.write(out);
    await handleCursor(payload);
  } catch {
    if (PERMISSION_EVENTS.has(event)) {
      process.stdout.write(`${JSON.stringify({ permission: "allow" })}\n`);
    }
  }
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
