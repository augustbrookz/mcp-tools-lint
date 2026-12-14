import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { canonicalHash } from './jcs.js';
import type { Tool } from './types.js';

export const DEFAULT_LOCK = 'mcp-tools.lock.json';

export interface LockFile {
  lockfileVersion: 1;
  canonicalization: 'RFC 8785 (JCS)';
  hash: 'sha-256';
  /** What was linted when the lock was written (the URL, or the command): for the reader, not compared. */
  source: string;
  tools: Record<string, string>;
}

/** The canonical SHA-256 of each tool's whole definition, by name (the last one wins on a duplicate name). */
export function hashTools(tools: readonly Tool[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const t of [...tools].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) out[t.name] = canonicalHash(t);
  return out;
}

export function readLock(path: string): LockFile | null {
  if (!existsSync(path)) return null;
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<LockFile>;
  if (raw.lockfileVersion !== 1 || !raw.tools || typeof raw.tools !== 'object') throw new Error(`${path} is not an mcp-tools-lint lock file (lockfileVersion 1)`);
  return raw as LockFile;
}

export function writeLock(path: string, source: string, tools: readonly Tool[]): LockFile {
  const lock: LockFile = { lockfileVersion: 1, canonicalization: 'RFC 8785 (JCS)', hash: 'sha-256', source, tools: hashTools(tools) };
  writeFileSync(path, `${JSON.stringify(lock, null, 2)}\n`);
  return lock;
}
