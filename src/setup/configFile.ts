import * as fs from "node:fs";
import * as toml from "smol-toml";

export const MAX_TOML_BYTES = 64 * 1024;
export const MAX_TOML_LINES = 2048;
export const MAX_TOML_LINE_BYTES = 8192;

// Read from one descriptor and bound the bytes before passing input to the parser.
export function readBoundedToml(path: string): Record<string, any> {
  let fd: number;
  try {
    fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_TOML_BYTES)
      throw new Error("TOML configuration must be a regular file of at most 64 KiB");
    const bytes = Buffer.allocUnsafe(MAX_TOML_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = fs.readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length > MAX_TOML_BYTES) throw new Error("TOML configuration exceeds 64 KiB");
    let lines = 1;
    let lineBytes = 0;
    for (let i = 0; i < length; i++) {
      if (bytes[i] === 10) {
        if (++lines > MAX_TOML_LINES) throw new Error("TOML configuration exceeds line limit");
        lineBytes = 0;
      } else if (++lineBytes > MAX_TOML_LINE_BYTES) {
        throw new Error("TOML configuration exceeds line length limit");
      }
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length));
    try { return text.trim() ? toml.parse(text) : {}; }
    catch { throw new Error("Check TOML syntax before running setup"); }
  } finally { fs.closeSync(fd); }
}
