#!/usr/bin/env python3
"""One-time private test profile. Run on the Ubuntu test host as root."""
import argparse
import grp
import os
from pathlib import Path
import pwd
import subprocess
import yaml

P = Path("/data/zhangxuetan/folio")
ACCOUNT = "folio"
PROFILE = P / "shared/secrets/test.yaml"


def init(source):
    assert os.getuid() == 0
    if PROFILE.exists():
        raise SystemExit("Folio profile exists, leaving credentials unchanged")
    if P.exists() and (P.is_symlink() or not (P / ".folio").exists()):
        raise SystemExit("Unexpected Folio root, refusing to take ownership")
    # Read only the test profile. Never clone Note's server, payment or AI settings.
    if source.name not in (".config.note-test.yaml", ".config.yaml") or "patchx-note-server" not in source.parts:
        raise SystemExit("Expected the Note test server profile")
    try:
        note = yaml.safe_load(source.read_bytes())
        pg = note["postgres"]
        obj = note["ai_config_store"]
        assert obj["provider"] == "tos" and all(obj.get(k) for k in
                        ("endpoint", "region", "bucket", "access_key_id", "access_key_secret"))
        endpoint = "https://" + obj["endpoint"].removeprefix("https://").rstrip("/")
        assert endpoint.endswith(".volces.com")
        config = dict(
            listen="127.0.0.1:18674", web=str(P / "current/web"),
            work=str(P / "shared/work"), schema="folio_test", maxbytes=10737418240,
            secure=True, origins=["https://note-test.patch-x.cn:18673", "https://folio-test.patch-x.cn", "https://note-test.patch-x.cn"],
            postgres=dict(host=str(pg["host"]), port=int(pg["port"]), database=pg["database"],
                        username=pg["username"], password=pg["password"], ssl=pg["ssl_mode"]),
            tos=dict(endpoint=endpoint, region=obj["region"], bucket=obj["bucket"],
                     id=obj["access_key_id"], secret=obj["access_key_secret"],
                     prefix="folio/test/", direct=False))
    except Exception:
        raise SystemExit("Source profile is missing required fields")
    try:
        account = pwd.getpwnam(ACCOUNT)
        if account.pw_dir != str(P / "shared") or account.pw_shell != "/usr/sbin/nologin":
            raise SystemExit("Unexpected existing user")
    except KeyError:
        subprocess.run(["useradd","--system","--user-group","--no-create-home","--home-dir",
                        str(P / "shared"),"--shell","/usr/sbin/nologin",ACCOUNT],check=True)
        account = pwd.getpwnam(ACCOUNT)
    gid = grp.getgrnam(ACCOUNT).gr_gid
    os.umask(0o027)
    for d in [P, P/"shared",P/"shared/work",P/"shared/secrets",P/"releases",P/"staging"]:
        if d.is_symlink():
            raise SystemExit("unexpected link in Folio path")
        d.mkdir(exist_ok=True)
        os.chown(d, 0, gid)
        os.chmod(d, 0o750)
    os.chown(P/"shared/work",account.pw_uid,gid)
    os.chmod(P/"shared/work",0o700)
    (P/".folio").touch()
    with PROFILE.open("x",encoding="utf-8") as f:
        os.fchown(f.fileno(),0,gid)
        os.fchmod(f.fileno(),0o640)
        yaml.safe_dump(config,f)
    print("folio test paths and separate config ready")


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--source",required=True,type=Path)
    args=parser.parse_args()
    init(args.source)
