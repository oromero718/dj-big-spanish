'use strict';
// On-device engine: talks to YouTube directly from the phone. No server.
const SEARCH_URL = 'https://www.googleapis.com/youtube/v3/search';
const YT_API = 'https://www.googleapis.com/youtube/v3';
const MUSIC_URL = 'https://music.youtube.com';
const SCOPE = 'https://www.googleapis.com/auth/youtube';
const NOTES = [
  'The year range is included only as search context. YouTube publishedAt is the upload date, not the verified original release year.',
  'YouTube strict SafeSearch is best-effort and does not guarantee clean tracks.',
];

const Config = {
  get apiKey() { return localStorage.getItem('djbs.apiKey') || ''; },
  get clientId() { return localStorage.getItem('djbs.clientId') || ''; },
  save(apiKey, clientId) {
    localStorage.setItem('djbs.apiKey', apiKey.trim());
    localStorage.setItem('djbs.clientId', clientId.trim());
  },
};

function allocate(genres, count) {
  const entries = Object.entries(genres);
  const alloc = {};
  const rem = [];
  for (const [g, pct] of entries) {
    alloc[g] = Math.floor((count * pct) / 100);
    rem.push([g, (count * pct) % 100]);
  }
  let left = count - Object.values(alloc).reduce((a, b) => a + b, 0);
  rem.sort((a, b) => b[1] - a[1]); // stable: ties keep input order
  for (const [g] of rem.slice(0, left)) alloc[g] += 1;
  return alloc;
}

function decode(text) {
  const t = document.createElement('textarea');
  t.innerHTML = text;
  return t.value;
}

async function ytFetch(url, options) {
  let response;
  try { response = await fetch(url, options); }
  catch { throw new Error('Could not reach YouTube. Check your connection.'); }
  if (response.ok) return response.json();
  let reason = '';
  try { reason = (await response.json()).error?.message || ''; } catch {}
  const err = new Error(reason || `YouTube request failed (HTTP ${response.status}).`);
  err.status = response.status;
  throw err;
}

async function planPlaylist(s) {
  if (!Config.apiKey) throw new Error('Add your YouTube API key in Settings first.');
  const allocation = allocate(s.genres, s.count);
  const tracks = [];
  const seen = new Set();
  for (const [genre, target0] of Object.entries(allocation)) {
    let target = target0;
    if (!target) continue;
    const terms = [genre, 'music', s.mood, s.flow];
    if (s.startYear != null) terms.push(`${s.startYear}-${s.endYear}`);
    const params = new URLSearchParams({
      key: Config.apiKey, part: 'snippet', type: 'video', videoCategoryId: '10',
      safeSearch: s.clean ? 'strict' : 'moderate', maxResults: '50',
      q: terms.filter(Boolean).join(' '),
    });
    let data;
    try { data = await ytFetch(`${SEARCH_URL}?${params}`); }
    catch (e) { throw new Error(`YouTube search failed: ${e.message}`); }
    for (const item of data.items || []) {
      const id = item.id?.videoId;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      tracks.push({
        videoId: id, title: decode(item.snippet.title), channel: decode(item.snippet.channelTitle),
        publishedAt: item.snippet.publishedAt, thumb: item.snippet.thumbnails?.default?.url || '', url: `${MUSIC_URL}/watch?v=${id}`, genre,
      });
      if (--target === 0) break;
    }
  }
  const notes = [...NOTES];
  if (tracks.length < s.count) notes.push('YouTube returned fewer unique matches than requested.');
  return { tracks, allocation, notes };
}

let gisPromise;
function loadGis() {
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = resolve;
    s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google sign-in. Check your connection.')); };
    document.head.append(s);
  });
  return gisPromise;
}

let token = null; // { value, expires }
async function accessToken() {
  if (token && token.expires > Date.now() + 30000) return token.value;
  if (!Config.clientId) throw new Error('Add your Google OAuth client ID in Settings first.');
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: Config.clientId, scope: SCOPE,
      callback: (r) => {
        if (r.error) return reject(new Error(`Google sign-in failed: ${r.error_description || r.error}`));
        token = { value: r.access_token, expires: Date.now() + r.expires_in * 1000 };
        resolve(token.value);
      },
      error_callback: (e) => reject(new Error(`Google sign-in failed: ${e.type || 'cancelled'}`)),
    });
    client.requestAccessToken();
  });
}

async function createPlaylist(title, videoIds) {
  const bearer = { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' };
  const post = (path, body) => ytFetch(`${YT_API}/${path}`, { method: 'POST', headers: bearer, body: JSON.stringify(body) });
  const playlist = await post('playlists?part=snippet,status', {
    snippet: { title }, status: { privacyStatus: 'private' },
  });
  const url = `${MUSIC_URL}/playlist?list=${playlist.id}`;
  let inserted = 0;
  try {
    for (const videoId of new Set(videoIds)) {
      await post('playlistItems?part=snippet', {
        snippet: { playlistId: playlist.id, resourceId: { kind: 'youtube#video', videoId } },
      });
      inserted++;
    }
  } catch (e) {
    const err = new Error(`Playlist created, but adding tracks stopped after ${inserted}: ${e.message}`);
    err.playlistUrl = url;
    throw err;
  }
  return { playlistId: playlist.id, url, insertedCount: inserted };
}
