import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { createToolProxyServer } from "../src/transport/socket.ts";
import { TerminalManager } from "../src/terminal/index.ts";
import { stdioFixtureEnv } from "./stdio-fixture-env.mjs";
import { socketPathForTest, waitFor } from "./helpers.mjs";
import { discoverRuntimes } from "../src/runtime/registry.ts";
for (const proxy of [false,true]) test("logging wire "+(proxy?"proxy":"direct"),{timeout:30000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),"tt-log-wire-"));
 const socket=socketPathForTest(join(dir,"proxy.sock"));
 const manager=proxy?new TerminalManager():undefined;
 const server=manager?createToolProxyServer(socket,manager):undefined;
 const client=new Client({name:"logging-test",version:"1"});
 const events=[];
 client.setNotificationHandler(LoggingMessageNotificationSchema,async n=>events.push(n.params.data));
 try {
 if(server&&!server.listening) await new Promise((r,j)=>server.once("listening",r).once("error",j));
 await client.connect(new StdioClientTransport({command:process.execPath,args:["dist/index.js",...(proxy?["--mcp","--socket",socket]:["--headless"])],env:stdioFixtureEnv(dir),stderr:"pipe"}));
 assert.ok(client.getServerCapabilities().logging);
 await client.setLoggingLevel("info");
 const runtime=discoverRuntimes().info.runtimes.find(p=>p.replaceAll(String.fromCharCode(92),"/").split("/").at(-1).toLowerCase().replace(".exe","")==="node");
 assert.ok(runtime);
 const result=await client.callTool({name:"execute",arguments:{runtime,code:"setTimeout(()=>{},500)",timeout:0}});
 const id=result.content[0].text.match(/executionId: ([\w-]+)/)?.[1];
 assert.ok(id,JSON.stringify(result));
 await waitFor(()=>events.some(e=>e.executionId===id&&e.status==="completed"),{timeoutMs:10000});
 assert.deepEqual(events.filter(e=>e.executionId===id).map(e=>e.status),["starting","running","running","completed"]);
 await client.callTool({name:"removeExecution",arguments:{executionId:id}});
 }finally{await client.close().catch(()=>{});if(server)await new Promise(r=>server.close(r));manager?.dispose();await rm(dir,{recursive:true,force:true});}
});
