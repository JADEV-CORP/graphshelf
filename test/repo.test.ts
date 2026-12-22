import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedHosts, parseRepo, UserError } from "../src/repo.ts";

test("reads the usual ways to name a repository", () => {
  const github = { id: "Acme/Web.js", url: "https://github.com/Acme/Web.js", dir: ["github.com", "acme", "web.js"] };
  for (const text of [
    "Acme/Web.js",
    "https://github.com/Acme/Web.js",
    "https://github.com/Acme/Web.js.git",
    "https://github.com/Acme/Web.js/tree/main/src",
    "git@github.com:Acme/Web.js.git",
    "github.com/Acme/Web.js",
  ]) {
    assert.deepEqual(parseRepo(text), github, text);
  }
  assert.equal(parseRepo("https://gitlab.com/group/sub/name").id, "gitlab.com/group/sub/name");
  assert.equal(
    parseRepo("https://me@dev.azure.com/org/My%20Project/_git/repo").url,
    "https://dev.azure.com/org/My%20Project/_git/repo",
  );
});

test("refuses anything that is not a plain repository", () => {
  for (const text of [
    "",
    "name",
    "../../etc",
    "a/..",
    "a/%2e%2e",
    "https://gitlab.com/a/..%2f..%2fb",
    "--upload-pack=touch x/y",
    "a/-b",
    "ext::sh -c id",
    "file:///etc/passwd",
    "http://github.com/a/b",
    "https://user:token@github.com/a/b",
    "https://evil.example/a/b",
    "https://github.com:8443/a/b",
    "git@evil.example:a/b",
    "https://gitlab.com/a/%E0%A4%A",
  ]) {
    assert.throws(() => parseRepo(text), UserError, text);
  }
});

test("never repeats a token back", () => {
  assert.throws(() => parseRepo("https://me:s3cret@github.com/a/b"), (e: Error) => !e.message.includes("s3cret"));
});

test("checks the ref and keeps versions apart", () => {
  for (const ref of ["-x", "--upload-pack=x", "a..b", "a b", "", "a:b"]) {
    assert.throws(() => parseRepo("a/b", ref), UserError, ref);
  }
  const dirs = ["release/1", "release_1", undefined].map((ref) => parseRepo("a/b", ref).dir.join("/"));
  assert.equal(new Set(dirs).size, 3);
});

test("self-hosted servers are opt-in", () => {
  const hosts = allowedHosts({ GRAPHSHELF_HOSTS: "git.acme.com, code.acme.com:8443" });
  assert.equal(parseRepo("https://git.acme.com/a/b", undefined, hosts).id, "git.acme.com/a/b");
  assert.equal(parseRepo("https://code.acme.com:8443/a/b", undefined, hosts).id, "code.acme.com:8443/a/b");
});

test("folder names are valid on Windows", () => {
  const hosts = new Set(["code.acme.com:8443"]);
  assert.deepEqual(parseRepo("https://code.acme.com:8443/aux/name.", undefined, hosts).dir, ["code.acme.com_8443", "_aux", "name_"]);
  assert.deepEqual(parseRepo("acme/con.js").dir, ["github.com", "acme", "_con.js"]);
});
