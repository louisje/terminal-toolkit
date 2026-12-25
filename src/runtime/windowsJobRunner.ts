import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createConnection, type Socket } from "node:net";
import path from "node:path";

const protocolVersion = 1;
const startupLimitMs = 5_000;
const cancellationLimitMs = 10_000;
const maxStatusFrameBytes = 64 * 1024;

export interface WindowsJobOptions {
  command: string;
  args?: string[];
  shell?: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  input?: string;
}

export interface WindowsJobTerminal {
  type: "terminal";
  status: "normal_exit" | "cancelled" | "failed";
  exitCode: number;
  treeEmpty: boolean;
  directSignaled: boolean;
  stdoutDrained: boolean;
  stderrDrained: boolean;
  truncated: boolean;
  error?: string;
}

export interface WindowsJobRunnerSession {
  child: ChildProcess;
  ready: Promise<void>;
  terminal: Promise<WindowsJobTerminal>;
  cancel(): void;
  abort(): void;
}

function commandForRunner(options: WindowsJobOptions): { command: string; args: string[] } {
  if (options.shell === undefined) return { command: options.command, args: options.args ?? [] };
  const shell = options.shell;
  if (!path.win32.isAbsolute(shell)) throw new Error("Windows shell executable must be an absolute path");
  // Match Node's Windows shell contract: cmd-style /d /s /c, with the original
  // command text passed as one argument. The Go runner applies Windows argv
  // quoting; this deliberately does not treat cmd/powershell text as plain argv.
  return { command: shell, args: ["/d", "/s", "/c", [options.command, ...(options.args ?? [])].join(" ")] };
}

function connectPipe(name: string, deadline: number, sockets: Set<Socket>): Promise<Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (retryTimer) clearTimeout(retryTimer);
      reject(error);
    };
    const attempt = () => {
      if (settled) return;
      if (Date.now() >= deadline) return fail(new Error("Windows job runner pipe connection deadline exceeded"));
      const socket = createConnection({ path: name, allowHalfOpen: true });
      sockets.add(socket);
      socket.once("connect", () => {
        if (settled) { socket.destroy(); return; }
        settled = true;
        if (retryTimer) clearTimeout(retryTimer);
        resolve(socket);
      });
      socket.once("error", error => {
        sockets.delete(socket);
        socket.destroy();
        if (settled) return;
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT" || code === "ECONNREFUSED" || code === "EBUSY" || code === "EPIPE") {
          retryTimer = setTimeout(attempt, Math.min(20, Math.max(1, deadline - Date.now())));
        } else fail(error);
      });
    };
    attempt();
  });
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Windows job runner status frame");
  return value as Record<string, unknown>;
}

export function spawnWindowsJobRunner(runnerPath: string, options: WindowsJobOptions): WindowsJobRunnerSession {
  if (process.platform !== "win32") throw new Error("Windows job runner is only available on Windows");
  if (!path.win32.isAbsolute(runnerPath)) throw new Error("Windows job runner path must be absolute");
  const payload = commandForRunner(options);
  const runId = randomBytes(16).toString("hex");
  const base = `\\\\.\\pipe\\terminal-toolkit-job-v1-${runId}`;
  const names = [`${base}-control`, `${base}-status`, `${base}-stdin`];
  const child = spawn(runnerPath, ["--run-id", runId, "--parent-pid", String(process.pid), "--", payload.command, ...payload.args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let control: Socket | undefined;
  let status: Socket | undefined;
  let input: Socket | undefined;
  let cancelRequested = false;
  let readySeen = false;
  let terminalSeen = false;
  let buffer = Buffer.alloc(0);
  let failProtocol: ((error: Error) => void) | undefined;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  let cancellationTimer: ReturnType<typeof setTimeout> | undefined;
  let readyResolve!: () => void;
  let readyReject!: (error: Error) => void;
  let terminalResolve!: (frame: WindowsJobTerminal) => void;
  let terminalReject!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  const terminal = new Promise<WindowsJobTerminal>((resolve, reject) => { terminalResolve = resolve; terminalReject = reject; });
  void ready.catch(() => {});
  void terminal.catch(() => {});

  const sendCancel = () => {
    if (!control || control.destroyed) return;
    control.write(JSON.stringify({ type: "cancel", version: protocolVersion }) + "\n", error => {
      if (error) control?.destroy();
    });
  };
  const abort = () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
  };
  failProtocol = error => {
    if (readyTimer !== undefined) clearTimeout(readyTimer);
    if (cancellationTimer !== undefined) clearTimeout(cancellationTimer);
    readyReject(error);
    terminalReject(error);
    abort();
  };

  child.once("error", error => failProtocol?.(new Error(`Unable to start Windows job runner: ${error.message}`)));
  child.once("close", (code, signal) => {
    if (!terminalSeen) failProtocol?.(new Error(`Windows job runner exited without verified terminal status (code=${code}, signal=${signal ?? "none"})`));
  });

  readyTimer = setTimeout(() => failProtocol?.(new Error("Windows job runner ready deadline exceeded")), startupLimitMs);
  const sockets = new Set<Socket>();
  const readySetup = (async () => {
    const deadline = Date.now() + startupLimitMs;
    try {
      const connected = await Promise.all(names.map(name => connectPipe(name, deadline, sockets)));
      [control, status, input] = connected;
      status.on("data", chunk => {
        try {
          buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
          if (buffer.length > maxStatusFrameBytes && !buffer.includes(10)) throw new Error("Windows job runner status frame too large");
          for (;;) {
            const newline = buffer.indexOf(10);
            if (newline < 0) break;
            if (newline > maxStatusFrameBytes) throw new Error("Windows job runner status frame too large");
            const line = buffer.subarray(0, newline).toString("utf8");
            buffer = buffer.subarray(newline + 1);
            const frame = object(JSON.parse(line));
            if (!readySeen) {
              if (frame.type !== "ready" || frame.version !== protocolVersion) throw new Error("Windows job runner sent invalid ready frame");
              readySeen = true;
              if (readyTimer !== undefined) clearTimeout(readyTimer);
              readyResolve();
              if (cancelRequested) sendCancel();
              if (input && !input.destroyed) {
                if (options.input === undefined) input.end();
                else input.end(Buffer.from(options.input, "utf8"));
              }
              continue;
            }
            if (frame.type === "phase" && typeof frame.command === "string" && !terminalSeen) continue;
            if (frame.type !== "terminal" || terminalSeen) throw new Error("Windows job runner sent invalid or duplicate terminal frame");
            if (!["normal_exit", "cancelled", "failed"].includes(String(frame.status)) ||
                (frame.exitCode !== undefined && !Number.isInteger(frame.exitCode)) ||
                [frame.treeEmpty, frame.directSignaled, frame.stdoutDrained, frame.stderrDrained, frame.truncated]
                  .some(value => value !== undefined && typeof value !== "boolean")) {
              throw new Error("Windows job runner terminal frame is incomplete");
            }
            terminalSeen = true;
            if (cancellationTimer !== undefined) clearTimeout(cancellationTimer);
            terminalResolve({
              type: "terminal",
              status: frame.status as WindowsJobTerminal["status"],
              exitCode: frame.exitCode === undefined ? 0 : frame.exitCode as number,
              treeEmpty: frame.treeEmpty === true,
              directSignaled: frame.directSignaled === true,
              stdoutDrained: frame.stdoutDrained === true,
              stderrDrained: frame.stderrDrained === true,
              truncated: frame.truncated === true,
              error: typeof frame.error === "string" ? frame.error : undefined,
            });
          }
        } catch (error) {
          failProtocol?.(error instanceof Error ? error : new Error(String(error)));
        }
      });
      status.on("end", () => {
        if (!terminalSeen) failProtocol?.(new Error("Windows job runner status pipe closed before terminal status"));
      });
      status.on("error", error => failProtocol?.(new Error(`Windows job runner status pipe error: ${error.message}`)));
      control.on("error", error => {
        if (!terminalSeen) failProtocol?.(new Error(`Windows job runner control pipe error: ${error.message}`));
      });
      input.on("error", () => { /* target may exit before consuming all supplied input */ });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      readyReject(failure);
      terminalReject(failure);
      for (const socket of sockets) socket.destroy();
      abort();
    }
  })();

  void readySetup;
  const cancel = () => {
    cancelRequested = true;
    if (readySeen) sendCancel();
    if (cancellationTimer === undefined) {
      cancellationTimer = setTimeout(() => failProtocol?.(new Error("Windows job runner cancellation completion deadline exceeded")), cancellationLimitMs);
    }
  };
  return { child, ready, terminal, cancel, abort };
}
