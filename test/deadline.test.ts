import test from "node:test";
import assert from "node:assert/strict";
import { readRange } from "../src/tools/readRange.ts";
import { handleExtraOperatorTool } from "../src/tools/extra-operators.ts";
import { storeResult } from "../src/tools/resultStore.ts";
import { DEADLINE_MARGIN_MS, RESPONSE_MARGIN_MS } from "../src/runtime/deadline.ts";
import { requestContextStorage } from "../src/requestContext.ts";
import { deriveDeadline, getDeadline, getRemainingMs, getEffectiveTimeout, withDeadline } from "../src/runtime/deadline.ts";

test("deadline inheritance uses earliest deadline and reserves margin once", () => {
  requestContextStorage.run({responseDeadline:{timeoutMs:120000,deadlineAt:120000,receivedAt:0}}, () => {
    assert.equal(deriveDeadline(100000,0),100000);
    withDeadline(100000, () => {
      assert.equal(getRemainingMs(40000),60000);
      assert.equal(getEffectiveTimeout(60000,10000,40000),50000);
      withDeadline(110000, () => assert.equal(getDeadline(),100000));
      withDeadline(80000, () => assert.equal(getEffectiveTimeout(60000,10000,40000),30000));
      assert.equal(getDeadline(),100000);
      assert.equal(getEffectiveTimeout(60000,10000,95000),0);
    });
    assert.equal(getDeadline(),115000);
  });
  assert.equal(getDeadline(),undefined);
  assert.equal(getEffectiveTimeout(60000),60000);
});

test("transport reserve preserves spacing without repeated deductions", () => {
  assert.equal(RESPONSE_MARGIN_MS,5000);
  for (const [upstream,hard,soft] of [[120000,100000,90000],[105000,100000,90000],[100000,95000,85000],[60000,55000,45000],[30000,25000,15000],[15000,10000,0],[5000,0,0],[2000,-3000,0]]) {
    requestContextStorage.run({responseDeadline:{timeoutMs:upstream,deadlineAt:upstream,receivedAt:0}}, () => {
      assert.equal(deriveDeadline(100000,0),hard);
      withDeadline(hard, () => {
        assert.equal(getEffectiveTimeout(Infinity,DEADLINE_MARGIN_MS,0),soft);
        withDeadline(deriveDeadline(100000,0), () => assert.equal(getDeadline(),hard));
      });
    });
  }
});

test("filesystem soft deadline bounds even an unlimited local timeout", async () => {
  const path = storeResult("needle\n" + "other\n".repeat(500000))!;
  const result = await withDeadline(Date.now() + DEADLINE_MARGIN_MS, () =>
    readRange({path, timeout:0}));
  assert.equal(result.content[0].text,"");
  assert.match(result.content[1].text, /"timedOut":true,"incomplete":true/);
  for (const name of ["list","grep","find"]) {
    const partial = await withDeadline(Date.now() + DEADLINE_MARGIN_MS, () =>
      handleExtraOperatorTool(name,{path,pattern:"needle",timeout:0}));
    assert.match(partial.content[0].text,/timedOut=true incomplete=true/);
  }
  const partial = await withDeadline(Date.now() + DEADLINE_MARGIN_MS + 30, () =>
    handleExtraOperatorTool("grep",{path,pattern:"absent",timeout:0}));
  assert.match(partial.content[0].text,/timedOut=true incomplete=true/);
  await assert.rejects(withDeadline(Date.now() + DEADLINE_MARGIN_MS, () =>
    handleExtraOperatorTool("grep",{path,timeout:0})));
  await assert.rejects(withDeadline(Date.now() + DEADLINE_MARGIN_MS, () =>
    readRange({path,timeout:0},AbortSignal.abort())),/aborted/);
});

test("concurrent scopes do not share local deadlines", async () => {
  await Promise.all([100000,200000].map(value => withDeadline(value, async () => {
    await Promise.resolve();
    assert.equal(getDeadline(),value);
  })));
  assert.equal(getDeadline(),undefined);
});
