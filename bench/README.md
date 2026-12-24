# Benchmark

Asks a coding agent the same questions with and without graphshelf, then checks which key facts the answers contain.

- `questions.json`: eight questions on five repositories at pinned tags, each with the facts a complete answer names and where they are in the source. We wrote the facts from the source before running the benchmark.
- `questions-recent.json`: nine questions on three repositories created in November 2026, which the model is unlikely to know. Same method.
- `run.ts`: runs the agents. Five arms: `warm` (repository on the shelf), `cold` (empty shelf), `none` (no graphshelf, the agent fetches the code itself), `disk` (no graphshelf, a plain checkout already on disk in `$BENCH_PLAIN`), `source` (the functions that hold the facts are in the prompt: the ceiling for any search). Every arm has the same shell, search and web tools.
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
- `results/2026-12-23-recent-repos.jsonl` comes from three batches, so its arms did not all run side by side. In the first plain-copy batch, 17 of 18 runs had a command refused because of our setup. We kept it as `disk-refused` (median 41 s) and ran that arm again with a note on which commands are allowed. The `source` answers come from an earlier script with the same prompt idea.
- Four Claude runs went on at the same time, so times include some contention.
