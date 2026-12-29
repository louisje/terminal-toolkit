import { AsyncLocalStorage } from "node:async_hooks";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SetLevelRequestSchema, type LoggingLevel } from "@modelcontextprotocol/sdk/types.js";
import type { ExecutionInfo } from "./manager.js";

export type ExecutionLog = Pick<ExecutionInfo, "executionId" | "status" | "background" | "exitCode"> & { timestamp: number };
export type ExecutionLogSink = (event: ExecutionLog) => void;
export const executionLoggingScope = new AsyncLocalStorage<ExecutionLogSink | undefined>();
export function parseExecutionLog(value: unknown): ExecutionLog | undefined {
  if (!value || typeof value !== "object") return;
  const e = value as ExecutionLog;
  if (typeof e.executionId !== "string" || !/^[a-f0-9-]{36}$/i.test(e.executionId) || !["starting","running","cancelling","completed","failed","cancelled"].includes(e.status) || typeof e.background !== "boolean" || !Number.isSafeInteger(e.timestamp) || (e.exitCode !== undefined && e.exitCode !== null && !Number.isSafeInteger(e.exitCode))) return;
  return { executionId: e.executionId, status: e.status, background: e.background, timestamp: e.timestamp, exitCode: e.exitCode };
}
const levels: LoggingLevel[] = ["debug", "info", "notice", "warning", "error", "critical", "alert", "emergency"];

// Connection-local best effort queue; no waiting in the execution state machine.
export function boundedExecutionLogger(send: (event: ExecutionLog) => Promise<void>) {
  const queue: ExecutionLog[] = [];
  let active = true, sending = false;
  const pump = () => {
    if (!active || sending || !queue.length) return;
    const event = queue.shift();
    if (!event) return;
    sending = true;
    void Promise.resolve().then(() => active ? send(event) : undefined).catch(() => {}).finally(() => {
      sending = false;
      pump();
    });
  };
  return {
    publish(event: ExecutionLog) {
      if (!active || queue.length + Number(sending) >= 64) return;
      queue.push(event);
      pump();
    },
    close() { active = false; queue.length = 0; },
  };
}

export function installExecutionLogging(server: Server) {
  let level: LoggingLevel | undefined;
  let initialized = false;
  const previousInitialized = server.oninitialized;
  server.oninitialized = () => { initialized = true; previousInitialized?.(); };
  const enabled = () => initialized && level !== undefined;
  const logger = boundedExecutionLogger(async event => {
    const severity = event.status === "failed" ? "error" : "info";
    if (initialized && level !== undefined && levels.indexOf(severity) >= levels.indexOf(level)) {
      await server.sendLoggingMessage({ level: severity, logger: "execution", data: { event: "execution.statusChanged", ...event } });
    }
  });
  server.setRequestHandler(SetLevelRequestSchema, async request => {
    level = request.params.level;
    return {};
  });
  const previousClose = server.onclose;
  server.onclose = () => { initialized = false; logger.close(); previousClose?.(); };
  return { enabled, publish: logger.publish };
}
