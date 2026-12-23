
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { loadConfigFromFile } from '../src/sandbox/config.ts';
import { FrameRateLimiter } from '../src/transport/ndjson.ts';

test('socket frame rate limits include control frames', () => {
  const limiter = new FrameRateLimiter(0, 2);
  assert.equal(limiter.take(2), true);
  assert.equal(limiter.take(1), false);
});

test('local sandbox configuration is bounded before runtime handoff', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttk-sandbox-boundary-'));
  const file = path.join(dir, 'config.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ filesystem: { readOnly: ['/tmp'] }, network: { mode: 'none' } }));
    assert.deepEqual(loadConfigFromFile(file).filesystem.readOnly, ['/tmp']);
    fs.writeFileSync(file, ' '.repeat(1024 * 1024 + 1));
    assert.throws(() => loadConfigFromFile(file), /1 MiB/);
    fs.writeFileSync(file, JSON.stringify({ filesystem: { readOnly: Array(4097).fill('x') } }));
    assert.throws(() => loadConfigFromFile(file), /entry limits/);
    fs.writeFileSync(file, JSON.stringify({ network: { allowedDomains: ['x'.repeat(4097)] } }));
    assert.throws(() => loadConfigFromFile(file), /entry limits/);
    fs.writeFileSync(file, Buffer.from([0xff]));
    assert.throws(() => loadConfigFromFile(file));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

import { validateTerminalDimensions } from '../src/terminal/dimensions.ts';
import { resizeSchema } from '../src/tools/resize.ts';

test('terminal dimensions reject excessive and non-integral allocations', () => {
  assert.doesNotThrow(() => validateTerminalDimensions(500, 300));
  for (const [cols, rows] of [[501, 1], [1, 301], [Infinity, 1], [0, 1], [1.5, 1]]) {
    assert.throws(() => validateTerminalDimensions(cols, rows));
    assert.equal(resizeSchema.safeParse({ cols, rows }).success, false);
  }
});
