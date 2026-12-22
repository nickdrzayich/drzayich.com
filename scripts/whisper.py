#!/usr/bin/env python3
"""Convert an MP4 to timestamped Whisper JSON for the admin transcript import.

Requires ffmpeg and an OPENAI_API_KEY. Run locally with a reviewed file only.
The output contains family speech: handle it as private data.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import urllib.request

CHUNK_SECONDS = 20 * 60
MAX_AUDIO_BYTES = 24 * 1024 * 1024

parser = argparse.ArgumentParser()
parser.add_argument('video')
parser.add_argument('output')
args = parser.parse_args()
if not os.environ.get('OPENAI_API_KEY'):
    parser.error('OPENAI_API_KEY is required')
with tempfile.TemporaryDirectory() as folder:
    pattern = str(Path(folder) / 'audio-%04d.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-i', args.video, '-vn', '-ac', '1', '-ar', '16000',
        '-b:a', '64k', '-f', 'segment', '-segment_time', str(CHUNK_SECONDS),
        '-reset_timestamps', '1', pattern], check=True)
    chunks = sorted(Path(folder).glob('audio-*.mp3'))
    if not chunks:
        parser.error('No audio track found in this video')
    segments = []
    offset = 0.0
    for chunk in chunks:
        blob = chunk.read_bytes()
        if len(blob) > MAX_AUDIO_BYTES:
            parser.error(f'Audio chunk exceeds the transcription API limit: {chunk.name}')
        boundary = '----archivewhisper' + os.urandom(12).hex()
        def field(name, value):
            return f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
        body = field('model', 'whisper-1') + field('response_format', 'verbose_json') + field('timestamp_granularities[]', 'segment')
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n'.encode() + blob + b'\r\n'
        body += f'--{boundary}--\r\n'.encode()
        request = urllib.request.Request('https://api.openai.com/v1/audio/transcriptions', data=body,
            headers={'Authorization': 'Bearer ' + os.environ['OPENAI_API_KEY'], 'Content-Type': 'multipart/form-data; boundary=' + boundary})
        with urllib.request.urlopen(request, timeout=600) as response:
            result = json.load(response)
        segments.extend({'start': round(offset + float(s['start']), 3),
            'end': round(offset + float(s['end']), 3), 'text': s['text'].strip()} for s in result['segments'])
        duration = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1', str(chunk)], text=True)
        offset += float(duration.strip())
    with open(args.output, 'w', encoding='utf-8') as handle:
        json.dump(segments, handle, ensure_ascii=False, indent=2)
