import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { waitFor } from "./helpers.mjs";

const FIVE_MB = 5 * 1024 * 1024;

test("stdin EOF shutdown drains buffered stdout before exiting", async t => {
  const child = spawn(process.execPath, ["test/fixtures/shutdown-big-output.mjs"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d.toString()));
  let exit = null;
  let spawnError = null;
  child.once("error", error => { spawnError = error; });
  child.on("exit", (code, signal) => (exit = { code, signal }));
  // A failed fixture must not leave the synthetic child keeping the runner alive.
  t.after(() => { if (exit === null) child.kill(); });

  // Keep stdout paused. POSIX READY follows the queued asynchronous 5MB
  // write. Windows READY immediately precedes the potentially synchronous
  // pipe write, which cannot finish until we drain stdout. Both paths close
  // stdin before consuming the payload and require all 5MB before exit.
  await waitFor(() => stderr.includes("READY")).catch(error => {
    throw new Error(`${error.message}; spawnError=${spawnError?.stack ?? "none"}; exit=${JSON.stringify(exit)}; stderr=${stderr.slice(-2000)}`);
  });

  // Client-style shutdown: close stdin, then read stdout until EOF.
  child.stdin.end();
  let received = 0;
  child.stdout.on("data", (d) => (received += d.length));
  let drained = false;
  child.stdout.on("end", () => { drained = true; });
  await waitFor(() => drained);
  await waitFor(() => exit !== null);

  assert.equal(exit.code, 0, `expected clean exit, got ${JSON.stringify(exit)}`);
  assert.equal(
    received,
    FIVE_MB,
    `stdout truncated: received ${received} of ${FIVE_MB} buffered bytes`
  );
});
