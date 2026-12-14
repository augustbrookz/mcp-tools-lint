# Releasing mcp-tools-lint

## Who can publish

The repository's owner is the one publisher of `mcp-tools-lint` on npm. **Version 0.1.0 is not published yet;** the
owner runs the first publish.

After that, a version is published only by `.github/workflows/release.yml`, and only like this:

1. **Tag.** The owner pushes a tag `v<version>` (equal to `package.json`'s version) on a commit already on `main`. A tag
   alone publishes nothing.
2. **Start.** The owner starts the workflow by hand (Actions → release → Run workflow) and gives the tag.
3. **Check.** The workflow refuses the release if the tag is not on `main`, or if any commit since the previous release
   reached `main` without a merged pull request or is not signed (`scripts/release-commit-check.mjs`).
4. **Approve.** The publish job runs in the GitHub environment `npm`; it waits until the environment's required reviewer
   approves that run.
5. **Publish.** It publishes through **npm trusted publishing**, which is bound to this repository, this workflow file
   and the environment `npm`. No npm token is stored. A publish from any other workflow, environment or machine is
   refused once the package disallows tokens.

## Two-factor authentication is required

- **GitHub:** two-factor authentication on every account with write access to this repository.
- **npm:** two-factor authentication on the publishing account, for sign-in and for writes.

## Settings the owner sets by hand

None of these is set by the files in this repository, and none is confirmed as set.

| Setting | Where |
|---|---|
| Pull request and passing checks before merging into `main`; signed commits; no force-push; no deletion | Repository → **Settings → Rules → Rulesets → New ruleset → New branch ruleset**. Target: Default branch. Turn on Restrict deletions, Require signed commits, Require a pull request before merging, Require status checks to pass (add `test (24)`), Block force pushes. |
| Tags `v*` created, moved or deleted by the owner only | **Settings → Rules → Rulesets → New ruleset → New tag ruleset**. Target: Include by pattern `v*`. Turn on Restrict creations, Restrict updates, Restrict deletions. Bypass list: Repository admin. |
| Commit signing for the owner's own commits | GitHub → your avatar → **Settings → SSH and GPG keys → New SSH key**, Key type **Signing Key**. Then locally: `git config --global gpg.format ssh`, `git config --global user.signingkey <path to the .pub>`, `git config --global commit.gpgsign true`. |
| Reviewer for every publish | **Settings → Environments → New environment** `npm` → **Required reviewers**: the owner. **Deployment branches and tags → Selected branches and tags → Add rule**: tag `v*`. |
| Two-factor on GitHub | GitHub → your avatar → **Settings → Password and authentication → Two-factor authentication**. |
| Trusted publisher bound to the environment | npmjs.com → the package `mcp-tools-lint` → **Settings → Trusted Publisher → GitHub Actions**: Organization or user `augustbrookz`, Repository `mcp-tools-lint`, Workflow filename `release.yml`, Environment name `npm`. This is possible only after the package exists, so it follows the first publish. |
| No publishing with tokens | npmjs.com → the package → **Settings → Publishing access → Require two-factor authentication and disallow tokens**. |
| Two-factor on npm | npmjs.com → your avatar → **Account → Two-Factor Authentication → Authorization and writes**. |

Until the ruleset and signing are in place, the commit check refuses every release: as of 2026-12-14, the feature
commit `b71b826` is unsigned, and the first commit was pushed straight to `main`.

## How to verify a release

Every version published by the workflow carries **npm provenance**: a signed statement, in the public transparency log,
of the repository, workflow file and commit that built it.

```sh
npm view mcp-tools-lint@0.1.0 dist.attestations     # lists the provenance attestation
npm install --save-exact mcp-tools-lint@0.1.0 && npm audit signatures   # verifies registry signatures and provenance
```

On npmjs.com, the version page shows **Provenance**, linking the commit and the workflow run. Check that the repository
is `github.com/augustbrookz/mcp-tools-lint`, the workflow is `.github/workflows/release.yml`, and the commit is on
`main`, at the tag `v<version>`.

The package has no runtime dependencies, and the repository holds no binaries or executables: the published tarball is
built from the TypeScript source by the workflow. `npm pack mcp-tools-lint@<version> --dry-run` lists what it contains.

## If a release looks wrong

A version with no provenance, provenance that names another repository, workflow or environment, a version with no tag
here, or behavior the release notes do not explain:

1. **Do not upgrade.** Stay on, or go back to, the last version you checked. A pinned version makes that one line.
2. **Do not run it** against a server that holds real data or real credentials.
3. **Report it:** a private security advisory on this repository (Security → Report a vulnerability). Say which version
   and what you saw.
4. The owner deprecates a bad version on npm (`npm deprecate`), publishes a fixed one, and says so in the release.
