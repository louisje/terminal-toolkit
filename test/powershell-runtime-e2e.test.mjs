import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnNode, initialize, callTool, findResponse, waitFor } from "./helpers.mjs";

test("Windows dual PowerShell MCP execution", {skip: process.platform !== "win32" || !process.env.TT_PWSH_E2E_ENTRY, timeout: 60000}, async () => {
  const home = await mkdtemp(join(tmpdir(), "tt-pwsh-e2e-"));
  const state = spawnNode([process.env.TT_PWSH_E2E_ENTRY, "--headless"], {
    env: {HOME: home, USERPROFILE: home, MSYSTEM: "", TERMINAL_TOOLKIT_SHELL: "", NODE_ENV: "test"},
  });
  try {
    assert.ok((await initialize(state)).result);
    let id = 2;
    async function call(name, args = {}) {
      const current = id++;
      callTool(state, current, name, args);
      const response = await waitFor(() => findResponse(state, current), {timeoutMs: 15000});
      assert.ok(response.result, JSON.stringify(response));
      return response.result;
    }
    const info = JSON.parse((await call("systemInfo")).content[0].text).runtime;
    const pwsh = info.runtimes.find(p => /pwsh\.exe$/i.test(p));
    const legacy = info.runtimes.find(p => /powershell\.exe$/i.test(p));
    assert.ok(pwsh && legacy, JSON.stringify(info));
    assert.equal(info.defaultRuntime, pwsh);
    for (const [runtime, edition] of [[pwsh, "Core"], [legacy, "Desktop"]]) {
      const result = await call("execute", {runtime, code: "$PSVersionTable.PSEdition"});
      assert.equal(result.isError, undefined, JSON.stringify(result));
      assert.equal(result.content[0].text.trim(), edition);
    }
    const rejected = await call("execute", {runtime: "pwsh.exe", code: "throw 'must not run'"});
    assert.equal(rejected.isError, true);
    assert.match(rejected.content[0].text, /allowlist/);
  } finally {
    state.child.stdin.end();
    try {
      await waitFor(() => state.exit !== null, {timeoutMs: 5000});
      assert.equal(state.exit.code, 0, state.stderr);
    } finally {
      if (!state.exit) state.child.kill();
      await rm(home, {recursive: true, force: true});
    }
  }
});
