import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, cpSync, rmSync, symlinkSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { socketPathForTest } from './helpers.mjs';
import { stdioFixtureEnv } from './stdio-fixture-env.mjs';
import { spawnWindowsJobRunner } from '../src/runtime/windowsJobRunner.ts';
import { discoverRuntimes } from '../src/runtime/registry.ts';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function makePluginFixture(layout = 'output') {
  const dir = mkdtempSync(join(tmpdir(), 'tmcp-plugin-test-'));
  try {
    mkdirSync(join(dir, 'dist', 'node_modules'), { recursive: true });
    for (const file of ['index.js', 'codemode-worker.js', 'quickjs.wasm']) {
      cpSync(join(root, 'dist', file), join(dir, 'dist', file));
    }
    if (layout === 'source') {
      // Match a GitHub source install that did not execute npm prepare.
      cpSync(join(root, 'native', 'windows-job-runner'), join(dir, 'native', 'windows-job-runner'), { recursive: true });
      cpSync(join(root, 'dist', 'diagnose.js'), join(dir, 'dist', 'diagnose.js'));
    } else {
      cpSync(join(root, 'dist', 'native'), join(dir, 'dist', 'native'), { recursive: true });
    }
    cpSync(join(root, 'bootstrap.cjs'), join(dir, 'bootstrap.cjs'));
    cpSync(join(root, 'skills'), join(dir, 'skills'), { recursive: true });
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    // Exercise the required native dependency without an external npm download.
    // Keep optional resvg declared: bootstrap must start without a network install.
    writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
    symlinkSync(join(root, 'node_modules', 'node-pty'), join(dir, 'dist', 'node_modules', 'node-pty'), 'junction');
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function withIsolatedPluginClient(run, { layout = 'output', production = false } = {}) {
  const dir = makePluginFixture(layout);
  const socketPath = socketPathForTest(join(dir, 'plugin-owner.sock'));
  const runnerPath = production ? undefined : process.env.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER;
  const env = {
    ...stdioFixtureEnv(dir),
    NODE_ENV: production ? 'production' : 'test',
    TERMINAL_TOOLKIT_RUNTIME_DIAGNOSTICS: '1',
    ...(runnerPath ? { TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER: runnerPath } : {}),
  };
  const client = new Client({ name: 'plugin-test', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(dir, 'bootstrap.cjs'), '--mcp', '--require-new', '--socket', socketPath, '--codemode'],
    cwd: dir,
    env,
    stderr: 'pipe',
  });
  let transportClosed = false;
  let stderr = '';
  transport.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-8192); });
  let connected = false;
  try {
    await client.connect(transport);
    connected = true;
    const onclose = transport.onclose;
    transport.onclose = () => { transportClosed = true; onclose?.(); };
    assert.ok((await client.listTools()).tools.some(tool => tool.name === 'codemode'));
    await run({ client, dir, socketPath, runnerPath, getStderr: () => stderr });
  } finally {
    await client.close().catch(() => {});
    if (connected) assert.equal(transportClosed, true, 'stdio child must exit before the plugin fixture is removed');
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      if (error?.code === 'EPERM') {
        throw new Error(`Plugin fixture cleanup EPERM (stdio child close observed: ${transportClosed})`, { cause: error });
      }
      throw error;
    }
  }
}

test('Windows Go runner exposes runner stderr and terminal status for an isolated payload', async () => {
  if (process.platform !== 'win32') return;
  const runnerPath = process.env.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER ??
    join(root, 'dist', 'native', 'windows-job-runner', 'win32-x64', 'tt-job-runner.exe');
  const dir = mkdtempSync(join(tmpdir(), 'tt-job-runner-diagnostic-'));
  const launch = discoverRuntimes().launch('printf plugin-ok');
  const session = spawnWindowsJobRunner(runnerPath, { ...launch, cwd: dir, env: process.env });
  let stdout = '';
  let stderr = '';
  session.child.stdout?.on('data', chunk => { stdout += chunk.toString(); });
  session.child.stderr?.on('data', chunk => { stderr += chunk.toString(); });
  const closed = once(session.child, 'close');
  let terminal;
  let failure;
  try {
    await session.ready;
    terminal = await session.terminal;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  const [code, signal] = await closed;
  try {
    assert.equal(code, 0, JSON.stringify({ failure, terminal, signal, stdout, stderr }));
    assert.equal(signal, null);
    assert.equal(terminal?.status, 'normal_exit', JSON.stringify({ failure, terminal, stdout, stderr }));
    assert.equal(terminal?.exitCode, 0);
    assert.equal(terminal?.treeEmpty, true);
    assert.equal(terminal?.directSignaled, true);
    assert.equal(terminal?.stdoutDrained, true);
    assert.equal(terminal?.stderrDrained, true);
    assert.equal(terminal?.truncated, false);
    assert.equal(stdout, 'plugin-ok');
    assert.equal(stderr, '');
    console.log(`[runner-diagnostic] ${JSON.stringify({ code, signal, terminal, stdout, stderr })}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Claude plugin bootstrap runs the bundled codemode without project node_modules', { timeout: 60000 }, async () => {
  await withIsolatedPluginClient(async ({ client, socketPath }) => {
    if (process.platform === 'win32') assert.match(socketPath, /^\\\\\.\\pipe\\terminal-toolkit-test-/);
    const result = await client.callTool({
      name: 'codemode',
      arguments: { code: 'text("plugin-ok")' },
    });
    assert.equal(result.isError, false, JSON.stringify(result));
    assert.equal(result.content[0].text, 'plugin-ok');
  });
});

test('Claude plugin codemode bridges tools.execute through an isolated owner', { timeout: 60000 }, async () => {
  await withIsolatedPluginClient(async ({ client, socketPath, runnerPath, getStderr }) => {
    if (process.platform === 'win32') assert.match(socketPath, /^\\\\\.\\pipe\\terminal-toolkit-test-/);
    const result = await client.callTool({
      name: 'codemode',
      arguments: { code: 'text(await tools.execute({code:"printf plugin-ok"}))' },
    });
    assert.equal(result.isError, false, JSON.stringify({ result, stderr: getStderr() }));
    assert.equal(result.content[0].text, 'plugin-ok');
    if (process.platform === 'win32') assert.match(getStderr(), /windows-go-job-object/, 'expected package-bound Go runner backend');
  });
});
test('Git source bootstrap uses the verified root runner and rejects a partial generated layout', { timeout: 60000, skip: process.platform !== 'win32' }, async () => {
  await withIsolatedPluginClient(async ({ client, dir, getStderr }) => {
    const outputRoot = join(dir, 'dist', 'native', 'windows-job-runner');
    assert.equal(existsSync(outputRoot), false);
    const good = await client.callTool({
      name: 'codemode',
      arguments: { code: 'text(await tools.execute({code:"printf pp0-git-source-ok"}))' },
    });
    assert.equal(good.isError, false, JSON.stringify({ result: good, stderr: getStderr() }));
    assert.equal(good.content[0].text, 'pp0-git-source-ok');
    // Introduce a partial generated layout while leaving the verified source
    // pair untouched. A subsequent execute must fail without starting payload.
    const partial = join(outputRoot, 'win32-x64');
    mkdirSync(partial, { recursive: true });
    cpSync(join(dir, 'native', 'windows-job-runner', 'win32-x64', 'runner-manifest.json'), join(partial, 'runner-manifest.json'));
    const bad = await client.callTool({
      name: 'codemode',
      arguments: { code: 'text(await tools.execute({code:"printf unexpected > pp0-marker"}))' },
    });
    assert.equal(bad.isError, true, JSON.stringify({ result: bad, stderr: getStderr() }));
    assert.match(JSON.stringify(bad), /Packaged Windows Job Object runner files are missing or unreadable/);
    assert.equal(existsSync(join(dir, 'pp0-marker')), false);
  }, { layout: 'source', production: true });
});
