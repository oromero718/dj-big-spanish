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

const GENRE_QUERY = {
  'R&B': ['r&b hits', 'r&b classics', 'rnb slow jams'],
  'Hip-Hop': ['hip hop hits', 'rap classics', 'hip hop official video'],
  Pop: ['pop hits', 'pop official video'],
  Latin: ['latin hits', 'latin pop éxitos', 'música latina éxitos'],
  Reggaeton: ['reggaeton éxitos', 'reggaeton hits', 'reggaeton clásico'],
  Bachata: ['bachata éxitos', 'bachata romántica', 'bachata clásicos'],
  Salsa: ['salsa éxitos', 'salsa clásicos', 'salsa romántica', 'salsa dura'],
  Merengue: ['merengue éxitos', 'merengue clásicos', 'merengue bailable'],
  Baladas: ['baladas románticas', 'baladas en español éxitos'],
  Freestyle: ['freestyle music classics', 'freestyle dance hits 80s', 'freestyle nyc'],
  House: ['house music hits', 'house classics'],
  'Latin House': ['latin house', 'latin house dance hits'],
  Dance: ['dance hits', 'dance pop club', 'eurodance classics'],
  Afrobeats: ['afrobeats hits', 'afrobeats official video'],
  Dancehall: ['dancehall hits', 'dancehall classics'],
  Soul: ['soul classics', 'soul hits'],
  Disco: ['disco classics', 'disco hits'],
  Rock: ['rock hits', 'classic rock'],
  Jazz: ['jazz classics', 'smooth jazz'],
  Oldies: ['oldies hits', 'oldies but goodies'],
};
const MOOD_HINT = { Chill: 'chill', Club: 'club', Party: 'party', Workout: 'workout', Dinner: 'smooth', Throwback: 'throwback', Romantic: 'romantic', 'Sunday AM': 'feel good' };
const JUNK = /\b(mix|megamix|compilation|playlist|non[- ]?stop|hour|hours|hrs|full album|live|cover|karaoke|tutorial|reaction|remix|medley|top \d+|best of|greatest hits|interview|podcast|instrumental|slowed|sped up|8d|nightcore)\b|\d+\s*(songs|hits)/i;

const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
function shuffle(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const normTitle = (t) => t.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/official.*$|lyrics?.*$|video.*$|audio.*$/g, '').replace(/[^a-z0-9áéíóúñ ]/g, ' ').replace(/\s+/g, ' ').trim();
function seconds(iso) { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; }

function queriesFor(genre, s, n) {
  const bases = GENRE_QUERY[genre] || [`${genre} hits`];
  const mood = MOOD_HINT[s.mood] || '';
  const years = [];
  const span = (s.endYear ?? 0) - (s.startYear ?? 0);
  const useYears = s.startYear != null && !(s.startYear <= 1960 && s.endYear >= new Date().getFullYear());
  const out = [];
  for (let i = 0; i < n; i++) {
    const parts = [pick(bases)];
    if (useYears) {
      // sample a year inside the chosen range; vary the sample every query
      const y = s.startYear + rand(span + 1);
      parts.push(String(y));
    }
    if (mood && Math.random() < 0.5) parts.push(mood);
    out.push(parts.join(' '));
  }
  return [...new Set(out)];
}

async function planPlaylist(s) {
  if (!Config.apiKey) throw new Error('Add your YouTube API key in Settings first.');
  const allocation = allocate(s.genres, s.count);
  const tracks = [];
  const seenId = new Set(s.excludeIds || []), seenTitle = new Set((s.excludeTitles || []).map(normTitle)), perChannel = {};
  let searches = 0;

  for (const [genre, target] of Object.entries(allocation)) {
    if (!target) continue;
    const nSearch = Math.min(5, Math.max(2, Math.ceil(target / 5) + 1));
    const candidates = [];
    for (const q of queriesFor(genre, s, nSearch)) {
      const params = new URLSearchParams({
        key: Config.apiKey, part: 'snippet', type: 'video', videoCategoryId: '10',
        safeSearch: s.clean ? 'strict' : 'moderate', maxResults: '50', q,
      });
      let data;
      try { data = await ytFetch(`${SEARCH_URL}?${params}`); searches++; }
      catch (e) { throw new Error(`YouTube search failed: ${e.message}`); }
      for (const item of data.items || []) {
        const id = item.id?.videoId;
        const title = decode(item.snippet?.title || '');
        if (!id || seenId.has(id) || JUNK.test(title)) continue;
        candidates.push({ id, title, item });
      }
    }
    // verify duration (real songs only) with one cheap videos.list call
    const uniq = [...new Map(candidates.map((c) => [c.id, c])).values()];
    const dur = {};
    for (let i = 0; i < uniq.length; i += 50) {
      const ids = uniq.slice(i, i + 50).map((c) => c.id).join(',');
      try {
        const d = await ytFetch(`${YT_API}/videos?part=contentDetails&id=${ids}&key=${Config.apiKey}`);
        for (const v of d.items || []) dur[v.id] = seconds(v.contentDetails?.duration);
      } catch { /* duration check is best-effort */ }
    }
    const good = shuffle(uniq.filter((c) => dur[c.id] === undefined || (dur[c.id] >= 100 && dur[c.id] <= 480)));
    let need = target;
    for (const c of good) {
      if (need === 0) break;
      const key = normTitle(c.title);
      const ch = c.item.snippet.channelTitle;
      if (seenTitle.has(key) || (perChannel[ch] || 0) >= 2) continue;
      seenId.add(c.id); seenTitle.add(key); perChannel[ch] = (perChannel[ch] || 0) + 1;
      tracks.push({
        videoId: c.id, title: c.title, channel: decode(ch), publishedAt: c.item.snippet.publishedAt,
        thumb: c.item.snippet.thumbnails?.default?.url || '', url: `${MUSIC_URL}/watch?v=${c.id}`, genre,
      });
      need--;
    }
  }
  const notes = [...NOTES];
  if (tracks.length < s.count) notes.push('YouTube returned fewer unique matches than requested.');
  return { tracks, allocation, notes, searches };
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

async function searchSongs(q) {
  if (!Config.apiKey) throw new Error('Add your YouTube API key in Settings first.');
  const params = new URLSearchParams({
    key: Config.apiKey, part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '6', q,
  });
  const data = await ytFetch(`${SEARCH_URL}?${params}`);
  return (data.items || []).filter((i) => i.id?.videoId).map((i) => ({
    videoId: i.id.videoId, title: decode(i.snippet.title), channel: decode(i.snippet.channelTitle),
    publishedAt: i.snippet.publishedAt, thumb: i.snippet.thumbnails?.default?.url || '',
    url: `${MUSIC_URL}/watch?v=${i.id.videoId}`, genre: 'Requested', requested: true,
  }));
}
