import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

export function privateSocketDirectory(): string {
  if (process.platform === "win32" || !process.getuid) throw new Error("Unix socket ownership unavailable");
  return path.join(os.tmpdir(), "terminal-toolkit-" + process.getuid());
}

// The default directory is private even when the process umask is permissive.
// Never follow a pre-existing symlink or accept another user's directory.
export function prepareSocketPath(socketPath: string): void {
  if (process.platform === "win32") return;
  const dir = privateSocketDirectory();
  if (path.resolve(path.dirname(socketPath)) !== path.resolve(dir)) {
    const parent = fs.lstatSync(path.dirname(path.resolve(socketPath)));
    const uid = process.getuid!();
    if (!parent.isDirectory() || (parent.uid !== uid && parent.uid !== 0) ||
        ((parent.mode & 0o022) !== 0 && (parent.mode & 0o1000) === 0))
      throw Object.assign(new Error("Unsafe socket parent directory"), { code: "EACCES" });
    return;
  }
  try { fs.mkdirSync(dir, { mode: 0o700 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || (stat.mode & 0o077) !== 0)
    throw Object.assign(new Error("Unsafe socket directory"), { code: "EACCES" });
}

export function assertOwnedSocket(socketPath: string): fs.Stats {
  const stat = fs.lstatSync(socketPath);
  if (!stat.isSocket() || (process.getuid && stat.uid !== process.getuid()))
    throw Object.assign(new Error("Socket path must be a socket owned by the current user"), { code: "EACCES" });
  return stat;
}

export function assertSecureSocket(socketPath: string): fs.Stats {
  const stat = assertOwnedSocket(socketPath);
  if ((stat.mode & 0o022) !== 0)
    throw Object.assign(new Error("Socket permits writes by other users"), { code: "EACCES" });
  return stat;
}

export function secureSocketListener(server: import("node:net").Server, socketPath: string): void {
  if (process.platform === "win32") return;
  server.prependOnceListener("listening", () => {
    try { assertOwnedSocket(socketPath); fs.chmodSync(socketPath, 0o600); }
    catch (error) { server.close(); server.emit("error", error); }
  });
}

// Binding is synchronous for filesystem sockets. Restrict permissions from
// creation, including when the caller has a permissive process umask.
export function listenSecurely(server: import("node:net").Server, socketPath: string): void {
  if (process.platform === "win32") { server.listen(socketPath); return; }
  const previous = process.umask(0o077);
  try { server.listen(socketPath); }
  finally { process.umask(previous); }
}
