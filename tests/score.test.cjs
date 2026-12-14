/* Musical invariants for the deterministic browser-preview score. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/data.js');
require('../src/model.js');
require('../src/score.js');
const A = globalThis.Arrangia;
const mod = (value, n) => ((value % n) + n) % n;
const clone = value => JSON.parse(JSON.stringify(value));
const initial = () => A.createInitialState();
const notes = (score, musician) => score.events.filter(event => event.musician === musician).map(event => event.note);
const close = (left, right) => assert.ok(Math.abs(left - right) < 1e-10, left + ' should equal ' + right);

test('quarter-note BPM and all supported meters produce 16 evenly based subdivisions', () => {
  const expected = new Map([['4/4', 2], ['3/4', 1.5], ['6/8', 1.5], ['5/4', 2.5], ['7/8', 1.75]]);
  for (const [meter, duration] of expected) {
    const state = initial();
    state.bpm = 120; state.meter = meter; state.chemistry.humanize = 0;
    const timing = A.scoreTiming(state);
    assert.equal(timing.bpm, 120);
    assert.equal(timing.steps, 16);
    close(timing.barDuration, duration);
    close(timing.stepDuration * 16, duration);
    const score = A.scoreBar(state, 0);
    close(score.duration, duration);
    for (const event of score.events.filter(item => item.musician !== 'guitar')) {
      close(event.time, event.step * timing.stepDuration);
    }
  }
  assert.throws(() => A.scoreTiming({ bpm: 0, meter: '4/4' }));
  assert.throws(() => A.scoreTiming({ bpm: 120, meter: 'invalid' }));
});

test('all six voices play and pitches are derived from each actual chord', () => {
  const state = initial();
  state.bars = ['Cmaj9', 'Dm7b5', 'A7b9/C', 'F#sus4'].map(A.createBar);
  for (let index = 0; index < state.bars.length; index += 1) {
    const chord = A.parseChord(state.bars[index].chord);
    const score = A.scoreBar(state, index);
    for (const musician of A.MUSICIANS) assert.ok(notes(score, musician.id).length > 0, musician.id + ' should play');
    for (const event of score.events.filter(item => item.musician !== 'drums')) {
      const allowed = event.musician === 'bass' ? [...chord.pitchClasses, chord.bass] : chord.pitchClasses;
      assert.ok(allowed.includes(event.note % 12), event.musician + ' pitch ' + event.note + ' is outside ' + chord.symbol);
      assert.equal(event.barIndex, index);
    }
  }
  const basic = A.scoreBar(initial(), 0);
  assert.notDeepEqual(notes(basic, 'piano'), notes(basic, 'guitar'));
  assert.notDeepEqual(notes(basic, 'piano'), notes(basic, 'organ'));
  assert.ok(basic.events.filter(event => event.musician === 'guitar' && event.step === 2).some(event => event.time > 2 * basic.stepDuration));
  assert.equal(basic.events.some(event => event.lane === 'harmony'), false);
});

test('slash bass, global transposition and registers change internal pitch correctly', () => {
  const state = initial();
  state.bars[0].chord = 'G/B';
  state.chemistry.humanize = 0;
  const original = A.scoreBar(state, 0);
  const firstBass = original.events.find(event => event.musician === 'bass');
  assert.equal(firstBass.note % 12, 11);
  state.transpose = 7;
  const transposed = A.scoreBar(state, 0);
  assert.deepEqual(notes(transposed, 'drums'), notes(original, 'drums'));
  for (const musician of A.MUSICIANS.filter(item => item.id !== 'drums')) {
    assert.deepEqual(notes(transposed, musician.id), notes(original, musician.id).map(note => note + 7));
  }
  state.transpose = 0;
  for (const musician of A.MUSICIANS.filter(item => item.id !== 'drums')) {
    state.musicians[musician.id].register = 'High';
    assert.deepEqual(notes(A.scoreBar(state, 0), musician.id), notes(original, musician.id).map(note => note + 12));
    state.musicians[musician.id].register = 'Low';
    assert.deepEqual(notes(A.scoreBar(state, 0), musician.id), notes(original, musician.id).map(note => note - 12));
    state.musicians[musician.id].register = 'Wide';
    assert.notDeepEqual(notes(A.scoreBar(state, 0), musician.id), notes(original, musician.id));
    state.musicians[musician.id].register = 'Natural';
  }
});

test('voice leading uses preceding harmony to reduce keyboard motion', () => {
  const state = initial();
  state.bars = ['C', 'F'].map(A.createBar);
  state.patterns.piano = [100, ...Array(15).fill(0)];
  const first = notes(A.scoreBar(state, 0), 'piano');
  const led = notes(A.scoreBar(state, 1), 'piano');
  state.voiceLeading = false;
  const rootPosition = notes(A.scoreBar(state, 1), 'piano');
  const distance = values => values.reduce((sum, value, index) => sum + Math.abs(value - first[index]), 0);
  assert.ok(distance(led) < distance(rootPosition));
  assert.ok(led.every(note => [0, 5, 9].includes(note % 12)));
});

test('arpeggio and broken-chord modes assign individual chord tones, and Walking works outside Jazz', () => {
  for (const id of ['piano', 'guitar', 'organ']) {
    const state = initial();
    state.bars[0].chord = 'Cmaj7'; state.chemistry.humanize = 0;
    state.musicians[id].solo = true;
    state.patterns[id] = [...Array(8).fill(100), ...Array(8).fill(0)];
    const block = A.scoreBar(state, 0).events;
    state.musicians[id].pattern = 'Arpeggio';
    const arpeggio = A.scoreBar(state, 0).events;
    assert.equal(arpeggio.length, 8);
    assert.ok(block.length > arpeggio.length);
    assert.equal(new Set(arpeggio.map(event => event.step)).size, 8);
    assert.ok(new Set(arpeggio.map(event => event.note % 12)).size >= 3);
    assert.ok(arpeggio.every(event => [0, 4, 7, 11].includes(event.note % 12)));
    state.musicians[id].pattern = 'Broken chords';
    const broken = A.scoreBar(state, 0).events;
    assert.equal(broken.length, 8);
    assert.ok(broken.every(event => [0, 4, 7, 11].includes(event.note % 12)));
    assert.notDeepEqual(broken.map(event => event.note), arpeggio.map(event => event.note));
  }
  const state = initial();
  state.bars[0].chord = 'Cmaj7'; state.musicians.bass.solo = true;
  state.musicians.bass.pattern = 'Walking';
  state.patterns.bass = Array.from({ length: 16 }, (_, index) => index % 4 === 0 ? 100 : 0);
  assert.equal(A.STYLES.find(style => style.id === state.styleId).genre, 'Pop');
  assert.deepEqual(notes(A.scoreBar(state, 0), 'bass').map(note => note % 12), [0, 4, 7, 11]);
});

test('muting, solos, Band, section enablement and sources govern internal playback', () => {
  const state = initial();
  state.bandEnabled = false;
  assert.deepEqual(A.scoreBar(state, 0).events, []);
  state.bandEnabled = true;
  state.musicians.piano.mute = true;
  assert.equal(notes(A.scoreBar(state, 0), 'piano').length, 0);
  state.musicians.piano.mute = false;
  state.musicians.piano.solo = true;
  assert.ok(A.scoreBar(state, 0).events.every(event => event.musician === 'piano'));
  assert.ok(A.scoreBar(state, 0).events.length > 0);
  state.musicians.piano.source = 'external';
  assert.deepEqual(A.scoreBar(state, 0).events, []);
  state.musicians.piano.source = 'both';
  const layered = A.scoreBar(state, 0);
  state.musicians.piano.source = 'internal';
  assert.deepEqual(A.scoreBar(state, 0), layered, 'Both must not double internal notes');
  state.bars[0].musicians.piano = false;
  assert.deepEqual(A.scoreBar(state, 0).events, []);
  state.musicians.piano.solo = false;
  assert.ok(A.scoreBar(state, 0).events.every(event => event.musician !== 'piano'));
});

test('MIDI-only routing controls never alter the internal score', () => {
  const state = initial();
  const before = A.scoreBar(state, 0);
  for (const musician of Object.values(state.musicians)) {
    musician.octave = -3; musician.velocity = 0; musician.minNote = 120; musician.maxNote = 127; musician.midiChannel = 16;
  }
  state.sendInternal = true;
  assert.deepEqual(A.scoreBar(state, 0), before);
});

test('existing pattern onsets survive density and Freeze settings until generation changes the pattern', () => {
  const state = initial();
  const before = A.scoreBar(state, 0);
  Object.values(state.musicians).forEach(part => { part.noteDensity = 0; part.freeze = true; part.pattern = 'Sparse'; });
  assert.deepEqual(A.scoreBar(state, 0), before);
  Object.values(state.patterns).forEach(values => values.fill(0));
  assert.equal(A.scoreBar(state, 0).events.length, 0);
});

test('humanization is repeatable and swing delays only alternate subdivisions', () => {
  const state = initial();
  state.chemistry.humanize = 1; state.chemistry.swing = 0.6; state.performance.tightness = 0;
  const saved = clone(state);
  const first = A.scoreBar(state, 2, { cycle: 3 });
  assert.deepEqual(A.scoreBar(state, 2, { cycle: 3 }), first);
  assert.deepEqual(state, saved);
  assert.notDeepEqual(A.scoreBar(state, 2, { cycle: 4 }).events.map(event => [event.time, event.velocity]), first.events.map(event => [event.time, event.velocity]));
  state.chemistry.humanize = 0; state.chemistry.swing = 1;
  state.patterns.closedHat = Array(16).fill(80);
  const swung = A.scoreBar(state, 0);
  for (const event of swung.events.filter(item => item.lane === 'closedHat')) {
    close(event.time, (event.step + (event.step % 2 ? 1 / 3 : 0)) * swung.stepDuration);
  }
});

test('dense patterns at extreme timing stay bounded and contain valid notes and velocities', () => {
  for (const meter of A.METERS) {
    const state = initial();
    state.bpm = 300; state.meter = meter; state.chemistry.humanize = 1; state.chemistry.swing = 1; state.performance.tightness = 0;
    state.bars[0].chord = 'Bbmaj13'; state.transpose = 24;
    Object.values(state.musicians).forEach(part => { part.register = 'Wide'; });
    Object.values(state.patterns).forEach(values => values.fill(127));
    const score = A.scoreBar(state, 0);
    let previousTime = -1;
    for (const event of score.events) {
      assert.ok(event.time >= 0 && event.time < score.duration);
      assert.ok(event.duration > 0 && event.time + event.duration <= score.duration + 1e-10);
      assert.ok(event.time >= previousTime); previousTime = event.time;
      assert.ok(Number.isInteger(event.note) && event.note >= 0 && event.note <= 127);
      assert.ok(event.velocity > 0 && event.velocity <= 1);
      assert.ok(event.step >= 0 && event.step < 16);
    }
    const chord = A.parseChord(state.bars[0].chord);
    assert.ok(score.events.filter(event => event.musician !== 'drums').every(event => chord.pitchClasses.includes(mod(event.note - state.transpose, 12))));
  }
});
