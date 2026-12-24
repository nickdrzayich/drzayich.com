import { createClient } from '@supabase/supabase-js';
import { parseTranscript } from './transcript.js';
import { findClips } from './clips.js';
import { parseReviewedFaces, mergeVisualSegments } from './faces.js';
import { dvdPart, groupLibraryVideos } from './groups.js';

const app = document.querySelector('#app');
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '');
let passwordLink = /type=(invite|recovery)/.test(location.hash);
const supabase = url && key ? createClient(url, key, { auth: { detectSessionInUrl: true, persistSession: true } }) : null;
let session = null, admin = false, memberAccess = false, publicOpen = false, videos = [], photos = [], selected = null;
let photoUrls = new Map(), photoRequests = new Map(), photoGeneration = 0, rotationTimer = null, photoObserver = null;
let publicExpiryTimer = null;
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; };
const clear = node => node.replaceChildren();
const formValue = (form, name) => form.elements.namedItem(name).value.trim();
const split = value => value.split(',').map(x => x.trim()).filter(Boolean);
const storageKey = file => `archive-upload:${file.name}:${file.size}:${file.lastModified}`;
const message = (text, error = false) => { const box = document.querySelector('#message'); if (box) { box.textContent = text; box.className = error ? 'message error' : 'message'; } };

async function api(path, method = 'GET', body) {
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const response = await fetch(`${apiBase}/api/${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}) }, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}
function field(label, name, value = '', type = 'text') {
  const wrap = el('label'); wrap.append(el('span', '', label));
  const input = type === 'textarea' ? el('textarea') : el('input');
  input.name = name; input.value = value; if (type !== 'textarea') input.type = type;
  wrap.append(input); return wrap;
}
function button(text, fn, className = '') { const b = el('button', className, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
function layout() {
  photoGeneration++;
  if (rotationTimer) { clearInterval(rotationTimer); rotationTimer = null; }
  if (photoObserver) { photoObserver.disconnect(); photoObserver = null; }
  for (const objectUrl of photoUrls.values()) URL.revokeObjectURL(objectUrl);
  photoUrls = new Map(); photoRequests = new Map();
  clear(app);
  const header = el('header');
  const brand = el('div', 'brand', 'DRZAYICH FAMILY ARCHIVE');
  const actions = el('div', 'header-actions');
  if (session) { actions.append(el('span', 'identity', session.user.email)); actions.append(button('Sign out', async () => { await supabase.auth.signOut(); location.reload(); }, 'subtle')); }
  else if (publicOpen) actions.append(button('Family sign in', authView, 'subtle'));
  header.append(brand, actions);
  const main = el('main'); main.id = 'main';
  const note = el('p', 'message'); note.id = 'message';
  app.append(header, main, note);
  return main;
}
async function privatePhotoUrl(photo) {
  if (photoUrls.has(photo.key)) return photoUrls.get(photo.key);
  if (photoRequests.has(photo.key)) return photoRequests.get(photo.key);
  const generation = photoGeneration;
  const pending = (async () => {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    const params = new URLSearchParams({ key: photo.key });
    const response = await fetch(`${apiBase}/api/photos/file?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' });
    if (!response.ok) throw new Error('Private photo unavailable.');
    const objectUrl = URL.createObjectURL(await response.blob());
    if (generation !== photoGeneration) { URL.revokeObjectURL(objectUrl); throw new Error('Photo view closed.'); }
    photoUrls.set(photo.key, objectUrl);
    return objectUrl;
  })();
  photoRequests.set(photo.key, pending);
  try { return await pending; }
  finally { if (photoRequests.get(photo.key) === pending) photoRequests.delete(photo.key); }
}
function photoCarousel(container, published) {
  if (!published.length) return;
  const image = el('img'); image.decoding = 'async';
  const controls = el('div', 'photo-controls');
  let index = 0, sequence = 0;
  const show = async next => {
    index = (next + published.length) % published.length;
    const current = published[index], turn = ++sequence;
    try {
      const src = await privatePhotoUrl(current);
      if (!image.isConnected || turn !== sequence) return;
      image.src = src; image.alt = current.title;
    } catch { /* Leave the current photo visible if one file is unavailable. */ }
  };
  container.append(image);
  if (published.length > 1) {
    controls.append(button('‹', () => show(index - 1), 'photo-arrow'), button('›', () => show(index + 1), 'photo-arrow'));
    controls.firstChild.setAttribute('aria-label', 'Previous family photo');
    controls.lastChild.setAttribute('aria-label', 'Next family photo');
    container.append(controls);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) rotationTimer = setInterval(() => { if (!document.hidden && !container.closest('.search-active')) show(index + 1); }, 7000);
  }
  show(0);
}
function photoGallery(main, published) {
  const section = el('section', 'photo-section');
  if (!published.length) return section;
  section.append(el('p', 'eyebrow', 'FAMILY PHOTOS'), el('h2', 'results-heading', 'Still moments'));
  const grid = el('div', 'photo-grid');
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const photo = published[Number(entry.target.dataset.index)];
      const image = entry.target.querySelector('img');
      privatePhotoUrl(photo).then(src => { if (image.isConnected) image.src = src; }).catch(() => {});
    }
  }, { rootMargin: '250px' });
  photoObserver = observer;
  published.slice(0, 40).forEach((photo, index) => {
    const card = button('', async () => {
      const dialog = el('dialog', 'photo-dialog');
      const image = el('img'); image.alt = photo.title;
      const close = button('Close', () => dialog.close(), 'subtle');
      dialog.append(close, image);
      dialog.addEventListener('close', () => dialog.remove());
      document.body.append(dialog); dialog.showModal();
      try { image.src = await privatePhotoUrl(photo); } catch { dialog.close(); message('Photo unavailable.', true); }
    }, 'photo-card');
    card.dataset.index = index;
    card.setAttribute('aria-label', photo.title);
    const image = el('img'); image.alt = photo.title; image.loading = 'lazy';
    card.append(image); grid.append(card);
    observer.observe(card);
  });
  section.append(grid);
  if (published.length > 40) section.append(el('p', 'muted', 'Showing the first 40 photos.'));
  main.append(section);
  return section;
}
function authView() {
  const main = layout();
  const box = el('section', 'auth-card');
  box.append(el('p', 'eyebrow', 'PRIVATE FAMILY LIBRARY'), el('h1', '', 'Welcome home.'), el('p', 'muted', 'Sign in with your family invitation.'));
  const form = el('form');
  form.append(field('Email', 'email', '', 'email'), field('Password', 'password', '', 'password'));
  form.elements.namedItem('email').required = true; form.elements.namedItem('password').required = true;
  const submit = el('button', 'primary', 'Sign in'); submit.type = 'submit'; form.append(submit);
  form.addEventListener('submit', async e => { e.preventDefault(); submit.disabled = true; const { error } = await supabase.auth.signInWithPassword({ email: formValue(form, 'email'), password: formValue(form, 'password') }); submit.disabled = false; if (error) message(error.message, true); });
  box.append(form, button('Set or reset password', async () => { const email = formValue(form, 'email'); if (!email) return message('Enter your invited email address first.', true); const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin }); message(error ? error.message : 'Check your email for the private password link.', Boolean(error)); }, 'link'));
  if (publicOpen) box.append(button('Back to collection', libraryView, 'link'));
  main.append(box);
}
function passwordView() {
  const main = layout(); const box = el('section', 'auth-card');
  box.append(el('h1', '', 'Set your password'));
  const form = el('form'); form.append(field('New password (12 characters minimum)', 'password', '', 'password'));
  const submit = el('button', 'primary', 'Save password'); submit.type = 'submit'; form.append(submit);
  form.addEventListener('submit', async e => { e.preventDefault(); const password = formValue(form, 'password'); if (password.length < 12) return message('Use at least 12 characters.', true); const { error } = await supabase.auth.updateUser({ password }); if (error) return message(error.message, true); passwordLink = false; history.replaceState({}, '', '/'); await load(); });
  box.append(form); main.append(box);
}
async function load() {
  if (!supabase || !apiBase) { const main = layout(); main.append(el('p', 'error', 'Archive configuration is pending.')); return; }
  session = (await supabase.auth.getSession()).data.session;
  const windowResult = await supabase.rpc('public_archive_status');
  publicOpen = !windowResult.error && windowResult.data?.active === true;
  clearTimeout(publicExpiryTimer);
  if (publicOpen && windowResult.data?.ends_at) {
    publicExpiryTimer = setTimeout(() => load().catch(e => message(e.message, true)), Math.max(0, new Date(windowResult.data.ends_at).getTime() - Date.now()));
  }
  if (passwordLink && session) return passwordView();
  memberAccess = false; admin = false;
  if (session) {
    const member = await supabase.from('family_members').select('user_id').eq('user_id', session.user.id).maybeSingle();
    if (member.error) return message(member.error.message, true);
    memberAccess = Boolean(member.data);
    if (memberAccess) {
      const role = await supabase.from('archive_admins').select('user_id').eq('user_id', session.user.id).maybeSingle();
      admin = Boolean(role.data);
    }
  }
  if (!memberAccess && !publicOpen) {
    if (!session) return authView();
    const main = layout(); main.append(el('h1', '', 'Invitation pending'), el('p', 'muted', 'Your account needs family access. Contact the archive administrator.')); return;
  }
  const result = memberAccess ? await supabase.from('videos').select('*').order('created_at', { ascending: false }) : await supabase.rpc('public_videos');
  if (result.error) { const main = layout(); main.append(el('p', 'error', result.error.message)); return; }
  videos = result.data.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  if (memberAccess) { try { photos = (await api('photos')).photos || []; } catch { photos = []; } }
  else photos = [];
  libraryView();
}
function libraryView() {
  const yearsOf = video => [...new Set([video.recorded_on?.slice(0, 4), ...((video.title + ' ' + (dvdPart(video) ? video.description : '')).match(/\b(?:19|20)\d{2}\b/g) || [])].filter(Boolean))];
  const yearLabel = video => {
    const years = yearsOf(video).sort();
    return years.length > 1 ? `${years[0]}–${years[years.length - 1]}` : years[0] || '';
  };
  const main = layout();
  main.classList.add('library-main');
  const hero = el('section', 'hero');
  const heroCopy = el('div', 'hero-copy');
  heroCopy.append(el('p', 'eyebrow', 'THE DRZAYICH COLLECTION'), el('h1', '', 'Our stories'));
  const searchWrap = el('label', 'archive-search');
  searchWrap.append(el('span', 'search-icon', '⌕'));
  const search = el('input'); search.placeholder = 'Search all videos for people, places, words, or moments'; search.setAttribute('aria-label', 'Search across all videos');
  searchWrap.append(search); heroCopy.append(searchWrap, el('p', 'search-hint', 'Searches video details, spoken words, and indexed visual scenes across the collection.'));
  const heroActions = el('div', 'hero-actions');
  if (memberAccess) heroActions.append(button(admin ? 'Manage archive' : 'My uploads', manageView, 'primary'));
  heroCopy.append(heroActions); hero.append(heroCopy);
  const publishedPhotos = memberAccess ? photos.filter(photo => photo.status === 'published') : [];
  if (publishedPhotos.length) {
    const photo = el('div', 'hero-photo');
    hero.append(photo);
    photoCarousel(photo, publishedPhotos);
  }
  main.append(hero);
  const browseHeader = el('div', 'browse-header');
  const browseTitle = el('div'); browseTitle.append(el('p', 'eyebrow', 'BROWSE'), el('h2', '', 'The collection'));
  const controls = el('div', 'filters');
  const year = el('select'); year.setAttribute('aria-label', 'Filter by year'); year.append(new Option('All years', ''));
  [...new Set(videos.flatMap(yearsOf))].sort().reverse().forEach(y => year.add(new Option(y, y)));
  const event = el('select'); event.setAttribute('aria-label', 'Filter by event or activity'); event.append(new Option('All events and activities', ''));
  [...new Set(videos.map(v => v.event).filter(Boolean))].sort().forEach(x => event.add(new Option(x, x)));
  const place = el('select'); place.setAttribute('aria-label', 'Filter by place'); place.append(new Option('All places', ''));
  [...new Set(videos.flatMap(v => v.places || []).filter(Boolean))].sort().forEach(x => place.add(new Option(x, x)));
  controls.append(year, event, place); browseHeader.append(browseTitle, controls); main.append(browseHeader);
  const count = el('p', 'result-count'); const clips = el('div'); const videosHeading = el('h2', 'results-heading'); const grid = el('div', 'grid'); main.append(count, clips, videosHeading, grid);
  const photoSection = publishedPhotos.length ? photoGallery(main, publishedPhotos) : null;
  const render = () => {
    const q = search.value.toLowerCase().trim();
    hero.classList.toggle('search-active', Boolean(q));
    if (photoSection) photoSection.hidden = Boolean(q);
    const filtered = videos.filter(v => (!year.value || yearsOf(v).includes(year.value)) && (!event.value || v.event === event.value) && (!place.value || v.places?.includes(place.value)));
    const terms = q.split(/\s+/).filter(Boolean);
    const matches = v => terms.every(term => [v.title, v.description, v.event, ...yearsOf(v), ...(v.people || []), ...(v.places || [])].join(' ').toLowerCase().includes(term));
    const list = groupLibraryVideos(filtered).filter(group => group.videos.some(matches));
    const moments = q ? findClips(filtered, q) : [];
    count.textContent = q ? `${moments.length} matching moment${moments.length === 1 ? '' : 's'} · ${list.length} matching video${list.length === 1 ? '' : 's'}` : `${list.length} video${list.length === 1 ? '' : 's'}`;
    clear(clips); clear(grid);
    if (q && list.length && !moments.length) clips.append(el('p', 'muted', 'These videos match their title or description. No timestamped spoken line or visual scene matches this search, so an exact clip is not available yet.'));
    if (moments.length) {
      clips.append(el('h2', 'results-heading', 'Matching moments'));
      const clipList = el('div', 'clip-list');
      for (const match of moments.slice(0, 50)) {
        const item = el('article', 'clip-result');
        const detail = el('div', 'clip-detail');
        const clipMeta = el('p', 'clip-meta', `${match.source === 'face' ? 'PERSON ON SCREEN' : match.source === 'scene' ? 'VISUAL SCENE' : 'SPOKEN LINE'}  ·  ${time(match.start)}–${time(match.end)}`);
        detail.append(clipMeta, el('h3', '', match.video.title), el('p', 'clip-excerpt', match.segment.text));
        item.append(detail, button('Play moment', () => play(match.video, match), 'clip-play'));
        clipList.append(item);
      }
      clips.append(clipList);
      if (moments.length > 50) clips.append(el('p', 'muted', 'Showing the first 50 moments. Refine your search to see others.'));
    }
    videosHeading.textContent = list.length ? (q ? 'Matching videos' : 'All videos') : '';
    if (!list.length && !moments.length) grid.append(el('p', 'empty', 'No matching videos or moments yet.'));
    for (const group of list) {
      const video = group.videos[0];
      const card = el('article', 'card'); const cover = button('', () => play(video), 'cover');
      if (video.thumbnail_key?.startsWith('data:image/')) cover.style.backgroundImage = `url("${video.thumbnail_key}")`;
      cover.setAttribute('aria-label', `Play ${group.title}${group.videos.length > 1 ? ', part 1' : ''}`);
      cover.append(el('span', 'cover-play'));
      if (video.status === 'draft') cover.append(el('span', 'draft-badge', 'DRAFT'));
      const body = el('div', 'card-body'); body.append(el('h3', '', group.title), el('p', 'muted', [group.videos.length > 1 ? `${group.videos.length} parts` : '', yearLabel(video), video.event, ...(video.places || [])].filter(Boolean).join(' · ')));
      if (q && video.description) body.append(el('p', 'muted', video.description.length > 220 ? `${video.description.slice(0, 217)}…` : video.description));
      card.append(cover, body); grid.append(card);
    }
  };
  for (const control of [search, year, event, place]) control.addEventListener('input', render);
  render();
}
function time(seconds) { const n = Math.floor(seconds); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; }
async function play(video, clip = null) {
  selected = video;
  const dialog = el('dialog', 'player-dialog');
  const top = el('div', 'dialog-top'); top.append(el('h2', '', video.title), button('Close', () => dialog.close(), 'subtle')); dialog.append(top);
  const part = dvdPart(video);
  const parts = part ? groupLibraryVideos(videos).find(group => group.videos.some(entry => entry.id === video.id))?.videos || [] : [];
  if (parts.length > 1) {
    const navigation = el('div', 'part-navigation');
    navigation.append(el('span', '', 'Video parts'));
    for (const entry of parts) {
      const partButton = button(`Part ${dvdPart(entry).part}`, () => { dialog.close(); play(entry); }, 'subtle');
      if (entry.id === video.id) { partButton.disabled = true; partButton.setAttribute('aria-current', 'true'); }
      navigation.append(partButton);
    }
    dialog.append(navigation);
  }
  const player = el('video'); player.controls = true; player.playsInline = true; player.preload = 'metadata'; dialog.append(player);
  if (clip) {
    const clipBar = el('div', 'clip-bar');
    const endClip = () => { clip = null; clipBar.remove(); };
    clipBar.append(el('span', '', `Clip ${time(clip.start)}–${time(clip.end)}`), button('Watch full video from here', () => { endClip(); player.play(); }, 'subtle'));
    dialog.append(clipBar);
    player.addEventListener('timeupdate', () => {
      if (clip && player.currentTime >= clip.end) {
        endClip();
        player.pause();
      }
    });
  }
  const renew = async () => {
    const position = player.currentTime || 0, wasPlaying = !player.paused;
    try {
      player.src = (await api(`playback/${video.id}`)).url;
      player.addEventListener('loadedmetadata', () => { player.currentTime = position || clip?.start || 0; if (wasPlaying || clip) player.play().catch(() => {}); }, { once: true });
    } catch (error) { message(error.message, true); }
  };
  await renew();
  const refresh = setInterval(renew, 4 * 60 * 1000);
  const detail = el('p', 'muted', [video.recorded_on, video.event, ...video.people, ...video.places].filter(Boolean).join(' · ')); dialog.append(detail, el('p', '', video.description));
  if (video.transcript.length) {
    dialog.append(el('h3', '', 'Transcript'));
    const lines = el('div', 'transcript');
    for (const segment of video.transcript) lines.append(button(`${time(segment.start)}  ${segment.text}`, () => { player.currentTime = segment.start; player.play(); }, 'transcript-line'));
    dialog.append(lines);
  }
  dialog.addEventListener('close', () => { clearInterval(refresh); player.pause(); dialog.remove(); selected = null; });
  document.body.append(dialog); dialog.showModal();
}
async function downloadVideo(video) {
  try {
    const result = await api(`playback/${video.id}`);
    location.assign(`${result.url}&download=1`);
  } catch (error) { message(error.message, true); }
}
async function uploadStillPhoto(file, publish) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) throw new Error('Choose a JPEG, PNG, or WebP image under 10 MB.');
  const token = (await supabase.auth.getSession()).data.session?.access_token;
  const title = file.name.split('.')[0].trim().slice(0, 120) || 'Family photo';
  const response = await fetch(`${apiBase}/api/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type, 'X-Photo-Title': encodeURIComponent(title), 'X-Photo-Publish': publish ? '1' : '0' }, body: file });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Photo upload failed.');
  return data;
}
function manageView() {
  const main = layout();
  const top = el('div', 'section-head'); top.append(el('h1', '', admin ? 'Manage archive' : 'My uploads'), button('Back to library', libraryView, 'subtle')); main.append(top);
  main.append(el('h2', 'results-heading', 'Videos'));
  const list = el('div', 'admin-list');
  const editable = admin ? videos : videos.filter(video => video.created_by === session.user.id && video.status === 'draft');
  for (const video of editable) {
    const row = el('div', 'admin-row'); row.append(el('div', '', `${video.title} · ${video.status}`), button('Edit', () => editor(video), 'subtle'));
    if (admin) row.append(button('Download MP4 for local transcription', () => downloadVideo(video), 'subtle'));
    list.append(row);
  }
  main.append(list, button('Upload MP4', () => editor(), 'primary'));
  main.append(el('h2', 'results-heading', 'Still photos'));
  const photoForm = el('form', 'photo-upload'); photoForm.id = 'photo-upload';
  const photoField = field('Choose JPEG, PNG, or WebP photos (10 MB each)', 'photos', '', 'file');
  const photoInput = photoField.querySelector('input'); photoInput.accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'; photoInput.multiple = true;
  photoForm.append(photoField);
  let publish = null;
  if (admin) {
    const publishLabel = el('label', 'checkbox'); publish = el('input'); publish.type = 'checkbox';
    publishLabel.append(publish, el('span', '', 'Add these photos to the home rotation now'));
    photoForm.append(publishLabel);
  } else photoForm.append(el('p', 'muted', 'Photos stay private as drafts until an archive admin adds them to the family rotation.'));
  const uploadButton = el('button', 'primary', 'Upload photos'); uploadButton.type = 'submit'; photoForm.append(uploadButton); main.append(photoForm);
  photoForm.addEventListener('submit', async event => {
    event.preventDefault(); const files = [...photoInput.files]; if (!files.length) return message('Choose at least one photo.', true);
    uploadButton.disabled = true;
    try {
      for (const [index, file] of files.entries()) {
        message(`Uploading photo ${index + 1} of ${files.length}…`);
        await uploadStillPhoto(file, Boolean(publish?.checked));
      }
      photos = (await api('photos')).photos || [];
      manageView(); message(`${files.length} photo${files.length === 1 ? '' : 's'} uploaded${publish?.checked ? ' and added to the home rotation' : ' for review'}.`);
    } catch (error) { message(error.message, true); uploadButton.disabled = false; }
  });
  const drafts = photos.filter(photo => photo.status === 'draft');
  if (drafts.length) {
    main.append(el('h3', 'results-heading', admin ? 'Photos awaiting review' : 'My photo drafts'));
    const draftList = el('div', 'photo-drafts');
    for (const photo of drafts) {
      const row = el('div', 'photo-draft');
      const image = el('img'); image.alt = photo.title;
      privatePhotoUrl(photo).then(src => { if (image.isConnected) image.src = src; }).catch(() => {});
      row.append(image, el('span', '', photo.title));
      if (admin) row.append(button('Add to rotation', async () => {
        try { await api('photos/approve', 'POST', { key: photo.key }); photos = (await api('photos')).photos || []; manageView(); message('Photo added to the family rotation.'); }
        catch (error) { message(error.message, true); }
      }, 'subtle'));
      draftList.append(row);
    }
    main.append(draftList);
  }
}
async function thumbnail(file) {
  return new Promise(resolve => {
    const video = document.createElement('video'); const blobUrl = URL.createObjectURL(file);
    video.preload = 'metadata'; video.muted = true; video.src = blobUrl;
    const done = data => { URL.revokeObjectURL(blobUrl); resolve(data); };
    video.onloadedmetadata = () => { video.currentTime = Math.min(1, Math.max(0, video.duration / 2)); };
    video.onseeked = () => { const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270; canvas.getContext('2d').drawImage(video, 0, 0, 480, 270); done(canvas.toDataURL('image/jpeg', .65)); };
    video.onerror = () => done(null);
    setTimeout(() => done(null), 10000);
  });
}
function uploadPart(blob, state, number, onProgress) {
  return new Promise(async (resolve, reject) => {
    const token = (await supabase.auth.getSession()).data.session?.access_token;
    const xhr = new XMLHttpRequest();
    const params = new URLSearchParams({ key: state.key, uploadId: state.uploadId, number: String(number) });
    xhr.open('PUT', `${apiBase}/api/uploads/part?${params}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded); };
    xhr.onload = () => { const result = JSON.parse(xhr.responseText || '{}'); xhr.status >= 200 && xhr.status < 300 ? resolve(result) : reject(new Error(result.error || 'Upload failed')); };
    xhr.onerror = () => reject(new Error('Upload interrupted. Select the same file to resume.'));
    xhr.send(blob);
  });
}
async function upload(file, progress) {
  if (!/\.mp4$/i.test(file.name) || file.size > 20 * 1024 ** 3) throw new Error('Choose an MP4 under 20 GB.');
  const marker = storageKey(file);
  let state = JSON.parse(localStorage.getItem(marker) || 'null');
  if (!state) { state = { ...(await api('uploads/start', 'POST', { name: file.name, size: file.size })), parts: [] }; localStorage.setItem(marker, JSON.stringify(state)); }
  if (state.completed) { progress(100); return state.key; }
  const count = Math.ceil(file.size / state.partSize);
  for (let number = 1; number <= count; number++) {
    if (state.parts.some(p => p.partNumber === number)) continue;
    const start = (number - 1) * state.partSize;
    const chunk = file.slice(start, Math.min(file.size, start + state.partSize));
    const part = await uploadPart(chunk, state, number, loaded => progress(Math.min(99, Math.round((start + loaded) / file.size * 100))));
    state.parts.push(part); localStorage.setItem(marker, JSON.stringify(state));
    progress(Math.min(99, Math.round(Math.min(file.size, start + chunk.size) / file.size * 100)));
  }
  await api('uploads/complete', 'POST', state);
  state.completed = true; localStorage.setItem(marker, JSON.stringify(state)); progress(100);
  return state.key;
}
function editor(video = null) {
  const main = layout();
  const top = el('div', 'section-head'); top.append(el('h1', '', video ? 'Edit video' : 'Upload video'), button('Back', manageView, 'subtle')); main.append(top);
  const form = el('form', 'editor');
  form.append(field('Title', 'title', video?.title || ''), field('What happens in this video? (e.g. basketball game, Christmas dinner, birthday cake)', 'description', video?.description || '', 'textarea'), field('Recorded on', 'recorded_on', video?.recorded_on || '', 'date'), field('Main event or activity (e.g. Basketball, Christmas, Birthday)', 'event', video?.event || ''), field('People (comma separated)', 'people', video?.people.join(', ') || ''), field('Places (comma separated, e.g. Chicago, Grandma’s house)', 'places', video?.places.join(', ') || ''));
  form.elements.namedItem('title').required = true;
  if (!video) { const file = field('MP4 file', 'file', '', 'file'); file.querySelector('input').accept = 'video/mp4,.mp4'; file.querySelector('input').required = true; form.prepend(file); }
  const transcript = field('Local Whisper transcript (SRT, VTT or JSON)', 'transcript', '', 'file'); transcript.querySelector('input').accept = '.srt,.vtt,.json,text/vtt,application/json'; form.append(transcript);
  const scenes = field('Reviewed local visual scene index (JSON)', 'visual_segments', '', 'file'); scenes.querySelector('input').accept = '.json,application/json'; form.append(scenes);
  if (admin) { const faces = field('Approved local face matches (JSON)', 'face_segments', '', 'file'); faces.querySelector('input').accept = '.json,application/json'; form.append(faces); }
  const thumb = field('Custom thumbnail image (optional)', 'thumbnail', '', 'file'); thumb.querySelector('input').accept = 'image/jpeg,image/png,image/webp'; form.append(thumb);
  let check = null;
  if (admin) { const publish = el('label', 'checkbox'); check = el('input'); check.type = 'checkbox'; check.checked = video?.status === 'published'; publish.append(check, el('span', '', 'Publish to family library')); form.append(publish); }
  else form.append(el('p', 'muted', 'Your upload stays private as a draft until an archive admin publishes it.'));
  const progress = el('progress'); progress.max = 100; progress.value = 0; progress.hidden = true; form.append(progress);
  const submit = el('button', 'primary', video ? 'Save changes' : 'Upload video'); submit.type = 'submit'; form.append(submit); main.append(form);
  form.addEventListener('submit', async e => {
    e.preventDefault(); submit.disabled = true;
    try {
      const file = form.elements.namedItem('file')?.files[0];
      let objectKey = video?.object_key;
      let image = video?.thumbnail_key || null;
      if (file) { progress.hidden = false; image = await thumbnail(file); objectKey = await upload(file, percent => { progress.value = percent; message(`Uploading ${percent}%`); }); }
      const imageFile = form.elements.namedItem('thumbnail').files[0];
      if (imageFile) { if (imageFile.size > 150000) throw new Error('Thumbnail must be under 150 KB.'); image = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(imageFile); }); }
      let segments = video?.transcript || [];
      const transcriptFile = form.elements.namedItem('transcript').files[0]; if (transcriptFile) segments = parseTranscript(await transcriptFile.text(), transcriptFile.name);
      const sceneFile = form.elements.namedItem('visual_segments').files[0];
      const faceFile = form.elements.namedItem('face_segments')?.files[0];
      const newScenes = sceneFile ? parseTranscript(await sceneFile.text(), sceneFile.name) : null;
      const newFaces = faceFile ? parseReviewedFaces(await faceFile.text()) : null;
      const visualSegments = mergeVisualSegments(video?.visual_segments || [], newScenes, newFaces);
      const data = { object_key: objectKey, title: formValue(form, 'title'), description: formValue(form, 'description'), recorded_on: formValue(form, 'recorded_on') || null, event: formValue(form, 'event'), people: split(formValue(form, 'people')), places: split(formValue(form, 'places')), thumbnail_key: image, transcript: segments, visual_segments: visualSegments, status: check?.checked ? 'published' : 'draft' };
      const result = video ? await supabase.from('videos').update(data).eq('id', video.id) : await supabase.from('videos').insert({ ...data, created_by: session.user.id });
      if (result.error) throw result.error;
      if (file) localStorage.removeItem(storageKey(file));
      message('Video saved.'); await load();
    } catch (error) { message(error.message, true); submit.disabled = false; }
  });
}
if (supabase) {
  supabase.auth.onAuthStateChange((event, current) => {
    session = current;
    if (event === 'PASSWORD_RECOVERY') passwordView();
    else if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED') setTimeout(() => load().catch(e => message(e.message, true)), 0);
  });
  load().catch(e => message(e.message, true));
} else load();
