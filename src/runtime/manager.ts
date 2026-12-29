import { executionLoggingScope } from "./executionLogging.js";
import type { LocalExecutionBinding, TerminalExecutionStatus } from "./executionNotifications.js";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { killProcessTree, runtimeDiagnostic } from "./processTree.js";
import { isWindowsJobTerminalStatus, resolvePackagedWindowsJobRunner, spawnWindowsJobRunner, type WindowsJobRunnerSession, type WindowsJobTerminal } from "./windowsJobRunner.js";
import { markInstance, reclaimStaleInstances } from "./retention.js";
import { ExecutionOutput, DEFAULT_OUTPUT_LIMIT } from "./output.js";
import { homedir } from "node:os";
import { join } from "node:path";

export type ExecutionStatus = "starting" | "running" | "completed" | "failed" | "cancelling" | "cancelled";
export interface ExecutionInfo {
  executionId: string;
  tool: "execute";
  status: ExecutionStatus;
  background: boolean;
  pid?: number;
  startedAt: number;
  detachedAt?: number;
  finishedAt?: number;
  exitCode?: number | null;
  signal?: NodeJS.Signals | null;
  stdoutSize: number;
  stderrSize: number;
  error?: string;
  warning?: string;
  completionVerified?: boolean;
  runnerOutputIncomplete?: boolean;
  outputTruncated?: boolean;
  lastOutputAt?: number;
}
export interface ExecutionOptions {
  tool: ExecutionInfo["tool"];
  command: string;
  args?: string[];
  shell?: string;
  cwd: string;
  input?: string;
}
export interface Execution {
  info: ExecutionInfo;
  directory: string;
  ready: Promise<void>;
  done: Promise<void>;
  cancel(): void;
  detach(): void;
}



export interface WindowsRunnerCompletionDiagnostic extends Record<string, string | number | boolean | null> {
  runnerProcessExitCode: number | null;
  runnerProcessSignal: NodeJS.Signals | null;
  terminalStatus: WindowsJobTerminal["status"] | "unknown";
  terminalComplete: boolean;
  treeEmpty: boolean;
  directSignaled: boolean;
  stdoutDrained: boolean;
  stderrDrained: boolean;
  truncated: boolean;
}

export function inspectWindowsRunnerCompletion(
  code: number | null,
  signal: NodeJS.Signals | null,
  terminal: WindowsJobTerminal | undefined,
): { verified: boolean; protocolConsistent: boolean; diagnostic: WindowsRunnerCompletionDiagnostic } {
  const diagnostic: WindowsRunnerCompletionDiagnostic = {
    runnerProcessExitCode: code,
    runnerProcessSignal: signal,
    terminalStatus: terminal && isWindowsJobTerminalStatus(terminal.status) ? terminal.status : "unknown",
    terminalComplete: terminal !== undefined,
    treeEmpty: terminal?.treeEmpty === true,
    directSignaled: terminal?.directSignaled === true,
    stdoutDrained: terminal?.stdoutDrained === true,
    stderrDrained: terminal?.stderrDrained === true,
    truncated: terminal?.truncated === true,
  };
  const terminalStatus = terminal && isWindowsJobTerminalStatus(terminal.status) ? terminal.status : "unknown";
  const normalOrCancelled = terminalStatus === "normal_exit" || terminalStatus === "cancelled";
  const protocolConsistent = terminal !== undefined && (
    normalOrCancelled ? code === 0 && signal === null :
    terminalStatus === "failed" && code === 125 && signal === null
  );
  const verified = protocolConsistent && normalOrCancelled && diagnostic.treeEmpty &&
    diagnostic.directSignaled && diagnostic.stdoutDrained && diagnostic.stderrDrained && !diagnostic.truncated;
  return { verified, protocolConsistent, diagnostic };
}

export function applyWindowsRunnerCompletion(info: ExecutionInfo, code: number | null, signal: NodeJS.Signals | null, terminal: WindowsJobTerminal): void {
  const completion = inspectWindowsRunnerCompletion(code, signal, terminal);
  info.completionVerified = completion.verified;
  if (!completion.verified) {
    runtimeDiagnostic("execution.windowsRunner.terminalRejected", { executionId: info.executionId, ...completion.diagnostic }, true);
    if (!completion.protocolConsistent) throw new Error("Windows job runner terminal exit did not match protocol");
    info.warning = "Windows job runner terminal status lacked verified process-tree and output completion";
    if (terminal.truncated || !terminal.stdoutDrained || !terminal.stderrDrained) info.runnerOutputIncomplete = true;
  }
}

// Internal foundation only; public routing, quotas and retention follow in later phases.
export class ExecutionManager {
  private readonly entries = new Map<string, Execution>();
  private directory?: Promise<string>;
  private starting = 0;
  private closing = false;
  private reserved = 0;
  private readonly reservations = new Map<string, number>();
  private readonly removals = new Map<string, Promise<void>>();
  private sweepTimer?: ReturnType<typeof setInterval>;
  private sweeping?: Promise<void>;
  private shutdownPromise?: Promise<void>;
  constructor(private readonly root = join(homedir(), ".local", "state", "terminal-toolkit", "executions"), private readonly outputLimit = DEFAULT_OUTPUT_LIMIT, private readonly totalLimit = 1024 * 1024 * 1024, private readonly concurrency = 16, private readonly testWindowsJobRunnerPath?: string) {}

  private instanceDirectory(): Promise<string> {
    return this.directory ??= (async () => {
      await mkdir(this.root, { recursive: true, mode: 0o700 });
      await reclaimStaleInstances(this.root);
      const directory = await mkdtemp(join(this.root, "instance-"));
      try { await markInstance(directory); }
      catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
      return directory;
    })();
  }

  get(id: string): Execution | undefined { return this.entries.get(id); }
  list(): Execution[] { return [...this.entries.values()]; }

  async start(options: ExecutionOptions, signal?: AbortSignal, binding?: LocalExecutionBinding): Promise<Execution> {
    signal?.throwIfAborted();
    if (this.closing) throw new Error("Execution manager is shutting down");
    if (this.starting + this.list().filter(e => e.info.finishedAt === undefined).length >= this.concurrency) throw new Error("Concurrent execution limit reached");
    const id = randomUUID();
    const log = executionLoggingScope.getStore();
    const publish = binding?.publisher.bind(binding.conversation, id);
    this.starting++;
    let directory: string;
    try {
      await this.sweep();
      directory = join(await this.instanceDirectory(), id);
      await mkdir(directory, { mode: 0o700 });
      if (this.closing) { await rm(directory, { recursive: true, force: true }); throw new Error("Execution manager is shutting down"); }
    } finally { this.starting--; }
    this.sweepTimer ??= setInterval(() => { void this.sweep().catch(() => {}); }, 60_000).unref();
    let child: ChildProcess | undefined;
    let windowsRunner: WindowsJobRunnerSession | undefined;
    let runnerTerminal: WindowsJobTerminal | undefined;
    let finishing = false;
    let observedExit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let taskkillConfirmed: boolean | undefined;
    let cancelClosureUnconfirmed = false;
    let cancelDrainTimer: ReturnType<typeof setTimeout> | undefined;
    let forcedDrain = false;
    let output: ExecutionOutput | undefined;
    let collectors: Promise<void>[] = [];
    const info: ExecutionInfo = { executionId: id, tool: options.tool, status: "starting", background: false,
      startedAt: Date.now(), stdoutSize: 0, stderrSize: 0 };
    const emit = () => { try { log?.({ executionId: id, status: info.status, background: info.background, exitCode: info.exitCode, timestamp: Date.now() }); } catch { /* Diagnostics cannot affect execution. */ } };
    const transition = (status: ExecutionStatus) => { if (info.status !== status) { info.status = status; emit(); } };
    let readyResolve!: () => void;
    let readyReject!: (error: Error) => void;
    let doneResolve!: () => void;
    const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    // Consumers may await done instead of ready.
    void ready.catch(() => {});
    const done = new Promise<void>(resolve => { doneResolve = resolve; });
    let notified = false;
    const notify = () => {
      if (!publish || notified || !info.background || info.finishedAt === undefined) return;
      const status = info.status as TerminalExecutionStatus;
      if (status !== "completed" && status !== "failed" && status !== "cancelled") return;
      notified = true;
      publish(status);
    };
    // Windows can report a successful tree kill and direct child exit while
    // Node never receives EOF on inherited pipe handles. Give collectors a
    // short drain window, then explicitly close only this cancelled execution's
    // local streams. Never do this for a running or normally exiting child.
    // Missing EOF cannot establish descendant ownership, even when taskkill
    // reports success. Finish this forced-drain path as failed and truncated.
    const scheduleCancelledDrain = () => {
      if (process.platform !== "win32" || windowsRunner || !observedExit || finishing ||
          info.status !== "cancelling" || cancelDrainTimer) return;
      cancelDrainTimer = setTimeout(() => {
        cancelDrainTimer = undefined;
        if (finishing || !observedExit || info.status !== "cancelling") return;
        forcedDrain = true;
        cancelClosureUnconfirmed = true;
        if (output) output.truncated = true;
        info.error ??= taskkillConfirmed === true
          ? "Cancelled execution exited and taskkill reported success, but pipe EOF and descendant termination were not confirmed; capture closed"
          : "Cancelled execution exited without confirmed process-tree termination or pipe EOF; capture closed";
        runtimeDiagnostic("execution.cancelledDrain.forceClose", { executionId: id, pid: info.pid, taskkillResult: taskkillConfirmed === undefined ? "unknown" : taskkillConfirmed ? "success" : "nonzero" });
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        void finish(observedExit.code, observedExit.signal);
      }, 750);
    };
    const requestTreeTermination = () => {
      if (windowsRunner) { windowsRunner.cancel(); return; }
      if (!child?.pid || observedExit) return;
      killProcessTree(child.pid, succeeded => {
        taskkillConfirmed = succeeded;
        scheduleCancelledDrain();
      });
    };
    const execution: Execution = { info, directory, ready, done, cancel: () => {
      if (finishing || info.finishedAt !== undefined || info.status === "cancelling") return;
      transition("cancelling");
      runtimeDiagnostic("execution.cancel", { executionId: id, pid: child?.pid });
      requestTreeTermination();
      scheduleCancelledDrain();
    }, detach: () => {
      signal?.throwIfAborted();
      if (info.status === "cancelling") throw new Error("Execution cancelled");
      const wasBackground = info.background;
      info.background = true;
      info.detachedAt ??= Date.now();
      if (!wasBackground) emit();
      signal?.removeEventListener("abort", onAbort);
      notify();
    }};
    this.entries.set(id, execution);
    emit();
    const onAbort = () => execution.cancel();
    signal?.addEventListener("abort", onAbort, { once: true });
    const finish = async (code: number | null, exitSignal: NodeJS.Signals | null, error?: Error) => {
      if (finishing || info.finishedAt !== undefined) return;
      finishing = true;
      if (cancelDrainTimer !== undefined) clearTimeout(cancelDrainTimer);
      cancelDrainTimer = undefined;
      let finalCode = code;
      let finalSignal = exitSignal;
      let runnerCancelled = false;
      if (windowsRunner) {
        try {
          const terminal = await windowsRunner.terminal;
          runnerTerminal = terminal;
          if (terminal.status === "normal_exit" || terminal.status === "cancelled") {
            applyWindowsRunnerCompletion(info, code, exitSignal, terminal);
            if (terminal.status === "cancelled") {
              if (info.status !== "cancelling") throw new Error("Windows job runner reported unsolicited cancellation");
              runnerCancelled = true;
            }
            finalCode = terminal.exitCode;
            finalSignal = null;
          } else {
            if (!inspectWindowsRunnerCompletion(code, exitSignal, terminal).protocolConsistent) {
              runtimeDiagnostic("execution.windowsRunner.terminalRejected",
                { executionId: id, ...inspectWindowsRunnerCompletion(code, exitSignal, terminal).diagnostic }, true);
              throw new Error("Windows job runner failure exit did not match protocol");
            }
            info.error ??= terminal.error ?? "Windows job runner reported unverified failure";
            if (terminal.truncated || !terminal.stdoutDrained || !terminal.stderrDrained) output!.truncated = true;
            finalCode = terminal.exitCode;
            finalSignal = null;
          }
        } catch (failure) {
          if (runnerTerminal === undefined) {
            runtimeDiagnostic("execution.windowsRunner.terminalRejected",
              { executionId: id, ...inspectWindowsRunnerCompletion(code, exitSignal, undefined).diagnostic }, true);
          }
          info.error ??= failure instanceof Error ? failure.message : String(failure);
          output!.truncated = true;
        }
      }
      info.exitCode = finalCode;
      info.signal = finalSignal;
      if (error) info.error = error.message;
      runtimeDiagnostic("execution.finish.start", { executionId: id, pid: info.pid, code: finalCode, signal: finalSignal });
      await Promise.all(collectors);
      runtimeDiagnostic("execution.collectors.settled", { executionId: id, pid: info.pid });
      if (output) {
        try { await output.close(); } catch (failure) { info.error ??= String(failure); }
        info.stdoutSize = output.sizes.stdout;
        info.stderrSize = output.sizes.stderr;
        info.outputTruncated = output.truncated;
        info.lastOutputAt = output.lastOutputAt;
      }
      const cancelled = windowsRunner ? runnerCancelled : info.status === "cancelling";
      info.status = cancelled ? (cancelClosureUnconfirmed ? "failed" : "cancelled") : error || info.error || finalCode !== 0 ? "failed" : "completed";
      info.finishedAt = Date.now();
      emit();
      runtimeDiagnostic("execution.finished", { executionId: id, pid: info.pid, status: info.status });
      signal?.removeEventListener("abort", onAbort);
      doneResolve();
      notify(); // Output collectors and file close have already settled.
    };
    try {
      output = await ExecutionOutput.create(directory, this.outputLimit, bytes => {
        const count = Math.min(bytes, Math.max(0, this.totalLimit - this.reserved));
        this.reserved += count;
        this.reservations.set(id, (this.reservations.get(id) ?? 0) + count);
        return count;
      }, () => {
        if (!output) return;
        info.stdoutSize = output.sizes.stdout;
        info.stderrSize = output.sizes.stderr;
        info.outputTruncated = output.truncated;
        info.lastOutputAt = output.lastOutputAt;
      });
      if (this.closing) throw new Error("Execution manager is shutting down");
      signal?.throwIfAborted();
      if (process.platform === "win32") {
        let runnerPath: string;
        if (this.testWindowsJobRunnerPath !== undefined) {
          if (process.env.NODE_ENV !== "test") throw new Error("Windows Job Object runner test override requires NODE_ENV=test");
          runnerPath = this.testWindowsJobRunnerPath;
        } else {
          runnerPath = resolvePackagedWindowsJobRunner();
        }
        runtimeDiagnostic("execution.backend.selected", { executionId: id, backend: "windows-go-job-object", testOverride: this.testWindowsJobRunnerPath ? 1 : 0 });
        windowsRunner = spawnWindowsJobRunner(runnerPath, {
          command: options.command, args: options.args, shell: options.shell, cwd: options.cwd, input: options.input,
          env: process.env,
        });
        child = windowsRunner.child;
        void windowsRunner.ready.then(() => {
          if (info.status === "starting") transition("running");
          readyResolve();
        }, failure => {
          info.error ??= failure.message;
          readyReject(failure);
          windowsRunner?.abort();
        });
      } else {
        child = spawn(options.command, options.args ?? [], { cwd: options.cwd, shell: options.shell,
          detached: true, windowsHide: true,
          stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
      }
      const capture = (name: "stdout" | "stderr", stream: NonNullable<ChildProcess["stdout"]>) =>
        output!.collect(name, stream).catch(error => {
          if (forcedDrain && info.status === "cancelling") return;
          info.error ??= String(error);
          if (child?.pid && !observedExit) {
            if (windowsRunner) { transition("cancelling"); windowsRunner.cancel(); }
            else killProcessTree(child.pid);
          }
        }).finally(() => runtimeDiagnostic("execution.collector.done", { executionId: id, pid: info.pid, stream: name }));
      collectors = [capture("stdout", child.stdout!), capture("stderr", child.stderr!)];
      child.once("spawn", () => {
        info.pid = child?.pid;
        if (windowsRunner) {
          if (info.status === "cancelling") windowsRunner.cancel();
        } else {
          if (info.status !== "cancelling") transition("running");
          else requestTreeTermination();
          readyResolve();
        }
      });
      child.once("error", error => { info.error = error.message; readyReject(error); });
      child.once("exit", (code, exitSignal) => {
        observedExit = { code, signal: exitSignal };
        runtimeDiagnostic("execution.child.exit", { executionId: id, pid: info.pid, code, signal: exitSignal });
        scheduleCancelledDrain();
      });
      child.once("close", (code, exitSignal) => { void finish(code, exitSignal); });
      child.stdin?.on("error", () => { /* child may exit before consuming input */ });
      if (!windowsRunner && options.input !== undefined) child.stdin?.end(options.input);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      readyReject(failure);
      await finish(null, null, failure);
    }
    return execution;
  }

  async remove(id: string): Promise<void> {
    const pending = this.removals.get(id);
    if (pending) return pending;
    const execution = this.entries.get(id);
    if (!execution) throw new Error("Unknown execution");
    if (execution.info.finishedAt === undefined) throw new Error("Execution is still active");
    const removal = (async () => {
      await rm(execution.directory, { recursive: true, force: true });
      if (this.entries.delete(id)) {
        this.reserved -= this.reservations.get(id) ?? 0;
        this.reservations.delete(id);
      }
    })().finally(() => this.removals.delete(id));
    this.removals.set(id, removal);
    return removal;
  }

  sweep(): Promise<void> {
    if (this.sweeping) return this.sweeping;
    this.sweeping = (async () => {
      const completed = this.list().filter(e => e.info.background && e.info.finishedAt !== undefined)
        .sort((a,b) => a.info.finishedAt! - b.info.finishedAt!);
      for (let i = 0; i < completed.length; i++) {
        const e = completed[i];
        if (Date.now() - e.info.finishedAt! > 86_400_000 || completed.length - i > 100 || this.reserved + this.outputLimit > this.totalLimit)
          await this.remove(e.info.executionId).catch(() => {});
      }
    })().finally(() => { this.sweeping = undefined; });
    return this.sweeping;
  }

  cancelAll(): void {
    this.closing = true;
    for (const e of this.list()) e.cancel();
  }

  shutdown(): Promise<void> {
    return this.shutdownPromise ??= (async () => {
      this.cancelAll();
      if (this.sweepTimer) clearInterval(this.sweepTimer);
      while (this.starting) await new Promise(resolve => setTimeout(resolve, 10));
      await Promise.all(this.list().map(e => e.done));
      await this.sweeping;
      await Promise.allSettled(this.removals.values());
      if (this.directory) await rm(await this.directory, { recursive: true, force: true });
      this.entries.clear();
      this.reservations.clear();
      this.reserved = 0;
    })();
  }
}
