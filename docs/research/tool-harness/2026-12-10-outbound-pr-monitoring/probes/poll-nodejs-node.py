import json, subprocess, sys, time, urllib.request, urllib.error
TOK = subprocess.check_output(["gh", "auth", "token"]).decode().strip()
REPO = "nodejs/node"
ACTIVE = [68161, 67646, 68164, 68043, 68139]
QUIET = [66792, 66836, 66879]
PRS = ACTIVE + QUIET
ROUNDS = int(sys.argv[1]); GAP = int(sys.argv[2]); OUT = sys.argv[3]
etags = {}


def rest(path, etag=None):
    h = {"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json",
         "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "research-probe"}
    if etag:
        h["If-None-Match"] = etag
    req = urllib.request.Request("https://api.github.com" + path, headers=h)
    try:
        r = urllib.request.urlopen(req); return r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers, e.read()


def gql(q, v=None):
    d = json.dumps({"query": q, "variables": v or {}}).encode()
    req = urllib.request.Request("https://api.github.com/graphql", data=d,
                                 headers={"Authorization": "Bearer " + TOK, "User-Agent": "research-probe"})
    return json.loads(urllib.request.urlopen(req).read())


def rl():
    st, hd, b = rest("/rate_limit")
    j = json.loads(b)["resources"]
    return {"core": j["core"]["remaining"], "gql": j["graphql"]["remaining"]}


Q = """query($ids:[ID!]!){rateLimit{cost remaining} nodes(ids:$ids){... on PullRequest{number updatedAt headRefOid state reviewDecision
 comments(last:1){totalCount nodes{updatedAt lastEditedAt}}
 reviews(last:1){totalCount nodes{databaseId submittedAt state}}
 reviewThreads(first:30){totalCount nodes{isResolved comments(last:1){totalCount nodes{updatedAt}}}}
 commits(last:1){totalCount nodes{commit{oid statusCheckRollup{state contexts(first:40){totalCount nodes{__typename ... on CheckRun{databaseId status conclusion completedAt checkSuite{workflowRun{runAttempt}}} ... on StatusContext{context state}}}}}}}}}}"""

out = open(OUT, "a")


def log(o):
    out.write(json.dumps(o) + "\n"); out.flush()


q = "query{" + " ".join(
    f'p{n}:repository(owner:"nodejs",name:"node"){{pullRequest(number:{n}){{id}}}}' for n in PRS) + "}"
j = gql(q)
IDS = [j["data"][f"p{n}"]["pullRequest"]["id"] for n in PRS]
log({"t": time.time(), "ev": "start", "rl": rl()})
for r in range(ROUNDS):
    t = time.time()
    g = gql(Q, {"ids": IDS})
    snap = {}
    for n in g["data"]["nodes"]:
        c = n["commits"]["nodes"][0]["commit"]; sr = c["statusCheckRollup"]
        ctx = sr["contexts"]["nodes"] if sr else []
        runs = []
        for x in ctx:
            if x["__typename"] == "CheckRun":
                wr = (x.get("checkSuite") or {}).get("workflowRun") or {}
                runs.append((x.get("databaseId"), x.get("status"), x.get("conclusion"), wr.get("runAttempt")))
        runs.sort(key=lambda z: z[0] or 0)
        tu = [x["comments"]["nodes"][0]["updatedAt"] for x in n["reviewThreads"]["nodes"] if x["comments"]["nodes"]]
        snap[n["number"]] = {
            "updatedAt": n["updatedAt"], "head": n["headRefOid"], "commitOid": c["oid"],
            "commits": n["commits"]["totalCount"], "dec": n["reviewDecision"],
            "comments": n["comments"]["totalCount"], "lastComment": n["comments"]["nodes"],
            "reviews": n["reviews"]["totalCount"], "lastReview": n["reviews"]["nodes"],
            "threads": n["reviewThreads"]["totalCount"],
            "resolved": sum(1 for x in n["reviewThreads"]["nodes"] if x["isResolved"]),
            "threadReplies": [x["comments"]["totalCount"] for x in n["reviewThreads"]["nodes"]],
            "threadUpd": max(tu) if tu else None,
            "rollup": sr["state"] if sr else None,
            "ctxTotal": sr["contexts"]["totalCount"] if sr else 0, "ctx": runs}
    log({"t": t, "ev": "gql", "round": r, "cost": g["data"]["rateLimit"]["cost"], "snap": snap})
    for n in PRS:
        hsha = snap[n]["head"]
        for name, path in (("pull", f"/repos/{REPO}/pulls/{n}"),
                           ("checks", f"/repos/{REPO}/commits/{hsha}/check-runs?per_page=100"),
                           ("reviews", f"/repos/{REPO}/pulls/{n}/reviews")):
            key = (n, name, hsha if name == "checks" else "")
            st, hd, b = rest(path, etags.get(key))
            rec = {"t": time.time(), "ev": "rest", "round": r, "pr": n, "ep": name, "cond": key in etags,
                   "status": st, "rem": hd.get("x-ratelimit-remaining"), "used": hd.get("x-ratelimit-used")}
            if st == 200:
                etags[key] = hd.get("etag")
                jj = json.loads(b)
                if name == "pull":
                    rec.update(updated_at=jj["updated_at"], head=jj["head"]["sha"],
                               cc=[jj["comments"], jj["review_comments"], jj["commits"]])
                if name == "checks":
                    rec.update(total=jj["total_count"], ids=sorted(x["id"] for x in jj["check_runs"]))
                if name == "reviews":
                    rec["n"] = len(jj)
            log(rec)
    log({"t": time.time(), "ev": "rl", "round": r, "rl": rl()})
    if r < ROUNDS - 1:
        time.sleep(max(0, GAP - (time.time() - t)))
log({"t": time.time(), "ev": "end", "rl": rl()})
