import { test } from "node:test";
import assert from "node:assert/strict";
import { TerminalManager } from "../src/terminal/manager.ts";

test("disposeAsync runs sandbox cleanup even when an owned PTY exit wait fails", async () => {
  const events = [];
  const sandboxController = {
    async cleanup() {
      events.push("sandbox.cleanup");
    },
  };
  const manager = new TerminalManager({ sandboxController });
  manager.sessions.set("synthetic", {
    session: {
      dispose() {
        events.push("pty.dispose");
      },
      async waitForExit() {
        events.push("pty.wait");
        throw new Error("synthetic PTY exit timeout");
      },
    },
    metadata: {},
    lastActivity: Date.now(),
    isDefault: false,
  });

  await assert.rejects(manager.disposeAsync(), /synthetic PTY exit timeout/);
  assert.deepEqual(events, ["pty.dispose", "pty.wait", "sandbox.cleanup"]);
});
