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

function wifiGuide() {
  const shared = html.slice(html.indexOf('</form>'), html.indexOf('<section id="mix"'));
  const guide = shared.match(/<details class="card">\s*<summary[^>]*>Connect Wi-Fi speaker<\/summary>(.*?)<\/details>/s);
  assert.ok(guide, 'Wi-Fi guide should be outside both setup and mix');
  return guide[1];
}

test('shared Wi-Fi guide explains Android live mix casting and stopping', () => {
  const copy = wifiGuide().replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(copy, /Wi-Fi alone.*Google Cast/i);
  assert.match(copy, /Android phone.*same Wi-Fi.*Google Home app.*Devices or Favorites.*touch and hold.*Google Home Max.*Google Cast speaker/i);
  assert.match(copy, /Cast my audio.*Cast audio.*return to DJ Big Spanish.*Play mix.*controls/i);
  assert.match(copy, /Google Home.*Stop casting/i);
});

test('Wi-Fi guide links to the Google Home store listing and official casting help', () => {
  const guide = wifiGuide();
  assert.match(guide, /href="https:\/\/play\.google\.com\/store\/apps\/details\?id=com\.google\.android\.apps\.chromecast\.app"[^>]*>Google Home on Google Play<\/a>/);
  assert.ok(guide.includes('href="https://support.google.com/googlenest/answer/7169790"'));
});
