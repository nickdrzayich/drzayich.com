#!/usr/bin/env python3
"""Suggest private, timestamped face matches for human review on a local Mac.

Reference folders must contain one named person's face per image. The models run
locally; only approved names and timestamps should be imported into the archive.
"""

import argparse
import hashlib
import html
import json
import math
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

try:
    import cv2
except ImportError as error:
    raise SystemExit("Install OpenCV in a virtual environment: python3 -m pip install opencv-contrib-python-headless==4.12.0.88") from error

MODEL_COMMIT = "48b10fa505aeb51fbd127fc60a5c660040e823b7"
MODEL_ROOT = f"https://media.githubusercontent.com/media/opencv/opencv_zoo/{MODEL_COMMIT}/models"
MODELS = {
    "detector": (
        "face_detection_yunet/face_detection_yunet_2023mar.onnx",
        "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    ),
    "recognizer": (
        "face_recognition_sface/face_recognition_sface_2021dec.onnx",
        "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79",
    ),
}


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def private_write(path, data):
    temporary = path.with_name(path.name + ".tmp")
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "wb") as target:
        target.write(data)
    os.replace(temporary, path)


def model_path(root, kind):
    relative, expected = MODELS[kind]
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = root / Path(relative).name
    if path.exists() and sha256(path) == expected:
        return path
    print(f"Downloading official OpenCV {kind} model (no family images are sent)...", file=sys.stderr)
    with urllib.request.urlopen(f"{MODEL_ROOT}/{relative}", timeout=120) as response:
        content = response.read()
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError(f"OpenCV {kind} model checksum did not match; refusing to use it")
    private_write(path, content)
    return path


def duration_seconds(video):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(video)],
        check=True, capture_output=True, text=True,
    )
    value = float(result.stdout.strip())
    if not math.isfinite(value) or value <= 0:
        raise ValueError("Could not read MP4 duration")
    return value


def faces_in(image, detector):
    detector.setInputSize((image.shape[1], image.shape[0]))
    return detector.detect(image)[1]


def reference_features(folder, detector, recognizer):
    people = {}
    files = sorted(path for path in folder.iterdir() if path.is_dir())
    if not files:
        raise ValueError("Reference folder needs person folders, such as Nick/ and Zac/")
    for person_folder in files:
        name = person_folder.name.strip()
        if not name or len(name) > 80 or not name[0].isalpha() or not all(char.isalpha() or char in " .'-" for char in name):
            raise ValueError(f"Invalid person folder name: {person_folder.name}")
        people[name] = []
        photos = sorted(path for path in person_folder.iterdir() if path.suffix.lower() in {".jpg", ".jpeg", ".png"})
        for path in photos:
            image = cv2.imread(str(path))
            if image is None:
                print(f"Skipping unreadable reference: {path}", file=sys.stderr)
                continue
            detected = faces_in(image, detector)
            if detected is None or len(detected) != 1:
                print(f"Skipping reference with {0 if detected is None else len(detected)} faces (need exactly one): {path}", file=sys.stderr)
                continue
            aligned = recognizer.alignCrop(image, detected[0])
            people[name].append(recognizer.feature(aligned))
        if not people[name]:
            raise ValueError(f"No usable single-face reference images for {name}")
        print(f"{name}: {len(people[name])} local reference face(s)", file=sys.stderr)
    return people


def review_page(video, candidates):
    cards = []
    for index, candidate in enumerate(candidates):
        cards.append(
            f'<label class="card"><img src="{html.escape(candidate["image"], quote=True)}" loading="lazy" alt="Proposed match at {candidate["start"]:.1f} seconds">'
            f'<span><input type="checkbox" data-index="{index}"> Approve {html.escape(candidate["name"])} at {candidate["start"]:.1f}s '
            f'(similarity {candidate["similarity"]:.2f})</span></label>'
        )
    data = json.dumps({"video": video.name, "candidates": candidates}, ensure_ascii=False).replace("<", "\\u003c").replace("&", "\\u0026")
    return f"""<!doctype html><html lang="en"><meta charset="utf-8"><title>Private face review</title>
<style>body{{font:16px system-ui;margin:2rem;max-width:1100px;background:#152019;color:#f6f2ea}}h1{{font-size:1.8rem}}p{{line-height:1.5}}button{{padding:12px 18px;cursor:pointer}}.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px;margin-top:20px}}.card{{border:1px solid #88978a;border-radius:9px;overflow:hidden;display:block;background:#233026;cursor:pointer}}.card img{{width:100%;aspect-ratio:4/3;object-fit:contain;background:#101912;display:block}}.card span{{display:block;padding:12px}}input{{margin-right:8px}}</style>
<h1>Review proposed face matches</h1><p>Source: {html.escape(video.name)}. Check only matches you recognize. Similarity is a model score, not a probability. Frames and reference photos stay on this computer.</p>
<button id="download">Download approved matches JSON</button><span id="count"></span><div class="grid">{''.join(cards) or '<p>No candidates met the matching threshold.</p>'}</div>
<script>const data={data};
document.querySelector('#download').onclick=()=>{{
  const selected=[...document.querySelectorAll('input[data-index]:checked')].map(box=>data.candidates[Number(box.dataset.index)]).sort((a,b)=>a.start-b.start);
  if(!selected.length){{alert('Approve at least one match first.');return}}
  const segments=selected.map(item=>({{name:item.name,start:item.start,end:item.end}}));
  const payload={{kind:'reviewed_face_matches',video:data.video,segments}};
  const blob=new Blob([JSON.stringify(payload,null,2)],{{type:'application/json'}});
  const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download='approved-faces.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}};
document.addEventListener('change',()=>{{document.querySelector('#count').textContent=' '+document.querySelectorAll('input[data-index]:checked').length+' approved';}});
</script></html>""".encode("utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, help="original MP4 on this Mac")
    parser.add_argument("references", type=Path, help="folder containing Nick/, Zac/, etc. with individual reference photos")
    parser.add_argument("output", type=Path, help="private output folder outside the GitHub repository")
    parser.add_argument("--interval", type=int, default=10, help="seconds between sampled frames (default: 10)")
    parser.add_argument("--threshold", type=float, default=0.45, help="minimum cosine similarity for a review candidate")
    parser.add_argument("--margin", type=float, default=0.05, help="minimum lead over the next person's score")
    parser.add_argument("--model-dir", type=Path, default=Path.home() / ".cache/drzayich-face-models")
    args = parser.parse_args()
    if args.interval < 2 or args.interval > 120 or not 0.3 <= args.threshold <= 0.9 or not 0 <= args.margin <= 0.3:
        parser.error("interval, threshold, or margin outside supported range")
    if not args.video.is_file() or args.video.suffix.lower() != ".mp4":
        parser.error("video must be an existing MP4 file")
    if not args.references.is_dir():
        parser.error("reference folder does not exist")
    args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(args.output, 0o700)
    frame_dir = args.output / "frames"
    frame_dir.mkdir(mode=0o700, exist_ok=True)
    detector = cv2.FaceDetectorYN.create(str(model_path(args.model_dir, "detector")), "", (320, 320), score_threshold=0.7)
    recognizer = cv2.FaceRecognizerSF.create(str(model_path(args.model_dir, "recognizer")), "")
    people = reference_features(args.references, detector, recognizer)
    refs = sorted([str(path.relative_to(args.references)), sha256(path)] for path in args.references.rglob("*") if path.is_file())
    stat = args.video.stat()
    signature = {"video": str(args.video.resolve()), "size": stat.st_size, "mtime_ns": stat.st_mtime_ns,
                 "interval": args.interval, "threshold": args.threshold, "margin": args.margin, "references": refs}
    progress_path = args.output / "progress.json"
    if progress_path.exists():
        progress = json.loads(progress_path.read_text())
        if progress.get("signature") != signature:
            parser.error("output folder belongs to different inputs; choose a new output folder")
    else:
        progress = {"signature": signature, "completed": [], "candidates": []}
    completed = set(progress["completed"])
    duration = duration_seconds(args.video)
    count = math.ceil(duration / args.interval)
    video = cv2.VideoCapture(str(args.video))
    if not video.isOpened():
        raise ValueError("Could not open MP4")
    try:
        for number in range(count):
            if number in completed:
                continue
            start = number * args.interval
            end = min(duration, start + args.interval)
            second = (start + end) / 2
            video.set(cv2.CAP_PROP_POS_MSEC, second * 1000)
            success, frame = video.read()
            if success:
                detected = faces_in(frame, detector)
                best_for_person = {}
                if detected is not None:
                    for face in detected:
                        if min(face[2], face[3]) < 40:
                            continue
                        feature = recognizer.feature(recognizer.alignCrop(frame, face))
                        scores = sorted(((max(recognizer.match(feature, ref, cv2.FaceRecognizerSF_FR_COSINE) for ref in references), name)
                                         for name, references in people.items()), reverse=True)
                        score, name = scores[0]
                        next_score = scores[1][0] if len(scores) > 1 else -1
                        if score < args.threshold or score - next_score < args.margin:
                            continue
                        if name not in best_for_person or score > best_for_person[name][0]:
                            best_for_person[name] = (score, face)
                for name, (score, face) in best_for_person.items():
                    preview = frame.copy()
                    x, y, width, height = map(int, face[:4])
                    cv2.rectangle(preview, (x, y), (x + width, y + height), (80, 220, 90), 3)
                    if preview.shape[1] > 900:
                        preview = cv2.resize(preview, (900, round(preview.shape[0] * 900 / preview.shape[1])))
                    image_name = f"frames/{number:06d}-{len(progress['candidates']):04d}.jpg"
                    encoded, image = cv2.imencode(".jpg", preview, [cv2.IMWRITE_JPEG_QUALITY, 80])
                    if encoded:
                        private_write(args.output / image_name, image.tobytes())
                        progress["candidates"].append({"start": start, "end": round(end, 3), "name": name,
                                                       "similarity": round(float(score), 3), "image": image_name})
            progress["completed"].append(number)
            completed.add(number)
            private_write(progress_path, json.dumps(progress, ensure_ascii=False, indent=2).encode())
            print(f"{number + 1}/{count}: {len(progress['candidates'])} proposed match(es)", file=sys.stderr)
    finally:
        video.release()
    private_write(args.output / "review.html", review_page(args.video, progress["candidates"]))
    print(f"Open {args.output / 'review.html'} to approve matches. Import only its downloaded JSON into the archive.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
