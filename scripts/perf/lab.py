"""Local-only Folio benchmark. Requires a fresh, marked cluster and the real Folio binary."""
import argparse
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess

from fixtures import SEED, guard, media_rows

SIZES = (1000, 10000, 50000, 100000)
PROFILES = {f"{name}{n}": (name, n) for name in ("flat", "tree", "media") for n in SIZES
            if name == "flat" or n <= 10000}
# Write journeys never share a database with the immutable reference profiles.
TRANSFER_PROFILES = tuple(s + "10000" for s in (
    "batch", "soak", "flow", "retry", "repeat", "normal", "final", "review"
))
for profile in TRANSFER_PROFILES:
    PROFILES[profile] = ("media", 10000)
PROFILES["compat1000"] = ("flat", 1000)
PORTS = {"base": 18771, "candidate": 18772}
DATABASE = re.compile(r"^folio_m0_(base|candidate)_(?:" + "|".join(map(re.escape, PROFILES)) + r")$")
USER = "folio_ci"
HOST = "127.0.0.1"
PORT = 55487
ROOT_ID = 100
FOLDER = 105
FIRST = 1048576


def check(ok, msg):
    if not ok:
        raise SystemExit(msg)


def query(db, sql, *, input_data=True):
    check(db == "postgres" or DATABASE.fullmatch(db), "Refusing a non-benchmark database")
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG") and k != "FOLIO_BENCH_PASSWORD"}
    env.update(PGPASSWORD=os.environ["PGPASSWORD"], PGCONNECT_TIMEOUT="4", PGSSLMODE="disable",
               PGCLIENTENCODING="UTF8", PGAPPNAME="folio_synthetic")
    args = ["psql", "-X", "-w", "-qtA", "-h", HOST, "-p", str(PORT), "-U", USER, "-d", db,
            "-v", "ON_ERROR_STOP=1"]
    if not input_data:
        args += ["-c", sql]
    proc = subprocess.run(args, input=sql.encode() if input_data else None, env=env,
                          capture_output=True, timeout=180)
    if proc.returncode:
        # Do not log COPY data, connection strings or expanded queries.
        raise SystemExit(f"Benchmark SQL failed (exit {proc.returncode})")
    return proc.stdout.decode("utf8").replace("\r\n", "\n").strip()


def safe_cluster(root):
    check(os.environ.get("PGPASSWORD") and len(os.environ["PGPASSWORD"]) >= 16, "Missing dedicated cluster key")
    data = query("postgres", """select current_setting('data_directory')
        where current_user='folio_ci' and inet_server_addr()='127.0.0.1'::inet
        and inet_server_port()=55487 and current_setting('listen_addresses')='127.0.0.1'""")
    check(data and Path(data).resolve() == root / "pg" and (root / "pg").resolve() == root / "pg",
          "Not the dedicated cluster")
    dbs = query("postgres", "select datname from pg_database where not datistemplate").splitlines()
    check(all(name == "postgres" or DATABASE.fullmatch(name) or re.fullmatch(r"folio_ci_[0-9a-f]{32}", name)
              for name in dbs), "Unexpected shared database")
    return dbs


def key(i):
    return f"{i:032x}"


def config(root, variant, name, web):
    port = PORTS[variant]
    check(web.is_dir() and (web / "index.html").is_file() and root in web.resolve().parents, "Missing local UI")
    return {"listen": f"{HOST}:{port}", "work": str(root / "media"), "web": str(web),
            "origins": [f"http://{host}:{port}" for host in (HOST, "localhost")],
            "schema": "folio_dev", "secure": False,
            "postgres": {"host": HOST, "port": PORT, "username": USER, "database": name,
                         "password": os.environ["PGPASSWORD"], "ssl": "disable"}}


def create(root, variant, profile, rows, dbs):
    mode, n = PROFILES[profile]
    name = f"folio_m0_{variant}_{profile}"
    check(name not in dbs, "Refusing to populate an existing database")
    conf = root / "private" / f"{variant}-{profile}.json"
    binary = root / ("folio-" + variant + (".exe" if os.name == "nt" else ""))
    check(binary.is_file() and not conf.exists(), "Missing benchmark build or configuration already exists")
    check(len(os.environ.get("FOLIO_BENCH_PASSWORD", "")) >= 16, "Missing disposable sign-in")
    cfg = config(root, variant, name, root / variant / "web" / "dist")
    with conf.open("x", encoding="utf8") as f:
        json.dump(cfg, f)
    os.chmod(conf, 0o600)
    query("postgres", "CREATE DATABASE " + name + " TEMPLATE template0", input_data=False)
    subprocess.run([str(binary), "migrate", "-config", str(conf)], check=True)
    subprocess.run([str(binary), "bootstrap", "-config", str(conf), "-account", "benchadmin", "-name", "合成管理"],
                   input=(os.environ["FOLIO_BENCH_PASSWORD"] + "\n").encode(), check=True)
    lines = io.StringIO()
    lines.write("""BEGIN;
SET LOCAL search_path=folio_dev;
SET LOCAL statement_timeout='90s';
DO $$ BEGIN
IF current_schema() <> 'folio_dev' OR EXISTS (SELECT 1 FROM folio_assets)
  OR (SELECT count(*) FROM folio_users) <> 1
  OR NOT EXISTS (SELECT 1 FROM folio_users WHERE account='benchadmin')
  THEN RAISE EXCEPTION 'Not a new benchmark instance'; END IF;
END $$;
UPDATE folio_users SET id=lpad(to_hex(1),32,'0'), must_change=false,
    preferences='{"theme":"light","liveWallpaper":false,"hideTips":true,"exploreV11":{"page":6,"completed":true,"tips":[]}}';
INSERT INTO folio_users(id,account,name,password_hash,role,must_change,color,preferences)
SELECT lpad(to_hex(i),32,'0'), 'bench'||i, '合成成员 '||i, password_hash, 'member',false,i%6,preferences
FROM folio_users,generate_series(2,5) i;
CREATE TEMP TABLE pool(idx integer primary key,digest text,key text,bytes bigint,mime text,kind text,w int,h int,duration int,audio boolean,ext text) ON COMMIT DROP;
COPY pool FROM STDIN WITH (FORMAT csv);
""")
    writer = csv.writer(lines, lineterminator="\n")
    for r in rows:
        writer.writerow([r[k] for k in ("number", "digest", "key", "size", "mime", "kind", "w", "h", "duration")]
                        + [r.get("audio", False), r["ext"]])
    lines.write("""\\.
ANALYZE pool;
INSERT INTO folio_blobs(digest,object_key,bytes,mime,kind,state,width,height,duration_ms,details)
 SELECT digest,key,bytes,mime,kind,'ready',w,h,duration,
 CASE WHEN kind='video' THEN jsonb_build_object('tracks',audio::int,'video','h264')
 WHEN kind='audio' THEN '{"tracks":1,"codec":"pcm_s16le","rate":"44100","channels":1}'::jsonb ELSE '{}'::jsonb END FROM pool;
COPY folio_asset_variants(digest,variant,object_key,mime,bytes) FROM STDIN WITH (FORMAT csv);
""")
    for row in rows:
        for v in row["variants"]:
            writer.writerow([row["digest"], *v])
    lines.write("\\.\n")
    for i, label in enumerate(("海岸项目", "品牌片", "海边拍摄", "风景空镜", "灯塔特写", "未剪镜头")):
        parent = "NULL" if i == 0 else "'" + key(ROOT_ID + i - 1) + "'"
        lines.write(f"INSERT INTO folio_folders(id,parent_id,name,owner_id) VALUES"
                    f"('{key(ROOT_ID+i)}',{parent},'{label}','{key(2)}');\n")
    folder = "'" + key(FOLDER) + "'"
    if mode == "tree":
        lines.write(f"""INSERT INTO folio_folders(id,parent_id,name,owner_id)
SELECT lpad(to_hex(1000+i),32,'0'),'{key(FOLDER)}','外景分组 '||lpad(i::text,3,'0'),'{key(2)}'
FROM generate_series(0,99) i;
""")
        folder = "lpad(to_hex(1000+(i-1)%100),32,'0')"
    lines.write(f"""INSERT INTO folio_folders(id,name,owner_id) VALUES
 ('{key(106)}','空白对照','{key(2)}'),('{key(107)}','接收目录','{key(2)}');
INSERT INTO folio_tags(id,name,color) VALUES ('{key(31)}','灯塔','#2878ff'),('{key(32)}','实拍','#209879'),('{key(33)}','海边','#209879');
INSERT INTO folio_assets(id,folder_id,name,digest,owner_id,note,status,created_at,updated_at,title,original_name,code,source,purpose,sound,limits,clips)
SELECT lpad(to_hex({FIRST}+i),32,'0'),{folder},
 'HYB-'||lpad(i::text,6,'0')||'_海岸外景_第一机位_'||CASE WHEN i%97=0 THEN '江面反光' ELSE '礁石浪花' END||'.'||ext,
 digest, lpad(to_hex(2+(i-1)%4),32,'0'),
 CASE WHEN i%17=0 THEN '日落特写' ELSE '合成测试样本' END,
 CASE WHEN i%23=0 THEN 'candidate' WHEN i%11=0 THEN 'approved' ELSE 'none' END,
 timestamptz '2026-12-14 09:00:00+08'-((i-1)/7)*interval '1 second',
 timestamptz '2026-12-14 09:00:00+08'-((i-1)/7)*interval '1 second',
 CASE WHEN i%13=0 THEN '海边芦苇在落日余晖中摇曳的特写镜头 '||i ELSE '' END,
 'Capture_'||i||'.'||ext,'HYB-'||lpad(i::text,6,'0'),'合成样本','后期测试',
 CASE WHEN audio THEN '同期声' ELSE '' END,'仅供本地试验',
 CASE WHEN kind='video' AND i%5=0 THEN '[{{"start":1,"end":3,"label":"画面参考"}}]'::jsonb ELSE '[]'::jsonb END
FROM generate_series(1,{n}) i JOIN pool ON pool.idx=(i-1)%{len(rows)}+1;
INSERT INTO folio_asset_tags(asset_id,tag_id)
 SELECT lpad(to_hex({FIRST}+i),32,'0'),lpad(to_hex(tag),32,'0')
 FROM generate_series(1,{n}) i CROSS JOIN (values(31,3),(32,5),(33,2)) x(tag,k) where i%k=0;
INSERT INTO folio_favorites(user_id,asset_id)
 SELECT '{key(2)}',lpad(to_hex({FIRST}+i),32,'0') FROM generate_series(1,{n}) i WHERE i%29=0;
INSERT INTO folio_collections(id,name,owner_id,team,editable)
VALUES ('{key(40)}','顺序检查','{key(2)}',true,false),('{key(41)}','验收私有','{key(3)}',false,false);
INSERT INTO folio_collection_members(collection_id,user_id) VALUES ('{key(40)}','{key(3)}');
INSERT INTO folio_collection_items(collection_id,asset_id,position)
 SELECT '{key(40)}',lpad(to_hex({FIRST}+i),32,'0'),{n}-i FROM generate_series(1,{n}) i WHERE i%3=0;
INSERT INTO folio_collection_items(collection_id,asset_id,position) VALUES ('{key(41)}','{key(FIRST+1)}',1);
COMMIT;
ANALYZE;
""")
    query(name, lines.getvalue())


def verify(name, profile, rows):
    mode, n = PROFILES[profile]
    counts = query(name, """set search_path=folio_dev;
        select count(*),count(distinct digest),count(distinct folder_id),count(*) filter(where name like '%江面反光%'),
        (select count(*) from folio_jobs), (select count(*) from folio_uploads),
        (select count(*) from folio_users), (select count(*) from folio_restrictions) from folio_assets""")
    expected = [n, len(rows), 100 if mode == "tree" else 1, n//97, 0, 0, 5, 0]
    check(counts == "|".join(map(str, expected)), f"Non-pristine {profile} or counts differ ({counts})")
    actual = query(name, """set search_path=folio_dev;
        select id||':'||digest||':'||folder_id from folio_assets order by created_at desc, id""")
    truth = "\n".join(key(FIRST+i) + ":" + rows[(i-1) % len(rows)]["digest"] + ":"
                      + key(1000+(i-1)%100 if mode == "tree" else FOLDER) for i in range(1, n+1))
    check(truth == actual, "Unexpected order, identity, digest or parent")
    print(json.dumps({"database": name, "seed": SEED, "rows": n, "objects": len(rows), "counts": counts,
                      "truth": hashlib.sha256(truth.encode()).hexdigest()}), flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root")
    p.add_argument("variant", choices=PORTS)
    p.add_argument("operation", choices=["create", "verify"])
    p.add_argument("profiles", choices=PROFILES, nargs="+")
    args = p.parse_args()
    root = guard(args.root)
    for profile in args.profiles:
        dbs = safe_cluster(root)
        mode, n = PROFILES[profile]
        rows = media_rows(root, n if mode == "media" else 200)
        name = f"folio_m0_{args.variant}_{profile}"
        if args.operation == "create":
            create(root, args.variant, profile, rows, dbs)
        else:
            check(name in dbs, "Unknown fixture database")
        verify(name, profile, rows)


if __name__ == "__main__":
    main()
