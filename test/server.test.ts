import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

test("the MCP server starts, lists its tools and reports a bad request as an error result", async () => {
  const home = await mkdtemp(join(tmpdir(), "graphshelf-mcp-"));
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(import.meta.dirname, "../src/cli.ts"), "serve"],
      env: { PATH: process.env["PATH"] ?? "", HOME: home, GRAPHSHELF_HOME: join(home, "shelf") },
    }),
  );
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["ask_repo", "find_symbol", "list_shelf"]);
    assert.ok(tools.every((t) => t.annotations?.readOnlyHint));
    const empty = await client.callTool({ name: "list_shelf", arguments: {} });
    assert.match(JSON.stringify(empty.content), /The shelf is empty/);
    const bad = await client.callTool({ name: "ask_repo", arguments: { repo: "../etc", question: "x" } });
    assert.equal(bad.isError, true);
  } finally {
    await client.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
