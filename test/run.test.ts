import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { run } from "../src/run.ts";

test("a timeout also stops the programs it started", async () => {
  // Same shape as CodeGraph's launcher: a process whose child does the work and holds the pipe.
  const child = `console.error("pid=" + process.pid); setTimeout(() => {}, 60000)`;
  const parent = `require("child_process").spawnSync(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "inherit" })`;
  const error = await run(process.execPath, ["-e", parent], { timeoutMs: 2500 }).then(
    () => assert.fail("should time out"),
    (e: Error & { stderr: string }) => e,
  );
  assert.match(error.message, /timed out/);
  const pid = Number(/pid=(\d+)/.exec(error.stderr)?.[1]);
  assert.ok(pid);
  for (let i = 0; i < 20; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await sleep(100);
  }
  assert.fail("the child is still running");
});
