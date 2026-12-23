import { requireMutationBudget } from "../runtime/deadline.js";
import { readRange } from "./readRange.js";
import { runForeground, DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS } from "../runtime/foreground.js";
import { executionManager } from "./runtime.js";
import { writableProvider, filesystemProvider } from "./vfs.js";
import { z } from "zod";
import type { ToolDefinition } from "./definitions.js";
import { discoverRuntimes, type RuntimeRegistry } from "../runtime/registry.js";


const operatorCwd = process.cwd();



type TextResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

const readSchema = z.object({ path: z.string(), offset: z.number().int().refine(n => n !== 0).optional(), limit: z.number().int().positive().optional(), timeout: z.number().min(0).max(90).optional() });
const writeSchema = z.object({ path: z.string(), content: z.string() });
const MAX_EDITS = 256;
const MAX_EDIT_TEXT_BYTES = 1024 * 1024;
const editSchema = z.object({ path: z.string(), edits: z.array(z.object({ oldText: z.string(), newText: z.string() })).min(1).max(MAX_EDITS) });

// Bound work before Zod visits each element and accumulates validation issues.
function checkEditBudget(args: unknown): void {
  if (!args || typeof args !== "object" || !("edits" in args)) return;
  const edits = args.edits;
  if (!Array.isArray(edits)) return;
  if (edits.length > MAX_EDITS) throw new Error("Too many edits (maximum 256)");
  let bytes = 0;
  for (const edit of edits) {
    if (!edit || typeof edit !== "object") continue;
    for (const key of ["oldText", "newText"] as const) {
      const value: unknown = edit[key];
      if (typeof value !== "string") continue;
      if (value.length > MAX_EDIT_TEXT_BYTES) throw new Error("Edit text exceeds 1 MiB");
      bytes += Buffer.byteLength(value, "utf8");
      if (bytes > MAX_EDIT_TEXT_BYTES) throw new Error("Edit text exceeds 1 MiB");
    }
  }
}
const executeSchema = z.object({ code: z.string(), runtime: z.string().optional(), timeout: z.number().finite().nonnegative().optional() });

const result = (value: string, isError = false): TextResult => ({ content: [{ type: "text", text: value }], ...(isError ? { isError: true } : {}) });

export const operatorToolDefinitions: ToolDefinition[] = [
  { name: "mkdir", description: "Create a directory and its parents in memory:// or on the physical filesystem. Existing directories are preserved.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "removeFile", description: "Permanently remove a file or empty directory. Recursive removal requires recursive=true and is supported only in memory://. Prefer host trash for recoverable physical removal.", inputSchema: { type: "object", properties: { path: { type: "string" }, recursive: { type: "boolean" } }, required: ["path"] } },
  { name: "moveFile", description: "Move without overwriting. memory:// supports files/directories and creates parents; physical move supports regular files on the same filesystem with existing destination parent. Physical move is not atomic as a whole; inspect both paths on failure. Cross-provider moves are forbidden.", inputSchema: { type: "object", properties: { path: { type: "string" }, destination: { type: "string" } }, required: ["path", "destination"] } },
  { name: "statFile", description: "Inspect file or directory type, byte size and available modification timestamp without reading contents. Supports physical and virtual paths.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
  { name: "read", description: "Read a text file or builtin://, result://, execution:// or conversation-scoped memory:// virtual file; prefer read over shell cat/head/tail for routine inspection. offset is a 1-indexed line number or negative from EOF (-1 is last line). Metadata reports size in bytes and totalLines. Content exceeding 16 KiB is suppressed; narrow offset/limit. Timeout returns incomplete results.", inputSchema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", description: "Nonzero; negative counts from EOF" }, limit: { type: "integer", minimum: 1 }, timeout: { type: "number", minimum: 0, maximum: 90, description: "Seconds, default 30; 0 disables the local timeout only; inherited deadlines still apply" } }, required: ["path"] } },
  { name: "write", description: "Create or replace a complete text file (including conversation-scoped memory:// files) directly, creating parent directories and overwriting existing content. Prefer write over shell redirection or heredocs for whole-file writes.", inputSchema: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
  { name: "edit", description: "Modify an existing text file (including memory:// files) with exact unique non-overlapping string replacements. Prefer edit over shell sed -i or scripted replacements. Replacement-only: not an append/prepend primitive.", inputSchema: { type: "object", properties: { path: { type: "string" }, edits: { type: "array", maxItems: MAX_EDITS, items: { type: "object", properties: { oldText: { type: "string" }, newText: { type: "string" } }, required: ["oldText", "newText"] } } }, required: ["path", "edits"] } },
  { name: "execute", description: "Execute shell commands (Bash, PowerShell, CMD) or Python and Node.js (node, nodejs, JavaScript, js) scripts in a fresh non-interactive subprocess on the Terminal Toolkit host. Use this instead of the former shell() and python() tools for one-shot commands, builds, tests, and scripts. For ordinary shell commands, pass code only and omit runtime to use the default shell (for example, execute({code: \"git status\"})). For Python, Node.js or a different shell, inspect systemInfo().runtime.runtimes and use the exact advertised absolute executable path as runtime; do not guess paths or pass interpreter arguments. No shell heredoc is needed for Python or Node.js. Node.js runs outside Codemode QuickJS. Prefer read/write/edit for routine file operations. Normally omit timeout; let execution continue automatically in the background if the foreground wait expires. Use timeout=0 only if explicitly requested or immediate concurrency is necessary. If an executionId is returned, use waitExecution when subsequent work depends on completion. Use PTY when interaction or persistent shell state is needed.", inputSchema: { type: "object", properties: { code: { type: "string", description: "Shell command or script, or Python/JavaScript source code when selecting a Python/Node.js runtime" }, runtime: { type: "string", description: "Optional. Omit for ordinary shell commands; for Python, Node.js or another shell use an exact absolute executable path from systemInfo().runtime.runtimes" }, timeout: { type: "number", minimum: 0, description: `Foreground wait in seconds (default ${DEFAULT_WAIT_SECONDS}, maximum ${MAX_WAIT_SECONDS}). Normally omit; expiry automatically backgrounds execution.` } }, required: ["code"] } },
];


export async function handleOperatorTool(name: string, args: unknown, runtimeRegistry?: RuntimeRegistry, signal?: AbortSignal): Promise<TextResult> {
  if (signal?.aborted) throw new Error("Tool call aborted");
  if (["mkdir", "removeFile", "moveFile", "write", "edit"].includes(name)) requireMutationBudget(name);
  switch (name) {
    case "mkdir": {
      const { path } = z.object({path:z.string()}).parse(args);
      const provider = filesystemProvider(path);
      if (!provider.mkdir) throw new Error("Provider does not support mkdir");
      await provider.mkdir(path);
      return result("Created directory " + path);
    }
    case "removeFile": {
      const { path, recursive } = z.object({path:z.string(),recursive:z.boolean().optional()}).parse(args);
      const provider = filesystemProvider(path);
      if (!provider.remove) throw new Error("Provider does not support removal");
      await provider.remove(path, recursive ?? false, signal);
      return result("Removed " + path);
    }
    case "moveFile": {
      const {path,destination} = z.object({path:z.string(),destination:z.string()}).parse(args);
      const provider = filesystemProvider(path);
      if (!provider.move || provider !== filesystemProvider(destination)) throw new Error("Move requires paths in the same writable provider");
      await provider.move(path,destination,signal);
      return result("Moved " + path + " to " + destination);
    }
    case "statFile": {
      const {path} = z.object({path:z.string()}).parse(args);
      const provider = filesystemProvider(path);
      if (!provider.stat) throw new Error("Provider does not support stat");
      return result(JSON.stringify(await provider.stat(path)));
    }
    case "read": {
      const parsed = readSchema.parse(args);
      return readRange(parsed, signal);
    }
    case "write": {
      const parsed = writeSchema.parse(args);
      const provider = writableProvider(parsed.path);
      await provider.write!(parsed.path, parsed.content, signal);
      return result(`Wrote ${parsed.path}`);
    }
    case "edit": {
      checkEditBudget(args);
      const parsed = editSchema.parse(args);
      const provider = writableProvider(parsed.path);
      // Do not introduce an await between synchronous memory read and write.
      const source = provider.readText!(parsed.path);
      const original = typeof source === "string" ? source : await source;
      const ranges: Array<{ start: number; end: number; newText: string }> = [];
      for (const edit of parsed.edits) {
        if (!edit.oldText) throw new Error("Each oldText must be non-empty");
        const first = original.indexOf(edit.oldText);
        if (first < 0) throw new Error(`oldText was not found in ${parsed.path}`);
        if (first !== original.lastIndexOf(edit.oldText)) throw new Error(`oldText must match exactly once in ${parsed.path}`);
        ranges.push({ start: first, end: first + edit.oldText.length, newText: edit.newText });
      }
      ranges.sort((a, b) => a.start - b.start);
      for (let i = 1; i < ranges.length; i++) if (ranges[i - 1].end > ranges[i].start) throw new Error("Edits must not overlap");
      let updated = original;
      for (const edit of [...ranges].reverse()) updated = updated.slice(0, edit.start) + edit.newText + updated.slice(edit.end);
      if (signal?.aborted) throw new Error("Tool call aborted");
      requireMutationBudget(name);
      await provider.write!(parsed.path, updated, signal);
      return result(`Edited ${parsed.path}`);
    }
    case "execute": {
      const parsed = executeSchema.parse(args);
      const launch = (runtimeRegistry ?? discoverRuntimes()).launch(parsed.code, parsed.runtime);
      return runForeground(executionManager, { tool: "execute", ...launch, cwd: operatorCwd }, parsed.timeout, signal);
    }
    default: throw new Error(`Unknown operator tool: ${name}`);
  }
}
