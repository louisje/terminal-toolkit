import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { paginateSkillEntries } from "../src/tools/skillDiscovery.ts";

async function connect(flags) {
  const client = new Client({name:"skill-discovery-test",version:"1.0"});
  await client.connect(new StdioClientTransport({command:process.execPath,args:["dist/index.js","--headless",...flags],stderr:"pipe"}));
  return client;
}

test("MCP Skills protocol remains available with or without --skills", {timeout:90000}, async()=>{
  for(const flags of [[],["--skills"],["--codemode"],["--codemode","--skills"]]) {
    const client=await connect(flags);
    try {
      const listed=await client.request({method:"skills/list"},z.any());
      assert.ok(listed.skills?.length);
      const names=(await client.listTools()).tools.map(x=>x.name);
      assert.equal(names.includes("searchSkills"),flags.includes("--skills")&&!flags.includes("--codemode"));
      assert.equal(names.includes("describeSkill"),flags.includes("--skills")&&!flags.includes("--codemode"));
      assert.equal(names.includes("codemode"),flags.includes("--codemode"));
    } finally {await client.close();}
  }
});

test("non-codemode Skill discovery uses full names and metadata only",{timeout:90000},async()=>{
  const client=await connect(["--skills"]);
  try {
    const result=await client.callTool({name:"searchSkills",arguments:{name:"builtin/*"}});
    const found=JSON.parse(result.content[0].text).skills;
    assert.ok(found.some(x=>x.name==="builtin/terminal-toolkit"));
    assert.ok(found.some(x=>x.name==="builtin/scratchpad"));
    const toolkit=found.find(x=>x.name==="builtin/terminal-toolkit");
    const all=JSON.parse((await client.callTool({name:"searchSkills",arguments:{}})).content[0].text).skills;
    assert.ok(all[0].name.startsWith("builtin/"));
    const firstExternal=all.findIndex(x=>!x.name.startsWith("builtin/"));
    if(firstExternal>=0) assert.ok(all.slice(firstExternal).every(x=>!x.name.startsWith("builtin/")));
    assert.equal(typeof toolkit.description,"string");
    assert.ok(toolkit.description);
    const detail=await client.callTool({name:"describeSkill",arguments:{name:"builtin/terminal-toolkit"}});
    const metadata=JSON.parse(detail.content[0].text);
    assert.equal(metadata.path,"builtin://skills/terminal-toolkit/");
    assert.ok(metadata.size>0);
    assert.equal(metadata.content,undefined);
    assert.equal(metadata.name,toolkit.name);
    assert.equal(metadata.description,toolkit.description);
    assert.deepEqual(metadata.frontmatter.name,"terminal-toolkit");
    const read=await client.callTool({name:"read",arguments:{path:metadata.path+"SKILL.md",limit:3}});
    assert.notEqual(read.isError,true);
    assert.ok(read.content[0].text.includes("---"));
  } finally {await client.close();}
});

test("codemode Skill discovery is gated by --skills",{timeout:90000},async()=>{
  for(const enabled of [false,true]) {
    const client=await connect(["--codemode",...(enabled?["--skills"]:[])]);
    try {
      const r=await client.callTool({name:"codemode",arguments:{code:'text((await search({namespace:"skills/*"})).length)'}});
      assert.equal(Number(r.content[0].text)>0,enabled);
    } finally {await client.close();}
  }
});


test("searchSkills pages complete results with UTF-8 byte-bounded output", {timeout:90000}, async()=>{
  const client=await connect(["--skills"]);
  try {
    const pages=[];let offset=0;
    do {const page=JSON.parse((await client.callTool({name:"searchSkills",arguments:{query:"",pageSize:2,offset}})).content[0].text);pages.push(page);assert.equal(page.offset,offset);assert.ok(Buffer.byteLength(JSON.stringify(page),"utf8")<=12*1024);offset=page.nextOffset;} while(offset!==null);
    const all=pages.flatMap(p=>p.skills);
    assert.equal(all.length,pages[0].total-pages.reduce((n,p)=>n+p.omitted.length,0));
    assert.equal(new Set(all.map(s=>s.name)).size,all.length);
    const oversized=await client.callTool({name:"searchSkills",arguments:{pageSize:101}});
    assert.equal(oversized.isError,true);
    const bad=await client.callTool({name:"searchSkills",arguments:{offset:-1}});
    assert.equal(bad.isError,true);
  } finally {await client.close();}
});


test("pagination respects UTF-8 budgets and skips one oversized metadata entry",()=>{
  const entry=(name,description)=>({namespace:"skills/builtin",name,description,frontmatter:{description,unicode:"雪🙂".repeat(20)},source:"builtin",path:"builtin://skills/"+name+"/",entrypoint:"SKILL.md",size:1});
  const page=paginateSkillEntries([entry("one","短い説明"),entry("huge","x".repeat(5000)),entry("two","終わり")],{pageSize:2,offset:0});
  assert.deepEqual(page.skills.map(x=>x.name),["one","two"]);
  assert.deepEqual(page.omitted,["huge"]);
  assert.equal(page.nextOffset,null);
  assert.ok(Buffer.byteLength(JSON.stringify(page),"utf8")<12*1024);
  const blocked=paginateSkillEntries([entry("huge","x".repeat(5000)),entry("two","done")],{pageSize:1,offset:0});
  assert.deepEqual(blocked.skills.map(x=>x.name),["two"]);
  assert.equal(blocked.nextOffset,null);
  const many=Array.from({length:11},(_,i)=>entry("name-"+String(i).padStart(2,"0"),"ok"));
  const a=paginateSkillEntries(many,{pageSize:3,offset:0});
  const b=paginateSkillEntries(many,{pageSize:3,offset:a.nextOffset});
  const c=paginateSkillEntries(many,{pageSize:3,offset:b.nextOffset});
  const d=paginateSkillEntries(many,{pageSize:3,offset:c.nextOffset});
  assert.deepEqual([...a.skills,...b.skills,...c.skills,...d.skills].map(x=>x.name),many.map(x=>x.name));
  assert.equal(d.nextOffset,null);
});
