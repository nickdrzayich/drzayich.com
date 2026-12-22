import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const env = {
  SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'public',
  ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }) },
  VIDEOS: { get: async () => { throw new Error('private object should not be read'); } }
};
const request = (path, options = {}) => new Request(`https://archive.example${path}`, options);

test('private media rejects anonymous requests before reading R2', async () => {
  const response = await worker.fetch(request('/api/media/00000000-0000-4000-8000-000000000000'), env);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
});
test('uploads reject anonymous requests', async () => {
  const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', body: JSON.stringify({ name: 'family.mp4', size: 100 }) }), env);
  assert.equal(response.status, 401);
});
test('cross origin API requests are rejected', async () => {
  const response = await worker.fetch(request('/api/session', { method: 'POST', headers: { Origin: 'https://other.example' } }), env);
  assert.equal(response.status, 403);
});
test('static shell forbids indexing and frames', async () => {
  const response = await worker.fetch(request('/'), env);
  assert.match(response.headers.get('X-Robots-Tag'), /noindex/);
  assert.match(response.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
});

test('non-admin family member cannot start an upload', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async url => {
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: '00000000-0000-4000-8000-000000000001', email_confirmed_at: '2026-01-01' });
    return Response.json([]);
  };
  try {
    const token = `x.${btoa(JSON.stringify({ exp: 9999999999 }))}.x`;
    const response = await worker.fetch(request('/api/uploads/start', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ name: 'family.mp4', size: 100 }) }), env);
    assert.equal(response.status, 403);
  } finally { globalThis.fetch = previous; }
});
