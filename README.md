# graphshelf

[![npm](https://img.shields.io/npm/v/graphshelf)](https://www.npmjs.com/package/graphshelf) [![CI](https://github.com/JADEV-CORP/graphshelf/actions/workflows/ci.yml/badge.svg)](https://github.com/JADEV-CORP/graphshelf/actions/workflows/ci.yml) [![license](https://img.shields.io/npm/l/graphshelf)](https://github.com/JADEV-CORP/graphshelf/blob/main/LICENSE) [![Node.js](https://img.shields.io/node/v/graphshelf)](https://nodejs.org)

**Let your coding agent read any Git repository you can access, at any version.**

graphshelf is an MCP server and a command line tool. Your agent asks about a dependency, another team's service or a private repository. graphshelf fetches it with your own Git sign-in, builds a code graph on your machine, and returns the real source with line numbers, the call paths and what depends on them. There is no server to host and no account to create.

Works with Claude Code, Codex, GitHub Copilot, Cursor and any other MCP client, on macOS, Windows and Linux.

![Your agent asks graphshelf, which fetches one commit from the Git host, indexes it on your machine and answers from the shelf](https://raw.githubusercontent.com/JADEV-CORP/graphshelf/main/docs/how-it-works.svg)

## Try it in one minute

```bash
npx -y graphshelf ask expressjs/express "createETagGenerator compileETag" --ref v5.3.0
```

The answer starts with what depends on the code, then quotes the source:

```text
expressjs/express at cf6722bf89a8 (v5.3.0)

Blast radius
- compileETag (lib/utils.js:130): 2 callers in lib/application.js; tests: test/utils.js
- createETagGenerator (lib/utils.js:249): 1 caller in lib/utils.js
...
```

You need Node.js 22.18 or later and Git. The first run downloads the index engine, about 300 MB on disk.

## Install

### Claude Code

```bash
claude plugin marketplace add JADEV-CORP/graphshelf
claude plugin install graphshelf@graphshelf
```

### Codex

```bash
codex plugin marketplace add JADEV-CORP/graphshelf
codex plugin add graphshelf@graphshelf
```

### GitHub Copilot

In the Copilot CLI:

```bash
copilot plugin marketplace add JADEV-CORP/graphshelf
copilot plugin install graphshelf@graphshelf
```

In VS Code:

```bash
code --add-mcp '{"name":"graphshelf","command":"npx","args":["-y","graphshelf","serve"]}'
```

### Cursor, Gemini CLI, Windsurf and other MCP clients

```json
{
  "mcpServers": {
    "graphshelf": { "command": "npx", "args": ["-y", "graphshelf", "serve"] }
  }
}
```

If a client on Windows cannot start `npx`, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "graphshelf", "serve"]`.

### Tell your agent to use it

In our first try Claude Code picked graphshelf by itself, while Codex and Copilot went to the shell. All three use it when you name it. To avoid naming it each time, add this line to `AGENTS.md`, `CLAUDE.md` or `.github/copilot-instructions.md`:

```text
For code in a repository that is not open here, use the graphshelf tools before git clone, gh or web search.
```

### Private repositories

graphshelf uses the Git access you already have. On GitHub, `gh auth login` once is enough. Any Git credential helper works too.

## What to ask

- "Our build broke after the axum upgrade. In `tokio-rs/axum` at `axum-v0.8.9`, how is the `Allow` header of a 405 built?"
- "Which functions in `acme/billing-service` call `writeLedgerEntry`?"
- "This stack trace ends in `gin-gonic/gin`. Read `handleHTTPRequest` at the version in our `go.mod`."

**Name the symbols.** The graph is searched by name, not by meaning. In a large repository "how does replication work" finds little, while `applyKVSOperation KVSSet` lands on the right files. When you do not know the names, `find_symbol` finds them. The bundled skill teaches this to your agent.

## Tools

| Tool | Input | Returns |
|---|---|---|
| `ask_repo` | `repo`, `question`, optional `ref` (branch, tag or commit) and `maxFiles` | Source with line numbers, call paths and dependents for the symbols you name |
| `find_symbol` | `name`, optional `repo` and `ref` | Matching functions, classes and types, in one repository or in every one on the shelf |
| `list_shelf` | nothing | The repositories that answer at once |

All three only read. In a terminal, the same features are `graphshelf ask`, `find`, `list`, plus `add` to index ahead of time and `remove`.

## How it works

1. The first question about a repository fetches one commit, without history, and builds its code graph on your machine.
2. The graph stays on a shelf in `~/.cache/graphshelf`. Later questions take about a second or less.
3. After 10 minutes, the next question checks for new commits and updates only what changed.
4. When the shelf passes 5 GB, the repositories unused for longest are dropped.

| Repository | Files indexed | Fetch and index, once | Next questions |
|---|---:|---:|---:|
| expressjs/express | 149 | 3 s | 0.2 s |
| hashicorp/consul | 3,874 | 42 s | 0.6 s |

Measured once on an Apple silicon laptop. Fetch time depends on your connection.

## Does it help? What we measured

**Most of the gain comes from having the code on disk. The code graph adds little.** We gave Claude Code the same questions with graphshelf, already indexed, and with a plain copy of the repository and grep:

| | graphshelf | Plain copy, grep |
|---|---:|---:|
| **Five well-known repositories** | 24 runs | 24 runs |
| Median time | 19 s | 20 s |
| Mean cost per answer | $0.18 | $0.13 |
| Key facts found | 99% | 98% |
| **Three repositories created in November 2026** | 36 runs | 18 runs |
| Median time | 33 s | 40 s |
| Mean cost per answer | $0.34 | $0.31 |
| Key facts found | 83% | 89% |

On code the model is unlikely to know, the graph saved about 7 seconds per question and found slightly fewer facts. With exactly the right functions already in the prompt, the same agent needed 10 s and $0.05 and found every fact, so there is still a lot to gain from better search. We have not found that search yet.

If you only need the source of a dependency on disk, use a shallow `git clone` or [opensrc](https://github.com/vercel-labs/opensrc).

Our first comparison, below, made the agent without graphshelf download the repository in every run. That is where the time difference comes from.

We asked eight questions about five repositories at pinned versions, three runs each. The questions never mention graphshelf. Median time per question, Claude Code with Claude Sonnet 5.6:

| Repository, question | On the shelf | First question | Without graphshelf |
|---|---:|---:|---:|
| express, why a 304 | 20 s | 23 s | 51 s |
| gin, 405 or 404 | 18 s | 18 s | 21 s |
| axum, the Allow header | 18 s | 21 s | 45 s |
| fastapi, code after yield | 20 s | 62 s | 110 s |
| consul, trace a KV write | 27 s | 224 s | 120 s |
| consul, becoming leader | 28 s | 293 s | 148 s |
| efcore, failed SaveChanges | 24 s | 118 s | 66 s |
| efcore, list subclasses | 17 s | 84 s | 59 s |
| **Median of all 24 runs** | **21 s** | **80 s** | **61 s** |
| Mean cost per answer | $0.18 | $0.19 | $0.15 |
| Key facts found | 94% | 99% | 98% |

What this means in practice:

- **The time saved is the download**, on repositories you come back to. A copy you keep yourself saves the same. For the large ones, `graphshelf add owner/name` fetches and indexes ahead of time.
- **For one quick question on a large repository**, a plain `git clone` is faster.
- **In Codex we saw no difference**: 30 s with, 31 s without, on four of the questions, 12 runs each. In the Copilot CLI, four runs each are too few to say.

The 94% includes one run where the agent stopped before writing its answer. Without graphshelf, Claude Code refused one or two commands per run and had to rephrase them, as it does with its default permissions. The questions are ours, and so is the scoring: a fact counts when the answer names the function that holds it. Questions, answers and scripts are in [bench/](https://github.com/JADEV-CORP/graphshelf/tree/main/bench). Measured on 23 December 2026 on an Apple silicon laptop, with the freshness fix that ships in 0.1.1.

## When to use something else

| You want to | Use |
|---|---|
| Ask about a repository that is not open, now, with nothing to host | graphshelf |
| Work on the repository you have open | Your agent's own search, or [CodeGraph](https://github.com/colbymchenry/codegraph) |
| Serve one shared graph to a whole company, with compiler-exact references | [SpannerCG](https://github.com/cloudspannerecosystem/spannercg) |

### graphshelf and SpannerCG

SpannerCG, by Google, serves a team's code graphs from a Cloud Spanner instance. Both projects build on CodeGraph.

| | graphshelf | SpannerCG |
|---|---|---|
| Runs on | Each developer's machine | A Spanner Enterprise instance, or Spanner Omni in Docker on one machine |
| Setup per repository | None | A platform team indexes and syncs it |
| Who can read a repository | Whoever can read it in Git | Whoever has the reader role on the instance |
| First question | Waits for the fetch and index | Answered at once if the repository was indexed |
| References | Resolved from the syntax tree | Compiler-exact if CI supplies SCIP files |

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
| `GRAPHSHELF_HOSTS` | none | Extra Git hosts, comma separated |
| `GRAPHSHELF_HOME` | `~/.cache/graphshelf` | Where the shelf lives |

## Questions

**Does my code leave my machine?** graphshelf sends nothing anywhere. The source it quotes goes to the model behind your agent, as with any file the agent reads.

**Do I need to clone the repository first?** No. graphshelf fetches the one commit it needs and keeps it on the shelf.

**Can I ask about an older version?** Yes. Pass a tag, branch or commit as `ref`. Short commit hashes work from version 0.1.1. Each version gets its own place on the shelf.

**Which languages does it read?** Those [CodeGraph](https://github.com/colbymchenry/codegraph) reads. We have used it on JavaScript, TypeScript, Python, Go, Rust and C#.

## Limits

- The first question on a very large repository can take minutes. The agent is told to ask again meanwhile.
- On Windows, a repository that contains file names Windows does not allow, such as `aux.c`, cannot be fetched.
- One commit is kept per repository and ref, without history: no blame and no log.

## Contributing

Bug reports and pull requests are welcome. [AGENTS.md](https://github.com/JADEV-CORP/graphshelf/blob/main/AGENTS.md) explains the code to people and to coding agents.

## License

MIT, by [JADEV](https://www.jadev-corp.com). The code graph engine is CodeGraph by Colby Mchenry, also MIT. This project is not affiliated with Google or CodeGraph.
