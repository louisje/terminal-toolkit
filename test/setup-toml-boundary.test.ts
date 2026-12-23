import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readBoundedToml, MAX_TOML_BYTES, MAX_TOML_LINES, MAX_TOML_LINE_BYTES } from "../src/setup/configFile.ts";
import { adaptersByName } from "../src/setup/clients.ts";

test("TOML setup bounds input before parsing and preserves valid configuration", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttk-toml-"));
  const file = path.join(dir, "config.toml");
  try {
    assert.deepEqual(readBoundedToml(file), {});
    fs.writeFileSync(file, '[mcp_servers.example]\ncommand = "echo"\n');
    assert.equal(readBoundedToml(file).mcp_servers.example.command, "echo");
    for (const [data, error] of [
      ["x".repeat(MAX_TOML_BYTES + 1), /64 KiB/],
      ["\n".repeat(MAX_TOML_LINES), /line limit/],
      ["x".repeat(MAX_TOML_LINE_BYTES + 1), /line length/],
      [Buffer.from([0xff]), /encoded data/],
      ["[invalid", /./],
    ] as const) {
      fs.writeFileSync(file, data);
      assert.throws(() => readBoundedToml(file), error);
    }
    assert.throws(() => readBoundedToml(dir), /regular file/);
    // Multibyte text counts toward the byte limit.
    fs.writeFileSync(file, "界".repeat(Math.floor(MAX_TOML_BYTES / 3) + 1));
    assert.throws(() => readBoundedToml(file), /64 KiB/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("Codex setup and uninstall reject oversized TOML without overwriting", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ttk-toml-setup-"));
  const previous = process.env.HOME, previousProfile = process.env.USERPROFILE;
  process.env.HOME = dir; process.env.USERPROFILE = dir;
  try {
    const adapter = adaptersByName.get("codex")!;
    const file = adapter.configPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const content = "x".repeat(MAX_TOML_BYTES + 1);
    fs.writeFileSync(file, content);
    for (const operation of [() => adapter.install(false), () => adapter.uninstall(false), () => adapter.install(true)])
      assert.throws(operation, /64 KiB/);
    assert.equal(fs.readFileSync(file, "utf8"), content);
    assert.equal(fs.existsSync(file + ".bak"), false);
  } finally {
    if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous;
    if (previousProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousProfile;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
