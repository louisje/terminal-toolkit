// MCP wire fixture for a real SDK client session. This is not a production
// server. Its control tools establish deterministic local test barriers.
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExecutionManager } from "../../src/runtime/manager.ts";
import { ExecutionNotificationPublisher, EXECUTION_NOTIFICATION_METHOD } from "../../src/runtime/executionNotifications.ts";
const generation = Number(process.argv[2]);
const root = await mkdtemp(join(tmpdir(), "tt-m6-session-"));
const manager = new ExecutionManager(root);
const suppressed = new Set<string>();
const write = (frame: unknown) => new Promise<void>((resolve, reject) => {
  process.stdout.write(JSON.stringify(frame) + "\n", error => error ? reject(error) : resolve());
});
const publisher = new ExecutionNotificationPublisher(generation, async n => {
  if (!suppressed.has(n.execution)) await write({ jsonrpc: "2.0", method: EXECUTION_NOTIFICATION_METHOD, params: n });
});
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
try {
  for await (const line of lines) {
    const req = JSON.parse(line);
    if (req.id === undefined) continue;
    const reply = (result: unknown) => write({ jsonrpc: "2.0", id: req.id, result });
    const content = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
    if (req.method === "initialize") {
      await reply({ protocolVersion: req.params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "m6-local-fixture", version: "1" } });
    } else if (req.method === "tools/call") {
      const { name, arguments: args } = req.params;
      if (name === "fixtureStart") {
        if (args.conversation !== "chat-a" && args.conversation !== "chat-b") throw new Error("invalid fixture chat");
        const e = await manager.start({ tool: "execute", command: process.execPath,
          args: ["-e", args.cancel ? "setInterval(()=>{},1000)" : "process.stdout.write('done')"],
          cwd: process.cwd() }, undefined, { publisher, conversation: args.conversation });
        await reply(content({ executionId: e.info.executionId }));
      } else if (name === "fixtureArm") {
        const e = manager.get(args.executionId);
        if (!e) throw new Error("unknown execution");
        if (args.drop) suppressed.add(args.executionId);
        await reply(content({ armed: true }));
        e.detach();
        if (args.cancel) e.cancel();
      } else if (name === "getExecution") {
        const e = manager.get(args.executionId);
        if (!e) throw new Error("unknown execution");
        await e.done;
        await reply(content({ executionId: e.info.executionId, status: e.info.status }));
      } else await write({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "unknown tool" } });
    } else await write({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "unknown method" } });
  }
} finally {
  publisher.close(); await manager.shutdown(); await rm(root, { recursive: true, force: true });
}
