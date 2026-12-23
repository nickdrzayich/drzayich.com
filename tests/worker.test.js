import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const videoId = '00000000-0000-4000-8000-000000000000';
const videoKey = `videos/${videoId}.mp4`;
const env = {
  SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public',
  FRONTEND_ORIGIN: 'https://drzayich.com', MEDIA_SIGNING_KEY: 'test-key-abcdefghijklmnopqrstuvwxyz123456',
  VIDEOS: { get: async () => { throw new Error('private object should not be read'); } }
};
const request = (path, options = {}) => new Request(`https://archive.example${path}`, options);
const auth = { Authorization: `Bearer x.${btoa(JSON.stringify({ exp: 9999999999 }))}.x` };

test('private media rejects unsigned requests before reading R2', async () => {
  const response = await worker.fetch(request(`/api/media/${videoId}`), env);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});
test('uploads reject anonymous requests', async () => {
  const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', body: JSON.stringify({ name: 'family.mp4', size: 100 }) }), env);
  assert.equal(response.status, 401);
});
test('home photo stays private and is served only to invited family', async () => {
  const anonymous = await worker.fetch(request('/api/artwork/hero'), env);
  assert.equal(anonymous.status, 401);
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' }) : Response.json([{ user_id: videoId }]);
  try {
    const photoEnv = { ...env, VIDEOS: { get: async key => {
      assert.equal(key, 'artwork/home-hero.jpg');
      return { body: new Blob(['photo']).stream() };
    } } };
    const response = await worker.fetch(request('/api/artwork/hero', { headers: auth }), photoEnv);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.equal(response.headers.get('Content-Type'), 'image/jpeg');
  } finally { globalThis.fetch = previous; }
});
test('only archive admins can upload the private home photo', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' })
    : Response.json(String(url).includes('/archive_admins?') ? [] : [{ user_id: videoId }]);
  const image = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  try {
    const response = await worker.fetch(request('/api/artwork/hero', { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: image }), env);
    assert.equal(response.status, 403);
    globalThis.fetch = async url => String(url).includes('/auth/v1/user')
      ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' }) : Response.json([{ user_id: videoId }]);
    const photoEnv = { ...env, VIDEOS: { put: async (key, bytes, options) => {
      assert.equal(key, 'artwork/home-hero.jpg');
      assert.deepEqual(new Uint8Array(bytes), image);
      assert.equal(options.httpMetadata.contentType, 'image/jpeg');
    } } };
    const uploaded = await worker.fetch(request('/api/artwork/hero', { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: image }), photoEnv);
    assert.equal(uploaded.status, 200);
  } finally { globalThis.fetch = previous; }
});
test('cross origin API requests are rejected', async () => {
  const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', headers: { Origin: 'https://other.example' } }), env);
  assert.equal(response.status, 403);
});
test('browser preflight allows only the family site', async () => {
  const response = await worker.fetch(request('/api/uploads/part', { method: 'OPTIONS', headers: { Origin: 'https://drzayich.com' } }), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://drzayich.com');
});
test('uninvited account cannot start an upload', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' }) : Response.json([]);
  try {
    const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'family.mp4', size: 100 }) }), env);
    assert.equal(response.status, 403);
  } finally { globalThis.fetch = previous; }
});
test('invited family member can start a private upload', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' }) : Response.json([{ user_id: videoId }]);
  try {
    const uploadEnv = { ...env, VIDEOS: { createMultipartUpload: async key => {
      assert.match(key, /^videos\/[0-9a-f-]{36}\.mp4$/);
      return { uploadId: 'private-upload' };
    } } };
    const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', headers: auth, body: JSON.stringify({ name: 'family.mp4', size: 100 }) }), uploadEnv);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).uploadId, 'private-upload');
  } finally { globalThis.fetch = previous; }
});
test('a member can get a short-lived playback link', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' }) : Response.json([{ id: videoId, object_key: videoKey }]);
  try {
    const response = await worker.fetch(request(`/api/playback/${videoId}`, { headers: { ...auth, Origin: 'https://drzayich.com' } }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://drzayich.com');
    const ticketUrl = (await response.json()).url;
    assert.match(ticketUrl, /^https:\/\/archive\.example\/api\/media\//);
    const mediaEnv = { ...env, VIDEOS: { get: async key => {
      assert.equal(key, videoKey);
      return { body: new Blob(['video']).stream(), size: 5, httpEtag: '"video"' };
    } } };
    const mediaResponse = await worker.fetch(new Request(ticketUrl), mediaEnv);
    assert.equal(mediaResponse.status, 200);
    assert.equal(mediaResponse.headers.get('Content-Type'), 'video/mp4');
    const downloadResponse = await worker.fetch(new Request(`${ticketUrl}&download=1`), mediaEnv);
    assert.match(downloadResponse.headers.get('Content-Disposition'), /attachment/);
  } finally { globalThis.fetch = previous; }
});
