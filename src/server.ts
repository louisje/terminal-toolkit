import { installConnectionContext } from "./connectionContext.js";
import { initializeRuntimeRegistry } from "./runtime/registry.js";
import { exec } from "child_process";
import { enableInitializeExperiment } from "./initializeExperiment.js";
import { enableToolsListChangedExperiment } from "./toolsListChangedExperiment.js";
import { enableMcpEventsExperiment } from "./mcpEventsExperiment.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { TerminalManager } from "./terminal/index.js";
import { VERSION } from "./utils/version.js";
import { registerTools } from "./tools/index.js";
import { registerPrompts } from "./prompts/index.js";
import { registerSkills, logSkillsOnStartup } from "./skills.js";
import { installStdioShutdownHandlers } from "./utils/shutdown.js";
import { executionManager } from "./tools/runtime.js";

export interface ServerOptions {
  experimentInitialize?: boolean;
  experimentToolsListChanged?: boolean;
  experimentMcpEvents?: boolean;
  cols?: number;
  rows?: number;
  shell?: string;
  login?: boolean;
  tmux?: boolean | string;
  title?: string;
  maxSessions?: number;
  sessionIdleTimeout?: number;
    piExtraOperators?: boolean;
  codemode?: boolean;
  skills?: boolean;
}

export function createServerWithManager(manager: TerminalManager, piExtraOperators = true, codemode = false, skills = false): Server {
  initializeRuntimeRegistry(manager, manager.getExplicitShell());
  const server = new Server(
    {
      name: "terminal-toolkit",
      version: VERSION,
    },
    {
      capabilities: {
        logging: {},
        tools: {},
        prompts: {},
        resources: {},
        extensions: { "io.modelcontextprotocol/skills": {} },
      },
    }
  );

  installConnectionContext(server);
  registerTools(server, manager, piExtraOperators, codemode, skills);
  registerPrompts(server);
  registerSkills(server);

  return server;
}

/**
 * Create and configure the MCP server with a new terminal manager
 */
export function createServer(options: ServerOptions = {}): {
  server: Server;
  manager: TerminalManager;
} {
  const manager = new TerminalManager({
    mode: "headless",
    role: "server",
    cols: options.cols,
    rows: options.rows,
    shell: options.shell,
    login: options.login,
    maxSessions: options.maxSessions,
    sessionIdleTimeout: options.sessionIdleTimeout,
  });

  const server = createServerWithManager(manager, options.piExtraOperators, options.codemode, options.skills);
  if (options.experimentInitialize) enableInitializeExperiment(server);
  if (options.experimentToolsListChanged) enableToolsListChangedExperiment(server);
  if (options.experimentMcpEvents) {
    server.registerCapabilities({ events: {} } as Parameters<Server["registerCapabilities"]>[0]);
    enableMcpEventsExperiment(server);
  }

  return { server, manager };
}

/**
 * Connect an MCP server to a transport
 */
export async function connectServer(server: Server, transport: Transport): Promise<void> {
  await server.connect(transport);
  // Diagnostics must not delay the MCP handshake.
  if (process.env.TERMINAL_TOOLKIT !== "1") {
    void logSkillsOnStartup().catch(error => console.error("[Terminal Toolkit] Skills startup:", error));
  }
}

function serverShutdownDiagnostic(stage: string): void {
  if (process.env.NODE_ENV === "test" && process.env.TERMINAL_TOOLKIT_SHUTDOWN_DIAGNOSTICS === "1") {
    console.error(`[tt-server-shutdown] ${JSON.stringify({ stage, pid: process.pid })}`);
  }
}

/**
 * Start the MCP server with stdio transport (legacy mode)
 */
export async function startServer(options: ServerOptions = {}): Promise<void> {
  const { server, manager } = createServer(options);

  // Install BEFORE initSession(): that call spawns the PTY, so a signal
  // arriving mid-spawn would otherwise orphan the shell. This is also the only
  // path that can reach dispose() during startup, which is what makes the
  // `disposed` guard in TerminalManager live rather than dead code.
  installStdioShutdownHandlers({
    cleanup: () => {
      // disposeAsync() runs its synchronous kill prefix immediately, then waits
      // for the owned PTY exit event before this shutdown path completes. The
      // exit fallback still runs the synchronous dispose prefix. finalizeRecordings()
      // starts before disposal so its synchronous write setup is preserved.
      // The shell has NOT exited — the client detached — so report exitCode
      // null and a shutdown stop reason, not a fabricated clean exit.
      serverShutdownDiagnostic("recordings.finalize.begin");
      const finalized = manager.finalizeRecordings(null, "server_shutdown").then((metadata) => {
        serverShutdownDiagnostic("recordings.finalize.complete");
        return metadata;
      }, (error) => {
        serverShutdownDiagnostic("recordings.finalize.error");
        throw error;
      });
      serverShutdownDiagnostic("terminal-manager.dispose.begin");
      const disposed = manager.disposeAsync().then(() => {
        serverShutdownDiagnostic("terminal-manager.dispose.complete");
      }, (error) => {
        serverShutdownDiagnostic("terminal-manager.dispose.error");
        throw error;
      });
      serverShutdownDiagnostic("execution-manager.shutdown.begin");
      const executions = executionManager.shutdown().then(() => {
        serverShutdownDiagnostic("execution-manager.shutdown.complete");
      }, (error) => {
        serverShutdownDiagnostic("execution-manager.shutdown.error");
        throw error;
      });
      return Promise.all([finalized, disposed, executions]).then(() => {
        serverShutdownDiagnostic("cleanup.complete");
      });
    },
  });

  // Eagerly initialize the terminal session so tools can use it immediately
  const session = await manager.initSession();

  // Auto-connect to tmux if --tmux is specified
  if (options.tmux) {
    const tmuxTarget = typeof options.tmux === 'string' ? options.tmux : '0';
    const tmuxName = options.title?.toLowerCase();

    // Wait for shell to be ready (prompt indicator appears) before sending tmux commands
    const sendTmuxCommands = () => {
      if (tmuxName) {
        console.error(`[terminal-toolkit] Auto-connecting to tmux session group (target: ${tmuxTarget}, name: ${tmuxName})...`);
        session.write(`tmux new -A -t ${tmuxTarget} -s ${tmuxName} \\; if-shell 'tmux select-window -t ${tmuxName}:${tmuxName}' '' 'new-window -n ${tmuxName}'\n`);
        setTimeout(() => {
          exec(`tmux list-clients -F '#{client_tty}' | sort | uniq | while read tty; do tmux display-message -d 5000 -c "$tty" ' 🔔 terminal-toolkit (${tmuxName}) connected'; done`);
        }, 1000);
      } else {
        console.error(`[terminal-toolkit] Auto-connecting to tmux session '${tmuxTarget}'...`);
        session.write(`tmux new -A -t ${tmuxTarget}\n`);
      }
    };

    // Listen for the prompt indicator to know shell is ready
    let promptSeen = false;
    session.onData((data) => {
      if (!promptSeen && data.includes('\u26a1 mcp')) {
        promptSeen = true;
        // Small delay to ensure prompt is fully rendered
        setTimeout(sendTmuxCommands, 100);
      }
    });
  }

  const transport = new StdioServerTransport();
  await connectServer(server, transport);
}
