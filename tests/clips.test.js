import test from 'node:test';
import assert from 'node:assert/strict';
import { findClips } from '../src/clips.js';

test('finds private transcript moments with playable time bounds', () => {
  const videos = [{ id: 'one', transcript: [{ start: 20, end: 23, text: 'Aunt Mary at the picnic' }, { start: 48, end: 53, text: 'Back at home' }] }];
  assert.deepEqual(findClips(videos, 'Mary picnic').map(({ start, end, segment }) => [start, end, segment.text]), [[16, 28, 'Aunt Mary at the picnic']]);
  assert.equal(findClips(videos, 'unknown').length, 0);
});
