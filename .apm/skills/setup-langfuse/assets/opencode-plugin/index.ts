// Plugin OpenCode: id delivery-workflow.langfuse (API V2 Plugin.define cuando el runtime lo aporta).
// Subagentes = sesiones hijas (parentID); no inventar SubagentStart/Stop (CB-03).
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export const id = "delivery-workflow.langfuse";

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

function fireAndForget(script: string, payload: Record<string, unknown>, cwd: string) {
  try {
    const child = spawn(process.execPath, [script], {
      cwd,
      stdio: ["pipe", "ignore", "ignore"],
      env: process.env,
    });
    child.stdin?.end(`${JSON.stringify(payload)}\n`);
    child.on("error", () => {});
  } catch {
    /* no tumbar el agente */
  }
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
