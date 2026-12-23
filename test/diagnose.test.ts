import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { executionSummary } from "../src/diagnose.ts";

const event = {
  executionId: "12345678-1234-4123-8123-123456789abc",
  request_id: "demo-request-17", status: "running", startedAt: 1704067200000, background: true,
  error: "SYNTHETIC_PRIVATE", command: "SYNTHETIC_PRIVATE", paths: { stdout: "SYNTHETIC_PRIVATE" },
};
const summary = (data: unknown) => executionSummary(Readable.from([Buffer.from(JSON.stringify(data))]));

test("background states use separate execution and request references, without raw data", async () => {
  for (const status of ["starting", "running", "cancelling", "failed", "completed", "cancelled"]) {
    const finished = ["failed", "completed", "cancelled"].includes(status);
    const result = await summary({ ...event, status, finishedAt: finished ? event.startedAt + 1 : undefined });
    assert.equal(result.status, status);
    assert.equal(result.startedAt, "2024-01-01T00:00:00.000Z");
    assert.equal(result.requestRef, "c0f2e0decb958972f55d38a9");
    assert.equal(result.executionRef, "14e8fca665bf27bf085bb955");
    const text = JSON.stringify(result);
    assert.ok(Buffer.byteLength(text) <= 512);
    for (const value of [event.request_id, event.executionId, event.error]) assert.ok(!text.includes(value));
  }
  assert.equal((await summary({ ...event, request_id: undefined })).requestRef, undefined);
  assert.notEqual((await summary({ ...event, request_id: "other" })).requestRef, (await summary(event)).requestRef);
});

test("invalid records and inconsistent timestamps are rejected", async () => {
  for (const change of [{ status: "__proto__" }, { background: false }, { executionId: "invalid" },
    { request_id: "x".repeat(129) }, { startedAt: -1 }, { status: "failed" }, { finishedAt: 1 },
    { status: "completed", finishedAt: 1 }]) await assert.rejects(summary({ ...event, ...change }));
  await assert.rejects(executionSummary(Readable.from([Buffer.from([0xff])])));
});

test("64 KiB inclusive across chunks", async () => {
  const chunk = Buffer.from(JSON.stringify(event).padEnd(65536));
  await executionSummary(Readable.from([chunk.subarray(0, 20), chunk.subarray(20)]));
  await assert.rejects(executionSummary(Readable.from([chunk, Buffer.from(" ")])), /64 KiB/);
});
