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

test('groups uploaded DVD parts after their display titles are edited', () => {
  const label = 'DVD #7 (VHS #5), May 1988–March 1990.';
  const videos = [
    { id: '3', title: '1988 - 1990 (3)', description: label, created_at: '2026-12-24T20:45:11Z' },
    { id: '2', title: '1988 - 1990 (2)', description: label, created_at: '2026-12-24T20:42:58Z' },
    { id: '1', title: '1988 - 1990', description: label, created_at: '2026-12-24T20:37:43Z' },
    { id: '5', title: '1986', description: 'DVD #5 (VHS #2), April–December 1986.' }
  ];
  const groups = groupLibraryVideos(videos);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].title, '1988 - 1990');
  assert.deepEqual(groups[0].videos.map(video => video.id), ['1', '2', '3']);
  assert.equal(groups[1].title, '1986');
});
