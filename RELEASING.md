# Releasing mcp-tools-lint

## Who can publish

The repository's owner is the one publisher of `mcp-tools-lint` on npm. Releases are published by
`.github/workflows/release.yml`, which runs only when the owner publishes a GitHub release (tag `v<version>`, equal to
`package.json`'s version) or starts it by hand. Nothing publishes on a push or a pull request. **Version 0.1.0 is not
published yet;** the owner runs the first publish.

## Two-factor authentication is required

- **GitHub:** two-factor authentication is required for every account with write access to this repository. Release
  tags and the `npm` environment are the owner's to create.
- **npm:** two-factor authentication is required on the publishing account, for sign-in and for publishing. The
  workflow's `NPM_TOKEN` is a granular token limited to publishing this one package; with npm's trusted publishing set up
  for this repository, no token is stored at all.

## How to verify a release

Every version published by the workflow carries **npm provenance**: a signed statement, recorded in the public
transparency log, of the repository, workflow file and commit that built it.

```sh
npm view mcp-tools-lint@0.1.0 dist.attestations     # lists the provenance attestation
npm install --save-exact mcp-tools-lint@0.1.0 && npm audit signatures   # verifies registry signatures and provenance
```

On npmjs.com, the version page shows **Provenance**, linking the commit and the workflow run. Check that both are:

- **Repository:** `github.com/augustbrookz/mcp-tools-lint`.
- **Workflow:** `.github/workflows/release.yml`.
- **Commit:** on `main`, at the tag `v<version>`.

The package has no runtime dependencies, so the tarball is the whole of what runs. Compare `npm pack
mcp-tools-lint@<version> --dry-run` with the tagged source if you want to read it before running it.

## If a release looks wrong

A version with no provenance, provenance that names another repository or workflow, a version that is not in this
repository's tags, or behavior the changelog does not explain:

1. **Do not upgrade.** Stay on, or go back to, the last version you checked. A pinned version makes that one line.
2. **Do not run it** against a server that holds real data or real credentials.
3. **Report it:** a private security advisory on this repository (Security → Report a vulnerability). Say which
   version and what you saw.
4. The owner deprecates a bad version on npm (`npm deprecate`), publishes a fixed one, and notes it in the release.
