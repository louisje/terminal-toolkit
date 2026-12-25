import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  spawnNode, initialize, sendRpc, findResponse, waitFor, socketPathForTest,
} from "./helpers.mjs";

function requestParams(codemode, mode) {
  const params = {
    name: codemode ? "codemode" : "systemInfo",
    arguments: codemode ? { code: "text(await tools.systemInfo({}))" } : {},
  };
  if (mode !== undefined) {
    params._meta = {
      "terminal-toolkit/stdioForwardingMode": mode,
      "terminal-toolkit/responseDeadline": {
        timeoutMs: 30000,
        remainingMs: 25000,
        deadline: new Date(Date.now() + 25000).toISOString(),
      },
    };
  }
  return params;
}

function start(dir, args) {
  return spawnNode(["dist/index.js", ...args], {
    env: { HOME: dir, USERPROFILE: dir },
  });
}

async function stop(state) {
  if (!state || state.exit) return;
  state.child.stdin.end();
  try {
    await waitFor(() => state.exit, { timeoutMs: 5000 });
  } catch {
    state.child.kill("SIGKILL");
    await waitFor(() => state.exit, { timeoutMs: 3000 });
  }
}

async function readMode(state, id, codemode, mode) {
  sendRpc(state, {
    jsonrpc: "2.0", id, method: "tools/call",
    params: requestParams(codemode, mode),
  });
  const response = await waitFor(() => findResponse(state, id), { timeoutMs: 10000 });
  assert.ok(response.result && !response.result.isError, JSON.stringify(response));
  return JSON.parse(response.result.content[0].text).mcp;
}

const expected = [
  { stdioForwardingMode: "serialized", modeSource: "request-metadata" },
  { stdioForwardingMode: "multiplexed", modeSource: "request-metadata" },
  { stdioForwardingMode: "unknown", modeSource: "unavailable" },
];

test("direct standard and codemode report isolated forwarding metadata", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tt-forward-mode-direct-"));
  try {
    for (const codemode of [false, true]) {
      const state = start(dir, [
        "--headless", ...(codemode ? ["--codemode"] : []),
      ]);
      try {
        assert.ok((await initialize(state)).result);
        const values = await Promise.all([
          readMode(state, 10, codemode, "serialized"),
          readMode(state, 11, codemode, "multiplexed"),
          readMode(state, 12, codemode, undefined),
          readMode(state, 13, codemode, "unsupported"),
        ]);
        assert.deepEqual(values, [...expected, expected[2]]);
      } finally {
        await stop(state);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shared owner and codemode client keep per-request modes isolated", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tt-forward-mode-shared-"));
  const socket = socketPathForTest(join(dir, "owner.sock"));
  let owner;
  let client;
  try {
    owner = start(dir, ["--mcp", "--socket", socket]);
    assert.ok((await initialize(owner)).result);
    assert.deepEqual(await readMode(owner, 19, false, undefined), expected[2]);
    client = start(dir, ["--mcp", "--socket", socket, "--codemode"]);
    assert.ok((await initialize(client)).result);
    const values = await Promise.all([
      readMode(owner, 20, false, "serialized"),
      readMode(client, 21, true, "multiplexed"),
      readMode(owner, 22, false, undefined),
    ]);
    assert.deepEqual(values, expected);
  } finally {
    try {
      await stop(client);
    } finally {
      try {
        await stop(owner);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});
