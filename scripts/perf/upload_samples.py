"""Produce only disposable input files. The interactive upload uses the normal Folio UI."""
import argparse
import hashlib
import io
import math
import struct
import wave

from PIL import Image

from fixtures import guard


def generate(i):
    if i % 10:
        return f"sample-{i:03}.txt", (f"Folio serial transfer {i}\n" * 32).encode()
    photo = Image.new("RGB", (480, 320), (i // 2, 95, 168))
    buf = io.BytesIO()
    photo.save(buf, "PNG")
    return f"sample-{i:03}.png", buf.getvalue()


def resume_sample(root):
    """A synthetic stereo signal whose byte length crosses two 16 MiB boundaries."""
    file = guard(root) / "resume.wav"
    if file.resolve() != file:
        raise SystemExit("Unexpected upload path")
    # Left/right differ. Check the header and the entire audio payload after resumption.
    second = b"".join(struct.pack("<hh",round(3000 * math.sin(i * math.tau * 330 / 48000)),
                                  round(1800 * math.sin(i * math.tau * 440 / 48000))) for i in range(48000))
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setparams((2, 2, 48000, 48000 * 181, "NONE", "not compressed"))
        for _ in range(181):
            out.writeframesraw(second)
    target = data.getvalue()
    if not file.exists():
        with file.open("xb") as out:
            out.write(target)
    if file.read_bytes() != target:
        raise SystemExit("Unexpected file at test destination")
    return file


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.resume:
        print("Synthetic WAV", resume_sample(args.root).stat().st_size, "bytes")
    p = guard(args.root) / "batch"
    p.mkdir(exist_ok=True)
    if p.resolve() != p:
        raise SystemExit("Unexpected path")
    digests = set()
    total = 0
    for i in range(1, 501):
        name, data = generate(i)
        if not (p / name).exists():
            with (p / name).open("xb") as f:
                f.write(data)
        if (p / name).read_bytes() != data:
            raise SystemExit("Unrecognized upload sample")
        total += len(data)
        digests.add(hashlib.sha256(data).hexdigest())
    if len(digests) != 500 or len(list(p.iterdir())) != 500:
        raise SystemExit("Expected exactly 500 unique files")
    print(len(digests), total, "bytes")
