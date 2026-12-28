import { createHmac, randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type StdioForwardingMode = "serialized" | "multiplexed";

export interface RequestContext {
  provider?: "openai";
  organizationId?: string;
  subjectId?: string;
  conversationId?: string;
  localDeadlineAt?: number;
  // Observational upstream hint, never an authorization input.
  stdioForwardingMode?: StdioForwardingMode;
  modeSource?: "initialize-metadata" | "request-metadata";
  responseDeadline?: { timeoutMs: number; deadlineAt: number; receivedAt: number; upstreamDeadline?: string };
}

// Set TERMINAL_TOOLKIT_IDENTITY_KEY to a shared secret for stable identifiers
// across MCP client processes/restarts. Without it, IDs are process-local.
const identityKey = process.env.TERMINAL_TOOLKIT_IDENTITY_KEY || randomBytes(32).toString("hex");
export const requestContextStorage = new AsyncLocalStorage<RequestContext>();

function fingerprint(kind: string, value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  return createHmac("sha256", identityKey).update(kind).update("\0").update(value).digest("hex");
}

export function createRequestContext(meta: unknown): RequestContext {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const fields = meta as Record<string, unknown>;
  const organizationId = fingerprint("openai/organization", fields["openai/organization"]);
  const subjectId = fingerprint("openai/subject", fields["openai/subject"]);
  const conversationId = fingerprint("openai/session", fields["openai/session"]);
  const rawMode = fields["terminal-toolkit/stdioForwardingMode"];
  const stdioForwardingMode = rawMode === "serialized" || rawMode === "multiplexed" ? rawMode : undefined;
  const rawDeadline = fields["terminal-toolkit/responseDeadline"];
  let responseDeadline: RequestContext["responseDeadline"];
  if (rawDeadline && typeof rawDeadline === "object" && !Array.isArray(rawDeadline)) {
    const hint = rawDeadline as Record<string, unknown>;
    if (typeof hint.remainingMs === "number" && Number.isSafeInteger(hint.remainingMs) && hint.remainingMs >= 0 && hint.remainingMs <= 86400000 &&
        typeof hint.timeoutMs === "number" && Number.isSafeInteger(hint.timeoutMs) && hint.timeoutMs >= 0) {
      const receivedAt = Date.now();
      // Tunnel Client and the MCP process share the host clock. A valid absolute
      // hint may shorten the relative budget to account for transport delay.
      // Ignore implausible clock skew rather than extending the relative budget.
      const absolute = typeof hint.deadline === "string" ? Date.parse(hint.deadline) : NaN;
      const relative = receivedAt + Math.min(hint.remainingMs, hint.timeoutMs);
      const deadlineAt = Number.isFinite(absolute) && absolute >= receivedAt - hint.timeoutMs - 60_000
        ? Math.min(relative, absolute) : relative;
      responseDeadline = { timeoutMs: hint.timeoutMs, receivedAt, deadlineAt,
        ...(typeof hint.deadline === "string" ? { upstreamDeadline: hint.deadline } : {}) };
    }
  }
  if (!organizationId && !subjectId && !conversationId && !responseDeadline && !stdioForwardingMode) return {};
  return { ...(organizationId || subjectId || conversationId ? { provider: "openai" as const } : {}), ...(organizationId ? { organizationId } : {}), ...(subjectId ? { subjectId } : {}), ...(conversationId ? { conversationId } : {}), ...(responseDeadline ? { responseDeadline } : {}), ...(stdioForwardingMode ? { stdioForwardingMode } : {}) };
}
