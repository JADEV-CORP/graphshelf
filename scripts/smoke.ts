// Starts the packed package the way the plugin does, through npx, and asks a real question.
// Usage: node scripts/smoke.ts <tarball>
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const home = await mkdtemp(join(tmpdir(), "graphshelf-smoke-"));
const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(
  new StdioClientTransport({
    command: "npx",
    args: ["-y", "-p", resolve(process.argv[2]!), "graphshelf", "serve"],
    // Outside this folder, or npx would run the local copy.
    cwd: home,
    env: { ...(process.env as Record<string, string>), GRAPHSHELF_HOME: join(home, "shelf") },
  }),
  { timeout: 180_000 },
);
const result = await client.callTool({
  name: "ask_repo",
  arguments: { repo: "expressjs/express", question: "createApplication" },
});
const text = JSON.stringify(result.content);
assert.ok(!result.isError, text);
assert.match(text, /lib\/express\.js/);
console.log(`MCP through npx works on ${process.platform}`);
await client.close();
