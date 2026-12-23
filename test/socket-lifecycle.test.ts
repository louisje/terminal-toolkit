import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { socketStatus } from "../src/utils/socketStatus.ts";

test("MCP owner, duplicate rejection, EOF, crash and manual recovery", {
  skip: process.platform !== "linux", timeout: 60000,
}, async (t) => {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "owner-"));
  const socket = path.join(dir, "test.sock");
  assert.equal(fs.realpathSync(dir), dir);
  assert.equal(path.dirname(socket), dir);
  const options = { cwd: dir, env: {
    HOME: dir, USERPROFILE: dir, TMPDIR: dir, XDG_CONFIG_HOME: dir, XDG_CACHE_HOME: dir,
    XDG_RUNTIME_DIR: dir, PATH: process.env.PATH, TERMINAL_TOOLKIT_SOCKET: socket,
  }};
  const args = ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("../src/index.ts", import.meta.url))];
  const start = [...args, "--mcp", "--require-new", "--socket", socket];
  const owner = () => {
    const child = spawn(process.execPath, start, options);
    const done = once(child, "exit");
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await done;
    });
    return { child, done };
  };
  const ready = async (instance: ReturnType<typeof owner>) => {
    for (let i = 0; i < 150; i++) {
      if ((await socketStatus(socket)).code === 0) return;
      assert.equal(instance.child.exitCode, null);
      await wait(100);
    }
    assert.fail("socket did not become ready");
  };
  const cli = (flags: string[]) => spawnSync(process.execPath, flags, { ...options, timeout: 12000, encoding: "utf8" });
  assert.equal((await socketStatus(socket)).code, 1);
  fs.writeFileSync(socket, "preserve");
  assert.equal((await socketStatus(socket)).code, 2);
  assert.equal(fs.readFileSync(socket, "utf8"), "preserve");
  fs.unlinkSync(socket);
  const first = owner();
  await ready(first);
  const inode = fs.statSync(socket).ino;
  const probe = cli([...args, "status", "--socket", socket]);
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /responding/);
  const duplicate = cli(start);
  assert.equal(duplicate.status, 1, duplicate.stderr);
  assert.match(duplicate.stderr, /already active/);
  assert.equal(fs.statSync(socket).ino, inode);
  assert.equal((await socketStatus(socket)).code, 0);
  t.diagnostic("hello OK, duplicate rejected, original listener unchanged");
  first.child.stdin.end();
  assert.equal((await first.done)[0], 0);
  assert.equal(fs.existsSync(socket), false);
  const second = owner();
  await ready(second);
  second.child.kill("SIGKILL");
  assert.equal((await second.done)[1], "SIGKILL");
  assert.equal((await socketStatus(socket)).code, 1);
  const recovered = owner();
  await ready(recovered);
  recovered.child.stdin.end();
  assert.equal((await recovered.done)[0], 0);
  assert.equal(fs.existsSync(socket), false);
  t.diagnostic("EOF stop, owned child crash, manual restart and final EOF verified");
  fs.rmSync(dir, { recursive: true });
});
