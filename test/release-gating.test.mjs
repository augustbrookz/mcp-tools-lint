// Release gating (item 6 of the release-hardening brief): the commit check's judgment, and the release workflow's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { judge } from '../scripts/release-commit-check.mjs';

const pr = { number: 1, mergedAt: '2026-12-14T00:00:00Z', baseRefName: 'main' };
test('a signed commit of a pull request merged into main passes', () => {
  assert.deepEqual(judge({ oid: 'a', signed: true, prs: [pr] }), []);
});
test('no pull request, a pull request into another branch, or no signature fails', () => {
  assert.deepEqual(judge({ oid: 'a', signed: true, prs: [] }), ['reached main without a merged pull request']);
  assert.deepEqual(judge({ oid: 'a', signed: true, prs: [{ ...pr, baseRefName: 'dev' }] }), ['reached main without a merged pull request']);
  assert.deepEqual(judge({ oid: 'a', signed: false, prs: [pr] }), ['not signed']);
});
test('the release workflow runs by hand only, in the npm environment, with no token, and checks commits first', () => {
  const s = readFileSync('.github/workflows/release.yml', 'utf8');
  const on = s.slice(s.search(/^on:/m), s.search(/^permissions:/m));
  assert.doesNotMatch(on, /^\s+(push|release|pull_request):/m);
  assert.match(on, /workflow_dispatch:/);
  assert.match(s, /^\s+environment: npm$/m);
  assert.match(s, /id-token: write/);
  assert.doesNotMatch(s, /NODE_AUTH_TOKEN|NPM_TOKEN/);
  assert.ok(s.indexOf('release-commit-check.mjs') < s.indexOf('npm ci'));
  assert.ok(s.indexOf('release-commit-check.mjs') < s.indexOf('npm publish'));
});
