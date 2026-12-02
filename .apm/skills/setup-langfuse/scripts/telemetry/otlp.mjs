// Emisión OTLP/HTTP JSON hacia Langfuse local ({HOST}/api/public/otel/v1/traces).

import { randomBytes } from "node:crypto";

export const DEFAULT_TIMEOUT_MS = 2000;

function hexId(bytes) {
  return randomBytes(bytes).toString("hex");
}

function nowNano() {
  return BigInt(Date.now()) * 1_000_000n;
}

function attr(key, value) {
  if (value == null) return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return Number.isInteger(value)
      ? { key, value: { intValue: String(value) } }
      : { key, value: { doubleValue: value } };
  }
  if (typeof value === "boolean") return { key, value: { boolValue: value } };
  return { key, value: { stringValue: String(value) } };
}

function attrs(map) {
  return Object.entries(map)
    .map(([k, v]) => attr(k, v))
    .filter(Boolean);
}

/**
 * Construye un ExportTraceServiceRequest mínimo (OTLP JSON).
 * Sesión ≈ issue; traza ≈ ejecución; span ≈ subagente/evento.
 */
export function buildOtlpExport(event, { traceId, spanId, parentSpanId, startTimeUnixNano, endTimeUnixNano } = {}) {
  const tid = traceId || hexId(16);
  const sid = spanId || hexId(8);
  const start = startTimeUnixNano ?? nowNano();
  const end = endTimeUnixNano ?? start + 1_000_000n;

  const nameParts = [event.tool, event.harnessEvent || event.subagent || "event"].filter(Boolean);
  const spanName = nameParts.join("/");

  const metadata = {
    "langfuse.observation.metadata.tool": event.tool ?? undefined,
    "langfuse.observation.metadata.issue": event.issue ?? undefined,
    "langfuse.observation.metadata.huella": event.huella ?? undefined,
    "langfuse.observation.metadata.roundOrClose": event.roundOrClose ?? undefined,
    "langfuse.observation.metadata.task": event.task ?? undefined,
    "langfuse.observation.metadata.subagent": event.subagent ?? undefined,
    "langfuse.observation.metadata.packageVersion": event.packageVersion ?? undefined,
    "langfuse.observation.metadata.harnessEvent": event.harnessEvent ?? undefined,
    "langfuse.trace.metadata.tool": event.tool ?? undefined,
    "langfuse.trace.metadata.issue": event.issue ?? undefined,
    "langfuse.trace.metadata.roundOrClose": event.roundOrClose ?? undefined,
    "langfuse.trace.metadata.task": event.task ?? undefined,
    "langfuse.trace.metadata.packageVersion": event.packageVersion ?? undefined,
    "langfuse.session.id": event.sessionId ?? event.issue ?? undefined,
    "langfuse.version": event.packageVersion ?? undefined,
    "gen_ai.request.model": event.model ?? undefined,
    "gen_ai.usage.input_tokens": event.inputTokens ?? undefined,
    "gen_ai.usage.output_tokens": event.outputTokens ?? undefined,
  };

  const span = {
    traceId: tid,
    spanId: sid,
    name: spanName,
    kind: 1,
    startTimeUnixNano: String(start),
    endTimeUnixNano: String(end),
    attributes: attrs(metadata),
    status: { code: event.error ? 2 : 1, message: event.error ? String(event.error) : undefined },
  };
  if (parentSpanId) span.parentSpanId = parentSpanId;

  return {
    resourceSpans: [
      {
        resource: {
          attributes: attrs({
            "service.name": "delivery-workflow-telemetry",
            "service.version": event.packageVersion ?? "unknown",
          }),
        },
        scopeSpans: [
          {
            scope: { name: "delivery-workflow.setup-langfuse", version: "1" },
            spans: [span],
          },
        ],
      },
    ],
  };
}

export function otlpEndpoint(host) {
  const base = String(host).replace(/\/+$/, "");
  return `${base}/api/public/otel/v1/traces`;
}

export function basicAuthHeader(publicKey, secretKey) {
  const token = Buffer.from(`${publicKey}:${secretKey}`, "utf8").toString("base64");
  return `Basic ${token}`;
}

/**
 * POST OTLP. `fetchImpl` inyectable para tests.
 */
export async function postOtlp({
  host,
  publicKey,
  secretKey,
  body,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== "function") {
    return { ok: false, status: 0, error: "fetch no disponible" };
  }
  const url = otlpEndpoint(host);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {
      "Content-Type": "application/json",
      Authorization: basicAuthHeader(publicKey, secretKey),
    };
    const res = await fetchImpl(url, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = typeof res.text === "function" ? await res.text().catch(() => "") : "";
      return { ok: false, status: res.status, error: text || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, status: 0, error: String(e?.message ?? e) };
  } finally {
    clearTimeout(timer);
  }
}
