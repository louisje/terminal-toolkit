/** Shared filesystem provider dispatch, preserving native physical search. */
import { matchesGlob, join } from "node:path";
import { setImmediate as yieldLoop } from "node:timers/promises";
import { resolveBuiltinSkillPath, skillLocations } from "../skills.js";
import { readdir, stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { isMemoryPath, readMemory, writeMemory, listMemory, memoryEntries, mkdirMemory, statMemory, removeMemory, moveMemory } from "./memoryStore.js";
import { isResultPath, readResult, listResultPaths } from "./resultStore.js";
import { isExecutionPath, executionLines, executionPaths, resolveExecutionPath, searchExecutionPaths } from "../runtime/virtual.js";

type ReadSource = { buffer: Buffer } | { path: string; size?: number };
import { physicalProvider } from "./physicalProvider.js";
export type GrepOptions = { pattern: string; glob?: string; ignoreCase?: boolean; literal?: boolean; context?: number };
export type Provider = {
  matches(path: string): boolean;
  read(path: string): ReadSource | Promise<ReadSource>;
  write?(path: string, text: string, signal?: AbortSignal): void | Promise<void>;
  readText?(path: string): string | Promise<string>;
  mkdir?(path: string): void | Promise<void>;
  nativeFind?(path: string, pattern: string, limit: number, signal: AbortSignal, consume: (line: string) => boolean): Promise<void>;
  nativeGrep?(path: string, params: GrepOptions, signal: AbortSignal, consume: (path: string, line: number, content: string, match: boolean) => boolean): Promise<void>;
  remove?(path: string, recursive: boolean, signal?: AbortSignal): void | Promise<void>;
  move?(path: string, destination: string, signal?: AbortSignal): void | Promise<void>;
  stat?(path: string): { type: "file" | "directory"; size: number | null; modifiedAt: number | null } | Promise<{ type: "file" | "directory"; size: number | null; modifiedAt: number | null }>;
  list?(path: string, signal: AbortSignal): AsyncIterable<string>;
  find?(path: string, pattern: string, signal: AbortSignal): AsyncIterable<string>;
  files?(path: string, signal: AbortSignal): AsyncIterable<string>;
  lines?(path: string, signal: AbortSignal): AsyncIterable<string>;
};
async function* values(items: string[], signal: AbortSignal) {
  for (let i = 0; i < items.length; i++) {
    if (i % 32 === 0) await yieldLoop();
    if (signal.aborted) return;
    yield items[i];
  }
}
async function* textLines(text: string) {
  let start = 0;
  for (;;) {
    const end = text.indexOf("\n", start);
    if (end < 0) { yield text.slice(start); return; }
    yield text.slice(start, end);
    start = end + 1;
  }
}
const matches = (name: string, pattern: string) => matchesGlob(name.replace(/\/$/, ""), pattern) || matchesGlob(name.replace(/\/$/, "").split("/").at(-1)!, pattern);
const memory: Provider = {
  matches: isMemoryPath,
  read: path => ({ buffer: Buffer.from(readMemory(path)) }),
  readText: readMemory, write: writeMemory, mkdir: mkdirMemory, remove: removeMemory, move: moveMemory, stat: statMemory,
  list: (path, signal) => values(listMemory(path), signal),
  find: (path, pattern, signal) => values(memoryEntries(path).filter(name => matches(name, pattern)).map(name => "memory://" + name), signal),
  files: (path, signal) => values(memoryEntries(path, true).map(name => "memory://" + name), signal),
  lines: path => textLines(readMemory(path)),
};
const result: Provider = {
  matches: isResultPath,
  read: path => ({ buffer: Buffer.from(readResult(path)) }),
  stat: path => {
    if (path === "result://") { listResultPaths(); return {type:"directory",size:null,modifiedAt:null}; }
    return {type:"file",size:Buffer.byteLength(readResult(path)),modifiedAt:null};
  },
  lines: path => textLines(readResult(path)),
  list: (path, signal) => {
    if (path !== "result://") throw new Error("Expected result directory");
    return values(listResultPaths(), signal);
  },
  files: (path, signal) => values(path === "result://" ? listResultPaths().map(id => "result://" + id) : [path], signal),
  find: (path, pattern, signal) => {
    if (path === "result://") return values(listResultPaths().filter(id => matches(id, pattern)).map(id => path + id), signal);
    readResult(path);
    return values(matches(path.slice("result://".length), pattern) ? [path] : [], signal);
  },
};
const execution: Provider = {
  matches: isExecutionPath,
  read: path => {
    const { execution, file } = resolveExecutionPath(path);
    if (!file) throw new Error("Expected execution file");
    if (file === "info.json") return { buffer: Buffer.from(JSON.stringify({ ...execution.info, paths: executionPaths(execution.info.executionId) }, null, 2)) };
    const size = file === "stdout" ? execution.info.stdoutSize : execution.info.stderrSize;
    return size ? { path: join(execution.directory, file), size } : { buffer: Buffer.alloc(0) };
  },
  stat: path => {
    if (path === "execution://") return {type:"directory",size:null,modifiedAt:null};
    const {execution, file} = resolveExecutionPath(path);
    if (!file) return {type:"directory",size:null,modifiedAt:null};
    const size = file === "stdout" ? execution.info.stdoutSize : file === "stderr" ? execution.info.stderrSize :
      Buffer.byteLength(JSON.stringify({...execution.info,paths:executionPaths(execution.info.executionId)},null,2));
    return {type:"file",size,modifiedAt:null};
  },
  list: (path, signal) => searchExecutionPaths(path, "*", signal, true),
  find: searchExecutionPaths,
  files: (path, signal) => searchExecutionPaths(path, "*", signal),
  lines: (path, signal) => executionLines(path, undefined, signal),
};
async function builtinEntries(path: string, signal: AbortSignal): Promise<string[]> {
  if (!path.startsWith("builtin://")) throw new Error("Invalid builtin path");
  const raw = path.slice("builtin://".length).replace(/\/$/, "");
  if (raw && (/[\\%?#\x00-\x1f]/.test(raw) || raw.split("/").some(s => !s || s === "." || s === ".."))) throw new Error("Invalid builtin path");
  const entries: string[] = ["skills/"];
  async function walk(dir: string, prefix: string) {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      if (signal.aborted) return;
      if (item.isSymbolicLink()) continue;
      const name = prefix + item.name;
      if (item.isDirectory()) { entries.push(name + "/"); await walk(join(dir, item.name), name + "/"); }
      else if (item.isFile()) entries.push(name);
    }
  }
  for (const skill of await skillLocations()) {
    if (signal.aborted) break;
    if (skill.source !== "builtin") continue;
    const prefix = "skills/" + skill.name + "/";
    entries.push(prefix);
    await walk(skill.directory, prefix);
  }
  if (entries.includes(raw)) return [raw];
  const prefix = raw ? raw + "/" : "";
  const selected = entries.filter(name => name.startsWith(prefix) && name !== prefix);
  if (raw && !entries.includes(prefix)) throw new Error("Builtin path not found");
  return selected.sort();
}
const builtin: Provider = {
  matches: path => path.startsWith("builtin://"),
  read: async path => ({ path: await resolveBuiltinSkillPath(path) }),
  async stat(path) {
    const raw = path.slice("builtin://".length).replace(/\/$/, "");
    const entries = await builtinEntries(path, new AbortController().signal);
    if (!entries.includes(raw)) return {type:"directory",size:null,modifiedAt:null};
    const s = await stat(await resolveBuiltinSkillPath(path));
    return {type:"file",size:s.size,modifiedAt:s.mtimeMs};
  },
  async *list(path, signal) {
    const raw = path.slice("builtin://".length).replace(/\/$/, "");
    const prefix = raw ? raw + "/" : "";
    const entries = await builtinEntries(path, signal);
    if (entries.includes(raw)) throw new Error("Expected builtin directory");
    yield* values([...new Set(entries.map(name => {
      const rel = name.slice(prefix.length);
      const slash = rel.indexOf("/");
      return slash < 0 ? rel : rel.slice(0, slash + 1);
    }))].sort(), signal);
  },
  async *find(path, pattern, signal) {
    yield* values((await builtinEntries(path, signal)).filter(name => matches(name, pattern)).map(name => "builtin://" + name), signal);
  },
  async *files(path, signal) {
    yield* values((await builtinEntries(path, signal)).filter(name => !name.endsWith("/")).map(name => "builtin://" + name), signal);
  },
  async *lines(path, signal) {
    if (signal.aborted) return;
    const stream = createReadStream(await resolveBuiltinSkillPath(path));
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    const abort = () => { lines.close(); stream.destroy(); };
    signal.addEventListener("abort", abort, { once: true });
    try { for await (const line of lines) { if (signal.aborted) break; yield line; } }
    finally { signal.removeEventListener("abort", abort); abort(); }
  },
};
const providers = [memory, result, execution, builtin];
export function virtualProvider(path: string): Provider | undefined {
  const provider = providers.find(p => p.matches(path));
  if (!provider && /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) throw new Error("Unsupported virtual path scheme");
  return provider;
}
export function filesystemProvider(path: string): Provider {
  return virtualProvider(path) ?? physicalProvider;
}
export function writableProvider(path: string): Provider {
  const provider = filesystemProvider(path);
  if (!provider.write || !provider.readText) throw new Error("Virtual paths are read-only");
  return provider;
}
