import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { stdioFixtureEnv } from './stdio-fixture-env.mjs';

test('getToolStat aggregates discovery and tool usage across codemode calls', { timeout: 20000 }, async () => {
  const client = new Client({ name: 'stats-test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ['dist/index.js', '--headless', '--codemode'], env: stdioFixtureEnv(), stderr: 'pipe' }));
  const evaluate = async (code,id) => {
    const result = await client.callTool({ name: 'codemode', arguments: { code }, ...(id?{_meta:{'openai/session':id}}:{}) });
    assert.equal(result.isError, false, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  };
  try {
    await evaluate('text({a:await search({query:"execute",namespace:"tools/*"}),b:await describe({namespace:"tools/core",name:"execute"}),c:await describe({namespace:"tools/core"})})');
    await evaluate('text(JSON.stringify(await tools.execute({code:"printf ok"})))');
    const stats = await evaluate('text(JSON.parse(await tools.getToolStat({})))');
    assert.equal(stats.discovery.search.queries.find(q => q.query === 'execute').calls, 1);
    assert.equal(stats.discovery.describe["tools/core/execute"], 1);
    assert.equal(stats.discovery.describe["tools/core"], 1);
    assert.equal(stats.tools.find(t => t.name === 'execute').calls, 1);
    assert.equal(stats.tools.find(t => t.name === 'search').calls, 1);
    const filtered = await evaluate('text(JSON.parse(await tools.getToolStat({category:"tool",namespace:"tools/core"})))');
    assert.ok(filtered.tools.some(t => t.name === 'execute'));
    assert.ok(filtered.tools.every(t => t.namespace === 'tools/core'));
    assert.equal(filtered.discovery, undefined);
    const later = await evaluate('text(JSON.parse(await tools.getToolStat({category:"tool",namespace:"tools/misc"})))');
    assert.ok(later.tools.find(t => t.name === 'getToolStat').calls >= 2);
    assert.ok(later.tools.every(t => t.namespace === 'tools/misc'));
    assert.ok(stats.tools.some(t => t.name === 'codemode'));
    await evaluate('text(await search({query:"alpha"}))',"a");
    await evaluate('text(await search({query:"beta"}))',"b");
    await evaluate('text(await describe({namespace:"tools/core"}))',"a");
    const local=await evaluate('text(JSON.parse(await tools.getToolStat({scope:"conversation"})))',"a");
    assert.deepEqual(local.discovery.search.queries.map(q=>q.query),["alpha"]);
    assert.equal(local.discovery.describe["tools/core"],1);
  } finally { await client.close(); }
});
