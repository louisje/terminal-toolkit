import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createRequestContext, requestContextStorage } from "../src/requestContext.js";
import { handleOperatorTool } from "../src/tools/operators.js";
import { handleExtraOperatorTool } from "../src/tools/extra-operators.js";

const path = "memory://scratchpad.md";
const run = (id: string, fn: () => Promise<void>) => requestContextStorage.run(createRequestContext({"openai/session": id}), fn);
test("scratchpad isolates concurrent conversations and supports core operations", async () => {
  await Promise.all(["A", "B"].map(id => run(id, async () => {
    await assert.rejects(handleOperatorTool("read", {path}), /not found/);
    await handleOperatorTool("write", {path, content: id + "\nnext"});
    await handleOperatorTool("edit", {path, edits: [{oldText:"next", newText:"done"}]});
    assert.equal((await handleOperatorTool("read", {path})).content[0].text, id + "\ndone");
    assert.equal((await handleOperatorTool("read", {path, offset:-1})).content[0].text, "done");
    assert.equal((await handleExtraOperatorTool("list", {path:"memory://"})).content[0].text, "scratchpad.md");
    assert.equal((await handleExtraOperatorTool("find", {path:"memory://", pattern:"*.md"})).content[0].text, path);
    assert.match((await handleExtraOperatorTool("grep", {path:"memory://", pattern:id})).content[0].text, /scratchpad.md:1:/);
    await assert.rejects(handleOperatorTool("write", {path, content:"中".repeat(6000)}), /16 KiB/);
    await assert.rejects(handleOperatorTool("write", {path:"memory://../scratchpad.md", content:"bad"}), /Invalid/);
    assert.equal((await handleOperatorTool("read", {path})).content[0].text, id + "\ndone");
  })));
  await assert.rejects(handleOperatorTool("read", {path}), /identity/);
  await assert.rejects(handleOperatorTool("write", {path, content:"bad"}), /identity/);
  await assert.rejects(handleExtraOperatorTool("list", {path:"memory://"}), /identity/);
});

test("reincarnation transfers one workspace with only the previous reader", async () => {
  const { handleMemoryLifecycle: lifecycle } = await import("../src/tools/memoryLifecycle.js");
  const freeze = () => JSON.parse(lifecycle("incarnate", {}).content[0].text).token as string;
  const rebirth = (token: string) => lifecycle("reincarnate", {token});
  let token = "";
  await run("life-A", async () => {
    await handleOperatorTool("write", {path, content:"first"});
    token = freeze();
    assert.equal(freeze(), token);
    assert.equal((await handleOperatorTool("read", {path})).content[0].text,"first");
    await assert.rejects(handleOperatorTool("write", {path, content:"blocked"}), /read-only/);
    await assert.rejects(handleOperatorTool("edit", {path, edits:[{oldText:"first",newText:"blocked"}]}), /read-only/);
    await assert.rejects(handleOperatorTool("mkdir", {path:"memory://"}), /read-only/);
    await assert.rejects(handleOperatorTool("mkdir", {path:"memory://new"}), /read-only/);
    await assert.rejects(handleOperatorTool("moveFile", {path,destination:"memory://new.md"}), /read-only/);
    await assert.rejects(handleOperatorTool("removeFile", {path}), /read-only/);
  });
  await requestContextStorage.run(createRequestContext({"openai/session":"foreign","openai/subject":"different"}),async () => {
    assert.throws(() => rebirth(token), /Invalid/);
  });
  await run("life-nonempty", async () => {
    await handleOperatorTool("write", {path,content:"keep"});
    assert.throws(() => rebirth(token), /already/);
    assert.equal((await handleOperatorTool("read", {path})).content[0].text,"keep");
  });
  await run("life-B", async () => {
    rebirth(token);
    assert.throws(() => rebirth(token), /consumed/);
    await handleOperatorTool("write", {path,content:"second"});
  });
  await run("life-A", async () => {
    assert.equal((await handleOperatorTool("read", {path})).content[0].text,"second");
    assert.throws(freeze,/read-only/);
    await assert.rejects(handleOperatorTool("write", {path,content:"blocked"}), /read-only/);
    assert.match((await handleExtraOperatorTool("grep",{path:"memory://",pattern:"second"})).content[0].text,/second/);
  });
  await run("life-B", async () => {
    token=freeze();
    rebirth(token);
    token=freeze();
  });
  const winners = await Promise.all(["life-C","life-D"].map(id => requestContextStorage.run(createRequestContext({"openai/session":id}),async () => {
    try { rebirth(token); return id; } catch { return null; }
  })));
  assert.equal(winners.filter(Boolean).length,1);
  await run("life-A", async () => {
    await assert.rejects(handleOperatorTool("read",{path}),/not found/);
  });
  await run("life-B", async () => {
    assert.equal((await handleOperatorTool("read",{path})).content[0].text,"second");
    await assert.rejects(handleOperatorTool("write",{path,content:"blocked"}),/read-only/);
  });
  assert.throws(freeze,/identity/);
});
