#!/usr/bin/env node
// Módulo común de telemetría → Langfuse local (OTLP/HTTP).
// Sin LANGFUSE_HOST: no-op. Fallo de red: cola local. Siempre exit 0 hacia el harness.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseAssignment } from "./assignment.mjs";
import { langfuseConfig, readEnvText } from "./env.mjs";
import { maskSecrets } from "./mask.mjs";
import { buildOtlpExport, postOtlp } from "./otlp.mjs";
import { dequeue, enqueue, listQueued, readQueued } from "./queue.mjs";
import { resolvePackageVersion } from "./version.mjs";

export { parseAssignment } from "./assignment.mjs";
export { maskSecrets } from "./mask.mjs";
export { resolvePackageVersion } from "./version.mjs";
export { enqueue, listQueued, readQueued, dequeue, QUEUE_DIR } from "./queue.mjs";
export { langfuseConfig } from "./env.mjs";
export { buildOtlpExport, otlpEndpoint, postOtlp } from "./otlp.mjs";
export { loadSessionState, mergeSessionState, saveSessionState } from "./session-state.mjs";

/**
 * Normaliza un evento canónico (adapter-design.json → canonicalEvent).
 */
export function normalizeEvent(input = {}, cwd = process.cwd()) {
  const assignmentSource =
    input.promptText ?? input.assignmentText ?? input.taskText ?? input.prompt ?? null;
  const parsed =
    input.issue != null || input.roundOrClose != null || input.task != null
      ? {
          issue: input.issue ?? null,
          huella: input.huella ?? null,
          roundOrClose: input.roundOrClose ?? null,
          task: input.task ?? null,
        }
      : parseAssignment(assignmentSource ?? "");

  const models = input.models ?? (input.model ? [input.model] : null);

  return {
    tool: input.tool ?? null,
    harnessEvent: input.harnessEvent ?? null,
    sessionId: input.sessionId ?? null,
    parentSpanKey: input.parentSpanKey ?? null,
    subagent: input.subagent ?? null,
    model: input.model ?? (Array.isArray(models) ? models[0] : null) ?? null,
    models: models,
    inputTokens: input.inputTokens ?? null,
    outputTokens: input.outputTokens ?? null,
    promptText: assignmentSource,
    packageVersion: input.packageVersion ?? resolvePackageVersion(cwd),
    issue: parsed.issue,
    huella: parsed.huella,
    roundOrClose: parsed.roundOrClose,
    task: parsed.task,
    error: input.error ?? null,
    raw: input.raw ?? null,
  };
}

function requiredMetadata(event) {
  return {
    packageVersion: event.packageVersion,
    tool: event.tool,
    issue: event.issue,
    roundOrClose: event.roundOrClose,
    task: event.task,
    subagent: event.subagent,
    models: event.models ?? (event.model ? [event.model] : null),
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
  };
}

async function flushQueue({ cwd, host, publicKey, secretKey, fetchImpl, timeoutMs }) {
  const flushed = [];
  for (const path of listQueued(cwd)) {
    const item = readQueued(path);
    if (!item?.payload) {
      dequeue(path);
      continue;
    }
    const result = await postOtlp({
      host,
      publicKey,
      secretKey,
      body: item.payload,
      fetchImpl,
      timeoutMs,
    });
    if (result.ok) {
      dequeue(path);
      flushed.push(item.id);
    } else {
      break;
    }
  }
  return flushed;
}

/**
 * Envía un span/traza a Langfuse o encola. Nunca lanza hacia el harness.
 * @returns {{ sent: boolean, queued?: boolean, reason?: string, metadata?: object }}
 */
export async function sendTelemetry(input = {}, opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  try {
    const config = opts.config ?? langfuseConfig(cwd);
    if (!config.enabled || !config.host) {
      return { sent: false, reason: "LANGFUSE_HOST ausente" };
    }
    if (!config.publicKey || !config.secretKey) {
      return { sent: false, reason: "faltan LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY" };
    }

    const event = normalizeEvent(input, cwd);
    const envText = opts.envText ?? readEnvText(cwd);
    const safeEvent = maskSecrets(
      {
        ...event,
        promptText: event.promptText ? maskSecrets(event.promptText, envText) : null,
        raw: undefined,
      },
      envText,
    );

    const body = buildOtlpExport(safeEvent, {
      traceId: opts.traceId,
      spanId: opts.spanId,
      parentSpanId: opts.parentSpanId,
    });

    const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    const timeoutMs = opts.timeoutMs;

    // Intenta vaciar cola previa
    await flushQueue({
      cwd,
      host: config.host,
      publicKey: config.publicKey,
      secretKey: config.secretKey,
      fetchImpl,
      timeoutMs,
    });

    const result = await postOtlp({
      host: config.host,
      publicKey: config.publicKey,
      secretKey: config.secretKey,
      body,
      fetchImpl,
      timeoutMs,
    });

    if (result.ok) {
      return { sent: true, metadata: requiredMetadata(safeEvent) };
    }

    enqueue({ event: safeEvent, otlp: body, error: result.error, status: result.status }, cwd);
    return {
      sent: false,
      queued: true,
      reason: result.error || "envío fallido",
      metadata: requiredMetadata(safeEvent),
    };
  } catch (e) {
    try {
      enqueue({ error: String(e?.message ?? e), input: maskSecrets(input, readEnvText(cwd)) }, cwd);
    } catch {
      /* cola también falló: no bloquear */
    }
    return { sent: false, queued: true, reason: String(e?.message ?? e) };
  }
}

export async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  try {
    const raw = await readStdin();
    const input = raw.trim() ? JSON.parse(raw) : {};
    await sendTelemetry(input);
  } catch {
    /* siempre 0 */
  }
  process.exit(0);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
