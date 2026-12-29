import { spawn } from "node:child_process";
import { join } from "node:path";

// Opt-in, metadata-only lifecycle diagnostics. Never include command lines,
// request bodies, credentials or output. Disabled for normal invocations.
export function runtimeDiagnostic(event: string, fields: Record<string, string | number | boolean | null | undefined>, always = false): void {
  if (!always && process.env.TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS !== "1") return;
  try { process.stderr.write("[tt-runtime-diagnostic] " + JSON.stringify({ event, at: Date.now(), ...fields }) + "\n"); }
  catch { /* diagnostics must not change lifecycle semantics */ }
}

export function killProcessTree(pid: number, onResult?: (succeeded: boolean) => void): void {
  if (process.platform === "win32") {
    const killer = spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"),
      ["/F", "/T", "/PID", String(pid)], { stdio: "ignore", detached: true, windowsHide: true });
    runtimeDiagnostic("taskkill.requested", { pid });
    killer.once("spawn", () => runtimeDiagnostic("taskkill.spawn", { pid, killerPid: killer.pid }));
    let reported = false;
    const report = (succeeded: boolean) => {
      if (reported) return;
      reported = true;
      onResult?.(succeeded);
    };
    killer.once("error", error => {
      runtimeDiagnostic("taskkill.error", { pid, code: (error as NodeJS.ErrnoException).code });
      report(false);
    });
    killer.once("close", (code, signal) => {
      runtimeDiagnostic("taskkill.close", { pid, code, signal });
      report(code === 0);
    });
    killer.unref();
  } else {
    try { process.kill(-pid, "SIGKILL"); }
    catch { try { process.kill(pid, "SIGKILL"); } catch { /* already exited */ } }
  }
}
