import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnNode, sleep, waitFor, callTool, findResponse, initialize } from "./helpers.mjs";
import { stdioFixtureEnv } from "./stdio-fixture-env.mjs";

function diagnosticEvents(stderr, prefix) {
  return stderr.split("\n").filter((line) => line.startsWith(prefix)).map((line) => {
    try { return JSON.parse(line.slice(prefix.length)); } catch { return { malformedDiagnostic: true }; }
  });
}

test("recording finalized at shutdown records an honest exit code and stop reason", async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "tmcp-rec-test-"));
  const state = spawnNode(["dist/index.js", "--headless"], { env: { ...stdioFixtureEnv(outDir), TERMINAL_TOOLKIT_SHUTDOWN_DIAGNOSTICS: "1" } });
  let childClose = null;
  state.child.once("close", (code, signal) => { childClose = { code, signal }; });

  try {
    await initialize(state);

    callTool(state, 2, "startRecording", { mode: "always", outputDir: outDir });
    const start = await waitFor(() => findResponse(state, 2));
    assert.ok(start.result && !start.result.isError, JSON.stringify(start));

    // Wait for the real PTY shell prompt before sending input. MCP initialize
    // and type's acknowledgement only prove that the server accepted the
    // request; neither proves that the asynchronously starting shell is ready.
    // Keep the original bounded probe count and cadence for startup plus output.
    let shellReady = false;
    let typed;
    let commandSent = false;
    let sawOutput = false;
    const outputProbes = [];
    for (let probeId = 100; probeId < 120 && !sawOutput; probeId++) {
      callTool(state, probeId, "getContent");
      const res = await waitFor(() => findResponse(state, probeId));
      const text = res?.result?.content?.map((item) => item.text).join("") ?? "";
      outputProbes.push({ id: probeId, isError: res?.result?.isError ?? false, hasPrompt: text.includes("⚡ mcp"), hasRecordedOutput: text.split(/\r?\n/).includes("recorded") });
      if (!commandSent && text.includes("⚡ mcp")) {
        shellReady = true;
        callTool(state, 3, "type", { text: "echo recorded\r" });
        typed = await waitFor(() => findResponse(state, 3));
        assert.ok(typed.result && !typed.result.isError, JSON.stringify(typed));
        commandSent = true;
      }
      sawOutput = commandSent && text.split(/\r?\n/).includes("recorded");
      if (!sawOutput) await sleep(100);
    }

    // The MCP client detaches without ever calling stopRecording.
    state.child.stdin.end();
    try {
      // close follows exit after stdout and stderr have fully drained; keep
      // the original single 10s wait bound and only inspect complete diagnostics.
      await waitFor(() => childClose !== null);
    } catch (error) {
      const shutdownStages = diagnosticEvents(state.stderr, "[tt-shutdown] ");
      const serverStages = diagnosticEvents(state.stderr, "[tt-server-shutdown] ");
      const ptyStages = diagnosticEvents(state.stderr, "[tt-pty-shutdown] ");
      console.error(`[recording-shutdown-exit-timeout] ${JSON.stringify({ childPid: state.child.pid, stdinEnded: state.child.stdin.writableEnded, childExit: state.exit, childClose, shutdownStages, serverStages, ptyStages, stderrHasCleanupError: state.stderr.includes("Shutdown cleanup failed") })}`);
      throw error;
    }
    assert.ok(state.exit, "child close requires a preceding exit event");
    assert.equal(childClose.code, state.exit.code);
    assert.equal(childClose.signal, state.exit.signal);
    assert.equal(childClose.code, 0, `expected clean close, got ${JSON.stringify(childClose)}`);

    const metaFile = await waitFor(() =>
      fs.readdirSync(outDir).find((f) => f.endsWith(".meta.json"))
    );
    const meta = JSON.parse(fs.readFileSync(path.join(outDir, metaFile), "utf8"));

    // The shell never exited — metadata must not claim a clean exit.
    assert.equal(meta.exitCode, null, `exitCode should be null, got ${meta.exitCode}`);
    assert.equal(
      meta.stopReason,
      "server_shutdown",
      `stopReason should be server_shutdown, got ${meta.stopReason}`
    );
    assert.ok(meta.bytesWritten > 0, "recording should have captured terminal output");
    const shutdownStages = diagnosticEvents(state.stderr, "[tt-shutdown] ");
    const serverStages = diagnosticEvents(state.stderr, "[tt-server-shutdown] ");
    const ptyStages = diagnosticEvents(state.stderr, "[tt-pty-shutdown] ");
    const diagnostic = { startOk: Boolean(start.result && !start.result.isError), shellReady, typedOk: Boolean(typed?.result && !typed.result.isError), commandSent, sawOutput, outputProbes, exit: state.exit, childClose, metadata: { exitCode: meta.exitCode, stopReason: meta.stopReason, bytesWritten: meta.bytesWritten }, shutdownStages, serverStages, ptyStages };
    console.log(`[recording-shutdown-diagnostic] ${JSON.stringify(diagnostic)}`);
    assert.ok(shellReady && typed?.result && commandSent && sawOutput, `terminal shell readiness and output should be observed before shutdown; ${JSON.stringify(diagnostic)}`);
    assert.ok(ptyStages.some((event) => event.stage === "pty.exit"), `owned PTY must report exit before server exits; ${JSON.stringify(diagnostic)}`);
    assert.ok(serverStages.some((event) => event.stage === "recordings.finalize.complete"), `recording finalization must complete before server exits; ${JSON.stringify(diagnostic)}`);
    assert.ok(serverStages.some((event) => event.stage === "cleanup.complete"), `server cleanup must complete before process exit; ${JSON.stringify(diagnostic)}`);
    assert.ok(shutdownStages.some((event) => event.stage === "stdout-drain.complete"), `stdout drain must complete before process exit; ${JSON.stringify(diagnostic)}`);
    assert.equal(state.stderr.includes("Shutdown cleanup failed"), false, "shutdown cleanup must not report an error");
  } finally {
    if (state.exit === null) state.child.kill("SIGKILL");
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
