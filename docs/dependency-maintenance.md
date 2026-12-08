# Dependency maintenance

The portable HTML has no runtime packages. The dependency lock is for the optional local HTTP/MCP companion and browser tests. Action releases use full commit SHA pins.

## December 2026 refresh

| Dependency | Previous | Updated |
| --- | --- | --- |
| Playwright test runner, library, and core | 1.65.1 | 1.65.2 |
| @hono/node-server | 2.1.8 | 2.1.11 |
| hono | 4.13.18 | 5.0.0 |
| eventsource | 5.1.5 | 5.1.7 |
| jose | 6.2.17 | 6.3.1 |
| pkce-challenge | 6.0.0 | 6.0.1 |
| actions/setup-node | v7.1.0 | v7.2.0 |

The npm lockfile retains 14 packages. The latest upstream MCP client 2.4.0 stays in its reviewed local repack, which removes legacy spawn dependencies and preserves the SSE cursor fix. The remaining npm and GitHub Actions versions were already current when checked on 2026-12-08.

### Hono 5 compatibility

The SDK adapter `@modelcontextprotocol/node@2.1.2` declares Hono `^4.11.4`, while the installed `@hono/node-server` accepts Hono 5. Keep the exact Hono 5.0.0 override scoped to that SDK adapter version. This is a locally verified compatibility choice, not a claim of upstream SDK support. Hono 5 is ESM-only, removes legacy runtime adapters, and works with the project's Node 24-or-later requirement. Remove the override when a tested SDK release declares Hono 5 support.

The original lock, the newest compatible-range tree (Hono 4.13.24), and the latest-stable tree (Hono 5.0.0) each passed the same 117 Windows HTTP/MCP tests after updating the assertions for each tree's exact pins. The suites include Streamable HTTP, stdio, auth and origin checks, file-safety boundaries, ESM/CJS transports, and byte-preserving export. All three installs used disabled lifecycle scripts, verified the same 102 SDK files, and reported zero findings in the npm audit. The in-range Hono 4.13.24 tree is the tested rollback if a regression is found.

The candidate lock SHA-256 is `f3663a1d7d23948a84e6540729d978ccacfa1e5796086bd2ed0f7568199f6fc3`. Hosted Windows/Linux checks on Node 24 and 26 provide separate evidence.

Primary releases: [Hono 5.0.0](https://github.com/honojs/hono/releases/tag/v5.0.0), [Node server 2.1.11](https://github.com/honojs/node-server/releases/tag/v2.1.11), [EventSource 5.1.7](https://github.com/EventSource/eventsource/releases/tag/v5.1.7), and [setup-node v7.2.0](https://github.com/actions/setup-node/releases/tag/v7.2.0).
