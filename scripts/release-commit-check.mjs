#!/usr/bin/env node
/**
 * Release gate (owner's release-hardening brief of 2026-12-14, item 6c): fail a release if any commit in it reached
 * `main` without a pull request, or is not signed.
 *
 *   node scripts/release-commit-check.mjs --to <tag or sha> [--since <tag or sha>]
 *
 * The commits checked are `git rev-list <since>..<to>`. --since defaults to the newest `v*` tag before <to>; with no
 * earlier release tag it must be given (the first release names where its checks start).
 *
 * For each commit, from GitHub (GraphQL, 100 commits a request; GITHUB_TOKEN or GH_TOKEN, GITHUB_REPOSITORY=owner/name):
 *   - a pull request that was MERGED into `main` must be associated with it (a merge commit GitHub made counts as part
 *     of its pull request);
 *   - its signature must be valid as GitHub verifies it (signature.isValid).
 * It prints every failing commit with its reasons and exits 1; it exits 0 only when every commit passes.
 * No dependencies: Node 18 or later.
 */
import { execFileSync } from 'node:child_process';

/** What is wrong with one commit, or []. Pure (tests/repo/release-commit-check.test.ts). */
export function judge(c) {
  const problems = [];
  const merged = (c.prs ?? []).filter((p) => p.mergedAt && p.baseRefName === 'main');
  if (!merged.length) problems.push('reached main without a merged pull request');
  if (!c.signed) problems.push(c.signatureState ? `not signed with a valid signature (${c.signatureState})` : 'not signed');
  return problems;
}

const QUERY = `query($owner: String!, $name: String!, $to: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    object(expression: $to) {
      ... on Commit {
        history(first: 100, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            oid
            signature { isValid state }
            associatedPullRequests(first: 5) { nodes { number mergedAt baseRefName } }
          }
        }
      }
    }
  }
}`;

async function graphql(token, variables) {
  const res = await fetch('https://api.github.com/graphql', { method: 'POST', headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ query: QUERY, variables }) });
  const body = await res.json();
  if (!res.ok || body.errors) throw new Error(`GitHub GraphQL: ${res.status} ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  return body.data.repository.object.history;
}

async function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const to = arg('to');
  if (!to) throw new Error('--to <tag or sha> is required');
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
  let since = arg('since');
  if (!since) {
    try {
      since = git('describe', '--tags', '--abbrev=0', '--match', 'v*', `${to}^`);
    } catch {
      throw new Error('no earlier release tag: pass --since <tag or sha> to say where this release starts');
    }
  }
  const wanted = new Set(git('rev-list', `${since}..${to}`).split('\n').filter(Boolean));
  console.log(`release ${to}: ${wanted.size} commit(s) after ${since}`);
  if (!wanted.size) return 0;
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const [owner, name] = (process.env.GITHUB_REPOSITORY ?? '').split('/');
  if (!token || !owner || !name) throw new Error('GITHUB_TOKEN (or GH_TOKEN) and GITHUB_REPOSITORY=owner/name are required');
  const found = new Map();
  let after = null;
  while (found.size < wanted.size) {
    const h = await graphql(token, { owner, name, to: git('rev-parse', `${to}^{commit}`), after });
    for (const n of h.nodes) if (wanted.has(n.oid)) found.set(n.oid, { oid: n.oid, signed: !!n.signature?.isValid, signatureState: n.signature?.state ?? null, prs: n.associatedPullRequests.nodes });
    if (!h.pageInfo.hasNextPage) break;
    after = h.pageInfo.endCursor;
  }
  let failed = 0;
  for (const oid of wanted) {
    const c = found.get(oid);
    const problems = c ? judge(c) : ['not found on GitHub'];
    if (problems.length) {
      failed++;
      console.log(`FAIL ${oid.slice(0, 12)}: ${problems.join('; ')}`);
    }
  }
  console.log(failed ? `${failed} of ${wanted.size} commit(s) fail: this release is refused.` : `All ${wanted.size} commit(s) reached main through a pull request and are signed.`);
  return failed ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`release-commit-check: ${e.message}`);
      process.exit(1);
    },
  );
}
