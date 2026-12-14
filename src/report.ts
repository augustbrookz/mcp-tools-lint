import { RULES } from './rules.js';
import { SEVERITIES, type Finding, type Severity } from './types.js';

export interface Report {
  tool: 'mcp-tools-lint';
  version: string;
  source: string;
  server: { name?: string; version?: string; protocolVersion?: string } | null;
  tools: number;
  lock: { path: string; status: 'compared' | 'written' | 'absent' | 'skipped' };
  counts: Record<Severity, number>;
  findings: Finding[];
  /** Always stated: what a clean report does and does not mean. */
  scope: string;
}

export const SCOPE =
  'Static checks of the tool definitions the server lists (tools/list). No tool was called, and nothing here tests how the server behaves. A finding is flagged for a person to review; no finding is not an endorsement.';

const RANK: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };
export const sortFindings = (f: Finding[]) => [...f].sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.tool ?? '').localeCompare(b.tool ?? '') || a.rule.localeCompare(b.rule));

export function countOf(findings: readonly Finding[]): Record<Severity, number> {
  const c = Object.fromEntries(SEVERITIES.map((s) => [s, 0])) as Record<Severity, number>;
  for (const f of findings) c[f.severity]++;
  return c;
}

const color = (on: boolean) => (code: string, s: string) => (on ? `\u001b[${code}m${s}\u001b[0m` : s);

/** The terminal report: findings grouped by tool, most severe first, then a summary line. */
export function formatText(r: Report, opts: { color: boolean }): string {
  const c = color(opts.color);
  const sev: Record<Severity, string> = { high: c('31;1', 'high  '), medium: c('33', 'medium'), low: c('36', 'low   '), info: c('2', 'info  ') };
  const lines: string[] = [];
  const server = r.server?.name ? `${r.server.name}${r.server.version ? ` ${r.server.version}` : ''}` : r.source;
  lines.push(`${c('1', 'mcp-tools-lint')} ${r.version}  ${server}  (${r.tools} tool${r.tools === 1 ? '' : 's'})`);
  lines.push('');
  if (!r.findings.length) lines.push('  Nothing flagged.');
  let last: string | null | undefined;
  for (const f of r.findings) {
    const group = f.tool ?? '(all tools)';
    if (group !== last) {
      if (last !== undefined) lines.push('');
      lines.push(`  ${c('1', group)}`);
      last = group;
    }
    lines.push(`    ${sev[f.severity]}  ${f.rule} ${c('2', f.name)}`);
    lines.push(`            ${f.message}`);
    lines.push(`            ${c('32', 'fix:')} ${f.fix}`);
  }
  lines.push('');
  lines.push(`  ${r.counts.high} high, ${r.counts.medium} medium, ${r.counts.low} low, ${r.counts.info} info flagged.  Lock: ${r.lock.status === 'compared' ? `compared with ${r.lock.path}` : r.lock.status === 'written' ? `written to ${r.lock.path}` : r.lock.status === 'absent' ? `none (${r.lock.path}); --update-lock writes one` : 'not used'}.`);
  lines.push(`  ${c('2', r.scope)}`);
  return `${lines.join('\n')}\n`;
}

export const ruleTable = () => RULES.map((x) => `  ${x.id}  ${x.name.padEnd(25)} ${x.summary}`).join('\n');
