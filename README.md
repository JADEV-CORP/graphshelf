# graphshelf

Ask your coding agent about any Git repository you can access. No clone to manage, no server, no cloud account.

> How does `hashicorp/consul` apply a KV write once raft commits it?

The agent gets the real source with line numbers, the call paths, and what depends on them. It works for a dependency, another team's service, or a private repository, because it fetches with your own Git sign-in.

## Install

**Claude Code**

```bash
claude plugin marketplace add JADEV-CORP/graphshelf
claude plugin install graphshelf@graphshelf
```

**Codex**

```bash
codex plugin marketplace add JADEV-CORP/graphshelf
codex plugin add graphshelf@graphshelf
```

**Any other MCP client** (Cursor, VS Code, Gemini CLI, Windsurf and others)

```json
{ "mcpServers": { "graphshelf": { "command": "npx", "args": ["-y", "graphshelf", "serve"] } } }
```

**Terminal**

```bash
npx -y graphshelf ask expressjs/express "createApplication"
```

Works on macOS, Windows and Linux. You need Node.js 22.18 or later and Git (on Windows, [Git for Windows](https://git-scm.com/download/win)). If a client on Windows cannot start `npx`, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "graphshelf", "serve"]`.

For private GitHub repositories, sign in once with `gh auth login`, or use any Git credential helper.

## How it works

1. The first question about a repository fetches one commit, without history, and builds a code graph of it on your machine.
2. The graph stays on a shelf in `~/.cache/graphshelf`. Later questions take about a second or less.
3. After 10 minutes, the next question checks for new commits and updates only what changed.
4. When the shelf passes 5 GB, the repositories unused for longest are dropped.

| Repository | Files indexed | Fetch and index, once | Next questions |
|---|---:|---:|---:|
| expressjs/express | 149 | 3 s | 0.2 s |
| hashicorp/consul | 3,874 | 42 s | 0.6 s |

Measured once on an Apple silicon laptop. Fetch time depends on your connection.

## What it saves

Time, not tokens. We gave the same agent two questions, three runs each, with graphshelf and with only `gh`, `git clone` and `grep`. The answers held the same key facts both ways.

| Question | With graphshelf | Without |
|---|---:|---:|
| Trace a KV write through hashicorp/consul | 24 s, $0.29 | 74 s, $0.18 |
| Router creation in Express 4.21.0 | 7 s, $0.08 | 35 s, $0.06 |

Averages, Claude Sonnet 5.6, December 2026. Both repositories were already on the shelf. The first question also pays for the fetch, which on a repository the size of Consul uses up most of the gain. The agent without graphshelf had a few shell commands refused by its permissions, which cost it some time. Two questions are a check, not a benchmark.

## Tools

| Tool | What it does |
|---|---|
| `ask_repo` | Source, call paths and dependents for the symbols you name. `ref` picks a branch, tag or commit |
| `find_symbol` | Finds symbols by name in one repository, or in every one on the shelf |
| `list_shelf` | Shows what is on the shelf |

The same is available in a terminal: `graphshelf ask`, `add`, `find`, `list` and `remove`.

**Name the symbols.** The graph is searched by name, not by meaning. In a large repository "how does replication work" finds little, while `applyKVSOperation KVSSet` lands on the right files. The bundled skill teaches agents to call `find_symbol` first.

## Compared with SpannerCG

[SpannerCG](https://github.com/cloudspannerecosystem/spannercg), by Google, serves a team's code graphs from a Cloud Spanner instance. Both projects build on [CodeGraph](https://github.com/colbymchenry/codegraph).

| | graphshelf | SpannerCG |
|---|---|---|
| Runs on | Each developer's machine | A Spanner Enterprise instance, or Spanner Omni in Docker on one machine |
| Setup per repository | None | A platform team indexes and syncs it |
| Who can read a repository | Whoever can read it in Git | Whoever has the reader role on the instance |
| First question | Waits for the fetch and index | Answered at once if the repository was indexed |
| References | Resolved from the syntax tree | Compiler-exact if CI supplies SCIP files |

Choose SpannerCG when repositories are too large to index on a laptop, or when you need compiler-exact references. Choose graphshelf when you want an answer now.

To work on the repository you have open, use CodeGraph itself. graphshelf is for all the others.

## Security

Repositories are untrusted input.

- No code from a repository is run: no hooks, no submodules, no package install, no build.
- Links in a repository are written as plain text, so they cannot reach files on your machine.
- An index committed inside a repository is never opened.
- Only GitHub, GitLab, Bitbucket, Codeberg and Azure DevOps are allowed. Add your own with `GRAPHSHELF_HOSTS`.
- Answers are fenced and marked as data. This lowers the risk of prompt injection, it does not remove it.
- There is no telemetry, and CodeGraph's is switched off. Quoted source goes to the model your agent uses, like any file it reads.

The shelf holds readable copies of the repositories you asked about, private ones included. `graphshelf remove owner/name` deletes one.

## Settings

| Variable | Default | |
|---|---|---|
| `GRAPHSHELF_MAX_GB` | `5` | Disk budget |
| `GRAPHSHELF_HOSTS` | | Extra Git hosts, comma separated |
| `GRAPHSHELF_HOME` | `~/.cache/graphshelf` | Where the shelf lives |

## Limits

- The first install downloads CodeGraph's engine, which takes about 300 MB on disk.
- The first question on a very large repository can take minutes. The agent is told to ask again meanwhile.
- On Windows, a repository that contains file names Windows does not allow, such as `aux.c`, cannot be fetched.
- One commit is kept per repository and ref, without history: no blame and no log.

## License

MIT. The code graph engine is CodeGraph by Colby Mchenry, also MIT. This project is not affiliated with Google or CodeGraph.
