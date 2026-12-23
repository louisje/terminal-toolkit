// Byte limits apply before UTF-8 decoding or JSON parsing.
export const MAX_SOCKET_REQUEST_BYTES = 10 * 1024 * 1024;
export const MAX_SOCKET_RESPONSE_BYTES = 64 * 1024 * 1024;
export const MAX_SOCKET_CONNECTIONS = 32;
export const MAX_SOCKET_REQUESTS_PER_CONNECTION = 16;
export const MAX_SOCKET_REQUESTS = 64;
export const MAX_SOCKET_PENDING_BYTES = 64 * 1024 * 1024;

export class FrameBudget {
  private used = 0;
  constructor(private readonly limit: number) {}
  reserve(bytes: number): void {
    if (bytes > this.limit - this.used) throw new Error("Socket buffer budget exceeded");
    this.used += bytes;
  }
  release(bytes: number): void { this.used -= bytes; }
}

// Retain one geometrically grown buffer, avoiding per-chunk allocations for
// fragmented input. The caller must close the reader on disconnect or error.
export class NdjsonReader {
  private buffer = Buffer.alloc(0);
  private length = 0;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });
  constructor(private readonly max: number, private readonly budget: FrameBudget) {}
  push(chunk: Buffer): string[] {
    const lines: string[] = [];
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const stop = end < 0 ? chunk.length : end;
      const part = chunk.subarray(start, stop);
      if (part.length > this.max - this.length) throw new Error("Socket frame too large");
      if (end >= 0 && this.length === 0) {
        lines.push(this.decoder.decode(part));
      } else {
        const required = this.length + part.length;
        if (required > this.buffer.length) {
          const capacity = Math.min(this.max, Math.max(required, this.buffer.length * 2, 1024));
          this.budget.reserve(capacity - this.buffer.length);
          try {
            const next = Buffer.allocUnsafe(capacity);
            this.buffer.copy(next, 0, 0, this.length);
            this.buffer = next;
          } catch (error) { this.budget.release(capacity - this.buffer.length); throw error; }
        }
        part.copy(this.buffer, this.length);
        this.length = required;
        if (end >= 0) {
          lines.push(this.decoder.decode(this.buffer.subarray(0, this.length)));
          this.close();
        }
      }
      if (end < 0) break;
      start = end + 1;
    }
    return lines;
  }
  close(): void {
    this.budget.release(this.buffer.length);
    this.buffer = Buffer.alloc(0);
    this.length = 0;
  }
}

// Monotonic token bucket for control and tool frames alike.
export class FrameRateLimiter {
  private tokens: number;
  private last = performance.now();
  constructor(private readonly rate: number, private readonly burst: number) { this.tokens = burst; }
  take(count: number): boolean {
    const now = performance.now();
    this.tokens = Math.min(this.burst, this.tokens + (now - this.last) * this.rate / 1000);
    this.last = now;
    if (count > this.tokens) return false;
    this.tokens -= count;
    return true;
  }
}
