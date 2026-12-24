// Scores answers against the facts in questions.json and prints Markdown tables.
// node bench/score.ts results.jsonl [more.jsonl]
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Fact = { what: string; match: string[]; file: string; lines: [number, number] };
type Row = { agent: string; id: string; arm: string; run: number; seconds: number; answer: string; tools: string[]; costUsd?: number; inputTokens?: number; denied?: number };

const facts = new Map((["questions.json", "questions-recent.json"].flatMap((f) => JSON.parse(readFileSync(join(import.meta.dirname, f), "utf8")) as { id: string; facts: Fact[] }[])).map((q) => [q.id, q.facts]));
const rows = process.argv.slice(2).flatMap((f) => readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Row));

/** A fact counts when the answer names it. */
const named = (r: Row) => facts.get(r.id)!.filter((f) => f.match.some((m) => new RegExp(m).test(r.answer))).length / facts.get(r.id)!.length;
/** A location counts when the answer gives a line inside the function, in a link or as file:line. */
const located = (r: Row) => {
  const cited = [...r.answer.matchAll(/([\w.-]+\.(?:js|go|rs|py|cs))[^\w\n]{0,6}(?:#?L|:|lines? )(\d+)/g)].map((m) => [m[1]!, Number(m[2])] as const);
  return facts.get(r.id)!.filter((f) => cited.some(([file, line]) => f.file.endsWith(file) && line >= f.lines[0] && line <= f.lines[1])).length / facts.get(r.id)!.length;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const pct = (x: number) => `${Math.round(x * 100)}%`;
const cell = (rs: Row[]) => {
  const cost = rs.filter((r) => r.costUsd !== undefined).map((r) => r.costUsd!);
  return [rs.length, `${median(rs.map((r) => r.seconds)).toFixed(0)} s`, cost.length ? `$${mean(cost).toFixed(2)}` : "", `${Math.round(mean(rs.map((r) => r.inputTokens ?? 0)) / 1000)}k`,
    mean(rs.map((r) => r.tools.filter((t) => t !== "ToolSearch").length)).toFixed(1), pct(mean(rs.map(named))), pct(mean(rs.map(located))),
    `${rs.filter((r) => r.tools.some((t) => /graphshelf|ask_repo|find_symbol/.test(t))).length}/${rs.length}`, rs.reduce((n, r) => n + (r.denied ?? 0), 0)].join(" | ");
};
const HEAD = "runs | median time | mean cost | mean input tokens | tool calls | facts named | lines right | used graphshelf | refused calls";
const line = "|---".repeat(2 + HEAD.split("|").length) + "|";
const arms = ["warm", "disk", "cold", "none", "source"];
console.log(`| agent | arm | ${HEAD} |\n${line}`);
for (const agent of new Set(rows.map((r) => r.agent))) for (const arm of arms) {
  const rs = rows.filter((r) => r.agent === agent && r.arm === arm);
  if (rs.length) console.log(`| ${agent} | ${arm} | ${cell(rs)} |`);
}
console.log(`\n| question | arm | ${HEAD} |\n${line}`);
for (const id of facts.keys()) for (const arm of arms) {
  const rs = rows.filter((r) => r.id === id && r.arm === arm && r.agent === rows[0]!.agent);
  if (rs.length) console.log(`| ${id} | ${arm} | ${cell(rs)} |`);
}
