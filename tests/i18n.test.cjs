/* Localisation must not alter musical state, enum identities or user content. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..', 'src');
function environment({ saved, blocked = false, native = false } = {}) {
  const values = new Map(saved == null ? [] : [['arrangia.language', saved]]);
  const writes = [], events = [], handlers = new Map();
  const storage = {
    getItem(key) { if (blocked) throw new Error('Storage disabled'); return values.get(key) ?? null; },
    setItem(key, value) { if (blocked) throw new Error('Storage disabled'); writes.push([key, value]); values.set(key, value); },
    removeItem(key) { values.delete(key); }
  };
  const context = vm.createContext({ console, structuredClone, setTimeout, clearTimeout,
    document: { documentElement: { lang: 'en' } }, navigator: { language: 'en-US' },
    localStorage: storage, __JUCE__: native ? { backend: {} } : undefined,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    addEventListener(type, handler) { const list = handlers.get(type) || []; list.push(handler); handlers.set(type, list); },
    removeEventListener(type, handler) { handlers.set(type, (handlers.get(type) || []).filter(item => item !== handler)); },
    dispatchEvent(event) { events.push(event); (handlers.get(event.type) || []).forEach(handler => handler(event)); return true; }
  });
  const load = name => vm.runInContext(fs.readFileSync(path.join(root, name + '.js'), 'utf8'), context, { filename: name + '.js' });
  load('data'); load('i18n');
  return { A: context.Arrangia, context, values, writes, events, load,
    storageEvent(event) { (handlers.get('storage') || []).forEach(handler => handler(event)); } };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('new browser and native instances default to French; explicit preference survives reload', () => {
  for (const native of [false, true]) {
    const env = environment({ native });
    assert.equal(env.A.i18n.getLanguage(), 'fr');
    assert.equal(env.context.document.documentElement.lang, 'fr');
    assert.equal(env.A.t('SETTINGS'), 'RÉGLAGES');
    assert.equal(env.A.t('Load instrument'), 'Charger l’instrument');
    assert.equal(env.A.i18n.setLanguage('en'), true);
    assert.equal(env.context.document.documentElement.lang, 'en');
    assert.equal(env.A.t('SETTINGS'), 'SETTINGS');
    assert.deepEqual(env.writes, [['arrangia.language', 'en']]);
    const restored = environment({ native, saved: env.values.get('arrangia.language') });
    assert.equal(restored.A.i18n.getLanguage(), 'en');
    assert.equal(restored.A.t('Load instrument'), 'Load instrument');
  }
});

test('unavailable storage and invalid preferences leave a working interface and bounded language changes', () => {
  assert.equal(environment({ saved: '{invalid}' }).A.i18n.getLanguage(), 'fr');
  const env = environment({ blocked: true });
  let changes = 0;
  const unsubscribe = env.A.i18n.subscribe(() => changes++);
  assert.equal(env.A.i18n.setLanguage('de'), false);
  assert.equal(env.A.i18n.getLanguage(), 'fr');
  env.A.i18n.setLanguage('en');
  env.A.i18n.setLanguage('en');
  assert.equal(changes, 1);
  assert.equal(env.events.filter(event => event.type === 'arrangia:language').length, 1);
  assert.deepEqual(plain(env.events[0].detail), { language: 'en', previous: 'fr' });
  unsubscribe();
  env.A.i18n.setLanguage('fr');
  assert.equal(changes, 1);
  const shared = environment();
  shared.storageEvent({ key: 'arrangia.language', newValue: 'en' });
  assert.equal(shared.A.i18n.getLanguage(), 'en');
  assert.deepEqual(shared.writes, [], 'storage synchronisation must not write back or loop');
});

test('literal interpolation, module dictionaries and unknown diagnostics preserve supplied text', () => {
  const { A } = environment();
  A.i18n.register({ fr: { 'browser.count': '{count} résultats · {name}' }, en: { 'browser.count': '{count} results · {name}', 'browser.fallback': 'Fallback {count}' } });
  assert.equal(A.t('browser.count', { count: 2, name: 'Été <Save> {count}' }), '2 résultats · Été <Save> {count}');
  assert.equal(A.t('browser.fallback', { count: 3 }), 'Fallback 3');
  assert.equal(A.t('unregistered', {}, 'Explicit fallback'), 'Explicit fallback');
  assert.equal(A.message('The instrument could not be loaded.'), 'L’instrument n’a pas pu être chargé.');
  assert.equal(A.message('Unable to restore the native session: This session version is not supported.'), 'Impossible de restaurer la session native : Cette version de session n’est pas prise en charge.');
  assert.equal(A.message('Chord not recognised: Cmagic'), 'Accord non reconnu : Cmagic');
  assert.equal(A.message('Acme Piano: custom failure <123>'), 'Acme Piano: custom failure <123>', 'third-party diagnostics are not guessed');
  A.i18n.setLanguage('en');
  assert.equal(A.t('browser.count', { count: 2, name: 'Été' }), '2 results · Été');
});

test('enum option labels are French while identifiers, canonical values and factory records stay unchanged', () => {
  const { A, load } = environment();
  load('controls');
  const before = JSON.stringify([A.STYLES, A.PRESETS, A.MUSICIANS, A.SECTIONS]);
  const values = [{ value: 'internal', label: 'Local instrument', marker: 7 }, { value: 'external', label: 'MIDI to DAW' }, { value: 'both', label: 'Local + MIDI to DAW' }];
  const translated = A.i18n.options(values, 'sources');
  assert.deepEqual(plain(translated.map(item => item.value)), ['internal', 'external', 'both']);
  assert.equal(translated[0].label, 'Instrument local');
  assert.equal(translated[0].marker, 7);
  assert.equal(values[0].label, 'Local instrument');
  const tones = A.i18n.options(A.MUSICIANS[2].tones, 'tones');
  assert.equal(tones[0].value, 'Concert Grand-inspired');
  assert.equal(tones[0].label, 'Esprit piano de concert');
  const html = A.select('musicians.piano.tone', tones, 'Concert Grand-inspired', { label: A.t('Internal instrument tone') });
  assert.match(html, /value="Concert Grand-inspired" selected>Esprit piano de concert<\/option>/);
  assert.equal(A.i18n.dataLabel('Été personnel', 'tones'), 'Été personnel');
  assert.equal(JSON.stringify([A.STYLES, A.PRESETS, A.MUSICIANS, A.SECTIONS]), before);
});

test('factory descriptions are covered, while user names, notes and chords remain untouched', () => {
  const { A, load } = environment();
  load('controls');
  for (const style of A.STYLES) assert.notEqual(A.i18n.description(style, 'style'), style.description, style.id);
  for (const preset of A.PRESETS) assert.notEqual(A.i18n.description(preset, 'preset'), preset.description, preset.id);
  const first = A.PRESETS.find(item => item.id === 'first-session');
  const personal = { ...first, name: 'Save', description: 'Warm Piano — mes notes personnelles', state: { custom: true } };
  assert.equal(A.i18n.description(personal, 'preset'), personal.description);
  assert.equal(A.i18n.description({ ...first, description: 'My custom description' }, 'preset'), 'My custom description');
  assert.match(A.select('presetId', [{ value: 'personal', label: 'Save' }], 'personal', { label: A.t('Session') }), />Save<\/option>/);
  assert.equal(A.escape('G/B — Save & Écho'), 'G/B — Save &amp; Écho');
  assert.equal(A.i18n.dataLabel('G/B', 'sections'), 'G/B');
  A.i18n.setLanguage('en');
  for (const style of A.STYLES) assert.equal(A.i18n.description(style, 'style'), style.description);
});

test('language switching changes panel rendering without mutating a session, emitting engine commands or replacing user content', () => {
  const env = environment();
  const { A, load } = env;
  load('model'); load('controls'); load('plugins'); load('panels');
  const commands = [];
  const store = A.createStore({ storage: false, bridge: { dispatch(command) { commands.push(command); } } });
  try {
    store.set('sessionName', 'Save — Été <privé>');
    store.set('bars.0.chord', 'G/B');
    store.set('musicians.piano.pattern', 'Arpeggio');
    store.set('musicians.piano.source', 'both');
    const before = store.serialize(), commandCount = commands.length;
    const frBand = A.renderBand(store.getState());
    assert.match(frBand, /Motif rythmique/);
    assert.match(frBand, /value="Arpeggio" selected>Arpège<\/option>/);
    assert.match(frBand, /value="both" selected>Local \+ MIDI vers le DAW<\/option>/);
    assert.match(A.renderPerformance(store.getState()), /aria-label="GROSSE CAISSE, pas 1, valeur 96"/);
    assert.match(A.renderMixer(store.getState()), /Largeur stéréo/);
    assert.match(A.renderSettings(store.getState()), /Exporter la session/);
    A.i18n.setLanguage('en');
    assert.match(A.renderBand(store.getState()), /Rhythmic pattern/);
    assert.match(A.renderBand(store.getState()), /value="Arpeggio" selected>Arpeggio<\/option>/);
    assert.match(A.renderMixer(store.getState()), /Stereo width/);
    A.i18n.setLanguage('fr');
    assert.equal(store.serialize(), before);
    assert.equal(commands.length, commandCount, 'language is not an engine/session command');
    assert.equal(store.getState().sessionName, 'Save — Été <privé>');
    assert.equal(store.getState().bars[0].chord, 'G/B');
    assert.ok(!JSON.parse(store.serialize()).language);
    assert.ok(env.writes.every(([key]) => key === 'arrangia.language'));
  } finally { store.destroy(); }
});

test('plug-in loading instructions and scan diagnostics are explicit in French and preserve native identities', () => {
  const { A, load } = environment();
  load('model'); load('controls'); load('plugins');
  A.nativeHost = { send: () => true };
  A.plugins.update({ supported: true, formats: ['VST3'], scanning: true, architecture: 'arm64',
    catalog: [{ id: 'vendor/save-piano', name: 'Save', manufacturer: 'Écho Audio', format: 'VST3' }],
    slots: {}, searchPaths: ['/Library/Audio/Plug-Ins/VST3'],
    scan: { phase: 'scanning', completed: 2, total: 4, accepted: 1, rejected: 1, currentFile: '/Library/Audio/Plug-Ins/VST3/Save.vst3' },
    catalogPersistence: { saved: true },
    diagnostics: [{ code: 'not-instrument', name: 'Studio Effect', path: '/Library/Audio/Plug-Ins/VST3/Studio Effect.vst3',
      message: 'This plug-in is an audio effect, not a MIDI instrument.', detail: 'Vendor diagnostic <42>' }] });
  const state = A.createInitialState();
  const view = { musician: 'piano', query: '', format: 'all', manufacturer: 'all', selectedId: 'vendor/save-piano', diagnosticsOpen: true };
  const html = A.renderPluginDialog(state, view);
  assert.match(A.renderPluginStrip('piano'), /Charger un plug-in…/);
  assert.match(html, /Charger un instrument externe/);
  assert.match(html, /Analysez vos instruments installés/);
  assert.match(html, /Charger pour Piano/);
  assert.match(html, /2 \/ 4 analysés · 1 acceptés · 1 refusés/);
  assert.match(html, /Annuler l’analyse/);
  assert.match(html, /Tous les fabricants/);
  assert.match(html, /Ce plug-in est un effet audio/);
  assert.match(html, /Vendor diagnostic &lt;42&gt;/);
  assert.match(html, /data-value="vendor\/save-piano"/);
  assert.match(html, /<strong>Save<\/strong>/);
  assert.match(html, /Écho Audio/);
  assert.match(html, /\/Library\/Audio\/Plug-Ins\/VST3/);
  assert.equal(A.message('MIDI input: no; main output: 6; total output: 8'), 'Entrée MIDI : non ; sortie principale : 6 ; sorties totales : 8');
  A.plugins.update({ supported: true, formats: ['VST3'], slots: { piano: { status: 'ready', name: 'Save', format: 'VST3', hasEditor: true } } });
  assert.match(A.renderPluginStrip('piano'), /Changer de plug-in…/);
  A.i18n.setLanguage('en');
  assert.match(A.renderPluginStrip('piano'), /Change plug-in…/);
  assert.equal(A.message('MIDI input: no; main output: 6; total output: 8'), 'MIDI input: no; main output: 6; total output: 8');
});
