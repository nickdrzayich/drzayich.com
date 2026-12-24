import test from 'node:test';
import assert from 'node:assert/strict';
import { dvdPart, groupLibraryVideos } from '../src/groups.js';

test('groups DVD parts in playback order without merging unrelated videos', () => {
  const videos = [
    { id: '3', title: 'DVD #7 — Part 3' },
    { id: 'other', title: '1987' },
    { id: '1', title: 'DVD #7 — Part 1' },
    { id: '2', title: 'DVD #7 — Part 2' }
  ];
  const groups = groupLibraryVideos(videos);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].title, 'DVD #7');
  assert.deepEqual(groups[0].videos.map(video => video.id), ['1', '2', '3']);
  assert.deepEqual(groups[1].videos.map(video => video.id), ['other']);
  assert.deepEqual(dvdPart(videos[0]), { dvd: '7', part: 3 });
});
