"""Verify a completed 500-item local transfer and inject a teammate's batches via Folio."""
import argparse
import hashlib
import time

from http_probe import Client
from lab import FIRST, PORTS, TRANSFER_PROFILES, check, guard, key, query, safe_cluster, media_rows
from upload_samples import generate


def verify_batch(root, name):
    expected = {n: (hashlib.sha256(data).hexdigest(), len(data)) for n, data in (generate(i) for i in range(1,501))}
    lines = query(name, f"""set search_path=folio_dev;
        select a.name,b.digest,b.bytes,b.object_key,b.state from folio_assets a join folio_blobs b using(digest)
         where a.folder_id='{key(107)}' and a.name like 'sample-%'""").splitlines()
    check(len(lines) == 500, "Not a completed test batch")
    for row in lines:
        filename, digest, size, path, state = row.split("|")
        check(state == "ready" and expected.pop(filename, None) == (digest, int(size)), "Uploaded metadata mismatch")
        obj = (root / "media" / "objects" / path).resolve(strict=True)
        check(root / "media" / "objects" in obj.parents and hashlib.sha256(obj.read_bytes()).hexdigest() == digest,
              "Uploaded file mismatch")
    orig = media_rows(root, 10000)
    original = query(name, f"""set search_path=folio_dev;
        select id,digest,folder_id,revision from folio_assets where folder_id='{key(105)}' order by id""")
    check(original.splitlines() == [f"{key(FIRST + i)}|{r['digest']}|{key(105)}|1" for i, r in enumerate(orig, 1)],
          "Unexpected change in initial rows")
    print("OK: 500 unique uploaded originals and 10000 pre-existing IDs/digests/parents/revisions")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root")
    p.add_argument("variant", choices=PORTS)
    p.add_argument("operation", choices=("verify","five","seven","pair"))
    p.add_argument("--profile", choices=TRANSFER_PROFILES, default="batch10000")
    args = p.parse_args()
    root = guard(args.root)
    name = "folio_m0_" + args.variant + "_" + args.profile
    check(name in safe_cluster(root), "Missing isolated batch database")
    if args.operation == "verify":
        check(args.profile != "flow10000", "Use the workflow integrity check for a mutable fixture")
        verify_batch(root, name)
        return
    start, end = {"five": (0,5), "seven": (5,12), "pair": (12,14)}[args.operation]
    check(query(name, f"""select count(*) from folio_dev.folio_sessions where user_id='{key(3)}'
             and expires_at>now()""") == "0", "The second actor must be idle")
    c = Client(args.variant, "bench3")
    try:
        base = 10000 if args.profile == "flow10000" else 500
        folder = key(105 if args.profile == "flow10000" else 107)
        check(c.get("/me")[0]["id"] == key(3), "Wrong test actor")
        check(c.get("/assets", {"folder": folder, "limit":1})[0]["total"] == base + start, "Unexpected inventory")
        check(query(name, f"""select count(*) from folio_dev.folio_sessions where user_id='{key(3)}'
             and expires_at>now()""") == "1", "Wrong local server")
        for i in range(start, end):
            data = f"Folio synthetic co-edit {i}".encode()
            item = {"name": f"new-{i:02}.txt", "itemKey": key(80000+i), "bytes": len(data), "folder": folder,
                    "digest": hashlib.sha256(data).hexdigest()}
            plan = c.post("/uploads/plan", {"items":[item]})["items"][0]
            check(not plan["missing"], "Unexpected upload requirement")
            session = c.post("/uploads",plan["input"])
            check(session["state"] == "open" and not session.get("direct"), "Unexpected upload state")
            url = "/uploads/" + session["id"]
            r = c.s.put(c.origin + "/folio/api/v1" + url + "/parts/1", data=data, timeout=20, allow_redirects=False)
            check(r.status_code == 200, "Part failed")
            result = c.post(url + "/finish",{})
            check(result.get("asset"), "No asset")
            if i in (start, end-1):
                print("confirmed", i+1, "at", time.time_ns()//1000000, flush=True)
        check(c.get("/assets", {"folder":folder,"limit":1})[0]["total"] == base + end, "Wrong total")
    finally:
        c.close()


if __name__ == "__main__":
    main()
