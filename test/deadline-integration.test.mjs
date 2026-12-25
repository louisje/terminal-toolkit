import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createToolProxyServer } from "../src/transport/socket.ts";
import { TerminalManager } from "../src/terminal/index.ts";
import { stdioFixtureEnv } from "./stdio-fixture-env.mjs";
import { socketPathForTest } from "./helpers.mjs";

const hint = (remainingMs) => ({ "terminal-toolkit/responseDeadline": {timeoutMs:120000, remainingMs, deadline:new Date(Date.now()+remainingMs).toISOString()} });
for (const proxy of [false,true]) for (const codemode of [false,true]) {
  test(`deadline propagation: ${proxy?"socket":"headless"} ${codemode?"codemode":"standard"}`, {timeout:30000}, async () => {
    const dir=await mkdtemp(join(tmpdir(),"tt-deadline-"));
    const socket=socketPathForTest(join(dir,"proxy.sock"));
    const manager=proxy?new TerminalManager():undefined;
    const server=manager?createToolProxyServer(socket,manager):undefined;
    if(server&&!server.listening) await new Promise((resolve,reject)=>server.once("listening",resolve).once("error",reject));
    const client=new Client({name:"deadline-test",version:"1"});
    const transport=new StdioClientTransport({command:process.execPath,args:["dist/index.js",...(proxy?["--mcp","--socket",socket]:["--headless"]),...(codemode?["--codemode"]:[])],env:stdioFixtureEnv(dir),stderr:"pipe"});
    try {
      await client.connect(transport);
      const call=async (name,args,remainingMs)=>client.callTool({
        name:codemode?"codemode":name,
        arguments:codemode?{code:`text(await tools.${name}(${JSON.stringify(args)}))`}:args,
        ...(remainingMs===undefined?{}:{_meta:hint(remainingMs)})
      });
      const detached=await call("execute",{code:"sleep 2; printf deadline-ok"},16000);
      assert.notEqual(detached.isError,true,JSON.stringify(detached));
      const executionId=detached.content[0].text.match(/executionId: ([\w-]+)/)?.[1];
      assert.ok(executionId,JSON.stringify(detached));
      const waiting=await call("waitExecution",{executionId},9000);
      assert.notEqual(waiting.isError,true,JSON.stringify(waiting));
      assert.equal(JSON.parse(waiting.content[0].text).status,"running");
      const result=await call("waitExecution",{executionId});
      assert.equal(JSON.parse(result.content[0].text).status,"completed");
      const output=await call("read",{path:"execution://"+executionId+"/stdout"});
      assert.match(output.content[0].text,/deadline-ok/);
      const partial=await call("read",{path:"execution://"+executionId+"/stdout",timeout:0},9000);
      assert.match(partial.content.map(c=>c.text).join("\n"),/"incomplete":true/);
      const target=join(dir,"must-not-exist");
      const rejected=await call("write",{path:target,content:"no"},9000);
      assert.equal(rejected.isError,true,JSON.stringify(rejected));
      assert.match(rejected.content[0].text,/operation not started/);
      await assert.rejects(access(target),{code:"ENOENT"});
      if(codemode) {
        const result=await client.callTool({name:"codemode",arguments:{timeoutMs:12000,code:'await tools.sleep({milliseconds:1000}); text(await tools.execute({code:"sleep 3; printf nested-ok"}))'}});
        assert.notEqual(result.isError,true,JSON.stringify(result));
        const id=result.content[0].text.match(/executionId: ([\w-]+)/)?.[1];
        assert.ok(id,JSON.stringify(result));
        await call("cancelExecution",{executionId:id});
      }
      await call("removeExecution",{executionId});
    } finally {
      await client.close().catch(()=>{});
      if(server) await new Promise(resolve=>server.close(resolve));
      manager?.dispose();
      await rm(dir,{recursive:true,force:true});
    }
  });
}
