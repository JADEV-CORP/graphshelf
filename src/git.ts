import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { UserError } from "./repo.ts";
import { run, RunError } from "./run.ts";

/**
 * Settings for a repository nobody reviewed. Git does not run a remote's hooks
 * by itself; these also cover the user's global hooks, links that point outside
 * the checkout, and transports that execute commands.
 */
const SAFE = [
  "-c", "core.hooksPath=/dev/null",
  "-c", "core.symlinks=false",
  "-c", "core.fsmonitor=false",
  // Windows: quote files as they are in the repository, and allow paths over 260 characters.
  "-c", "core.autocrlf=false",
  "-c", "core.longpaths=true",
  "-c", "protocol.ext.allow=never",
  "-c", "submodule.recurse=false",
  "-c", "gc.auto=0",
  "-c", "advice.detachedHead=false",
];

/** Added after the user's own helpers, so a machine signed in with gh works without setup. */
const GH_LOGIN = ["-c", "credential.https://github.com.helper=!gh auth git-credential"];

export async function git(dir: string, args: string[], timeoutMs = 60_000): Promise<string> {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_LFS_SKIP_SMUDGE: "1" };
  // A git hook that starts an agent exports these: they would point git at the wrong repository.
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete (env as NodeJS.ProcessEnv)[name];
  return (await run("git", [...SAFE, ...GH_LOGIN, "-C", dir, ...args], { env, timeoutMs })).trim();
}

/**
 * True when the remote still has `commit` at `ref`, asked without downloading anything.
 * A shallow fetch sends the whole tree again even when nothing changed.
 */
export async function isCurrent(dir: string, url: string, ref: string | undefined, commit: string): Promise<boolean> {
  if (ref && isHash(ref) && commit.startsWith(ref.toLowerCase())) return true;
  const names = ref ? [ref, ref.startsWith("v") ? ref.slice(1) : `v${ref}`] : [];
  const wanted = ref ? names.flatMap((n) => [`refs/tags/${n}^{}`, `refs/tags/${n}`, `refs/heads/${n}`]) : ["HEAD"];
  const lines = (await git(dir, ["ls-remote", "--", url, ...wanted])).split("\n").map((l) => l.split("\t"));
  // Same order as git fetch: the exact name before the other spelling, a tag before a branch.
  const found = wanted.map((name) => lines.find((l) => l[1] === name)?.[0]).find(Boolean);
  return found === commit;
}

/** Fetches one commit, without history, and returns its hash. */
export async function fetchCommit(dir: string, url: string, ref: string | undefined): Promise<string> {
  const fetch = (name: string) =>
    git(dir, ["fetch", "--quiet", "--depth", "1", "--no-tags", "--", url, name], 15 * 60_000);
  try {
    await fetch(ref ?? "HEAD");
  } catch (e) {
    // Lockfiles say 4.21.0 where the tag is v4.21.0, or the reverse.
    const version = /^(v?)(\d+\..*)$/.exec(ref ?? "");
    const other = version && isUnknownRef(e) ? (version[1] ? version[2]! : `v${version[2]}`) : undefined;
    const found = other ?? (ref && isHash(ref) && ref.length < 40 && isUnknownRef(e) ? await fullHash(dir, url, ref) : undefined);
    if (!found) throw new UserError(explain(e, url, ref));
    await fetch(found).catch(() => {
      throw new UserError(explain(e, url, ref));
    });
  }
  return git(dir, ["rev-parse", "FETCH_HEAD^{commit}"]);
}

/** 7 characters is what git and the hosts show. A tag such as 20261224 also looks like one, so names are tried first. */
const isHash = (ref: string) => /^[0-9a-f]{7,40}$/i.test(ref);

/**
 * A remote only accepts full hashes. This lists the commits of its branches and tags, without
 * their files, to complete a short one. Undefined when no commit, or more than one, matches.
 */
async function fullHash(dir: string, url: string, short: string): Promise<string | undefined> {
  // In a repository of its own: these commits would otherwise stay in the one on the shelf.
  const list = await mkdtemp(join(dir, ".git", "commits-"));
  try {
    await git(list, ["init", "--quiet", "--bare"]);
    const refs = ["+refs/heads/*:refs/list/heads/*", "+refs/tags/*:refs/list/tags/*"];
    await git(list, ["fetch", "--quiet", "--filter=tree:0", "--no-tags", "--", url, ...refs], 5 * 60_000).catch((e) => {
      throw new UserError(explain(e, url, short));
    });
    return await git(list, ["rev-parse", "--verify", "--quiet", `${short}^{commit}`]).catch(() => undefined);
  } finally {
    await rm(list, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const isUnknownRef = (e: unknown) =>
  e instanceof RunError && /couldn't find remote ref|not our ref/i.test(e.stderr);

function explain(e: unknown, url: string, ref: string | undefined): string {
  if (!(e instanceof RunError)) return String(e);
  const text = e.stderr;
  if (isUnknownRef(e)) return `${url} has no branch, tag or commit "${ref}".`;
  if (/not found|could not read Username|Authentication failed|403|401|terminal prompts disabled/i.test(text)) {
    return `Cannot read ${url}. Either it does not exist or your git sign-in has no access. For GitHub, run: gh auth login`;
  }
  return `Could not fetch ${url}: ${text.split("\n").at(-1) || e.message}`;
}
