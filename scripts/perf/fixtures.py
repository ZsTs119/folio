"""Synthetic Folio benchmark media. Never accepts a source library or a list of files."""

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

from PIL import Image, ImageDraw

SEED = 11101
PATTERN = "viivipvavvviivixvivv"
BATCH = 100
DURATION = 6
FPS = 8
WAVE = 44100


def guard(folder):
    root = Path(folder).resolve(strict=True)
    if (root.parent != Path(tempfile.gettempdir()).resolve()
            or not root.name.startswith("folio-v111-")
            or (root / "folio-m0.scope").read_text(encoding="utf-8") !=
            "6e34c8ecda1c2310b670c8f4d1b6255b33aa7234"):
        raise SystemExit("Use a dedicated, marked Folio V1.1.1 temporary root")
    for d in [root / "media", root / "media" / "objects", root / "private", root / "measurements",
              root / "batch", root / "pg"]:
        if d.resolve() != d:
            raise SystemExit("Unexpected media path")
    return root


def ffmpeg(*args):
    # All transformations run serially on generated signals, outside the application worker.
    subprocess.run(["ffmpeg", "-nostdin", "-loglevel", "error", "-n", "-threads", "1",
                    "-filter_threads", "1", "-filter_complex_threads", "1", *map(str, args)],
                   check=True, stdout=subprocess.DEVNULL, timeout=480)


def motion(group, directory, count):
    w, h = [(640, 360), (360, 640), (854, 480), (540, 360)][group % 4]
    with_sound = group % 5 == 1
    source = f"testsrc2=size={w}x{h}:rate={FPS}:duration={count*DURATION}"
    audio = ["-f", "lavfi", "-i", f"sine=frequency={330+group}:duration={count*DURATION}"] if with_sound else []
    for name, quality in (("source", 26), ("preview", 31)):
        ffmpeg("-f", "lavfi", "-i", source, *audio,
               "-vf", f"hue=h={group*31%360}", "-c:v", "libx264", "-preset", "ultrafast",
               "-crf", quality, "-g", FPS * DURATION, "-sc_threshold", 0, "-threads", 1, "-pix_fmt", "yuv420p",
               *(["-c:a", "aac", "-b:a", "80k", "-threads:a", 1] if audio else ["-an"]),
               "-f", "segment", "-segment_time", DURATION, "-reset_timestamps", 1,
               directory / (name + "%03d.mp4"))
    ffmpeg("-f", "lavfi", "-i", source, "-vf",
           f"select=not(mod(n\\,{DURATION*FPS})),hue=h={group*31%360}", "-fps_mode", "vfr",
           "-q:v", "3", "-threads", 1, "-start_number", "0", directory / "cover%03d.jpg")
    return w, h, with_sound


def sound(group, directory, count):
    # A frequency sweep produces distinct audio per segment, without any recorded voices.
    duration = count * DURATION
    tone = f"aevalsrc=0.15*sin(2*PI*({256+group}*t+0.115*t*t)):s={WAVE}:d={duration}"
    for ext, codec in [("wav", "pcm_s16le"), ("m4a", "aac")]:
        ffmpeg("-f", "lavfi", "-i", tone, "-c:a", codec, "-threads", 1, "-f", "segment",
               "-segment_time", DURATION, "-reset_timestamps", 1, directory / ("%03d." + ext))


def landscape(index):
    # Generated shapes include orientation, contrast and transparency edge cases.
    w, h = [(1440, 960), (960, 1440), (1920, 1080), (1600, 1200)][index % 4]
    color = (index * 81737 + SEED) & 0xFFFFFF
    rgb = tuple(color >> i & 255 for i in (16, 8, 0))
    canvas = Image.new("RGB", (w, h), rgb)
    pen = ImageDraw.Draw(canvas)
    for n in range(32):
        x, y = (index * 97 + n * 251) % w, (index * 37 + n * 173) % h
        pen.ellipse((x - 215, y - 106, x + 215, y + 106),
                    fill=tuple((v + n * 19) % 256 for v in rgb))
    pen.rounded_rectangle((36, 36, 480, 122), 18, fill="#17232c")
    pen.text((60, 50), f"FOLIO  {index:05}", fill="white", font_size=51)
    if index % 23 == 0:
        canvas.putalpha(205)
    return canvas


def encoded(pic, limit=None):
    source = pic
    if limit and max(pic.size) > limit:
        scale = limit / max(pic.size)
        source = pic.resize(tuple(round(v * scale) for v in pic.size), Image.Resampling.BILINEAR)
    buf = io.BytesIO()
    alpha = source.mode == "RGBA" and not limit
    if alpha:
        source.save(buf, format="PNG", compress_level=1)
    else:
        source.convert("RGB").save(buf, format="JPEG", quality=85 if limit else 92)
    return buf.getvalue(), ("image/png", "png") if alpha else ("image/jpeg", "jpg")


def pdf(index):
    # Minimal valid multi-page document with explicit offsets and a built-in font.
    count = 48 if index % 100 == 6 else 4
    refs = " ".join(f"{4+2*k} 0 R" for k in range(count))
    objs = ["<< /Type /Catalog /Pages 2 0 R >>",
            f"<< /Type /Pages /Kids [{refs}] /Count {count} >>",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    for n in range(count):
        data = f"BT /F 24 Tf 72 680 Td (Folio {index} - {n+1}) Tj ET"
        objs.extend([f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {5+n*2} 0 R "
                     "/Resources << /Font << /F 3 0 R >> >> >>", f"<< /Length {len(data)} >>\nstream\n{data}\nendstream"])
    buf = "%PDF-1.4\n"
    offsets = []
    for n, obj in enumerate(objs):
        offsets.append(len(buf))
        buf += f"{n+1} 0 obj\n{obj}\nendobj\n"
    start = len(buf)
    buf += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n"
    buf += "".join(f"{offset:010} 00000 n \n" for offset in offsets)
    return (buf + f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n").encode()


def generate(root, group):
    work = root / "media"
    work.mkdir(exist_ok=True)
    target = work / f"batch{group:03}.json"
    if target.is_file():
        return json.loads(target.read_text("utf8"))
    rows = []
    with tempfile.TemporaryDirectory(dir=work) as td:
        scratch = Path(td)
        frame_w, frame_h, audio = motion(group, scratch, BATCH // 2)
        sound(group, scratch, BATCH // 20)
        vis = snd = 0
        for n in range(BATCH):
            i = group * BATCH + n + 1
            kind = PATTERN[n % 20]
            info = {"number": i, "w": 0, "h": 0, "duration": 0, "variants": []}
            media = None
            variants = []
            if kind == "v":
                info.update(kind="video", w=frame_w, h=frame_h, duration=DURATION * 1000, audio=audio)
                name = f"{vis:03}"
                data, mime, ext = (scratch / f"source{name}.mp4").read_bytes(), "video/mp4", "mp4"
                variants.append(("preview", (scratch / f"preview{name}.mp4").read_bytes(), mime, ext))
                with Image.open(scratch / f"cover{name}.jpg") as image:
                    media = image.copy()
                vis += 1
            elif kind == "i":
                media = landscape(i)
                info.update(kind="image", w=media.width, h=media.height)
                data, (mime, ext) = encoded(media)
                picture, (pm, pe) = encoded(media, 1600)
                variants.append(("preview", picture, pm, pe))
            elif kind == "a":
                info.update(kind="audio", duration=DURATION * 1000)
                data, mime, ext = (scratch / f"{snd:03}.wav").read_bytes(), "audio/wav", "wav"
                variants.append(("preview", (scratch / f"{snd:03}.m4a").read_bytes(), "audio/mp4", "m4a"))
                waveform = [round(math.sin((m+i) * 0.113) * 0.15, 4) for m in range(360)]
                variants.append(("peaks", json.dumps(waveform).encode(), "application/json", "json"))
                snd += 1
            elif kind == "p":
                info.update(kind="pdf")
                data, mime, ext = pdf(i), "application/pdf", "pdf"
            elif (i // 20) % 3 == 0:
                buf = io.BytesIO()
                with zipfile.ZipFile(buf, "w") as archive:
                    archive.writestr(zipfile.ZipInfo("sample.txt"), f"Folio {i}".encode())
                info.update(kind="zip")
                data, mime, ext = buf.getvalue(), "application/zip", "zip"
            elif (i // 20) % 3 == 1:
                info.update(kind="text")
                data, mime, ext = f"测试样本 {i}\n".encode(), "text/plain", "txt"
            else:
                info.update(kind="other")
                data, mime, ext = hashlib.sha256(f"fixture-{i}".encode()).digest(), "application/octet-stream", "bin"
            if media:
                for key, dim in (("thumb", 320), ("medium", 640)):
                    bits, (m, e) = encoded(media, dim)
                    variants.append((key, bits, m, e))
                media.close()
            digest = hashlib.sha256(data).hexdigest()

            def put(prefix, suffix, binary):
                path = f"{prefix}/m0/{i//100:04}/{i:05}-{suffix}"
                obj = work / "objects" / path
                obj.parent.mkdir(exist_ok=True, parents=True)
                if obj.resolve() != obj:
                    raise ValueError("non-local fixture")
                if obj.is_file():
                    if obj.read_bytes() != binary:
                        raise ValueError("existing fixture differs")
                else:
                    with obj.open("xb") as f:
                        f.write(binary)
                return path

            info.update(mime=mime, ext=ext, size=len(data), digest=digest, key=put("originals", "source." + ext, data))
            for key, bits, m, e in variants:
                prefix = "thumbnails" if key in ("thumb", "medium") else "previews"
                info["variants"].append([key, put(prefix, key + "." + e, bits), m, len(bits)])
            rows.append(info)
    with target.open("x", encoding="utf8") as f:
        json.dump(rows, f, separators=(",", ":"))
    return rows


def media_rows(root, limit):
    if limit % BATCH or not 0 < limit <= 10000:
        raise ValueError("invalid batch")
    rows = []
    for i in range(limit // BATCH):
        rows.extend(json.loads((root / "media" / f"batch{i:03}.json").read_text(encoding="utf8")))
    if len({v["digest"] for v in rows}) != limit or [row["number"] for row in rows] != list(range(1, limit+1)):
        raise ValueError("non-unique fixture data")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("count", type=int, choices=[100, 200, 1000, 10000])
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    root = guard(args.root)
    for group in range(args.count // BATCH):
        if shutil.disk_usage(root).free < 10 * 1024**3:
            raise SystemExit("Insufficient free space")
        if not args.verify:
            generate(root, group)
        if (group + 1) % 10 == 0:
            print((group + 1) * BATCH, "records", flush=True)
    rows = media_rows(root, args.count)
    if args.verify:
        for row in rows:
            obj = root / "media" / "objects" / row["key"]
            if obj.stat().st_size != row["size"] or hashlib.sha256(obj.read_bytes()).hexdigest() != row["digest"]:
                sys.exit("Invalid original")
            for _, key, _, size in row["variants"]:
                if (root / "media" / "objects" / key).stat().st_size != size:
                    sys.exit("Invalid variant")
    print(json.dumps(dict(objects=len(rows), originals=sum(v["size"] for v in rows),
                          variants=sum(sum(w[3] for w in v["variants"]) for v in rows),
                          digest=hashlib.sha256("".join(row["digest"] for row in rows).encode()).hexdigest())))


if __name__ == "__main__":
    main()
