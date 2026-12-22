import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { run, RunError } from "./run.ts";

/** Our own index folder name, so a `.codegraph/` committed in a repository is never opened. */
export const INDEX_DIR = ".graphshelf-index";

const shim = join(dirname(createRequire(import.meta.url).resolve("@colbymchenry/codegraph/package.json")), "npm-shim.js");

export interface FoundSymbol {
  kind: string;
  name: string;
  file: string;
  line: number;
  signature?: string;
}

async function codegraph(args: string[], timeoutMs: number): Promise<string> {
  const env = {
    ...process.env,
    CODEGRAPH_DIR: INDEX_DIR,
    CODEGRAPH_TELEMETRY: "0",
    DO_NOT_TRACK: "1",
    CODEGRAPH_NO_DAEMON: "1",
    CODEGRAPH_NO_WATCH: "1",
    NO_COLOR: "1",
  };
  try {
    return await run(process.execPath, [shim, ...args], { env, timeoutMs });
  } catch (e) {
    const detail = e instanceof RunError && e.stderr ? `: ${e.stderr.split("\n").at(-1)}` : "";
    throw new Error(`The code graph engine failed (${e instanceof Error ? e.message : e})${detail}`);
  }
}

export const buildIndex = (dir: string) => codegraph(["init", dir], 30 * 60_000);
export const updateIndex = (dir: string) => codegraph(["sync", dir], 30 * 60_000);

export function explore(dir: string, question: string, maxFiles?: number): Promise<string> {
  const files = maxFiles ? ["--max-files", String(maxFiles)] : [];
  // "--" keeps a question that starts with a dash from being read as an option.
  return codegraph(["explore", "--path", dir, ...files, "--", question], 60_000);
}

export async function findSymbols(dir: string, name: string, limit: number): Promise<FoundSymbol[]> {
  const out = await codegraph(["query", "--path", dir, "--limit", String(limit), "--json", "--", name], 30_000);
  const start = out.indexOf("[");
  if (start < 0) return [];
  const rows = JSON.parse(out.slice(start)) as { node: Record<string, unknown> }[];
  return rows.map(({ node }) => ({
    kind: String(node["kind"]),
    name: String(node["qualifiedName"] ?? node["name"]),
    file: String(node["filePath"]),
    line: Number(node["startLine"]),
    ...(node["signature"] ? { signature: String(node["signature"]) } : {}),
  }));
}
