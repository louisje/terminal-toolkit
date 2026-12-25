// src/utils/shutdown.ts
var CLEANUP_TIMEOUT_MS = 2e3;
function shutdownDiagnostic(stage, fields = {}) {
  if (process.env.NODE_ENV !== "test" || process.env.TERMINAL_TOOLKIT_SHUTDOWN_DIAGNOSTICS !== "1") return;
  const resources = {};
  for (const type of process.getActiveResourcesInfo()) resources[type] = (resources[type] ?? 0) + 1;
  console.error(`[tt-shutdown] ${JSON.stringify({ stage, pid: process.pid, resources, ...fields })}`);
}
function installStdioShutdownHandlers({ cleanup }) {
  let shuttingDown = false;
  const shutdown = (code = 0, trigger = "unknown") => {
    if (shuttingDown) {
      shutdownDiagnostic("shutdown.duplicate", { trigger });
      return;
    }
    shuttingDown = true;
    shutdownDiagnostic("shutdown.begin", { trigger, code });
    const hardExit = setTimeout(() => {
      shutdownDiagnostic("shutdown.hard-exit", { code });
      process.exit(code);
    }, CLEANUP_TIMEOUT_MS);
    hardExit.unref();
    const exitAfterStdoutDrain = () => {
      shutdownDiagnostic("stdout-drain.begin", { code });
      process.stdout.write("", () => {
        shutdownDiagnostic("stdout-drain.complete", { code });
        process.exit(code);
      });
    };
    shutdownDiagnostic("cleanup.begin");
    Promise.resolve().then(cleanup).then(() => shutdownDiagnostic("cleanup.complete")).catch((err) => {
      shutdownDiagnostic("cleanup.error");
      console.error("[terminal-toolkit] Shutdown cleanup failed:", err);
    }).finally(exitAfterStdoutDrain);
  };
  process.on("SIGINT", () => shutdown(0, "SIGINT"));
  process.on("SIGTERM", () => shutdown(0, "SIGTERM"));
  process.on("SIGHUP", () => shutdown(0, "SIGHUP"));
  process.stdin.on("end", () => shutdown(0, "stdin.end"));
  process.stdin.on("close", () => shutdown(0, "stdin.close"));
  shutdownDiagnostic("handlers.installed");
  process.on("exit", () => {
    shutdownDiagnostic("process.exit", { shuttingDown });
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      void Promise.resolve(cleanup()).catch(() => {
      });
    } catch {
    }
  });
  return { isShuttingDown: () => shuttingDown };
}
export {
  installStdioShutdownHandlers
};
