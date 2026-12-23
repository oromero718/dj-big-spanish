const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const read = name => require('node:fs').readFileSync('docs/' + name, 'utf8');
const html = read('index.html');

test('House chips toggle independently and feed the blend', () => {
  const app = read('app.js');
  const chips = {};
  const ui = {
    byId: () => ({ replaceChildren() {} }),
    el: (_, name) => ({ dataset: {}, addEventListener(event, fn) { chips[name] = fn; } }),
    showMessage() {}, save() {}, paint() {},
  };
  vm.runInNewContext(`
    ${app.match(/const GENRES = [^;]+;/)[0]}
    const state = {genres: []}, MAX_GENRES = 10;
    let cuts = [];
    ${app.slice(app.indexOf('function evenCuts'), app.indexOf('function paintBlend'))}
    buildGenres();
  `, ui);
  for (const name of ['House', 'Deep House', 'Latin House']) {
    assert.ok(chips[name], name);
    chips[name]();
  }
  chips.House();
  assert.deepEqual(Object.fromEntries(ui.sharesList()), {'Deep House': 50, 'Latin House': 50});
});

test('keyword searches use distinct Deep House song queries and preserve planner shares', async () => {
  const queries = [];
  const engine = {
    URLSearchParams, localStorage: { getItem: key => key.endsWith('apiKey') ? 'fake' : '' },
    fetch: async url => {
      queries.push(new URL(url).searchParams.get('q'));
      return {ok: true, json: async () => ({items: []})};
    },
  };
  vm.runInNewContext(read('engine.js'), engine);
  const settings = {genres: {'Deep House': 50, House: 25, 'Latin House': 25}, count: 8};
  const result = await engine.planPlaylist(settings);
  assert.deepEqual({...result.allocation}, {'Deep House': 4, House: 2, 'Latin House': 2});
  assert.match(engine.plannerPrompt(settings, 13, []), /Deep House 50%, House 25%, Latin House 25%/);
  const aliases = vm.runInNewContext("GENRE_QUERY['Deep House']", engine);
  assert.ok(new Set(aliases).size >= 2);
  for (const q of aliases) assert.match(q, /deep house.*\b(songs?|tracks?)\b/i);
  assert.ok(aliases.includes(queries[0]));
});

test('native speaker guide is available before creating a mix', () => {
  const area = html.slice(html.indexOf('id="make"'), html.indexOf('id="mix"'));
  const guide = area.match(/<details class="card">\s*<summary>[^<]*Bluetooth speaker[^<]*<\/summary>(.*?)<\/details>/is);
  assert.ok(guide);
  const copy = guide[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(copy, /pairing mode.*swipe down.*touch and hold Bluetooth.*Pair new device.*select your speaker/i);
  assert.match(copy, /playing.*Media output/i);
  assert.match(copy, /Android routes.*app can’t pair the speaker directly/i);
});
