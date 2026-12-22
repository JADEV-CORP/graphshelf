import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("every plugin file carries the package version", () => {
  const { version } = JSON.parse(read("package.json")) as { version: string };
  for (const path of ["plugin/plugin.json", "plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json"]) {
    assert.equal((JSON.parse(read(path)) as { version: string }).version, version, path);
  }
  for (const path of ["plugin/mcp.json", "plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/.mcp.json"]) {
    assert.ok(read(path).includes(`"graphshelf@${version}"`), path);
  }
});
