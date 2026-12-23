import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecutionManager } from "../../src/runtime/manager.ts";
import { ExecutionNotificationPublisher, EXECUTION_NOTIFICATION_METHOD } from "../../src/runtime/executionNotifications.ts";

const write = (value: unknown) => new Promise<void>((resolve, reject) => {
  process.stdout.write(JSON.stringify(value) + "\n", error => error ? reject(error) : resolve());
});
const root = await mkdtemp(join(tmpdir(), "tt-m6-interop-"));
const manager = new ExecutionManager(root);
let sent = 0;
let settled!: () => void;
const delivered = new Promise<void>(resolve => { settled = resolve; });
const publisher = new ExecutionNotificationPublisher(9, async notice => {
  await write({ jsonrpc: "2.0", method: EXECUTION_NOTIFICATION_METHOD, params: notice });
  if (++sent === 3) settled();
});
try {
  for (const [conversation, code, cancel] of [
    ["chat-a", "process.stdout.write('complete')", false],
    ["chat-b", "process.exitCode=3", false],
    ["chat-a", "setInterval(()=>{},1000)", true],
  ] as const) {
    const e = await manager.start({ tool: "execute", command: process.execPath,
      args: ["-e", code], cwd: process.cwd() }, undefined, { publisher, conversation });
    await write({ fixtureBind: e.info.executionId, conversation });
    await e.ready; e.detach(); if (cancel) e.cancel(); await e.done;
  }
  await delivered;
} finally {
  publisher.close(); await manager.shutdown(); await rm(root, { recursive: true, force: true });
}
