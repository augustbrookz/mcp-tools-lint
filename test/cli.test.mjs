// The command end to end: a local stdio server, a local Streamable HTTP server, the lock file, exit codes and JSON.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ALLOWED_METHODS } from '../dist/index.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const SERVER = fileURLToPath(new URL('./fixtures/fake-server.mjs', import.meta.url));
const FX = (n) => fileURLToPath(new URL(`./fixtures/${n}.json`, import.meta.url));
const run = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

describe('the command', () => {
  it('lists a stdio server across pages, sends only initialize and tools/list, and exits 0 when nothing high is flagged', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtl-'));
    const marker = join(dir, 'other-requests.log');
    const r = run(['--no-lock', '--json', '--', process.execPath, SERVER, FX('mtl002-pass'), marker], dir);
    assert.equal(r.status, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.equal(report.tools, 6, 'both pages were read');
    assert.equal(report.server.name, 'fake');
    assert.equal(existsSync(marker), false, 'the server received a request other than initialize and tools/list');
    assert.deepEqual(ALLOWED_METHODS, ['initialize', 'notifications/initialized', 'tools/list']);
    assert.match(report.scope, /No tool was called/);
  });

  it('exits 1 on any high finding, and --fail-on lowers the bar', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtl-'));
    assert.equal(run(['--no-lock', '--tools-file', FX('mtl002-fail')], dir).status, 1);
    assert.equal(run(['--no-lock', '--tools-file', FX('mtl001-fail-identical')], dir).status, 0, 'medium only: exit 0 by default');
    assert.equal(run(['--no-lock', '--fail-on', 'medium', '--tools-file', FX('mtl001-fail-identical')], dir).status, 1);
    assert.equal(run(['--no-lock', '--ignore', 'MTL002', '--tools-file', FX('mtl002-fail')], dir).status, 0);
  });

  it('the terminal report names each finding with its rule, severity and fix, and says what it does not test', () => {
    const r = run(['--no-lock', '--tools-file', FX('mtl006-fail')], mkdtempSync(join(tmpdir(), 'mtl-')));
    assert.match(r.stdout, /MTL006 model-instructions/);
    assert.match(r.stdout, /fix: /);
    assert.match(r.stdout, /high, .* medium, .* low, .* info flagged/);
    assert.match(r.stdout, /nothing here tests how the server behaves/);
  });

  it('drift: --update-lock pins every definition; a changed definition is then flagged high (exit 1)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtl-'));
    const tools = JSON.parse(readFileSync(FX('clean'), 'utf8'));
    const file = join(dir, 'tools.json');
    writeFileSync(file, JSON.stringify(tools));
    assert.equal(run(['--update-lock', '--tools-file', file], dir).status, 0);
    const lock = JSON.parse(readFileSync(join(dir, 'mcp-tools.lock.json'), 'utf8'));
    assert.equal(lock.canonicalization, 'RFC 8785 (JCS)');
    assert.equal(Object.keys(lock.tools).length, tools.tools.length);
    assert.equal(run(['--tools-file', file], dir).status, 0, 'unchanged: clean');
    tools.tools[1].inputSchema.properties.extra = { type: 'string' };
    writeFileSync(file, JSON.stringify(tools));
    const r = run(['--json', '--tools-file', file], dir);
    assert.equal(r.status, 1);
    assert.deepEqual(JSON.parse(r.stdout).findings.filter((f) => f.rule === 'MTL005').map((f) => [f.tool, f.severity]), [[tools.tools[1].name, 'high']]);
  });

  it('a server that cannot be reached, and bad usage, exit 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mtl-'));
    assert.equal(run(['--no-lock', 'http://127.0.0.1:9/mcp', '--timeout', '500'], dir).status, 2);
    assert.equal(run(['--no-lock'], dir).status, 2);
    assert.equal(run(['--no-lock', '--', process.execPath, '-e', 'process.exit(3)'], dir).status, 2);
  });

  it('a Streamable HTTP server: the session, the header the user passes, and nothing but initialize and tools/list', async () => {
    const tools = JSON.parse(readFileSync(FX('mtl004-pass'), 'utf8')).tools;
    const seen = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.method === 'DELETE') return res.writeHead(200).end();
        if (req.headers.authorization !== 'Bearer own-server-token') return res.writeHead(401).end();
        const m = JSON.parse(body);
        seen.push(m.method);
        if (m.method === 'initialize') {
          res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's-1' });
          return res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'http-fake', version: '2' } } }));
        }
        if (req.headers['mcp-session-id'] !== 's-1') return res.writeHead(400).end();
        if (m.method === 'notifications/initialized') return res.writeHead(202).end();
        if (m.method === 'tools/list') {
          // Answered as an event stream, as Streamable HTTP allows.
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { tools } })}\n\n`);
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } }));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    const child = await import('node:child_process');
    const out = await new Promise((resolve) => {
      const p = child.spawn(process.execPath, [CLI, '--no-lock', '--json', '--header', 'Authorization: Bearer own-server-token', url], { env: { ...process.env, NO_COLOR: '1' } });
      let stdout = '';
      p.stdout.on('data', (c) => (stdout += c));
      p.on('exit', (code) => resolve({ code, stdout }));
    });
    server.close();
    assert.equal(out.code, 0);
    assert.equal(JSON.parse(out.stdout).tools, 3);
    assert.deepEqual(seen, ['initialize', 'notifications/initialized', 'tools/list']);
  });
});
