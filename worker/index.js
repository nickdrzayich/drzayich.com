const MAX_VIDEO_BYTES = 20 * 1024 * 1024 * 1024;
const PART_BYTES = 16 * 1024 * 1024;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });
const fail = (message, status) => json({ error: message }, status);
const safe = fn => async (...args) => { try { return await fn(...args); } catch (error) { console.error(error); return fail('Server error', 500); } };

async function identity(request, env, allowCookie = false) {
  const bearer = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  const cookie = allowCookie ? request.headers.get('Cookie')?.match(/(?:^|; )archive_session=([^;]+)/)?.[1] : null;
  const token = bearer || (cookie && decodeURIComponent(cookie));
  if (!token || !env.SUPABASE_URL) return null;
  try {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
    });
    if (!response.ok) return null;
    const account = await response.json();
    if (!account.id || !account.email_confirmed_at) return null;
    const payload = JSON.parse(atob(token.split('.')[1]));
    return { id: account.id, token, exp: payload.exp };
  } catch { return null; }
}

async function supabaseRows(env, user, table, query) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${user.token}`, Accept: 'application/json' }
  });
  if (!response.ok) throw new Error(`Supabase ${table}: ${response.status}`);
  return response.json();
}
async function isAdmin(env, user) {
  const rows = await supabaseRows(env, user, 'archive_admins', `user_id=eq.${encodeURIComponent(user.id)}&select=user_id`);
  return rows.length === 1;
}
function cors(request) {
  const origin = request.headers.get('Origin');
  return !origin || origin === new URL(request.url).origin;
}
function validUpload(body) {
  return body && typeof body.name === 'string' && /\.mp4$/i.test(body.name) && Number.isSafeInteger(body.size) && body.size > 0 && body.size <= MAX_VIDEO_BYTES;
}
const handler = safe(async (request, env) => {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith('/api/')) {
    const response = await env.ASSETS.fetch(request);
    const h = new Headers(response.headers);
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Referrer-Policy', 'no-referrer');
    h.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    h.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://*.supabase.co; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    return new Response(response.body, { status: response.status, headers: h });
  }
  if (!cors(request)) return fail('Origin rejected', 403);
  if (path === '/api/session' && request.method === 'DELETE') {
    return new Response(null, { status: 204, headers: { ...headers, 'Set-Cookie': 'archive_session=; Path=/api/media; Max-Age=0; HttpOnly; Secure; SameSite=Strict' } });
  }
  if (!env.VIDEOS || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return fail('Archive is not configured', 503);
  const user = await identity(request, env, path.startsWith('/api/media/'));
  if (!user) return fail('Sign in required', 401);
  if (path === '/api/session' && request.method === 'POST') {
    const maxAge = Math.max(0, Math.min(3300, (user.exp || 0) - Math.floor(Date.now() / 1000)));
    return new Response(null, { status: 204, headers: { ...headers, 'Set-Cookie': `archive_session=${encodeURIComponent(user.token)}; Path=/api/media; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict` } });
  }
  if (path.startsWith('/api/media/') && request.method === 'GET') {
    const id = path.slice('/api/media/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('Invalid video', 400);
    const rows = await supabaseRows(env, user, 'videos', `id=eq.${encodeURIComponent(id)}&select=object_key,status`);
    if (rows.length !== 1) return fail('Video not found', 404);
    const obj = await env.VIDEOS.get(rows[0].object_key, { range: request.headers });
    if (!obj) return fail('Video unavailable', 404);
    const h = new Headers({ ...headers, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
    obj.writeHttpMetadata(h);
    h.set('Content-Type', 'video/mp4');
    h.set('ETag', obj.httpEtag);
    if (obj.range) {
      h.set('Content-Range', `bytes ${obj.range.offset}-${obj.range.offset + obj.range.length - 1}/${obj.size}`);
      h.set('Content-Length', String(obj.range.length));
      return new Response(obj.body, { status: 206, headers: h });
    }
    h.set('Content-Length', String(obj.size));
    return new Response(obj.body, { headers: h });
  }
  if (!path.startsWith('/api/uploads/')) return fail('Not found', 404);
  if (!(await isAdmin(env, user))) return fail('Admin access required', 403);
  if (path === '/api/uploads/start' && request.method === 'POST') {
    const body = await request.json();
    if (!validUpload(body)) return fail('Choose an MP4 under 20 GB', 400);
    const key = `videos/${crypto.randomUUID()}.mp4`;
    const upload = await env.VIDEOS.createMultipartUpload(key, { httpMetadata: { contentType: 'video/mp4' } });
    return json({ key, uploadId: upload.uploadId, partSize: PART_BYTES });
  }
  if (path === '/api/uploads/part' && request.method === 'PUT') {
    const key = url.searchParams.get('key');
    const uploadId = url.searchParams.get('uploadId');
    const number = Number(url.searchParams.get('number'));
    if (!/^videos\/[0-9a-f-]{36}\.mp4$/.test(key || '') || !uploadId || !Number.isSafeInteger(number) || number < 1 || number > 2500) return fail('Invalid upload', 400);
    const length = Number(request.headers.get('Content-Length'));
    if (!Number.isSafeInteger(length) || length <= 0 || length > PART_BYTES) return fail('Invalid chunk size', 400);
    const upload = env.VIDEOS.resumeMultipartUpload(key, uploadId);
    const part = await upload.uploadPart(number, request.body);
    return json({ partNumber: part.partNumber, etag: part.etag });
  }
  if (path === '/api/uploads/complete' && request.method === 'POST') {
    const body = await request.json();
    if (!/^videos\/[0-9a-f-]{36}\.mp4$/.test(body.key || '') || !body.uploadId || !Array.isArray(body.parts) || !body.parts.length || body.parts.length > 2500) return fail('Invalid upload', 400);
    const parts = body.parts.sort((a, b) => a.partNumber - b.partNumber);
    if (parts.some((p, i) => p.partNumber !== i + 1 || typeof p.etag !== 'string')) return fail('Invalid parts', 400);
    await env.VIDEOS.resumeMultipartUpload(body.key, body.uploadId).complete(parts);
    return json({ key: body.key });
  }
  if (path === '/api/uploads/abort' && request.method === 'POST') {
    const body = await request.json();
    if (!/^videos\/[0-9a-f-]{36}\.mp4$/.test(body.key || '') || !body.uploadId) return fail('Invalid upload', 400);
    await env.VIDEOS.resumeMultipartUpload(body.key, body.uploadId).abort();
    return json({ ok: true });
  }
  return fail('Not found', 404);
});
export default { fetch: handler };
