import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { StdioForwardingMode } from "./requestContext.js";

export function parseForwardingMode(meta: unknown): StdioForwardingMode | undefined {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return undefined;
  const value = (meta as Record<string, unknown>)["terminal-toolkit/stdioForwardingMode"];
  return value === "serialized" || value === "multiplexed" ? value : undefined;
}

// Each MCP server instance owns one logical connection. Capture only successful
// initializes, including those handled by the initialize experiment.
const modes = new WeakMap<Server, StdioForwardingMode>();
export function connectionMode(server: Server) { return modes.get(server); }
export function installConnectionContext(server: Server, changed?: (mode?: StdioForwardingMode) => void): void {
  const sdk = server as unknown as { _oninitialize: (input: unknown) => Promise<Record<string, unknown>> };
  const initialize = sdk._oninitialize.bind(server);
  sdk._oninitialize = async input => {
    const result = await initialize(input);
    const mode = parseForwardingMode((input as { params?: { _meta?: unknown } })?.params?._meta);
    if (mode) modes.set(server, mode); else modes.delete(server);
    changed?.(mode);
    return result;
  };
}
