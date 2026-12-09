# External search probes from the API host

**Retrieved:** 2026-12-09 00:14-00:17 UTC. **Probe origin:** this developer WSL host (`lmeleshin-nb`), not the Hetzner production host. No token values were read or recorded; `SOURCEGRAPH_TOKEN` and `SOURCEGRAPH_ACCESS_TOKEN` were both absent. Public-service behavior can depend on egress IP and bot mitigation, so production-host equivalence is unverified. Confidence labels apply to the stated scope only.

## Findings

### Sourcegraph public streaming API

- **Observed (high):** anonymous `GET https://sourcegraph.com/.api/search/stream` returned HTTP 200 on this host. This refutes the single-source claim that anonymous access necessarily gets a bot-challenge 403, for this request and time; it does not establish access from Hetzner or that all anonymous queries avoid challenges. Raw headers/body: [`raw/sourcegraph-anon.txt`](raw/sourcegraph-anon.txt).
- **Observed (high):** query `context:global TODO count:2 timeout:10s` returned a real SSE stream. Events in this response were `filters`, `progress`, `matches`, `filters`, `progress`, `done`; the match payload was a JSON array of typed match objects, progress data was a JSON object with counters/duration/skips, and `done` had `{}`. `filters` and `matches` are repeated/streamed; completion was explicitly marked by final `progress` with `done:true`, then `done` event. **Not observed:** an `alert` event. The current docs name the event `alert` (singular), not `alerts` (plural).
- **Observed (moderate):** the count-bounded query completed with two matches and a final `done` event. The `timeout:10s` query expression was accepted, but this single ~4.7-second response does not prove that the timeout curtailed execution. **Documented (high):** `count:N` sets a match stop limit; search defaults to a 20-second timeout, `timeout:` changes it up to 60 seconds; `count:` without `timeout:` uses the maximum timeout. `display=` is different: it caps returned matches without stopping search.
- **Observed (moderate):** response had no rate-limit headers and no 429. **Not observed:** Sourcegraph rate-limit behavior/threshold. The stream documentation retrieved does not specify rate-limit headers or a public quota, so do not design around an assumed quota or retry policy from this probe.
- **Documented (high):** Sourcegraph's stream docs show the URL may be `https://sourcegraph.example.com` or `https://sourcegraph.com`; the path remains `/.api/search/stream`, and the request documentation says use the URL of the instance. This supports a configurable enterprise `baseUrl` using the same API contract at the documentation level. It is not a live enterprise-instance test; instance versions, auth, configuration and licensing can vary.
- **Implication:** Sourcegraph merits the #1972 spike as a configurable engine. Keep timeout/count explicit, parse the documented SSE stream incrementally, support repeated `filters`/progress/matches and terminal events, and treat alert/error payloads as documented-but-not-yet-seen. Test in production-region egress and with an authorized token before a production decision.

Sources: [stream API docs](https://sourcegraph.com/docs/api/stream-api) and [query syntax/limits](https://sourcegraph.com/docs/code-search/queries). The docs are one vendor source; the anonymous success is an independent live observation from this WSL egress.

### grep.app

- **Observed (high):** first and only request to `https://grep.app/api/search?q=useState&page=1` returned HTTP 429 with `X-Vercel-Mitigated: challenge`, a challenge error JSON body, and no `Retry-After`. This is a bot challenge, not evidence of a rate-limit quota or 429 backoff semantics. Raw evidence (challenge IDs/tokens redacted): [`raw/grep-app-1.txt`](raw/grep-app-1.txt).
- **Not observed:** successful JSON response schema, `f.repo` filtering, unindexed-repository semantics, or a genuine rate-limit response. The script was explicitly stopped after the 429; no retry/burst was made. Do not infer the schema from the challenge JSON.
- **Implication:** grep.app is currently an egress-dependent, unresolved candidate. Defer engine integration until a challenge-free, authorized/polite access path or independent successful sample is available. If retried later, first capture a successful unfiltered result, then one carefully scoped `f.repo` query against a known indexed and a known-unindexed repo; stop at any 429/challenge and honor any `Retry-After`.

### HTTP QUERY and API client

- **Documented (high):** [RFC 10008](https://www.rfc-editor.org/rfc/rfc10008.html), published June 2026, defines QUERY as a safe, idempotent request carrying query content in the body and requires a content type. Cloudflare's [Search for Agents docs](https://developers.cloudflare.com/ai-search/how-to/search-for-agents/) advertise `agent:method: QUERY`, accept plain-text body or JSON `{"q": ...}`, and also document GET with a `q` query parameter returning retrieved Markdown content.
- **Observed (high):** local loopback echo test using the API's dependency `undici@8.12.2` accepted `method: 'QUERY'` with a body; it received method `QUERY` and body `probe query body`. Script and output: [`scripts/query-echo.mjs`](scripts/query-echo.mjs), [`raw/query-echo.txt`](raw/query-echo.txt). This isolates client capability from endpoint support.
- **Observed in source (high):** API web transport imports `fetch` from `undici` (`apps/api/src/web/transport/http-client.ts:1-5`). Its current `WebRequestInit` expresses a body but no method (`:47-57`); `apps/api/src/web/transport/connection.ts:234-259` dispatches only GET without a body and POST with one. Thus Undici can send QUERY, but the existing web-read transport cannot express it as-is. The inbound content type/body path should not be confused with generic support for a method.
- **Recommended fallback ladder (inference, moderate):** (1) If the discovered metadata explicitly declares QUERY and the caller can send it, issue QUERY to its endpoint with the declared content type/body (Cloudflare supports text/plain and JSON `{q}`). (2) If QUERY is unavailable, use GET only where that endpoint's published contract explicitly gives a GET mapping—Cloudflare does: encode the query in its `{query}`/`q` parameter. (3) If GET is unsupported, the URL is too long (e.g. 414), or the endpoint only documents QUERY, do not silently substitute POST or invent a GET parameter; report this source as unavailable and continue via the ordinary search engine pool / separately discovered supported source. POST is not a safe-semantic equivalent and should only be used when the endpoint itself documents it.

## Direct answers and engine-pool effect

| Ticket question | Answer from this probe | Confidence |
| --- | --- | --- |
| Sourcegraph anonymous vs token | Anonymous access succeeded here; no token was present, so authenticated behavior remains untested. | High for observed request; low for other egress |
| SSE events | Observed `filters`, `progress`, `matches`, `done`; docs also specify `alert` (singular). | High / documented |
| `count:` and `timeout:` | Observed `count:2`; docs establish `count:N` and `timeout:` bounds and 20s default/60s max. | Moderate observed; high documented |
| Sourcegraph rate limit | No rate headers or 429 in one request; threshold/behavior unknown. | Low / unresolved |
| Enterprise `baseUrl` | Docs say instance URL + same relative endpoint; no live enterprise validation. | High documented |
| grep.app schema / `f.repo` | Unavailable: first request challenge-429'd; no JSON success sample; no filter probe. | Unresolved |
| grep.app 429 | Observed a Vercel challenge 429, not a confirmed quota rejection; stopped immediately. | High observation, unresolved semantics |
| QUERY client support | Undici 8.12.2 can send QUERY+body; current API wrapper hardcodes GET/POST and needs an intentional extension. | High |
| QUERY fallback | Prefer declared QUERY; then endpoint-documented GET mapping; otherwise skip, no generic POST shim. | Moderate inference |

**Pool recommendation (inference):** consider Sourcegraph for the #1972 spike with configurable base URL and bounded SSE handling, but gate launch on Hetzner-region anonymous/token checks and behavior under expected query load. Keep grep.app out of the viable pool pending successful evidence; a challenge is not a product-level failure but makes this host's probe inconclusive. Treat declared-method web search as a separate capability: extend the transport deliberately if product scope requires QUERY; do not imply that changing the underlying library is sufficient.

## Method and evidence limits

The HTTP script uses Python's standard-library client, sends one Sourcegraph request, and would issue at most three grep.app requests spaced by two seconds, stopping immediately on 429. It stopped after the first grep.app response. Response bodies are capped at 16,000 bytes; none of the saved bodies were truncated. The local echo test is on loopback and tests client serialization, not Cloudflare acceptance. No production-host, authenticated Sourcegraph, enterprise, real rate-limit, successful grep.app, or `f.repo` results were observed.
