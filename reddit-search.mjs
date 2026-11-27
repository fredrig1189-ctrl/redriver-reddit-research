import { createHash } from "node:crypto";
import { Agent, fetch } from "undici";
import { createPublicLookup } from "./public-lookup.mjs";

const client = new Agent({ connect: { lookup: createPublicLookup() } });
const maxResponseBytes = 1024 * 1024;
const origin = "https://oauth.reddit.com";
const resultLimit = 5;

function publicListingUrl(path, subreddit) {
  if (typeof path !== "string" || path.length > 512) return;
  const match = /^\/r\/([A-Za-z0-9_]{2,21})\/comments\/[a-z0-9]+\/(?:[A-Za-z0-9_-]+\/?)?$/.exec(path);
  if (match?.[1].toLowerCase() === subreddit.toLowerCase() && match[0] === path) {
    return "https://www.reddit.com" + path;
  }
}

export function redditRequest({ userAgent, subreddit, query }, token) {
  if (typeof token !== "string" || token.length < 8 || token.length > 4096 || /[^!-~]/.test(token)) {
    throw new Error("Supply a valid short-lived OAuth token via stdin");
  }
  if (typeof userAgent !== "string" || userAgent.length < 10 || userAgent.length > 160 || /[^\x20-\x7e]/.test(userAgent) ||
      typeof subreddit !== "string" || subreddit.length < 2 || subreddit.length > 21 || /[^A-Za-z0-9_]/.test(subreddit) ||
      typeof query !== "string" || !query.trim() || query.length > 160 || /[\p{C}]/u.test(query)) {
    throw new Error("Supply the approved Reddit user agent, one subreddit and one short public query");
  }
  if ([userAgent, subreddit, query].some(value => value.includes(token))) {
    throw new Error("Unexpected credential in request parameters");
  }
  const endpoint = new URL("/r/" + subreddit + "/search", origin);
  endpoint.search = new URLSearchParams({
    q: query, restrict_sr: "on", limit: String(resultLimit), sort: "relevance"
  });
  return { endpoint, headers: { accept: "application/json", "user-agent": userAgent,
    authorization: "Bearer " + token } };
}

function project(payload, subreddit) {
  if (!Array.isArray(payload?.data?.children)) throw new Error("Invalid Reddit search response");
  return payload.data.children.slice(0, resultLimit).flatMap(entry => {
    const row = entry?.data;
    const url = publicListingUrl(row?.permalink, subreddit);
    if (entry?.kind !== "t3" || !url || typeof row.title !== "string" ||
        typeof row.subreddit !== "string" || row.subreddit.toLowerCase() !== subreddit.toLowerCase() ||
        row.over_18 !== false) return [];
    return [{ title: row.title.slice(0, 240), url,
      created_utc: Number.isFinite(row.created_utc) ? row.created_utc : undefined }];
  });
}

export async function searchReddit(args, token, dispatcher = client) {
  const { endpoint, headers } = redditRequest(args, token);
  let response;
  try {
    response = await fetch(endpoint, { method: "GET", headers, dispatcher, redirect: "manual",
      signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new Error("Reddit connection failed or timed out");
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error("Reddit returned HTTP " + response.status);
  }
  const media = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (media !== "application/json" || !response.body ||
      Number(response.headers.get("content-length")) > maxResponseBytes) {
    await response.body?.cancel();
    throw new Error("Unexpected Reddit media type or response size");
  }
  const chunks = [];
  let bytes = 0;
  try {
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > maxResponseBytes) break;
      chunks.push(chunk);
    }
  } catch {
    throw new Error("Reddit response could not be read or timed out");
  }
  if (bytes > maxResponseBytes) throw new Error("Reddit response exceeds 1 MiB");
  const body = Buffer.concat(chunks);
  let text;
  let payload;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    payload = JSON.parse(text);
  } catch {
    throw new Error("Invalid Reddit JSON");
  }
  if (text.includes(token)) throw new Error("Unexpected credential in Reddit response");
  const data = project(payload, args.subreddit);
  if (data.some(row => row.title.includes(token) || row.url.includes(token))) {
    throw new Error("Unexpected credential in Reddit response");
  }
  return { operation: "reddit-search", endpoint: endpoint.origin + endpoint.pathname,
    retrieved_at: new Date().toISOString(), source_sha256: createHash("sha256").update(body).digest("hex"),
    bytes, data };
}
