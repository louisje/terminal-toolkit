// src/diagnose.ts
import { createHash } from "node:crypto";
var limit = 64 * 1024;
var next = {
  starting: "Check getExecution again before launching another job.",
  running: "Check getExecution for progress. Do not launch a duplicate.",
  cancelling: "Wait for the final getExecution status before retrying.",
  cancelled: "Verify cancellation was intended before restarting manually.",
  failed: "Review the exit status and local prerequisites before retrying.",
  completed: "The job finished. Check whether the expected result is present."
};
function fingerprint(kind, value) {
  return createHash("sha256").update(kind + ":" + value).digest("hex").slice(0, 24);
}
function timestamp(value) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 253402300799999)
    throw new Error("Invalid timestamp");
  return new Date(value).toISOString();
}
async function executionSummary(input) {
  const chunks = [];
  let length = 0;
  for await (const chunk of input) {
    length += chunk.byteLength;
    if (length > limit) throw new Error("Input exceeds 64 KiB");
    chunks.push(chunk);
  }
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  if (!data || data.background !== true || typeof data.status !== "string" || !Object.hasOwn(next, data.status) || typeof data.executionId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(data.executionId))
    throw new Error("Invalid background execution");
  const status = data.status;
  const finished = ["completed", "failed", "cancelled"].includes(status);
  const startedAt = timestamp(data.startedAt);
  const finishedAt = data.finishedAt === void 0 ? void 0 : timestamp(data.finishedAt);
  if (finished !== !!finishedAt || finishedAt && finishedAt < startedAt) throw new Error("Inconsistent execution times");
  const request = data.request_id;
  if (request !== void 0 && (typeof request !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(request)))
    throw new Error("Invalid request identifier");
  return {
    kind: "execution",
    status,
    startedAt,
    finishedAt,
    executionRef: fingerprint("execution", data.executionId.toLowerCase()),
    requestRef: request === void 0 ? void 0 : fingerprint("request", request),
    outputTruncated: data.outputTruncated === true,
    next: next[status]
  };
}
async function runDiagnosis(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log("terminal-toolkit diagnose < metadata.json\nSupply one background getExecution JSON record (64 KiB max). Add request_id only for a known Tunnel request. Use metadata only, without commands, output or secrets.");
    return;
  }
  try {
    if (args.length || process.stdin.isTTY) throw new Error();
    console.log(JSON.stringify(await executionSummary(process.stdin)));
  } catch {
    console.error("Provide one valid background getExecution record on stdin, at most 64 KiB. See diagnose --help.");
    process.exitCode = 2;
  }
}
export {
  executionSummary,
  runDiagnosis
};
