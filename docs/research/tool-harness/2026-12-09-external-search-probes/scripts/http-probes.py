#!/usr/bin/env python3
"""Polite, bounded network probes; saves status, response headers, and body prefix."""
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import time

OUT = Path(__file__).resolve().parents[1] / "raw"
OUT.mkdir(exist_ok=True)
LIMIT = 16_000

def probe(name, url, headers=None):
    stamp = datetime.now(timezone.utc).isoformat()
    req = Request(url, headers=headers or {})
    try:
        with urlopen(req, timeout=25) as r:
            status, hdrs, body = r.status, r.headers, r.read(LIMIT + 1)
    except HTTPError as e:
        status, hdrs, body = e.code, e.headers, e.read(LIMIT + 1)
    except (URLError, TimeoutError) as e:
        (OUT / f"{name}.txt").write_text(f"timestamp: {stamp}\nrequest: {url}\nerror: {type(e).__name__}: {e}\n")
        print(name, "network-error", type(e).__name__)
        return
    text = body[:LIMIT].decode("utf-8", "replace")
    truncated = len(body) > LIMIT
    out = [f"timestamp: {stamp}", f"request: {url}", f"status: {status}", "headers:"]
    out.extend(f"  {k}: {v}" for k, v in hdrs.items())
    out += [f"body-truncated: {truncated}", "body:", text]
    (OUT / f"{name}.txt").write_text("\n".join(out) + "\n")
    print(name, status, "bytes", len(body), "truncated", truncated)

sg = "https://sourcegraph.com/.api/search/stream?" + urlencode({"q": "context:global TODO count:2 timeout:10s", "v": "V3"})
probe("sourcegraph-anon", sg, {"Accept": "text/event-stream", "User-Agent": "SteadExternalSearchResearch/1.0"})

# Three requests maximum, spaced and stopped immediately if the service asks us to slow down.
for idx, params in enumerate([
    {"q": "useState", "page": "1"},
    {"q": "useState", "page": "1", "filter[lang][0]": "TypeScript"},
    {"q": "useState", "page": "1", "f.repo": "github.com/stead/nonexistent-probe-repo"},
]):
    url = "https://grep.app/api/search?" + urlencode(params)
    probe(f"grep-app-{idx+1}", url, {"Accept": "application/json", "User-Agent": "SteadExternalSearchResearch/1.0"})
    # inspect saved status; do not continue after a 429.
    raw = (OUT / f"grep-app-{idx+1}.txt").read_text()
    if "status: 429" in raw:
        break
    if idx < 2:
        time.sleep(2)
