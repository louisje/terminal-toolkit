import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { execSync } from "child_process";
import * as toml from "smol-toml";
import { readBoundedToml } from "./configFile.js";

const SERVER_NAME = "terminal-toolkit";
const SERVER_COMMAND = "terminal-toolkit";
const SERVER_ARGS = ["--headless"];

export interface InstallResult {
  client: string;
  label: string;
  configPath: string;
  status: "installed" | "updated" | "already-present" | "removed" | "not-present" | "would-install" | "would-update" | "would-remove" | "skipped" | "error";
  detail: string;
  restartHint?: string;
}

export interface ClientAdapter {
  name: string;
  label: string;
  detect(): boolean;
  configPath(): string;
  install(dryRun: boolean): InstallResult;
  uninstall(dryRun: boolean): InstallResult;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function existsOnPath(bin: string): boolean {
  try {
    const cmd = process.platform === "win32" ? `where ${bin}` : `command -v ${bin}`;
    execSync(cmd, { stdio: "ignore", shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh" });
    return true;
  } catch {
    return false;
  }
}

function dirExists(p: string): boolean {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

function fileExists(p: string): boolean {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function checkFile(p: string): boolean {
  const stat = fs.lstatSync(p, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error("Choose a regular MCP configuration file");
  return !!stat;
}

function isTable(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function readJson(p: string): Record<string, unknown> {
  if (!checkFile(p)) return {};
  let data: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(fs.readFileSync(p));
    data = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error("Check JSON syntax and UTF-8 encoding before running setup");
  }
  if (!isTable(data)) throw new Error("Expected a JSON object at the configuration root");
  return data;
}

function readToml(p: string): Record<string, unknown> {
  checkFile(p);
  return readBoundedToml(p);
}

function serverTable(config: Record<string, unknown>, key: string): Record<string, unknown> {
  const table = config[key];
  if (table === undefined) return {};
  if (!isTable(table)) throw new Error("Expected an object for " + key);
  if (SERVER_NAME in table && !isTable(table[SERVER_NAME]))
    throw new Error("Expected an object for the terminal-toolkit entry");
  return table;
}

// Only a matching command is managed by setup. Preserve user options and
// never remove a different server that happens to share the same name.
function matches(existing: unknown, desired: Record<string, unknown>): boolean {
  if (existing === undefined) return false;
  if (!isTable(existing) || "url" in existing ||
      !Object.entries(desired).every(([key, value]) => isDeepStrictEqual(existing[key], value)))
    throw new Error("Conflicting terminal-toolkit entry. Review its command and options before retrying");
  return true;
}

function writeAtomic(p: string, text: string, validate?: (file: string) => void): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp." + randomUUID();
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); }
    validate?.(tmp);
    if (checkFile(p)) {
      const backup = p + ".bak";
      const target = fs.existsSync(backup) ? backup + "." + randomUUID() : backup;
      fs.copyFileSync(p, target, fs.constants.COPYFILE_EXCL);
      fs.renameSync(tmp, p);
    } else {
      fs.linkSync(tmp, p);
    }
  } finally { fs.rmSync(tmp, { force: true }); }
}

function writeJsonAtomic(p: string, data: unknown): void {
  writeAtomic(p, JSON.stringify(data, null, 2) + "\n");
}

function writeTomlAtomic(p: string, data: Record<string, unknown>): void {
  writeAtomic(p, toml.stringify(data), readBoundedToml);
}

// Standard MCP server entry shape used by claude-code, claude-desktop, gemini, copilot.
function standardEntry(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { command: SERVER_COMMAND, args: [...SERVER_ARGS], ...extra };
}

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

const codex: ClientAdapter = {
  name: "codex",
  label: "OpenAI Codex CLI",
  configPath: () => path.join(os.homedir(), ".codex", "config.toml"),
  detect() {
    return dirExists(path.join(os.homedir(), ".codex")) || existsOnPath("codex");
  },
  install(dryRun) {
    const p = this.configPath();
    const config = readToml(p);
    const servers = serverTable(config, "mcp_servers");
    const desired = { command: SERVER_COMMAND, args: [...SERVER_ARGS] };
    const existing = servers[SERVER_NAME];
    if (matches(existing, desired)) {
      return { client: this.name, label: this.label, configPath: p, status: "already-present", detail: "entry already matches" };
    }
    if (dryRun) {
      return { client: this.name, label: this.label, configPath: p, status: "would-install", detail: "would add new entry" };
    }
    servers[SERVER_NAME] = desired;
    config.mcp_servers = servers;
    writeTomlAtomic(p, config);
    return { client: this.name, label: this.label, configPath: p, status: "installed", detail: "added new entry", restartHint: "restart codex to pick up the new server" };
  },
  uninstall(dryRun) {
    const p = this.configPath();
    const config = readToml(p);
    const servers = serverTable(config, "mcp_servers");
    if (!matches(servers[SERVER_NAME], standardEntry())) {
      return { client: this.name, label: this.label, configPath: p, status: "not-present", detail: "no entry to remove" };
    }
    if (dryRun) {
      return { client: this.name, label: this.label, configPath: p, status: "would-remove", detail: "would remove entry" };
    }
    delete servers[SERVER_NAME];
    config.mcp_servers = servers;
    writeTomlAtomic(p, config);
    return { client: this.name, label: this.label, configPath: p, status: "removed", detail: "entry removed", restartHint: "restart codex" };
  },
};

// Generic adapter for tools using { mcpServers: { <name>: { command, args, ... } } } JSON shape.
function makeMcpServersJsonAdapter(opts: {
  name: string;
  label: string;
  configPath: () => string;
  detect: () => boolean;
  entry?: Record<string, unknown>;
  restartHint?: string;
}): ClientAdapter {
  const desired = opts.entry ?? standardEntry();
  return {
    name: opts.name,
    label: opts.label,
    configPath: opts.configPath,
    detect: opts.detect,
    install(dryRun) {
      const p = opts.configPath();
      const config = readJson(p);
      const servers = serverTable(config, "mcpServers");
      const existing = servers[SERVER_NAME];
      if (matches(existing, desired)) {
        return { client: opts.name, label: opts.label, configPath: p, status: "already-present", detail: "entry already matches" };
      }
      if (dryRun) {
        return { client: opts.name, label: opts.label, configPath: p, status: "would-install", detail: "would add new entry" };
      }
      servers[SERVER_NAME] = desired;
      config.mcpServers = servers;
      writeJsonAtomic(p, config);
      return { client: opts.name, label: opts.label, configPath: p, status: "installed", detail: "added new entry", restartHint: opts.restartHint };
    },
    uninstall(dryRun) {
      const p = opts.configPath();
      const config = readJson(p);
      const servers = serverTable(config, "mcpServers");
      if (!matches(servers[SERVER_NAME], desired)) {
        return { client: opts.name, label: opts.label, configPath: p, status: "not-present", detail: "no entry to remove" };
      }
      if (dryRun) {
        return { client: opts.name, label: opts.label, configPath: p, status: "would-remove", detail: "would remove entry" };
      }
      delete servers[SERVER_NAME];
      config.mcpServers = servers;
      writeJsonAtomic(p, config);
      return { client: opts.name, label: opts.label, configPath: p, status: "removed", detail: "entry removed", restartHint: opts.restartHint };
    },
  };
}

const copilot = makeMcpServersJsonAdapter({
  name: "copilot",
  label: "GitHub Copilot CLI",
  configPath: () => path.join(process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot"), "mcp-config.json"),
  detect: () =>
    dirExists(path.join(process.env.COPILOT_HOME || path.join(os.homedir(), ".copilot"))) ||
    existsOnPath("copilot"),
  entry: { type: "local", command: SERVER_COMMAND, args: [...SERVER_ARGS], tools: ["*"] },
  restartHint: "no restart needed; copilot picks up changes immediately",
});

const gemini = makeMcpServersJsonAdapter({
  name: "gemini",
  label: "Gemini CLI",
  configPath: () => path.join(os.homedir(), ".gemini", "settings.json"),
  detect: () => dirExists(path.join(os.homedir(), ".gemini")) || existsOnPath("gemini"),
  entry: { command: SERVER_COMMAND, args: [...SERVER_ARGS], timeout: 15000 },
  restartHint: "restart gemini to pick up the new server",
});

const claudeCode = makeMcpServersJsonAdapter({
  name: "claude-code",
  label: "Claude Code",
  // Claude Code reads user-scope MCP servers from ~/.claude.json (top-level
  // mcpServers key) — same file `claude mcp add --scope user` writes to.
  // ~/.claude/settings.json is for theme/hooks/permissions, not MCP servers.
  configPath: () => path.join(os.homedir(), ".claude.json"),
  detect: () => fileExists(path.join(os.homedir(), ".claude.json")) || dirExists(path.join(os.homedir(), ".claude")) || existsOnPath("claude"),
  restartHint: "starts on next claude session",
});

const claudeDesktop = makeMcpServersJsonAdapter({
  name: "claude-desktop",
  label: "Claude Desktop",
  configPath: () => {
    if (process.platform === "darwin") {
      return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
    }
    if (process.platform === "win32") {
      const appdata = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
      return path.join(appdata, "Claude", "claude_desktop_config.json");
    }
    // Linux is unofficial; community builds use ~/.config/Claude/
    return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
  },
  detect() {
    // Claude Desktop has no first-party Linux build, so only auto-detect if
    // the config dir already exists. On macOS/Windows, also check for the dir.
    return dirExists(path.dirname(this.configPath()));
  },
  restartHint: "fully quit and relaunch Claude Desktop",
});

// OpenCode: top-level key is `mcp` (not mcpServers), command is a single
// array (not split command/args), env key is `environment`.
const opencode: ClientAdapter = {
  name: "opencode",
  label: "OpenCode",
  configPath: () => path.join(os.homedir(), ".config", "opencode", "opencode.json"),
  detect() {
    return dirExists(path.join(os.homedir(), ".config", "opencode")) || existsOnPath("opencode");
  },
  install(dryRun) {
    const p = this.configPath();
    const config = readJson(p);
    const mcp = serverTable(config, "mcp");
    const desired = {
      type: "local",
      command: [SERVER_COMMAND, ...SERVER_ARGS],
      enabled: true,
    };
    const existing = mcp[SERVER_NAME];
    if (matches(existing, desired)) {
      return { client: this.name, label: this.label, configPath: p, status: "already-present", detail: "entry already matches" };
    }
    if (dryRun) {
      return { client: this.name, label: this.label, configPath: p, status: "would-install", detail: "would add new entry" };
    }
    mcp[SERVER_NAME] = desired;
    config.mcp = mcp;
    if (!config.$schema) config.$schema = "https://opencode.ai/config.json";
    writeJsonAtomic(p, config);
    return { client: this.name, label: this.label, configPath: p, status: "installed", detail: "added new entry", restartHint: "no restart needed" };
  },
  uninstall(dryRun) {
    const p = this.configPath();
    const config = readJson(p);
    const mcp = serverTable(config, "mcp");
    if (!matches(mcp[SERVER_NAME], { type: "local", command: [SERVER_COMMAND, ...SERVER_ARGS], enabled: true })) {
      return { client: this.name, label: this.label, configPath: p, status: "not-present", detail: "no entry to remove" };
    }
    if (dryRun) {
      return { client: this.name, label: this.label, configPath: p, status: "would-remove", detail: "would remove entry" };
    }
    delete mcp[SERVER_NAME];
    config.mcp = mcp;
    writeJsonAtomic(p, config);
    return { client: this.name, label: this.label, configPath: p, status: "removed", detail: "entry removed" };
  },
};

export const adapters: ClientAdapter[] = [
  codex,
  copilot,
  gemini,
  opencode,
  claudeCode,
  claudeDesktop,
];

export const adaptersByName = new Map(adapters.map((a) => [a.name, a]));
