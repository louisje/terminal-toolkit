import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExecutionManager } from '../src/runtime/manager.ts';
import { discoverRuntimes } from '../src/runtime/registry.ts';

const runnerPath = process.env.TERMINAL_TOOLKIT_TEST_WINDOWS_JOB_RUNNER;
if (process.platform === 'win32' && runnerPath) {
  test('Go Job runner integration preserves argv, stdin, shell semantics and exit codes', { timeout: 30000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'tt-win-job-adapter-'));
    const manager = new ExecutionManager(root, undefined, undefined, undefined, runnerPath);
    try {
      const source = [
        "let input = '';",
        "process.stdin.setEncoding('utf8');",
        "process.stdin.on('data', chunk => input += chunk);",
        "process.stdin.on('end', () => process.stdout.write(JSON.stringify({args:process.argv.slice(1),input})));",
      ].join('');
      const direct = await manager.start({
        tool: 'execute',
        command: process.execPath,
        args: ['-e', source, 'argument with spaces', 'quote"and-tail'],
        cwd: process.cwd(),
        input: 'source input: λ\nsecond line',
      });
      await direct.ready;
      await direct.done;
      assert.equal(direct.info.status, 'completed', JSON.stringify(direct.info));
      assert.equal(direct.info.exitCode, 0);
      const directOutput = await readFile(join(direct.directory, 'stdout'), 'utf8');
      assert.deepEqual(JSON.parse(directOutput), {
        args: ['argument with spaces', 'quote"and-tail'],
        input: 'source input: λ\nsecond line',
      });

      const cmd = process.env.ComSpec ?? 'C:\\Windows\\System32\\cmd.exe';
      const shellText = 'echo alpha & echo beta';
      const baseline = spawnSync(shellText, [], { shell: cmd, encoding: 'utf8', windowsHide: true });
      assert.equal(baseline.status, 0, baseline.stderr);
      const shell = await manager.start({ tool: 'execute', command: shellText, shell: cmd, cwd: process.cwd() });
      await shell.ready;
      await shell.done;
      assert.equal(shell.info.status, 'completed', JSON.stringify(shell.info));
      const shellOutput = await readFile(join(shell.directory, 'stdout'), 'utf8');
      assert.equal(shellOutput.trim(), baseline.stdout.trim());

      for (const exitCode of [125, 130]) {
        const normalExit = await manager.start({
          tool: 'execute', command: cmd, args: ['/d', '/c', 'exit', String(exitCode)], cwd: process.cwd(),
        });
        await normalExit.ready;
        await normalExit.done;
        assert.equal(normalExit.info.status, 'failed');
        assert.equal(normalExit.info.exitCode, exitCode, JSON.stringify(normalExit.info));
        assert.notEqual(normalExit.info.status, 'cancelled');
      }
    } finally {
      await manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('registered MSYS shell cancellation stops its delayed side effect', { timeout: 15000 }, async () => {
    const shell = discoverRuntimes().info.runtimes.find(value => value.toLowerCase().endsWith('bash.exe'));
    assert.ok(shell, `requires registered MSYS Bash; runtime info=${JSON.stringify(discoverRuntimes().info)}`);
    const root = await mkdtemp(join(tmpdir(), 'tt-win-job-shell-cancel-'));
    const manager = new ExecutionManager(root, undefined, undefined, undefined, runnerPath);
    const started = join(root, 'started');
    const marker = join(root, 'should-not-exist');
    const quote = value => "'" + value.split(String.fromCharCode(92)).join('/') + "'";
    try {
      const code = `touch ${quote(started)}; sleep 2; touch ${quote(marker)}`;
      const execution = await manager.start({ tool: 'execute', command: shell, args: ['-c', code], cwd: process.cwd() });
      await execution.ready;
      const deadline = Date.now() + 3000;
      while (!existsSync(started) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(existsSync(started), true, JSON.stringify(execution.info));
      execution.cancel();
      await execution.done;
      assert.equal(execution.info.status, 'cancelled', JSON.stringify(execution.info));
      assert.equal(existsSync(marker), false, 'cancelled Bash child must not perform delayed side effect');
    } finally {
      await manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('missing Go runner fails before payload execution without unmanaged fallback', { timeout: 10000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'tt-win-job-missing-'));
    const manager = new ExecutionManager(root, undefined, undefined, undefined, runnerPath + '.missing');
    const marker = join(root, 'payload-ran');
    try {
      const execution = await manager.start({
        tool: 'execute',
        command: process.execPath,
        args: ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`],
        cwd: process.cwd(),
      });
      await assert.rejects(execution.ready);
      await execution.done;
      assert.equal(execution.info.status, 'failed');
      await assert.rejects(stat(marker), { code: 'ENOENT' });
    } finally {
      await manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });
}
