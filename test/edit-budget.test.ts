import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleOperatorTool } from "../src/tools/operators.js";

test("edit rejects oversized inputs before reading or writing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tt-edit-budget-"));
  const path = join(dir, "file");
  try {
    await writeFile(path, "original");
    await assert.rejects(handleOperatorTool("edit", {path, edits: Array(257).fill({})}), /Too many edits/);
    await assert.rejects(handleOperatorTool("edit", {path, edits: [{oldText:"original",newText:"中".repeat(350000)}]}), /1 MiB/);
    await assert.rejects(handleOperatorTool("edit", {path, edits: [{}]}));
    assert.equal(await readFile(path,"utf8"), "original");
    await handleOperatorTool("edit", {path, edits: [{oldText:"original",newText:"updated"}]});
    assert.equal(await readFile(path,"utf8"), "updated");
  } finally { await rm(dir, {recursive:true,force:true}); }
});
