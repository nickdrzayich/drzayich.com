import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReviewedFaces, mergeVisualSegments } from '../src/faces.js';
import { findClips } from '../src/clips.js';

test('reviewed face matches become playable clips without replacing activity scenes', () => {
  const faces = parseReviewedFaces(JSON.stringify({ kind: 'reviewed_face_matches', segments: [{ start: 32, end: 42, name: 'Nick' }] }));
  const scenes = [{ start: 30, end: 60, text: 'Boys swimming in a pool' }];
  const merged = mergeVisualSegments(scenes, null, faces);
  assert.equal(findClips([{ visual_segments: merged }], 'Nick')[0].source, 'face');
  assert.equal(findClips([{ visual_segments: merged }], 'swimming')[0].source, 'scene');
  assert.deepEqual(mergeVisualSegments(merged, null, faces), merged);
});

test('unreviewed or malformed face data cannot be imported', () => {
  assert.throws(() => parseReviewedFaces(JSON.stringify({ segments: [{ start: 1, end: 2, name: 'Nick' }] })));
  assert.throws(() => parseReviewedFaces(JSON.stringify({ kind: 'reviewed_face_matches', segments: [{ start: 2, end: 1, name: 'Nick' }] })));
  assert.throws(() => parseReviewedFaces(JSON.stringify({ kind: 'reviewed_face_matches', segments: [{ start: 1, end: 2, name: '<script>' }] })));
});
