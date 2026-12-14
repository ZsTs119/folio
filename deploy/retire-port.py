#!/usr/bin/env python3
"""One-time retirement of the previous dedicated 18673 site, after browser verification."""
from pathlib import Path
import fcntl
import hashlib
import os
import subprocess
import tempfile
import time

import yaml


ROOT = Path("/data/zhangxuetan/folio")
CADDY = Path("/etc/caddy")
MAIN = CADDY / "Caddyfile"
OLD = CADDY / "folio-test.caddy"
IMPORT = b"import folio-test.caddy"
# Fingerprint of the exact dedicated-port configuration installed by the original release.
OLD_SHA = "265f84a6ec2bb9a71c46ef4098f5d3cd520566fbc37384cbffc9260a8d35cab9"


def without_old_import(data):
    lines = data.splitlines(keepends=True)
    matches = [i for i, line in enumerate(lines) if line.strip() == IMPORT]
    if not matches and b"folio-test.caddy" not in data:
        return data
    if len(matches) != 1 or data.count(b"folio-test.caddy") != 1:
        raise ValueError("Unexpected legacy import")
    del lines[matches[0]]
    return b"".join(lines)


def listening():
    return bool(subprocess.check_output(["ss", "-Hltn", "sport = :18673"], text=True).strip())


def verify_shared_site():
    subprocess.run(["python3", "-B", str(ROOT / "current/deploy/connect-path.py")], check=True)


def update(data):
    with tempfile.NamedTemporaryFile(dir=CADDY, delete=False) as f:
        f.write(data)
        os.fchmod(f.fileno(), 0o644)
    candidate = Path(f.name)
    try:
        subprocess.run(["caddy", "validate", "--config", str(candidate), "--adapter", "caddyfile"],
                       cwd=CADDY, check=True)
        return candidate
    except BaseException:
        candidate.unlink(missing_ok=True)
        raise


def verify_after_reload():
    for path, expected in (("/readyz", 200), ("/folio", 308), ("/folio/", 200),
                           ("/folio/api/v1/health", 200), ("/folio/api/v1/me", 401)):
        actual = subprocess.check_output([
            "curl", "--max-time", "8", "-sS", "-w", "%{http_code}",
            "--resolve", "note-test.patch-x.cn:443:127.0.0.1", "-o", "/dev/null",
            "https://note-test.patch-x.cn" + path,
        ], text=True)
        if int(actual) != expected:
            raise RuntimeError("Shared route check failed")
    for _ in range(10):
        if not listening():
            return
        time.sleep(0.3)
    raise RuntimeError("Dedicated listener still active")


def retire():
    if MAIN.is_symlink() or OLD.is_symlink() or not MAIN.is_file():
        raise SystemExit("Unexpected Caddy path")
    before = MAIN.read_bytes()
    after = without_old_import(before)
    if after == before:
        verify_after_reload()
        print("Legacy listener already offline")
        return
    old = OLD.read_bytes()
    if hashlib.sha256(old).hexdigest() != OLD_SHA:
        raise SystemExit("Dedicated site changed, refusing to remove it")
    saved = Path(tempfile.mkdtemp(prefix="folio-port-", dir=ROOT / "staging"))
    (saved / MAIN.name).write_bytes(before)
    (saved / OLD.name).write_bytes(old)
    candidate = update(after)
    try:
        if MAIN.read_bytes() != before or OLD.read_bytes() != old:
            raise SystemExit("Caddy changed during preparation")
        os.replace(candidate, MAIN)
        try:
            subprocess.run(["systemctl", "reload", "caddy"], check=True)
            verify_after_reload()
            if OLD.read_bytes() != old or MAIN.read_bytes() != after:
                raise RuntimeError("Caddy changed during verification")
            OLD.unlink()
        except BaseException:
            if MAIN.read_bytes() == after and OLD.exists() and OLD.read_bytes() == old:
                os.replace(update(before), MAIN)
                subprocess.run(["systemctl", "reload", "caddy"], check=True)
            raise
    finally:
        candidate.unlink(missing_ok=True)
    print("Retired Folio port 18673, verified /folio/ and original /readyz")


if __name__ == "__main__":
    if os.getuid() != 0 or not (ROOT / ".folio").is_file():
        raise SystemExit("Unexpected host or account")
    with (ROOT / "shared/release.lock").open("a") as release:
        fcntl.flock(release, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            cfg = yaml.safe_load((ROOT / "shared/secrets/test.yaml").read_bytes())
            ready = (cfg["origins"] == ["https://note-test.patch-x.cn"]
                     and cfg["schema"] == "folio_test" and cfg["tos"]["prefix"] == "folio/test/"
                     and cfg["tos"]["direct"] is True)
        except Exception:
            raise SystemExit("Invalid profile")
        if not ready:
            raise SystemExit("Verify direct upload on the shared origin first")
        verify_shared_site()
        with (ROOT / "shared/site.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            retire()
