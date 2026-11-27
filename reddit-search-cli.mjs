import { randomUUID } from "node:crypto";
import { writeFile, link, unlink } from "node:fs/promises";
import { searchReddit } from "./reddit-search.mjs";

async function save(output, metadata) {
  const pending = output + "." + randomUUID() + ".tmp";
  await writeFile(pending, JSON.stringify(metadata, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  try {
    await link(pending, output);
  } finally {
    await unlink(pending);
  }
}

const [approval, output, userAgent, subreddit, query, ...extra] = process.argv.slice(2);
try {
  if (approval !== "--authorized" || !output || !userAgent || !subreddit || !query || extra.length) {
    throw new Error("Usage: node reddit-search-cli.mjs --authorized OUTPUT_PREFIX USER_AGENT SUBREDDIT QUERY");
  }
  if (process.stdin.isTTY) throw new Error("Supply the OAuth token via private stdin");
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4098) throw new Error("Credential exceeds input limit");
    chunks.push(chunk);
  }
  const token = Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
  if (token && output.includes(token)) throw new Error("Unexpected credential in output path");
  const metadata = await searchReddit({ userAgent, subreddit, query }, token);
  const file = output + ".json";
  try {
    await save(file, metadata);
  } catch {
    throw new Error("Could not save the result to a new private output file");
  }
  console.log(JSON.stringify({ output: file, source_sha256: metadata.source_sha256 }));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
