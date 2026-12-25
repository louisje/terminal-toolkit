import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';
import { once } from 'node:events';
import { FrameBudget, NdjsonReader, MAX_SOCKET_REQUEST_BYTES, MAX_SOCKET_REQUESTS_PER_CONNECTION } from '../src/transport/ndjson.ts';
import { prepareSocketPath, assertSecureSocket } from '../src/utils/socketSecurity.ts';
import { createToolProxyServer } from '../src/transport/socket.ts';
import { TerminalManager } from '../src/terminal/index.ts';
import { socketPathForTest } from './helpers.mjs';

test('NDJSON counts bytes, handles split UTF-8 and releases shared budget', () => {
  const budget = new FrameBudget(1024);
  const reader = new NdjsonReader(8, budget);
  const bytes = Buffer.from('你好\n');
  assert.deepEqual(reader.push(bytes.subarray(0, 2)), []);
  assert.deepEqual(reader.push(bytes.subarray(2)), ['你好']);
  assert.deepEqual(reader.push(Buffer.from('12345678\nx\n')), ['12345678', 'x']);
  assert.throws(() => reader.push(Buffer.from('123456789')), /too large/);
  reader.close();
  const second = new NdjsonReader(8, budget);
  assert.deepEqual(second.push(Buffer.from('x')), []);
  second.close();
  const tiny = new FrameBudget(4);
  const a = new NdjsonReader(4, tiny);
  const b = new NdjsonReader(4, tiny);
  a.push(Buffer.from('1234'));
  assert.throws(() => b.push(Buffer.from('x')), /budget/);
  a.close();
  assert.deepEqual(b.push(Buffer.from('x')), []);
  b.close();
  assert.throws(() => new NdjsonReader(8, new FrameBudget(8)).push(Buffer.from([255, 10])));
});

test('Unix socket rejects unsafe paths and preserves filesystem ownership', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttk-boundary-'));
  const socketPath = path.join(dir, 'proxy.sock');
  const regular = path.join(dir, 'regular');
  fs.writeFileSync(regular, 'preserve');
  fs.symlinkSync(regular, path.join(dir, 'link'));
  assert.throws(() => assertSecureSocket(regular));
  assert.throws(() => assertSecureSocket(path.join(dir, 'link')));
  const unsafe = path.join(dir, 'unsafe');
  fs.mkdirSync(unsafe, { mode: 0o777 });
  fs.chmodSync(unsafe, 0o777);
  assert.throws(() => prepareSocketPath(path.join(unsafe, 's')));
  const server = createToolProxyServer(socketPath, new TerminalManager());
  try {
    await once(server, 'listening');
    assert.equal(assertSecureSocket(socketPath).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(regular, 'utf8'), 'preserve');
  } finally {
    await new Promise(resolve => server.close(resolve));
    assert.equal(fs.readFileSync(regular, 'utf8'), 'preserve');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('socket listener enforces request capacity and frame limits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttk-frame-boundary-'));
  const socketPath = socketPathForTest(path.join(dir, 'proxy.sock'));
  const server = createToolProxyServer(socketPath, new TerminalManager());
  const clients = [];
  try {
    await once(server, 'listening');
    const client = net.createConnection(socketPath);
    clients.push(client);
    await once(client, 'connect');
    let buffer = '';
    const responses = [];
    let capacityResolve;
    const capacity = new Promise(resolve => { capacityResolve = resolve; });
    client.on('data', data => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) if (line) {
        const response = JSON.parse(line);
        responses.push(response);
        if (response.id === 100) capacityResolve(response);
      }
    });
    const frames = Array.from({length: MAX_SOCKET_REQUESTS_PER_CONNECTION}, (_, i) =>
      JSON.stringify({ id: i + 1, method: 'sleep', params: { milliseconds: 30000 } }) + '\n');
    client.write(frames.join('') + JSON.stringify({ id: 100, method: 'sleep', params: {} }) + '\n');
    assert.match((await capacity).error.message, /capacity/);
    client.write(frames.map((_, i) => JSON.stringify({ id: 200 + i, method: 'cancel', params: { requestId: i + 1 } }) + '\n').join(''));
    const oversized = net.createConnection(socketPath);
    clients.push(oversized);
    await once(oversized, 'connect');
    oversized.on('error', () => {});
    oversized.resume();
    const closed = new Promise(resolve => oversized.once('close', resolve));
    oversized.write(Buffer.alloc(MAX_SOCKET_REQUEST_BYTES + 1, 120));
    await closed;
  } finally {
    for (const client of clients) client.destroy();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sandboxed socket refuses host tools and allows session metadata', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttk-sandbox-proxy-'));
  const socketPath = socketPathForTest(path.join(dir, 'proxy.sock'));
  const manager = new TerminalManager();
  manager.getSandboxController = () => ({ isActive: () => true });
  const server = createToolProxyServer(socketPath, manager);
  let client;
  try {
    await once(server, 'listening');
    client = net.createConnection(socketPath);
    await once(client, 'connect');
    let buffer = '';
    const pending = new Map();
    client.on('data', data => {
      buffer += data.toString();
      const lines = buffer.split('\n'); buffer = lines.pop() || '';
      for (const line of lines) if (line) {
        const response = JSON.parse(line);
        pending.get(response.id)?.(response);
      }
    });
    const send = (id, method, params = {}) => new Promise(resolve => {
      pending.set(id, resolve);
      client.write(JSON.stringify({id, method, params}) + '\n');
    });
    assert.match((await send(1, 'execute', {code: 'echo forbidden'})).error.message, /sandboxed/);
    assert.match((await send(2, 'read', {path: '/etc/passwd'})).error.message, /sandboxed/);
    assert.ok((await send(3, 'listSessions')).result);
  } finally {
    client?.destroy();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('aggregate in-flight request bytes are bounded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ttk-byte-budget-'));
  const endpoint = socketPathForTest(path.join(dir, 's'));
  const server = createToolProxyServer(endpoint, new TerminalManager());
  let client;
  try {
    await once(server, 'listening');
    client = net.createConnection(endpoint);
    await once(client, 'connect');
    let buffer = '';
    const rejected = new Promise(resolve => client.on('data', data => {
      buffer += data.toString();
      const lines = buffer.split('\n'); buffer = lines.pop() || '';
      for (const line of lines) if (line) {
        const response = JSON.parse(line);
        if (response.id === 4) resolve(response);
      }
    }));
    const padding = 'x'.repeat(9 * 1024 * 1024);
    for (let id = 1; id <= 4; id++)
      client.write(JSON.stringify({id, method: 'sleep', params: {milliseconds: 30000, padding}}) + '\n');
    assert.match((await rejected).error.message, /capacity/);
  } finally {
    client?.destroy();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
