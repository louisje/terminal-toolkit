#!/usr/bin/env node

import * as fs from "fs";
import * as net from "net";
import { prepareSocketPath, assertSecureSocket } from "./utils/socketSecurity.js";
import { NdjsonReader, FrameBudget, MAX_SOCKET_RESPONSE_BYTES, MAX_SOCKET_PENDING_BYTES } from "./transport/ndjson.js";
import { trySocketClaim } from "./utils/socketClaim.js";
import { createRequire } from "module";
import updateNotifier from "update-notifier";
import { startServer } from "./server.js";
import { executionManager } from "./tools/runtime.js";
import { startMcpClientMode } from "./client.js";
import { TerminalManager } from "./terminal/index.js";
import { createToolProxyServer } from "./transport/index.js";
import { getBanner } from "./ui/index.js";
import { getDefaultSocketPath, getDefaultShell, getDefaultCols, getDefaultRows, resolveSocketPath } from "./utils/platform.js";
import { createClientTitleSetter } from "./utils/title.js";
import {
  SandboxController,
  loadConfigFromFile,
  promptForPermissions,
  type SandboxPermissions,
} from "./sandbox/index.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json");
const { version } = pkg;

// Default socket path
const DEFAULT_SOCKET_PATH = getDefaultSocketPath();

// Recording mode type
type RecordingMode = 'always' | 'on-failure' | 'off';

// Subcommand dispatch — handle these BEFORE the main flag parser so they
// can have their own argument shape and don't accidentally fall through
// into the interactive/headless/client mode-detection logic below.
const subcommandArgs = process.argv.slice(2);
const subcommand = subcommandArgs[0];
if (subcommand === "event" && subcommandArgs[1] === "emit") {
  const args = subcommandArgs.slice(3);
  const options = new Map<string, string>();
  const allowed = new Set(["--message", "--subscription-id"]);
  let valid = subcommandArgs[2] === "terminal.test" && args.length % 2 === 0;
  for (let i = 0; valid && i < args.length; i += 2) {
    const [flag, value] = [args[i], args[i + 1]];
    if (!allowed.has(flag) || options.has(flag) || !value || value.startsWith("--")) valid = false;
    else options.set(flag, value);
  }
  if (!valid || !options.has("--message")) {
    console.error('Usage: terminal-toolkit event emit terminal.test --message "Hello" [--subscription-id sub_...]');
    process.exit(2);
  }
  const { emitTerminalTest } = await import("./mcpEventsExperiment.js");
  const result = await emitTerminalTest(options.get("--message")!, options.get("--subscription-id"));
  console.log(JSON.stringify(result));
  process.exit(result.delivered === result.attempted && result.attempted > 0 ? 0 : 1);
}
if (subcommand === "diagnose") {
  const { runDiagnosis } = await import("./diagnose.js");
  await runDiagnosis(subcommandArgs.slice(1));
  process.exit(process.exitCode ?? 0);
}
if (subcommand === "status") {
  const [, flag, path] = subcommandArgs;
  if (subcommandArgs.length !== 1 && !(subcommandArgs.length === 3 && flag === "--socket" && path && !path.startsWith("--"))) {
    console.error("Usage: terminal-toolkit status [--socket PATH]");
    process.exit(2);
  }
  const { socketStatus } = await import("./utils/socketStatus.js");
  const status = await socketStatus(resolveSocketPath(path));
  console.log(status.message);
  process.exit(status.code);
}
if (subcommand === "setup") {
  const { runSetup } = await import("./setup/index.js");
  const setupOpts = { dryRun: false, uninstall: false, clients: undefined as string[] | undefined };
  for (let i = 1; i < subcommandArgs.length; i++) {
    const a = subcommandArgs[i];
    const n = subcommandArgs[i + 1];
    if (a === "--dry-run") setupOpts.dryRun = true;
    else if (a === "--uninstall") setupOpts.uninstall = true;
    else if (a === "--client" && n && !n.startsWith("-") && !setupOpts.clients) {
      const names = n.split(",").map((s) => s.trim());
      if (names.some((name) => !name)) {
        console.error("Specify a nonempty list of client names. See setup --help.");
        process.exit(2);
      }
      setupOpts.clients = names;
      i++;
    }
    else if (a === "--help" || a === "-h") {
      console.log(`
terminal-toolkit setup — install the terminal-toolkit MCP server entry into AI tool configs

Usage: terminal-toolkit setup [options]

Options:
  --client <names>   Comma-separated client names, or 'all'. Default: every detected client.
                     Known: codex, copilot, gemini, opencode, claude-code, claude-desktop
  --dry-run          Print what would change without writing.
  --uninstall        Remove the terminal-toolkit entry instead of adding it.
  --help, -h         Show this help.

Examples:
  terminal-toolkit setup
  terminal-toolkit setup --dry-run
  terminal-toolkit setup --client claude-code,gemini
  terminal-toolkit setup --uninstall --client all
`);
      process.exit(0);
    } else {
      console.error("Invalid setup option or missing client name. See setup --help.");
      process.exit(2);
    }
  }
  process.exit(await runSetup(setupOpts));
}

// Parse command line arguments
const args = process.argv.slice(2);
const options: {
  cols?: number;
  rows?: number;
  shell?: string;
  socket?: string;
  title?: string;
  headless?: boolean;
  sandbox?: boolean;
  sandboxConfig?: string;
  record?: RecordingMode;
  recordDir?: string;
  recordFormat?: 'v2';
  idleTimeLimit?: number;
  maxDuration?: number;
  inactivityTimeout?: number;
  useMcp?: boolean;
  requireNew?: boolean;
  experimentInitialize?: boolean;
  experimentToolsListChanged?: boolean;
  experimentMcpEvents?: boolean;
  login?: boolean;
  tmux?: boolean | string;
  maxSessions?: number;
  sessionIdleTimeout?: number;
    piExtraOperators?: boolean;
  codemode?: boolean;
  skills?: boolean;
} = { piExtraOperators: true };

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  const next = args[i + 1];

  switch (arg) {
    case "--require-new":
      options.requireNew = true;
      break;
    case "--mcp":
      options.useMcp = true;
      break;
    case "--experiment-initialize":
      options.experimentInitialize = true;
      break;
    case "--experiment-mcp-events":
      options.experimentMcpEvents = true;
      break;
    case "--experiment-tools-list-changed":
      options.experimentToolsListChanged = true;
      break;
    case "--extra-core-operators":
      options.piExtraOperators = true;
      break;
    case "--pi-extra-operators":
      console.error("[Terminal Toolkit] Deprecated --pi-extra-operators; use --extra-core-operators.");
      options.piExtraOperators = true;
      break;
    case "--skills":
      options.skills = true;
      break;
    case "--codemode":
      options.codemode = true;
      break;
    case "--pi-operators":
      console.error("[Terminal Toolkit] Deprecated --pi-operators; core operators are enabled by default.");
      break;
    case "--cols":
      if (next) {
        options.cols = parseInt(next, 10);
        i++;
      }
      break;
    case "--rows":
      if (next) {
        options.rows = parseInt(next, 10);
        i++;
      }
      break;
    case "--shell":
      if (next) {
        options.shell = next;
        i++;
      }
      break;
    case "--socket":
      if (next) {
        options.socket = next;
        i++;
      }
      break;
    case "--title":
      if (next) {
        options.title = next;
        i++;
      }
      break;
    case "--headless":
      options.headless = true;
      break;
    case "-l":
    case "--login":
      options.login = true;
      break;
    case "--sandbox":
      options.sandbox = true;
      break;
    case "--tmux":
      // Support bare --tmux (defaults to session '0') or --tmux <session>
      if (!next || next.startsWith('-')) {
        options.tmux = true;
      } else {
        options.tmux = next;
        i++;
      }
      break;
    case "--sandbox-config":
      if (next) {
        options.sandboxConfig = next;
        options.sandbox = true; // Implicitly enable sandbox
        i++;
      }
      break;
    case "--record":
      // Support bare --record (defaults to 'always')
      if (!next || next.startsWith('-')) {
        options.record = 'always';
      } else if (['always', 'on-failure', 'off'].includes(next)) {
        options.record = next as RecordingMode;
        i++;
      } else {
        // Unknown value, treat as bare --record
        options.record = 'always';
      }
      break;
    case "--record-dir":
      if (next) {
        options.recordDir = next;
        i++;
      }
      break;
    case "--record-format":
      if (next) {
        options.recordFormat = next as 'v2';
        i++;
      }
      break;
    case "--idle-time-limit":
      if (next) {
        options.idleTimeLimit = parseFloat(next);
        i++;
      }
      break;
    case "--max-duration":
      if (next) {
        options.maxDuration = parseFloat(next);
        i++;
      }
      break;
    case "--inactivity-timeout":
      if (next) {
        options.inactivityTimeout = parseFloat(next);
        i++;
      }
      break;
    case "--max-sessions":
      if (next) {
        options.maxSessions = parseInt(next, 10);
        i++;
      }
      break;
    case "--session-idle-timeout":
      if (next) {
        options.sessionIdleTimeout = parseFloat(next);
        i++;
      }
      break;
    case "--version":
    case "-v":
      console.log(`terminal-toolkit v${version}`);
      process.exit(0);
    case "--help":
    case "-h":
      console.log(`
terminal-toolkit v${version} - A headless terminal emulator exposed via MCP

Usage: terminal-toolkit [options]
       terminal-toolkit diagnose   Summarize one getExecution metadata record from stdin offline\n       terminal-toolkit status [--socket PATH]   Probe socket protocol only, without attaching or starting a server
       terminal-toolkit setup [options]   Install MCP entry into AI tool configs (run 'terminal-toolkit setup --help')

Options:
  --cols <number>        Terminal width in columns (default: $TERMINAL_TOOLKIT_COLS or 120)
  --rows <number>        Terminal height in rows (default: $TERMINAL_TOOLKIT_ROWS or 40)
  --shell <path>         Shell to use (default: $TERMINAL_TOOLKIT_SHELL, $SHELL, or bash)
  -l, --login            Start a login shell (sources ~/.bash_profile or ~/.zprofile
                         instead of ~/.bashrc or ~/.zshrc only)
  --socket <path>        IPC socket/pipe path for MCP (default: ${DEFAULT_SOCKET_PATH})
  --mcp                  Use direct MCP mode (no socket, standard MCP mode)
  --experiment-initialize  Test per-initialize dynamic MCP instructions (stderr log)
  --experiment-tools-list-changed  Emit MCP tools/list_changed after initialization
  --experiment-mcp-events         Enable experimental MCP Events webhook subscriptions
  --skills               Enable compatibility skill discovery tools
  --codemode             Expose a single QuickJS codemode tool (Node >=22.19)
  --pi-operators         Deprecated (core operators are enabled by default)
  --extra-core-operators Deprecated no-op (list, grep, find enabled by default)
  --pi-extra-operators   Deprecated no-op (compatibility)
  --title <label>        Set the interactive terminal title when connecting as a client
  --require-new          With --mcp, fail startup instead of sharing an existing socket.
                         The launching client owns stdio. Close its stdin for a normal stop.
                         Headless stdio sessions have no socket and are managed by their launcher.
  --headless             Run in headless mode (MCP server with embedded terminal, no TTY needed)
  --tmux [session]       Auto-connect to tmux (implies --headless; default target session: 0)
                         With --title: use session group and named window
  --sandbox              Enable sandbox mode (restricts filesystem/network access)
  --sandbox-config <path> Load sandbox config from JSON file
  --max-sessions <n>     Max concurrent terminal sessions (default: 5)
  --session-idle-timeout <sec> Idle non-default sessions auto-destroy after this (default: 600)
  --version, -v          Show version number
  --help, -h             Show this help message

Recording Options:
  --record [mode]     Enable recording (default mode: always)
                      Modes: always, on-failure, off
                      - always: Save all recordings
                      - on-failure: Only save recordings on non-zero exit
                      - off: Disable recording
  --record-dir <dir>  Recording output directory
                      Default: ~/.local/state/terminal-toolkit/recordings
                      Override: TERMINAL_TOOLKIT_RECORD_DIR env var
  --record-format <f> Recording format: v2 (default: v2, asciicast v2 format)
  --idle-time-limit <sec>  Max idle time between events (default: 2s)
                      Caps idle time in recordings to prevent long pauses
  --max-duration <sec>     Max recording duration (default: 3600 = 60 min)
                      Recording auto-stops when this limit is reached
  --inactivity-timeout <sec>  Stop after no output (default: 600 = 10 min)
                      Resets on each terminal output event

Environment Variables:
  TERMINAL_TOOLKIT_COLS        Default terminal width (overridden by --cols)
  TERMINAL_TOOLKIT_ROWS        Default terminal height (overridden by --rows)
  TERMINAL_TOOLKIT_SOCKET      Default socket/pipe path for MCP (overridden by --socket)
  TERMINAL_TOOLKIT_RECORD_DIR  Default recording output directory

Mode Detection:
  - If --headless or --tmux: Headless mode (embedded PTY + MCP server over stdio)
  - If stdin is a TTY: Interactive mode (gives you a shell, exposes socket)
  - If stdin is not a TTY: MCP client mode (connects to socket, serves MCP)

Interactive Mode (run in your terminal):
  terminal-toolkit              # Normal mode
  terminal-toolkit --sandbox    # With sandbox (interactive permission prompt)

  This gives you an interactive shell. AI can observe/interact via MCP.

  With recording:
  terminal-toolkit --record
  terminal-toolkit --record --record-dir=./project-recordings
  terminal-toolkit --record=on-failure --idle-time-limit=5

Sandbox Mode:
  When --sandbox is enabled, the terminal runs with restricted access:
  - Filesystem: Configurable read/write, read-only, and blocked paths
  - Network: Allow all, block all, or custom domain allowlist

  Without --sandbox-config, an interactive prompt lets you configure permissions.

  Example config file (~/.terminal-toolkit-sandbox.json):
  {
    "filesystem": {
      "readWrite": [".", "/tmp"],
      "readOnly": ["~"],
      "blocked": ["~/.ssh", "~/.aws"]
    },
    "network": {
      "mode": "all"
    }
  }

Headless Mode (no TTY required, for CI/containers/MCP servers):
  terminal-toolkit --headless
  terminal-toolkit --headless --cols 120 --rows 40

  Spawns a PTY shell internally and serves MCP directly over stdio.
  No separate interactive session or socket needed.

  MCP client config for headless:
  {
    "mcpServers": {
      "terminal": {
        "command": "terminal-toolkit",
        "args": ["--headless", "--cols", "120", "--rows", "40"]
      }
    }
  }

MCP Client Mode (add to your MCP client config):
  {
    "mcpServers": {
      "terminal": {
        "command": "terminal-toolkit",
        "args": ["--mcp"]
      }
    }
  }
`);
      process.exit(0);
  }
}

// --tmux implies --headless (tmux mode is always headless MCP server)
if (options.tmux) {
  options.headless = true;
}

async function main() {
  if (options.requireNew && (!options.useMcp || options.headless)) {
    console.error("--require-new requires --mcp without --headless or --tmux");
    process.exitCode = 2;
    return;
  }
  if (options.sandbox && (options.useMcp || options.headless || !process.stdin.isTTY)) {
    console.error("[terminal-toolkit] --sandbox requires interactive terminal mode; MCP and headless execution are not sandboxed.");
    process.exitCode = 1;
    return;
  }
  const socketPath = resolveSocketPath(options.socket);
  prepareSocketPath(socketPath);

  // --mcp uses the lazy socket-backed MCP mode: it claims the socket and
  // starts its PTY only when the first terminal tool is called.
  if (options.useMcp) {
    await startMcpClientMode(socketPath, { requireNew: options.requireNew, experimentInitialize: options.experimentInitialize, experimentToolsListChanged: options.experimentToolsListChanged, experimentMcpEvents: options.experimentMcpEvents, title: options.title, piExtraOperators: options.piExtraOperators, codemode: options.codemode, skills: options.skills, shell: options.shell, cols: options.cols ?? getDefaultCols(), rows: options.rows ?? getDefaultRows(), login: options.login, maxSessions: options.maxSessions, sessionIdleTimeout: options.sessionIdleTimeout });
    return;
  }
  const isInteractive = process.stdin.isTTY;

  // Prevent recursive invocation
  if (process.env.TERMINAL_TOOLKIT === '1') {
    console.error(
      'Error: terminal-toolkit cannot be run from within itself.\n' +
      'You are already inside a terminal-toolkit session.\n\n' +
      'To use MCP tools, configure your MCP client to connect to this session.'
    );
    process.exit(1);
  }

  if (options.headless) {
    // Headless mode: Spawn PTY internally, serve MCP directly over stdio
    // No TTY or socket needed
    await startServer({
      cols: options.cols ?? getDefaultCols(),
      rows: options.rows ?? getDefaultRows(),
      shell: options.shell,
      login: options.login,
      tmux: options.tmux,
      experimentInitialize: options.experimentInitialize, experimentToolsListChanged: options.experimentToolsListChanged, experimentMcpEvents: options.experimentMcpEvents,
      title: options.title,
      maxSessions: options.maxSessions,
        sessionIdleTimeout: options.sessionIdleTimeout,
        piExtraOperators: options.piExtraOperators, codemode: options.codemode, skills: options.skills,
    });
  } else if (isInteractive) {
    // Interactive mode: Shell on stdin/stdout, tool proxy on Unix socket
      if (options.sandbox) await startInteractiveMode(socketPath);
      else if (!(await tryAttachInteractive(socketPath))) await startInteractiveMode(socketPath);
  } else {
    // MCP client mode: Connect to socket, serve MCP over stdio
      await startMcpClientMode(socketPath, { experimentInitialize: options.experimentInitialize, experimentToolsListChanged: options.experimentToolsListChanged, experimentMcpEvents: options.experimentMcpEvents, title: options.title, piExtraOperators: options.piExtraOperators, codemode: options.codemode, skills: options.skills });
  }
}

async function startInteractiveMode(socketPath: string): Promise<void> {
  // Throttled update check (once per day). Prints to stderr in the user's
  // terminal, never in headless / MCP-client mode where it would corrupt
  // JSON-RPC over stdio.
  try {
    updateNotifier({ pkg }).notify({ defer: false });
  } catch {
    // Never let an update check break startup.
  }

  // Get terminal size from CLI args > env vars > stdout size > defaults
  const cols = options.cols ?? (process.stdout.columns || getDefaultCols());
  const rows = options.rows ?? (process.stdout.rows || getDefaultRows());
  const shell = options.shell || getDefaultShell();

  // Initialize sandbox if enabled
  let sandboxController: SandboxController | undefined;
  let sandboxEnabled = false;

  if (options.sandbox) {
    sandboxController = new SandboxController();

    // Check platform support and dependencies BEFORE showing the modal
    if (!sandboxController.isSupported()) {
      const platform = sandboxController.getPlatform();
      if (platform === "win32") {
        console.error("[terminal-toolkit] Error: Sandbox mode is not supported on Windows.");
      } else {
        console.error(`[terminal-toolkit] Error: Sandbox mode is not supported on platform '${platform}'.`);
      }
      console.error("[terminal-toolkit] Please run without the --sandbox flag.");
      process.exit(1);
    }

    // Check Linux-specific dependencies
    const depCheck = sandboxController.checkLinuxDependencies();
    if (!depCheck.supported) {
      console.error(`[terminal-toolkit] Error: Sandbox dependencies not available.`);
      console.error(`[terminal-toolkit] Missing: ${depCheck.message}`);
      console.error("");
      console.error("To install on Arch Linux:");
      console.error("  sudo pacman -S bubblewrap socat");
      console.error("");
      console.error("To install on Debian/Ubuntu:");
      console.error("  sudo apt install bubblewrap socat");
      console.error("");
      console.error("Or run without the --sandbox flag.");
      process.exit(1);
    }

    // Determine permissions
    let permissions: SandboxPermissions;
    if (options.sandboxConfig) {
      try {
        permissions = loadConfigFromFile(options.sandboxConfig);
        console.log(`[terminal-toolkit] Loaded sandbox config from ${options.sandboxConfig}`);
      } catch (error) {
        console.error(`[terminal-toolkit] Failed to load sandbox config: ${error}`);
        process.exit(1);
      }
    } else {
      // Interactive permission prompt
      try {
        permissions = await promptForPermissions();
      } catch (error) {
        if (error instanceof Error && error.message === "cancelled") {
          console.log("[terminal-toolkit] Cancelled.");
          process.exit(0);
        }
        throw error;
      }
    }

    // Initialize sandbox
    const status = await sandboxController.initialize(permissions);
    sandboxEnabled = status.enabled;

    if (status.enabled) {
      console.log(`[terminal-toolkit] Sandbox enabled (${status.platform})`);
    } else {
      // If we get here, something unexpected failed during initialization
      console.error(`[terminal-toolkit] Error: Failed to initialize sandbox: ${status.reason}`);
      console.error("[terminal-toolkit] Please run without the --sandbox flag or fix the issue above.");
      process.exit(1);
    }
  }

  // Generate startup banner
  const startupBanner = getBanner({
    socketPath,
    cols,
    rows,
    shell,
    sandboxEnabled,
  });

  // Create terminal manager (prompt customization handled in session.ts)
  const manager = new TerminalManager({
    mode: "interactive",
    role: "server",
    cols,
    rows,
    shell: options.shell,
    login: options.login,
    startupBanner,
    sandboxController,
    record: options.record,
    recordDir: options.recordDir,
    recordFormat: options.recordFormat,
    idleTimeLimit: options.idleTimeLimit,
    maxDuration: options.maxDuration,
    inactivityTimeout: options.inactivityTimeout,
    maxSessions: options.maxSessions,
    sessionIdleTimeout: options.sessionIdleTimeout,
  });

  // Get the session and set up interactive I/O
  const session = await manager.initSession();

  // Track if we've shown the banner (for Windows, show after shell init)
  let bannerShown = false;
  const isWindows = process.platform === "win32";

  // Pipe PTY output to stdout
  session.onData((data) => {
    process.stdout.write(data);

    // On Windows, show banner after first prompt appears
    if (isWindows && !bannerShown && data.includes("⚡")) {
      bannerShown = true;
      process.stdout.write("\n" + startupBanner + "\n");
      // Send Enter to get a fresh prompt
      session.write("\r");
    }
  });

  // On non-Windows, banner is shown via shell rc file
  if (!isWindows) {
    bannerShown = true;
  }

  // Handle PTY exit
  session.onExit(async (code) => {
    // Finalize recordings and get results
    const recordings = await manager.finalizeRecordings(code);

    console.log(`\n[terminal-toolkit] Shell exited with code ${code}`);

    // Show recording info if any were saved
    const savedRecordings = recordings.filter(r => r.saved);
    if (savedRecordings.length > 0) {
      console.log('\nRecordings saved:');
      for (const rec of savedRecordings) {
        console.log(`  ${rec.path}`);
      }
      console.log('\nPlay with: asciinema play <file>');
      console.log('Install:   pip install asciinema  or  brew install asciinema');
    }

    await cleanupAsync();
    process.exit(code);
  });

  // Set up raw mode for stdin if it's a TTY
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  process.stdin.resume();

  // Pipe stdin directly to PTY
  process.stdin.on("data", (data) => {
    session.write(data.toString());
  });

  // Handle terminal resize
  process.stdout.on("resize", () => {
    const newCols = process.stdout.columns || cols;
    const newRows = process.stdout.rows || rows;
    session.resize(newCols, newRows);
  });

  const setClientTitle = createClientTitleSetter((data) => {
    process.stdout.write(data);
  });

  // Start tool proxy socket server. Listening can fail asynchronously if
  // another instance claims the path between the attach probe and listen().
  let releaseClaim = trySocketClaim(socketPath);
  for (let attempt = 0; !releaseClaim && attempt < 100; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    releaseClaim = trySocketClaim(socketPath);
  }
  if (!releaseClaim) {
    await manager.disposeAsync();
    throw new Error("Socket ownership claim timed out");
  }
  const socketServer = createToolProxyServer(socketPath, manager, ({ title }) => {
    setClientTitle(title);
    if (title) manager.setTitle(title);
  }, options.piExtraOperators);

  try {
    await new Promise<void>((resolve, reject) => {
      if (socketServer.listening) return resolve();
      socketServer.once("listening", resolve);
      socketServer.once("error", reject);
    });
  } catch (error) {
    socketServer.close();
    await manager.disposeAsync();
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
      releaseClaim();
      if (!options.sandbox && await tryAttachInteractive(socketPath)) return;
      throw new Error(`Socket ${socketPath} is already bound but cannot be reached; the owning server may have lost its socket path. Restart that server before retrying.`, { cause: error });
    }
    throw error;
  } finally {
    releaseClaim();
  }

  // Only the server that successfully bound the socket may remove its path.
  // Checking inode prevents deleting a replacement socket owned by another process.
  // Windows named pipes are released by closing the listener; there is
  // no filesystem inode to inspect or unlink. Keep the Unix ownership guard.
  const ownedSocket = process.platform === "win32" ? undefined : fs.statSync(socketPath);
  let cleaned = false;
  function unlinkOwnedSocket() {
    if (!ownedSocket) return;
    try {
      const current = fs.statSync(socketPath);
      if (current.dev === ownedSocket.dev && current.ino === ownedSocket.ino) {
        fs.unlinkSync(socketPath);
      }
    } catch { /* Already gone or replaced. */ }
  }
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    executionManager.cancelAll();
    manager.dispose();
    socketServer.close();
    unlinkOwnedSocket();
  }
  let cleanupPromise: Promise<void> | undefined;
  function cleanupAsync(): Promise<void> {
    if (cleanupPromise) return cleanupPromise;
    if (cleaned) return Promise.resolve();
    cleaned = true;
    socketServer.close();
    unlinkOwnedSocket();
    return cleanupPromise = Promise.all([manager.disposeAsync(), executionManager.shutdown()]).then(() => undefined);
  }

  // Handle signals
  process.on("SIGINT", () => {
    // Pass Ctrl+C to the shell instead of exiting
    session.write("\x03");
  });

  process.on("SIGTERM", () => {
    cleanupAsync().then(() => process.exit(0));
  });

  process.on("exit", () => {
    cleanup();
  });

}

main().catch((error) => {
  console.error("Failed to start:", error);
  process.exit(1);
});

/**
 * Attach a TTY to an existing interactive server. The original server keeps
 * its existing stdin/stdout wiring and lifecycle; closing this client only
 * closes its own socket.
 */
async function tryAttachInteractive(socketPath: string): Promise<boolean> {
  if (process.platform !== "win32") {
    try { assertSecureSocket(socketPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
  }
  const socket = net.createConnection(socketPath);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
  } catch (error) {
    socket.destroy();
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ECONNREFUSED") return false;
    throw error;
  }

  const reader = new NdjsonReader(MAX_SOCKET_RESPONSE_BYTES, new FrameBudget(MAX_SOCKET_RESPONSE_BYTES));
  let attached = false;
  let closed = false;
  const detach = () => {
    if (closed) return;
    restore();
    socket.end();
    process.stdout.write("\r\n[terminal-toolkit] Detached\r\n");
  };
  const restore = () => {
    if (closed) return;
    closed = true;
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause();
  };
  socket.on("data", (chunk) => {
    let lines: string[];
    try { lines = reader.push(chunk); }
    catch { reader.close(); socket.destroy(); return; }
    for (const line of lines) {
      if (!line) continue;
      try {
        const message = JSON.parse(line);
        if (message.id === 1 && message.result) {
          attached = true;
          const { snapshot, cursor } = message.result;
          process.stdout.write("\x1b[2J\x1b[H" + snapshot + "\x1b[0m");
          if (cursor) process.stdout.write(`\x1b[${cursor.y + 1};${cursor.x + 1}H`);
        } else if (message.event === "output") {
          process.stdout.write(message.data);
        }
      } catch { /* Ignore malformed frames. */ }
    }
  });
  socket.on("close", () => {
    reader.close();
    restore();
    if (attached) process.stdout.write("\n[terminal-toolkit] Detached (server disconnected)\n");
  });
  socket.on("error", (error) => {
    restore();
    console.error("[terminal-toolkit] Interactive socket error:", error.message);
  });
  socket.write(JSON.stringify({ id: 1, method: "attach" }) + "\n");
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on("data", (data: Buffer) => {
    // Ctrl-] (0x1d) detaches only this client, never the server shell.
    const detachAt = data.indexOf(0x1d);
    const input = detachAt === -1 ? data : data.subarray(0, detachAt);
    if (input.length && !socket.destroyed) {
      const frame = JSON.stringify({ id: 0, method: "input", params: { data: input.toString() } }) + "\n";
      if (Buffer.byteLength(frame) > MAX_SOCKET_PENDING_BYTES - socket.writableLength) socket.destroy();
      else socket.write(frame);
    }
    if (detachAt !== -1) detach();
  });
  process.stdout.on("resize", () => {
    if (!socket.destroyed) socket.write(JSON.stringify({ id: 0, method: "terminalResize", params: { cols: process.stdout.columns, rows: process.stdout.rows } }) + "\n");
  });
  process.once("SIGTERM", () => { restore(); socket.destroy(); });
  process.once("exit", restore);
  return true;
}
