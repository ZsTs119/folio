"""Serial loopback HTTP and query baselines. Never treat these values as a browser measurement."""
import argparse
import json
import math
import os
import time

import requests

from lab import (FIRST, FOLDER, ROOT_ID, HOST, PORTS, PROFILES, check, guard,
                 key, media_rows, query, safe_cluster, verify)


def quantile(times, percentile):
    return sorted(times)[max(0, math.ceil(percentile * len(times)) - 1)]


def summary(times):
    return {"n": len(times), "p50": quantile(times, .50), "p95": quantile(times, .95), "max": max(times)}


class Client:
    def __init__(self, variant, account="bench2"):
        self.origin = f"http://{HOST}:{PORTS[variant]}"
        self.s = requests.Session()
        self.s.trust_env = False
        self.s.headers.update({"X-Folio": "1", "Origin": self.origin, "Accept-Encoding": "identity"})
        self.post("/login", {"account": account, "password": os.environ["FOLIO_BENCH_PASSWORD"]})

    def get(self, route, args=None, status=200, view=None):
        start = time.perf_counter_ns()
        raw = self.s.get(self.origin + "/folio/api/v1" + route, params=args, timeout=50, allow_redirects=False,
                         headers={"X-Folio-View": view} if view else {})
        delta = time.perf_counter_ns() - start
        check(raw.status_code == status, f"GET {route.split('/')[1]} returned {raw.status_code}")
        start = time.perf_counter_ns()
        body = raw.json()
        return body, [round(delta / 1e6, 3), len(raw.content), round((time.perf_counter_ns() - start) / 1e6, 3)]

    def timed_post(self, route, value):
        start = time.perf_counter_ns()
        response = self.s.post(self.origin + "/folio/api/v1" + route, json=value, timeout=45, allow_redirects=False)
        delta = time.perf_counter_ns() - start
        check(response.status_code == 200, f"POST {route.split('/')[1]} returned {response.status_code}")
        start = time.perf_counter_ns()
        body = response.json()
        return body, [round(delta / 1e6, 3), len(response.content), round((time.perf_counter_ns() - start) / 1e6, 3)]

    def post(self, route, value):
        response = self.s.post(self.origin + "/folio/api/v1" + route, json=value, timeout=45, allow_redirects=False)
        check(response.status_code == 200, f"POST {route.split('/')[1]} returned {response.status_code}")
        return response.json()

    def close(self):
        try:
            self.post("/logout", {})
        finally:
            self.s.close()


def bench(root, variant, profile, count, walk, label):
    name = f"folio_m0_{variant}_{profile}"
    check(name in safe_cluster(root), "Unexpected database")
    mode, n = PROFILES[profile]
    blobs = media_rows(root, n if mode == "media" else 200)
    verify(name, profile, blobs)
    results = {}
    out = root / "measurements"
    out.mkdir(exist_ok=True)
    destination = out / f"{variant}-{profile}-{label}.json"
    check(not destination.exists(), "Keep previous outcomes, use a fresh run label")
    data = dict(variant=variant, profile=profile, counts=n, objects=len(blobs), samples=results,
                units=["http_ms", "response_bytes", "python_parse_ms"], failures=[], verified=False)
    c = Client(variant)
    try:
        def run(k, route, params, validate, times=count, method="GET", view=None):
            rows = []
            results[k] = {"samples": rows}
            for sample in range(times + 1):
                try:
                    payload, timing = (c.get(route, params, view=view) if method == "GET"
                                       else c.timed_post(route, params))
                    check(validate(payload), f"Fixture oracle mismatch for {k}")
                except (Exception, SystemExit) as exc:
                    data["failures"].append([k, sample, type(exc).__name__])
                    raise
                if sample:
                    rows.append(timing)
                else:
                    results[k]["warmup"] = timing
                del payload
            results[k].update(summary([r[0] for r in rows]), bytes=max(r[1] for r in rows))

        scope = {"folder": key(FOLDER)}
        if mode == "tree":
            scope["deep"] = "1"

        def items(ids, total):
            truth = [key(FIRST + i) for i in ids]
            return lambda p: p["total"] == total and [a["id"] for a in p["items"]] == truth

        check(c.get("/me")[0]["id"] == key(2), "Incorrect disposable session")
        check(query(name, "SELECT count(*) FROM folio_dev.folio_sessions WHERE expires_at>now()") != "0",
              "API does not point at the requested database")
        run("catalog", "/catalog", {},
            lambda p: next(f["total"] for f in p["folders"] if f["id"] == key(ROOT_ID)) == n
            and {i["id"] for i in p["collections"]} == {key(40)})
        run("first", "/assets", scope, items(range(1, 101), n))
        run("tail", "/assets", {**scope, "offset": n - 100}, items(range(n - 99, n + 1), n))
        run("name", "/assets", {**scope, "sort": "name"}, items(range(1, 101), n))
        run("search", "/assets", {**scope, "q": "江面反光"}, items(range(97, min(9700, n) + 1, 97), n // 97))
        run("filter", "/assets", {**scope, "type": "video,image,audio,pdf,text,zip,other",
                                  "tags": key(31) + "," + key(32)},
            items(range(15, min(1500, n) + 1, 15), n // 15))
        run("empty", "/assets", {**scope, "q": "不存在的字串"}, items([], 0))
        run("collection", "/assets", {"collection": key(40)},
            items(range(n - n % 3, n - n % 3 - 300, -3), n // 3))
        c.get("/assets", {"collection": key(41)}, status=404)
        target = n - 100 if n <= 10000 else (48000 if n == 50000 else 99900)
        target_id = key(FIRST + target)
        run("record", "/assets/" + target_id, {}, lambda a: a["id"] == target_id)
        if variant == "base":
            run("snapshot", "/assets", {**scope, "snapshot": "1"}, items(range(1, n + 1), n))
        else:
            window = {**scope, "window": "1"}
            run("window", "/assets", window, items(range(1, 101), n))
            offset = (target - 1) // 100 * 100
            run("locate", "/assets", {**window, "around": target_id},
                lambda p: p["index"] == target - 1 and p["offset"] == offset
                and items(range(offset + 1, offset + 101), n)(p))
            handle = c.get("/assets", window)[0]["view"]
            run("page", "/assets", {**window, "offset": n - 100}, items(range(n - 99, n + 1), n), view=handle)
            run("changes", "/changes", {"view": handle, "offsets": [0]},
                lambda p: p["total"] == n and p["incoming"] == 0 and not p.get("page") and not p["patch"],
                method="POST")
            ordered = [key(FIRST + i) for i in range(1, n + 1)]
            run("freeze", "/selections", {"view": handle},
                lambda p: p["total"] == n and p["selection"] and [e[0] for e in p["members"]] == ordered
                and all(len(e) == 4 and e[1] == 1 for e in p["members"]), method="POST")
        if walk:
            elapsed = []
            size = 0
            for start in range(0, target, 100):
                payload, timing = c.get("/assets", {**scope, "offset": start})
                check(items(range(start + 1, start + 101), n)(payload), "Unexpected ID at a page boundary")
                elapsed.append(timing[0])
                size += timing[1]
            data["linearControl"] = {"pageCount": len(elapsed), "http_ms_sum": round(sum(elapsed), 3),
                                     "bytes": size, "http_ms": elapsed}
        if n <= 10000:
            # Verify two forwards, a reverse and a tied sort boundary independently of query output.
            for point in (1, 100, 101, 150, 157, n // 2, n - 100, n):
                offset = point - 1
                row = c.get("/assets", {**scope, "offset": offset, "limit": 1})[0]
                check(items([point], n)(row), "Bad page boundary")
            sizes = sorted(range(1, n+1), key=lambda i: (-blobs[(i-1) % len(blobs)]["size"], i))
            oldest = sorted(range(1, n+1), key=lambda i: (-((i-1)//7), i))
            for order, truth in (("size", sizes), ("old", oldest)):
                for offset in (0, 100, n - 100):
                    row = c.get("/assets", {**scope, "sort": order, "offset": offset})[0]
                    check(items(truth[offset:offset+100], n)(row), "Bad order")
        data["verified"] = True
    finally:
        c.close()
        with destination.open("x", encoding="utf8") as f:
            json.dump(data, f, ensure_ascii=False)
    print(profile, "warm HTTP P95 ms, response bytes",
          "  ".join(f"{k}:{v['p95']}/{v['bytes']}" for k, v in results.items()))
    if walk:
        print("Separate linear control", len(elapsed), "requests", round(sum(elapsed), 1), "ms", size, "bytes")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("variant", choices=PORTS)
    parser.add_argument("profile", choices=PROFILES)
    parser.add_argument("--count", type=int, default=20, choices=range(1, 101))
    parser.add_argument("--walk", action="store_true")
    parser.add_argument("--label", type=int, default=1)
    a = parser.parse_args()
    bench(guard(a.root), a.variant, a.profile, a.count, a.walk, a.label)
