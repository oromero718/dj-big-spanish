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
  get geminiKey() { return localStorage.getItem('djbs.geminiKey') || ''; },
  get geminiModel() {
    const m = (localStorage.getItem('djbs.geminiModel') || '').trim();
    // ignore blank or retired model names saved by earlier versions
    return !m || /^gemini-(1\.|2\.)/.test(m) ? 'gemini-3.5-flash-lite' : m;
  },
  save(apiKey, clientId, geminiKey = '', geminiModel = '') {
    localStorage.setItem('djbs.apiKey', apiKey.trim());
    localStorage.setItem('djbs.clientId', clientId.trim());
    localStorage.setItem('djbs.geminiKey', geminiKey.trim());
    localStorage.setItem('djbs.geminiModel', geminiModel.trim());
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
  let reason = '', code = '';
  try {
    const e = (await response.json()).error || {};
    reason = e.message || ''; code = e.errors?.[0]?.reason || e.status || '';
  } catch {}
  const isGemini = url.includes('generativelanguage');
  const quota = /quota|dailyLimit|rateLimit|RESOURCE_EXHAUSTED/i.test(code + ' ' + reason) || response.status === 429;
  let msg = reason || `YouTube request failed (HTTP ${response.status}).`;
  if (quota) msg = isGemini
    ? "Gemini's free daily limit is used up. It resets at midnight Pacific (3 am Eastern)."
    : "YouTube's daily search limit is used up. It resets at midnight Pacific (3 am Eastern). Songs the app already remembers still work.";
  const err = new Error(msg);
  err.status = response.status; err.quota = quota; err.source = isGemini ? 'gemini' : 'youtube';
  throw err;
}

// Remembers song -> YouTube video matches on this phone, so repeat songs cost no search quota.
// About 100-150 bytes per song; keeps the 2,000 most recently used.
const SongMemory = {
  KEY: 'djbs.songMemory', MAX: 2000, map: null,
  key(artist, title) { return normTitle(artist) + '|' + normTitle(title); },
  load() {
    if (!this.map) {
      try { this.map = new Map(Object.entries(JSON.parse(localStorage.getItem(this.KEY) || '{}'))); }
      catch { this.map = new Map(); }
    }
    return this.map;
  },
  get(artist, title) {
    const m = this.load(), k = this.key(artist, title), v = m.get(k);
    if (v) { m.delete(k); m.set(k, v); } // mark as recently used
    return v || null;
  },
  put(artist, title, v) {
    const m = this.load(), k = this.key(artist, title);
    m.delete(k); m.set(k, v);
    while (m.size > this.MAX) m.delete(m.keys().next().value);
  },
  save() {
    if (!this.map) return;
    try { localStorage.setItem(this.KEY, JSON.stringify(Object.fromEntries(this.map))); }
    catch { /* storage full or blocked: just skip remembering */ }
  },
  get size() { return this.load().size; },
};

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
  'Deep House': ['deep house songs', 'deep house tracks official audio'],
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

async function planBySearch(s) {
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
      catch (e) { if (e.quota) throw e; throw new Error(`YouTube search failed: ${e.message}`); }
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


/* ---------------- Song planner (Gemini) ---------------- */
const MOOD_RECIPE = {
  Chill: ['70–105', 'Laid-back, relaxed, mellow grooves for hanging out'],
  Club: ['98–130', 'A club night: dance-floor energy, big recognizable hooks'],
  Party: ['95–130', 'A house party: upbeat, fun, sing-along crowd pleasers'],
  Workout: ['120–150', 'Driving beats, high tempo, motivating'],
  Dinner: ['60–105', 'Warm, smooth, low energy, nothing that takes over the conversation'],
  Throwback: ['any', 'The biggest hits of those years, instantly recognizable'],
  Romantic: ['60–95', 'Slow jams and love songs'],
  'Sunday AM': ['80–115', 'Easy, sunny, feel-good, upbeat but gentle'],
};
const FLOW_RULE = {
  Steady: 'Keep the energy even the whole way',
  'Build up': 'Start mid-tempo and build energy and tempo track by track to a peak at the end',
  Peak: 'High energy from start to finish',
  'Wind down': 'Start lively and slowly bring the energy down to mellow at the end',
};

function plannerPrompt(s, n, avoid) {
  const [tempo, desc] = MOOD_RECIPE[s.mood] || ['any', s.mood];
  const genres = Object.entries(s.genres).map(([g, p]) => `${g} ${p}%`).join(', ');
  const multi = Object.keys(s.genres).length > 1;
  return [
    'You are an expert DJ building a set.',
    `Mood: ${s.mood} — ${desc}.`,
    `Genres with share of the set: ${genres}.` + (multi ? ' Play each genre as a block sized to its share, order the blocks so tempo flows, and end each block on a song that bridges to the next.' : ''),
    `Original release years: ${s.startYear}–${s.endYear} (by original release year).`,
    `Flow: ${s.flow} — ${FLOW_RULE[s.flow] || ''}.`,
    s.clean ? 'Clean only: radio-friendly songs, none known for explicit lyrics.' : '',
    `Return exactly ${n} songs in play order.`,
    'Rules: real, popular songs available on YouTube Music; exact official title; the main original artist with no "feat."; no live versions, remixes, covers, medleys or karaoke; no duplicates; at most 2 songs per artist.',
    `Tempo rule: neighbouring songs within about 6 BPM (half and double time count as the same tempo), and the whole set inside ${tempo} BPM.`,
    'For each song give: title, artist, year, genre (one of the requested genres), chorus (seconds to the first chorus), bpm, energy (1 = very calm, 10 = peak dance floor) and key (Camelot code, such as 8A). Also give one sentence "note" on how the set flows.',
    avoid.length ? `Do not use any of these songs: ${avoid.join('; ')}.` : '',
  ].filter(Boolean).join('\n');
}

async function askGemini(prompt) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(Config.geminiModel)}:generateContent`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      responseMimeType: 'application/json', temperature: 1,
      responseSchema: {
        type: 'OBJECT', required: ['songs'],
        properties: {
          note: { type: 'STRING' },
          songs: { type: 'ARRAY', items: { type: 'OBJECT', required: ['title', 'artist', 'genre'], properties: {
            title: { type: 'STRING' }, artist: { type: 'STRING' }, year: { type: 'INTEGER' }, genre: { type: 'STRING' },
            chorus: { type: 'INTEGER' }, bpm: { type: 'INTEGER' }, energy: { type: 'INTEGER' }, key: { type: 'STRING' },
          } } },
        },
      },
    },
  };
  let data;
  try {
    data = await ytFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': Config.geminiKey }, body: JSON.stringify(body) });
  } catch (e) {
    if (e.quota) throw e;
    throw new Error(`Song planner failed (model ${Config.geminiModel}): ${e.message}`);
  }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  try { return JSON.parse(text); } catch { throw new Error('Song planner returned an unreadable answer. Try again.'); }
}

async function resolveSong(song) {
  const known = SongMemory.get(song.artist, song.title);
  if (known) {
    return { id: known.id, dur: known.d, cached: true, item: { snippet: {
      title: known.t || song.title, channelTitle: known.c || song.artist, publishedAt: known.p || '',
      thumbnails: { default: { url: `https://i.ytimg.com/vi/${known.id}/default.jpg` } },
    } } };
  }
  const q = `${song.artist} ${song.title} official audio`;
  const params = new URLSearchParams({ key: Config.apiKey, part: 'snippet', type: 'video', videoCategoryId: '10', maxResults: '5', q });
  const data = await ytFetch(`${SEARCH_URL}?${params}`);
  const words = (t) => normTitle(t).split(' ').filter((w) => w.length > 1);
  const want = words(song.title), artist = words(song.artist);
  for (const item of data.items || []) {
    const id = item.id?.videoId; if (!id) continue;
    const title = decode(item.snippet.title);
    if (JUNK.test(title) && !JUNK.test(song.title)) continue;
    const have = new Set(words(title + ' ' + item.snippet.channelTitle));
    const hitTitle = want.filter((w) => have.has(w)).length / Math.max(1, want.length);
    const hitArtist = artist.some((w) => have.has(w));
    if (hitTitle >= 0.6 && hitArtist) {
      SongMemory.put(song.artist, song.title, { id, t: title, c: item.snippet.channelTitle, p: item.snippet.publishedAt });
      return { id, item };
    }
  }
  return null;
}

async function planWithModel(s) {
  const want = s.count;
  const avoid = (s.excludeTitles || []).slice(-60);
  const plan = await askGemini(plannerPrompt(s, want + 5, avoid));
  const songs = (plan.songs || []).filter((x) => x.title && x.artist);
  const perArtist = {}, seen = new Set(s.excludeIds || []), seenT = new Set((s.excludeTitles || []).map(normTitle));
  const tracks = [];
  const queue = songs.filter((x) => {
    const k = x.artist.toLowerCase();
    if ((perArtist[k] || 0) >= 2 || seenT.has(normTitle(x.title))) return false;
    perArtist[k] = (perArtist[k] || 0) + 1; seenT.add(normTitle(x.title)); return true;
  });
  // resolve in small parallel batches, in order, stopping once we have enough
  let i = 0, quotaNote = '', fromMemory = 0;
  const dur = {};
  while (i < queue.length && tracks.length < want) {
    const batch = queue.slice(i, i + Math.min(5, Math.max(1, want - tracks.length + 1)));
    i += batch.length;
    let found;
    try {
      found = await Promise.all(batch.map((x) => resolveSong(x).catch((err) => { if (err.status === 403 || err.quota) throw err; return null; })));
    } catch (err) {
      SongMemory.save();
      // Out of YouTube quota part-way: keep the songs already found if there are enough of them.
      if (err.quota && tracks.length >= Math.ceil(want / 2)) { quotaNote = err.message; break; }
      throw err;
    }
    batch.forEach((x, j) => {
      const f = found[j]; if (!f || seen.has(f.id) || tracks.length >= want) return;
      seen.add(f.id); if (f.cached) fromMemory++;
      if (f.dur) dur[f.id] = f.dur;
      tracks.push({
        videoId: f.id, title: x.title, channel: x.artist, publishedAt: f.item.snippet.publishedAt,
        thumb: f.item.snippet.thumbnails?.default?.url || '', url: `${MUSIC_URL}/watch?v=${f.id}`,
        genre: x.genre, year: x.year, bpm: x.bpm, energy: x.energy, key: x.key,
      });
    });
  }
  // drop anything that isn't a normal-length song (1 quota unit for all unknown lengths)
  const unknown = tracks.filter((t) => dur[t.videoId] === undefined).map((t) => t.videoId);
  if (unknown.length) {
    try {
      const d = await ytFetch(`${YT_API}/videos?part=contentDetails&id=${unknown.join(',')}&key=${Config.apiKey}`);
      for (const v of d.items || []) {
        dur[v.id] = seconds(v.contentDetails?.duration);
        const t = tracks.find((x) => x.videoId === v.id);
        if (t) { const m = SongMemory.get(t.channel, t.title); if (m) m.d = dur[v.id]; }
      }
    } catch {}
  }
  SongMemory.save();
  const good = tracks.filter((t) => dur[t.videoId] === undefined || (dur[t.videoId] >= 100 && dur[t.videoId] <= 600));
  const notes = [...NOTES];
  if (fromMemory) notes.push(`${fromMemory} of ${good.length} songs came from the app's memory (no YouTube search used).`);
  if (quotaNote) notes.push(quotaNote);
  return { tracks: good, allocation: allocate(s.genres, s.count), notes, note: plan.note || '', planner: 'model', requested: songs.length, fromMemory };
}

async function planPlaylist(s) {
  if (!Config.apiKey) throw new Error('Add your YouTube API key in Settings first.');
  if (Config.geminiKey) {
    try {
      const r = await planWithModel(s);
      if (r.tracks.length >= Math.ceil(s.count / 2)) return r;
    } catch (e) {
      // Keyword search needs YouTube too, so it can't help once YouTube's quota is gone.
      if (e.quota && e.source === 'youtube') throw e;
      const r = await planBySearch(s);
      r.notes.push(`Smart planner unavailable (${e.message}); used keyword search instead.`);
      r.fallback = e.message;
      return r;
    }
  }
  return planBySearch(s);
}
