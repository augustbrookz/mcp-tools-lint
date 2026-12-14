#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { CLIENT_INFO, listHttp, listStdio, type ListResult } from './client.js';
import { DEFAULT_LOCK } from './lock.js';
import { lint } from './index.js';
import { formatText, ruleTable } from './report.js';
import { SEVERITIES, type Severity, type Tool } from './types.js';

const USAGE = `mcp-tools-lint ${CLIENT_INFO.version}: lint an MCP server's tool definitions.

Usage:
  mcp-tools-lint [options] <url>                     a remote server (Streamable HTTP, or HTTP+SSE)
  mcp-tools-lint [options] -- <command> [args...]    a local server started over stdio
  mcp-tools-lint [options] --tools-file <file.json>  a saved tools/list result

It sends initialize and tools/list, and nothing else: it never calls a tool.

Options:
  --json                  print the report as JSON
  --header "Name: value"  send a header to a remote server (repeatable), e.g. your own server's token
  --lock <file>           the lock file to compare with (default ${DEFAULT_LOCK})
  --update-lock           write the lock file from what the server lists now
  --no-lock               do not read or write a lock file
  --fail-on <severity>    exit 1 when anything this severe or worse is flagged (high, medium, low; default high)
  --ignore <rule>         leave a rule out (repeatable, or comma-separated), e.g. --ignore MTL001
  --timeout <ms>          per-request timeout (default 30000)
  --verbose               show the local server's stderr
  --rules                 list the rules
  --version, --help

Exit codes: 0 nothing flagged at the --fail-on level; 1 something was; 2 the server could not be listed, or bad usage.
`;

interface Args {
  json: boolean;
  headers: Record<string, string>;
  lock: string | null;
  updateLock: boolean;
  failOn: Severity;
  ignore: string[];
  timeoutMs: number;
  verbose: boolean;
  toolsFile: string | null;
  url: string | null;
  command: string[] | null;
}

function parse(argv: string[]): Args | { exit: number; out: string } {
  const a: Args = { json: false, headers: {}, lock: DEFAULT_LOCK, updateLock: false, failOn: 'high', ignore: [], timeoutMs: 30_000, verbose: false, toolsFile: null, url: null, command: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${k} needs a value`);
      return v;
    };
    if (k === '--') {
      a.command = argv.slice(i + 1);
      break;
    } else if (k === '--help' || k === '-h') return { exit: 0, out: USAGE };
    else if (k === '--version' || k === '-v') return { exit: 0, out: `${CLIENT_INFO.version}\n` };
    else if (k === '--rules') return { exit: 0, out: `${ruleTable()}\n` };
    else if (k === '--json') a.json = true;
    else if (k === '--header') {
      const h = val();
      const at = h.indexOf(':');
      if (at < 1) throw new Error('--header is "Name: value"');
      a.headers[h.slice(0, at).trim()] = h.slice(at + 1).trim();
    } else if (k === '--lock') a.lock = val();
    else if (k === '--no-lock') a.lock = null;
    else if (k === '--update-lock') a.updateLock = true;
    else if (k === '--fail-on') {
      const s = val() as Severity;
      if (!SEVERITIES.includes(s) || s === 'info') throw new Error('--fail-on is high, medium or low');
      a.failOn = s;
    } else if (k === '--ignore') a.ignore.push(...val().split(',').map((x) => x.trim().toUpperCase()).filter(Boolean));
    else if (k === '--timeout') {
      const n = Number(val());
      if (!Number.isInteger(n) || n < 100) throw new Error('--timeout is a whole number of milliseconds, at least 100');
      a.timeoutMs = n;
    } else if (k === '--verbose') a.verbose = true;
    else if (k === '--tools-file') a.toolsFile = val();
    else if (k.startsWith('-')) throw new Error(`unknown option ${k}`);
    else if (!a.url) a.url = k;
    else throw new Error(`unexpected argument ${k}`);
  }
  const given = [a.url, a.command, a.toolsFile].filter((x) => x !== null && !(Array.isArray(x) && x.length === 0)).length;
  if (given !== 1) throw new Error('give one server: a URL, -- <command>, or --tools-file <file>');
  if (a.url && !/^https?:\/\//i.test(a.url)) throw new Error('the URL must start with http:// or https://');
  if (a.updateLock && a.lock === null) throw new Error('--update-lock and --no-lock cannot be used together');
  return a;
}

/** A saved tools/list result: the tools array, { tools }, or a JSON-RPC response { result: { tools } }. */
export function toolsFromFile(path: string): Tool[] {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const o = raw as { tools?: unknown; result?: { tools?: unknown } };
  const tools = Array.isArray(raw) ? raw : Array.isArray(o.tools) ? o.tools : Array.isArray(o.result?.tools) ? o.result!.tools : null;
  if (!tools) throw new Error(`${path} holds no list of tools`);
  return tools as Tool[];
}

async function main(argv: string[]): Promise<number> {
  let args: ReturnType<typeof parse>;
  try {
    args = parse(argv);
  } catch (e) {
    process.stderr.write(`mcp-tools-lint: ${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if ('exit' in args) {
    process.stdout.write(args.out);
    return args.exit;
  }
  let listed: ListResult;
  let source: string;
  try {
    if (args.toolsFile) {
      source = args.toolsFile;
      listed = { tools: toolsFromFile(args.toolsFile), server: null };
    } else if (args.url) {
      source = args.url;
      listed = await listHttp(args.url, { timeoutMs: args.timeoutMs, headers: args.headers });
    } else {
      const [cmd, ...rest] = args.command!;
      source = args.command!.join(' ');
      listed = await listStdio(cmd!, rest, { timeoutMs: args.timeoutMs, verbose: args.verbose });
    }
  } catch (e) {
    process.stderr.write(`mcp-tools-lint: could not list the server's tools: ${(e as Error).message}\n`);
    return 2;
  }
  let report;
  try {
    report = lint(listed.tools, { source, server: listed.server, lock: args.lock, updateLock: args.updateLock, ignore: args.ignore });
  } catch (e) {
    process.stderr.write(`mcp-tools-lint: ${(e as Error).message}\n`);
    return 2;
  }
  process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : formatText(report, { color: !!process.stdout.isTTY && !process.env.NO_COLOR }));
  const rank: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };
  return report.findings.some((f) => rank[f.severity] <= rank[args.failOn]) ? 1 : 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e) => {
    process.stderr.write(`mcp-tools-lint: ${(e as Error)?.message ?? e}\n`);
    process.exitCode = 2;
  },
);
