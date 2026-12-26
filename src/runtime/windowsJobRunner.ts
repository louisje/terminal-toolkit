import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createConnection, type Socket } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";

const protocolVersion = 1;
const startupLimitMs = 5_000;
const cancellationLimitMs = 10_000;
const maxStatusFrameBytes = 64 * 1024;
const expectedRunnerVersion = "1.0.0";
const expectedManifestSha256 = "438e461eb886fa88ce5cd65606f8cc256de9e4906e8ca8337ad2e59ad11b5c76";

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

export function isWindowsJobTerminalStatus(value: unknown): value is WindowsJobTerminal["status"] {
  return typeof value === "string" &&
    (value === "normal_exit" || value === "cancelled" || value === "failed");
}

type PackagedRunnerManifest = {
  schemaVersion: number;
  toolkitVersion: string;
  platform: string;
  arch: string;
  runnerVersion: string;
  protocolVersion: number;
  file: string;
  sha256: string;
  goVersion: string;
};

export function verifyPackagedWindowsJobRunner(manifestBytes: Buffer, packageBytes: Buffer, runnerBytes: Buffer): void {
  const manifestHash = createHash("sha256").update(manifestBytes).digest("hex");
  if (manifestHash !== expectedManifestSha256) throw new Error("Packaged Windows Job Object runner manifest SHA256 mismatch");
  let manifest: PackagedRunnerManifest;
  let packageInfo: { version?: unknown };
  try {
    manifest = JSON.parse(manifestBytes.toString("utf8")) as PackagedRunnerManifest;
    packageInfo = JSON.parse(packageBytes.toString("utf8")) as { version?: unknown };
  } catch {
    throw new Error("Packaged Windows Job Object runner metadata is invalid JSON");
  }
  if (manifest.schemaVersion !== 1 || manifest.platform !== "win32" || manifest.arch !== "x64" ||
      manifest.runnerVersion !== expectedRunnerVersion || manifest.protocolVersion !== protocolVersion ||
      manifest.toolkitVersion !== packageInfo.version || manifest.file !== "tt-job-runner.exe" ||
      !/^[a-f0-9]{64}$/.test(manifest.sha256) || typeof manifest.goVersion !== "string") {
    throw new Error("Packaged Windows Job Object runner metadata is incompatible");
  }
  const runnerHash = createHash("sha256").update(runnerBytes).digest("hex");
  if (runnerHash !== manifest.sha256) throw new Error("Packaged Windows Job Object runner binary SHA256 mismatch");
}

type RunnerAssetLayout = "source" | "output";

// Only the complete absence of the generated runner directory permits the
// tracked Git source layout. Never hide I/O errors, an incomplete dist pair,
// or a failed verification by trying a different candidate.
export function selectPackagedRunnerAssetDirectory(
  packageDirectory: string,
  moduleDirectory: string,
  layout: RunnerAssetLayout,
): string {
  const sourceAssets = path.join(packageDirectory, "native");
  if (layout === "source") return sourceAssets;
  const outputAssets = path.join(moduleDirectory, "native");
  try {
    lstatSync(path.join(outputAssets, "windows-job-runner"));
    return outputAssets;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return sourceAssets;
  }
}

export function resolvePackagedWindowsJobRunner(): string {
  if (process.platform !== "win32" || process.arch !== "x64") {
    throw new Error(`Windows Job Object runner is unavailable for ${process.platform}/${process.arch}`);
  }
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const sourceModule = path.basename(moduleDirectory) === "runtime" && path.basename(path.dirname(moduleDirectory)) === "src";
  const outputModule = path.basename(moduleDirectory) === "dist";
  if (!sourceModule && !outputModule) throw new Error("Windows Job Object runner must be resolved from the Toolkit package module");
  const packageDirectory = sourceModule ? path.resolve(moduleDirectory, "..", "..") : path.dirname(moduleDirectory);
  const assetDirectory = selectPackagedRunnerAssetDirectory(
    packageDirectory,
    moduleDirectory,
    sourceModule ? "source" : "output",
  );
  const manifestPath = path.join(assetDirectory, "windows-job-runner", "win32-x64", "runner-manifest.json");
  const runnerPath = path.join(assetDirectory, "windows-job-runner", "win32-x64", "tt-job-runner.exe");
  try {
    verifyPackagedWindowsJobRunner(
      readFileSync(manifestPath),
      readFileSync(path.join(packageDirectory, "package.json")),
      readFileSync(runnerPath),
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Packaged Windows Job Object runner")) throw error;
    throw new Error(`Packaged Windows Job Object runner files are missing or unreadable: ${error instanceof Error ? error.message : String(error)}`);
  }
  return runnerPath;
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

function connectPipe(name: string, deadline: number, sockets: Set<Socket>, signal: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (retryTimer) clearTimeout(retryTimer);
      signal.removeEventListener("abort", onAbort);
      reject(error);
    };
    const onAbort = () => fail(new Error("Windows job runner pipe connection aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) return onAbort();
    const attempt = () => {
      if (settled) return;
      if (Date.now() >= deadline) return fail(new Error("Windows job runner pipe connection deadline exceeded"));
      const socket = createConnection({ path: name, allowHalfOpen: true });
      sockets.add(socket);
      socket.once("connect", () => {
        if (settled) { socket.destroy(); return; }
        settled = true;
        signal.removeEventListener("abort", onAbort);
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

export function decodeWindowsJobStatusChunk(previous: Buffer, chunk: Buffer, terminalSeen: boolean): {
  buffer: Buffer;
  frames: Record<string, unknown>[];
  terminalSeen: boolean;
} {
  if (terminalSeen && chunk.length > 0) throw new Error("Windows job runner sent bytes after terminal frame");
  const buffer = Buffer.concat([previous, chunk]);
  if (buffer.length > maxStatusFrameBytes && !buffer.includes(10)) throw new Error("Windows job runner status frame too large");
  const frames: Record<string, unknown>[] = [];
  let next = buffer;
  let sawTerminal = terminalSeen;
  for (;;) {
    const newline = next.indexOf(10);
    if (newline < 0) break;
    if (newline > maxStatusFrameBytes) throw new Error("Windows job runner status frame too large");
    const frame = object(JSON.parse(next.subarray(0, newline).toString("utf8")));
    next = next.subarray(newline + 1);
    frames.push(frame);
    if (frame.type === "terminal") {
      sawTerminal = true;
      if (next.length !== 0) throw new Error("Windows job runner sent trailing status bytes after terminal frame");
      break;
    }
  }
  return { buffer: next, frames, terminalSeen: sawTerminal };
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
  let payloadStarted = false;
  let terminalSeen = false;
  let terminalFrame: WindowsJobTerminal | undefined;
  let failed = false;
  let buffer: Buffer = Buffer.alloc(0);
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
  const sockets = new Set<Socket>();
  const connectController = new AbortController();
  const closeSockets = () => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  };

  const sendCancel = () => {
    if (!control || control.destroyed) return;
    control.write(JSON.stringify({ type: "cancel", version: protocolVersion }) + "\n", error => {
      if (error) control?.destroy();
    });
  };
  const abort = () => {
    if (terminalSeen) return;
    connectController.abort();
    closeSockets();
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
  };
  failProtocol = error => {
    if (failed) return;
    failed = true;
    connectController.abort();
    if (readyTimer !== undefined) clearTimeout(readyTimer);
    if (cancellationTimer !== undefined) clearTimeout(cancellationTimer);
    readyReject(error);
    terminalReject(error);
    closeSockets();
    if (child.exitCode === null && child.signalCode === null) child.kill();
  };

  child.once("error", error => failProtocol?.(new Error(`Unable to start Windows job runner: ${error.message}`)));
  child.once("close", (code, signal) => {
    if (!terminalSeen) failProtocol?.(new Error(`Windows job runner exited without verified terminal status (code=${code}, signal=${signal ?? "none"})`));
  });

  readyTimer = setTimeout(() => failProtocol?.(new Error("Windows job runner ready deadline exceeded")), startupLimitMs);
  const readySetup = (async () => {
    const deadline = Date.now() + startupLimitMs;
    try {
      const connected = await Promise.all(names.map(name => connectPipe(name, deadline, sockets, connectController.signal)));
      [control, status, input] = connected;
      for (const socket of connected) socket.once("close", () => sockets.delete(socket));
      status.on("data", chunk => {
        try {
          const decoded = decodeWindowsJobStatusChunk(buffer, Buffer.from(chunk), terminalSeen);
          buffer = decoded.buffer;
          for (const frame of decoded.frames) {
            if (!readySeen) {
              if (frame.type !== "ready" || frame.version !== protocolVersion || frame.runnerVersion !== expectedRunnerVersion) throw new Error("Windows job runner sent invalid or incompatible ready frame");
              readySeen = true;
              if (cancelRequested) sendCancel();
              if (input && !input.destroyed) {
                if (options.input === undefined) input.end();
                else input.end(Buffer.from(options.input, "utf8"));
              }
              continue;
            }
            if (frame.type === "phase" && typeof frame.command === "string" && !terminalSeen) {
              if (frame.command === "process_resumed" && !payloadStarted) {
                payloadStarted = true;
                if (readyTimer !== undefined) clearTimeout(readyTimer);
                readyResolve();
              }
              continue;
            }
            if (frame.type !== "terminal" || terminalSeen) throw new Error("Windows job runner sent invalid or duplicate terminal frame");
            if (!isWindowsJobTerminalStatus(frame.status)) throw new Error("Windows job runner terminal frame is incomplete");
            const evidence = [frame.treeEmpty, frame.directSignaled, frame.stdoutDrained, frame.stderrDrained, frame.truncated];
            if (frame.status === "failed" ? typeof frame.error !== "string" || frame.error.length === 0 :
                !Number.isInteger(frame.exitCode) || evidence.some(value => typeof value !== "boolean")) {
              throw new Error("Windows job runner terminal frame is incomplete");
            }
            terminalSeen = true;
            if (readyTimer !== undefined) clearTimeout(readyTimer);
            if (!payloadStarted) {
              if (frame.status === "failed") readyReject(new Error(typeof frame.error === "string" ? frame.error : "Windows job runner failed before payload start"));
              else throw new Error("Windows job runner completed before payload start was verified");
            }
            if (buffer.length !== 0) throw new Error("Windows job runner sent trailing status bytes after terminal frame");
            terminalFrame = {
              type: "terminal",
              status: frame.status,
              exitCode: frame.exitCode === undefined ? 0 : frame.exitCode as number,
              treeEmpty: frame.treeEmpty === true,
              directSignaled: frame.directSignaled === true,
              stdoutDrained: frame.stdoutDrained === true,
              stderrDrained: frame.stderrDrained === true,
              truncated: frame.truncated === true,
              error: typeof frame.error === "string" ? frame.error : undefined,
            };
            return;
          }
        } catch (error) {
          failProtocol?.(error instanceof Error ? error : new Error(String(error)));
        }
      });
      status.on("end", () => {
        if (buffer.length !== 0) return failProtocol?.(new Error("Windows job runner status pipe ended with a partial status frame"));
        if (!terminalSeen || !terminalFrame) return failProtocol?.(new Error("Windows job runner status pipe closed before terminal status"));
        if (cancellationTimer !== undefined) clearTimeout(cancellationTimer);
        terminalResolve(terminalFrame);
        control?.end();
        input?.destroy();
        closeSockets();
      });
      status.on("error", error => failProtocol?.(new Error(`Windows job runner status pipe error: ${error.message}`)));
      control.on("error", error => {
        if (!terminalSeen) failProtocol?.(new Error(`Windows job runner control pipe error: ${error.message}`));
      });
      input.on("error", () => { /* target may exit before consuming all supplied input */ });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      failProtocol?.(failure);
    }
  })();

  void readySetup;
  const cancel = () => {
    if (failed || terminalSeen) return;
    cancelRequested = true;
    if (readySeen) sendCancel();
    if (cancellationTimer === undefined) {
      cancellationTimer = setTimeout(() => failProtocol?.(new Error("Windows job runner cancellation completion deadline exceeded")), cancellationLimitMs);
    }
  };
  return { child, ready, terminal, cancel, abort };
}
