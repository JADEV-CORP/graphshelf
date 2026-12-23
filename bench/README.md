# Benchmark

Asks a coding agent the same questions with and without graphshelf, then checks which key facts the answers contain.

- `questions.json`: eight questions on five repositories at pinned tags, each with the facts a complete answer names and where they are in the source. We wrote the facts from the source before running the benchmark.
- `run.ts`: runs the agents. Four arms: `warm` (repository on the shelf), `cold` (empty shelf), `none` (no graphshelf, the agent fetches the code itself), `disk` (no graphshelf, a plain checkout already on disk in `$BENCH_PLAIN`). Every arm has the same shell, search and web tools.
- `score.ts`: prints the tables. "Facts named" is the share of facts the answer names. "Lines right" is the share with a cited line inside the right function. It misses lines cited without a file name, so read it as a lower bound.
- `results/`: every answer, one JSON object per line.

```bash
npm ci && npm run build
export BENCH_SHELF=/tmp/bench-shelf
GRAPHSHELF_HOME=$BENCH_SHELF node dist/cli.js add expressjs/express --ref v5.3.0   # and the others
node bench/run.ts --out results.jsonl --model claude-sonnet-5-6 --jobs 4
node bench/score.ts results.jsonl
```

This calls real models: the 72 Claude runs of 23 December 2026 add up to about $12.30 at API prices.

Good to know:

- Codex and Copilot get the one-line `AGENTS.md` from the main README in their graphshelf arms. Without it they rarely choose the tool.
- The Codex and Copilot runs used the MCP servers and settings of one developer's machine, in both arms.
- The Copilot runs were made before the freshness fix of 0.1.1, with four runs per arm.
- Four Claude runs went on at the same time, so times include some contention.
