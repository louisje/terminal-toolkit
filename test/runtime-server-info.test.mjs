import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { TerminalManager } from "../src/terminal/index.ts";
import { createToolProxyServer } from "../src/transport/socket.ts";
import { initializeRuntimeRegistry } from "../src/runtime/registry.ts";
import { spawnNode, initialize, callTool, findResponse, waitFor, socketPathForTest } from "./helpers.mjs";

for (const proxy of [false, true]) {
  test("runtime serverInfo matches execution host: " + (proxy ? "socket" : "direct"), {timeout:20000}, async () => {
    const dir = await mkdtemp(join(tmpdir(),"tt-runtime-info-"));
    const socket = socketPathForTest(join(dir,"proxy.sock"));
    const manager = proxy ? new TerminalManager() : undefined;
    const server = manager ? createToolProxyServer(socket,manager) : undefined;
    if (server && !server.listening) await once(server,"listening");
    const state = spawnNode(["dist/index.js",...(proxy?["--mcp","--socket",socket]:["--headless"])]);
    try {
      const response = await initialize(state);
      assert.ok(response.result,JSON.stringify(response));
      const info = response.result.serverInfo;
      assert.deepEqual(Object.keys(info).sort(),["name","version"]);
      assert.equal(info.name,"terminal-toolkit");
      assert.equal(typeof info.version,"string");
      callTool(state,2,"systemInfo");
      const system = JSON.parse((await waitFor(()=>findResponse(state,2))).result.content[0].text);
      assert.ok(Array.isArray(system.runtime.runtimes));
      assert.ok(system.runtime.runtimes.includes(system.runtime.defaultRuntime));
      if (manager) assert.deepEqual(
        {runtimes:system.runtime.runtimes,defaultRuntime:system.runtime.defaultRuntime},
        initializeRuntimeRegistry(manager).info
      );
      callTool(state,3,"execute",{code:"echo runtime-info-ok",runtime:system.runtime.defaultRuntime});
      const executed = await waitFor(()=>findResponse(state,3));
      assert.equal(executed.result.content[0].text.trim(),"runtime-info-ok");
      callTool(state,4,"execute",{code:"echo rejected",runtime:"bash"});
      const rejected = await waitFor(()=>findResponse(state,4));
      assert.equal(rejected.result.isError,true);
      assert.match(rejected.result.content[0].text,/allowlist/);
    } finally {
      state.child.stdin.end();
      try { await waitFor(()=>state.exit!==null,{timeoutMs:3000}); } catch { state.child.kill("SIGKILL"); }
      if(server) await new Promise(resolve=>server.close(resolve));
      manager?.dispose();
      await rm(dir,{recursive:true,force:true});
    }
  });
}
