# mcp-tools-lint

Lint an MCP server's tool definitions before a model sees them. It flags annotations that contradict what a tool
does, names that collide, input schemas that accept anything, definitions that changed since you pinned them, and
description text that gives the model orders.

```sh
npx mcp-tools-lint@0.1.0 https://your-server.example.com/mcp
npx mcp-tools-lint@0.1.0 -- node ./build/server.js
```

Pin the version, as above, and review each new release (its changelog and provenance, see [RELEASING.md](RELEASING.md)) before you upgrade.

**What it does not do.** It reads the tool list your server returns (`tools/list`) and checks the definitions as
written. It never calls a tool, and it does not test how your server behaves against a live system: a tool marked
read-only that writes anyway, or a schema the server does not enforce, will not show up here. Findings are flagged
for a person to review. A run with nothing flagged says only that these checks found nothing.

## What it sends

Two requests, and nothing else: `initialize` (the handshake every MCP server requires, followed by
`notifications/initialized`) and `tools/list` (following its pagination cursor). Any other method is refused inside
the client before it is sent. A server that asks the client for something (sampling, roots) gets an error back.

It takes no credentials of its own. To reach your own server you can pass headers with `--header`, and they go to
that server only. It sends nothing anywhere else: no telemetry, no usage count.

## Install

```sh
npm install --save-dev --save-exact mcp-tools-lint@0.1.0    # or run it with npx, pinned as above
```

Node 18.17 or later. No runtime dependencies.

## Usage

```
mcp-tools-lint [options] <url>                     a remote server (Streamable HTTP, or the older HTTP+SSE)
mcp-tools-lint [options] -- <command> [args...]    a local server started over stdio
mcp-tools-lint [options] --tools-file <file.json>  a saved tools/list result

--json                  print the report as JSON
--header "Name: value"  send a header to a remote server (repeatable), e.g. your own server's token
--lock <file>           the lock file to compare with (default mcp-tools.lock.json)
--update-lock           write the lock file from what the server lists now
--no-lock               do not read or write a lock file
--fail-on <severity>    exit 1 when anything this severe or worse is flagged (high, medium, low; default high)
--ignore <rule>         leave a rule out (repeatable, or comma-separated), e.g. --ignore MTL001
--timeout <ms>          per-request timeout (default 30000)
--verbose               show the local server's stderr
--rules                 list the rules
```

Exit codes: `0` nothing flagged at the `--fail-on` level, `1` something was, `2` the server could not be listed or
the command was wrong.

## Rules

| Rule | Name | Flags | Severity |
| --- | --- | --- | --- |
| MTL001 | identical-annotations | Every tool carries the same annotations: medium when some tools read and some write, low when they all do the same kind of thing. No tool carries any annotations: low. | medium, low |
| MTL002 | annotation-contradiction | `readOnlyHint: true` on a tool whose name or description says it writes; `destructiveHint: false` on one that deletes; read-only and destructive at once; `idempotentHint: true` on one that sends or creates; `openWorldHint: false` on one that reaches the web; `readOnlyHint: false` on a tool whose name only reads. | high, medium, low |
| MTL003 | name-collision | Two tools with the same name; names that differ only in case or separators (`get_user`, `getUser`, `get-user`); names with characters some clients refuse. | high, medium, low |
| MTL004 | input-schema | No input schema, or one that is not an object schema; an empty, open schema; a write tool whose schema accepts undeclared arguments (`additionalProperties` not `false`); `required` names that are not declared; arguments with no type. | high, medium, low |
| MTL005 | drift | A tool whose whole definition no longer matches the hash in the lock file; a tool added or removed since the lock was written. | high, medium |
| MTL006 | model-instructions | Text in a description, title or argument description aimed at the model: telling it to ignore other instructions, to keep something from the user, or to move secrets; prompt markup; invisible characters; `<IMPORTANT>` tags; orders such as "always call this tool first". | high, medium |

Each finding carries its rule id, a severity, what was flagged, and a one-line fix.

How the verb of a tool is read: the first word of its name that is a known verb and not also a common noun (so
`get_order` reads, `order_create` writes), and the verb its description opens with. The word lists are in
[`src/rules.ts`](src/rules.ts).

### Drift and the lock file

```sh
mcp-tools-lint --update-lock https://your-server.example.com/mcp   # writes mcp-tools.lock.json
mcp-tools-lint https://your-server.example.com/mcp                 # compares with it
```

The lock file holds the SHA-256 of each tool's whole definition (name, description, schemas, annotations) in its
RFC 8785 canonical form, so key order and whitespace do not change the hash. Commit it, and a changed description or
schema shows up as a high finding until someone reviews it and updates the lock.

## In CI (GitHub Actions)

```yaml
# .github/workflows/mcp-tools-lint.yml
name: mcp-tools-lint
on: [pull_request]
jobs:
  lint-tools:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci && npm run build
      # A local server over stdio; exits 1 on any high finding, including drift from the committed lock file.
      - run: npx mcp-tools-lint@0.1.0 -- node ./build/server.js
      # Or a deployed server, with your own token from the repository's secrets:
      # - run: npx mcp-tools-lint@0.1.0 --header "Authorization: Bearer ${{ secrets.MCP_TOKEN }}" https://staging.example.com/mcp
```

The same file is in [`examples/github-action.yml`](examples/github-action.yml).

## Real output from three public servers

Run on 2026-12-14 with `--no-lock`, as each server answered then. These are flags for the servers' authors to
weigh, not verdicts on the servers.

**DeepWiki** (`https://mcp.deepwiki.com/mcp`), exit 0:

```
mcp-tools-lint 0.1.0  DeepWiki 4.0.2  (3 tools)

  (all tools)
    low     MTL001 identical-annotations
            None of the 3 tools carries annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint).
            fix: Add annotations to each tool that say what it does: readOnlyHint for reads, destructiveHint for deletes.

  0 high, 0 medium, 1 low, 0 info flagged.  Lock: not used.
```

**Cloudflare documentation** (`https://docs.mcp.cloudflare.com/mcp`), exit 0:

```
mcp-tools-lint 0.1.0  docs-ai-search 0.5.0  (2 tools)

  (all tools)
    low     MTL001 identical-annotations
            All 2 tools carry the same annotations ({"readOnlyHint":true}). That can be right when every tool does the same kind of thing; check it was not copied as a default.
            fix: Confirm each tool’s hints match what it does; set them per tool where they differ.

  migrate_pages_to_workers_guide
    low     MTL004 input-schema
            The input schema is empty and open: it declares no arguments and accepts any.
            fix: If the tool takes no arguments, say so with "additionalProperties": false; otherwise declare them under "properties".

  0 high, 0 medium, 2 low, 0 info flagged.  Lock: not used.
```

**GitMCP** for the MCP TypeScript SDK (`https://gitmcp.io/modelcontextprotocol/typescript-sdk`), exit 0:

```
mcp-tools-lint 0.1.0  GitMCP 1.1.0  (4 tools)

  fetch_typescript_sdk_docs
    medium  MTL006 model-instructions
            description gives the model an order about how to call tools: “…general questions. Always call this tool first if…”.
            fix: State when the tool is useful instead of ordering the model to use it; leave the choice to the client.
    low     MTL004 input-schema
            The input schema is empty and open: it declares no arguments and accepts any.
            fix: If the tool takes no arguments, say so with "additionalProperties": false; otherwise declare them under "properties".

  0 high, 1 medium, 1 low, 0 info flagged.  Lock: not used.
```

Each report ends with the same line, left out above: "Static checks of the tool definitions the server lists
(tools/list). No tool was called, and nothing here tests how the server behaves. A finding is flagged for a person to
review; no finding is not an endorsement."

## Programmatic use

```js
import { lint, listHttp } from 'mcp-tools-lint';

const { tools, server } = await listHttp('https://your-server.example.com/mcp', { timeoutMs: 30000, headers: {} });
const report = lint(tools, { source: 'your-server', server, lock: null });
console.log(report.counts, report.findings);
```

## Development

```sh
npm install
npm test    # builds, then runs the rule fixtures (a passing and a failing set for each rule) and the CLI tests
```

## License

MIT
