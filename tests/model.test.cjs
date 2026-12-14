/* State integrity, musical parsing and host-adapter boundary checks. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/data.js');
require('../src/model.js');
const A = globalThis.Arrangia;
const activeStores = [];
const createStore = options => {
  const store = A.createStore({ storage: false, ...options });
  activeStores.push(store);
  return store;
};
test.afterEach(() => {
  activeStores.splice(0).forEach(store => store.destroy());
  A.connectEngine(null);
});

test('all reconstructed factory sessions have valid harmony and refer to existing styles', () => {
  assert.equal(A.STYLES.length, 50);
  assert.equal(new Set(A.STYLES.map(style => style.id)).size, 50);
  assert.equal(A.PRESETS.length, 100);
  assert.equal(new Set(A.PRESETS.map(preset => preset.id)).size, 100);
  const store = createStore();
  for (const preset of A.PRESETS) {
    store.loadPreset(preset.id);
    const state = store.getState();
    assert.equal(state.presetId, preset.id);
    assert.ok(A.STYLES.some(style => style.id === state.styleId));
    state.bars.forEach(bar => assert.ok(A.parseChord(bar.chord).notes.length >= 3));
    for (const values of Object.values(state.patterns)) {
      assert.equal(values.length, 16);
      values.forEach(value => assert.ok(Number.isInteger(value) && value >= 0 && value <= 127));
    }
  }
});

test('extended, suspended, diminished, enharmonic and slash chords retain their musical meaning', () => {
  const expected = new Map([
    ['C', [0, 4, 7]], ['Am', [0, 3, 7]], ['F#maj7', [0, 4, 7, 11]],
    ['Bb7', [0, 4, 7, 10]], ['Dm7b5', [0, 3, 6, 10]], ['Bdim7', [0, 3, 6, 9]],
    ['Caug', [0, 4, 8]], ['Dsus2', [0, 2, 7]], ['Gsus4', [0, 5, 7]],
    ['C6/9', [0, 4, 7, 9, 14]], ['Am6', [0, 3, 7, 9]], ['Cadd9', [0, 4, 7, 14]],
    ['G13', [0, 4, 7, 10, 14, 17, 21]], ['A7b9', [0, 4, 7, 10, 13]],
    ['CmMaj7', [0, 3, 7, 11]], ['Cmaj7#11', [0, 4, 7, 11, 18]]
  ]);
  for (const [symbol, intervals] of expected) assert.deepEqual(A.parseChord(symbol).intervals, intervals, symbol);
  assert.equal(A.parseChord('G/B').bass, 11);
  assert.equal(A.parseChord('G/B').midiBass, 59);
  assert.equal(A.parseChord('G/B').root, 7);
  assert.equal(A.parseChord('D♭m7').root, 1);
  assert.deepEqual(A.parseChord('Dbm7').pitchClasses, A.parseChord('C#m7').pitchClasses);
  assert.throws(() => A.parseChord('this is not a chord'));
  assert.throws(() => A.parseChord('Cmagic'));
});

test('regeneration is repeatable and each family/variant produces its own configuration', () => {
  const first = createStore();
  const second = createStore();
  first.generate(); second.generate();
  assert.deepEqual(first.getState().patterns, second.getState().patterns);
  const before = first.getState().patterns;
  first.generate();
  assert.deepEqual(first.getState().patterns, before);
  first.generate({ variation: true });
  assert.equal(first.getState().seed, 1440);
  assert.notDeepEqual(first.getState().patterns, before);
  const patterns = new Set();
  for (const style of A.STYLES) {
    second.applyStyle(style.id);
    patterns.add(JSON.stringify(second.getState().patterns));
  }
  assert.equal(patterns.size, 50);
});

test('frozen parts survive generation and changing style; per-part regenerate leaves other parts intact', () => {
  const store = createStore();
  store.set('musicians.piano.freeze', true);
  const piano = store.getState().patterns.piano;
  store.generate({ variation: true });
  store.applyStyle('copper-bebop');
  assert.deepEqual(store.getState().patterns.piano, piano);
  const before = store.getState();
  store.generate({ musician: 'piano' });
  assert.deepEqual(store.getState(), before);
  store.set('musicians.piano.freeze', false);
  const bass = store.getState().patterns.bass;
  store.generate({ musician: 'piano' });
  assert.deepEqual(store.getState().patterns.bass, bass);
  assert.equal(store.getState().musicians.piano.variation, 1);
  store.set('musicians.piano.noteDensity', 0);
  store.generate({ musician: 'piano' });
  assert.deepEqual(store.getState().patterns.piano, Array(16).fill(0));
});

test('session restore is atomic and preserves independent source/channel/step and chord settings', () => {
  const source = createStore();
  source.set('musicians.drums.source', 'external');
  source.set('musicians.piano.source', 'both');
  source.set('musicians.piano.midiChannel', 12);
  source.set('musicians.piano.octave', -2);
  source.set('musicians.piano.freeze', true);
  source.set('bars.0.chord', 'Dm7b5');
  source.set('patterns.piano.15', 119);
  source.set('master.volume', -12);
  const target = createStore();
  target.restore(source.serialize());
  assert.deepEqual(target.getState(), source.getState());
  const before = target.getState();
  assert.throws(() => target.restore('{invalid json'));
  assert.throws(() => target.restore('{"foo":1}'));
  assert.throws(() => target.restore({ version: 1 }));
  assert.throws(() => target.restore({ version: 99 }));
  assert.throws(() => target.restore({ patterns: { piano: [1, 2] } }));
  assert.throws(() => target.restore({ bars: [{ chord: 'Cmystery' }] }));
  assert.deepEqual(target.getState(), before);
});

test('UI parameter constraints are enforced without allowing object or array injection', () => {
  const store = createStore();
  store.set('musicians.piano.midiChannel', 99);
  store.set('musicians.piano.pan', -5);
  store.set('patterns.kick.0', 180);
  store.set('effects.feedback', 8);
  assert.equal(store.getState().musicians.piano.midiChannel, 16);
  assert.equal(store.getState().musicians.piano.pan, -1);
  assert.equal(store.getState().patterns.kick[0], 127);
  assert.equal(store.getState().effects.feedback, 0.95);
  store.set('musicians.piano.source', 'layer');
  assert.equal(store.getState().musicians.piano.source, 'both');
  assert.throws(() => store.set('__proto__.polluted', 'yes'));
  assert.throws(() => store.set('musicians.piano.constructor', 'bad'));
  assert.throws(() => store.set('patterns.kick.16', 100));
  assert.throws(() => store.set('bpm', NaN));
  assert.throws(() => store.patch({ bars: [] }));
  assert.throws(() => store.patch({ bars: Array.from({ length: 65 }, () => A.createBar()) }));
  store.patch(JSON.parse('{"__proto__":{"polluted":true},"unknown":1}'));
  assert.equal({}.polluted, undefined);
  assert.equal(store.getState().unknown, undefined);
});

test('getState and subscriber snapshots cannot mutate the internal model', () => {
  const store = createStore();
  const leaked = store.getState();
  leaked.musicians.piano.level = 0;
  assert.equal(store.getState().musicians.piano.level, 0.64);
  let observed;
  store.subscribe(state => { state.musicians.piano.level = -50; });
  store.subscribe(state => { observed = state.musicians.piano.level; });
  store.set('musicians.piano.level', 0.75);
  assert.equal(observed, 0.75);
  assert.equal(store.getState().musicians.piano.level, 0.75);
});

test('saved snapshots retain full arrangements without recursively copying older snapshots', () => {
  const store = createStore();
  store.set('bars.0.chord', 'F#m9');
  store.set('musicians.guitar.source', 'external');
  store.set('musicians.guitar.midiChannel', 8);
  const snapshot = store.saveSnapshot('My guitar arrangement');
  store.loadPreset('init');
  assert.equal(store.getState().bars[0].chord, 'C');
  store.loadPreset(snapshot.id);
  assert.equal(store.getState().bars[0].chord, 'F#m9');
  assert.equal(store.getState().musicians.guitar.source, 'external');
  assert.equal(store.getState().musicians.guitar.midiChannel, 8);
  assert.equal(store.getState().sessionName, 'My guitar arrangement');
  const second = store.saveSnapshot('Another arrangement');
  assert.notEqual(snapshot.id, second.id);
  assert.deepEqual(second.state.snapshots, []);
  store.reset();
  assert.equal(store.getState().snapshots.length, 2);
});

test('unavailable storage and invalid persisted state do not prevent editing', () => {
  const blocked = createStore({ storage: { getItem() { throw new Error('Storage disabled'); }, setItem() { throw new Error('Quota exceeded'); } } });
  blocked.set('seed', 25);
  assert.equal(blocked.getState().seed, 25);
  assert.equal(blocked.getLastError(), 'Quota exceeded');
  const corrupt = createStore({ storage: { getItem() { return '{corrupt'; }, setItem() {} } });
  assert.equal(corrupt.getState().sessionName, 'ARRANGIA — First Session');
  assert.ok(corrupt.getLastError());
});

test('host bridge receives real control changes and inbound state never loops back', () => {
  const sent = [];
  let receive;
  let unsubscribed = 0;
  const store = createStore();
  const disconnect = A.connectEngine({
    dispatch: command => sent.push(command),
    subscribe(callback) { receive = callback; return () => { unsubscribed += 1; }; }
  });
  assert.equal(sent[0].action, 'request-state');
  store.set('musicians.bass.midiChannel', 7);
  assert.equal(sent.at(-1).action, 'parameter-change');
  assert.deepEqual(sent.at(-1).payload, { path: 'musicians.bass.midiChannel', value: 7 });
  const count = sent.length;
  receive({ state: { master: { volume: -9 }, seed: 777 } });
  assert.equal(store.getState().master.volume, -9);
  assert.equal(store.getState().seed, 777);
  assert.equal(sent.length, count);
  receive({ seed: 'invalid' });
  assert.equal(store.getState().seed, 777);
  disconnect();
  assert.equal(unsubscribed, 1);
  store.set('seed', 778);
  assert.equal(sent.length, count);
});
