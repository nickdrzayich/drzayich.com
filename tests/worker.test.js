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
test('family photo list hides other members drafts and requires sign-in', async () => {
  assert.equal((await worker.fetch(request('/api/photos'), env)).status, 401);
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' })
    : Response.json(String(url).includes('/archive_admins?') ? [] : [{ user_id: videoId }]);
  try {
    const objects = [
      { key: `photos/${videoId}.jpg`, customMetadata: { status: 'published', title: 'Shared' } },
      { key: 'photos/11111111-1111-4111-8111-111111111111.jpg', customMetadata: { status: 'draft', title: 'Mine', uploadedBy: videoId } },
      { key: 'photos/22222222-2222-4222-8222-222222222222.jpg', customMetadata: { status: 'draft', title: 'Other', uploadedBy: 'someone-else' } }
    ];
    const photoEnv = { ...env, VIDEOS: { list: async () => ({ objects, truncated: false }), head: async () => ({}) } };
    const response = await worker.fetch(request('/api/photos', { headers: auth }), photoEnv);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).photos.map(photo => photo.title), ['Family baseball photograph', 'Shared', 'Mine']);
  } finally { globalThis.fetch = previous; }
});
test('members cannot publish photos or read another members draft', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' })
    : Response.json(String(url).includes('/archive_admins?') ? [] : [{ user_id: videoId }]);
  const otherKey = 'photos/22222222-2222-4222-8222-222222222222.jpg';
  try {
    const photoEnv = { ...env, VIDEOS: { get: async () => ({ body: new Blob(['private']).stream(), customMetadata: { status: 'draft', uploadedBy: 'someone-else' } }) } };
    const read = await worker.fetch(request(`/api/photos/file?key=${otherKey}`, { headers: auth }), photoEnv);
    assert.equal(read.status, 404);
    const publish = await worker.fetch(request('/api/photos', { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'X-Photo-Publish': '1' }, body: new Uint8Array([255, 216, 255, 217]) }), photoEnv);
    assert.equal(publish.status, 403);
  } finally { globalThis.fetch = previous; }
});
test('photo uploads are drafts until an admin approves them', async () => {
  const previous = globalThis.fetch;
  let isAdmin = false, saved = null;
  globalThis.fetch = async url => String(url).includes('/auth/v1/user')
    ? Response.json({ id: videoId, email_confirmed_at: '2026-01-01' })
    : Response.json(String(url).includes('/archive_admins?') && !isAdmin ? [] : [{ user_id: videoId }]);
  const image = new Uint8Array([255, 216, 255, 217]);
  const photoEnv = { ...env, VIDEOS: {
    put: async (key, bytes, options) => { saved = { key, bytes: new Uint8Array(bytes), options }; },
    get: async key => ({ key, customMetadata: saved.options.customMetadata, arrayBuffer: async () => saved.bytes.buffer })
  } };
  try {
    const upload = await worker.fetch(request('/api/photos', { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg', 'X-Photo-Title': 'Birthday' }, body: image }), photoEnv);
    assert.equal(upload.status, 201);
    assert.equal(saved.options.customMetadata.status, 'draft');
    assert.equal(saved.options.customMetadata.title, 'Birthday');
    isAdmin = true;
    const approved = await worker.fetch(request('/api/photos/approve', { method: 'POST', headers: auth, body: JSON.stringify({ key: saved.key }) }), photoEnv);
    assert.equal(approved.status, 200);
    assert.equal(saved.options.customMetadata.status, 'published');
    assert.deepEqual(saved.bytes, image);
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

test('temporary public viewing serves published media but never opens uploads', async () => {
  const previous = globalThis.fetch;
  const endsAt = new Date(Date.now() + 120000).toISOString();
  const publicEnv = { ...env, PUBLIC_ACCESS_ENABLED: '1' };
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'POST');
    if (String(url).endsWith('/rpc/public_archive_status')) return Response.json({ active: true, ends_at: endsAt });
    if (String(url).endsWith('/rpc/public_playback_video')) {
      assert.deepEqual(JSON.parse(options.body), { p_video_id: videoId });
      return Response.json([{ id: videoId, object_key: videoKey }]);
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  try {
    const response = await worker.fetch(request(`/api/playback/${videoId}`), publicEnv);
    assert.equal(response.status, 200);
    const ticketUrl = (await response.json()).url;
    const ticket = new URL(ticketUrl).searchParams.get('ticket');
    const payload = JSON.parse(atob(ticket.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    assert.ok(payload.exp <= Math.floor(Date.parse(endsAt) / 1000));
    assert.equal((await worker.fetch(request('/api/uploads/start', { method: 'POST', body: '{}' }), publicEnv)).status, 401);
  } finally { globalThis.fetch = previous; }
});

test('public visitors see only published photos and cannot read drafts', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => String(url).endsWith('/rpc/public_archive_status')
    ? Response.json({ active: true, ends_at: new Date(Date.now() + 120000).toISOString() })
    : Response.json([]);
  const draftKey = 'photos/22222222-2222-4222-8222-222222222222.jpg';
  const publicEnv = { ...env, PUBLIC_ACCESS_ENABLED: '1', VIDEOS: {
    list: async () => ({ objects: [
      { key: `photos/${videoId}.jpg`, customMetadata: { status: 'published', title: 'Shared', uploadedBy: 'person-id' } },
      { key: draftKey, customMetadata: { status: 'draft', title: 'Private', uploadedBy: 'person-id' } }
    ], truncated: false }),
    head: async () => null,
    get: async () => ({ body: new Blob(['draft']).stream(), customMetadata: { status: 'draft' } })
  } };
  try {
    const response = await worker.fetch(request('/api/photos'), publicEnv);
    const photos = (await response.json()).photos;
    assert.deepEqual(photos.map(photo => photo.title), ['Shared']);
    assert.equal(photos[0].uploadedBy, undefined);
    assert.equal((await worker.fetch(request(`/api/photos/file?key=${draftKey}`), publicEnv)).status, 404);
  } finally { globalThis.fetch = previous; }
});

test('public access fails closed after its deadline', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ active: true, ends_at: new Date(Date.now() - 1000).toISOString() });
  try {
    assert.equal((await worker.fetch(request(`/api/playback/${videoId}`), { ...env, PUBLIC_ACCESS_ENABLED: '1' })).status, 401);
    assert.equal((await worker.fetch(request('/api/photos'), { ...env, PUBLIC_ACCESS_ENABLED: '1' })).status, 401);
  } finally { globalThis.fetch = previous; }
});
