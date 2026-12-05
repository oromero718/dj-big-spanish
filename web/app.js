'use strict';

const MOODS = [
  ['Chill', '🌙'], ['Club', '🪩'], ['Party', '🎉'], ['Workout', '⚡'],
  ['Dinner', '🍷'], ['Throwback', '📼'], ['Romantic', '♥'], ['Sunday AM', '☀'],
];
const GENRES = [
  'R&B', 'Hip-Hop', 'Pop', 'Latin', 'Reggaeton', 'Bachata', 'Salsa',
  'Merengue', 'Baladas', 'Freestyle', 'House', 'Latin House', 'Dance',
  'Afrobeats', 'Dancehall', 'Soul', 'Disco', 'Rock', 'Jazz', 'Oldies',
];
const MAX_GENRES = 10;
const MIN_SHARE = 5;
const CURRENT_YEAR = new Date().getFullYear();
const shares = new Map([['Reggaeton', 34], ['Bachata', 33], ['Salsa', 33]]);
const shareControls = new Map();

const byId = (id) => document.getElementById(id);
const setup = byId('setup');
const generate = byId('generate');
const review = byId('review');
const create = byId('create');
const createButton = byId('create-button');
const titleInput = byId('playlist-title');
const startYear = byId('start-year');
const endYear = byId('end-year');
let reviewedIds = [];

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  if (className) node.className = className;
  return node;
}

function addOptions(container, name, options, selected) {
  for (const [value, icon] of options) {
    const label = element('label', '', 'option');
    const input = element('input');
    input.type = 'radio';
    input.name = name;
    input.value = value;
    input.checked = value === selected;
    const face = element('span');
    if (icon) {
      const symbol = element('b', icon);
      symbol.setAttribute('aria-hidden', 'true');
      face.append(symbol);
    }
    face.append(document.createTextNode(value));
    label.append(input, face);
    container.append(label);
  }
}

function showMessage(id, message) {
  const target = byId(id);
  target.textContent = message;
  target.hidden = !message;
}

function splitEvenly() {
  const base = Math.floor(100 / shares.size);
  let remainder = 100 % shares.size;
  for (const name of shares.keys()) {
    shares.set(name, base + Number(remainder > 0));
    remainder -= 1;
  }
}

function adjustShare(name, change) {
  // Transfer one percentage point between this genre and the largest other share.
  const other = [...shares.keys()]
    .filter((genre) => genre !== name)
    .sort((a, b) => shares.get(b) - shares.get(a))[0];
  if (!other) return;
  const nextShare = shares.get(name) + change;
  const nextOther = shares.get(other) - change;
  if (nextShare < MIN_SHARE || nextOther < MIN_SHARE) return;

  shares.set(name, nextShare);
  shares.set(other, nextOther);
  updateShares();
}

function updateShares() {
  let total = 0;
  let available = 0;
  const segments = [];
  for (const value of shares.values()) {
    total += value;
    if (value > MIN_SHARE) available += 1;
    const segment = element('span');
    segment.style.flex = String(value);
    segments.push(segment);
  }

  for (const [name, value] of shares) {
    const { output, decrease, increase } = shareControls.get(name);
    output.textContent = value + '%';
    decrease.setAttribute('aria-disabled', String(shares.size < 2 || value <= MIN_SHARE));
    increase.setAttribute('aria-disabled', String(available - Number(value > MIN_SHARE) === 0));
  }
  byId('allocation').hidden = shares.size === 0;
  byId('share-total').textContent = total + '% allocated';
  byId('share-bar').replaceChildren(...segments);
}

function renderShares() {
  shareControls.clear();
  const rows = [];
  for (const name of shares.keys()) {
    const row = element('div', '', 'share-row');
    const controls = element('div', '', 'share-controls');
    const output = element('output');
    output.setAttribute('aria-label', name + ' share');
    const decrease = element('button', '−', 'step');
    const increase = element('button', '+', 'step');
    for (const [button, change, action] of [[decrease, -1, 'Decrease'], [increase, 1, 'Increase']]) {
      button.type = 'button';
      button.setAttribute('aria-label', action + ' ' + name + ' share');
      button.addEventListener('click', () => adjustShare(name, change));
    }
    controls.append(decrease, output, increase);
    row.append(element('span', name), controls);
    rows.push(row);
    shareControls.set(name, { output, decrease, increase });
  }
  byId('shares').replaceChildren(...rows);
  updateShares();
}

function addGenre(name) {
  const chip = element('button', name, 'chip');
  chip.type = 'button';
  chip.setAttribute('aria-pressed', String(shares.has(name)));
  chip.addEventListener('click', () => {
    if (shares.has(name)) {
      shares.delete(name);
    } else if (shares.size < MAX_GENRES) {
      shares.set(name, MIN_SHARE);
    } else {
      showMessage('genre-message', 'Choose up to 10 genres per plan.');
      return;
    }
    chip.setAttribute('aria-pressed', String(shares.has(name)));
    showMessage('genre-message', '');
    if (shares.size) splitEvenly();
    renderShares();
  });
  byId('genres').append(chip);
}

function updateYears() {
  byId('start-display').textContent = startYear.value;
  byId('end-display').textContent = endYear.value;
}

function officialUrl(value, path, parameter) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.origin === 'https://music.youtube.com' && !url.username && !url.password &&
        url.pathname === path && url.searchParams.get(parameter)) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

async function apiRequest(path, options) {
  const response = await fetch(path, options);
  const json = response.headers.get('content-type')?.includes('application/json');
  const data = json ? await response.json() : await response.text();
  if (response.ok) return data;

  const detail = data?.detail ?? data?.error ?? data?.message ?? data;
  let message = `Request failed (HTTP ${response.status}).`;
  if (typeof detail === 'string' && detail.trim() && !detail.trimStart().startsWith('<')) {
    message = detail;
  } else if (Array.isArray(detail)) {
    message = detail.map((issue) => issue.msg).filter(Boolean).join(' ') || message;
  } else if (typeof detail?.message === 'string') {
    message = detail.message;
  }
  const error = new Error(message);
  error.playlistUrl = detail?.playlistUrl ?? detail?.url;
  throw error;
}

function post(path, payload) {
  return apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function checkConnection() {
  const status = byId('connection');
  try {
    const data = await apiRequest('/api/health', {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    if (typeof data?.apiKeyConfigured !== 'boolean') throw new Error('Invalid health response');
    status.dataset.state = 'online';
    status.textContent = 'Mac mini connected';
  } catch {
    status.dataset.state = 'offline';
    status.textContent = 'Mac mini unavailable';
  }
}

function renderTracks(tracks) {
  const rows = tracks.map((track, index) => {
    const row = element('li');
    const info = element('div', '', 'track-info');
    const date = element('time', track.publishedAt);
    date.dateTime = track.publishedAt;
    const metadata = element('p', '', 'track-meta');
    metadata.append(track.channel, ' · Uploaded ', date);
    info.append(element('strong', track.title), metadata);

    const url = officialUrl(track.url, '/watch', 'v');
    if (url) {
      const link = element('a', 'Open in YouTube Music ↗');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.setAttribute('aria-label', 'Open ' + track.title + ' in YouTube Music');
      info.append(link);
    }

    const position = element('span', String(index + 1), 'track-index');
    position.setAttribute('aria-hidden', 'true');
    row.append(position, info);
    return row;
  });
  byId('tracks').replaceChildren(...rows);
}

setup.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (generate.disabled) return;
  if (!shares.size) {
    showMessage('genre-message', 'Select at least one genre to generate a plan.');
    byId('genres').querySelector('button').focus();
    return;
  }

  const fields = new FormData(setup);
  const settings = {
    mood: fields.get('mood'),
    genres: Object.fromEntries(shares),
    startYear: Number(fields.get('startYear')),
    endYear: Number(fields.get('endYear')),
    flow: fields.get('flow'),
    count: Number(fields.get('count')),
    clean: fields.has('clean'),
  };

  generate.disabled = true;
  generate.textContent = 'Generating…';
  reviewedIds = [];
  create.hidden = true;
  byId('playlist-result').hidden = true;
  byId('tracks').replaceChildren();
  showMessage('plan-error', '');
  showMessage('create-error', '');
  review.hidden = false;
  byId('plan-status').textContent = 'Searching YouTube for candidates…';

  try {
    const data = await post('/api/plan', settings);
    if (!Array.isArray(data?.tracks)) throw new Error('The server did not return a track list.');
    renderTracks(data.tracks);
    reviewedIds = data.tracks.map((track) => track.videoId);
    const count = reviewedIds.length;
    byId('plan-status').textContent = count
      ? `${count} of ${settings.count} requested tracks returned.`
      : 'No tracks matched this plan.';
    titleInput.value = 'DJ Big Spanish — ' + settings.mood;
    create.hidden = count === 0;
  } catch (error) {
    byId('plan-status').textContent = '';
    showMessage('plan-error', error.message);
  } finally {
    generate.disabled = false;
    generate.textContent = 'Generate playlist plan';
    byId('review-title').focus();
  }
});

function showPlaylist(value) {
  const url = officialUrl(value, '/playlist', 'list');
  if (!url) return false;

  byId('playlist-url').textContent = url;
  byId('open-playlist').href = url;
  byId('playlist-result').hidden = false;
  create.hidden = true;
  byId('open-playlist').focus();
  return true;
}

create.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (createButton.disabled || !reviewedIds.length) return;
  const title = titleInput.value.trim();
  if (!title) {
    showMessage('create-error', 'Enter a playlist title.');
    titleInput.focus();
    return;
  }

  showMessage('create-error', '');
  createButton.disabled = true;
  generate.disabled = true;
  createButton.textContent = 'Creating…';
  try {
    const data = await post('/api/playlists', { title, videoIds: reviewedIds });
    if (!showPlaylist(data?.playlistUrl ?? data?.url)) {
      throw new Error('The server did not return a YouTube Music playlist link.');
    }
  } catch (error) {
    showMessage('create-error', error.message);
    if (!showPlaylist(error.playlistUrl)) createButton.focus();
  } finally {
    createButton.disabled = false;
    generate.disabled = false;
    createButton.textContent = 'Create YouTube Music playlist';
  }
});

addOptions(byId('moods'), 'mood', MOODS, 'Chill');
addOptions(byId('flows'), 'flow', ['Steady', 'Build up', 'Peak', 'Wind down'].map((value) => [value]), 'Steady');
addOptions(byId('counts'), 'count', ['10', '15', '20', '30'].map((value) => [value]), '20');
GENRES.forEach(addGenre);
renderShares();
byId('even-split').addEventListener('click', () => {
  splitEvenly();
  updateShares();
});

for (const input of [startYear, endYear]) input.max = CURRENT_YEAR;
startYear.value = '1960';
endYear.value = CURRENT_YEAR;
startYear.addEventListener('input', () => {
  startYear.value = Math.min(Number(startYear.value), Number(endYear.value));
  updateYears();
});
endYear.addEventListener('input', () => {
  endYear.value = Math.max(Number(startYear.value), Number(endYear.value));
  updateYears();
});
updateYears();
checkConnection();
