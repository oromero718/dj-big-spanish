'use strict';
// In-app player using the official YouTube IFrame Player API.
// Two stacked players give a volume crossfade between songs (not beat-matched).
const Player = (() => {
  const P = { queue: [], idx: -1, active: 0, players: [], fading: null, paused: false, playLen: 0, fade: 6, timer: null, onChange: () => {}, started: false };

  let apiPromise;
  const loadApi = () => (apiPromise ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve();
    window.onYouTubeIframeAPIReady = resolve;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { apiPromise = null; reject(new Error('Could not load the YouTube player. Check your connection.')); };
    document.head.append(s);
  }));

  async function ensurePlayers() {
    if (P.players.length) return;
    await loadApi();
    const make = (id, i) => new Promise((res) => {
      const p = new YT.Player(id, {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, controls: 0, rel: 0, disablekb: 1, modestbranding: 1 },
        events: {
          onReady: () => res(p),
          onStateChange: (ev) => onState(i, ev.data),
          onError: () => onError(i),
        },
      });
    });
    P.players = await Promise.all([make('yt0', 0), make('yt1', 1)]);
  }

  const cur = () => P.queue[P.idx];
  const notify = () => P.onChange();

  function onState(i, st) {
    if (i === P.active && st === YT.PlayerState.ENDED && !P.fading) next(true);
  }
  function onError(i) {
    // not embeddable / removed: skip it
    if (P.fading && i === 1 - P.active) { finishFade(true); return; }
    if (i === P.active) { const t = cur(); if (t) t.failed = true; next(true); }
  }

  function show(i) {
    document.getElementById('yt' + i).style.zIndex = 2;
    document.getElementById('yt' + (1 - i)).style.zIndex = 1;
  }

  function mediaSession() {
    if (!('mediaSession' in navigator) || !cur()) return;
    navigator.mediaSession.playbackState = 'playing';
    navigator.mediaSession.metadata = new MediaMetadata({ title: cur().title, artist: cur().channel, album: 'DJ Big Spanish', artwork: cur().thumb ? [{ src: cur().thumb }] : [] });
    navigator.mediaSession.setActionHandler('play', toggle);
    navigator.mediaSession.setActionHandler('pause', toggle);
    navigator.mediaSession.setActionHandler('nexttrack', () => next());
  }

  async function playIndex(i) {
    await ensurePlayers();
    if (i < 0 || i >= P.queue.length) return stop();
    cancelFade();
    const p = P.players[P.active];
    P.players[1 - P.active].stopVideo();
    P.idx = i; P.paused = false;
    p.setVolume(100); show(P.active);
    p.loadVideoById(cur().videoId);
    startTick(); mediaSession(); notify();
  }

  function startTick() { clearInterval(P.timer); P.timer = setInterval(tick, 250); }

  function tick() {
    if (P.paused || !P.started) return;
    const a = P.players[P.active];
    const t = a.getCurrentTime?.() || 0, d = a.getDuration?.() || 0;
    P.pos = t; P.dur = d;
    if (P.fading) {
      const f = Math.min(1, (performance.now() - P.fading.start) / (P.fading.secs * 1000));
      a.setVolume(Math.round(100 * (1 - f)));
      P.players[1 - P.active].setVolume(Math.round(100 * f));
      if (f > 0.5) show(1 - P.active);
      if (f >= 1) finishFade(false);
    } else if (d > 0 && P.idx + 1 < P.queue.length) {
      const cut = Math.max(20, Math.min(d - P.fade, P.playLen || Infinity));
      if (t >= cut) beginFade(P.fade);
    }
    notify();
  }

  function beginFade(secs) {
    if (P.fading || P.idx + 1 >= P.queue.length) return;
    const other = P.players[1 - P.active];
    other.setVolume(0);
    other.loadVideoById(P.queue[P.idx + 1].videoId);
    P.fading = { start: performance.now(), secs };
  }
  function finishFade(failed) {
    const old = P.players[P.active];
    if (failed) { P.players[1 - P.active].stopVideo(); P.queue[P.idx + 1].failed = true; P.queue.splice(P.idx + 1, 1); P.fading = null; return; }
    old.stopVideo();
    P.active = 1 - P.active; P.idx++; P.fading = null;
    P.players[P.active].setVolume(100); show(P.active);
    mediaSession(); notify();
  }
  function cancelFade() {
    if (!P.fading) return;
    P.players[1 - P.active].stopVideo(); P.players[P.active].setVolume(100); P.fading = null;
  }

  function next(auto) {
    if (P.idx + 1 >= P.queue.length) { if (auto) stop(true); return; }
    if (P.fading) { P.fading.secs = 0.01; return; }
    if (auto) return playIndex(P.idx + 1);
    beginFade(1.5);
  }

  function toggle() {
    if (!P.players.length || P.idx < 0) return;
    P.paused = !P.paused;
    for (const p of P.players) P.paused ? p.pauseVideo() : p.playVideo();
    if (!P.paused && P.fading) P.fading.start = performance.now();
    notify();
  }

  function stop(finished) {
    clearInterval(P.timer); P.started = false; P.fading = null;
    P.players.forEach((p) => p.stopVideo?.());
    P.idx = finished ? P.queue.length : -1; P.paused = false; notify();
  }

  // Best-effort background play: keep the screen awake, and nudge playback if the browser pauses it.
  let wake = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch {}
  }
  document.addEventListener('visibilitychange', () => {
    if (!P.started) return;
    if (document.visibilityState === 'visible') keepAwake();
    if (P.paused) return;
    for (const delay of [250, 1000, 2500]) setTimeout(() => {
      const a = P.players[P.active];
      if (a && a.getPlayerState?.() === 2 && !P.paused) a.playVideo();
    }, delay);
  });

  async function start(queue, playLen, fromIdx = 0) {
    keepAwake();
    P.queue = queue; P.playLen = playLen; P.started = true;
    await playIndex(fromIdx);
  }

  function remove(i) {
    if (i <= P.idx || (P.fading && i === P.idx + 1)) return false;
    P.queue.splice(i, 1); notify(); return true;
  }
  function insertNext(track) {
    const at = P.fading ? P.idx + 2 : P.idx + 1;
    P.queue.splice(Math.max(at, 0), 0, track); notify();
  }
  function append(tracks) { P.queue.push(...tracks); notify(); }

  return { P, start, next, toggle, stop, remove, insertNext, append, playIndex, ensurePlayers, get state() { return P; } };
})();
