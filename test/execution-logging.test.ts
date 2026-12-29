import test from "node:test";
import assert from "node:assert/strict";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LoggingMessageNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { installExecutionLogging, boundedExecutionLogger, executionLoggingScope } from "../src/runtime/executionLogging.ts";
import { ExecutionManager } from "../src/runtime/manager.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";

test("logging opt-in, severity and execution lifecycle", async t => {
  const server = new Server({name:"test",version:"1"}, {capabilities:{logging:{}}});
  const logger = installExecutionLogging(server);
  const client = new Client({name:"test",version:"1"});
  const notices: unknown[] = [];
  client.setNotificationHandler(LoggingMessageNotificationSchema, async n => { notices.push(n.params.data); });
  const [a,b] = InMemoryTransport.createLinkedPair();
  await server.connect(a); await client.connect(b);
  t.after(async () => { await client.close(); await server.close(); });
  assert.equal(logger.enabled(), false);
  await client.setLoggingLevel("error");
  assert.equal(logger.enabled(), true);
  const event = {executionId:"test",status:"running" as const,background:false,timestamp:1};
  logger.publish(event); logger.publish({...event,status:"failed"});
  await tick(); await tick();
  assert.equal(notices.length,1);
  await client.setLoggingLevel("info");
  const root = await mkdtemp(join(tmpdir(),"tt-log-"));
  const manager = new ExecutionManager(root);
  t.after(async () => { await manager.shutdown(); await rm(root,{recursive:true,force:true}); });
  const execution = await executionLoggingScope.run(logger.publish, () => manager.start({tool:"execute",command:process.execPath,args:["-e","setTimeout(()=>{},100)"],cwd:process.cwd()}));
  await execution.ready; execution.detach(); await execution.done; await tick(); await tick();
  const events = (notices as Array<{executionId:string,status:string,background:boolean}>).filter(n=>n.executionId===execution.info.executionId);
  assert.deepEqual(events.map(n=>n.status),["starting","running","running","completed"]);
  assert.equal(events[2].background,true);
});
test("blocked logging sink remains bounded and close discards queued records", async () => {
  let release!:()=>void;
  let calls=0;
  const logger=boundedExecutionLogger(async()=>{calls++;await new Promise<void>(r=>{release=r;});});
  for(let i=0;i<100;i++) logger.publish({executionId:"test",status:"running",background:false,timestamp:i});
  await tick(); assert.equal(calls,1);
  logger.close(); release(); await tick(); assert.equal(calls,1);
});

test("socket execution logs are opt-in and scoped to the originating socket", {timeout:15000}, async () => {
  const {createToolProxyServer}=await import("../src/transport/socket.ts");
  const {TerminalManager}=await import("../src/terminal/index.ts");
  const {discoverRuntimes}=await import("../src/runtime/registry.ts");
  const {executionManager}=await import("../src/tools/runtime.ts");
  const {socketPathForTest,waitFor}=await import("./helpers.mjs");
  const {connect}=await import("node:net");
  const {once}=await import("node:events");
  const root=await mkdtemp(join(tmpdir(),"tt-socket-log-"));
  const endpoint=socketPathForTest(join(root,"socket"));
  const server=createToolProxyServer(endpoint,new TerminalManager(),undefined,true);
  const sockets: ReturnType<typeof connect>[]=[];
  try {
    if(!server.listening) await once(server,"listening");
    async function peer(){
      const socket=connect(endpoint); sockets.push(socket); await once(socket,"connect");
      const frames:any[]=[]; let buffer="";
      socket.on("data",chunk=>{buffer+=chunk.toString();let i;while((i=buffer.indexOf("\n"))>=0){frames.push(JSON.parse(buffer.slice(0,i)));buffer=buffer.slice(i+1);}});
      return {socket,frames};
    }
    const a=await peer(), b=await peer();
    const runtime=discoverRuntimes().info.runtimes.find(p=>/[\\/]node(?:\.exe)?$/i.test(p));
    assert.ok(runtime);
    a.socket.write(JSON.stringify({id:1,method:"execute",executionLogging:true,params:{runtime,code:"setTimeout(()=>{},300)",timeout:0}})+"\n");
    await waitFor(()=>a.frames.some(f=>f.event==="execution.logging"&&f.data.status==="completed"),{timeoutMs:10000});
    const logs=a.frames.filter(f=>f.event==="execution.logging");
    assert.deepEqual(logs.map(f=>f.data.status),["starting","running","running","completed"]);
    assert.equal(b.frames.some(f=>f.event==="execution.logging"),false);
    await executionManager.remove(logs[0].data.executionId);
  } finally {
    for(const socket of sockets)socket.destroy();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(root,{recursive:true,force:true});
  }
});
