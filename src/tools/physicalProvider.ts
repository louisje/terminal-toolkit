import { spawn } from "node:child_process";
import { mkdir, opendir, readFile, writeFile, stat, lstat, realpath, unlink, rmdir, link } from "node:fs/promises";
import { resolve, relative, dirname, parse, basename, join, isAbsolute, sep } from "node:path";
import { homedir } from "node:os";
import type { Provider, GrepOptions } from "./vfs.js";
const cwd = process.cwd();
const hint = (name: string) => new Error((name === "fd" ? "fd/fdfind" : name) + " not found on PATH. Install manually: macOS: brew install " + (name === "rg" ? "ripgrep" : "fd") + "; Ubuntu/Debian: sudo apt install " + (name === "rg" ? "ripgrep" : "fd-find") + "; Termux: pkg install " + (name === "rg" ? "ripgrep" : "fd"));

// Consume complete records only; stop the child and wait for close on every exit.
async function run(binary: string, args: string[], signal: AbortSignal, consume: (line: string) => boolean, allowNoMatch = false): Promise<void> {
  if (signal.aborted) return;
  return new Promise((done, fail) => {
    const child = spawn(binary, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let pending = "", stderr = "", stopped = false, failure: unknown;
    const stop = () => { if (!stopped) { stopped = true; child.kill("SIGKILL"); } };
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (data: string) => {
      if (stopped) return;
      try {
        pending += data;
        let end: number;
        while ((end = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, end).replace(/\r$/, "");
          pending = pending.slice(end + 1);
          if (!consume(line)) { stop(); return; }
        }
        if (Buffer.byteLength(pending) > 8 * 1024 * 1024) throw new Error("Search record exceeded 8MB processing limit");
      } catch (error) { failure = error; stop(); }
    });
    child.stderr.on("data", (data: Buffer) => { if (stderr.length < 8192) stderr += data.toString(); });
    child.on("error", error => { failure = error; });
    child.on("close", code => {
      signal.removeEventListener("abort", stop);
      if (failure) { fail(failure); return; }
      if (stopped || signal.aborted) { done(); return; }
      if (code !== 0 && !(allowNoMatch && code === 1)) { fail(new Error(stderr.trim() || binary + " exited with code " + code)); return; }
      try { if (pending) consume(pending); done(); } catch (error) { fail(error); }
    });
    if (signal.aborted) stop();
  });
}
async function runSearch(names: string[], args: string[], signal: AbortSignal, consume: (line: string) => boolean, allowNoMatch = false) {
  for (const name of names) {
    try { await run(name, args, signal, consume, allowNoMatch); return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  throw hint(names[0]);
}

// Resolve the parent but not the final component: deleting a symlink deletes the link.
async function mutationPath(path: string): Promise<string> {
  if (!path.trim() || /[\\/]$/.test(path) || [".", ".."].includes(basename(path))) throw new Error("Expected an explicit entry path without trailing separator");
  const target = resolve(cwd, path);
  if (target === parse(target).root) throw new Error("Cannot mutate filesystem root");
  const parent = await realpath(dirname(target));
  const canonical = join(parent, basename(target));
  for (const protectedPath of [await realpath(cwd), await realpath(homedir())]) {
    const rel = relative(canonical, protectedPath);
    if (!rel || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)))
      throw new Error("Cannot mutate home, startup directory, or their ancestors");
  }
  return canonical;
}
function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error("Tool call aborted");
}
export const physicalProvider: Provider = {
  matches: () => true,
  read: path => ({path:resolve(cwd,path)}),
  readText: path => readFile(resolve(cwd,path),"utf8"),
  async write(path,text,signal) {
    const target = resolve(cwd,path);
    await mkdir(dirname(target),{recursive:true});
    if(signal?.aborted) throw new Error("Tool call aborted");
    await writeFile(target,text,"utf8");
  },
  async mkdir(path) { await mkdir(resolve(cwd,path),{recursive:true}); },
  async remove(path, recursive, signal) {
    // Physical recursive removal is deliberately not exposed; use the host's trash tool.
    if (recursive) throw new Error("Recursive physical removal is not supported; use an appropriate host tool");
    const target = await mutationPath(path);
    const s = await lstat(target);
    checkAbort(signal);
    if (s.isDirectory()) await rmdir(target);
    else if (s.isFile() || s.isSymbolicLink()) await unlink(target);
    else throw new Error("Expected regular file, symlink, or empty directory");
  },
  async move(path, destination, signal) {
    const source = await mutationPath(path);
    const target = await mutationPath(destination);
    const before = await lstat(source);
    if (!before.isFile()) throw new Error("Physical move supports regular files only");
    if (source === target) return;
    checkAbort(signal);
    // link() fails atomically if the destination exists, unlike rename().
    // No copy fallback on EXDEV; both paths must be on the same filesystem.
    await link(source, target);
    // Once the new name exists, finish or report that both names may remain.
    try {
      const [current, published] = await Promise.all([lstat(source), lstat(target)]);
      if (current.dev !== before.dev || current.ino !== before.ino ||
          published.dev !== before.dev || published.ino !== before.ino)
        throw new Error("File identity changed during move");
      await unlink(source);
    } catch (error) {
      throw new Error("Move incomplete after destination creation; inspect both paths before retrying: " + String(error));
    }
  },
  async stat(path) {
    const s = await stat(resolve(cwd,path));
    if(!s.isFile() && !s.isDirectory()) throw new Error("Expected regular file or directory");
    return {type:s.isDirectory()?"directory":"file",size:s.isFile()?s.size:null,modifiedAt:s.mtimeMs};
  },
  async *list(path,signal) {
    const directory = await opendir(resolve(cwd,path));
    for await(const entry of directory) {
      if(signal.aborted) break;
      yield entry.name+(entry.isDirectory()?"/":"");
    }
  },
  async nativeFind(path,pattern,limit,signal,consume) {
    const target = resolve(cwd,path);
    const args = ["--glob","--color=never","--hidden","--max-results",String(limit)];
    if(pattern.includes("/")) {
      args.push("--full-path");
      if(!pattern.startsWith("/") && !pattern.startsWith("**/")) pattern="**/"+pattern;
    }
    args.push("--",pattern,target);
    await runSearch(["fd","fdfind"],args,signal,line=>consume(line.startsWith(target)?relative(target,line):line));
  },
  async nativeGrep(path,params:GrepOptions,signal,consume) {
    const target=resolve(cwd,path);
    const args=["--json","--line-buffered","--color=never","--hidden"];
    if(params.ignoreCase) args.push("--ignore-case");
    if(params.literal) args.push("--fixed-strings");
    if(params.context!==undefined) args.push("--context",String(params.context));
    if(params.glob) args.push("--glob",params.glob);
    args.push("--",params.pattern,target);
    await runSearch(["rg"],args,signal,line=>{
      if(!line) return true;
      const event=JSON.parse(line) as {type:string;data?:{path?:{text?:string};line_number?:number;lines?:{text?:string}}};
      if(event.type!=="match" && event.type!=="context") return true;
      const file=event.data?.path?.text??"";
      return consume(relative(target,file)||file,event.data?.line_number??0,(event.data?.lines?.text??"").replace(/\r?\n$/,""),event.type==="match");
    },true);
  },
};
