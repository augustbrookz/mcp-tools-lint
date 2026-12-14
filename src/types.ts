/** A tool as tools/list returns it (MCP). Only the fields the rules read are typed; everything else is kept. */
export interface Tool {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: Annotations;
  [key: string]: unknown;
}

export interface Annotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  [key: string]: unknown;
}

export type Severity = 'high' | 'medium' | 'low' | 'info';
export const SEVERITIES: readonly Severity[] = ['high', 'medium', 'low', 'info'];

export interface Finding {
  /** The rule id, such as MTL002. */
  rule: string;
  /** The rule's short name, such as annotation-contradiction. */
  name: string;
  severity: Severity;
  /** The tool the finding is about, or null for the whole list. */
  tool: string | null;
  /** What was flagged, in one sentence. */
  message: string;
  /** One line: how to fix it. */
  fix: string;
}

export interface RuleInfo {
  id: string;
  name: string;
  summary: string;
}
