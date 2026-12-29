import { executionLoggingScope, installExecutionLogging } from "../runtime/executionLogging.js";
import { initializeRuntimeRegistry } from "../runtime/registry.js";
import { handleMemoryLifecycle } from "./memoryLifecycle.js";
import { installTimeoutWarning } from "../runtime/timeoutWarning.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { connectionMode } from "../connectionContext.js";
import { createRequestContext, requestContextStorage } from "../requestContext.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { TerminalManager } from "../terminal/index.js";
import { getMcpToolDefinitions } from "./definitions.js";
import { runCodemode, codemodeDefinition } from "./codemode.js";
import { handleOperatorTool } from "./operators.js";
import { handleRuntimeManagement } from "./runtime.js";
import { handleExtraOperatorTool } from "./extra-operators.js";

import { handleType } from "./type.js";
import { handleSendKey } from "./sendKey.js";
import { handleSleep } from "./sleep.js";
import { handleGetContent } from "./getContent.js";
import { handleGetBufferInfo } from "./getBufferInfo.js";
import { handleScreenshot } from "./screenshot.js";
import { handleStartRecording } from "./startRecording.js";
import { handleStopRecording } from "./stopRecording.js";
import { handleCreateSession } from "./createSession.js";
import { handleListSessions } from "./listSessions.js";
import { handleDestroySession } from "./destroySession.js";
import { handleResize } from "./resize.js";
import { handleGetClipboard } from "./getClipboard.js";
import { handleSetClipboard } from "./setClipboard.js";
import { handleNotify } from "./notify.js";
import { handleSystemInfo } from "./systemInfo.js";
import { handleGetToolStat } from "./getToolStat.js";
import { trackCall } from "./stats.js";
import { withToolWatchdog } from "./watchdog.js";

import { skillDiscoveryDefinitions, handleSkillDiscovery } from './skillDiscovery.js';
import { limitResponseForTool } from "./outputLimit.js";

export function registerTools(server: Server, manager: TerminalManager, piExtraOperators = true, codemode = false, skills = false): void {
  const withWarning = installTimeoutWarning(server);
  const logging = installExecutionLogging(server);
  // Register list tools handler
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: codemode ? [codemodeDefinition] : [...getMcpToolDefinitions(piExtraOperators), ...(skills ? skillDiscoveryDefinitions : [])],
  }));

  // Register call tool handler
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const { name, arguments: args } = request.params;
    return withWarning(extra.requestId, name, () => executionLoggingScope.run(logging.enabled() ? logging.publish : undefined, () => requestContextStorage.run({ ...createRequestContext(request.params._meta), ...(connectionMode(server) ? { stdioForwardingMode: connectionMode(server), modeSource: "initialize-metadata" as const } : {}) }, async () => {
    try {
      if (codemode) {
        if (name !== "codemode") throw new Error(`Unknown tool: ${name}`);
        return await trackCall("codemode", () => runCodemode(manager, args, piExtraOperators, extra.signal, skills), extra.signal, result => result.isError === true);
      }
      if (skills && (name === 'searchSkills' || name === 'describeSkill')) return limitResponseForTool(name, await trackCall(name, () => withToolWatchdog(name, () => handleSkillDiscovery(name, args), extra.signal), extra.signal));
      return limitResponseForTool(name, await dispatchTool(manager, name, args, piExtraOperators, extra.signal));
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
    })));
  });
}

export async function dispatchTool(manager: TerminalManager, name: string, args: unknown, piExtraOperators = true, signal?: AbortSignal) {
  return trackCall(name, () => withToolWatchdog(name, callSignal => dispatchToolUntracked(manager, name, args, piExtraOperators, callSignal), signal), signal, result => Boolean(result && typeof result === "object" && "isError" in result && result.isError));
}

async function dispatchToolUntracked(manager: TerminalManager, name: string, args: unknown, piExtraOperators = true, signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Tool call aborted");
  switch (name) {
    case "list":
    case "grep":
    case "find":
      if (!piExtraOperators) throw new Error("Unknown tool: " + name);
      return await handleExtraOperatorTool(name, args, signal);
    case "incarnate":
    case "reincarnate":
      return handleMemoryLifecycle(name, args, signal);
    case "listExecutions":
    case "getExecution":
    case "waitExecution":
    case "cancelExecution":
    case "removeExecution":
      return await handleRuntimeManagement(name, args, signal);
    case "mkdir":
    case "removeFile":
    case "moveFile":
    case "statFile":
    case "read":
    case "write":
    case "edit":
    case "execute":
            return await handleOperatorTool(name, args, initializeRuntimeRegistry(manager, manager.getExplicitShell()), signal);
    case "type":
      return await handleType(manager, args);

    case "sendKey":
      return handleSendKey(manager, args);

    case "sleep":
      return await handleSleep(manager, args, signal);

    case "getContent":
      return await handleGetContent(manager, args);

    case "getBufferInfo":
      return handleGetBufferInfo(manager, args);

    case "takeScreenshot":
      return handleScreenshot(manager, args);

    case "startRecording":
      return handleStartRecording(manager, args);

    case "stopRecording":
      return await handleStopRecording(manager, args);

    case "createSession":
      return await handleCreateSession(manager, args);

    case "listSessions":
      return handleListSessions(manager, args);

    case "destroySession":
      return handleDestroySession(manager, args);

    case "resize":
      return handleResize(manager, args);

    case "getClipboard":
      return await handleGetClipboard(manager, args);

    case "setClipboard":
      return await handleSetClipboard(manager, args);

    case "notify":
      return await handleNotify(manager, args);

    case "systemInfo":
      return handleSystemInfo(manager, args);

    case "getToolStat":
      return { content: [{ type: "text" as const, text: JSON.stringify(await handleGetToolStat(args ?? {})) }] };

        default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
