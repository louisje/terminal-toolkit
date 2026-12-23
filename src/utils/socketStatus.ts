import { createConnection } from "node:net";
import { FrameBudget, NdjsonReader } from "../transport/ndjson.js";
import { SOCKET_PROTOCOL_VERSION } from "../transport/socket-protocol.js";
import { assertSecureSocket } from "./socketSecurity.js";

const unavailable = { code: 1, message: "Socket unavailable. Check the selected path and launcher. Restart manually only after confirming the owner exited." };
const unknown = { code: 2, message: "Cannot verify the socket protocol or permissions. Check the owner and version. Leave the endpoint intact." };

// Only negotiate hello. Never claim a path, attach a session or create a PTY.
export async function socketStatus(path: string) {
  if (process.platform === "win32") return { code: 2, message: "Unix socket status is unavailable on Windows. Check the launching client." };
  try { assertSecureSocket(path); }
  catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT" ? unavailable : unknown; }
  return new Promise<typeof unknown>((resolve) => {
    const socket = createConnection(path);
    const reader = new NdjsonReader(4096, new FrameBudget(4096));
    const timer = setTimeout(() => finish(unknown), 1500);
    function finish(status: typeof unknown) {
      clearTimeout(timer);
      reader.close();
      socket.destroy();
      resolve(status);
    }
    socket.once("error", (error: NodeJS.ErrnoException) =>
      finish(error.code === "ECONNREFUSED" || error.code === "ENOENT" ? unavailable : unknown));
    socket.once("close", () => finish(unknown));
    socket.once("connect", () => socket.write(JSON.stringify({
      id: 1, method: "hello", params: { protocolVersion: SOCKET_PROTOCOL_VERSION },
    }) + "\n"));
    socket.on("data", (chunk: Buffer) => {
      try {
        for (const line of reader.push(chunk)) {
          const reply = JSON.parse(line);
          // client.count and session events can precede the hello response.
          if (reply?.id !== 1) continue;
          return finish(!reply.error && reply.result?.protocolVersion === SOCKET_PROTOCOL_VERSION
            ? { code: 0, message: "Toolkit socket responding. This probe does not establish process ownership or PTY readiness. Stop only through the owning launcher." }
            : unknown);
        }
      } catch { finish(unknown); }
    });
  });
}
