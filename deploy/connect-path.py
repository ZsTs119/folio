#!/usr/bin/env python3
"""Keep the Folio import in the existing note-test site, without touching other routes."""
from pathlib import Path
import fcntl
import os
import re
import subprocess
import sys
import tempfile


ROOT = Path("/data/zhangxuetan/folio")
CADDY = Path("/etc/caddy")
SITE = CADDY / "patchnote-note-test.caddy"
SNIPPET = CADDY / "folio-routes.inc"
ENTRY = "import folio-routes.inc"
HOST = "note-test.patch-x.cn {"


def check(path, expected):
    code = subprocess.check_output([
        "curl", "--max-time", "8", "-sS", "-w", "%{http_code}",
        "--resolve", "note-test.patch-x.cn:443:127.0.0.1",
        "-o", "/dev/null", "https://note-test.patch-x.cn" + path,
    ], text=True)
    if int(code) != expected:
        raise RuntimeError(f"Unexpected response for {path} ({code})")


def verify():
    for path, expected in (("/readyz", 200), ("/folio", 308), ("/folio/", 200),
                           ("/folio/api/v1/health", 200), ("/folio/api/v1/me", 401)):
        check(path, expected)


def install(data, path):
    with tempfile.NamedTemporaryFile(dir=CADDY, delete=False) as f:
        f.write(data)
        os.fchmod(f.fileno(), 0o644)
    os.replace(f.name, path)


def connect():
    if os.getuid() != 0 or not (ROOT / ".folio").is_file():
        raise SystemExit("Unexpected host or account")
    if not SITE.is_file() or SITE.is_symlink() or SNIPPET.is_symlink():
        raise SystemExit("Unexpected Caddy path")
    before = SITE.read_bytes()
    text = before.decode("utf8")
    previous = SNIPPET.read_bytes() if SNIPPET.exists() else None
    snippet = (ROOT / "current/deploy/folio-routes.caddy").read_bytes()
    if previous and not previous.startswith(b"# Folio "):
        raise SystemExit("Existing snippet belongs to a different site")
    if text.count(HOST) != 1 or text.count(ENTRY) > 1:
        raise SystemExit("Unexpected Caddy site definition")
    if ENTRY in text:
        if not re.search(re.escape(HOST) + r"\n[ \t]+" + re.escape(ENTRY) + r"[ \t]*\n", text):
            raise SystemExit("Folio import is not in the expected site")
        candidate = before
    else:
        if "/folio/" in text or HOST + "\n" not in text:
            raise SystemExit("Conflicting Folio path")
        check("/folio/", 404)
        check("/folio/api/v1/health", 404)
        candidate = text.replace(HOST + "\n", HOST + "\n\t" + ENTRY + "\n", 1).encode()
    if previous == snippet and candidate == before:
        verify()
        print("Folio route already verified")
        return
    backup = Path(tempfile.mkdtemp(prefix="folio-path-", dir=ROOT / "staging"))
    (backup / SITE.name).write_bytes(before)
    if previous is not None:
        (backup / SNIPPET.name).write_bytes(previous)
    if SITE.read_bytes() != before or (SNIPPET.read_bytes() if SNIPPET.exists() else None) != previous:
        raise SystemExit("Caddy files changed during preparation")
    try:
        if previous != snippet:
            install(snippet, SNIPPET)
        if candidate != before:
            install(candidate, SITE)
        subprocess.run(["caddy", "validate", "--config", str(CADDY / "Caddyfile"),
                        "--adapter", "caddyfile"], cwd=CADDY, check=True)
        subprocess.run(["systemctl", "reload", "caddy"], check=True)
        verify()
    except BaseException:
        if candidate != before and SITE.read_bytes() == candidate:
            install(before, SITE)
        if SNIPPET.exists() and SNIPPET.read_bytes() == snippet:
            if previous is None:
                SNIPPET.unlink()
            else:
                install(previous, SNIPPET)
        subprocess.run(["systemctl", "reload", "caddy"], check=True)
        raise
    print("Shared Folio route and Note ready checks passed")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("This command only installs or verifies /folio/")
    with (ROOT / "shared/site.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        connect()
