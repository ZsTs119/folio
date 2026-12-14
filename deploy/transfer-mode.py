#!/usr/bin/env python3
"""Change the Folio test transfer mode only after scoped storage verification."""
from pathlib import Path
import fcntl
import grp
import os
import stat
import subprocess
import sys
import tempfile

import yaml


ROOT = Path("/data/zhangxuetan/folio")
PROFILE = ROOT / "shared/secrets/test.yaml"
APP = ROOT / "current/bin/folio"
ORIGINS = ["https://note-test.patch-x.cn"]
PREVIOUS_ORIGINS = [
    "https://note-test.patch-x.cn:18673",
    "https://folio-test.patch-x.cn",
    *ORIGINS,
]


def install(data):
    with tempfile.NamedTemporaryFile(dir=PROFILE.parent, delete=False) as f:
        os.fchown(f.fileno(), 0, grp.getgrnam("folio").gr_gid)
        os.fchmod(f.fileno(), 0o640)
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    return Path(f.name)


def check(command, config):
    result = subprocess.run(
        ["runuser", "-u", "folio", "--", str(APP), command, "-config", str(config)],
        text=True, capture_output=True, check=True, timeout=240,
    )
    return result.stdout


def restart():
    subprocess.run(["systemctl", "restart", "folio-api"], check=True, timeout=60)
    subprocess.run(
        ["curl", "--fail", "--silent", "--retry", "4", "--retry-connrefused",
         "--retry-delay", "1", "--max-time", "4", "--output", "/dev/null",
         "http://127.0.0.1:18674/folio/api/v1/health"],
        check=True,
    )


def switch(direct):
    if os.getuid() != 0 or not (ROOT / ".folio").is_file() or PROFILE.is_symlink():
        raise SystemExit("Unexpected machine, account or path")
    s = PROFILE.stat()
    if s.st_uid != 0 or s.st_gid != grp.getgrnam("folio").gr_gid or stat.S_IMODE(s.st_mode) != 0o640:
        raise SystemExit("Unexpected profile ownership")
    before = PROFILE.read_bytes()
    try:
        cfg = yaml.safe_load(before)
        if (cfg["schema"] != "folio_test" or cfg["tos"]["prefix"] != "folio/test/"
                or cfg["secure"] is not True or cfg["origins"] not in (ORIGINS, PREVIOUS_ORIGINS)):
            raise SystemExit("Unexpected Folio environment")
    except Exception:
        raise SystemExit("Invalid Folio profile")
    if direct:
        policy = check("check-storage", PROFILE)
        if "cors total rules 1 matches approved rule true" not in policy:
            raise SystemExit("Expected the scoped Folio PUT rule. No configuration changed.")
    unchanged = cfg["tos"].get("direct", False) is direct and cfg["origins"] == ORIGINS
    cfg["origins"] = ORIGINS
    cfg["tos"]["direct"] = direct
    candidate = install(yaml.safe_dump(cfg).encode("utf8"))
    try:
        check("check", candidate)
        if direct:
            proof = check("verify-private", candidate)
            required = ["PUT preflight 0 200 true", "signed part 0 200 CORS true",
                        "PUT preflight 1 403 false", "PUT preflight 2 403 false",
                        "non-PUT preflights not authorized", "unsigned GET 403",
                        "verified multipart, signed digest and ranged read"]
            if not all(line in proof for line in required):
                raise SystemExit("Storage verification incomplete. No configuration changed.")
        if PROFILE.read_bytes() != before:
            raise SystemExit("Profile changed during checks")
        if unchanged:
            print("Folio transfer configuration verified, no change")
            return
        os.replace(candidate, PROFILE)
        try:
            restart()
        except BaseException:
            os.replace(install(before), PROFILE)
            restart()
            raise
    finally:
        candidate.unlink(missing_ok=True)
    print("Folio test transfer mode verified:", "shared HTTPS origin with PUT only" if direct else "relay")


if __name__ == "__main__":
    if sys.argv[1:] not in (["direct"], ["relay"]):
        raise SystemExit("Specify direct or relay")
    with (ROOT / "shared/release.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        switch(sys.argv[1] == "direct")
