import { requestContextStorage } from "../requestContext.js";

// Reserve once against the earliest hard deadline, not once per nesting level.
export const DEADLINE_MARGIN_MS = 10_000;
// Separate transport reserve: apply to the original upstream deadline only.
export const RESPONSE_MARGIN_MS = 5_000;

export function getDeadline(): number | undefined {
  const context = requestContextStorage.getStore();
  const upstream = context?.responseDeadline?.deadlineAt;
  const deadlines = [typeof upstream === "number" && Number.isFinite(upstream) ? upstream - RESPONSE_MARGIN_MS : undefined, context?.localDeadlineAt]
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  return deadlines.length ? Math.min(...deadlines) : undefined;
}

export function deriveDeadline(timeoutMs: number, now = Date.now()): number {
  return Math.min(getDeadline() ?? Infinity, now + timeoutMs);
}

export function getRemainingMs(now = Date.now()): number {
  return Math.max(0, (getDeadline() ?? Infinity) - now);
}

export function getEffectiveTimeout(timeoutMs: number, marginMs = DEADLINE_MARGIN_MS, now = Date.now()): number {
  return Math.max(0, Math.min(timeoutMs, getRemainingMs(now) - marginMs));
}

// Diagnostic output is opt-in and goes to stderr, never MCP stdout.
export function effectiveToolTimeout(tool: string, requestedMs: number): number {
  const now = Date.now();
  const effectiveMs = getEffectiveTimeout(requestedMs, DEADLINE_MARGIN_MS, now);
  if (process.env.TERMINAL_TOOLKIT_DEADLINE_TRACE === "1" && effectiveMs < requestedMs) {
    console.error("[deadline] " + JSON.stringify({tool, requestedMs: Number.isFinite(requestedMs) ? requestedMs : null,
      remainingMs: getRemainingMs(now), effectiveMs, safetyMarginMs: DEADLINE_MARGIN_MS, reason: "parent-deadline"}));
  }
  return effectiveMs;
}

export function requireMutationBudget(tool: string): void {
  if (effectiveToolTimeout(tool, Infinity) === 0) {
    throw new Error("Insufficient request deadline budget for " + tool + "; operation not started");
  }
}

export function withDeadline<T>(deadlineAt: number, callback: () => T): T {
  return requestContextStorage.run({
    ...requestContextStorage.getStore(),
    localDeadlineAt: Math.min(getDeadline() ?? Infinity, deadlineAt),
  }, callback);
}
