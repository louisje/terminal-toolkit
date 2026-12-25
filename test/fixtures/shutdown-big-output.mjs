// Fixture: install the stdio shutdown handlers, then queue a large stdout
// write. The parent test closes our stdin while the write is still buffered
// and asserts every byte still arrives before we exit.
import { installStdioShutdownHandlers } from "../../dist/utils/shutdown.js";

installStdioShutdownHandlers({ cleanup: () => {} });

// The real server's MCP transport resumes stdin; do the same so 'end' fires.
process.stdin.resume();

const chunk = Buffer.alloc(5 * 1024 * 1024, 0x61); // 5MB of 'a'
// On Windows, a pipe-backed process.stdout write can block synchronously
// until the parent drains it. Signal immediately before the write there;
// on POSIX, signal after the asynchronous write has been queued.
if (process.platform === "win32") process.stderr.write("READY\n");
process.stdout.write(chunk);
if (process.platform !== "win32") process.stderr.write("READY\n");
