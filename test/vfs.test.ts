import { test } from "node:test";
import { mkdtemp, rm, symlink, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strict as assert } from "node:assert";
import { createRequestContext, requestContextStorage } from "../src/requestContext.js";
import { handleOperatorTool as op } from "../src/tools/operators.js";
import { handleExtraOperatorTool as search } from "../src/tools/extra-operators.js";
import { storeResult } from "../src/tools/resultStore.js";
const run = (id: string, fn: () => Promise<void>) => requestContextStorage.run(createRequestContext({"openai/session": id}), fn);
const body = (r: {content: {text: string}[]}) => r.content[0].text;
test("physical lifecycle refuses overwrite and recursive removal", async () => {
  const dir = await mkdtemp(join(tmpdir(),"vfs-physical-"));
  try {
    const a=join(dir,"a"), b=join(dir,"b"), c=join(dir,"c");
    await op("write",{path:a,content:"original"});
    await op("write",{path:b,content:"existing"});
    await assert.rejects(op("moveFile",{path:a,destination:b}),/EEXIST/);
    assert.equal(await readFile(a,"utf8"),"original");
    assert.equal(await readFile(b,"utf8"),"existing");
    await op("moveFile",{path:a,destination:c});
    assert.equal(await readFile(c,"utf8"),"original");
    await assert.rejects(readFile(a),/ENOENT/);
    await assert.rejects(op("removeFile",{path:dir,recursive:true}),/not supported/);
    await assert.rejects(op("removeFile",{path:dir}),/ENOTEMPTY|EEXIST/);
    await assert.rejects(op("moveFile",{path:dir,destination:join(dir,"other")}),/regular files/);
    if(process.platform!=="win32") {
      const alias=join(dir,"alias");
      await symlink(c,alias);
      await op("removeFile",{path:alias});
      assert.equal(await readFile(c,"utf8"),"original");
    }
    await op("removeFile",{path:b});
    await op("removeFile",{path:c});
    await op("removeFile",{path:dir});
  } finally {await rm(dir,{recursive:true,force:true});}
});
test("memory workspace nested paths, search, limits and isolation", async () => {
  await run("vfs-A", async () => {
    await op("write", {path:"memory://plans/a.txt", content:"first\nneedle"});
    await op("write", {path:"memory://plans/deep/b.md", content:"needle"});
    await op("write", {path:"memory://todo.txt", content:"task"});
    assert.equal(body(await search("list", {path:"memory://"})), "plans/\ntodo.txt");
    assert.equal(body(await search("list", {path:"memory://plans/"})), "a.txt\ndeep/");
    assert.match(body(await search("find", {path:"memory://plans",pattern:"*.md"})), /memory:\/\/plans\/deep\/b.md/);
    assert.match(body(await search("find", {path:"memory://",pattern:"deep"})), /memory:\/\/plans\/deep\//);
    assert.equal(body(await search("grep", {path:"memory://plans",pattern:"needle",glob:"*.txt"})), "memory://plans/a.txt:2:needle");
    await op("edit", {path:"memory://plans/a.txt",edits:[{oldText:"needle",newText:"done"}]});
    assert.equal(body(await op("read",{path:"memory://plans/a.txt",offset:-1})), "done");
    for (const path of ["memory://plans","memory://todo.txt/child"]) await assert.rejects(op("write",{path,content:"bad"}), /conflict/);
    for (const path of ["memory://../bad","memory://a//b","memory://a/%2e%2e/b","memory://a\\b","memory:///"]) await assert.rejects(op("write",{path,content:"bad"}), /Invalid/);
    await assert.rejects(search("list",{path:"memory://todo.txt"}),/directory/);
    assert.match(body(await search("list",{path:"memory://",limit:1})), /limit reached/);
  });
  await run("vfs-B", async () => {
    assert.equal(body(await search("list",{path:"memory://"})), "");
    await assert.rejects(op("read",{path:"memory://plans/a.txt"}), /not found/);
  });
});
test("memory lifecycle operations preserve empty directories and reject unsafe moves", async () => {
  await run("vfs-life", async () => {
    await op("mkdir",{path:"memory://a/empty"});
    assert.equal(body(await search("list",{path:"memory://a/empty"})),"");
    assert.equal(JSON.parse(body(await op("statFile",{path:"memory://a/empty"}))).type,"directory");
    await op("write",{path:"memory://a/task.txt",content:"中"});
    assert.equal(JSON.parse(body(await op("statFile",{path:"memory://a/task.txt"}))).size,3);
    await assert.rejects(op("removeFile",{path:"memory://a"}),/not empty/);
    await assert.rejects(op("moveFile",{path:"memory://a",destination:"memory://a/child"}),/Invalid/);
    await assert.rejects(op("moveFile",{path:"memory://a/task.txt",destination:"memory://a/empty"}),/already exists/);
    await op("moveFile",{path:"memory://a",destination:"memory://b/nested"});
    assert.equal(body(await op("read",{path:"memory://b/nested/task.txt"})),"中");
    assert.equal(body(await search("list",{path:"memory://b/nested/empty"})),"");
    await assert.rejects(op("statFile",{path:"memory://a"}),/not found/);
    await op("removeFile",{path:"memory://b",recursive:true});
    assert.equal(body(await search("list",{path:"memory://"})),"");
    await assert.rejects(op("removeFile",{path:"memory://",recursive:true}),/root/);
  });
});
test("memory quota rejects writes without losing old content", async () => {
  await run("vfs-quota", async () => {
    for(let i=0;i<16;i++) await op("write",{path:"memory://"+i,content:"x".repeat(16384)});
    await assert.rejects(op("write",{path:"memory://overflow",content:"x"}),/256 KiB/);
    await op("write",{path:"memory://0",content:"small"});
    await op("write",{path:"memory://overflow",content:"x"});
    assert.equal(body(await op("read",{path:"memory://0"})),"small");
  });
});
test("result root discovery is scoped without changing direct ID access", async () => {
  let id = "";
  await run("result-A", async () => {
    id = storeResult("private needle")!;
    assert.equal(body(await search("list",{path:"result://"})),id.slice("result://".length));
    assert.equal(body(await search("find",{path:"result://",pattern:"*"})),id);
    assert.match(body(await search("grep",{path:"result://",pattern:"needle"})),/private needle/);
  });
  await run("result-B", async () => {
    assert.equal(body(await search("list",{path:"result://"})),"");
    assert.equal(body(await op("read",{path:id})),"private needle");
  });
  await assert.rejects(search("list",{path:"result://"}),/identity/);
});
test("read-only providers reject mutations and unknown schemes never fall through", async () => {
  const result = storeResult("needle")!;
  for (const path of [result,"builtin://skills/scratchpad/SKILL.md","execution://unknown/stdout"]) {
    await assert.rejects(op("write",{path,content:"bad"}),/read-only/);
    await assert.rejects(op("edit",{path,edits:[{oldText:"a",newText:"b"}]}),/read-only/);
    await assert.rejects(op("mkdir",{path}),/does not support/);
    await assert.rejects(op("removeFile",{path}),/does not support/);
    await assert.rejects(op("moveFile",{path,destination:path}),/same writable/);
  }
  assert.equal(body(await search("find",{path:result,pattern:"*"})),result);
  assert.match(body(await search("grep",{path:result,pattern:"needle"})),/needle/);
  assert.match(body(await search("list",{path:"builtin://skills/"})),/scratchpad\//);
  assert.match(body(await search("find",{path:"builtin://skills/scratchpad",pattern:"SKILL.md"})),/builtin:\/\/skills\/scratchpad\/SKILL.md/);
  assert.match(body(await search("grep",{path:"builtin://skills/scratchpad",pattern:"scratchpad",literal:true})),/builtin:\/\//);
  await assert.rejects(op("write",{path:"unknown://file",content:"bad"}),/Unsupported/);
});
