"""Read-only Folio V1.1.1 handoff checks. No application, account or server required."""

from collections import Counter
from functools import lru_cache
from hashlib import sha256
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import struct
import subprocess
from urllib.parse import unquote, urlsplit


DOCS = Path(__file__).resolve().parent
REPO = DOCS.parents[1]
DESIGN = DOCS / "design"
DEMO = DESIGN / "prototype"
BOARDS = {"C01": "names", "P02": "incoming", "P03": "scrub", "S04": "images", "S05": "recovery"}
NUMBERS = dict(A=8, B=8, C=7, D=10, E=5)
REQUIREMENTS = [f"{key}{i:02}" for key, n in NUMBERS.items() for i in range(1, n + 1)]
METRICS = [f"T{i:02}" for i in range(1, 15)]


def check(condition, detail):
    if not condition:
        raise SystemExit(f"Handoff check failed: {detail}")


@lru_cache(None)
def read(path):
    return path.read_bytes().decode("utf-8")


@lru_cache(None)
def local(folder, path):
    target = (folder / path).resolve()
    check(REPO in target.parents and target.is_file(), f"missing or out-of-scope reference {path} from {folder}")
    return target


def check_scope():
    product = read(DOCS / "product.md")
    acceptance = read(DOCS / "acceptance.md")
    performance = read(DOCS / "performance.md")
    stages = read(DOCS / "plan.md")
    delivery = read(DOCS / "delivery.md")
    rows = re.findall(r'^\| <a id="([a-e]\d\d)"></a>\*\*(\w+)\*\* (.*?) \| (P\d) \| '
                      r'\[(M\d)\]\(plan.md#(m\d)\) \| .*?\(acceptance.md#v-([a-e]\d\d)\) \|$', product, re.M)
    cases = re.findall(r'^\| <a id="v-([a-e]\d\d)"></a>\[V-(\w+)\]\(product.md#(\w+)\) \| '
                       r'(M\d) · (.*?) \| (.*?) \| (.*?) \|$', acceptance, re.M)
    check([row[1] for row in rows] == REQUIREMENTS, "missing, repeated or misordered requirements")
    check([row[1] for row in cases] == REQUIREMENTS, "acceptance matrix coverage")
    check(Counter(row[3] for row in rows) == {"P0": 21, "P1": 16, "P2": 1}, "priority counts")
    referenced = set()
    for row, case in zip(rows, cases):
        anchor, key, label, priority, stage, phase, link = row
        check(anchor == link == case[0] == case[2] == key.lower(), f"{key} reciprocal links")
        check(stage.lower() == phase and (stage, label) == case[3:5], f"{key} phase or label")
        check((priority == "P2") == (key == "B08"), f"{key} priority")
        check(len(case[5]) > 12, f"{key} acceptance statement")
        metrics = re.findall(r'\[(T\d\d)\]\(performance.md#(t\d\d)\)', case[6])
        check(metrics and all(t in METRICS and t.lower() == a for t, a in metrics), f"{key} metric mapping")
        referenced.update(t for t, _ in metrics)
    check(referenced == set(METRICS), "unreferenced metrics")
    check(re.findall(r'^\| <a id="t\d\d"></a>(T\d\d) ', performance, re.M) == METRICS, "T01-T14")
    check(re.findall(r'^\| \[(T\d\d)\]\(performance.md#t\d\d\)', delivery, re.M) == METRICS, "results table")
    check(re.findall(r'^\| J(\d\d) ', acceptance, re.M) == [f"{i:02}" for i in range(1, 10)], "J01-J09")
    check(re.findall(r'^## M(\d) · ', stages, re.M) == list("0123456"), "M0-M6")
    print("Range OK: 38 paired cases, P0/P1/P2=21/16/1, 9 journeys, 14 metrics, 7 stages", flush=True)


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.ids, self.links, self.sections = set(), [], []
        self.feed(text)
        self.close()

    def handle_starttag(self, name, attrs):
        values = dict(attrs)
        if "id" in values:
            anchor = values["id"]
            check(anchor and anchor not in self.ids, f"duplicate HTML id {anchor}")
            self.ids.add(anchor)
        for key in ("href", "src"):
            if values.get(key):
                self.links.append(values[key])
        if name == "section":
            self.sections.append(values.get("id"))
        if name == "img":
            check(values.get("alt"), "design image missing a text description")


def markdown(path):
    content = read(path)
    ids = re.findall(r'<a id="([^"]+)">', content)
    check(len(ids) == len(set(ids)), f"repeated anchor in {path.name}")
    width = None
    for number, line in enumerate(content.splitlines(), 1):
        if not line.startswith("|"):
            width = None
            continue
        width = width or line.count("|")
        check(line.endswith("|") and line.count("|") == width, f"{path.name}:{number} table width")
    return set(ids), re.findall(r'\]\(([^)\n]+)\)', content)


def check_links():
    ids, links = {}, []
    entries = {DESIGN / "index.html", DEMO / "index.html", DEMO / "standalone.html"}
    for path in sorted(DOCS.rglob("*")):
        check(not path.is_symlink(), f"symlink in package {path.name}")
        check(path.name not in {"node_modules", ".env", ".vite", "dist", "__pycache__"}, path.name)
        if not path.is_file() or path.suffix == ".png":
            continue
        if path.parent == DOCS / "evidence" / "chrome" and path.suffix == ".jpg":
            data = path.read_bytes()
            check(data.startswith(b"\xff\xd8\xff") and data.endswith(b"\xff\xd9"),
                  f"invalid Chrome JPEG evidence {path.name}")
            continue
        content = read(path)
        check(content.endswith("\n") and "\r" not in content, f"{path.name} line endings")
        check(not re.search(r'[ \t]+$', content, re.M), f"{path.name} trailing whitespace")
        if path.suffix == ".md":
            ids[path], targets = markdown(path)
        elif path.suffix == ".html":
            page = Page(content)
            ids[path], targets = page.ids, page.links
            if path in entries:
                ids[path].update(BOARDS.values())
                check('name="prototype-default-screen" content="P-001"' in content, "default screen")
            else:
                count = {"flow.html": 18, "system.html": 21}[path.name]
                check(page.sections == [f"s{i:02}" for i in range(count)], f"{path.name} sections")
        elif path.suffix == ".css":
            targets = re.findall(r"""url\(['"]?([^'")]+)""", content)
        else:
            if path.suffix == ".json":
                json.loads(content)
            continue
        links.extend((path, target) for target in targets)

    for path, target in links:
        parsed = urlsplit(target)
        if parsed.scheme:
            check(parsed.scheme == "https" and parsed.netloc in {"www.flickr.com", "creativecommons.org"},
                  f"unexpected external link in {path.name}")
            continue
        check(not parsed.netloc and not parsed.path.startswith("/"), f"non-relative link in {path.name}")
        dest = local(path.parent, unquote(parsed.path)) if parsed.path else path
        anchor = unquote(parsed.fragment)
        if not anchor:
            continue
        if re.fullmatch(r"L\d+", anchor):
            valid = 0 < int(anchor[1:]) <= len(read(dest).splitlines())
        else:
            valid = anchor in ids.get(dest, set())
        check(valid, f"{path.name} to {target}")
    source_map = read(DESIGN / "folio-ui-source-map.md")
    ranges = re.findall(r"(prototype/src/[\w.]+):(\d+)-(\d+)", source_map)
    check(len(ranges) >= 5, "no exact source locations")
    for path, first, last in ranges:
        check(0 < int(first) <= int(last) <= len(read(local(DESIGN, path)).splitlines()), f"line range {path}")
    print(f"Links OK: {len(links)} references, 18 product and 21 design sections", flush=True)


def check_plates():
    meta = json.loads(read(DESIGN / "manifest.json"))
    grouped = {f"{g}{suffix}" for g in BOARDS for suffix in "LD"}
    images = meta["images"]
    check(len(images) == 10 and {p["id"] for p in images} == grouped, "light/dark pairs")
    check((meta["width"], meta["height"]) == (1586, 992), "design dimensions")
    for source in [meta["templates"], meta["artwork"], *meta["assets"]]:
        local(DESIGN, source)
    folder = DESIGN / "ui-generation" / "generated"
    ledger = read(DESIGN / "folio-ui-generation-manifest.md")
    hashes = set()
    for item in images:
        key, mode = item["group"], item["mode"]
        check(mode in ("light", "dark") and item["id"] == key + mode[0].upper(), item["id"])
        check(item["slug"] == BOARDS[key] and set(item["requires"]) <= set(REQUIREMENTS), key)
        check(set(item["dependsOn"]) <= grouped and item["id"] not in item["dependsOn"], f"{key} dependencies")
        for field in ("origin", "source", "reference"):
            local(DESIGN, item[field])
        path = local(DESIGN, item["path"])
        check(path == folder / f"{key}-{BOARDS[key]}.{mode}_{meta['revision']}.png", path.name)
        data = path.read_bytes()
        check(data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR", path.name)
        check(struct.unpack(">II", data[16:24]) == (meta["width"], meta["height"]), path.name)
        digest = sha256(data).hexdigest()
        check(digest == item["sha256"] and len(data) == item["bytes"], f"{key} changed image")
        check(digest not in hashes, f"{key} duplicate image")
        hashes.add(digest)
        for index in (ledger, read(DESIGN / "README.md"), read(DESIGN / "system.html")):
            check(item["path"] in index, f"{key} missing entry")
    check(len(list(folder.glob("*.png"))) == len(images), "unlisted design files")
    specs = json.loads(read(DESIGN / "folio-component-spec.json"))
    check([s["id"] for s in specs] == [f"C-{i:03}" for i in range(1, 7)], "component IDs")
    for item in specs:
        check(set(item["requirements"]) <= set(REQUIREMENTS), item["id"])
    print("Art OK: 10 distinct 1586 x 992 PNGs, SHA-256, references, six components", flush=True)


def main():
    check_scope()
    check_links()
    check_plates()
    env = {**os.environ, "UV_THREADPOOL_SIZE": "1"}
    for command in (["node", "tests/run.mjs"], ["node", "scripts/build.mjs", "--check"]):
        subprocess.run(command, cwd=DEMO, env=env, check=True)
    digest = sha256((DESIGN / "index.html").read_bytes()).hexdigest()
    check(digest in read(DOCS / "delivery.md"), "standalone digest has changed since the recorded review")
    print("Handoff files OK. No application or performance acceptance was performed.")


if __name__ == "__main__":
    main()
