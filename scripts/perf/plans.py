"""Read-only EXPLAIN of Go query constants on marked synthetic databases."""
import argparse
import json
import re

from lab import FIRST, FOLDER, PROFILES, check, guard, key, query, safe_cluster


def literal(source, key_name, seen=()):
    # Only resolve Go raw string literals joined with other SQL constants.
    check(key_name not in seen, "recursive SQL constant")
    expr = re.search(r"(?ms)^const " + key_name + r" = (.*?)(?=\n(?:const |func |\n))", source)
    check(expr, "SQL constant unavailable")
    result = []
    parts = re.split(r"(\x60[^\x60]*\x60)", expr.group(1))
    for p in parts:
        if not p.strip():
            continue
        if p.startswith(chr(96)):
            result.append(p[1:-1])
        else:
            symbol = p.strip("+ ")
            if symbol:
                check(re.fullmatch(r"\w+", symbol), "Unexpected SQL expression")
                result.append(literal(source, symbol, (*seen, key_name)))
    return "".join(result)


def summarize(db, sql):
    check(sql.strip().lower().startswith(("select ", "with ")) and ";" not in sql, "Expected a read-only query")
    content = query(db, f"""begin read only;
        set local search_path=folio_dev;
        set local statement_timeout='45s';
        explain(analyze,buffers,format json,timing off) {sql};
        rollback;""")
    data = json.loads(content)[0]
    root = data["Plan"]
    nodes = []

    def collect(node):
        kind = node["Node Type"]
        loops = node.get("Actual Loops", 0)
        if (loops >= 100 or kind in ("Sort", "WindowAgg", "Aggregate", "Limit", "Recursive Union")
                or node.get("Relation Name") == "folio_assets" or node.get("Temp Written Blocks", 0) > 0):
            nodes.append([kind, node.get("Relation Name", ""), node.get("Actual Rows"), loops,
                          node.get("Sort Method", ""), node.get("Temp Written Blocks", 0)])
        for child in node.get("Plans", []):
            collect(child)

    collect(root)
    return {"ms": data["Execution Time"], "read": root["Shared Read Blocks"], "hit": root["Shared Hit Blocks"],
            "tmp": root["Temp Written Blocks"], "ops": nodes}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root")
    p.add_argument("profiles", choices=PROFILES, nargs="+")
    p.add_argument("--candidate", action="store_true")
    args = p.parse_args()
    variant = "candidate" if args.candidate else "base"
    root = guard(args.root)
    dbs = safe_cluster(root)
    source = (root / variant / "internal" / "folio" / "library.go").read_text(encoding="utf8")
    fields = literal(source, "assetFields").replace("$1", "'" + key(2) + "'")
    join = literal(source, "assetJoin")
    folders = literal(source, "folderStats")
    out = {}
    for profile in args.profiles:
        name = f"folio_m0_{variant}_{profile}"
        check(name in dbs, "Missing isolated sample")
        kind, n = PROFILES[profile]
        pred = " where a.trashed_at is null"
        if kind != "tree":
            pred += f" and a.folder_id='{key(FOLDER)}'"
        tail = " order by a.created_at desc,a.id"
        full = "select " + fields + ", count(*) over() as total " + join + pred + tail
        ids = "select a.id from folio_assets a" + pred + tail
        # These two controls keep the same order but exercise fewer columns and no per-row projections.
        shapes = {
            "folderStats": folders, "first": full + " limit 100", "last": full + f" limit 100 offset {n-100}",
            "snapshot": full, "ids": ids, "ids_last": ids + f" limit 100 offset {n-100}",
        }
        if args.candidate:
            table = " from folio_assets a" + pred + tail
            start = FIRST + n - 99
            members = ",".join("'" + key(i) + "'" for i in range(start, start + 100))
            shapes = {
                "folderStats": folders,
                "identities": "select a.id,a.revision" + table + " limit 250001",
                "lastDetails": "select " + fields + join + " where a.trashed_at is null and a.id=any(array[" + members + "])",
                "legacyFirstIDs": "select a.id,count(*) over()" + table + " limit 100",
                "legacyLastIDs": "select a.id,count(*) over()" + table + f" limit 100 offset {n-100}",
            }
        out[profile] = {k: summarize(name, sql) for k, sql in shapes.items()}
        print(profile, "ms / temp blocks / max loops",
              " ".join(f"{k} {v['ms']}/{v['tmp']}/{max([i[3] for i in v['ops']] or [0])}"
                       for k, v in out[profile].items()), flush=True)
    file = root / "measurements" / f"{variant}-plans.json"
    with file.open("x", encoding="utf8") as f:
        json.dump(out, f)


if __name__ == "__main__":
    main()
