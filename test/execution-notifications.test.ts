import { attachLocalExecutionNotifications } from "../src/runtime/mcpExecutionNotifications.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { ExecutionNotificationPublisher } from "../src/runtime/executionNotifications.ts";
import { ExecutionManager } from "../src/runtime/manager.ts";

test("background terminal notices follow output finalization and preserve binding", async t => {
  const root = await mkdtemp(join(tmpdir(), "tt-notice-"));
  const manager = new ExecutionManager(root);
  const notices: string[] = [];
  let receive!: () => void;
  const delivered = new Promise<void>(resolve => { receive = resolve; });
  const publisher = new ExecutionNotificationPublisher(1, async n => {
    notices.push(n.conversation);
    receive();
  });
  t.after(async () => { publisher.close(); await manager.shutdown(); await rm(root, { recursive: true, force: true }); });
  const e = await manager.start({ tool: "execute", command: process.execPath,
    args: ["-e", "process.stdout.write('ready')"], cwd: process.cwd() }, undefined, { publisher, conversation: "chat-a" });
  e.detach(); await e.done; await delivered;
  assert.equal(e.info.status, "completed");
  assert.ok(e.info.finishedAt);
  assert.equal(await readFile(join(e.directory, "stdout"), "utf8"), "ready");
  assert.deepEqual(notices, ["chat-a"]);
  e.detach(); await tick();
  assert.deepEqual(notices, ["chat-a"]);
});

test("cancelled background execution reports only after done", async t => {
  const root = await mkdtemp(join(tmpdir(), "tt-cancel-notice-"));
  const manager = new ExecutionManager(root);
  const notices: string[] = [];
  const publisher = new ExecutionNotificationPublisher(4, async n => { notices.push(n.status); });
  t.after(async () => { publisher.close(); await manager.shutdown(); await rm(root, { recursive: true, force: true }); });
  const e = await manager.start({ tool: "execute", command: process.execPath,
    args: ["-e", "setInterval(()=>{},1000)"], cwd: process.cwd() }, undefined, { publisher, conversation: "chat-b" });
  await e.ready; e.detach(); e.cancel(); await e.done; await tick();
  assert.deepEqual(notices, ["cancelled"]);
});

test("bounded sender, failure, disconnect and duplicate fencing", async () => {
  let reject!: (e: Error) => void;
  let calls = 0;
  const p = new ExecutionNotificationPublisher(2, () => {
    calls++; return new Promise<void>((_, r) => { reject = r; });
  });
  const once = p.bind("chat", "exec-0");
  assert.equal(once("completed"), true);
  assert.equal(once("completed"), false);
  await tick();
  for (let i = 1; i < 64; i++) assert.equal(p.bind("chat", "exec-" + i)("completed"), true);
  assert.equal(p.bind("chat", "overflow")("completed"), false);
  assert.equal(p.snapshot().dropped, 1);
  p.close(); reject(new Error("disconnected")); await tick();
  assert.equal(calls, 1);
  assert.equal(p.snapshot().failed, 1);
  assert.equal(p.snapshot().queued, 0);
  assert.throws(() => p.bind("chat", "new"));
});

test("foreground executions do not publish and late detach publishes once", async t => {
  const root = await mkdtemp(join(tmpdir(), "tt-late-notice-"));
  const manager = new ExecutionManager(root);
  let count = 0;
  const p = new ExecutionNotificationPublisher(3, async () => { count++; });
  t.after(async () => { p.close(); await manager.shutdown(); await rm(root, { recursive: true, force: true }); });
  const e = await manager.start({ tool: "execute", command: process.execPath,
    args: ["-e", ""], cwd: process.cwd() }, undefined, { publisher: p, conversation: "chat" });
  await e.done; await tick(); assert.equal(count, 0);
  e.detach(); await tick(); assert.equal(count, 1);
});

test("local MCP adapter sends the expected frame and fences on close", async () => {
  const frames: unknown[] = [];
  let previousClosed = false;
  const server = {
    onclose: () => { previousClosed = true; },
    notification: async (frame: unknown) => { frames.push(frame); },
  };
  const publisher = attachLocalExecutionNotifications(server as unknown as Parameters<typeof attachLocalExecutionNotifications>[0], 17);
  const send = publisher.bind("chat", "execution");
  assert.equal(send("completed"), true);
  await tick();
  assert.deepEqual(frames, [{ method: "notifications/terminal-toolkit/execution",
    params: { conversation: "chat", execution: "execution", generation: 17, status: "completed" } }]);
  const late = publisher.bind("chat", "late");
  server.onclose();
  assert.equal(previousClosed, true);
  assert.equal(late("cancelled"), false);
});

test("failed delivery does not block later notices; close drops queued work", async () => {
  let reject!: (error: Error) => void;
  let finish!: () => void;
  const delivered = new Promise<void>(resolve => { finish = resolve; });
  const seen: string[] = [];
  const p = new ExecutionNotificationPublisher(21, async n => {
    seen.push(n.execution);
    if (n.execution === "first") await new Promise<void>((_, r) => { reject = r; });
    if (n.execution === "second") finish();
  });
  p.bind("chat", "first")("failed");
  p.bind("chat", "second")("completed");
  await tick(); reject(new Error("transport failed"));
  await delivered; await tick();
  assert.deepEqual(seen, ["first", "second"]);
  assert.equal(p.snapshot().failed, 1);
  p.bind("chat", "discard")("completed");
  p.close(); await tick();
  assert.deepEqual(seen, ["first", "second"]);
  assert.equal(p.bind instanceof Function, true);
  assert.throws(() => p.bind("chat", "late"));
});
