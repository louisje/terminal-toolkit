import { effectiveToolTimeout } from "../runtime/deadline.js";
import { matchesGlob } from "node:path";
import { filesystemProvider } from "./vfs.js";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { z } from "zod";
import type { ToolDefinition } from "./definitions.js";


const output = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
const capped = (value: string) => Buffer.byteLength(value) > 51200 ? Buffer.from(value).subarray(0, 51200).toString("utf8") + "\n[50KB limit reached]" : value;
const GREP_LIMIT = 51200;
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
class GrepOutput {
  private lines: string[] = [];
  private bytes = 0;
  private truncated = false;
  add(line: string): boolean {
    const separator = this.lines.length ? 1 : 0;
    const available = GREP_LIMIT - this.bytes - separator;
    const bytes = Buffer.byteLength(line);
    if (bytes > available) {
      if (available > 0) this.lines.push(Buffer.from(line).subarray(0, available).toString("utf8").replace(/\uFFFD$/, ""));
      this.truncated = true;
      return false;
    }
    this.lines.push(line); this.bytes += bytes + separator;
    return true;
  }
  text(): string {
    return (this.lines.join("\n") || "No matches found") + (this.truncated ? "\n[50KB limit reached; results truncated]" : "");
  }
}
const timeoutSchema = z.number().min(0).max(90).optional();
const timeoutProperty = { type: "number", minimum: 0, maximum: 90, description: "Seconds, default 30; 0 disables the local timeout only; inherited deadlines still apply. Timeout returns incomplete partial results." };
const lsSchema = z.object({ timeout: timeoutSchema, path: z.string().optional(), limit: z.number().int().positive().optional() });
const findSchema = z.object({ timeout: timeoutSchema, pattern: z.string(), path: z.string().optional(), limit: z.number().int().positive().optional() });
const grepSchema = z.object({ timeout: timeoutSchema, pattern: z.string(), path: z.string().optional(), glob: z.string().optional(), ignoreCase: z.boolean().optional(), literal: z.boolean().optional(), context: z.number().int().nonnegative().optional(), limit: z.number().int().positive().optional() });
export const extraOperatorToolDefinitions: ToolDefinition[] = [
  { name: "list", description: "List directory entries alphabetically, including dotfiles, with / for directories (default 500 entries). Supports builtin://, execution://, result:// and memory:// directories.", inputSchema: { type: "object", properties: { timeout: timeoutProperty, path: { type: "string" }, limit: { type: "integer", minimum: 1 } } } },
  { name: "grep", description: "Search text with rg, respecting .gitignore; also supports builtin://, result://, execution:// and memory:// virtual files and directories. Output is capped at 50 KiB. Requires system ripgrep for local paths; never installs it.", inputSchema: { type: "object", properties: { timeout: timeoutProperty, pattern: { type: "string" }, path: { type: "string" }, glob: { type: "string" }, ignoreCase: { type: "boolean" }, literal: { type: "boolean" }, context: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1 } }, required: ["pattern"] } },
  { name: "find", description: "Find files by glob using fd or fdfind, respecting .gitignore; supports builtin://, result://, execution:// and memory:// virtual paths; never installs dependencies.", inputSchema: { type: "object", properties: { timeout: timeoutProperty, pattern: { type: "string" }, path: { type: "string" }, limit: { type: "integer", minimum: 1 } }, required: ["pattern"] } },
];
export async function handleExtraOperatorTool(name: string, args: unknown, parent?: AbortSignal) {
  if (parent?.aborted) throw new Error("Tool call aborted");
  const timeout = z.object({ timeout: timeoutSchema }).parse(args).timeout ?? 30;
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(parent?.reason);
  parent?.addEventListener("abort", abort, { once: true });
  const waitMs = effectiveToolTimeout(name, timeout === 0 ? Infinity : timeout * 1000);
  const timer = waitMs > 0 && Number.isFinite(waitMs) ? setTimeout(() => { timedOut = true; controller.abort(); }, waitMs) : undefined;
  try {
    if (waitMs === 0) {
      // Validate arguments even when no search can be started.
      ({ list: lsSchema, grep: grepSchema, find: findSchema } as const)[name as "list" | "grep" | "find"].parse(args);
      return output("No results collected before timeout\n[search-status timedOut=true incomplete=true; search stopped before completion]");
    }
    const result = await search(name, args, controller.signal);
    if (parent?.aborted) throw new Error("Tool call aborted");
    if (timedOut) {
      const value = result.content[0].text || "No results collected before timeout";
      return output((value.startsWith("No matches found") || value.startsWith("No files found matching pattern") ? "No results collected before timeout" : value) + "\n[search-status timedOut=true incomplete=true; search stopped before completion]");
    }
    return result;
  } catch (error) {
    if (parent?.aborted) throw new Error("Tool call aborted");
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}
async function search(name: string, args: unknown, signal: AbortSignal) {
  if (name === "list") {
    const params = lsSchema.parse(args);
    const path = params.path || ".";
    const provider = filesystemProvider(path);
    if (!provider.list) throw new Error("Provider does not support directory listing");
    const entries: string[] = [];
    for await (const entry of provider.list(path, signal)) entries.push(entry);
    const limit = params.limit ?? 500;
    entries.sort((a, b) => { const x = a.replace(/\/$/, ""), y = b.replace(/\/$/, ""); return x < y ? -1 : x > y ? 1 : 0; });
    return output(capped(entries.slice(0, limit).join("\n") + (entries.length > limit ? "\n[" + limit + " entries limit reached]" : "")));
  }
  if (name === "find") {
    const params = findSchema.parse(args);
    const path = params.path || ".";
    const provider = filesystemProvider(path);
    const collected = new GrepOutput();
    const limit = params.limit ?? 1000;
    let count = 0;
    const consume = (entry: string) => { count++; return collected.add(entry) && count < limit; };
    if (provider.nativeFind) await provider.nativeFind(path, params.pattern, limit, signal, consume);
    else if (provider.find) {
      for await (const entry of provider.find(path, params.pattern, signal)) if (!consume(entry)) break;
    } else throw new Error("Provider does not support find");
    return output(count ? collected.text() + (count >= limit ? "\n[entries limit reached]" : "") : "No files found matching pattern");
  }
  if (name === "grep") {
    const params = grepSchema.parse(args);
    const path = params.path || ".";
    const provider = filesystemProvider(path);
    if (!provider.nativeGrep) {
      if (!provider.lines) throw new Error("Provider does not support grep");
      const paths = provider.files ? provider.files(path, signal) : [path];
      const regex = new RegExp(params.literal ? escapeRegex(params.pattern) : params.pattern, params.ignoreCase ? "i" : "");
      const collected = new GrepOutput();
      let remaining = params.limit ?? 100;
      for await (const path of paths) {
        if (signal.aborted) break;
        if (params.glob && !matchesGlob(path.split("/").at(-1)!, params.glob) && !matchesGlob(path.split("://")[1], params.glob)) continue;
        const context = params.context ?? 0;
        const previous: { index: number; line: string; bytes: number }[] = [];
        let index = 0, last = 0, after = 0, previousBytes = 0;
        const append = (i: number, line: string, match: boolean) => {
          if (i <= last) return true;
          last = i;
          return collected.add(path + (match ? ":" : "-") + i + ":" + line);
        };
        const source = provider.lines(path, signal);
        for await (const line of source) {
          if (index > 0 && index % 128 === 0) await yieldLoop();
          if (signal.aborted) return output(collected.text());
          index++;
          if (remaining > 0 && regex.test(line)) {
            for (const p of previous) if (!append(p.index, p.line, false)) return output(collected.text());
            if (!append(index, line, true)) return output(collected.text());
            remaining--; after = context;
          } else if (after > 0) {
            if (!append(index, line, false)) return output(collected.text());
            after--;
          }
          if (context) {
            const bytes = Buffer.byteLength(line) + 1;
            previous.push({ index, line, bytes }); previousBytes += bytes;
            while (previous.length > context || (previousBytes > GREP_LIMIT && previous.length > 1)) previousBytes -= previous.shift()!.bytes;
          }
          if (!remaining && !after) break;
        }
        if (!remaining) break;
      }
      return output(collected.text() + (!remaining ? "\n[" + (params.limit ?? 100) + " matches limit reached]" : ""));
    }
    const limit = params.limit ?? 100;
    const collected = new GrepOutput();
    let matches = 0;
    await provider.nativeGrep(path, params, signal, (file, line, content, match) => {
      if (match) {
        if (matches >= limit) return false;
        matches++;
      }
      return collected.add(file + (match ? ":" : "-") + line + ":" + content);
    });
    if (matches === 0) return output("No matches found");
    return output(collected.text() + (matches >= limit ? "\n[" + limit + " matches limit reached]" : ""));
  }
  throw new Error("Unknown extra operator tool: " + name);
}