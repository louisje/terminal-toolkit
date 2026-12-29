import { installExecutionLogging, parseExecutionLog } from "./runtime/executionLogging.js";
import { NdjsonReader, FrameBudget, MAX_SOCKET_RESPONSE_BYTES, MAX_SOCKET_REQUEST_BYTES, MAX_SOCKET_REQUESTS_PER_CONNECTION, MAX_SOCKET_PENDING_BYTES } from "./transport/ndjson.js";
import { prepareSocketPath, assertSecureSocket } from "./utils/socketSecurity.js";
import { installTimeoutWarning, timeoutWarningScope } from "./runtime/timeoutWarning.js";
import * as net from "net";
import { trySocketClaim } from "./utils/socketClaim.js";
import { installConnectionContext } from "./connectionContext.js";
import { createRequestContext, requestContextStorage, type RequestContext } from "./requestContext.js";
import * as fs from "fs";
import { TerminalManager } from "./terminal/index.js";
import { createToolProxyServer } from "./transport/index.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VERSION } from "./utils/version.js";
import { enableInitializeExperiment } from "./initializeExperiment.js";
import { enableToolsListChangedExperiment } from "./toolsListChangedExperiment.js";
import { enableMcpEventsExperiment } from "./mcpEventsExperiment.js";
import { skillDiscoveryDefinitions, handleSkillDiscovery } from './tools/skillDiscovery.js';
import { registerSkills, logSkillsOnStartup } from "./skills.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { getMcpToolDefinitions, getCodemodeToolDefinitions } from "./tools/definitions.js";
import { runCodemodeWithDispatch, codemodeDefinition } from "./tools/codemode.js";
import { withToolWatchdog } from "./tools/watchdog.js";
import { limitResponseForTool } from "./tools/outputLimit.js";
import { isResultPath } from "./tools/resultStore.js";
import { handleOperatorTool } from "./tools/operators.js";
import { executionManager } from "./tools/runtime.js";
import { handleExtraOperatorTool } from "./tools/extra-operators.js";
import { handleGetToolStat } from "./tools/getToolStat.js";
import { trackCall } from "./tools/stats.js";
import { installStdioShutdownHandlers } from "./utils/shutdown.js";

interface SocketRequest {
  id: number;
  method: string;
  params?: Record<string, unknown>;
  requestContext?: RequestContext;
  executionLogging?: boolean;
}

interface SocketResponse {
  id: number;
  result?: unknown;
  error?: { message: string };
}

interface McpClientModeOptions {
  requireNew?: boolean;
  experimentInitialize?: boolean;
  experimentToolsListChanged?: boolean;
  experimentMcpEvents?: boolean;
  title?: string;
    piExtraOperators?: boolean;
  codemode?: boolean;
  skills?: boolean;
  shell?: string;
  cols?: number;
  rows?: number;
  login?: boolean;
  maxSessions?: number;
  sessionIdleTimeout?: number;
}

type SocketRequestSender = (
  method: string,
  params?: Record<string, unknown>
) => Promise<unknown>;
export async function notifyClientConnected(
  sendRequest: SocketRequestSender,
  options: { title?: string; piOperators?: boolean; piExtraOperators?: boolean }
): Promise<void> {
  const params = options.title === undefined && options.piExtraOperators === undefined
    ? undefined
    : {
        ...(options.title === undefined ? {} : { title: options.title }),
                ...(options.piExtraOperators === undefined ? {} : { piExtraOperators: options.piExtraOperators }),
      };
  await sendRequest("clientConnected", params);
}

/**
 * MCP Client Mode - connects to existing terminal socket and serves MCP over stdio
 */
export async function startMcpClientMode(
  socketPath: string,
  options: McpClientModeOptions = {}
): Promise<void> {
  // Keep the MCP stdio transport alive across socket server restarts.
  let socket: net.Socket | undefined;
  let ownedManager: TerminalManager | undefined;
  let ownedServer: net.Server | undefined;
  let ownedSocketIdentity: { dev: number; ino: number } | undefined;
  let reconnecting = false;
  let stopped = false;
  const isRemoteClient = () => !ownedServer;
  const pendingRequests = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let requestId = 0;
  const unavailable = () => new Error("Socket server unavailable; reconnecting");
  const failPending = () => {
    for (const pending of pendingRequests.values()) pending.reject(unavailable());
    pendingRequests.clear();
  };
  const releaseOwned = () => {
    ownedServer?.close();
    ownedManager?.dispose();
    ownedServer = undefined;
    ownedManager = undefined;
    if (ownedSocketIdentity) {
      try {
        const current = fs.statSync(socketPath);
        if (current.dev === ownedSocketIdentity.dev && current.ino === ownedSocketIdentity.ino) fs.unlinkSync(socketPath);
      } catch { /* Already removed or replaced. */ }
    }
    ownedSocketIdentity = undefined;
  };
  const shutdownState = installStdioShutdownHandlers({ cleanup: () => {
    stopped = true;
    socket?.destroy();
    failPending();
    const ownsExecutions = !!ownedServer;
    const runtimeShutdown = ownsExecutions ? executionManager.shutdown() : undefined;
    releaseOwned();
    return runtimeShutdown;
  } });

  let proxyMode: import("./requestContext.js").StdioForwardingMode | undefined;
  function attachSocket(next: net.Socket): void {
    socket = next;
    if (proxyMode) void sendRequest("connectionMode", { mode: proxyMode }).catch(() => {});
    const reader = new NdjsonReader(MAX_SOCKET_RESPONSE_BYTES, new FrameBudget(MAX_SOCKET_RESPONSE_BYTES));
    next.on("data", (data: Buffer) => {
      try {
        for (const line of reader.push(data)) {
          if (!line.trim()) continue;
          const response = JSON.parse(line) as SocketResponse & { event?: string; data?: unknown };
          if (response.event === "execution.logging") {
            const event = parseExecutionLog(response.data);
            if (socket === next && logging?.enabled() && event) logging.publish(event);
            continue;
          }
          const pending = pendingRequests.get(response.id);
          if (!pending) continue;
          pendingRequests.delete(response.id);
          if (response.error) pending.reject(new Error(response.error.message));
          else pending.resolve(response.result);
        }
      } catch { reader.close(); next.destroy(); }
    });
    next.on("error", (error) => console.error("Socket error:", error.message));
    next.on("close", () => {
      reader.close();
      if (socket !== next) return;
      socket = undefined;
      failPending();
      if (!stopped && !shutdownState.isShuttingDown()) void reconnect();
    });
  }

  async function establish(allowTakeover: boolean, requireNew = false): Promise<net.Socket> {
    // Both the initial probe and the check under the existing claim must
    // refuse a live listener when this launch requested its own server.
    const existingServer = async () => {
      const connected = await connectToSocket(socketPath);
      if (!requireNew) return connected;
      connected.destroy();
      throw new Error("Socket already active. Check terminal-toolkit status, choose another --socket or omit --require-new to share.");
    };
    try { return await existingServer(); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!allowTakeover || (code !== "ENOENT" && code !== "ECONNREFUSED" && code !== "ENOTSOCK")) throw error;
      const releaseClaim = trySocketClaim(socketPath);
      if (!releaseClaim) throw new Error("Socket ownership claim in progress");
      try {
        // Recheck under the claim, including the initial ENOENT case.
        try { return await existingServer(); }
        catch (retryError) {
          const retryCode = (retryError as NodeJS.ErrnoException).code;
          if (retryCode !== "ENOENT" && retryCode !== "ECONNREFUSED" && retryCode !== "ENOTSOCK") throw retryError;
        }
        // Only reclaim a stale pathname after verifying no server accepts connections.
        if (process.platform !== "win32") {
          let stale: { dev: number; ino: number } | undefined;
          try { const stat = assertSecureSocket(socketPath); stale = { dev: stat.dev, ino: stat.ino }; }
          catch (statError) { if ((statError as NodeJS.ErrnoException).code !== "ENOENT") throw statError; }
          try { await connectToSocket(socketPath).then(s => { s.destroy(); throw new Error("Server recovered"); }); }
          catch (retryError) {
            const retryCode = (retryError as NodeJS.ErrnoException).code;
            if (retryCode !== "ENOENT" && retryCode !== "ECONNREFUSED" && retryCode !== "ENOTSOCK") throw retryError;
          }
          try {
            const current = assertSecureSocket(socketPath);
            if (stale && current.dev === stale.dev && current.ino === stale.ino) fs.unlinkSync(socketPath);
          } catch { /* Another client may have claimed it. */ }
        }
        const manager = new TerminalManager({
          mode: "interactive", role: "server", shell: options.shell,
          cols: options.cols, rows: options.rows, login: options.login,
          maxSessions: options.maxSessions, sessionIdleTimeout: options.sessionIdleTimeout,
        });
        const server = createToolProxyServer(socketPath, manager, undefined, options.piExtraOperators);
        try {
          if (!server.listening) await new Promise<void>((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
          });
          ownedManager = manager;
          ownedServer = server;
          if (process.platform !== "win32") {
            const stat = fs.statSync(socketPath);
            ownedSocketIdentity = { dev: stat.dev, ino: stat.ino };
          }
          // Windows named pipes have no filesystem identity; server.close()
          // releases the listener without stat/unlink.
          return await connectToSocket(socketPath);
        } catch (startupError) {
          server.close();
          manager.dispose();
          // Another client may have won the bind race. Connect to that owner.
          if (!requireNew && (startupError as NodeJS.ErrnoException).code === "EADDRINUSE") {
            return connectToSocket(socketPath);
          }
          throw startupError;
        }
      } finally { releaseClaim(); }
    }
  }

  async function reconnect(): Promise<void> {
    if (reconnecting || stopped) return;
    reconnecting = true;
    let attempt = 0;
    while (!stopped && !shutdownState.isShuttingDown() && !socket) {
      try {
        const next = await establish(attempt >= 3);
        if (stopped) { next.destroy(); break; }
        attachSocket(next);
        console.error("[terminal-toolkit] Socket reconnected");
        void notifyClientConnected(sendRequest, { title: options.title, piExtraOperators: options.piExtraOperators }).catch(() => {});
        break;
      } catch (error) {
        if (attempt === 0) console.error("[terminal-toolkit] Socket disconnected; reconnecting", error);
        const delay = Math.min(30000, attempt === 0 ? 1000 : 1000 * 2 ** Math.min(attempt, 5));
        await new Promise<void>(resolve => setTimeout(resolve, delay));
        attempt++;
      }
    }
    reconnecting = false;
  }

  try { attachSocket(await establish(true, options.requireNew)); }
  catch (error) {
    if (options.requireNew) throw error;
    console.error("[terminal-toolkit] Initial socket unavailable; retrying:", error);
    void reconnect();
  }

  // Create MCP server
  const server = new Server(
    {
      name: "terminal-toolkit",
      version: VERSION,
    },
    {
      capabilities: {
        logging: {},
        tools: options.experimentToolsListChanged ? { listChanged: true } : {},
        resources: {},
        ...(options.experimentMcpEvents ? { events: {} } : {}),
        extensions: { "io.modelcontextprotocol/skills": {} },
      },
    }
  );

  installConnectionContext(server, mode => {
    proxyMode = mode;
    if (socket && !socket.destroyed) void sendRequest("connectionMode", { mode: mode ?? null }).catch(() => {});
  });
  const logging = installExecutionLogging(server);
  const withWarning = installTimeoutWarning(server);
  if (options.experimentInitialize) enableInitializeExperiment(server);

  if (options.experimentToolsListChanged) enableToolsListChangedExperiment(server);
  if (options.experimentMcpEvents) enableMcpEventsExperiment(server);

  // Helper to send request to interactive terminal
  async function sendRequest(
    method: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    if (!socket || socket.destroyed) throw unavailable();
    if (pendingRequests.size >= MAX_SOCKET_REQUESTS_PER_CONNECTION) throw new Error("Socket request capacity exceeded");
    const activeSocket = socket;
    const writeControl = (frame: string): void => {
      if (Buffer.byteLength(frame) > MAX_SOCKET_PENDING_BYTES - activeSocket.writableLength) { activeSocket.destroy(); return; }
      if (!activeSocket.destroyed) activeSocket.write(frame);
    };
    const id = ++requestId;
    const request: SocketRequest = { id, method, params, requestContext: requestContextStorage.getStore(), ...(logging?.enabled() ? { executionLogging: true } : {}) };

    return new Promise((resolve, reject) => {
      if (signal?.aborted) { reject(new Error("Tool call aborted")); return; }
      const warning = timeoutWarningScope.getStore();
      const onWarning = () => {
        if (pendingRequests.has(id) && !activeSocket.destroyed) writeControl(JSON.stringify({ id: ++requestId, method: "responseTimeoutWarning", params: { requestId: id } }) + "\n");
      };
      const cleanup = () => { signal?.removeEventListener("abort", abort); warning?.removeEventListener("abort", onWarning); };
      const abort = () => {
        if (!pendingRequests.delete(id)) return;
        writeControl(JSON.stringify({ id: ++requestId, method: "cancel", params: { requestId: id } }) + "\n");
        cleanup();
        reject(new Error("Tool call aborted"));
      };
      signal?.addEventListener("abort", abort, { once: true });
      const frame = JSON.stringify(request) + "\n";
      if (Buffer.byteLength(frame) > MAX_SOCKET_REQUEST_BYTES ||
          Buffer.byteLength(frame) > MAX_SOCKET_PENDING_BYTES - activeSocket.writableLength) {
        cleanup(); reject(new Error("Socket request exceeds frame or output budget")); return;
      }
      pendingRequests.set(id, { resolve: value => { cleanup(); resolve(value); }, reject: error => { cleanup(); reject(error); } });
      activeSocket.write(frame, (error) => {
        if (error) {
          pendingRequests.delete(id);
          cleanup();
          reject(error);
        }
      });
      warning?.addEventListener("abort", onWarning, { once: true });
      if (warning?.aborted) onWarning();
    });
  }

  // Adapt session metadata for this MCP endpoint, including codemode dispatch.
  async function dispatchTool(method: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return trackCall(method, () => withToolWatchdog(method, async (callSignal) => {
    if (method === "getToolStat") {
      return { content: [{ type: "text" as const, text: JSON.stringify(await handleGetToolStat(params ?? {})) }] };
    }
    const virtualPath = typeof params?.path === "string" && isResultPath(params.path);
    if (virtualPath && ["write", "edit", "mkdir", "removeFile", "moveFile"].includes(method)) throw new Error("Virtual paths are read-only");
    const result = virtualPath && ["read", "statFile"].includes(method) ? await handleOperatorTool(method, params, undefined, callSignal)
      : virtualPath && ["grep", "list", "find"].includes(method) ? await handleExtraOperatorTool(method, params, callSignal)
      : await sendRequest(method, params, callSignal);
    if (method !== "listSessions" || !isRemoteClient()) return result;
    const response = result as { content?: Array<{ type: string; text?: string }> };
    return { ...response, content: response.content?.map(item => {
      if (item.type !== "text" || !item.text) return item;
      try {
        const listing = JSON.parse(item.text);
        for (const session of listing.sessions ?? []) {
          if (session.isDefault) session.role = "client";
        }
        return { ...item, text: JSON.stringify(listing, null, 2) };
      } catch { return item; }
    }) };
    }, signal), signal, result => Boolean(result && typeof result === "object" && "isError" in result && result.isError));
  }

  registerSkills(server);

  // Register list tools handler
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: options.codemode ? [codemodeDefinition] : [...getMcpToolDefinitions(options.piExtraOperators), ...(options.skills ? skillDiscoveryDefinitions : [])],
  }));

  // Register call tool handler - proxy to socket
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    const context = createRequestContext(request.params._meta);
    if (proxyMode) { delete context.stdioForwardingMode; delete context.modeSource; }

    return withWarning(extra.requestId, name, () => requestContextStorage.run(context, async () => {
    try {
      const result = options.codemode
        ? name === "codemode"
          ? await trackCall("codemode", () => runCodemodeWithDispatch(args, getCodemodeToolDefinitions(options.piExtraOperators),
              (tool, params, signal) => dispatchTool(tool, params, signal), extra.signal, options.skills), extra.signal, result => result.isError === true)
          : (() => { throw new Error(`Unknown tool: ${name}`); })()
        : limitResponseForTool(name, await (options.skills && (name === 'searchSkills' || name === 'describeSkill') ? trackCall(name, () => withToolWatchdog(name, () => handleSkillDiscovery(name, args), extra.signal), extra.signal) : dispatchTool(name, args as Record<string, unknown>, extra.signal)) as { content?: Array<{ type: string; text?: string }> });
      return result as {
        content: Array<{ type: "text"; text: string }>;
        isError?: boolean;
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        content: [
          {
            type: "text" as const,
            text: `Error: ${message}`,
          },
        ],
        isError: true,
      };
    }
    }));
  });

  // Connect MCP server to stdio
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // Diagnostics must not delay the MCP handshake.
  if (process.env.TERMINAL_TOOLKIT !== "1") {
    void logSkillsOnStartup().catch(error => console.error("[Terminal Toolkit] Skills startup:", error));
  }

  // Notify the interactive terminal without blocking MCP startup.
  void notifyClientConnected(sendRequest, { title: options.title, piExtraOperators: options.piExtraOperators }).catch((error) => {
    console.error("Warning: Failed to notify interactive terminal about client connection:", error);
  });
}

/**
 * Connect to the interactive terminal's socket
 */
function connectToSocket(socketPath: string): Promise<net.Socket> {
  if (process.platform !== "win32") {
    try { prepareSocketPath(socketPath); assertSecureSocket(socketPath); }
    catch (error) { return Promise.reject(error); }
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}
