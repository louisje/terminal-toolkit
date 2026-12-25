import { discoverRuntimes } from "../src/runtime/registry.ts";
const pythonRuntime = discoverRuntimes().info.runtimes.find(p => /[\\/]python(?:\.exe)?$/i.test(p));
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createToolProxyServer } from '../src/transport/socket.ts';
import { TerminalManager } from '../src/terminal/index.ts';
import { executionManager } from '../src/tools/runtime.ts';
import { stdioFixtureEnv } from './stdio-fixture-env.mjs';
import { socketPathForTest } from './helpers.mjs';

for (const mode of ['headless','proxy']) {
  test(mode+' MCP warning detaches runtime tools', {timeout:20000}, async () => {
    const dir=await mkdtemp(join(tmpdir(),'tt-warning-e2e-'));
    const previousDiagnostics=process.env.TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS;
    if(mode==='proxy') process.env.TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS='1';
    const path=socketPathForTest(join(dir,'proxy.sock'));
    const manager=mode==='proxy'?new TerminalManager():undefined;
    const server=manager?createToolProxyServer(path,manager):undefined;
    if(server&&!server.listening) await new Promise(r=>server.once('listening',r));
    const client=new Client({name:'warning-test',version:'1'});
    const runnerPath=process.env.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER;
    const testBackend=process.platform==='win32'&&runnerPath?{NODE_ENV:'test',TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER:runnerPath}:{};
    const transport=new StdioClientTransport({command:process.execPath,args:['dist/index.js',...(server?['--mcp','--socket',path]:['--headless'])],env:{...stdioFixtureEnv(dir),...testBackend,TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS:'1'},stderr:'pipe'});
    let diagnostics='';
    transport.stderr?.on('data', chunk=>{diagnostics=(diagnostics+chunk.toString()).slice(-8192);});
    const send=transport.send.bind(transport);
    let requestId;
    transport.send=msg=>{
      if(msg.method==='tools/call') requestId=msg.id;
      return send(msg);
    };
    const acks=[];
    client.fallbackNotificationHandler=async msg=>{if(msg.method==='notifications/tunnel/response_timeout_ack') acks.push(msg.params.requestId);};
    try {
      await client.connect(transport);
      for(const [name,args] of [['execute',{code:'sleep 5; echo done'}],['execute', { runtime: pythonRuntime, code:'import time; time.sleep(5); print("done")'}]]){
        const pending=client.callTool({name,arguments:{...args,timeout:30}});
        const id=requestId;
        await new Promise(r=>setTimeout(r,100));
        await send({jsonrpc:'2.0',method:'notifications/tunnel/response_timeout_warning',params:{requestId:id,remainingMs:10000}});
        const result=await pending;
        assert.notEqual(result.isError,true,JSON.stringify(result));
        const executionId=result.content[0].text.match(/executionId: ([\w-]+)/)?.[1];
        assert.ok(executionId,JSON.stringify(result));
        assert.ok(acks.includes(id));
        const info=JSON.parse((await client.callTool({name:'getExecution',arguments:{executionId}})).content[0].text);
        assert.equal(info.background,true);
        const waiting=client.callTool({name:'waitExecution',arguments:{executionId,timeout:90}});
        const waitId=requestId;
        await new Promise(r=>setTimeout(r,100));
        await send({jsonrpc:'2.0',method:'notifications/tunnel/response_timeout_warning',params:{requestId:waitId,remainingMs:10000}});
        const waited=await waiting;
        assert.notEqual(waited.isError,true,JSON.stringify(waited));
        const snapshot=JSON.parse(waited.content[0].text);
        assert.equal(snapshot.executionId,executionId);
        assert.equal(snapshot.status,'running',JSON.stringify({snapshot,diagnostics}));
        assert.ok(acks.includes(waitId));
        const cancelling=await client.callTool({name:'cancelExecution',arguments:{executionId}});
        assert.notEqual(cancelling.isError,true,JSON.stringify(cancelling));
        const terminal=await client.callTool({name:'waitExecution',arguments:{executionId,timeout:5}});
        assert.notEqual(terminal.isError,true,JSON.stringify(terminal));
        assert.equal(JSON.parse(terminal.content[0].text).status,'cancelled', JSON.stringify({snapshot:JSON.parse(terminal.content[0].text),diagnostics:diagnostics.split('\n').filter(line=>line.includes('[tt-runtime-diagnostic]'))}));
        if(testBackend.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER && mode==='headless') assert.match(diagnostics,/windows-go-job-object/, 'expected explicit Go runner backend');
        if(testBackend.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER && mode==='proxy') assert.equal(executionManager.get(executionId)?.info.status,'cancelled', 'proxy provider must use the injected Go runner manager');
        const removed=await client.callTool({name:'removeExecution',arguments:{executionId}});
        assert.notEqual(removed.isError,true,JSON.stringify(removed));
      }
    } finally {
      await client.close().catch(()=>{});
      if(server) {
        await new Promise(r=>server.close(r));
        await Promise.all([manager.disposeAsync(), executionManager.shutdown()]);
      }
      if(previousDiagnostics===undefined) delete process.env.TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS;
      else process.env.TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS=previousDiagnostics;
      await rm(dir,{recursive:true,force:true});
    }
  });
}
