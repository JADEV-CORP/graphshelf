# Working on graphshelf

graphshelf is an MCP server and CLI that answers questions about Git repositories that are not open in the workspace. This file is for people and agents who change its code. To use the tool, read [README.md](README.md).

## Commands

```bash
npm ci
npm run typecheck
npm test          # local Git repositories only, no network
npm run build     # writes dist/
node dist/cli.js ask expressjs/express createApplication
```

Node.js 22.18 or later runs the TypeScript sources directly, so tests need no build.

## Where things are

| File | Role |
|---|---|
| `src/repo.ts` | Parses and validates repository names, refs and hosts |
| `src/git.ts` | Every git call, with the safety flags |
| `src/run.ts` | Starts child processes without a shell, stops them on timeout |
| `src/engine.ts` | Calls the CodeGraph engine |
| `src/shelf.ts` | The shelf: locks, freshness, repair, disk budget |
| `src/answers.ts` | Turns questions into fenced answers |
| `src/server.ts`, `src/cli.ts` | The two entry points |
| `plugin/` | Plugin for Claude Code, Codex and the Copilot CLI, with the skill |

## Rules

- A repository is untrusted. Never run its code, follow its links, open an index it ships or start a shell with its names.
- Repository text returned to an agent always goes through `fence` in `src/answers.ts`.
- Everything must work on macOS, Windows and Linux. CI runs all three.
- Keep the dependency list short. Three today.
- Logs go to stderr. In `serve`, stdout belongs to the MCP protocol.
- A change in behaviour comes with a test that fails without it.

## Release

Set the version in `package.json` and in the plugin files (`test/plugin.test.ts` checks they agree), merge to `main`, then push a `v*` tag.
