import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExecutionManager } from '../src/runtime/manager.ts';
import { discoverRuntimes } from '../src/runtime/registry.ts';
import { decodeWindowsJobStatusChunk, isWindowsJobTerminalStatus, resolvePackagedWindowsJobRunner, selectPackagedRunnerAssetDirectory, verifyPackagedWindowsJobRunner } from '../src/runtime/windowsJobRunner.ts';

const expectedRunnerSha256 = '7088299708525834f60697952285aaf58122756b6a522eb63efb8860454bda82';

test('runner asset layout selects Git source only when generated runner directory is wholly absent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tt-runner-layout-'));
  try {
    const sourceAssets = join(root, 'native');
    const outputAssets = join(root, 'dist', 'native');
    const sourceTarget = join(sourceAssets, 'windows-job-runner', 'win32-x64');
    const outputTarget = join(outputAssets, 'windows-job-runner', 'win32-x64');
    const manifest = await readFile(join(process.cwd(), 'native/windows-job-runner/win32-x64/runner-manifest.json'));
    const binary = await readFile(join(process.cwd(), 'native/windows-job-runner/win32-x64/tt-job-runner.exe'));
    const packageBytes = await readFile(join(process.cwd(), 'package.json'));
    await mkdir(sourceTarget, { recursive: true });
    await writeFile(join(sourceTarget, 'runner-manifest.json'), manifest);
    await writeFile(join(sourceTarget, 'tt-job-runner.exe'), binary);
    const select = () => selectPackagedRunnerAssetDirectory(root, join(root, 'dist'), 'output');
    const verifySelected = async () => {
      const dir = join(select(), 'windows-job-runner', 'win32-x64');
      verifyPackagedWindowsJobRunner(await readFile(join(dir, 'runner-manifest.json')), packageBytes, await readFile(join(dir, 'tt-job-runner.exe')));
    };
    assert.equal(selectPackagedRunnerAssetDirectory(root, join(root, 'src', 'runtime'), 'source'), sourceAssets);
    assert.equal(select(), sourceAssets);
    await verifySelected();

    // An empty or partly populated output directory is damaged, not a Git
    // source checkout. The intact root pair must not be silently selected.
    await mkdir(outputTarget, { recursive: true });
    assert.equal(select(), outputAssets);
    await assert.rejects(verifySelected, { code: 'ENOENT' });
    await writeFile(join(outputTarget, 'runner-manifest.json'), manifest);
    await assert.rejects(verifySelected, { code: 'ENOENT' });

    await writeFile(join(outputTarget, 'tt-job-runner.exe'), binary);
    await verifySelected();
    await writeFile(join(outputTarget, 'runner-manifest.json'), Buffer.concat([manifest, Buffer.from('x')]));
    await assert.rejects(verifySelected, /manifest SHA256 mismatch/);
    await writeFile(join(outputTarget, 'runner-manifest.json'), manifest);
    const corrupt = Buffer.from(binary);
    corrupt[0] ^= 0xff;
    await writeFile(join(outputTarget, 'tt-job-runner.exe'), corrupt);
    await assert.rejects(verifySelected, /binary SHA256 mismatch/);
    assert.equal(select(), outputAssets);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function withVerifiedTestRunner(run) {
  const root = await mkdtemp(join(tmpdir(), 'tt-win-job-test-runner-'));
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const packaged = resolvePackagedWindowsJobRunner();
    const sourceBytes = await readFile(packaged);
    assert.equal(createHash('sha256').update(sourceBytes).digest('hex'), expectedRunnerSha256);
    const runnerPath = join(root, 'tt-job-runner.exe');
    await copyFile(packaged, runnerPath);
    const isolatedBytes = await readFile(runnerPath);
    assert.equal(createHash('sha256').update(isolatedBytes).digest('hex'), expectedRunnerSha256);
    await run(runnerPath, root);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    await rm(root, { recursive: true, force: true });
  }
}

if (process.platform === 'win32') {
  test('packaged Windows AMD64 runner manifest and binary are verified', () => {
    const packaged = resolvePackagedWindowsJobRunner();
    assert.equal(packaged.toLowerCase(), join(process.cwd(), 'native', 'windows-job-runner', 'win32-x64', 'tt-job-runner.exe').toLowerCase());
  });

  test('package runner verifier rejects tampered manifest, binary, and package version', async () => {
    const runner = resolvePackagedWindowsJobRunner();
    const manifest = await readFile(join(process.cwd(), 'native/windows-job-runner/win32-x64/runner-manifest.json'));
    const packageBytes = await readFile(join(process.cwd(), 'package.json'));
    const binary = await readFile(runner);
    assert.throws(() => verifyPackagedWindowsJobRunner(Buffer.concat([manifest, Buffer.from('x')]), packageBytes, binary), /manifest SHA256 mismatch/);
    const corruptBinary = Buffer.from(binary);
    corruptBinary[0] ^= 0xff;
    assert.throws(() => verifyPackagedWindowsJobRunner(manifest, packageBytes, corruptBinary), /binary SHA256 mismatch/);
    const wrongPackage = Buffer.from(JSON.stringify({ ...JSON.parse(packageBytes.toString('utf8')), version: '0.8.0' }));
    assert.throws(() => verifyPackagedWindowsJobRunner(manifest, wrongPackage, binary), /metadata is incompatible/);
  });

  test('status decoder rejects malformed, duplicate, and trailing terminal frames', () => {
    const terminal = Buffer.from(JSON.stringify({ type: 'terminal', status: 'normal_exit' }) + '\n');
    assert.equal(isWindowsJobTerminalStatus('normal_exit'), true);
    assert.equal(isWindowsJobTerminalStatus('cancelled'), true);
    assert.equal(isWindowsJobTerminalStatus('failed'), true);
    for (const malformed of [['normal_exit'], ['normal_exit', 'secret-sentinel-payload'], { status: 'normal_exit' }, new String('normal_exit'), null, 0]) {
      assert.equal(isWindowsJobTerminalStatus(malformed), false);
    }
    const decoded = decodeWindowsJobStatusChunk(Buffer.alloc(0), terminal, false);
    assert.equal(decoded.terminalSeen, true);
    assert.equal(decoded.frames.length, 1);
    assert.throws(() => decodeWindowsJobStatusChunk(Buffer.alloc(0), Buffer.concat([terminal, terminal]), false), /trailing status bytes/);
    assert.throws(() => decodeWindowsJobStatusChunk(terminal, Buffer.from('x'), true), /bytes after terminal frame/);
    assert.throws(() => decodeWindowsJobStatusChunk(Buffer.alloc(0), Buffer.from('{invalid}\n'), false), /JSON/);
  });

  test('production-style manager starts the package-bound runner', { timeout: 15000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'tt-win-job-packaged-'));
    const manager = new ExecutionManager(root);
    try {
      const execution = await manager.start({
        tool: 'execute',
        command: process.execPath,
        args: ['-e', "process.stdout.write('packaged-runner-ok')"],
        cwd: process.cwd(),
      });
      await execution.ready;
      await execution.done;
      assert.equal(execution.info.status, 'completed', JSON.stringify(execution.info));
      assert.equal(await readFile(join(execution.directory, 'stdout'), 'utf8'), 'packaged-runner-ok');
    } finally {
      await manager.shutdown();
      await rm(root, { recursive: true, force: true });
    }
  });

  test('Go Job runner integration preserves argv, stdin, shell semantics and exit codes', { timeout: 30000 }, async () => {
    await withVerifiedTestRunner(async runnerPath => {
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
  });

  test('registered MSYS shell cancellation stops its delayed side effect', { timeout: 15000 }, async () => {
    const shell = discoverRuntimes().info.runtimes.find(value => value.toLowerCase().endsWith('bash.exe'));
    assert.ok(shell, `requires registered MSYS Bash; runtime info=${JSON.stringify(discoverRuntimes().info)}`);
    await withVerifiedTestRunner(async runnerPath => {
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
  });

  test('missing Go runner fails before payload execution without unmanaged fallback', { timeout: 10000 }, async () => {
    await withVerifiedTestRunner(async (runnerPath, root) => {
      const state = join(root, 'state');
      const manager = new ExecutionManager(state, undefined, undefined, undefined, runnerPath + '.missing');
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
        await rm(state, { recursive: true, force: true });
      }
    });
  });
}
