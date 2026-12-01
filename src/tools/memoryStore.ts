/** Bounded, process-local virtual workspace scoped to the current request identity. */
import { randomBytes } from "node:crypto";
import { requestContextStorage } from "../requestContext.js";

const MAX_BYTES = 16 * 1024;
const MAX_WORKSPACE_BYTES = 256 * 1024;
const MAX_FILES = 128;
const MAX_DIRECTORIES = 256;
const MAX_SESSIONS = 256;
const TTL_MS = 24 * 60 * 60 * 1000;
type File = { text: string; modifiedAt: number };
type Workspace = { files: Map<string, File>; dirs: Map<string, number>; bytes: number; touched: number; previous?: string; token?: string };
const entries = new Map<string, Workspace>();

export function isMemoryPath(path: string): boolean { return path.startsWith("memory://"); }

function scope(): string {
  const context = requestContextStorage.getStore();
  if (!context?.conversationId) throw new Error("memory:// requires a conversation identity");
  const now = Date.now();
  for (const [key, entry] of entries) if (!entry.token && now - entry.touched >= TTL_MS) entries.delete(key);
  return JSON.stringify([context.provider, context.organizationId, context.subjectId, context.conversationId]);
}
function validate(path: string): string {
  if (!isMemoryPath(path)) throw new Error("Invalid memory path");
  const raw = path.slice("memory://".length);
  const key = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (Buffer.byteLength(raw) > 1024 || /[\\%?#\x00-\x1f\x7f]/.test(raw) ||
      (raw && (!key || key.split("/").some(s => !s || s === "." || s === "..") || key.split("/").length > 32)))
    throw new Error("Invalid memory path");
  return key;
}
// Only owner keys are stored; the previous conversation is a read-only alias.
function binding(key: string): [string, Workspace] | undefined {
  const own = entries.get(key);
  if (own) return [key, own];
  for (const [owner, entry] of entries) if (entry.previous === key) return [owner, entry];
}
function workspace(): Workspace | undefined {
  const entry = binding(scope())?.[1];
  if (entry) entry.touched = Date.now();
  return entry;
}
function assertWritable(key: string): Workspace | undefined {
  const found = binding(key);
  if (found && (found[0] !== key || found[1].token)) throw new Error("Memory workspace is read-only");
  return found?.[1];
}
function emptyWorkspace(now: number): Workspace {
  return { files: new Map(), dirs: new Map(), bytes: 0, touched: now };
}
function checkCapacity(): void {
  if (entries.size >= MAX_SESSIONS) throw new Error("Memory workspace capacity reached; retry after idle expiration");
}
// Stage mutations on copies of maps, not copies of the file contents.
function mutate(fn: (entry: Workspace, now: number) => void): void {
  const key = scope(), old = assertWritable(key), now = Date.now();
  if (!old) checkCapacity();
  const entry: Workspace = { ...emptyWorkspace(now), ...old, files: new Map(old?.files), dirs: new Map(old?.dirs), touched: now };
  fn(entry, now);
  if (entry.files.size > MAX_FILES) throw new Error("Memory workspace file count limit reached");
  if (entry.dirs.size > MAX_DIRECTORIES) throw new Error("Memory workspace directory count limit reached");
  if (entry.bytes > MAX_WORKSPACE_BYTES) throw new Error("Memory workspace exceeds 256 KiB");
  entries.set(key, entry);
}
export function incarnateMemory(): string {
  const key = scope();
  const found = binding(key);
  if (found && found[0] !== key) throw new Error("Memory workspace is read-only");
  if (!found) checkCapacity();
  const entry = found?.[1] ?? emptyWorkspace(Date.now());
  entry.token ??= randomBytes(24).toString("hex");
  entry.touched = Date.now();
  entries.set(key, entry);
  return entry.token;
}
export function reincarnateMemory(token: string): void {
  const target = scope();
  // Require the same provider, organization and subject as the source.
  const principal = (key: string) => JSON.stringify(JSON.parse(key).slice(0, 3));
  const source = [...entries].find(([key, entry]) => entry.token === token && principal(key) === principal(target));
  if (!source) throw new Error("Invalid or consumed reincarnation token");
  const [owner, entry] = source;
  const existing = binding(target);
  if (target !== owner && existing && (existing[1] === entry || existing[1].token || existing[1].previous || existing[1].files.size || existing[1].dirs.size))
    throw new Error("Target conversation already has a memory binding");
  // No await: the ownership change and token consumption are one synchronous transaction.
  if (target !== owner) {
    entries.delete(owner);
    entry.previous = owner;
  }
  delete entry.token;
  entry.touched = Date.now();
  entries.set(target, entry);
}
function ensureParents(entry: Workspace, name: string, now: number, includeSelf = false): void {
  const parts = name.split("/");
  for (let i = 1; i <= parts.length - (includeSelf ? 0 : 1); i++) {
    const dir = parts.slice(0, i).join("/");
    if (entry.files.has(dir)) throw new Error("Memory file/directory conflict");
    if (!entry.dirs.has(dir)) entry.dirs.set(dir, now);
  }
}
export function readMemory(path: string): string {
  const key = validate(path);
  const file = workspace()?.files.get(key);
  if (!key || path.endsWith("/") || !file) throw new Error("Memory file not found; create it with write()");
  return file.text;
}
export function writeMemory(path: string, text: string): void {
  const name = validate(path);
  if (!name || path.endsWith("/")) throw new Error("Expected memory file");
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_BYTES) throw new Error("Memory file exceeds 16 KiB");
  mutate((entry, now) => {
    if (entry.dirs.has(name)) throw new Error("Memory file/directory conflict");
    ensureParents(entry, name, now);
    entry.bytes += bytes - Buffer.byteLength(entry.files.get(name)?.text ?? "");
    entry.files.set(name, { text, modifiedAt: now });
  });
}
export function mkdirMemory(path: string): void {
  const name = validate(path);
  if (!name) { assertWritable(scope()); return; }
  mutate((entry, now) => ensureParents(entry, name, now, true));
}
export function statMemory(path: string) {
  const name = validate(path), entry = workspace();
  const file = entry?.files.get(name);
  if (file && !path.endsWith("/")) return { type: "file" as const, size: Buffer.byteLength(file.text), modifiedAt: file.modifiedAt };
  const modifiedAt = entry?.dirs.get(name);
  if (!name || modifiedAt !== undefined) return { type: "directory" as const, size: null, modifiedAt: modifiedAt ?? null };
  throw new Error("Memory path not found");
}
export function removeMemory(path: string, recursive = false): void {
  const name = validate(path);
  if (!name) throw new Error("Cannot remove memory root");
  mutate(entry => {
    const file = entry.files.get(name);
    if (file && !path.endsWith("/")) {
      entry.bytes -= Buffer.byteLength(file.text); entry.files.delete(name); return;
    }
    if (!entry.dirs.has(name)) throw new Error("Memory path not found");
    const prefix = name + "/";
    const files = [...entry.files.keys()].filter(key => key.startsWith(prefix));
    const dirs = [...entry.dirs.keys()].filter(key => key.startsWith(prefix));
    if (!recursive && (files.length || dirs.length)) throw new Error("Directory not empty; recursive removal must be explicit");
    for (const key of files) { entry.bytes -= Buffer.byteLength(entry.files.get(key)?.text ?? ""); entry.files.delete(key); }
    for (const key of dirs) entry.dirs.delete(key);
    entry.dirs.delete(name);
  });
}
export function moveMemory(path: string, destination: string): void {
  const source = validate(path), target = validate(destination);
  if (!source || !target || target.startsWith(source + "/")) throw new Error("Invalid memory move");
  mutate((entry, now) => {
    const file = entry.files.get(source);
    const directory = entry.dirs.has(source);
    if ((!file && !directory) || (file && path.endsWith("/"))) throw new Error("Memory path not found");
    if (file && destination.endsWith("/")) throw new Error("Expected memory file destination");
    if (source === target) return;
    if (entry.files.has(target) || entry.dirs.has(target)) throw new Error("Memory destination already exists");
    ensureParents(entry, target, now);
    if (file) { entry.files.delete(source); entry.files.set(target, file); return; }
    const prefix = source + "/";
    for (const [name, value] of [...entry.files]) {
      if (!name.startsWith(prefix)) continue;
      const next = target + name.slice(source.length);
      validate("memory://" + next);
      entry.files.delete(name); entry.files.set(next, value);
    }
    for (const [name, value] of [...entry.dirs]) {
      if (name !== source && !name.startsWith(prefix)) continue;
      const next = target + name.slice(source.length);
      validate("memory://" + next);
      entry.dirs.delete(name); entry.dirs.set(next, value);
    }
  });
}
export function memoryEntries(path: string, filesOnly = false): string[] {
  const key = validate(path), entry = workspace();
  if (key && entry?.files.has(key)) {
    if (path.endsWith("/")) throw new Error("Expected memory directory");
    return [key];
  }
  if (key && !entry?.dirs.has(key)) throw new Error("Memory directory not found");
  const prefix = key ? key + "/" : "";
  const result = [...(entry?.files.keys() ?? [])].filter(name => name.startsWith(prefix));
  if (!filesOnly) for (const name of entry?.dirs.keys() ?? []) {
    if (name !== key && name.startsWith(prefix)) result.push(name + "/");
  }
  return result.sort();
}
export function listMemory(path: string): string[] {
  const key = validate(path);
  const prefix = key ? key + "/" : "";
  const entries = memoryEntries(path);
  if (entries.includes(key)) throw new Error("Expected memory directory");
  return [...new Set(entries.map(name => {
    const relative = name.slice(prefix.length);
    const slash = relative.indexOf("/");
    return slash < 0 ? relative : relative.slice(0, slash + 1);
  }))].sort();
}
