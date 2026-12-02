// Plugin OpenCode: id delivery-workflow.langfuse (API V2 Plugin.define cuando el runtime lo aporta).
// Subagentes = sesiones hijas (parentID); no inventar SubagentStart/Stop (CB-03).
import { spawn as nodeSpawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const id = "delivery-workflow.langfuse";

const LOG_PREFIX = "[delivery-workflow.langfuse]";
const MAX_STDERR = 2000;
const REDACTED = "[REDACTED]";

// Secretos conocidos en texto libre de diagnóstico. No se imprime payload ni .env.
const SECRET_PATTERNS: RegExp[] = [
  /\bghp_[A-Za-z0-9_]{8,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{8,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{8,}\b/g,
  /\bgho_[A-Za-z0-9_]{8,}\b/g,
  /\bghs_[A-Za-z0-9_]{8,}\b/g,
  /\bsk-lf-[A-Za-z0-9_-]{4,}\b/g,
  /\bpk-lf-[A-Za-z0-9_-]{4,}\b/g,
  /\bsk-[A-Za-z0-9]{8,}\b/g,
  /\bBearer\s+[A-Za-z0-9._\-+=/]{8,}\b/gi,
];
// Asignaciones clave=valor con nombre de secreto (LANGFUSE_SECRET_KEY=..., *_TOKEN=...).
const SECRET_ASSIGNMENT = /\b([A-Za-z_][A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)[A-Za-z0-9_]*)\s*=\s*("[^"]*"|'[^']*'|\S+)/gi;

const EVENT_TYPES = [
  "session.created",
  "session.inbox.enqueued",
  "session.step.ended",
  "session.step.failed",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
] as const;

type PluginCtx = {
  location?: { directory?: string };
  event?: {
    subscribe: (opts: {
      types?: string[];
      signal?: AbortSignal;
    }) => AsyncIterable<{ type: string; properties?: Record<string, unknown> }>;
  };
};

export type SpawnTelemetryResult = {
  ok: boolean;
  code: number | null;
  signal: string | null;
  stderr: string;
  error?: string;
  result?: { sent?: boolean; queued?: boolean; reason?: string | null } | null;
};

function redactSecrets(text: string): string {
  let out = String(text ?? "");
  for (const re of SECRET_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(SECRET_ASSIGNMENT, (_m, name: string) => `${name}=${REDACTED}`);
  return out;
}

function truncate(text: string, max = MAX_STDERR): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function logDiagnostic(message: string): void {
  try {
    // No tumbar el agente: solo diagnóstico no-secret por stderr.
    console.error(`${LOG_PREFIX} ${truncate(redactSecrets(message))}`);
  } catch {
    /* noop */
  }
}

function findSendScript(root: string): string | null {
  const candidates = [
    join(root, ".agents/skills/setup-langfuse/scripts/telemetry/send.mjs"),
    join(root, ".claude/skills/setup-langfuse/scripts/telemetry/send.mjs"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) return path;
  }
  return null;
}

function parseResultLine(stdout: string): SpawnTelemetryResult["result"] {
  const lines = stdout.trim().split("\n").filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as { sent?: boolean; queued?: boolean; reason?: string | null };
      return { sent: parsed.sent === true, queued: parsed.queued === true, reason: parsed.reason ?? null };
    } catch {
      /* sigue buscando */
    }
  }
  return null;
}

/**
 * Lanza `node send.mjs`, pasa el evento por JSON en stdin y nunca rompe el agente.
 * No usa `process.execPath`: en OpenCode Desktop/Electron no es Node (p. ej. opencode-cli).
 * Ejecutable: `process.env.NODE ?? "node"`. Errores (`error`, `stderr`, `close`, `exit`)
 * se registran como diagnóstico no-secret, sin imprimir payload ni claves.
 */
export function spawnTelemetry(
  script: string,
  payload: Record<string, unknown>,
  cwd: string,
  opts: { spawn?: typeof nodeSpawn; env?: NodeJS.ProcessEnv } = {},
): Promise<SpawnTelemetryResult> {
  const spawn = opts.spawn ?? nodeSpawn;
  const env = opts.env ?? process.env;

  return new Promise((resolvePromise) => {
    let child: ReturnType<typeof nodeSpawn>;
    try {
      child = spawn(process.env.NODE ?? "node", [script], {
        cwd,
        stdio: ["pipe", "pipe", "pipe"],
        env,
      });
    } catch (err) {
      const message = redactSecrets(err instanceof Error ? err.message : String(err));
      logDiagnostic(`no se pudo lanzar ${process.env.NODE ?? "node"} para ${script}: ${message}`);
      resolvePromise({ ok: false, code: null, signal: null, stderr: "", error: message });
      return;
    }

    let stderr = "";
    let stdout = "";
    let settled = false;
    let exitCode: number | null = null;
    let exitSignal: string | null = null;
    let spawnError: string | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      const ok = !spawnError && exitCode === 0;
      if (!ok) {
        const parts = [`código ${exitCode ?? "-"}`];
        if (exitSignal) parts.push(`señal ${exitSignal}`);
        if (spawnError) parts.push(spawnError);
        const safeStderr = stderr.trim() ? `; stderr: ${truncate(redactSecrets(stderr.trim()))}` : "";
        logDiagnostic(`envío de telemetría no completado (${parts.join(", ")})${safeStderr}`);
      }
      resolvePromise({
        ok,
        code: exitCode,
        signal: exitSignal,
        stderr: redactSecrets(stderr),
        error: spawnError,
        result: parseResultLine(stdout),
      });
    };

    try {
      child.stderr?.setEncoding?.("utf8");
      child.stderr?.on("data", (d: Buffer | string) => {
        stderr += String(d);
        if (stderr.length > MAX_STDERR) stderr = stderr.slice(-MAX_STDERR);
      });
      child.stdout?.setEncoding?.("utf8");
      child.stdout?.on("data", (d: Buffer | string) => {
        stdout += String(d);
      });

      child.on("error", (err: Error) => {
        spawnError = redactSecrets(err?.message ?? String(err));
        logDiagnostic(`error al lanzar el proceso de telemetría: ${spawnError}`);
      });
      child.on("exit", (code: number | null, signal: NodeJS.Signals | null) => {
        exitCode = code;
        exitSignal = signal ? String(signal) : null;
      });
      child.on("close", () => finish());

      // Si el spawn falla, escribir en stdin puede emitir error; no romper el agente.
      child.stdin?.on("error", () => {});
      try {
        child.stdin?.end(`${JSON.stringify(payload)}\n`);
      } catch {
        /* stdin cerrado */
      }
    } catch (err) {
      spawnError = redactSecrets(err instanceof Error ? err.message : String(err));
      finish();
    }
  });
}

function fireAndForget(script: string, payload: Record<string, unknown>, cwd: string): void {
  // no tumbar el agente; no await
  void spawnTelemetry(script, payload, cwd).catch((err) => {
    logDiagnostic(`error interno del spawn de telemetría: ${err instanceof Error ? err.message : String(err)}`);
  });
}

export function mapOpenCodeEvent(
  event: { type?: string; properties?: Record<string, unknown> } | Record<string, unknown>,
) {
  const type = String((event as { type?: string }).type ?? "");
  const props =
    ((event as { properties?: Record<string, unknown> }).properties as Record<string, unknown> | undefined) ??
    (event as Record<string, unknown>);

  const sessionId = String(props.sessionID ?? props.sessionId ?? "");
  const parentID = props.parentID ? String(props.parentID) : null;
  const agent = props.agent ? String(props.agent) : null;
  const modelRef = props.model as { id?: string; providerID?: string } | string | undefined;
  const model =
    typeof modelRef === "string"
      ? modelRef
      : modelRef?.id
        ? modelRef.providerID
          ? `${modelRef.providerID}/${modelRef.id}`
          : modelRef.id
        : null;

  const base: Record<string, unknown> = {
    tool: "opencode",
    harnessEvent: type,
    sessionId: sessionId || null,
    parentSpanKey: parentID,
    subagent: parentID ? agent || parentID : agent,
    model,
  };

  if (type === "session.created" && parentID) {
    base.subagent = agent || parentID;
  }

  if (type === "session.inbox.enqueued") {
    const text =
      (props.item as { text?: string } | undefined)?.text ??
      (props.message as { text?: string } | undefined)?.text ??
      props.text ??
      "";
    base.promptText = typeof text === "string" ? text : "";
  }

  if (type === "session.step.ended" || type === "session.step.failed") {
    const tokens = props.tokens as { input?: number; output?: number } | undefined;
    base.inputTokens = tokens?.input ?? null;
    base.outputTokens = tokens?.output ?? null;
    if (type === "session.step.failed") base.error = props.error ?? "step.failed";
  }

  if (type === "session.execution.failed" || type === "session.execution.interrupted") {
    base.error = type;
  }

  return base;
}

export async function setup(ctx: PluginCtx = {}) {
  const root = ctx.location?.directory || process.cwd();
  const script = findSendScript(root);
  if (!script || !ctx.event?.subscribe) {
    return () => {};
  }

  const controller = new AbortController();
  void (async () => {
    try {
      for await (const event of ctx.event!.subscribe({
        types: [...EVENT_TYPES],
        signal: controller.signal,
      })) {
        try {
          fireAndForget(script, mapOpenCodeEvent(event), root);
        } catch {
          /* evento individual */
        }
      }
    } catch {
      /* abort */
    }
  })();

  return () => controller.abort();
}

/** Forma compatible con Plugin.define({ id, setup }) de OpenCode V2. */
export default { id, setup };
