/* The library uses the real session model; selecting must never load implicitly. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/data.js');
require('../src/model.js');
require('../src/i18n.js');
require('../src/controls.js');
require('../src/browser.js');
const A = globalThis.Arrangia;
const instances = [];

function create() {
  const commands = [], loaded = [];
  const store = A.createStore({ storage: false, bridge: { dispatch: command => commands.push(command) } });
  const browser = A.createMusicalBrowser(store, { onLoaded: (...args) => loaded.push(args) });
  instances.push({ store, browser });
  return { store, browser, commands, loaded };
}
test.beforeEach(() => A.i18n.setLanguage('fr'));
test.afterEach(() => instances.splice(0).forEach(({ store, browser }) => { browser.dispose(); store.destroy(); }));

test('all ten data families have accurate style and session counts', () => {
  const { browser } = create();
  const styles = browser.getView('styles'), sessions = browser.getView('sessions');
  assert.equal(styles.total, 50);
  assert.equal(sessions.total, 100);
  assert.equal(styles.families.length, 11);
  assert.equal(styles.families[0].count, 50);
  assert.equal(styles.families.slice(1).reduce((sum, item) => sum + item.count, 0), 50);
  assert.equal(sessions.families.slice(1).reduce((sum, item) => sum + item.count, 0), 100);
  for (const family of styles.families.slice(1)) {
    browser.setFilter('styles', 'genre', family.id);
    assert.equal(browser.getView('styles').entries.length, family.count);
    assert.ok(browser.getView('styles').entries.every(entry => entry.genre === family.id));
  }
});

test('search folds accents/case and uses translated musical metadata without changing identifiers', () => {
  const { browser } = create();
  browser.setFilter('styles', 'query', '  ELEGANT  ');
  const plain = browser.getView('styles').entries.map(entry => entry.id);
  assert.ok(plain.includes('three-in-copper'));
  browser.setFilter('styles', 'query', 'ÉLÉGANT');
  assert.deepEqual(browser.getView('styles').entries.map(entry => entry.id), plain);
  browser.setFilter('styles', 'query', 'electronique');
  assert.ok(browser.getView('styles').entries.length > 0);
  assert.ok(browser.getView('styles').entries.every(entry => entry.genre === 'Electronic'));
  browser.setFilter('styles', 'query', 'jazz 108 velvet');
  assert.deepEqual(browser.getView('styles').entries.map(entry => entry.id), ['velvet-swing']);
  browser.setFilter('styles', 'query', '<script>impossible</script>');
  assert.equal(browser.getView('styles').entries.length, 0);
});

test('tempo, meter and mood intersect and family facet counts follow the other filters', () => {
  const { browser } = create();
  browser.setFilter('styles', 'tempo', 'slow');
  assert.ok(browser.getView('styles').entries.every(entry => entry.bpm < 90));
  browser.setFilter('styles', 'tempo', 'medium');
  assert.ok(browser.getView('styles').entries.every(entry => entry.bpm >= 90 && entry.bpm <= 130));
  browser.setFilter('styles', 'meter', '3/4');
  browser.setFilter('styles', 'mood', 'Elegant');
  const view = browser.getView('styles');
  assert.ok(view.entries.length > 0);
  assert.ok(view.entries.every(entry => entry.meter === '3/4' && entry.mood === 'Elegant'));
  assert.equal(view.families[0].count, view.entries.length);
  assert.equal(view.families.slice(1).reduce((sum, item) => sum + item.count, 0), view.entries.length);
  browser.setFilter('styles', 'genre', 'Rock');
  assert.equal(browser.getView('styles').entries.length, 0);
  assert.equal(browser.getView('styles').families.find(item => item.id === 'Jazz').count, view.entries.filter(entry => entry.genre === 'Jazz').length);
});

test('favorites persist in the session model, remain separate by mode and disappear from favorites when removed', () => {
  const { store, browser } = create();
  browser.toggleFavorite('styles', 'velvet-swing');
  browser.toggleFavorite('sessions', 'jazz-sessions-ninth-avenue');
  assert.deepEqual(store.getState().favoriteStyles, ['velvet-swing']);
  assert.deepEqual(store.getState().favoritePresets, ['jazz-sessions-ninth-avenue']);
  browser.setFilter('styles', 'collection', 'favorites');
  browser.setFilter('sessions', 'collection', 'favorites');
  assert.deepEqual(browser.getView('styles').entries.map(entry => entry.id), ['velvet-swing']);
  assert.deepEqual(browser.getView('sessions').entries.map(entry => entry.id), ['jazz-sessions-ninth-avenue']);
  browser.toggleFavorite('styles', 'velvet-swing');
  assert.equal(browser.getView('styles').entries.length, 0);
  assert.equal(browser.getView('styles').counts.favorites, 0);
  const persisted = store.serialize();
  const other = create(); other.store.restore(persisted);
  assert.deepEqual(other.browser.getView('sessions').entries.filter(entry => entry.favorite).map(entry => entry.id), ['jazz-sessions-ninth-avenue']);
});

test('selecting and moving only changes the browser; explicit load applies the real style and preserves chords', () => {
  const { store, browser, commands, loaded } = create();
  store.set('bars.0.chord', 'Dm9');
  const before = store.getState(), commandCount = commands.length;
  assert.equal(browser.select('styles', 'velvet-swing'), true);
  assert.deepEqual(store.getState(), before);
  assert.equal(commands.length, commandCount);
  assert.equal(browser.move('styles', 1), 'after-hours');
  assert.deepEqual(store.getState(), before);
  assert.equal(browser.move('styles', 'last'), A.STYLES.at(-1).id);
  assert.equal(browser.move('styles', 1), A.STYLES.at(-1).id);
  assert.equal(browser.move('styles', 'first'), A.STYLES[0].id);
  assert.equal(browser.load('styles'), true);
  const after = store.getState();
  assert.equal(after.styleId, 'velvet-swing');
  assert.equal(after.bpm, 108);
  assert.deepEqual(after.bars, before.bars);
  assert.equal(commands.at(-1).action, 'style-change');
  assert.equal(loaded.length, 1);
});

test('factory sessions and personal snapshots expose actual metadata and load only explicitly', () => {
  const { store, browser } = create();
  const before = store.getState();
  browser.setFilter('sessions', 'query', 'Ninth Avenue');
  assert.equal(browser.getView('sessions').entries.length, 1);
  const entry = browser.getView('sessions').selected;
  browser.select('sessions', entry.id);
  assert.deepEqual(store.getState(), before);
  browser.load('sessions');
  assert.equal(store.getState().presetId, entry.id);
  assert.deepEqual(store.getState().bars.map(bar => bar.chord), entry.chords);
  store.set('bpm', 137); store.set('meter', '5/4'); store.set('bars.0.chord', 'Emaj7');
  const snapshot = store.saveSnapshot('Été — mon arrangement');
  browser.reset('sessions'); browser.setFilter('sessions', 'collection', 'snapshots');
  const saved = browser.getView('sessions').entries[0];
  assert.equal(saved.id, snapshot.id);
  assert.equal(saved.bpm, 137); assert.equal(saved.meter, '5/4'); assert.equal(saved.chords[0], 'Emaj7');
  browser.setFilter('sessions', 'query', 'ete');
  assert.equal(browser.getView('sessions').entries.length, 1);
  store.set('bpm', 90); browser.load('sessions', snapshot.id);
  assert.equal(store.getState().bpm, 137);
  assert.equal(store.getState().sessionName, 'Été — mon arrangement');
});

test('reset clears all filters and sorting, while preserving favorites and separate mode preferences', () => {
  const { browser, store } = create();
  browser.toggleFavorite('styles', 'velvet-swing');
  browser.setFilter('sessions', 'query', 'Ninth');
  browser.setFilter('styles', 'query', 'Velvet'); browser.setFilter('styles', 'genre', 'Jazz');
  browser.setFilter('styles', 'tempo', 'medium'); browser.setFilter('styles', 'meter', '4/4');
  browser.setFilter('styles', 'mood', 'Warm'); browser.setFilter('styles', 'collection', 'favorites');
  browser.setFilter('styles', 'sort', 'tempo-desc');
  assert.equal(browser.getView('styles').activeFilters, 6);
  browser.reset('styles');
  const reset = browser.getView('styles');
  assert.equal(reset.activeFilters, 0); assert.equal(reset.changed, false); assert.equal(reset.entries.length, 50);
  assert.deepEqual(store.getState().favoriteStyles, ['velvet-swing']);
  assert.equal(browser.getView('sessions').filters.query, 'Ninth');
});

test('sorts use actual tempo and locale-aware names with stable IDs', () => {
  const { browser } = create();
  for (const mode of ['styles', 'sessions']) {
    browser.setFilter(mode, 'sort', 'tempo-asc');
    let rows = browser.getView(mode).entries;
    assert.ok(rows.every((entry, index) => !index || rows[index - 1].bpm <= entry.bpm));
    browser.setFilter(mode, 'sort', 'tempo-desc'); rows = browser.getView(mode).entries;
    assert.ok(rows.every((entry, index) => !index || rows[index - 1].bpm >= entry.bpm));
    browser.setFilter(mode, 'sort', 'name'); rows = browser.getView(mode).entries;
    assert.ok(rows.every((entry, index) => !index || rows[index - 1].name.localeCompare(entry.name, 'fr', { sensitivity: 'base', numeric: true }) <= 0));
    browser.setFilter(mode, 'sort', 'recommended'); rows = browser.getView(mode).entries;
    assert.equal(rows[0].id, mode === 'styles' ? A.STYLES[0].id : A.PRESETS[0].id);
  }
});

test('locale switching keeps filters, selection, names and musical state intact; both surfaces reflect the same browser', () => {
  const { browser, store } = create();
  browser.setFilter('styles', 'genre', 'Jazz'); browser.setFilter('styles', 'meter', '3/4');
  const before = store.getState(), fr = browser.getView('styles');
  const sidebarFR = browser.renderSidebar(before), pageFR = browser.renderPage(before, 'styles');
  assert.match(sidebarFR, /BIBLIOTHÈQUE/); assert.match(pageFR, /NAVIGATEUR PRO/);
  assert.match(sidebarFR, /Three in Copper/); assert.match(pageFR, /Three in Copper/);
  assert.match(sidebarFR, /Élégant/); assert.match(pageFR, /Élégant/);
  A.i18n.setLanguage('en');
  const en = browser.getView('styles');
  assert.deepEqual(en.filters, fr.filters); assert.deepEqual(en.entries.map(entry => entry.id), fr.entries.map(entry => entry.id));
  assert.equal(en.selected.id, fr.selected.id); assert.deepEqual(store.getState(), before);
  const pageEN = browser.renderPage(before, 'styles');
  assert.match(pageEN, /PRO BROWSER/); assert.match(pageEN, /Elegant/); assert.doesNotMatch(pageEN, /NAVIGATEUR PRO/);
  browser.load('styles'); assert.equal(A.i18n.getLanguage(), 'en');
  browser.load('sessions', 'init'); assert.equal(A.i18n.getLanguage(), 'en');
});

test('invalid filters, invisible IDs and malicious snapshot names cannot create stale loads or executable markup', () => {
  const { browser, store } = create();
  assert.equal(browser.setFilter('styles', '__proto__', 'x'), false);
  assert.equal(browser.setFilter('styles', 'genre', 'unknown'), false);
  assert.equal(browser.setFilter('styles', 'collection', 'snapshots'), false);
  browser.setFilter('styles', 'query', 'no matching library entry anywhere');
  assert.equal(browser.select('styles', 'velvet-swing'), false);
  assert.equal(browser.load('styles', 'velvet-swing'), false);
  assert.equal(browser.move('styles', 1), null);
  store.saveSnapshot('<img src=x onerror=alert(1)>');
  const html = browser.renderPage(store.getState(), 'sessions');
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});

 test('Pro Browser tags combine with search, favorites and reset without changing the arrangement', () => {
  const { browser, store } = create();
  const before = store.getState();
  assert.equal(browser.setFilter('styles', 'tag', 'Jazz'), true);
  assert.ok(browser.getView('styles').entries.length > 0);
  assert.ok(browser.getView('styles').entries.every(entry => entry.tags.includes('Jazz')));
  browser.setFilter('styles', 'query', 'Velvet');
  assert.equal(browser.getView('styles').entries.length, 1);
  assert.deepEqual(store.getState(), before);
  browser.toggleFavorite('styles', 'velvet-swing');
  browser.setFilter('styles', 'collection', 'favorites');
  assert.equal(browser.getView('styles').entries.length, 1);
  assert.equal(browser.setFilter('styles', 'tag', 'nonexistent-tag'), false);
  browser.reset('styles');
  assert.equal(browser.getView('styles').filters.tag, 'all');
  assert.deepEqual(store.getState().favoriteStyles, ['velvet-swing']);
});
