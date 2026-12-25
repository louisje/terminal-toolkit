import { discoverRuntimes } from "../src/runtime/registry.ts";
const pythonRuntime = discoverRuntimes().info.runtimes.find(p => /[\\/]python(?:\.exe)?$/i.test(p));
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { createToolProxyServer } from '../src/transport/socket.ts';
import { TerminalManager } from '../src/terminal/index.ts';
import { socketPathForTest, waitFor } from './helpers.mjs';

// Exercise the actual registered shell, not POSIX commands interpreted by PowerShell.
const shellRuntime = process.platform === 'win32'
  ? discoverRuntimes().info.runtimes.find(p => /[\\/]bash\.exe$/i.test(p))
    ?? discoverRuntimes().info.runtimes.find(p => /[\\/](?:pwsh|powershell)\.exe$/i.test(p))
  : undefined;
const powershell = shellRuntime && /[\\/](?:pwsh|powershell)\.exe$/i.test(shellRuntime);
const shellQuote = value => "'" + (process.platform === 'win32' ? value.replaceAll('\\', '/') : value).replaceAll("'", "'\\''") + "'";
const psQuote = value => "'" + value.replaceAll("'", "''") + "'";
const shellArgs = code => ({ code, ...(shellRuntime ? { runtime: shellRuntime } : {}) });

test('socket cancellation aborts an in-flight shell command', { timeout: 12000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tmcp-socket-abort-'));
  const marker = join(dir, 'should-not-exist');
  const started = join(dir, 'started');
  const endpoint = socketPathForTest(join(dir, 'socket'));
  const server = createToolProxyServer(endpoint, new TerminalManager(), undefined, true);
  let socket;
  try {
    await new Promise(resolve => server.once('listening', resolve));
    socket = connect(endpoint);
    await new Promise(resolve => socket.once('connect', resolve));
    const code = powershell
      ? `[System.IO.File]::WriteAllText(${psQuote(started)},''); Start-Sleep -Seconds 2; [System.IO.File]::WriteAllText(${psQuote(marker)},'')`
      : `touch ${shellQuote(started)}; sleep 2; touch ${shellQuote(marker)}`;
    socket.write(JSON.stringify({id:1,method:'execute',params:shellArgs(code)}) + '\n');
    await waitFor(() => existsSync(started), { timeoutMs: 3000 });
    socket.write(JSON.stringify({id:2,method:'cancel',params:{requestId:1}}) + '\n');
    await new Promise(resolve => setTimeout(resolve, 2400));
    assert.equal(existsSync(marker), false, 'cancelled shell must not finish delayed side effect');
  } finally {
    socket?.destroy();
    await new Promise(resolve => server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  }
});

test('socket warning detaches shell and python without cancelling', {timeout:12000}, async () => {
  const dir = mkdtempSync(join(tmpdir(),'tmcp-socket-warning-'));
  const endpoint = socketPathForTest(join(dir, 'socket'));
  const server = createToolProxyServer(endpoint,new TerminalManager(),undefined,true);
  let socket;
  try {
    await new Promise(resolve=>server.once('listening',resolve));
    socket=connect(endpoint);
    await new Promise(resolve=>socket.once('connect',resolve));
    let buffer='';
    const responses=new Map();
    socket.on('data',chunk=>{
      buffer+=chunk.toString();
      let end;
      while((end=buffer.indexOf('\n'))>=0){
        const msg=JSON.parse(buffer.slice(0,end)); buffer=buffer.slice(end+1);
        responses.set(msg.id,msg);
      }
    });
    const send=msg=>socket.write(JSON.stringify(msg)+'\n');
    for(const [id,method,params] of [[1,'execute',shellArgs(powershell ? 'Start-Sleep -Seconds 1; Write-Output done' : 'sleep 1; echo done')],[3,'execute', { runtime: pythonRuntime, code:'import time; time.sleep(1); print("done")'}]]){
      send({id,method,params:{...params,timeout:30}});
      send({id:id+1,method:'responseTimeoutWarning',params:{requestId:id}});
      for(let i=0;i<100&&!responses.has(id);i++) await new Promise(r=>setTimeout(r,20));
      const response=responses.get(id);
      assert.ok(response,method);
      assert.match(response.result.content[0].text,/executionId:/);
    }
  } finally {
    socket?.destroy();
    await new Promise(resolve=>server.close(resolve));
    rmSync(dir,{recursive:true,force:true});
  }
});
