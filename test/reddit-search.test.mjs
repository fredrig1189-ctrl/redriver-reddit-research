import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { MockAgent } from "undici";
import { redditRequest, searchReddit } from "../reddit-search.mjs";
import { createPublicLookup } from "../public-lookup.mjs";

const token = "offline-fixture-value";
const args = { userAgent: "test:example.fixture:v1 (by /u/example)", subreddit: "ExampleLab", query: "synthetic & cooling" };
const path = "/r/ExampleLab/search?q=synthetic+%26+cooling&restrict_sr=on&limit=5&sort=relevance";
const json = { headers: { "content-type": "application/json" } };
const post = (fields = {}) => ({ kind: "t3", data: { title: "Example title", subreddit: "examplelab",
  permalink: "/r/ExampleLab/comments/abc/example_title/", over_18: false, created_utc: 1,
  author: "synthetic-author", selftext: "synthetic-body", ...fields } });
const listing = (...children) => JSON.stringify({ data: { children } });

function offline(t) {
  const agent = new MockAgent();
  agent.disableNetConnect();
  t.after(() => agent.close());
  const intercept = () => agent.get("https://oauth.reddit.com").intercept({ method: "GET", path,
    headers: { authorization: "Bearer " + token, "user-agent": args.userAgent } });
  return { agent, intercept };
}

test("sends one fixed read-only request and projects five bounded records", async t => {
  const { agent, intercept } = offline(t);
  const body = listing(...Array.from({ length: 7 }, (_, i) => post({ title: String(i) + "x".repeat(300) })));
  intercept().reply(200, body, json);
  const result = await searchReddit(args, token, agent);
  assert.equal(result.data.length, 5);
  assert.equal(result.data[0].title.length, 240);
  assert.deepEqual(Object.keys(result.data[0]), ["title", "url", "created_utc"]);
  assert.equal(result.data[0].url, "https://www.reddit.com/r/ExampleLab/comments/abc/example_title/");
  assert.equal(result.source_sha256, createHash("sha256").update(body).digest("hex"));
  assert.equal(result.bytes, Buffer.byteLength(body));
  assert.equal(result.endpoint, "https://oauth.reddit.com/r/ExampleLab/search");
  assert.doesNotMatch(JSON.stringify(result), /offline-fixture-value|synthetic-author|synthetic-body|cooling/);
  agent.assertNoPendingInterceptors();
});

test("drops adult, malformed, non-post and cross-subreddit entries", async t => {
  const { agent, intercept } = offline(t);
  intercept().reply(200, listing(post({ over_18: true }), post({ over_18: undefined }),
    post({ permalink: "/r/elsewhere/comments/abc/title/" }), post({ permalink: "/r/ExampleLab/comments/abc/../" }),
    post(), { kind: "t1", data: post().data }), json);
  assert.equal((await searchReddit(args, token, agent)).data.length, 1);
  intercept().reply(200, listing({ kind: "t1", data: post().data },
    post({ subreddit: 42 }), post({ permalink: "//outside.invalid" })), json);
  assert.deepEqual((await searchReddit(args, token, agent)).data, []);
});

test("rejects input controls, invalid scopes and missing or misplaced credentials", () => {
  for (const changes of [{ query: "x\u0000y" }, { query: " " }, { query: "x".repeat(161) },
    { userAgent: args.userAgent + "\n" }, { subreddit: "example/../other" }, { subreddit: "valid\n" }]) {
    assert.throws(() => redditRequest({ ...args, ...changes }, token), /one subreddit/);
  }
  assert.throws(() => redditRequest(args), /OAuth token/);
  assert.throws(() => redditRequest(args, token + "\n"), /OAuth token/);
  assert.throws(() => redditRequest({ ...args, query: token }, token), /credential in request/);
});

test("rejects redirects and server errors without including response bodies", async t => {
  const { agent, intercept } = offline(t);
  for (const status of [302, 401, 429]) {
    intercept().reply(status, token, { headers: { location: "https://outside.invalid/" } });
    await assert.rejects(searchReddit(args, token, agent), new RegExp("^Error: Reddit returned HTTP " + status + "$"));
  }
  agent.assertNoPendingInterceptors();
});

test("rejects malformed, oversized and credential-containing responses", async t => {
  const { agent, intercept } = offline(t);
  for (const [body, options, error] of [
    ["{}", { headers: { "content-type": "text/html" } }, /media type/],
    ["{}", { headers: { ...json.headers, "content-length": String(2 ** 20 + 1) } }, /response size/],
    ["x".repeat(2 ** 20 + 1), json, /exceeds 1 MiB/],
    ["{broken", json, /Invalid Reddit JSON/],
    ["{}", json, /Invalid Reddit search response/],
    [listing(post({ title: token })), json, /Unexpected credential/],
    [listing(post({ title: token })).replace(token, "\\u006f" + token.slice(1)), json, /Unexpected credential/]
  ]) {
    intercept().reply(200, body, options);
    await assert.rejects(searchReddit(args, token, agent), failure => {
      assert.match(failure.message, error);
      assert(!failure.message.includes(token));
      return true;
    });
  }
});

test("DNS guard rejects non-public answers and returns only vetted addresses", async () => {
  const check = addresses => new Promise((resolve, reject) => {
    const lookup = createPublicLookup((hostname, options, callback) => {
      assert.equal(hostname, "oauth.reddit.com");
      assert.deepEqual(options, { all: true });
      callback(null, addresses);
    });
    lookup("oauth.reddit.com", { all: true }, (error, result) => error ? reject(error) : resolve(result));
  });
  const publicAnswers = [{ address: "8.8.8.8", family: 4 }];
  assert.deepEqual(await check(publicAnswers), publicAnswers);
  await assert.rejects(check([...publicAnswers, { address: "2001:db8::1", family: 6 }]), /Non-public/);
});

test("CLI requires approval and token input", () => {
  const cli = fileURLToPath(new URL("../reddit-search-cli.mjs", import.meta.url));
  const argv = ["unused-output", args.userAgent, args.subreddit, args.query];
  for (const [approval, error] of [["--unapproved", /Usage/], ["--authorized", /OAuth token/]]) {
    const result = spawnSync(process.execPath, [cli, approval, ...argv], { input: "", encoding: "utf8", timeout: 3000 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
    assert.equal(result.stdout, "");
  }
});
