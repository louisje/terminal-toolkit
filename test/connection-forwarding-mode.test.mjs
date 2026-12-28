import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { TerminalManager } from "../src/terminal/index.ts";
import { createToolProxyServer } from "../src/transport/socket.ts";
import { spawnNode, sendRpc, findResponse, waitFor, socketPathForTest } from "./helpers.mjs";

async function init(state, id, mode) {
  sendRpc(state, { jsonrpc:"2.0", id, method:"initialize", params:{
    protocolVersion:"2024-11-05", capabilities:{}, clientInfo:{name:"mode-test",version:"1"},
    ...(mode === undefined ? {} : { _meta:{"terminal-toolkit/stdioForwardingMode":mode} })
  } });
  const response = await waitFor(() => findResponse(state,id));
  assert.ok(response.result, JSON.stringify(response));
  sendRpc(state,{jsonrpc:"2.0",method:"notifications/initialized"});
}
async function mode(state,id,legacy,codemode=false) {
  sendRpc(state,{jsonrpc:"2.0",id,method:"tools/call",params:{
    name:codemode?"codemode":"systemInfo", arguments:codemode?{code:"text(await tools.systemInfo({}))"}:{},
    ...(legacy === undefined ? {} : {_meta:{"terminal-toolkit/stdioForwardingMode":legacy}})
  }});
  const response=await waitFor(()=>findResponse(state,id));
  assert.ok(response.result && !response.result.isError,JSON.stringify(response));
  return JSON.parse(response.result.content[0].text).mcp;
}
async function stop(state) {
  if (!state) return;
  state.child.stdin.end();
  try { await waitFor(()=>state.exit,{timeoutMs:5000}); } catch { state.child.kill("SIGKILL"); }
}
test("initialize mode is connection scoped with legacy fallback", {timeout:30000}, async () => {
  const dir=mkdtempSync(join(tmpdir(),"tt-connection-mode-"));
  const socket=socketPathForTest(join(dir,"owner.sock"));
  const states=[];
  try {
    const start=(args)=>{const s=spawnNode(["dist/index.js",...args],{env:{HOME:dir,USERPROFILE:dir}});states.push(s);return s;};
    const owner=start(["--mcp","--socket",socket]);
    await init(owner,1,"serialized");
    const client=start(["--mcp","--socket",socket,"--codemode"]);
    await init(client,1,"multiplexed");
    const legacy=start(["--mcp","--socket",socket]);
    await init(legacy,1);
    const values=await Promise.all([mode(owner,2,"multiplexed"),mode(client,2,undefined,true),mode(legacy,2,"multiplexed"),mode(legacy,3)]);
    assert.deepEqual(values,[
      {stdioForwardingMode:"serialized",modeSource:"initialize-metadata"},
      {stdioForwardingMode:"multiplexed",modeSource:"initialize-metadata"},
      {stdioForwardingMode:"multiplexed",modeSource:"request-metadata"},
      {stdioForwardingMode:"unknown",modeSource:"unavailable"}
    ]);
    await init(client,4,"serialized");
    assert.deepEqual(await mode(client,5,undefined,true),{stdioForwardingMode:"serialized",modeSource:"initialize-metadata"});
    await init(client,6,"invalid");
    assert.deepEqual(await mode(client,7,"multiplexed",true),{stdioForwardingMode:"multiplexed",modeSource:"request-metadata"});
    assert.deepEqual(await mode(owner,8),{stdioForwardingMode:"serialized",modeSource:"initialize-metadata"});
  } finally {
    for (const state of states.reverse()) await stop(state);
    rmSync(dir,{recursive:true,force:true});
  }
});

test("socket reconnect restores initialized mode on the new connection", {timeout:20000}, async () => {
  const dir=mkdtempSync(join(tmpdir(),"tt-mode-reconnect-"));
  const socket=socketPathForTest(join(dir,"owner.sock"));
  const manager=new TerminalManager();
  const server=createToolProxyServer(socket,manager);
  const peers=[];
  server.on("connection", peer => peers.push(peer));
  if (!server.listening) await once(server,"listening");
  const client=spawnNode(["dist/index.js","--mcp","--socket",socket],{env:{HOME:dir,USERPROFILE:dir}});
  try {
    await init(client,1,"multiplexed");
    assert.deepEqual(await mode(client,2),{stdioForwardingMode:"multiplexed",modeSource:"initialize-metadata"});
    peers[0].destroy();
    await waitFor(()=>peers.length>=2,{timeoutMs:12000});
    assert.deepEqual(await mode(client,3),{stdioForwardingMode:"multiplexed",modeSource:"initialize-metadata"});
  } finally {
    await stop(client);
    for (const peer of peers) peer.destroy();
    await new Promise(resolve=>server.close(resolve));
    manager.dispose();
    rmSync(dir,{recursive:true,force:true});
  }
});
