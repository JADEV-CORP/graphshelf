#!/usr/bin/env node
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { ask, describeShelf, find } from "./answers.ts";
import { parseRepo } from "./repo.ts";
import { createServer, version } from "./server.ts";
import { Shelf } from "./shelf.ts";

const HELP = `graphshelf ${version}
Ask about any Git repository you can access, without cloning it.

  graphshelf ask <repo> <question>   Answer from the repository's code graph
  graphshelf add <repo>...           Fetch and index now, so the first question is instant
  graphshelf find <symbol> [repo]    Find a symbol in one repository, or in all on the shelf
  graphshelf list                    Show the shelf
  graphshelf remove <repo>           Take a repository off the shelf
  graphshelf serve                   Start the MCP server (stdio)

  <repo> is owner/name on GitHub, or an https URL.
  --ref <branch|tag|commit>          Version to use (ask, add, find, remove)

  GRAPHSHELF_MAX_GB   Disk budget, default 5. The least recently used go first.
  GRAPHSHELF_HOSTS    Extra git hosts, comma separated.
  GRAPHSHELF_HOME     Where the shelf lives, default ~/.cache/graphshelf`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { ref: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" } },
  });
  const [command, ...args] = positionals;
  if (values.version) return console.log(version);
  if (values.help || !command) return console.log(HELP);
  const shelf = new Shelf();
  const need = (count: number, usage: string) => {
    if (args.length < count) throw new Error(`Usage: graphshelf ${usage}`);
  };
  switch (command) {
    case "serve":
      serveStdio(() => createServer(shelf));
      return;
    case "ask":
      need(2, "ask <repo> <question>");
      return console.log(await ask(shelf, { repo: args[0]!, question: args.slice(1).join(" "), ref: values.ref }));
    case "add":
      need(1, "add <repo>...");
      for (const name of args) {
        const ready = await shelf.prepare(parseRepo(name, values.ref));
        console.log(`${ready.id} ready at ${ready.commit.slice(0, 12)}${ready.warning ? `. ${ready.warning}` : ""}`);
      }
      return;
    case "find":
      need(1, "find <symbol> [repo]");
      return console.log(await find(shelf, { name: args[0]!, repo: args[1], ref: values.ref }));
    case "list":
      return console.log(await describeShelf(shelf));
    case "remove": {
      need(1, "remove <repo>");
      const removed = await shelf.remove(parseRepo(args[0]!, values.ref));
      return console.log(removed ? `Removed ${args[0]}.` : `${args[0]} is not on the shelf.`);
    }
    default:
      throw new Error(`Unknown command: ${command}\n\n${HELP}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
