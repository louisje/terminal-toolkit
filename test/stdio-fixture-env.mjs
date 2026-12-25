import assert from "node:assert/strict";
import { discoverRuntimes } from "../src/runtime/registry.ts";

// SDK stdio uses a minimal default environment. Preserve only the MSYS
// execution context needed by POSIX-command fixtures, rather than copying
// the entire environment (which may contain unrelated credentials).
export function stdioFixtureEnv(home) {
  const env = home ? { HOME: home, USERPROFILE: home } : {};
  if (process.platform === "win32" && process.env.MSYSTEM) {
    const bash = discoverRuntimes().info.runtimes.find(path => /[\\/]bash\.exe$/i.test(path));
    assert.ok(bash, "MSYS2 POSIX fixture requires a registered Bash");
    env.TERMINAL_TOOLKIT_SHELL = bash;
    env.MSYSTEM = process.env.MSYSTEM;
  }
  return env;
}
