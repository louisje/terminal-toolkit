import { spawnSync } from "node:child_process";
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { adaptersByName } from "../src/setup/clients.ts";
import { runSetup } from "../src/setup/index.ts";

test("setup validates all selected clients, preserves custom settings and keeps original backups", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "setup-synthetic-"));
  const { HOME, USERPROFILE } = process.env;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  t.after(() => {
    if (HOME === undefined) delete process.env.HOME; else process.env.HOME = HOME;
    if (USERPROFILE === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = USERPROFILE;
    fs.rmSync(home, { recursive: true, force: true });
  });
  assert.equal(os.homedir(), home);
  const gemini = adaptersByName.get("gemini")!;
  const codex = adaptersByName.get("codex")!;
  const json = gemini.configPath(), toml = codex.configPath();
  assert.equal(json, path.join(home, ".gemini", "settings.json"));
  assert.equal(toml, path.join(home, ".codex", "config.toml"));
  for (const file of [json, toml]) fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const text of ['[]', '{"mcpServers":[]}', '{"mcpServers":null}', '{"mcpServers":{"terminal-toolkit":false}}', '{"key":SYNTHETIC_SECRET}']) {
    fs.writeFileSync(json, text);
    for (const dry of [true, false]) {
      assert.throws(() => gemini.install(dry), (e) => !String(e).includes("SYNTHETIC_SECRET"));
      assert.throws(() => gemini.uninstall(dry));
    }
    assert.equal(fs.readFileSync(json, "utf8"), text);
    assert.ok(!fs.existsSync(json + ".bak"));
  }
  const original = '{"other":{"key":"env:SYNTHETIC_KEY"}}';
  fs.writeFileSync(json, original);
  fs.writeFileSync(toml, "token = SYNTHETIC_SECRET");
  assert.throws(() => codex.install(true), (e) => !String(e).includes("SYNTHETIC_SECRET"));
  fs.writeFileSync(toml, '[mcp_servers.terminal-toolkit]\ncommand = "other"\n');
  assert.equal(await runSetup({ clients: ["gemini", "codex"], dryRun: false, uninstall: false }), 1);
  assert.throws(() => codex.uninstall(false), /Conflicting/);
  assert.equal(fs.readFileSync(json, "utf8"), original);
  assert.equal(gemini.install(true).status, "would-install");
  assert.deepEqual(fs.readdirSync(path.dirname(json)), [path.basename(json)]);
  assert.equal(gemini.install(false).status, "installed");
  assert.equal(fs.readFileSync(json + ".bak", "utf8"), original);
  const installed = JSON.parse(fs.readFileSync(json, "utf8"));
  assert.deepEqual(installed.other, JSON.parse(original).other);
  installed.mcpServers["terminal-toolkit"].env = { KEY: "env:SYNTHETIC_KEY" };
  fs.writeFileSync(json, JSON.stringify(installed));
  assert.equal(gemini.install(false).status, "already-present");
  assert.equal(fs.readFileSync(json, "utf8"), JSON.stringify(installed));
  assert.equal(gemini.uninstall(false).status, "removed");
  assert.equal(fs.readFileSync(json + ".bak", "utf8"), original);
  fs.writeFileSync(toml, 'title = "original"\n');
  if (process.platform !== "win32") {
    fs.symlinkSync("missing", toml + ".bak");
    assert.throws(() => codex.install(false), /EEXIST/);
    assert.equal(fs.readFileSync(toml, "utf8"), 'title = "original"\n');
    assert.equal(fs.readdirSync(path.dirname(toml)).length, 2);
    fs.unlinkSync(toml + ".bak");
  }
  assert.equal(codex.install(false).status, "installed");
  assert.equal(codex.install(true).status, "already-present");
  assert.equal(fs.readFileSync(toml + ".bak", "utf8"), 'title = "original"\n');
});

test("setup CLI rejects malformed selections and dry-run never installs", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "setup-cli-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const [args, expected] of [
    [["--client", "gemini", "--dry-run"], 0],
    [["--client", "gemini", "--dryrun"], 2],
    [["--client", ","], 2],
    [["--client"], 2],
  ] as const) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "setup", ...args], {
      env: { HOME: home, USERPROFILE: home, PATH: process.env.PATH, TERMINAL_TOOLKIT_SOCKET: path.join(home, "unused.sock") },
      encoding: "utf8",
    });
    assert.equal(result.status, expected, result.stderr);
    assert.ok(!fs.existsSync(path.join(home, ".gemini")));
  }
});
