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

scene_folder = folder.parents[1] / "v1.1/design"
scenes = json.loads((scene_folder / "manifest.json").read_text(encoding="utf8"))["references"]
expected = {(f"{i:02d}", t) for i in range(1, 9) for t in ("light", "dark")}
if (len(scenes) != 16 or len({r["sha256"] for r in scenes}) != 16
        or {(r["scene"], r["theme"]) for r in scenes} != expected
        or {r["file"] for r in scenes} != {p.name for p in scene_folder.glob("*.png")}):
    raise SystemExit("V1.1 requires eight matching pairs of approved designs")
for scene in scenes:
    name = scene["file"]
    data = (scene_folder / name).read_bytes()
    if (not name.startswith(scene["scene"] + "-") or not name.endswith("." + scene["theme"] + ".png")
            or data[:8] != bytes.fromhex("89504e470d0a1a0a")
            or struct.unpack(">II", data[16:24]) != (scene["width"], scene["height"])
            or sha256(data).hexdigest() != scene["sha256"]):
        raise SystemExit("Changed V1.1 design: " + name)
print("16 V1.1 design checksums and dimensions match")
