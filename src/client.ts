/**
 * The only two requests this tool sends: initialize (the handshake every MCP server requires, plus its
 * notifications/initialized) and tools/list (with its pagination cursor). It never sends tools/call, or anything else.
 */
import { spawn } from 'node:child_process';
import type { Tool } from './types.js';

export const CLIENT_INFO = { name: 'mcp-tools-lint', version: '0.1.0' };
export const PROTOCOL_VERSION = '2025-06-18';
/** The methods this client may send. Anything else is refused before it leaves the process. */
export const ALLOWED_METHODS: readonly string[] = ['initialize', 'notifications/initialized', 'tools/list'];

export interface ListResult {
  tools: Tool[];
  server: { name?: string; version?: string; protocolVersion?: string } | null;
}

interface RpcResponse {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
  method?: string;
}

function guard(method: string) {
  if (!ALLOWED_METHODS.includes(method)) throw new Error(`refusing to send ${method}: this tool only lists tools`);
}

/** Run the handshake and page through tools/list over any request function. */
async function listOver(request: (method: string, params: unknown) => Promise<unknown>, notify: (method: string) => Promise<void>): Promise<ListResult> {
  const init = (await request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO })) as { serverInfo?: { name?: string; version?: string }; protocolVersion?: string } | null;
  await notify('notifications/initialized');
  const tools: Tool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const r = (await request('tools/list', cursor ? { cursor } : {})) as { tools?: unknown; nextCursor?: unknown } | null;
    if (!r || !Array.isArray(r.tools)) throw new Error('tools/list did not answer with a list of tools');
    tools.push(...(r.tools as Tool[]));
    if (typeof r.nextCursor !== 'string' || !r.nextCursor) break;
    cursor = r.nextCursor;
  }
  return { tools, server: init ? { name: init.serverInfo?.name, version: init.serverInfo?.version, protocolVersion: init.protocolVersion } : null };
}

// --- stdio --------------------------------------------------------------------------------------------------------

/** A local server started as a command: newline-delimited JSON-RPC on its stdin and stdout. */
export async function listStdio(command: string, args: string[], opts: { timeoutMs: number; env?: NodeJS.ProcessEnv; verbose?: boolean }): Promise<ListResult> {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', opts.verbose ? 'inherit' : 'ignore'], env: opts.env ?? process.env });
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let buffer = '';
  let exited: Error | null = null;
  const failAll = (e: Error) => {
    exited = e;
    for (const p of pending.values()) p.reject(e);
    pending.clear();
  };
  child.on('error', (e) => failAll(new Error(`could not start the server: ${e.message}`)));
  child.on('exit', (code, signal) => failAll(new Error(`the server exited (${signal ?? `code ${code}`}) before it answered`)));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    let i: number;
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim();
      buffer = buffer.slice(i + 1);
      if (!line) continue;
      let msg: RpcResponse;
      try {
        msg = JSON.parse(line) as RpcResponse;
      } catch {
        continue; // a server that logs to stdout: not a message
      }
      if (typeof msg.id === 'number' && pending.has(msg.id) && (msg.result !== undefined || msg.error)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (code ${msg.error.code})`));
        else p.resolve(msg.result);
      } else if (msg.method && msg.id !== undefined && msg.id !== null) {
        // A request from the server (sampling, roots, elicitation): refused. This tool answers nothing.
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'mcp-tools-lint only lists tools' } })}\n`);
      }
    }
  });
  const send = (o: unknown) => {
    if (exited) throw exited;
    child.stdin.write(`${JSON.stringify(o)}\n`);
  };
  const request = (method: string, params: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      guard(method);
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} got no answer within ${opts.timeoutMs} ms`));
      }, opts.timeoutMs);
      pending.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
      try {
        send({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        clearTimeout(timer);
        pending.delete(id);
        reject(e as Error);
      }
    });
  const notify = async (method: string) => {
    guard(method);
    send({ jsonrpc: '2.0', method });
  };
  try {
    return await listOver(request, notify);
  } finally {
    child.removeAllListeners('exit');
    child.stdin.end();
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), 2000).unref();
  }
}

// --- HTTP ---------------------------------------------------------------------------------------------------------

/** Server-sent events from a response body, one data payload per event (with its event name). */
async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n?/g, '\n');
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        let event = 'message';
        const data: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (data.length) yield { event, data: data.join('\n') };
      }
    }
  } finally {
    reader.releaseLock();
  }
}

const withTimeout = (ms: number) => AbortSignal.timeout(ms);

/** A remote server over the Streamable HTTP transport, falling back to the older HTTP+SSE transport. */
export async function listHttp(url: string, opts: { timeoutMs: number; headers: Record<string, string> }): Promise<ListResult> {
  try {
    return await listStreamable(url, opts);
  } catch (e) {
    if (e instanceof TransportMismatch) return listLegacySse(url, opts);
    throw e;
  }
}

class TransportMismatch extends Error {}

async function listStreamable(url: string, opts: { timeoutMs: number; headers: Record<string, string> }): Promise<ListResult> {
  let session: string | null = null;
  let protocol: string | null = null;
  let nextId = 1;
  const headers = () => ({ 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}), ...(protocol ? { 'mcp-protocol-version': protocol } : {}), ...opts.headers });
  const request = async (method: string, params: unknown) => {
    guard(method);
    const id = nextId++;
    const res = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', id, method, params }), signal: withTimeout(opts.timeoutMs) });
    if (method === 'initialize' && (res.status === 404 || res.status === 405 || (res.status === 400 && /\/sse\/?$/.test(new URL(url).pathname)))) throw new TransportMismatch('not a Streamable HTTP endpoint');
    if (res.status === 401 || res.status === 403) throw new Error(`the server answered ${res.status}: it needs credentials (pass them with --header)`);
    if (!res.ok) throw new Error(`${method}: the server answered HTTP ${res.status}`);
    session = res.headers.get('mcp-session-id') ?? session;
    const type = res.headers.get('content-type') ?? '';
    let msg: RpcResponse | null = null;
    if (type.includes('text/event-stream') && res.body) {
      for await (const ev of sseEvents(res.body)) {
        try {
          const m = JSON.parse(ev.data) as RpcResponse;
          if (m.id === id) {
            msg = m;
            break;
          }
        } catch {
          /* not JSON: skip */
        }
      }
    } else {
      const parsed = (await res.json()) as RpcResponse | RpcResponse[];
      msg = Array.isArray(parsed) ? (parsed.find((m) => m.id === id) ?? null) : parsed;
    }
    if (!msg) throw new Error(`${method}: no answer in the response`);
    if (msg.error) throw new Error(`${method}: ${msg.error.message} (code ${msg.error.code})`);
    if (method === 'initialize') protocol = (msg.result as { protocolVersion?: string } | undefined)?.protocolVersion ?? PROTOCOL_VERSION;
    return msg.result;
  };
  const notify = async (method: string) => {
    guard(method);
    await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify({ jsonrpc: '2.0', method }), signal: withTimeout(opts.timeoutMs) }).then((r) => r.body?.cancel(), () => undefined);
  };
  try {
    return await listOver(request, notify);
  } finally {
    // End the session, as the transport asks; a server that does not support it answers 405, which is fine.
    if (session) await fetch(url, { method: 'DELETE', headers: headers(), signal: withTimeout(5000) }).then((r) => r.body?.cancel(), () => undefined);
  }
}

/** The 2024-11-05 HTTP+SSE transport: GET opens the event stream, whose first event names where to POST. */
async function listLegacySse(url: string, opts: { timeoutMs: number; headers: Record<string, string> }): Promise<ListResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs * 3);
  try {
    const res = await fetch(url, { headers: { accept: 'text/event-stream', ...opts.headers }, signal: controller.signal });
    if (res.status === 401 || res.status === 403) throw new Error(`the server answered ${res.status}: it needs credentials (pass them with --header)`);
    if (!res.ok || !res.body) throw new Error(`neither MCP transport answered (GET ${res.status})`);
    const events = sseEvents(res.body);
    const first = await events.next();
    if (first.done || first.value.event !== 'endpoint') throw new Error('the event stream did not name an endpoint');
    const endpoint = new URL(first.value.data, url).toString();
    let nextId = 1;
    const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    (async () => {
      for await (const ev of events) {
        try {
          const m = JSON.parse(ev.data) as RpcResponse;
          if (typeof m.id === 'number' && waiting.has(m.id)) {
            const w = waiting.get(m.id)!;
            waiting.delete(m.id);
            if (m.error) w.reject(new Error(`${m.error.message} (code ${m.error.code})`));
            else w.resolve(m.result);
          }
        } catch {
          /* not JSON */
        }
      }
    })().catch(() => undefined);
    const post = (o: unknown) => fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...opts.headers }, body: JSON.stringify(o), signal: withTimeout(opts.timeoutMs) }).then((r) => {
      void r.body?.cancel();
      if (!r.ok) throw new Error(`POST ${r.status}`);
    });
    const request = (method: string, params: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        guard(method);
        const id = nextId++;
        const t = setTimeout(() => (waiting.delete(id), reject(new Error(`${method} got no answer within ${opts.timeoutMs} ms`))), opts.timeoutMs);
        waiting.set(id, { resolve: (v) => (clearTimeout(t), resolve(v)), reject: (e) => (clearTimeout(t), reject(e)) });
        post({ jsonrpc: '2.0', id, method, params }).catch((e: Error) => (clearTimeout(t), waiting.delete(id), reject(e)));
      });
    const notify = async (method: string) => {
      guard(method);
      await post({ jsonrpc: '2.0', method });
    };
    return await listOver(request, notify);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
