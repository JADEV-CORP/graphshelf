import { createHash } from "node:crypto";

/** A repository the user named, checked and reduced to one canonical form. */
export interface RepoRef {
  /** What people read and type: "owner/name" on GitHub, "host/path" elsewhere. */
  id: string;
  /** Clone URL without credentials: git asks the user's own helper for them. */
  url: string;
  /** Path segments under the shelf folder. */
  dir: string[];
  /** Branch, tag or commit. Undefined means the default branch. */
  ref?: string;
}

const DEFAULT_HOSTS = ["github.com", "gitlab.com", "bitbucket.org", "codeberg.org", "dev.azure.com"];

/** No leading dot or dash: a segment can be neither "..", a hidden folder nor a git option. */
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_. -]*$/;
const REF = /^[A-Za-z0-9_][A-Za-z0-9_./+-]{0,199}$/;

export class UserError extends Error {}

/** Self-hosted git servers are opt-in, so a prompt cannot point git at an arbitrary host. */
export function allowedHosts(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const extra = (env["GRAPHSHELF_HOSTS"] ?? "").split(",").map((h) => h.trim().toLowerCase());
  return new Set([...DEFAULT_HOSTS, ...extra.filter(Boolean)]);
}

/** Windows refuses some names a repository or host can have: "aux", "name.", "host:8443". */
function folderName(segment: string): string {
  const safe = segment.replaceAll(":", "_").replace(/[. ]$/, "_");
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe) ? `_${safe}` : safe;
}

export function parseRepo(input: string, ref?: string, hosts = allowedHosts()): RepoRef {
  const text = input.trim();
  let host = "github.com";
  let path = text;

  const scp = /^git@([^:/]+):(.+)$/.exec(text);
  if (scp) {
    host = scp[1]!;
    path = scp[2]!;
  } else if (text.includes("://")) {
    if (!URL.canParse(text)) throw new UserError(`Not a valid repository URL: ${text}`);
    const url = new URL(text);
    if (url.protocol !== "https:") throw new UserError("Use an https:// URL or owner/name.");
    if (url.password) throw new UserError("Remove the password or token from the URL. Git uses your own sign-in.");
    host = url.host;
    path = url.pathname;
  } else {
    // "gitlab.com/group/name" without the scheme. A GitHub owner cannot contain a dot.
    const first = text.split("/")[0]!;
    if (first.includes(".")) {
      host = first;
      path = text.slice(first.length);
    }
  }

  host = host.toLowerCase();
  if (!hosts.has(host)) {
    throw new UserError(`Host ${host} is not enabled. Add it to GRAPHSHELF_HOSTS to allow it.`);
  }

  let segments: string[];
  try {
    segments = path.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    throw new UserError(`Not a valid repository: ${text}`);
  }
  // A pasted link to a file or branch still names its repository.
  if (host === "github.com") segments = segments.slice(0, 2);
  const last = segments.length - 1;
  if (last >= 0) segments[last] = segments[last]!.replace(/\.git$/, "");
  if (segments.length < 2 || !segments.every((s) => SEGMENT.test(s))) {
    throw new UserError(`Not a valid repository: ${text}. Use owner/name or an https:// URL.`);
  }
  if (ref !== undefined && (!REF.test(ref) || ref.includes(".."))) {
    throw new UserError(`Not a valid branch, tag or commit: ${ref}`);
  }

  // GitHub ignores case in names: one folder per repository, however it is typed.
  const key = host === "github.com" ? segments.map((s) => s.toLowerCase()) : segments;
  const dir = [host, ...key].map(folderName);
  if (ref) {
    const hash = createHash("sha256").update(ref).digest("hex").slice(0, 8);
    dir[dir.length - 1] += `@${ref.replace(/[^A-Za-z0-9.-]/g, "_").slice(0, 40)}-${hash}`;
  }
  const name = segments.join("/");
  return {
    id: host === "github.com" ? name : `${host}/${name}`,
    url: `https://${host}/${segments.map(encodeURIComponent).join("/")}`,
    dir,
    ...(ref ? { ref } : {}),
  };
}
