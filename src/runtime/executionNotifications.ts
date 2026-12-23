// Local experimental notifications. The send function must be bound to one
// physical MCP connection; never reuse it after disconnect.
export type TerminalExecutionStatus = "completed" | "failed" | "cancelled";
export interface ExecutionNotice {
  conversation: string;
  execution: string;
  generation: number;
  status: TerminalExecutionStatus;
}
export type ExecutionNoticeSender = (notice: Readonly<ExecutionNotice>) => Promise<void>;
export interface LocalExecutionBinding {
  publisher: ExecutionNotificationPublisher;
  conversation: string;
}

export const EXECUTION_NOTIFICATION_METHOD = "notifications/terminal-toolkit/execution";
const QUEUE_LIMIT = 64;
function validId(value: string): boolean {
  return typeof value === "string" && /^[!-~]{1,128}$/.test(value);
}

// One publisher per physical connection. No work is retried on a replacement
// connection. Polling remains the recovery path for dropped notifications.
export class ExecutionNotificationPublisher {
  private readonly queue: Readonly<ExecutionNotice>[] = [];
  private active = true;
  private sending = false;
  private dropped = 0;
  private failed = 0;
  constructor(readonly generation: number, private readonly send: ExecutionNoticeSender) {
    if (!Number.isSafeInteger(generation) || generation <= 0) throw new Error("Invalid generation");
  }

  // Only a trusted local adapter may supply conversation and execution IDs.
  // Do not derive this binding from tool arguments or unverified notifications.
  bind(conversation: string, execution: string): (status: TerminalExecutionStatus) => boolean {
    if (!this.active || !validId(conversation) || !validId(execution)) throw new Error("Invalid execution binding");
    let used = false;
    return status => {
      if (used || !this.active) return false;
      used = true;
      if (status !== "completed" && status !== "failed" && status !== "cancelled") return false;
      if (this.queue.length + Number(this.sending) >= QUEUE_LIMIT) { this.dropped++; return false; }
      this.queue.push(Object.freeze({ conversation, execution, generation: this.generation, status }));
      this.pump();
      return true;
    };
  }
  private pump(): void {
    if (!this.active || this.sending || !this.queue.length) return;
    const notice = this.queue.shift()!;
    this.sending = true;
    // A blocked sink occupies one slot only. Closing never waits on the sink.
    void Promise.resolve().then(() => {
      if (this.active) return this.send(notice);
    }).catch(() => { this.failed++; }).finally(() => {
      this.sending = false;
      this.pump();
    });
  }
  close(): void {
    if (!this.active) return;
    this.active = false;
    this.dropped += this.queue.length;
    this.queue.length = 0;
  }
  snapshot(): Readonly<{ active: boolean; queued: number; sending: boolean; dropped: number; failed: number }> {
    return { active: this.active, queued: this.queue.length, sending: this.sending, dropped: this.dropped, failed: this.failed };
  }
}
