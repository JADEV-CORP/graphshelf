// Asks a coding agent the same questions with and without graphshelf.
// node bench/run.ts --out results.jsonl [--agent claude|codex|copilot] [--model m] [--runs 3] [--only id,id] [--arms warm,cold,none] [--jobs 3] [--questions questions-recent.json]
// The disk arm is the control for the graph itself: a plain checkout already on disk ($BENCH_PLAIN/<dir>), read with grep.
// The source arm is the ceiling: the functions that hold the facts are in the prompt, and no tool is needed.
// The warm arm expects its shelf in $BENCH_SHELF, filled with `graphshelf add <repo> --ref <ref>`.
import { spawn } from "node:child_process";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    out: { type: "string" },
    agent: { type: "string", default: "claude" },
    model: { type: "string" },
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    arms: { type: "string", default: "warm,cold,none" },
    jobs: { type: "string", default: "3" },
    questions: { type: "string", default: "questions.json" },
  },
});
if (!opt.out) throw new Error("--out is required");
const out = resolve(opt.out);
const PLUGIN = process.env.BENCH_PLUGIN ?? resolve(import.meta.dirname, "../plugin");
const STYLE = " Give file:line for each function you name. Be concise.";

// Codex and Copilot reach for the shell unless the project says otherwise, so their graphshelf arms get the line the README recommends.
const INSTRUCTION = "For code in a repository that is not open here, use the graphshelf tools before git clone, gh or web search.\n";

type Arm = "warm" | "cold" | "none" | "disk" | "source";
type Question = { id: string; ask: string; repo: string; ref: string; dir: string; facts: { file: string; lines: [number, number] }[] };

// Both sides get the same reading tools. Only the plugin differs.
const TOOLS = [
  ..."gh git grep rg find ls cat head tail sed awk wc sort uniq cut tr xargs curl tar unzip mkdir cd pwd echo printf test jq tree nl diff basename dirname rm".split(" ").map((c) => `Bash(${c}:*)`),
  "Read", "Grep", "Glob", "WebFetch", "WebSearch",
];

/** The functions that hold the facts, as a perfect search would return them. */
async function source(q: Question): Promise<string> {
  const parts = await Promise.all(q.facts.map(async ({ file, lines: [a, b] }) => {
    const text = (await readFile(join(process.env.BENCH_PLAIN!, q.dir, file), "utf8")).split("\n").slice(a - 1, b);
    return `${file} lines ${a}-${b}:\n${text.map((t, i) => `${a + i}\t${t}`).join("\n")}`;
  }));
  return ` Answer only from the source below, without any tool.\n\n${parts.join("\n\n")}`;
}

function command(arm: Arm, prompt: string): [string, string[]] {
  const on = arm === "warm" || arm === "cold";
  const model = opt.model ? ["--model", opt.model] : [];
  if (opt.agent === "claude") {
    return ["claude", ["-p", prompt, ...model, "--output-format", "stream-json", "--verbose", "--setting-sources", "project", "--max-turns", "60",
      ...(on ? ["--plugin-dir", PLUGIN] : []), ...(arm === "disk" ? ["--add-dir", process.env.BENCH_PLAIN!] : []), "--allowedTools", ...TOOLS, ...(on ? ["mcp__plugin_graphshelf_graphshelf__*"] : [])]];
  }
  if (opt.agent === "codex") {
    return ["codex", ["exec", "--json", "--ephemeral", "--skip-git-repo-check", ...model, "-c", 'model_reasoning_effort="medium"',
      "-c", `plugins.graphshelf@graphshelf.enabled=${on}`, prompt]];
  }
  return ["copilot", ["-p", prompt, ...model, "--output-format", "json", "--no-ask-user", "--allow-all-tools", "--allow-all-urls",
    ...(on ? [] : ["--disable-mcp-server", "graphshelf"])]];
}

function exec(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), 600_000);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => { clearTimeout(timer); done({ stdout, stderr, code }); });
  });
}

function read(stdout: string) {
  const events = stdout.split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  const tools: string[] = [];
  let answer = "", extra: Record<string, unknown> = {};
  for (const e of events) {
    // Claude Code
    if (e.type === "assistant" && Array.isArray(e.message?.content)) for (const c of e.message.content) if (c.type === "tool_use") tools.push(c.name);
    if (e.type === "result" && typeof e.result === "string") {
      answer = e.result;
      const u = e.usage ?? {};
      extra = { costUsd: e.total_cost_usd, inputTokens: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens, denied: e.permission_denials?.length ?? 0 };
    }
    // Codex
    if (e.type === "item.completed" && e.item?.type === "agent_message") answer = e.item.text;
    if (e.type === "item.completed" && e.item?.type === "mcp_tool_call") tools.push(`${e.item.server}__${e.item.tool}${e.item.error ? ":failed" : ""}`);
    if (e.type === "item.completed" && e.item?.type === "command_execution") tools.push("shell");
    if (e.type === "turn.completed" && e.usage) extra = { inputTokens: e.usage.input_tokens, outputTokens: e.usage.output_tokens };
    // Copilot
    if (e.type === "assistant.message" && e.data?.content) answer = e.data.content;
    if (e.type === "tool.execution_start") tools.push(e.data?.toolName ?? "tool");
  }
  return { answer, tools, ...extra };
}

const questions = (JSON.parse(await readFile(join(import.meta.dirname, opt.questions), "utf8")) as Question[]).filter((q) => !opt.only || opt.only.split(",").includes(q.id));
const queue: { q: Question; arm: Arm; run: number }[] = [];
// Arms are interleaved so that a slow minute on the network hits all of them.
for (let run = 1; run <= Number(opt.runs); run++) for (const q of questions) for (const arm of opt.arms.split(",") as Arm[]) queue.push({ q, arm, run });

await Promise.all(Array.from({ length: Number(opt.jobs) }, async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { q, arm, run } = job;
    const dir = await mkdtemp(join(tmpdir(), "bench-"));
    const shelf = arm === "warm" ? process.env.BENCH_SHELF! : join(dir, ".shelf");
    const [cmd, args] = command(arm, q.ask + STYLE + (arm === "source" ? await source(q) : ""));
    if (arm === "disk") await writeFile(join(dir, "CLAUDE.md"), `The source of ${q.repo} at ${q.ref} is checked out at ${process.env.BENCH_PLAIN}/${q.dir}. That is the right commit, no need to check it. Read it there, with absolute paths and without cd or shell variables: other forms are refused.\n`);
    else if ((arm === "warm" || arm === "cold") && opt.agent !== "claude") await writeFile(join(dir, "AGENTS.md"), INSTRUCTION);
    const start = performance.now();
    const r = await exec(cmd, args, dir, { ...process.env, GRAPHSHELF_HOME: shelf, ENABLE_CLAUDEAI_MCP_SERVERS: "false" });
    const seconds = Math.round((performance.now() - start) / 100) / 10;
    if (process.env.BENCH_RAW) await writeFile(join(process.env.BENCH_RAW, `${q.id}-${arm}-${run}.jsonl`), r.stdout);
    const result = read(r.stdout);
    await appendFile(out, JSON.stringify({ agent: opt.agent, model: opt.model, id: q.id, arm, run, seconds, exit: r.code, ...result, ...(result.answer ? {} : { stderr: r.stderr.slice(-400) }) }) + "\n");
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    console.log(`${opt.agent} ${q.id} ${arm} #${run} ${seconds}s`);
  }
}));
