import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { buildIndex, INDEX_DIR, updateIndex } from "./engine.ts";
import { fetchCommit, isCurrent, git } from "./git.ts";
import { type RepoRef, UserError } from "./repo.ts";

const GB = 1024 ** 3;

interface Meta {
  id: string;
  url: string;
  ref?: string;
  /** Commit the index describes. Written last, so a crash mid-update is seen and repaired. */
  commit: string;
  checkedAt: number;
  usedAt: number;
  bytes: number;
}

export interface ShelfEntry extends Meta {
  dir: string;
}

export interface Ready extends ShelfEntry {
  /** Set when the answer may be behind the remote. */
  warning?: string;
}

export interface ShelfOptions {
  root?: string;
  /** How long an entry is trusted before asking the remote again. */
  freshMs?: number;
  maxBytes?: number;
  minFreeBytes?: number;
}

export function defaultRoot(env: NodeJS.ProcessEnv = process.env): string {
  return env["GRAPHSHELF_HOME"] ?? join(env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache"), "graphshelf");
}

function maxBytesFromEnv(): number {
  const gb = Number(process.env["GRAPHSHELF_MAX_GB"]);
  return (gb > 0 ? gb : 5) * GB;
}

/**
 * Repositories kept ready to query. Each entry is a folder holding `src/` (a
 * checkout of one commit, with its index inside) and `meta.json`.
 */
export class Shelf {
  readonly root: string;
  readonly #freshMs: number;
  readonly #maxBytes: number;
  readonly #minFree: number;
  readonly #running = new Map<string, Promise<Ready>>();

  constructor(opts: ShelfOptions = {}) {
    this.root = opts.root ?? defaultRoot();
    this.#freshMs = opts.freshMs ?? 10 * 60_000;
    this.#maxBytes = opts.maxBytes ?? maxBytesFromEnv();
    this.#minFree = opts.minFreeBytes ?? 2 * GB;
  }

  /** Fetches and indexes the repository if needed. Calls for the same one share the work. */
  prepare(repo: RepoRef): Promise<Ready> {
    const key = repo.dir.join("/");
    let job = this.#running.get(key);
    if (!job) {
      job = this.#prepare(repo).finally(() => this.#running.delete(key));
      this.#running.set(key, job);
    }
    return job;
  }

  async list(): Promise<ShelfEntry[]> {
    const found: ShelfEntry[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      const meta = await readMeta(dir);
      if (meta) {
        found.push({ ...meta, dir });
        return;
      }
      if (depth > 8) return;
      const items = await readdir(dir, { withFileTypes: true }).catch(() => []);
      await Promise.all(
        items.filter((i) => i.isDirectory() && !i.name.startsWith(".")).map((i) => walk(join(dir, i.name), depth + 1)),
      );
    };
    await walk(this.root, 0);
    return found.sort((a, b) => b.usedAt - a.usedAt);
  }

  async remove(repo: RepoRef): Promise<boolean> {
    const dir = join(this.root, ...repo.dir);
    if (!(await readMeta(dir))) return false;
    const unlock = await this.#lock(repo.dir);
    try {
      await this.#discard(dir);
    } finally {
      await unlock();
    }
    return true;
  }

  async #prepare(repo: RepoRef): Promise<Ready> {
    const dir = join(this.root, ...repo.dir);
    const unlock = await this.#lock(repo.dir);
    try {
      const meta = await readMeta(dir);
      const ready = meta ? await this.#refresh(repo, dir, meta) : await this.#add(repo, dir);
      if (!meta || ready.commit !== meta.commit) await this.#evict(dir);
      return ready;
    } finally {
      await unlock();
    }
  }

  async #add(repo: RepoRef, dir: string): Promise<Ready> {
    await this.#requireSpace();
    // Built next to the shelf and moved in when complete: a half-built entry is never visible.
    const temp = join(this.root, `.tmp-${randomBytes(6).toString("hex")}`);
    const src = join(temp, "src");
    try {
      await mkdir(src, { recursive: true, mode: 0o700 });
      await git(src, ["init", "--quiet"]);
      const commit = await fetchCommit(src, repo.url, repo.ref);
      await checkout(src, commit);
      await buildIndex(src);
      const meta = await writeMeta(temp, {
        id: repo.id,
        url: repo.url,
        ...(repo.ref ? { ref: repo.ref } : {}),
        commit,
        checkedAt: Date.now(),
        usedAt: Date.now(),
        bytes: await diskUse(temp),
      });
      await mkdir(join(dir, ".."), { recursive: true, mode: 0o700 });
      await move(temp, dir);
      return { ...meta, dir };
    } finally {
      await rm(temp, RM);
    }
  }

  async #refresh(repo: RepoRef, dir: string, meta: Meta): Promise<Ready> {
    const src = join(dir, "src");
    const now = Date.now();
    let next: Meta = { ...meta, usedAt: now };
    let warning: string | undefined;
    if (now - meta.checkedAt >= this.#freshMs) {
      try {
        const same = await isCurrent(src, repo.url, repo.ref, meta.commit).catch(() => false);
        const commit = same ? meta.commit : await fetchCommit(src, repo.url, repo.ref);
        next = { ...next, commit, checkedAt: now };
      } catch (e) {
        warning = `Could not check for newer commits, this answer uses the saved copy. ${message(e)}`;
      }
    }
    // Compare with the checkout as well: an update that was interrupted left them apart.
    if (next.commit !== meta.commit || (await git(src, ["rev-parse", "HEAD"])) !== meta.commit) {
      await checkout(src, next.commit);
      await updateIndex(src);
      next.bytes = await diskUse(dir);
    }
    await writeMeta(dir, next);
    return { ...next, dir, ...(warning ? { warning } : {}) };
  }

  async #requireSpace(): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const { bavail, bsize } = await statfs(this.root);
    if (bavail * bsize < this.#minFree) {
      throw new UserError(
        `Less than ${(this.#minFree / GB).toFixed(0)} GB free on the disk that holds ${this.root}. Free some space, or run: graphshelf remove <repo>`,
      );
    }
  }

  /** Drops the entries unused for longest until the shelf fits its budget. Never the one just asked for. */
  async #evict(keep: string): Promise<void> {
    const entries = await this.list();
    let total = entries.reduce((sum, e) => sum + e.bytes, 0);
    for (const entry of entries.reverse()) {
      if (total <= this.#maxBytes) return;
      if (entry.dir === keep) continue;
      const segments = entry.dir.slice(this.root.length + 1).split(/[\\/]/);
      const unlock = await this.#tryLock(segments);
      if (!unlock) continue; // Another agent is reading or updating it.
      try {
        await this.#discard(entry.dir);
        total -= entry.bytes;
      } finally {
        await unlock();
      }
    }
  }

  /** Renames first, so a reader never sees a half-deleted entry. */
  async #discard(dir: string): Promise<void> {
    const trash = join(this.root, `.tmp-${randomBytes(6).toString("hex")}`);
    await move(dir, trash);
    await rm(trash, RM);
  }

  #lockPath(segments: string[]): string {
    return join(this.root, ".locks", `${segments.join("+")}.lock`);
  }

  /** One writer per repository across processes: several agents often ask at once. */
  async #lock(segments: string[]): Promise<() => Promise<void>> {
    const deadline = Date.now() + 45 * 60_000;
    for (;;) {
      const unlock = await this.#tryLock(segments);
      if (unlock) return unlock;
      if (Date.now() > deadline) throw new Error(`Still locked by another process: ${this.#lockPath(segments)}`);
      await sleep(200);
    }
  }

  async #tryLock(segments: string[]): Promise<(() => Promise<void>) | undefined> {
    const path = this.#lockPath(segments);
    await mkdir(join(this.root, ".locks"), { recursive: true, mode: 0o700 });
    try {
      const file = await open(path, "wx", 0o600);
      await file.writeFile(String(process.pid));
      await file.close();
      return () => unlink(path).catch(() => {});
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    // Left behind by a process that died. An empty file is a lock being written right now.
    const owner = Number(await readFile(path, "utf8").catch(() => ""));
    if (owner && !isAlive(owner)) {
      // Rename decides the race when two processes find the same dead lock.
      const claimed = `${path}.${randomBytes(4).toString("hex")}`;
      await rename(path, claimed).then(() => unlink(claimed)).catch(() => {});
    }
    return undefined;
  }
}

const RM = { recursive: true, force: true, maxRetries: 5, retryDelay: 200 };

/** On Windows a virus scanner or indexer can hold a new file open for a moment, which blocks a rename. */
async function move(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? "";
      if (process.platform !== "win32" || attempt > 10 || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw e;
      await sleep(attempt * 100);
    }
  }
}

async function checkout(src: string, commit: string): Promise<void> {
  // A repository could commit a crafted database under our index name.
  const planted = await git(src, ["ls-tree", "--name-only", commit]);
  if (planted.split("\n").some((name) => name.toLowerCase() === INDEX_DIR)) {
    throw new UserError(`This repository contains a ${INDEX_DIR} entry, which is reserved. It was not indexed.`);
  }
  await git(src, ["checkout", "--quiet", "--force", "--detach", commit], 10 * 60_000);
}

async function readMeta(dir: string): Promise<Meta | undefined> {
  try {
    return JSON.parse(await readFile(join(dir, "meta.json"), "utf8")) as Meta;
  } catch {
    return undefined;
  }
}

async function writeMeta(dir: string, meta: Meta): Promise<Meta> {
  const temp = join(dir, `meta.${randomBytes(4).toString("hex")}`);
  await writeFile(temp, JSON.stringify(meta, null, 2), { mode: 0o600 });
  await move(temp, join(dir, "meta.json"));
  return meta;
}

async function diskUse(dir: string): Promise<number> {
  const items = await readdir(dir, { withFileTypes: true, recursive: true });
  let total = 0;
  for (const item of items) {
    if (item.isFile()) total += (await stat(join(item.parentPath, item.name)).catch(() => undefined))?.size ?? 0;
  }
  return total;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
