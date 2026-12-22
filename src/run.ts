import { spawn, spawnSync } from "node:child_process";

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs: number;
}

export class RunError extends Error {
  readonly stderr: string;
  constructor(message: string, stderr: string) {
    super(message);
    this.stderr = stderr;
  }
}

const MAX_OUTPUT = 32 * 1024 * 1024;

/** Runs a program without a shell and returns stdout. Kills its whole process group on timeout. */
export function run(file: string, args: string[], opts: RunOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    // CodeGraph's launcher starts a child of its own: killing only the launcher would orphan it.
    const group = process.platform !== "win32";
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: group,
      windowsHide: true,
    });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    let failure = "";
    const kill = (why: string) => {
      failure ||= why;
      try {
        if (group && child.pid) process.kill(-child.pid, "SIGKILL");
        // Windows has no process groups to signal. /T takes the children too.
        else if (child.pid) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      } catch {
        // Already gone.
      }
    };
    const onExit = () => kill("graphshelf stopped");
    process.once("exit", onExit);
    const timer = setTimeout(() => kill(`timed out after ${Math.round(opts.timeoutMs / 1000)} s`), opts.timeoutMs);
    const done = () => {
      clearTimeout(timer);
      process.off("exit", onExit);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) kill("produced too much output");
      else out.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      err = (err + chunk.toString("utf8")).slice(-4000);
    });
    child.on("error", (e) => {
      done();
      reject(new RunError(e.message, err));
    });
    child.on("close", (code) => {
      done();
      if (code === 0 && !failure) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new RunError(failure || `exited with code ${code}`, err.trim()));
    });
  });
}
