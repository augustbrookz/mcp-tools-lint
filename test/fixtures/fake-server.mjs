#!/usr/bin/env node
// A stdio MCP server for the tests: answers initialize and tools/list (two pages) from a fixture file. Any other
// request (tools/call above all) is written to the marker file given as the second argument, and fails.
import { appendFileSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const tools = JSON.parse(readFileSync(process.argv[2], 'utf8')).tools;
const marker = process.argv[3];
const half = Math.ceil(tools.length / 2);
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
process.stdout.write('a server that logs to stdout before it answers\n');
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } } });
  else if (m.method === 'notifications/initialized') return;
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: m.params?.cursor === 'page2' ? { tools: tools.slice(half) } : { tools: tools.slice(0, half), ...(tools.length > half ? { nextCursor: 'page2' } : {}) } });
  else {
    if (marker) appendFileSync(marker, `${m.method}\n`);
    if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not here' } });
  }
});
