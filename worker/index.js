const MAX_VIDEO_BYTES = 20 * 1024 * 1024 * 1024;
const PART_BYTES = 16 * 1024 * 1024;
const MAX_ARTWORK_BYTES = 2 * 1024 * 1024;
const HOME_ARTWORK_KEY = 'artwork/home-hero.jpg';
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const photoKeyPattern = /^photos\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
const photoTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...privateHeaders, 'Content-Type': 'application/json' } });
const fail = (message, status) => json({ error: message }, status);
const bytes = text => new TextEncoder().encode(text);
const base64url = input => btoa(String.fromCharCode(...new Uint8Array(input))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64url = input => Uint8Array.from(atob(input.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function signer(env) {
  return crypto.subtle.importKey('raw', bytes(env.MEDIA_SIGNING_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function makeTicket(env, video, latestExpiry = Infinity) {
  const payload = base64url(bytes(JSON.stringify({ id: video.id, key: video.object_key, exp: Math.min(Math.floor(Date.now() / 1000) + 300, latestExpiry) })));
  const signature = base64url(await crypto.subtle.sign('HMAC', await signer(env), bytes(payload)));
  return `${payload}.${signature}`;
}
async function readTicket(env, token, id) {
  if (!token || token.length > 2000) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) return null;
  try {
    const valid = await crypto.subtle.verify('HMAC', await signer(env), fromBase64url(signature), bytes(payload));
    if (!valid) return null;
    const data = JSON.parse(new TextDecoder().decode(fromBase64url(payload)));
    if (data.id !== id || !/^videos\/[0-9a-f-]{36}\.mp4$/.test(data.key) || !Number.isSafeInteger(data.exp) || data.exp < Date.now() / 1000) return null;
    return data;
  } catch { return null; }
}
async function identity(request, env) {
  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token || !env.SUPABASE_URL) return null;
  try {
    const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
    if (!response.ok) return null;
    const account = await response.json();
    return account.id && account.email_confirmed_at ? { id: account.id, token } : null;
  } catch { return null; }
}
async function supabaseRows(env, user, table, query) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${table}?${query}`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${user.token}`, Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Supabase ${table}: ${response.status}`);
  return response.json();
}
async function publicRpc(env, name, body = {}) {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`Supabase ${name}: ${response.status}`);
  return response.json();
}
async function publicWindow(env) {
  if (env.PUBLIC_ACCESS_ENABLED !== '1') return null;
  try {
    const status = await publicRpc(env, 'public_archive_status');
    const endsAt = Date.parse(status?.ends_at);
    return status?.active === true && Number.isFinite(endsAt) && endsAt > Date.now() ? { endsAt } : null;
  } catch { return null; }
}
async function isFamilyMember(env, user) {
  const rows = await supabaseRows(env, user, 'family_members', `user_id=eq.${encodeURIComponent(user.id)}&select=user_id`);
  return rows.length === 1;
}
async function isArchiveAdmin(env, user) {
  const rows = await supabaseRows(env, user, 'archive_admins', `user_id=eq.${encodeURIComponent(user.id)}&select=user_id`);
  return rows.length === 1;
}
function validPhotoBytes(image, type) {
  if (!image.length || image.length > MAX_PHOTO_BYTES) return false;
  if (type === 'image/jpeg') return image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff;
  if (type === 'image/png') return image.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => image[i] === byte);
  if (type === 'image/webp') return image.length >= 12 && new TextDecoder().decode(image.slice(0, 4)) === 'RIFF' && new TextDecoder().decode(image.slice(8, 12)) === 'WEBP';
  return false;
}
function photoInfo(object) {
  const meta = object.customMetadata || {};
  return { key: object.key, title: meta.title || 'Family photo', status: meta.status, uploadedBy: meta.uploadedBy, uploadedAt: object.uploaded?.toISOString?.() || null };
}
function validUpload(body) {
  return body && typeof body.name === 'string' && /\.mp4$/i.test(body.name) && Number.isSafeInteger(body.size) && body.size > 0 && body.size <= MAX_VIDEO_BYTES;
}
function addCors(response, request, env) {
  const origin = request.headers.get('Origin');
  if (!origin || origin !== env.FRONTEND_ORIGIN) return response;
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Photo-Title, X-Photo-Publish');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  headers.set('Vary', 'Origin');
  return new Response(response.body, { status: response.status, headers });
}
async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith('/api/')) return fail('Not found', 404);
  const origin = request.headers.get('Origin');
  if (origin && origin !== env.FRONTEND_ORIGIN) return fail('Origin rejected', 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!env.VIDEOS || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.MEDIA_SIGNING_KEY || !env.FRONTEND_ORIGIN) return fail('Archive is not configured', 503);
  if (path.startsWith('/api/media/') && request.method === 'GET') {
    const id = path.slice('/api/media/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('Invalid video', 400);
    const ticket = await readTicket(env, url.searchParams.get('ticket'), id);
    if (!ticket) return fail('Playback link expired', 401);
    const obj = await env.VIDEOS.get(ticket.key, { range: request.headers });
    if (!obj) return fail('Video unavailable', 404);
    const headers = new Headers({ ...privateHeaders, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' });
    if (url.searchParams.get('download') === '1') headers.set('Content-Disposition', `attachment; filename="${id}.mp4"`);
    headers.set('ETag', obj.httpEtag);
    if (obj.range) {
      headers.set('Content-Range', `bytes ${obj.range.offset}-${obj.range.offset + obj.range.length - 1}/${obj.size}`);
      headers.set('Content-Length', String(obj.range.length));
      return new Response(obj.body, { status: 206, headers });
    }
    headers.set('Content-Length', String(obj.size));
    return new Response(obj.body, { headers });
  }
  const user = await identity(request, env);
  if (path === '/api/artwork/hero' && request.method === 'GET') {
    if (!(user && await isFamilyMember(env, user)) && !(await publicWindow(env))) return fail(user ? 'Family access required' : 'Sign in required', user ? 403 : 401);
    const artwork = await env.VIDEOS.get(HOME_ARTWORK_KEY);
    if (!artwork) return fail('Home photo unavailable', 404);
    return new Response(artwork.body, { headers: { ...privateHeaders, 'Content-Type': 'image/jpeg' } });
  }
  if (path === '/api/artwork/hero' && request.method === 'POST') {
    if (!user) return fail('Sign in required', 401);
    if (!(await isArchiveAdmin(env, user))) return fail('Administrator access required', 403);
    if (request.headers.get('Content-Type') !== 'image/jpeg') return fail('Choose a JPEG image', 400);
    const image = new Uint8Array(await request.arrayBuffer());
    if (!image.length || image.length > MAX_ARTWORK_BYTES || image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) return fail('Choose a JPEG under 2 MB', 400);
    await env.VIDEOS.put(HOME_ARTWORK_KEY, image, { httpMetadata: { contentType: 'image/jpeg' } });
    return json({ ok: true });
  }
  if (path === '/api/photos' && request.method === 'GET') {
    const member = user && await isFamilyMember(env, user);
    if (!member && !(await publicWindow(env))) return fail(user ? 'Family access required' : 'Sign in required', user ? 403 : 401);
    const admin = member && await isArchiveAdmin(env, user);
    const listed = await env.VIDEOS.list({ prefix: 'photos/', limit: 1000, include: ['customMetadata'] });
    const photos = listed.objects.filter(object => photoKeyPattern.test(object.key))
      .map(photoInfo).filter(photo => photo.status === 'published' || admin || (member && photo.uploadedBy === user.id))
      .map(photo => member ? photo : { key: photo.key, title: photo.title, status: photo.status, uploadedAt: photo.uploadedAt })
      .sort((a, b) => new Date(a.uploadedAt || 0).getTime() - new Date(b.uploadedAt || 0).getTime());
    const original = await env.VIDEOS.head(HOME_ARTWORK_KEY);
    if (original) photos.unshift({ key: HOME_ARTWORK_KEY, title: 'Family baseball photograph', status: 'published', uploadedBy: null, uploadedAt: null });
    return json({ photos, truncated: Boolean(listed.truncated) });
  }
  if (path === '/api/photos/file' && request.method === 'GET') {
    const member = user && await isFamilyMember(env, user);
    if (!member && !(await publicWindow(env))) return fail(user ? 'Family access required' : 'Sign in required', user ? 403 : 401);
    const photoKey = url.searchParams.get('key');
    if (photoKey !== HOME_ARTWORK_KEY && !photoKeyPattern.test(photoKey || '')) return fail('Invalid photo', 400);
    const photo = await env.VIDEOS.get(photoKey);
    if (!photo) return fail('Photo unavailable', 404);
    const meta = photo.customMetadata || {};
    if (photoKey !== HOME_ARTWORK_KEY && meta.status !== 'published' && !(member && (meta.uploadedBy === user.id || await isArchiveAdmin(env, user)))) return fail('Photo unavailable', 404);
    const type = photoKey.endsWith('.png') ? 'image/png' : photoKey.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    return new Response(photo.body, { headers: { ...privateHeaders, 'Content-Type': type } });
  }
  if (path === '/api/photos' && request.method === 'POST') {
    if (!user) return fail('Sign in required', 401);
    if (!(await isFamilyMember(env, user))) return fail('Family access required', 403);
    const type = request.headers.get('Content-Type');
    if (!photoTypes[type]) return fail('Choose a JPEG, PNG, or WebP image', 400);
    const publish = request.headers.get('X-Photo-Publish') === '1';
    if (publish && !(await isArchiveAdmin(env, user))) return fail('Administrator access required', 403);
    const image = new Uint8Array(await request.arrayBuffer());
    if (!validPhotoBytes(image, type)) return fail('Choose an image under 10 MB', 400);
    let title = 'Family photo';
    try { title = decodeURIComponent(request.headers.get('X-Photo-Title') || title).replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120) || title; } catch { /* Use the generic caption. */ }
    const photoKey = `photos/${crypto.randomUUID()}.${photoTypes[type]}`;
    const status = publish ? 'published' : 'draft';
    await env.VIDEOS.put(photoKey, image, { httpMetadata: { contentType: type }, customMetadata: { title, status, uploadedBy: user.id } });
    return json({ key: photoKey, status }, 201);
  }
  if (path === '/api/photos/approve' && request.method === 'POST') {
    if (!user) return fail('Sign in required', 401);
    if (!(await isArchiveAdmin(env, user))) return fail('Administrator access required', 403);
    const { key: photoKey } = await request.json();
    if (!photoKeyPattern.test(photoKey || '')) return fail('Invalid photo', 400);
    const photo = await env.VIDEOS.get(photoKey);
    if (!photo || photo.customMetadata?.status !== 'draft') return fail('Photo draft unavailable', 404);
    const type = photoKey.endsWith('.png') ? 'image/png' : photoKey.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    await env.VIDEOS.put(photoKey, await photo.arrayBuffer(), { httpMetadata: { contentType: type }, customMetadata: { ...photo.customMetadata, status: 'published' } });
    return json({ ok: true });
  }
  if (path.startsWith('/api/playback/') && request.method === 'GET') {
    const id = path.slice('/api/playback/'.length);
    if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('Invalid video', 400);
    const member = user && await isFamilyMember(env, user);
    const window = member ? null : await publicWindow(env);
    if (!member && !window) return fail(user ? 'Family access required' : 'Sign in required', user ? 403 : 401);
    const rows = member ? await supabaseRows(env, user, 'videos', `id=eq.${encodeURIComponent(id)}&select=id,object_key`)
      : await publicRpc(env, 'public_playback_video', { p_video_id: id });
    if (rows.length !== 1) return fail('Video not found', 404);
    return json({ url: `${url.origin}/api/media/${id}?ticket=${await makeTicket(env, rows[0], window ? Math.floor(window.endsAt / 1000) : Infinity)}` });
  }
  if (!user) return fail('Sign in required', 401);
  if (!path.startsWith('/api/uploads/')) return fail('Not found', 404);
  if (!(await isFamilyMember(env, user))) return fail('Family access required', 403);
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
    const part = await env.VIDEOS.resumeMultipartUpload(key, uploadId).uploadPart(number, request.body);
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
}
export default { fetch: async (request, env) => {
  try { return addCors(await handle(request, env), request, env); }
  catch (error) { console.error(error); return addCors(fail('Server error', 500), request, env); }
} };
