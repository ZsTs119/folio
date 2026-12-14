#!/usr/bin/env python3
"""Install one host-specific import, leaving the Note application untouched."""
from pathlib import Path
import datetime
import os
import re
import shutil
import subprocess
import sys
import tempfile
import fcntl

root = Path("/data/zhangxuetan/folio")
caddy = Path("/etc/caddy")
site = caddy / "patchnote-note-test.caddy"
snippet = caddy / "folio-routes.inc"
entry = "import folio-routes.inc"
remove = sys.argv[1:] == ["remove"]
assert (root / ".folio").is_file() and os.getuid()==0
assert site.is_file() and not site.is_symlink() and not snippet.is_symlink()

def run(*args):
    subprocess.run(args,check=True,cwd=caddy)

def install(data,path):
    with tempfile.NamedTemporaryFile(dir=caddy,delete=False) as f:
        f.write(data)
        os.fchmod(f.fileno(),0o644)
    os.replace(f.name,path)

def check(path,expected):
    code = subprocess.check_output(["curl","--max-time","8","-sS","-w","%{http_code}",
        "--resolve","note-test.patch-x.cn:443:127.0.0.1","-o","/dev/null","https://note-test.patch-x.cn"+path],text=True)
    if int(code)!=expected:
        raise RuntimeError("Unexpected response for "+path+" "+code)

with (root / "shared/site.lock").open("a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    before=site.read_text()
    first="note-test.patch-x.cn {"
    if before.count(first)!=1 or ("/folio/" in before and entry not in before):
        raise SystemExit("Refusing to change unknown Caddy site")
    prev=snippet.read_bytes() if snippet.exists() else None
    if prev and not prev.startswith(b"# Folio"):
        raise SystemExit("Unexpected snippet owner")
    marker="\t"+entry+"\n"
    if entry not in before and not remove:
        check("/folio/",404)
        check("/folio/api/v1/health",404)
    candidate=before.replace(marker,"")
    if not remove:
        candidate=candidate.replace(first+"\n",first+"\n"+marker,1)
    backup=root/"staging"/datetime.datetime.now(datetime.timezone.utc).strftime("note-site-%Y%m%d-%H%M%S.backup")
    shutil.copy2(site,backup)
    os.chmod(backup,0o600)
    if site.read_text()!=before:
        raise SystemExit("Caddy site changed; run again")
    try:
        if not remove:
            install((root/"current/deploy/folio-routes.caddy").read_bytes(),snippet)
        install(candidate.encode(),site)
        run("caddy","validate","--config","/etc/caddy/Caddyfile","--adapter","caddyfile")
        run("systemctl","reload","caddy")
        check("/readyz",200)
        if not remove:
            check("/folio/",200)
            check("/folio/api/v1/health",200)
            check("/folio/api/v1/me",401)
        print("Folio route removal verified" if remove else "Folio path and Note ready checks passed")
    except BaseException:
        install(before.encode(),site)
        if prev:
            install(prev,snippet)
        run("systemctl","reload","caddy")
        raise
