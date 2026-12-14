"""Verify the confirmed design images, distinct from actual browser acceptance."""
from pathlib import Path
from hashlib import sha256
import json
import struct


folder = Path(__file__).resolve().parents[1] / "docs/design/references"
refs = json.loads((folder / "manifest.json").read_text(encoding="utf8"))["references"]
if len(refs) != 27 or len({item["sha256"] for item in refs}) != 27:
    raise SystemExit("Expected 27 distinct approved designs")
for item in refs:
    path = folder / item["file"]
    if item["role"] not in {"main", "screens"} or path.parent != folder / item["role"]:
        raise SystemExit("Unexpected reference location")
    asset = path.read_bytes()
    if (sha256(asset).hexdigest() != item["sha256"]
            or struct.unpack(">II", asset[16:24]) != (item["width"], item["height"])):
        raise SystemExit("Changed visual source: " + item["file"])
print("27 approved reference checksums match")
