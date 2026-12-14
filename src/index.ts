import { CLIENT_INFO } from './client.js';
import { DEFAULT_LOCK, hashTools, readLock, writeLock } from './lock.js';
import { countOf, SCOPE, sortFindings, type Report } from './report.js';
import { drift, lintTools } from './rules.js';
import type { Finding, Tool } from './types.js';

export { canonicalize, canonicalHash } from './jcs.js';
export { listHttp, listStdio, ALLOWED_METHODS } from './client.js';
export { RULES, lintTools } from './rules.js';
export { formatText, SCOPE } from './report.js';
export type { Finding, Severity, Tool, Annotations } from './types.js';
export type { Report } from './report.js';

export interface LintOptions {
  /** What was linted, for the report and the lock file. */
  source: string;
  server?: Report['server'];
  /** The lock file to compare with (or write). Null: no lock is used. */
  lock: string | null;
  updateLock?: boolean;
  /** Rule ids to leave out. */
  ignore?: readonly string[];
}

/** Lint one tools/list result: every rule, and drift against the lock file when there is one. */
export function lint(tools: readonly Tool[], o: LintOptions): Report {
  let findings: Finding[] = lintTools(tools);
  let status: Report['lock']['status'] = 'skipped';
  const path = o.lock ?? DEFAULT_LOCK;
  if (o.lock !== null) {
    if (o.updateLock) {
      writeLock(path, o.source, tools);
      status = 'written';
    } else {
      const locked = readLock(path);
      if (locked) {
        findings.push(...drift(hashTools(tools), locked.tools));
        status = 'compared';
      } else status = 'absent';
    }
  }
  if (o.ignore?.length) findings = findings.filter((f) => !o.ignore!.includes(f.rule));
  findings = sortFindings(findings);
  return { tool: 'mcp-tools-lint', version: CLIENT_INFO.version, source: o.source, server: o.server ?? null, tools: tools.length, lock: { path, status }, counts: countOf(findings), findings, scope: SCOPE };
}
