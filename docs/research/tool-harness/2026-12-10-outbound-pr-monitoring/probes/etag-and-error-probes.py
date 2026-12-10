import json, subprocess, time, urllib.request, urllib.error
TOK = subprocess.check_output(["gh", "auth", "token"]).decode().strip()
out = []


def rest(path, etag=None):
    h = {"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json", "User-Agent": "research-probe"}
    if etag:
        h["If-None-Match"] = etag
    try:
        r = urllib.request.urlopen(urllib.request.Request("https://api.github.com" + path, headers=h))
        return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def gql(q):
    req = urllib.request.Request("https://api.github.com/graphql", data=json.dumps({"query": q}).encode(),
                                 headers={"Authorization": "Bearer " + TOK, "User-Agent": "research-probe"})
    try:
        r = urllib.request.urlopen(req)
        return r.status, r.headers, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()[:300]


def note(label, st, hd, extra=""):
    out.append({"probe": label, "status": st, "etag": hd.get("etag"), "link": (hd.get("link") or "")[:120],
                "used": hd.get("x-ratelimit-used"), "extra": extra})


sha = json.loads(rest("/repos/nodejs/node/pulls/66879")[2])["head"]["sha"]
base = f"/repos/nodejs/node/commits/{sha}/check-runs?per_page=10"
s1, h1, b1 = rest(base + "&page=1"); note("p1", s1, h1)
s2, h2, b2 = rest(base + "&page=2"); note("p2", s2, h2)
s, h, b = rest(base + "&page=2", h1.get("etag")); note("p2 with p1 etag", s, h)
s, h, b = rest(base + "&page=2", h2.get("etag")); note("p2 with p2 etag", s, h)
s, h, b = rest(base + "&page=1", h2.get("etag")); note("p1 with p2 etag", s, h)
s, h, b = rest(base + "&page=1", h1.get("etag")); note("p1 with p1 etag", s, h)
# small repo pull ETag stability
s, h, b = rest("/repos/usestead/stead/pulls/2235"); e = h.get("etag"); note("stead pull full", s, h)
for i in range(3):
    s, h, b = rest("/repos/usestead/stead/pulls/2235", e); note(f"stead pull cond {i}", s, h)
# access errors
s, h, b = rest("/repos/usestead/does-not-exist-zz/pulls/1"); note("REST missing repo", s, h, b[:120].decode())
s, h, b = rest("/repos/nodejs/node/pulls/1/nonexistent-subresource"); note("REST bad path", s, h, b[:100].decode())
# GraphQL partial error
s, h, g = gql('{a:repository(owner:"nodejs",name:"node"){name} b:repository(owner:"usestead",name:"does-not-exist-zz"){name} rateLimit{cost}}')
out.append({"probe": "gql partial missing repo", "status": s, "body": g})
s, h, g = gql('{nodes(ids:["MDExOlB1bGxSZXF1ZXN0MQ==","bm90LWFuLWlk"]){__typename ... on PullRequest{number}} rateLimit{cost}}')
out.append({"probe": "gql nodes invalid id", "status": s, "body": g})
rem = rest("/rate_limit")[2]
out.append({"rl": json.loads(rem)["resources"]["core"]})
print(json.dumps(out, indent=1))
