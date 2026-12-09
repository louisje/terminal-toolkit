import test from 'node:test';
import assert from 'node:assert/strict';
import { codemodeDefinition } from '../src/tools/codemode.ts';
import { namespaceRegistryGuidance } from '../src/tools/namespaceGuidance.ts';
import { getCodemodeToolDefinitions, getMcpToolDefinitions } from '../src/tools/definitions.ts';

test('namespace instructions are independent of MCP initialize', () => {
  assert.match(namespaceRegistryGuidance['tools/pty'].instruction, /Primary Session/);
  assert.match(namespaceRegistryGuidance['tools/runtime'].instruction, /stateless/);
  assert.match(codemodeDefinition.description, /search\(\{query\?/);
});

test('standard MCP tools include namespace guidance; codemode discovery keeps summaries', () => {
  const standard = getMcpToolDefinitions();
  const codemode = getCodemodeToolDefinitions();
  assert.match(standard.find(t => t.name === 'type')!.description, /Before using the Primary Session/);
  for (const name of ['sendKey', 'getContent', 'createSession']) {
    assert.doesNotMatch(standard.find(t => t.name === name)!.description, /Before using the Primary Session/);
  }
  assert.match(standard.find(t => t.name === 'execute')!.description, /non-interactive/);
  assert.doesNotMatch(codemode.find(t => t.name === 'getContent')!.description, /Primary Session/);
  assert.ok(codemode.find(t => t.name === 'getContent')!.instruction);
});

test('standard descriptions avoid redundant namespace text and respect extra operator flags', () => {
  const tools = getMcpToolDefinitions(false);
  assert.equal(tools.some(t => t.name === 'execute'), true);
  assert.equal(tools.some(t => t.name === 'grep'), false);
  const normal = getMcpToolDefinitions(true);
  const shell = normal.find(t => t.name === 'execute')!.description;
  assert.equal(shell.split("Prefer read/write/edit").length - 1, 1);
  assert.doesNotMatch(normal.find(t => t.name === 'notify')!.description, /Primary Session/);
  assert.doesNotMatch(normal.find(t => t.name === 'destroySession')!.description, /Before using the Primary Session/);
  assert.match(normal.find(t => t.name === 'createSession')!.description, /headless/);
});

test('flat MCP descriptions independently guide tool selection and PTY safety', () => {
  const definitions = getMcpToolDefinitions(false);
  const description = (name: string) => definitions.find(t => t.name === name)!.description;
  assert.match(description('execute'), /non-interactive/);
  assert.match(description('execute'), /PTY when interaction/);
  for (const name of ['execute']) {
    for (const definitions of [getMcpToolDefinitions(), getCodemodeToolDefinitions()]) {
      const tool = definitions.find(t => t.name === name)!;
      const guidance = tool.instruction ?? tool.description;
      assert.match(guidance, /Normally omit timeout/);
      assert.match(guidance, /automatically in the background/);
      assert.match(guidance, /timeout=0 only if explicitly requested or immediate concurrency is necessary/);
      assert.match(guidance, /waitExecution when subsequent work depends on completion/);
      assert.match(tool.inputSchema.properties.timeout.description, /Normally omit/);
    }
  }
  assert.match(description('type'), /persistent interactive PTY/);
  assert.match(description('type'), /autoSubmit=true/);
  assert.match(description('sendKey'), /type\(autoSubmit=true\)/);
  assert.match(description('getContent'), /visibleOnly=false/);
  assert.match(description('createSession'), /headless/);
  assert.match(description('destroySession'), /cannot be destroyed/);
  assert.match(description('type'), /Before using the Primary Session/);
  assert.match(description('createSession'), /Primary Session already exists and persists/);
  for (const name of ['sendKey', 'getContent', 'createSession'])
    assert.doesNotMatch(description(name), /Before using the Primary Session/);
});

test('codemode entry guides discovery and preserves standalone tool instructions', () => {
  assert.match(codemodeDefinition.description, /Discover tools with/);
  assert.match(codemodeDefinition.description, /describe\(\{namespace, name\?\}\)/);
  assert.match(codemodeDefinition.description, /builtin:\/\/skills/);
  const tools = getCodemodeToolDefinitions();
  const type = tools.find(t => t.name === 'type')!;
  assert.match(type.description, /interactive terminal session/);
  assert.match(type.instruction!, /persistent interactive PTY/);
  assert.match(type.instruction!, /autoSubmit=true/);
  assert.match(type.inputSchema.properties.sessionId.description, /Primary Session/);
});

test('core operators remain available with Extra Core disabled', () => {
  for (const definitions of [getMcpToolDefinitions(false), getCodemodeToolDefinitions(false)]) {
    for (const name of ['read', 'write', 'edit', 'execute'])
      assert.ok(definitions.some(tool => tool.name === name), name);
    for (const name of ['list', 'grep', 'find'])
      assert.ok(!definitions.some(tool => tool.name === name), name);
  }
  for (const definitions of [getMcpToolDefinitions(true), getCodemodeToolDefinitions(true)])
    for (const name of ['list', 'grep', 'find'])
      assert.ok(definitions.some(tool => tool.name === name), name);
});

test('execute guidance explains shell default and explicit Python runtime in both modes', () => {
  for (const definitions of [getMcpToolDefinitions(), getCodemodeToolDefinitions()]) {
    const tool = definitions.find(t => t.name === 'execute')!;
    const guidance = tool.instruction ?? tool.description;
    for (const word of ['shell commands', 'Bash', 'PowerShell', 'CMD', 'Python', 'systemInfo', 'omit runtime']) {
      assert.ok(guidance.includes(word), word);
    }
    assert.deepEqual(tool.inputSchema.required, ['code']);
    const info = definitions.find(t => t.name === 'systemInfo')!;
    assert.match(info.instruction ?? info.description, /runtime\.runtimes/);
    assert.match(info.instruction ?? info.description, /runtime\.defaultRuntime/);
  }
});
