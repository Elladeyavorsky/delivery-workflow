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

function numberOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Normaliza un evento canónico (adapter-design.json → canonicalEvent).
 */
export function normalizeEvent(input = {}, cwd = process.cwd()) {
  const assignmentSource = input.promptText ?? input.assignmentText ?? input.taskText ?? input.prompt ?? null;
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
    sessionId: input.sessionId ?? input.sessionID ?? null,
    sessionID: input.sessionID ?? input.sessionId ?? null,
    parentSpanKey: input.parentSpanKey ?? null,
    parentSpanId: input.parentSpanId ?? null,
    traceId: input.traceId ?? null,
    spanId: input.spanId ?? null,
    subagent: input.subagent ?? null,
    agent: input.agent ?? input.subagent ?? null,
    orchestrator: input.orchestrator ?? null,
    sessionParentId: input.sessionParentId ?? input.parentID ?? null,
    assistantMessageID: input.assistantMessageID ?? null,
    toolName: input.toolName ?? null,
    toolCallId: input.toolCallId ?? null,
    model: input.model ?? (Array.isArray(models) ? models[0] : null) ?? null,
    models,
    responseModel: input.responseModel ?? null,
    modelParameters: input.modelParameters ?? null,
    inputTokens: numberOrNull(input.inputTokens),
    outputTokens: numberOrNull(input.outputTokens),
    totalTokens: numberOrNull(input.totalTokens),
    reasoningTokens: numberOrNull(input.reasoningTokens),
    cacheReadTokens: numberOrNull(input.cacheReadTokens),
    cacheWriteTokens: numberOrNull(input.cacheWriteTokens),
    usageDetails: input.usageDetails ?? null,
    cost: numberOrNull(input.cost ?? input.totalCost),
    totalCost: numberOrNull(input.totalCost),
    inputCost: numberOrNull(input.inputCost),
    outputCost: numberOrNull(input.outputCost),
    costDetails: input.costDetails ?? null,
    promptText: assignmentSource,
    input: input.input ?? null,
    output: input.output ?? input.outputText ?? null,
    outputText: input.outputText ?? null,
    observationType: input.observationType ?? null,
    type: input.type ?? null,
    name: input.name ?? null,
    traceName: input.traceName ?? null,
    startTimeUnixNano: input.startTimeUnixNano ?? null,
    endTimeUnixNano: input.endTimeUnixNano ?? null,
    startTime: input.startTime ?? null,
    endTime: input.endTime ?? null,
    startTimeMs: numberOrNull(input.startTimeMs),
    endTimeMs: numberOrNull(input.endTimeMs),
    started: numberOrNull(input.started),
    eventCreated: numberOrNull(input.eventCreated ?? input.created),
    created: numberOrNull(input.created ?? input.eventCreated),
    completionStartTime: input.completionStartTime ?? null,
    durationMs: numberOrNull(input.durationMs ?? input.duration),
    timeToFirstTokenMs: numberOrNull(input.timeToFirstTokenMs),
    packageVersion: input.packageVersion ?? resolvePackageVersion(cwd),
    issue: parsed.issue,
    huella: parsed.huella,
    roundOrClose: parsed.roundOrClose,
    task: parsed.task,
    userId: input.userId ?? null,
    tags: input.tags ?? null,
    metadata: input.metadata ?? null,
    traceMetadata: input.traceMetadata ?? null,
    environment: input.environment ?? null,
    release: input.release ?? null,
    version: input.version ?? null,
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
    agent: event.agent,
    orchestrator: event.orchestrator,
    model: event.model,
    models: event.models ?? (event.model ? [event.model] : null),
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    totalTokens: event.totalTokens,
    reasoningTokens: event.reasoningTokens,
    cacheReadTokens: event.cacheReadTokens,
    cacheWriteTokens: event.cacheWriteTokens,
    cost: event.cost,
    sessionId: event.sessionId,
    traceId: event.traceId,
    spanId: event.spanId,
    parentSpanId: event.parentSpanId,
    observationType: event.observationType,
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
    const result = await postOtlp({ host, publicKey, secretKey, body: item.payload, fetchImpl, timeoutMs });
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
 * Envía un span completo a Langfuse o encola. Nunca lanza hacia el harness.
 */
export async function sendTelemetry(input = {}, opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  try {
    const config = opts.config ?? langfuseConfig(cwd);
    if (!config.enabled || !config.host) return { sent: false, reason: "LANGFUSE_HOST ausente" };
    if (!config.publicKey || !config.secretKey) return { sent: false, reason: "faltan LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY" };

    const event = normalizeEvent(input, cwd);
    const envText = opts.envText ?? readEnvText(cwd);
    const safeEvent = maskSecrets(
      {
        ...event,
        promptText: event.promptText ? maskSecrets(event.promptText, envText) : null,
        input: event.input ? maskSecrets(event.input, envText) : null,
        output: event.output ? maskSecrets(event.output, envText) : null,
        outputText: event.outputText ? maskSecrets(event.outputText, envText) : null,
        raw: undefined,
      },
      envText,
    );

    const body = buildOtlpExport(safeEvent, {
      traceId: opts.traceId ?? safeEvent.traceId ?? undefined,
      spanId: opts.spanId ?? safeEvent.spanId ?? undefined,
      parentSpanId: opts.parentSpanId ?? safeEvent.parentSpanId ?? undefined,
      startTimeUnixNano: opts.startTimeUnixNano ?? safeEvent.startTimeUnixNano ?? undefined,
      endTimeUnixNano: opts.endTimeUnixNano ?? safeEvent.endTimeUnixNano ?? undefined,
    });

    const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    const timeoutMs = opts.timeoutMs;

    await flushQueue({ cwd, host: config.host, publicKey: config.publicKey, secretKey: config.secretKey, fetchImpl, timeoutMs });

    const result = await postOtlp({
      host: config.host,
      publicKey: config.publicKey,
      secretKey: config.secretKey,
      body,
      fetchImpl,
      timeoutMs,
    });

    if (result.ok) return { sent: true, metadata: requiredMetadata(safeEvent) };

    enqueue({ event: safeEvent, otlp: body, error: result.error, status: result.status }, cwd);
    return { sent: false, queued: true, reason: result.error || "envío fallido", metadata: requiredMetadata(safeEvent) };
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
