import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from '../src/transcript.js';

test('imports timestamped SRT exported by a local Whisper app', () => {
  const srt = '1\r\n00:00:01,200 --> 00:00:03,400\r\nFamily reunion\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,500\r\nAt the lake\r\n';
  assert.deepEqual(parseTranscript(srt, 'captions.srt'), [
    { start: 1.2, end: 3.4, text: 'Family reunion' },
    { start: 62, end: 64.5, text: 'At the lake' },
  ]);
});

test('imports Whisper verbose JSON and rejects malformed cues', () => {
  assert.deepEqual(parseTranscript('{"segments":[{"start":2,"end":4,"text":" Hello "}]}', 'whisper.json'), [
    { start: 2, end: 4, text: 'Hello' },
  ]);
  assert.throws(() => parseTranscript('1\n00:00:01,000 --> 00:00:00,000\nWrong order', 'bad.srt'));
});

test('imports WebVTT cue timing', () => {
  assert.deepEqual(parseTranscript('WEBVTT\n\n00:02.000 --> 00:04.250\nA family story', 'captions.vtt'), [
    { start: 2, end: 4.25, text: 'A family story' },
  ]);
});
