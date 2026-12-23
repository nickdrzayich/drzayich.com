#!/usr/bin/env python3
"""Scan local MP4s for reviewable face matches, one private review per video."""

import argparse
import hashlib
import subprocess
import sys
from pathlib import Path


def reference_version(folder):
    digest = hashlib.sha256()
    photos = sorted(path for path in folder.rglob("*") if path.is_file() and path.suffix.lower() in {".jpg", ".jpeg", ".png"})
    if not photos:
        raise ValueError("No reference photos found in person folders")
    for photo in photos:
        digest.update(str(photo.relative_to(folder)).encode("utf-8"))
        with photo.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
    return digest.hexdigest()[:12]


def video_folder(video, root):
    relative = video.relative_to(root)
    suffix = hashlib.sha256(str(relative).encode("utf-8")).hexdigest()[:8]
    name = "".join(char if char.isalnum() or char in "-_" else "-" for char in video.stem).strip("-")[:60] or "video"
    return f"{name}-{suffix}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("videos", type=Path, help="folder containing original MP4s")
    parser.add_argument("references", type=Path, help="folder containing named person photo folders")
    parser.add_argument("output", type=Path, help="private folder for review pages outside GitHub")
    parser.add_argument("--dry-run", action="store_true", help="list MP4s without scanning")
    args = parser.parse_args()
    videos_root = args.videos.expanduser().resolve()
    references = args.references.expanduser().resolve()
    output_root = args.output.expanduser().resolve()
    scanner = Path(__file__).with_name("face_index.py")
    if not videos_root.is_dir() or not references.is_dir() or not scanner.is_file():
        parser.error("video folder, reference folder, and face_index.py must exist")
    videos = sorted(path for path in videos_root.rglob("*") if path.is_file() and path.suffix.lower() == ".mp4" and not path.is_relative_to(output_root))
    if not videos:
        parser.error("No MP4 files found")
    try:
        version = reference_version(references)
    except ValueError as error:
        parser.error(str(error))
    batch_root = output_root / f"references-{version}"
    print(f"Found {len(videos)} MP4(s). Private reviews: {batch_root}")
    for number, video in enumerate(videos, 1):
        review = batch_root / video_folder(video, videos_root)
        print(f"[{number}/{len(videos)}] {video} -> {review / 'review.html'}", flush=True)
        if not args.dry_run:
            subprocess.run([sys.executable, str(scanner), str(video), str(references), str(review)], check=True)
    print("Review each review.html, download its approved-faces.json, and attach it to the matching DVD in Manage archive → Edit.")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(f"Stopped at an MP4 that could not be scanned (exit {error.returncode}). Fix it and rerun; completed work resumes.") from error
