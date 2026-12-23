'use strict';

const MOODS = {
  Chill: ['🌙', 'Steady', 10, 'Laid-back, mellow grooves for hanging out.'],
  Club: ['🪩', 'Build up', 20, 'Dance-floor energy and big recognizable hooks.'],
  Party: ['🎉', 'Peak', 20, 'Upbeat, fun, sing-along crowd pleasers.'],
  Workout: ['🏋️', 'Steady', 15, 'Driving beats, high tempo, motivating.'],
  Dinner: ['🍷', 'Steady', 10, 'Warm, smooth, low energy — nothing that takes over the conversation.'],
  Throwback: ['📼', 'Steady', 10, 'The biggest hits of those years.'],
  Romantic: ['❤️', 'Steady', 10, 'Slow jams and love songs.'],
  'Sunday AM': ['☀️', 'Steady', 10, 'Easy, sunny, feel-good.'],
};
const GENRES = ['R&B', 'Hip-Hop', 'Pop', 'Latin', 'Reggaeton', 'Bachata', 'Salsa', 'Merengue', 'Baladas',
  'Freestyle', 'House', 'Deep House', 'Latin House', 'Dance', 'Afrobeats', 'Dancehall', 'Soul', 'Disco', 'Rock', 'Jazz', 'Oldies'];
const FLOWS = ['Steady', 'Build up', 'Peak', 'Wind down'];
const COUNTS = [10, 15, 20, 30];
const COLORS = ['#3ed6f5', '#5edca6', '#f7a94c', '#b99cff', '#ff7aa8', '#f2d94e', '#6c9cff', '#ff9d7a', '#7ee0e0', '#c3d36b'];
const MAX_GENRES = 10, MIN_SHARE = 5, MIN_YEAR = 1960, NOW = new Date().getFullYear();

const byId = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; };
const showMessage = (id, msg) => { const t = byId(id); t.textContent = msg; t.hidden = !msg; };

const state = (() => {
  const defaults = { mood: 'Club', genres: ['Reggaeton', 'Bachata', 'Salsa'], a: 1990, b: NOW, flow: 'Build up', count: 20, clean: false };
  try { return { ...defaults, ...JSON.parse(localStorage.getItem('djbs.state') || '{}') }; } catch { return defaults; }
})();
let cuts = []; // cumulative boundaries (0..100) between genre segments
let reviewedIds = [];
const save = () => localStorage.setItem('djbs.state', JSON.stringify(state));

/* ---------- segmented buttons ---------- */
function segment(container, values, key, onPick) {
  container.replaceChildren(...values.map((v) => {
    const b = el('button', String(v)); b.type = 'button';
    b.addEventListener('click', () => { state[key] = v; save(); paint(); onPick?.(); });
    b.dataset.v = v;
    return b;
  }));
}
function paintSegment(container, key) {
  for (const b of container.children) b.setAttribute('aria-pressed', String(b.dataset.v === String(state[key])));
}

/* ---------- moods ---------- */
function buildMoods() {
  byId('moods').replaceChildren(...Object.entries(MOODS).map(([name, [icon]]) => {
    const b = el('button', '', 'mood'); b.type = 'button'; b.dataset.v = name;
    b.append(el('b', icon), document.createTextNode(name));
    b.addEventListener('click', () => {
      state.mood = name; state.flow = MOODS[name][1]; state.count = MOODS[name][2]; save(); paint();
    });
    return b;
  }));
}

/* ---------- genres & blend ---------- */
function evenCuts() {
  const n = state.genres.length;
  const base = Math.floor(100 / n);
  const sizes = Array(n).fill(base);
  sizes[Math.floor(n / 2)] += 100 - base * n;
  cuts = []; let sum = 0;
  for (const s of sizes.slice(0, -1)) { sum += s; cuts.push(sum); }
}
function sharesList() {
  const edges = [0, ...cuts, 100];
  return state.genres.map((g, i) => [g, edges[i + 1] - edges[i]]);
}
function buildGenres() {
  byId('genres').replaceChildren(...GENRES.map((g) => {
    const b = el('button', g, 'chip'); b.type = 'button'; b.dataset.g = g;
    b.addEventListener('click', () => {
      const on = state.genres.includes(g);
      if (on) state.genres = state.genres.filter((x) => x !== g);
      else if (state.genres.length >= MAX_GENRES) return showMessage('genre-message', `Choose up to ${MAX_GENRES} genres.`);
      else state.genres = GENRES.filter((x) => x === g || state.genres.includes(x));
      showMessage('genre-message', '');
      evenCuts(); save(); paint();
    });
    return b;
  }));
}
function paintBlend() {
  const blend = byId('blend');
  byId('blend-wrap').hidden = !state.genres.length;
  const list = sharesList();
  const nodes = list.map(([g, p], i) => {
    const s = el('div', p >= 26 ? `${g} ${p}` : String(p), 'seg-bar');
    s.classList.toggle('first', i === 0); s.classList.toggle('last', i === list.length - 1);
    s.style.cssText = `flex:${p} 1 0;background:${COLORS[i % COLORS.length]}`;
    return s;
  });
  cuts.forEach((c, i) => {
    const d = el('div', '', 'divider'); d.style.left = c + '%'; d.dataset.i = i;
    d.addEventListener('pointerdown', (e) => startDrag(e, i));
    nodes.push(d);
  });
  blend.replaceChildren(...nodes);
}
function startDrag(e, i) {
  e.preventDefault();
  const rect = byId('blend').getBoundingClientRect();
  const move = (ev) => {
    const pct = Math.round(((ev.clientX - rect.left) / rect.width) * 100);
    const lo = (i ? cuts[i - 1] : 0) + MIN_SHARE, hi = (i < cuts.length - 1 ? cuts[i + 1] : 100) - MIN_SHARE;
    cuts[i] = Math.min(hi, Math.max(lo, pct));
    paintBlend();
  };
  const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
}

/* ---------- years ---------- */
const ya = byId('year-a'), yb = byId('year-b');
function buildYears() {
  for (const i of [ya, yb]) { i.min = MIN_YEAR; i.max = NOW; i.step = 1; }
  const ticks = byId('ticks');
  const span = NOW - MIN_YEAR;
  const marks = [[MIN_YEAR, '1960']];
  for (let y = 1970; y <= NOW; y += 10) marks.push([y, "'" + String(y).slice(2)  + 's']);
  ticks.replaceChildren(...marks.map(([y, t]) => {
    const s = el('span', t); s.style.left = ((y - MIN_YEAR) / span) * 100 + '%'; return s;
  }));
  ya.addEventListener('input', () => { state.a = Math.min(+ya.value, +yb.value); paintYears(); save(); });
  yb.addEventListener('input', () => { state.b = Math.max(+yb.value, +ya.value); paintYears(); save(); });
}
function paintYears() {
  ya.value = state.a; yb.value = state.b;
  const span = NOW - MIN_YEAR;
  const f = byId('rail-fill');
  f.style.left = ((state.a - MIN_YEAR) / span) * 100 + '%';
  f.style.right = (100 - ((state.b - MIN_YEAR) / span) * 100) + '%';
  byId('years-value').textContent = `${state.a} – ${state.b}`;
}

/* ---------- paint ---------- */
function paint() {
  for (const b of byId('moods').children) b.setAttribute('aria-pressed', String(b.dataset.v === state.mood));
  for (const b of byId('genres').children) b.setAttribute('aria-pressed', String(state.genres.includes(b.dataset.g)));
  paintBlend(); paintYears();
  paintSegment(byId('flows'), 'flow'); paintSegment(byId('counts'), 'count');
  byId('clean').checked = state.clean;
  byId('mood-note').textContent = `${MOODS[state.mood][0]} ${state.mood}: ${MOODS[state.mood][3]} Songs open in YouTube Music — no live mixing.`;
}

/* ---------- settings / connection ---------- */
function checkConnection() {
  const s = byId('connection');
  const ready = Config.apiKey && Config.clientId;
  s.dataset.state = ready ? 'online' : 'offline';
  s.textContent = ready ? 'Ready · runs on this phone'
    : Config.apiKey ? 'Add your OAuth client ID in settings ⚙' : 'Add your API key in settings ⚙';
}
byId('api-key').value = Config.apiKey;
byId('client-id').value = Config.clientId;
byId('gemini-key').value = Config.geminiKey;
byId('gemini-model').value = localStorage.getItem('djbs.geminiModel') || '';
byId('gear').addEventListener('click', () => { const p = byId('settings-panel'); p.hidden = !p.hidden; });
byId('connection').addEventListener('click', () => { byId('settings-panel').hidden = false; });
byId('settings').addEventListener('submit', (e) => {
  e.preventDefault();
  Config.save(byId('api-key').value, byId('client-id').value, byId('gemini-key').value, byId('gemini-model').value);
  checkConnection(); showMessage('settings-status', 'Saved on this phone.');
});

/* ---------- review + player screen ---------- */
const PLAY_LEN = { Club: 120, Party: 150, Workout: 150 }; // seconds per song; others play whole songs
const Q = () => Player.P.queue;
let lastSig = '';

function officialUrl(value, path, param) {
  try {
    const u = new URL(value);
    if (u.origin === 'https://music.youtube.com' && u.pathname === path && u.searchParams.get(param)) return u.href;
  } catch {}
  return null;
}
function fmt(sec) { sec = Math.max(0, Math.floor(sec || 0)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; }

function renderTracks() {
  const P = Player.P;
  byId('tracks').replaceChildren(...P.queue.map((t, i) => {
    const li = el('li'); li.dataset.i = i;
    const art = t.thumb ? Object.assign(el('img'), { src: t.thumb, alt: '', loading: 'lazy' }) : el('div', '', 'art');
    const info = el('div', '', 'info');
    const meta = [t.channel, t.requested ? 'Requested' : t.genre, t.year, t.bpm ? t.bpm + ' BPM' : '', t.energy ? 'E' + t.energy : ''].filter(Boolean).join(' · ');
    info.append(el('strong', t.title), el('p', meta));
    li.append(el('span', String(i + 1), 'n'), art, info);
    info.addEventListener('click', () => { if (P.started) Player.playIndex(i); });
    const url = officialUrl(t.url, '/watch', 'v');
    if (url) { const a = el('a', '↗'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.setAttribute('aria-label', 'Open ' + t.title + ' in YouTube Music'); li.append(a); }
    if (i > P.idx) {
      const rm = el('button', '✕', 'rm'); rm.type = 'button'; rm.setAttribute('aria-label', 'Remove ' + t.title);
      rm.addEventListener('click', () => { if (P.started ? Player.remove(i) : (P.queue.splice(i, 1), Player.P.onChange())) lastSig = ''; });
      li.append(rm);
    }
    return li;
  }));
}
function sync() {
  const P = Player.P;
  const sig = P.queue.map((t) => t.videoId).join(',') + '|' + P.idx;
  if (sig !== lastSig) { lastSig = sig; renderTracks(); }
  [...byId('tracks').children].forEach((li, i) => {
    li.classList.toggle('playing', i === P.idx);
    li.classList.toggle('played', i < P.idx);
  });
  const t = P.queue[P.idx];
  const playing = P.started && t;
  byId('now').hidden = !playing;
  byId('controls').hidden = !P.started;
  byId('play-mix').hidden = P.started || !P.queue.length;
  byId('stage').hidden = !P.started;
  if (playing) {
    byId('now-title').textContent = t.title;
    const nx = P.queue[P.idx + 1];
    byId('now-sub').textContent = `${fmt(P.pos)} / ${fmt(P.dur)}${nx ? ' · Next: ' + nx.title : ' · Last song'}${P.fading ? ' · blending…' : ''}`;
    byId('pp').textContent = P.paused ? '▶' : '⏸';
  }
  byId('create').hidden = !P.queue.length || !byId('playlist-result').hidden;
  byId('more').hidden = !P.queue.length;
  byId('request-btn').hidden = !P.queue.length;
}
Player.P.onChange = sync;

function showPlaylist(value) {
  const url = officialUrl(value, '/playlist', 'list');
  if (!url) return false;
  byId('playlist-url').textContent = url; byId('open-playlist').href = url;
  byId('playlist-result').hidden = false; sync();
  return true;
}
function showScreen(name) {
  byId('pick').hidden = name !== 'pick'; byId('mix').hidden = name !== 'mix';
  window.scrollTo(0, 0);
}
function currentSettings(count = state.count) {
  return {
    mood: state.mood, genres: Object.fromEntries(sharesList()), startYear: state.a, endYear: state.b,
    flow: state.flow, count, clean: state.clean,
  };
}

async function makeMix() {
  if (!state.genres.length) { showMessage('genre-message', 'Select at least one genre.'); return; }
  Player.stop(); Player.P.started = false;
  Player.P.queue = []; Player.P.idx = -1; lastSig = '';
  showScreen('mix');
  byId('playlist-result').hidden = true; byId('request-panel').hidden = true;
  showMessage('plan-error', ''); showMessage('create-error', '');
  byId('mix-title').textContent = `${state.mood} · ${state.flow}`;
  byId('mix-sub').textContent = `${state.genres.join(', ')} · ${state.a}–${state.b}${state.clean ? ' · clean' : ''}`;
  byId('plan-status').textContent = 'Searching YouTube…'; sync();
  try {
    const data = await planPlaylist(currentSettings());
    Player.P.queue = data.tracks; Player.P.idx = -1;
    Player.ensurePlayers().catch(() => {}); // preload so the Play tap starts audio instantly
    byId('plan-status').textContent = data.tracks.length
      ? `${data.tracks.length} of ${state.count} songs found. ${data.note || ''} ${data.fallback ? '(Smart planner failed: ' + data.fallback + ')' : ''} ${data.fromMemory ? data.fromMemory + ' from memory (no search used).' : ''} ${data.notes?.find((n) => /daily search limit/.test(n)) || ''} Tap ▶ Play mix, or remove songs first.` : 'No songs matched this plan.';
    byId('playlist-title').value = `DJ Big Spanish — ${state.mood}`;
  } catch (e) {
    byId('plan-status').textContent = ''; showMessage('plan-error', e.message);
  }
  sync();
}

byId('pick').addEventListener('submit', (e) => { e.preventDefault(); makeMix(); });
byId('remix').addEventListener('click', makeMix);
byId('change').addEventListener('click', () => {
  if (Player.P.started && !confirm('Stop the current mix?')) return;
  Player.stop(); Player.P.started = false; showScreen('pick');
});
byId('clean').addEventListener('change', (e) => { state.clean = e.target.checked; save(); });

byId('play-mix').addEventListener('click', async () => {
  const btn = byId('play-mix'); btn.disabled = true;
  try { await Player.start(Q(), PLAY_LEN[state.mood] || 0); }
  catch (e) { showMessage('plan-error', e.message); }
  btn.disabled = false; sync();
});
byId('pp').addEventListener('click', () => Player.toggle());
byId('skip').addEventListener('click', () => Player.next());
byId('stop').addEventListener('click', () => { Player.stop(); Player.P.started = false; Player.P.idx = -1; lastSig = ''; sync(); });

byId('more').addEventListener('click', async () => {
  const btn = byId('more'); btn.disabled = true; btn.textContent = 'Finding…';
  try {
    const have = Q();
    const data = await planPlaylist({ ...currentSettings(10), excludeIds: have.map((t) => t.videoId), excludeTitles: have.map((t) => t.title) });
    Player.append(data.tracks);
    byId('plan-status').textContent = `Added ${data.tracks.length} more songs.`;
  } catch (e) { showMessage('plan-error', e.message); }
  btn.disabled = false; btn.textContent = '＋10 more';
});

byId('request-btn').addEventListener('click', () => { const p = byId('request-panel'); p.hidden = !p.hidden; if (!p.hidden) byId('request-q').focus(); });
byId('request-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = byId('request-q').value.trim(); if (!q) return;
  const box = byId('request-results'); box.replaceChildren(el('p', 'Searching…', 'hint'));
  try {
    const results = await searchSongs(q);
    box.replaceChildren(...(results.length ? results : []).map((r) => {
      const row = el('div', '', 'req');
      const txt = el('div', '', 'info'); txt.append(el('strong', r.title), el('p', r.channel));
      const b = el('button', 'Play next', 'ghost small'); b.type = 'button';
      b.addEventListener('click', () => {
        if (Player.P.started) Player.insertNext(r); else Q().unshift(r);
        lastSig = ''; sync(); row.replaceChildren(el('p', `Added: ${r.title}`, 'hint'));
      });
      row.append(txt, b); return row;
    }));
    if (!results.length) box.replaceChildren(el('p', 'No results.', 'hint'));
  } catch (err) { box.replaceChildren(el('p', err.message, 'error')); }
});

byId('create').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = byId('create-button');
  const title = byId('playlist-title').value.trim();
  const ids = Q().filter((t) => !t.failed).map((t) => t.videoId);
  if (btn.disabled || !ids.length || !title) return;
  showMessage('create-error', ''); btn.disabled = true; btn.textContent = 'Creating…';
  try {
    const data = await createPlaylist(title, ids);
    if (!showPlaylist(data.url)) throw new Error('No YouTube Music playlist link was returned.');
  } catch (err) {
    showMessage('create-error', err.message); showPlaylist(err.playlistUrl);
  } finally { btn.disabled = false; btn.textContent = 'Save as YouTube Music playlist'; }
});

/* ---------- init ---------- */
state.genres = GENRES.filter((g) => state.genres.includes(g));
buildMoods(); buildGenres(); buildYears();
segment(byId('flows'), FLOWS, 'flow'); segment(byId('counts'), COUNTS, 'count');
if (state.genres.length) evenCuts();
paint(); checkConnection();
