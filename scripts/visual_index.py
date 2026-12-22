#!/usr/bin/env python3
"""Create a private, timestamped scene index using local ffmpeg and Ollama."""

import argparse
import base64
import json
import math
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

OLLAMA_URL = "http://127.0.0.1:11434/api/generate"
PROMPT = (
    "Describe only what is visibly happening in this single video frame. "
    "Name searchable activities, occasions, objects, and settings, such as basketball, "
    "birthday cake, Christmas tree, or swimming, only when visible. "
    "Do not infer names, relationships, exact dates, addresses, emotions, or offscreen events. "
    "Return JSON with one key named description containing one short sentence."
)


def duration_seconds(video):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(video)],
        check=True, capture_output=True, text=True,
    )
    value = float(result.stdout.strip())
    if not math.isfinite(value) or value <= 0:
        raise ValueError("Could not read video duration")
    return value


def frame_at(video, second):
    result = subprocess.run(
        ["ffmpeg", "-v", "error", "-ss", str(second), "-i", str(video), "-frames:v", "1", "-vf", "scale=768:-2", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
        check=True, capture_output=True,
    )
    if not result.stdout:
        raise ValueError(f"No frame at {second} seconds")
    return base64.b64encode(result.stdout).decode("ascii")


def describe(image, model):
    body = json.dumps({"model": model, "prompt": PROMPT, "images": [image], "format": "json", "stream": False}).encode()
    request = urllib.request.Request(OLLAMA_URL, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=300) as response:
        result = json.load(response)
    description = json.loads(result["response"]).get("description", "")
    if not isinstance(description, str):
        raise ValueError("Local model returned an invalid description")
    return description.strip()[:400]


def save_private(output, payload):
    temporary = output.with_name(output.name + ".tmp")
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as file:
        json.dump(payload, file, ensure_ascii=False, indent=2)
    os.replace(temporary, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path, help="original MP4 on this Mac")
    parser.add_argument("output", type=Path, help="private JSON scene index to review and import")
    parser.add_argument("--model", default="qwen2.5vl:3b", help="locally installed Ollama vision model")
    parser.add_argument("--interval", type=int, default=30, help="seconds between sampled frames (default: 30)")
    args = parser.parse_args()
    if args.interval < 10 or args.interval > 300:
        parser.error("--interval must be 10–300 seconds")
    if not args.video.is_file():
        parser.error("video file does not exist")
    total = duration_seconds(args.video)
    if args.output.exists():
        payload = json.loads(args.output.read_text())
        if payload.get("video") != args.video.name or payload.get("interval") != args.interval or payload.get("model") != args.model:
            parser.error("existing output belongs to a different video, interval, or model")
    else:
        payload = {"video": args.video.name, "interval": args.interval, "model": args.model, "segments": []}
    completed = {segment["start"] for segment in payload["segments"]}
    count = math.ceil(total / args.interval)
    for number in range(count):
        start = number * args.interval
        if start in completed:
            continue
        end = min(total, start + args.interval)
        midpoint = min(total - 0.1, (start + end) / 2)
        description = describe(frame_at(args.video, midpoint), args.model)
        if description:
            payload["segments"].append({"start": start, "end": round(end, 3), "text": description})
            payload["segments"].sort(key=lambda segment: segment["start"])
            save_private(args.output, payload)
        print(f"{number + 1}/{count}: {description}", file=sys.stderr)
    print(f"Review {args.output} before importing it into the private archive.")


if __name__ == "__main__":
    main()
