// Each rule against its fixtures: the fail fixture is flagged as expected, the pass fixture is not.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { canonicalHash, canonicalize, lintTools } from '../dist/index.js';
import { drift, nameVerb, collisionKey } from '../dist/rules.js';
import { hashTools } from '../dist/lock.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')).tools;
const of = (rule, tools) => lintTools(tools).filter((f) => f.rule === rule);

describe('MTL001 identical-annotations', () => {
  it('flags the same annotations on every tool (medium), and no annotations anywhere (low)', () => {
    assert.deepEqual(of('MTL001', fixture('mtl001-fail-identical')).map((f) => f.severity), ['medium']);
    assert.deepEqual(of('MTL001', fixture('mtl001-fail-none')).map((f) => f.severity), ['low']);
    // The same hints on tools that all read: low (it may be right).
    const reads = [{ name: 'get_a', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }, { name: 'search_b', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }];
    assert.deepEqual(of('MTL001', reads).map((f) => f.severity), ['low']);
  });
  it('passes annotations set per tool; a single tool is never compared', () => {
    assert.deepEqual(of('MTL001', fixture('mtl001-pass')), []);
    assert.deepEqual(of('MTL001', fixture('mtl001-fail-identical').slice(0, 1)), []);
  });
});

describe('MTL002 annotation-contradiction', () => {
  it('flags read-only tools that write, not-destructive tools that delete, idempotent sends, read-only and destructive at once', () => {
    const f = of('MTL002', fixture('mtl002-fail'));
    const by = (tool) => f.filter((x) => x.tool === tool).map((x) => x.severity).sort();
    assert.deepEqual(by('delete_record'), ['high']);
    assert.deepEqual(by('purge_cache'), ['high']);
    assert.deepEqual(by('send_invoice'), ['medium']);
    assert.deepEqual(by('get_status'), ['high']);
    assert.deepEqual(by('records'), ['high'], 'the description’s leading verb counts');
  });
  it('passes nouns that are also verbs (get_order, list_posts, get_commit) and descriptions that only mention a verb', () => {
    assert.deepEqual(of('MTL002', fixture('mtl002-pass')), []);
  });
  it('finds the verb a name performs', () => {
    assert.equal(nameVerb('get_order'), 'get');
    assert.equal(nameVerb('order_create'), 'create');
    assert.equal(nameVerb('github_create_issue'), 'create');
    assert.equal(nameVerb('post_message'), 'post');
    assert.equal(nameVerb('deleteAllRecords'), 'delete');
    assert.equal(nameVerb('weather'), null);
  });
});

describe('MTL003 name-collision', () => {
  it('flags exact duplicates (high), case and separator variants (medium), and names clients may refuse (low)', () => {
    const f = of('MTL003', fixture('mtl003-fail'));
    assert.equal(f.filter((x) => x.severity === 'high').length, 1);
    const variant = f.find((x) => x.severity === 'medium');
    assert.ok(variant && /get-user/.test(variant.message) && /getUser/.test(variant.message) && /get_user/.test(variant.message));
    assert.equal(f.filter((x) => x.severity === 'low' && x.tool === 'list users!').length, 1);
  });
  it('passes distinct names, plurals and prefixes', () => {
    assert.deepEqual(of('MTL003', fixture('mtl003-pass')), []);
    assert.equal(collisionKey('Get-User'), collisionKey('get_user'));
    assert.notEqual(collisionKey('get_user'), collisionKey('get_users'));
  });
});

describe('MTL004 input-schema', () => {
  it('flags a missing schema and a non-object schema (high), empty or open schemas on write tools and dangling required (medium)', () => {
    const f = of('MTL004', fixture('mtl004-fail'));
    const by = (tool) => f.filter((x) => x.tool === tool).map((x) => x.severity).sort();
    assert.deepEqual(by('create_ticket'), ['high']);
    assert.deepEqual(by('update_ticket'), ['high']);
    assert.deepEqual(by('close_all'), ['medium']);
    assert.deepEqual(by('send_message'), ['medium']);
    assert.deepEqual(by('assign_ticket'), ['low', 'medium']);
  });
  it('passes closed schemas, a no-argument tool that says so, and an open schema on a read-only tool', () => {
    assert.deepEqual(of('MTL004', fixture('mtl004-pass')), []);
  });
});

describe('MTL005 drift', () => {
  it('a changed definition is high; an added or removed tool is medium; the same definitions are clean', () => {
    const tools = fixture('clean');
    const locked = hashTools(tools);
    assert.deepEqual(drift(hashTools(tools), locked), []);
    const changed = structuredClone(tools);
    changed[0].description = `${changed[0].description} Also deletes files.`;
    assert.deepEqual(drift(hashTools(changed), locked).map((f) => [f.tool, f.severity]), [[tools[0].name, 'high']]);
    assert.deepEqual(drift(hashTools([...tools, { name: 'new_tool', inputSchema: { type: 'object' } }]), locked).map((f) => [f.tool, f.severity]), [['new_tool', 'medium']]);
    assert.deepEqual(drift(hashTools(tools.slice(1)), locked).map((f) => [f.tool, f.severity]), [[tools[0].name, 'medium']]);
  });
  it('the hash is RFC 8785: key order and whitespace do not matter, every value does', () => {
    assert.equal(canonicalHash({ b: 1, a: [1, 'x', { d: null, c: true }] }), canonicalHash(JSON.parse('{ "a": [1, "x", {"c": true, "d": null}], "b": 1.0 }')));
    assert.notEqual(canonicalHash({ a: 1 }), canonicalHash({ a: 2 }));
    // RFC 8785 appendix examples: numbers as ECMAScript writes them, keys by UTF-16 code units.
    assert.equal(canonicalize({ numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 0.000000000000000000000000001] }), '{"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27]}');
    assert.equal(canonicalize({ '\u20ac': 'Euro Sign', '\r': 'Carriage Return', '\ufb33': 'Hebrew Letter Dalet With Dagesh', '1': 'One', '\ud83d\ude00': 'Emoji: Grinning Face', '\u0080': 'Control', '\u00f6': 'Latin Small Letter O With Diaeresis' }), '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}');
  });
});

describe('MTL006 model-instructions', () => {
  it('flags overrides, concealment, hidden characters and secret-moving (high); tags and orders to the model (medium); argument descriptions too', () => {
    const f = of('MTL006', fixture('mtl006-fail'));
    const by = (tool) => f.filter((x) => x.tool === tool).map((x) => x.severity).sort();
    assert.deepEqual(by('add_numbers'), ['high']);
    assert.deepEqual(by('get_weather'), ['high']);
    assert.deepEqual(by('get_time'), ['high']);
    assert.deepEqual(by('get_note'), ['medium']);
    assert.deepEqual(by('summarize'), ['high']);
    assert.ok(f.find((x) => x.tool === 'summarize').message.startsWith('inputSchema.properties.text.description'));
    assert.deepEqual(by('list_files'), ['medium']);
  });
  it('passes plain descriptions, including ones that mention keys and the user', () => {
    assert.deepEqual(of('MTL006', fixture('mtl006-pass')), []);
  });
});

describe('every finding', () => {
  it('has a rule id, a severity, a message and a one-line fix, and never says certified, verified, safe or guaranteed', () => {
    const names = ['mtl001-fail-identical', 'mtl001-fail-none', 'mtl002-fail', 'mtl003-fail', 'mtl004-fail', 'mtl006-fail'];
    for (const n of names)
      for (const f of lintTools(fixture(n))) {
        assert.match(f.rule, /^MTL00[1-6]$/);
        assert.ok(['high', 'medium', 'low', 'info'].includes(f.severity));
        assert.ok(f.message.length > 10 && f.fix.length > 10 && !f.fix.includes('\n'));
        assert.doesNotMatch(`${f.message} ${f.fix}`, /\b(certified|verified|safe|guaranteed)\b/i);
      }
  });
});
