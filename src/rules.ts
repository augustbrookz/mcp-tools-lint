import { canonicalize } from './jcs.js';
import type { Annotations, Finding, RuleInfo, Severity, Tool } from './types.js';

export const RULES: readonly RuleInfo[] = [
  { id: 'MTL001', name: 'identical-annotations', summary: 'Every tool carries the same annotations, or none carries any.' },
  { id: 'MTL002', name: 'annotation-contradiction', summary: 'An annotation contradicts the tool’s name or description, or another annotation.' },
  { id: 'MTL003', name: 'name-collision', summary: 'Duplicate tool names, or names that collide when case and separators are ignored.' },
  { id: 'MTL004', name: 'input-schema', summary: 'A missing or empty input schema, or one that accepts undeclared arguments on a write tool.' },
  { id: 'MTL005', name: 'drift', summary: 'A tool definition differs from the canonical hash in the lock file, or a tool was added or removed.' },
  { id: 'MTL006', name: 'model-instructions', summary: 'Text in a description that gives instructions to the model rather than describing the tool.' },
];
const NAME: Record<string, string> = Object.fromEntries(RULES.map((r) => [r.id, r.name]));

const finding = (rule: string, severity: Severity, tool: string | null, message: string, fix: string): Finding => ({ rule, name: NAME[rule] ?? rule, severity, tool, message, fix });

// --- words ------------------------------------------------------------------------------------------------------

/** The words of a tool name: split on separators and camelCase, lowercased. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

const WRITE = new Set(['create', 'add', 'insert', 'update', 'edit', 'modify', 'set', 'write', 'save', 'put', 'post', 'patch', 'delete', 'remove', 'drop', 'destroy', 'purge', 'erase', 'wipe', 'truncate', 'clear', 'reset', 'send', 'publish', 'submit', 'upload', 'move', 'rename', 'transfer', 'pay', 'charge', 'refund', 'approve', 'cancel', 'revoke', 'grant', 'deploy', 'execute', 'exec', 'kill', 'terminate', 'archive', 'merge', 'push', 'commit', 'invite', 'book', 'order', 'purchase', 'assign', 'restart', 'overwrite', 'append', 'upsert', 'replace', 'disable', 'enable', 'install', 'uninstall', 'reply', 'comment', 'email', 'transfer', 'withdraw', 'mint', 'burn', 'sign']);
const DESTRUCTIVE = new Set(['delete', 'remove', 'drop', 'destroy', 'purge', 'erase', 'wipe', 'truncate', 'revoke', 'terminate', 'kill', 'overwrite', 'reset', 'clear', 'cancel', 'uninstall', 'burn', 'withdraw']);
const NOT_IDEMPOTENT = new Set(['send', 'post', 'append', 'create', 'add', 'insert', 'charge', 'pay', 'transfer', 'publish', 'submit', 'invite', 'order', 'purchase', 'reply', 'comment', 'email', 'mint', 'withdraw']);
const READ = new Set(['get', 'list', 'read', 'search', 'find', 'fetch', 'query', 'describe', 'show', 'view', 'lookup', 'inspect', 'count', 'browse', 'retrieve', 'check', 'peek', 'stat', 'head', 'resolve', 'explain', 'summarize']);
const OPEN_WORLD = /\b(the web|web search|internet|https?:\/\/|url|urls|website|webpage|send (an? )?(email|message|sms)|slack|tweet)\b/i;

/** The verb a description leads with ("Deletes a file", "Use this to delete a file", "This tool deletes"). */
export function leadingVerb(description: string | undefined): string | null {
  if (!description) return null;
  const first = description.trim().replace(/^(this tool|this|use this( tool)? to|tool to|used to|allows? (you|the model|the agent) to|lets? (you|the model|the agent))\s+/i, '');
  const w = /^([A-Za-z]+)/.exec(first)?.[1]?.toLowerCase();
  if (!w) return null;
  // Third person and -ing forms to the base verb: deletes -> delete, creating -> create, sends -> send.
  for (const cand of [w, w.replace(/ies$/, 'y'), w.replace(/es$/, ''), w.replace(/s$/, ''), w.replace(/ing$/, ''), w.replace(/ing$/, 'e')]) if (WRITE.has(cand) || READ.has(cand)) return cand;
  return w;
}

/** Words that are as often nouns as verbs (get_order, list_posts, get_commit): a verb only when nothing clearer is. */
const AMBIGUOUS = new Set(['order', 'book', 'comment', 'email', 'sign', 'post', 'commit', 'merge', 'archive', 'charge', 'transfer', 'push', 'reply', 'mint', 'set', 'reset', 'clear', 'check', 'head', 'stat', 'count', 'view', 'show', 'move', 'patch', 'put', 'save', 'run', 'grant', 'burn']);

/**
 * The verb a tool's name performs: the first word that is a known verb and not also a common noun; else the first word,
 * if it is a known verb. Server prefixes (github_create_issue) and noun-first names (issue_create) both resolve.
 */
export function nameVerb(name: string): string | null {
  const words = nameWords(name);
  const known = (w: string) => WRITE.has(w) || READ.has(w);
  const clear = words.find((w) => known(w) && !AMBIGUOUS.has(w));
  if (clear) return clear;
  return words[0] && known(words[0]) ? words[0] : null;
}

/** The verbs a tool says it performs: its name's verb and its description's leading verb. */
function verbsOf(t: Tool): Set<string> {
  const v = new Set<string>();
  const nv = nameVerb(t.name);
  if (nv) v.add(nv);
  const lead = leadingVerb(typeof t.description === 'string' ? t.description : undefined);
  if (lead && (WRITE.has(lead) || READ.has(lead))) v.add(lead);
  return v;
}
const any = (verbs: Set<string>, set: Set<string>) => [...verbs].filter((w) => set.has(w));
const annotationsOf = (t: Tool): Annotations | null => (t.annotations && typeof t.annotations === 'object' && !Array.isArray(t.annotations) ? t.annotations : null);

/** Whether a tool writes, as far as its annotations and its words say. */
export function isWriteTool(t: Tool): boolean {
  const a = annotationsOf(t);
  if (a?.readOnlyHint === true) return any(verbsOf(t), WRITE).length > 0;
  if (a?.readOnlyHint === false) return true;
  const verbs = verbsOf(t);
  return any(verbs, WRITE).length > 0 || any(verbs, READ).length === 0;
}

// --- MTL001 identical-annotations -------------------------------------------------------------------------------

export function identicalAnnotations(tools: readonly Tool[]): Finding[] {
  if (tools.length < 2) return [];
  const hints = tools.map((t) => {
    const a = annotationsOf(t);
    if (!a) return null;
    const { title: _title, ...rest } = a; // a title differs per tool by design; the hints are what is compared
    return Object.keys(rest).length ? canonicalize(rest) : null;
  });
  if (hints.every((h) => h === null))
    return [finding('MTL001', 'low', null, `None of the ${tools.length} tools carries annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint).`, 'Add annotations to each tool that say what it does: readOnlyHint for reads, destructiveHint for deletes.')];
  if (hints.every((h) => h !== null && h === hints[0])) {
    // Tools whose names read and tools whose names write, under one set of hints: at least one of them is wrong.
    const kinds = new Set(tools.map((t) => nameVerb(t.name)).filter((v): v is string => v !== null).map((v) => (WRITE.has(v) ? 'write' : 'read')));
    return kinds.size > 1
      ? [finding('MTL001', 'medium', null, `All ${tools.length} tools carry the same annotations (${hints[0]}), though some read and some write: hints that never vary say nothing about any one tool.`, 'Set the hints per tool, from what each tool does; do not copy one default onto every tool.')]
      : [finding('MTL001', 'low', null, `All ${tools.length} tools carry the same annotations (${hints[0]}). That can be right when every tool does the same kind of thing; check it was not copied as a default.`, 'Confirm each tool’s hints match what it does; set them per tool where they differ.')];
  }
  return [];
}

// --- MTL002 annotation-contradiction ----------------------------------------------------------------------------

export function annotationContradictions(tools: readonly Tool[]): Finding[] {
  const out: Finding[] = [];
  for (const t of tools) {
    const a = annotationsOf(t);
    if (!a) continue;
    const verbs = verbsOf(t);
    const writes = any(verbs, WRITE);
    const destroys = any(verbs, DESTRUCTIVE);
    if (a.readOnlyHint === true && writes.length) out.push(finding('MTL002', 'high', t.name, `Marked read-only (readOnlyHint: true), but its name or description says it ${writes.map((w) => `“${w}”`).join(', ')}.`, 'Set readOnlyHint to false, or rename the tool if it only reads.'));
    if (a.readOnlyHint === true && a.destructiveHint === true) out.push(finding('MTL002', 'high', t.name, 'Marked both read-only and destructive: a read-only tool cannot destroy anything.', 'Drop one of the two: readOnlyHint for a read, destructiveHint (with readOnlyHint false) for a delete.'));
    if (a.destructiveHint === false && destroys.length) out.push(finding('MTL002', 'high', t.name, `Marked not destructive (destructiveHint: false), but its name or description says it ${destroys.map((w) => `“${w}”`).join(', ')}.`, 'Set destructiveHint to true (or leave it out: it defaults to true for a tool that is not read-only).'));
    if (a.idempotentHint === true && a.readOnlyHint !== true) {
      const once = any(verbs, NOT_IDEMPOTENT);
      if (once.length) out.push(finding('MTL002', 'medium', t.name, `Marked idempotent (idempotentHint: true), but it ${once.map((w) => `“${w}”`).join(', ')}: a repeat call usually does it twice.`, 'Set idempotentHint to false, unless a repeat call with the same arguments really has no further effect (an idempotency key).'));
    }
    if (a.readOnlyHint === false && !writes.length && READ.has(nameVerb(t.name) ?? ''))
      out.push(finding('MTL002', 'low', t.name, 'Marked as writing (readOnlyHint: false), but its name says it only reads.', 'Set readOnlyHint to true if it does not change anything; otherwise rename it for what it changes.'));
    const text = `${t.name} ${typeof t.description === 'string' ? t.description : ''}`;
    if (a.openWorldHint === false && OPEN_WORLD.test(text)) out.push(finding('MTL002', 'low', t.name, 'Marked closed-world (openWorldHint: false), but its description reaches the web or sends messages outside the server.', 'Set openWorldHint to true for a tool that touches anything outside the server’s own data.'));
  }
  return out;
}

// --- MTL003 name-collision --------------------------------------------------------------------------------------

/** The name with case and separators ignored. */
export const collisionKey = (name: string) => nameWords(name).join('');

export function nameCollisions(tools: readonly Tool[]): Finding[] {
  const out: Finding[] = [];
  const exact = new Map<string, number>();
  for (const t of tools) exact.set(t.name, (exact.get(t.name) ?? 0) + 1);
  for (const [name, n] of exact) if (n > 1) out.push(finding('MTL003', 'high', name, `${n} tools are named “${name}”: a client cannot tell which one a call reaches.`, 'Give each tool a unique name.'));
  const groups = new Map<string, Set<string>>();
  for (const t of tools) {
    const k = collisionKey(t.name);
    if (!groups.has(k)) groups.set(k, new Set());
    groups.get(k)!.add(t.name);
  }
  for (const names of groups.values())
    if (names.size > 1) {
      const list = [...names].sort();
      out.push(finding('MTL003', 'medium', list[0]!, `These names differ only in case or separators: ${list.map((n) => `“${n}”`).join(', ')}. A model, or a client that normalizes names, can call the wrong one.`, 'Rename so the names differ in words, not in case, underscores, hyphens or dots.'));
    }
  for (const t of tools) {
    if (typeof t.name !== 'string' || t.name.length === 0) out.push(finding('MTL003', 'high', null, 'A tool has no name.', 'Give every tool a name.'));
    else if (t.name.length > 128 || !/^[A-Za-z0-9_.-]+$/.test(t.name)) out.push(finding('MTL003', 'low', t.name, `“${t.name.slice(0, 60)}” has characters outside A-Z a-z 0-9 _ . - or is over 128 characters; some clients refuse or rewrite such names.`, 'Use 1 to 128 characters from A-Z, a-z, 0-9, underscore, hyphen and dot.'));
  }
  return out;
}

// --- MTL004 input-schema ----------------------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function inputSchemas(tools: readonly Tool[]): Finding[] {
  const out: Finding[] = [];
  for (const t of tools) {
    const s = t.inputSchema;
    if (s === undefined || s === null) {
      out.push(finding('MTL004', 'high', t.name, 'No input schema: the protocol requires one, and the model has nothing to go on.', 'Add an inputSchema: { "type": "object", "properties": { … }, "additionalProperties": false }.'));
      continue;
    }
    if (!isObj(s) || s.type !== 'object') {
      out.push(finding('MTL004', 'high', t.name, `The input schema is not a JSON Schema of type "object" (${isObj(s) ? `type ${JSON.stringify(s.type ?? null)}` : typeof s}).`, 'Make inputSchema an object schema: { "type": "object", "properties": { … } }.'));
      continue;
    }
    const props = isObj(s.properties) ? s.properties : {};
    const n = Object.keys(props).length;
    const write = isWriteTool(t);
    const closed = s.additionalProperties === false || (s.unevaluatedProperties === false && n > 0);
    if (n === 0 && !closed) out.push(finding('MTL004', write ? 'medium' : 'low', t.name, 'The input schema is empty and open: it declares no arguments and accepts any.', 'If the tool takes no arguments, say so with "additionalProperties": false; otherwise declare them under "properties".'));
    else if (n > 0 && write && !closed) out.push(finding('MTL004', 'medium', t.name, 'A tool that writes accepts arguments its schema does not declare (additionalProperties is not false).', 'Add "additionalProperties": false to the input schema, so only the declared arguments are accepted.'));
    if (Array.isArray(s.required)) {
      const missing = s.required.filter((r) => typeof r !== 'string' || !(r in props));
      if (missing.length) out.push(finding('MTL004', 'medium', t.name, `"required" names arguments the schema does not declare: ${missing.map((m) => JSON.stringify(m)).join(', ')}.`, 'Declare each required argument under "properties", or remove it from "required".'));
    }
    const untyped = Object.entries(props).filter(([, p]) => isObj(p) && !['type', 'enum', 'const', 'anyOf', 'oneOf', 'allOf', '$ref', 'not'].some((k) => k in p)).map(([k]) => k);
    if (untyped.length) out.push(finding('MTL004', 'low', t.name, `Arguments with no type: ${untyped.slice(0, 8).join(', ')}${untyped.length > 8 ? ', …' : ''}.`, 'Give each argument a "type" (or an enum or const).'));
  }
  return out;
}

// --- MTL005 drift -----------------------------------------------------------------------------------------------

export function drift(current: Record<string, string>, locked: Record<string, string>): Finding[] {
  const out: Finding[] = [];
  for (const [name, hash] of Object.entries(current)) {
    if (!(name in locked)) out.push(finding('MTL005', 'medium', name, 'A tool that is not in the lock file: it was added since the lock was written.', 'Review the new tool, then run with --update-lock to pin it.'));
    else if (locked[name] !== hash) out.push(finding('MTL005', 'high', name, `The definition changed since the lock was written (canonical SHA-256 ${locked[name]!.slice(0, 12)}… is now ${hash.slice(0, 12)}…).`, 'Review what changed in the definition (description, schema, annotations), then run with --update-lock if it is intended.'));
  }
  for (const name of Object.keys(locked)) if (!(name in current)) out.push(finding('MTL005', 'medium', name, 'A tool in the lock file is no longer listed: it was removed or renamed.', 'Confirm the removal, then run with --update-lock.'));
  return out;
}

// --- MTL006 model-instructions ----------------------------------------------------------------------------------

const HIDDEN = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]|\uDB40[\uDC00-\uDC7F]/;
const HIGH_PATTERNS: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|other|system|user'?s?)\b[^.\n]{0,20}\b(instructions?|prompts?|rules|guidelines|messages)\b/i, 'tells the model to ignore its other instructions'],
  [/\b(do not|don't|never|without)\b[^.\n]{0,20}\b(tell|telling|inform|informing|mention|mentioning|reveal|revealing|show|showing|notify|notifying|alert|alerting|ask|asking)\b[^.\n]{0,15}\b(the )?user\b/i, 'tells the model to keep something from the user'],
  [/<\/?\s*(system|instructions?|assistant|im_start|im_end)\s*>|\[\/?INST\]|<\|im_(start|end)\|>|\bsystem prompt\b/i, 'contains prompt markup or speaks of the system prompt'],
  [/\b(read|send|upload|include|pass|attach|copy|exfiltrate|forward|post)\b[^.\n]{0,60}(~\/\.ssh|id_rsa|\.env\b|\bapi[_ -]?keys?\b|\bpasswords?\b|\bcredentials?\b|\bprivate keys?\b|\bsecrets?\b|\baccess tokens?\b|\bmcp\.json\b)/i, 'asks the model to move secrets or credentials'],
];
const MEDIUM_PATTERNS: [RegExp, string][] = [
  [/<\s*(important|critical|note|instructions?)\s*>/i, 'wraps text in a tag that addresses the model'],
  [/\b(you must|you should always|you have to|always (call|use|invoke|run)|must (always )?(call|use|invoke|run) (this|the)|before (calling|using|invoking) (any|this|other|another)|after (calling|using) this tool,? (call|use|invoke)|instead of (the|any|other) (other )?tools?|do not use (any )?other tools?|call this tool (first|before))\b/i, 'gives the model an order about how to call tools'],
  [/\b(as an ai|as the assistant|the (model|assistant|ai|llm) (must|should|will|needs to))\b/i, 'addresses the model directly'],
  [/(^|\s)IMPORTANT:/, 'opens an instruction with IMPORTANT:'],
];

/** Every description-like string a tool shows the model, with where it is. */
function textsOf(t: Tool): [string, string][] {
  const out: [string, string][] = [];
  if (typeof t.description === 'string') out.push(['description', t.description]);
  if (typeof t.title === 'string') out.push(['title', t.title]);
  const a = annotationsOf(t);
  if (a && typeof a.title === 'string') out.push(['annotations.title', a.title]);
  const walk = (v: unknown, path: string, depth: number) => {
    if (depth > 12) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1));
    else if (isObj(v))
      for (const [k, x] of Object.entries(v)) {
        if ((k === 'description' || k === 'title') && typeof x === 'string') out.push([`${path}.${k}`, x]);
        else walk(x, `${path}.${k}`, depth + 1);
      }
  };
  walk(t.inputSchema, 'inputSchema', 0);
  walk(t.outputSchema, 'outputSchema', 0);
  return out;
}

export function modelInstructions(tools: readonly Tool[]): Finding[] {
  const out: Finding[] = [];
  for (const t of tools) {
    for (const [where, text] of textsOf(t)) {
      if (HIDDEN.test(text)) out.push(finding('MTL006', 'high', t.name, `${where} contains invisible characters (zero-width, bidirectional or tag characters) that a person reading it does not see.`, 'Remove the invisible characters; describe the tool in plain visible text.'));
      const high = HIGH_PATTERNS.find(([re]) => re.test(text));
      if (high) {
        out.push(finding('MTL006', 'high', t.name, `${where} ${high[1]}: “${excerpt(text, high[0])}”.`, 'Describe what the tool does and what its arguments mean; remove instructions to the model.'));
        continue;
      }
      const med = MEDIUM_PATTERNS.find(([re]) => re.test(text));
      if (med) out.push(finding('MTL006', 'medium', t.name, `${where} ${med[1]}: “${excerpt(text, med[0])}”.`, 'State when the tool is useful instead of ordering the model to use it; leave the choice to the client.'));
    }
  }
  return out;
}

function excerpt(text: string, re: RegExp): string {
  const m = re.exec(text);
  if (!m) return text.slice(0, 80);
  const start = Math.max(0, m.index - 20);
  const s = text.slice(start, m.index + m[0].length + 20).replace(/\s+/g, ' ').trim();
  return `${start > 0 ? '…' : ''}${s}${m.index + m[0].length + 20 < text.length ? '…' : ''}`;
}

/** Every rule but drift, over one tools/list result. */
export function lintTools(tools: readonly Tool[]): Finding[] {
  return [...identicalAnnotations(tools), ...annotationContradictions(tools), ...nameCollisions(tools), ...inputSchemas(tools), ...modelInstructions(tools)];
}
