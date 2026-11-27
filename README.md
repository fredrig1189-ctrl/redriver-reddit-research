# Red River read-only search for Reddit

Source package for Reddit Data API application review. Red River Inc. is the name of a personal, noncommercial hobby laboratory run by an individual using locally hosted AI assistants. The operator is requesting approval to run occasional searches of public subreddit discussions as leads for technical research, including software and infrastructure evaluation. The links help the operator identify community reports and decide what to verify against primary sources. Live use is contingent on Reddit approving this specific use, including the proposed local AI summarization, through the access route Reddit determines is appropriate. [Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy) · [Data API Terms](https://redditinc.com/policies/data-api-terms)

## What the software does

- Makes one HTTPS GET to the Reddit OAuth search endpoint for one approved public subreddit and one operator-entered query. It requests and examines at most five results, sorted by relevance, with subreddit restriction enabled. It performs no pagination, retries, scheduling, or redirect following.
- Keeps only explicitly non-adult post records with matching subreddit names and canonical post paths. The output contains a short title, direct Reddit permalink, and creation timestamp when supplied. It also includes the retrieval time, endpoint without the query, byte count, and upstream response SHA-256. The tool saves no response body, comment, author field, profile, voting data, or account information. There are no write actions or private-subreddit workflows.
- The operator may review the projected records and, if the approval covers this, pass those records to a locally running AI model to summarize themes and identify links for human follow-up. The input consists of the projected search records, and the internal summary cites direct Reddit links. The model is used for inference only. There is no training, fine-tuning, external model service, persistent vector index, or public redistribution in the proposed workflow. The connector does not invoke a model and this package contains no model integration.
- The request has a 12-second deadline and a 1 MiB response limit. It uses a fixed HTTPS origin and validates the addresses returned by DNS. It treats API results as untrusted data. Operators must use only approved public subreddits and public search terms and observe the limits in their approval. An HTTP 429 ends the run.

## Authentication and execution

The adapter accepts a short-lived OAuth access token issued for the approved app and flow, using the approved read-only grant. Token issuance and refresh take place separately. The operator supplies the registered User-Agent and passes the token over private standard input. The CLI does not take tokens as arguments, read them from environment variables, save them to files, or include them in output. The `--authorized` flag is the operator's acknowledgement of approval, not an authorization check against Reddit. [Data API Wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)

Install with Node.js 22.19 or newer.

```sh
npm ci --ignore-scripts
npm test
```

Tests use synthetic responses and disable network access in the HTTP mock. The following command is for use **only after approval**. The example uses Bash and placeholder query, subreddit and User-Agent values. Use the operator's approved values and keep shell tracing off.

```bash
mkdir -p -m 700 local-output
IFS= read -rs -p 'Approved OAuth token: ' reddit_access
printf '\n'
printf '%s\n' "$reddit_access" | node reddit-search-cli.mjs --authorized \
  local-output/search-001 'APPROVED_USER_AGENT' 'APPROVED_SUBREDDIT' 'public technical topic'
unset reddit_access
```

The CLI creates a new owner-readable/writable JSON file and refuses to replace an existing file. Select a fresh prefix and keep the directory outside any sync or backup workflow that prevents timely deletion.

## Retention and deletion

The proposed operating procedure is to delete the JSON and any Reddit-derived summaries, prompts, or model logs as soon as the immediate task ends and within 48 hours at the latest, or sooner if the approval requires. If a post is removed or deleted, promptly purge its title, link, and related copies or summaries. Stop use and remove stored data and derivatives if access terminates. Reddit's 48-hour guidance is a recommended routine purge interval, not a grace period for deleted content. [Data API Wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) · [Data API Terms](https://redditinc.com/policies/data-api-terms)

The CLI writes a local file. It provides no deletion monitor or automatic expiration. The operator is responsible for deletion, including copies in model sessions and reports. The review package contains synthetic test data only.

## Differences from the existing adapter

The standalone CLI drops the provider selector and retains the existing Reddit output fields and write-once behavior. It includes only the small public DNS guard and the two dependencies needed for Reddit. It also tightens argument and permalink validation, requires an explicit non-adult flag, rejects credential echoes in decoded output fields, and replaces transport error details with fixed messages. These filters can return fewer results than the original adapter.
