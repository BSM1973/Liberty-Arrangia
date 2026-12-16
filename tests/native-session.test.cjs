const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
require('../src/data.js');
require('../src/model.js');
require('../src/score.js');
require('../src/native-session.js');
const A = globalThis.Arrangia;

test('native score preserves all six parts and section masks independently of live routing', () => {
  const state = A.createInitialState();
  const original = A.compileNativeScore(state);
  state.bandEnabled = false;
  state.transpose = 12;
  state.musicians.piano.solo = true;
  for (const part of Object.values(state.musicians)) {
    part.mute = true; part.source = 'external'; part.octave = -2; part.velocity = 0;
    part.minNote = 120; part.maxNote = 127; part.level = 0;
  }
  const snapshot = JSON.stringify(state);
  assert.deepEqual(A.compileNativeScore(state), original);
  assert.equal(JSON.stringify(state), snapshot, 'compiling must not mutate the UI state');
  state.bars[0].musicians.piano = false;
  const masked = A.compileNativeScore(state);
  assert.equal(masked.bars[0].musicians[2], false);
  assert.deepEqual(masked.bars[0].events, original.bars[0].events, 'native can enable a section without losing its notes');
  assert.equal(new Set(original.bars[0].events.map(event => event.musician)).size, 6);
});

test('native score uses quarter-note units with valid bounds at every supported meter', () => {
  for (const [meter, beats] of [['4/4', 4], ['3/4', 3], ['6/8', 3], ['5/4', 5], ['7/8', 3.5]]) {
    const state = A.createInitialState();
    state.meter = meter; state.bpm = 300;
    const score = A.compileNativeScore(state);
    assert.ok(Math.abs(score.beatsPerBar - beats) < 1e-10);
    const [numerator, denominator] = meter.split('/').map(Number);
    assert.deepEqual(score.timeSignature, { numerator, denominator }, 'hosted instruments must distinguish 6/8 from 3/4');
    for (const bar of score.bars) for (const event of bar.events) {
      assert.ok(event.beat >= 0 && event.beat < beats);
      assert.ok(event.duration > 0 && event.beat + event.duration <= beats + 1e-10);
      assert.ok(event.note >= 0 && event.note <= 127 && Number.isInteger(event.note));
      assert.ok(event.velocity > 0 && event.velocity <= 1);
    }
  }
});

test('native score cache changes for harmony and patterns, without rebuilding for mixer automation', () => {
  const state = A.createInitialState();
  const key = A.nativeScoreKey(state);
  state.musicians.piano.pan = 0.6; state.musicians.piano.tone = A.MUSICIANS[2].tones[1];
  state.master.volume = -12; state.effects.reverb = 0.4; state.selectedBar = 2;
  state.activeTab = 'mixer'; state.transpose = 7; state.musicians.bass.mute = true;
  assert.equal(A.nativeScoreKey(state), key);
  state.bars[0].chord = 'Dm7';
  assert.notEqual(A.nativeScoreKey(state), key);
  const harmony = A.nativeScoreKey(state);
  state.patterns.piano[3] = 77;
  assert.notEqual(A.nativeScoreKey(state), harmony);
});

test('JUCE bridge restores native state, rejects stale echoes and sends score changes once', () => {
  const listeners = new Map(), uiListeners = new Map(), commands = [], notifications = [];
  const context = vm.createContext({ structuredClone, console, Date, setTimeout, clearTimeout,
    addEventListener: (name, listener) => uiListeners.set(name, listener),
    btoa: binary => Buffer.from(binary, 'binary').toString('base64'),
    __JUCE__: { initialisationData: { arrangiaHost: [{ standalone: true }] }, backend: {
      emitEvent: (name, value) => commands.push({ name, value }),
      addEventListener: (name, listener) => { listeners.set(name, listener); }
    } }
  });
  for (const name of ['data', 'model', 'score', 'native-session', 'plugins']) {
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/' + name + '.js'), 'utf8'), context);
  }
  const api = context.Arrangia;
  api.store = api.createStore({ storage: false });
  api.notify = message => notifications.push(message);
  api.updateTelemetry = telemetry => { context.telemetry = telemetry; };
  api.ui = {}; api.render = () => {};
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../src/native-host.js'), 'utf8'), context);
  assert.equal(api.nativeHost.standalone, true);
  assert.equal(commands.length, 1);
  assert.equal(commands[0].value.action, 'request-state');
  assert.equal(commands[0].value.state, undefined, 'opening an editor must not overwrite the processor');
  api.store.set('activeTab', 'settings');
  assert.equal(commands.length, 1, 'a command during initial restore must not replace the DAW session');
  const nativeState = api.store.getState(); nativeState.sessionName = 'DAW saved session'; nativeState.master.volume = -8;
  listeners.get('arrangia:host-state')({ state: nativeState, ack: 0 });
  assert.equal(api.store.getState().sessionName, 'DAW saved session');
  assert.equal(commands.length, 2);
  assert.equal(commands.at(-1).value.action, 'host-plugins-refresh', 'initial restore requests native plug-in capabilities');
  assert.equal(commands.at(-1).value.state, undefined, 'host restore must not echo a state command');
  const sessionBeforeLanguage = api.store.serialize();
  uiListeners.get('arrangia:language')({ detail: { language: 'en' } });
  assert.equal(commands.at(-1).value.action, 'set-language');
  assert.equal(commands.at(-1).value.payload.language, 'en');
  assert.equal(commands.at(-1).value.state, undefined, 'language preferences have no musical session payload');
  assert.equal(api.store.serialize(), sessionBeforeLanguage);
  const countBeforeInvalidLanguage = commands.length;
  uiListeners.get('arrangia:language')({ detail: { language: '../../../other' } });
  assert.equal(commands.length, countBeforeInvalidLanguage, 'unsupported languages do not reach native persistence');
  listeners.get('arrangia:plugins')({ supported: true, formats: ['VST3'], catalog: [], scanning: false,
    slots: { piano: { status: 'ready', name: 'Native test instrument', format: 'VST3', hasEditor: true } } });
  assert.equal(api.plugins.getSlot('piano').name, 'Native test instrument');
  assert.equal(api.plugins.request('host-plugin-editor', { musician: 'piano' }).sent, true);
  assert.equal(commands.at(-1).value.action, 'host-plugin-editor');
  assert.equal(commands.at(-1).value.state, undefined, 'rack commands must never overwrite the arrangement');
  api.store.set('master.volume', -9);
  assert.equal(commands.at(-1).value.score, undefined, 'mixing stays a lightweight live parameter command');
  const revision = commands.at(-1).value.uiRevision;
  listeners.get('arrangia:host-state')({ state: nativeState, ack: revision - 1 });
  assert.equal(api.store.getState().master.volume, -9);
  api.store.set('bars.0.chord', 'Dm7');
  assert.ok(commands.at(-1).value.score.bars[0].events.length > 0);
  api.store.set('musicians.piano.level', 0.5);
  assert.equal(commands.at(-1).value.score, undefined);
  api.nativeHost.send('preview-play');
  assert.equal(commands.at(-1).value.action, 'preview-play');
  assert.equal(commands.at(-1).value.state, undefined);
  listeners.get('arrangia:telemetry')({ playing: true, bpm: 132, barIndex: 2 });
  assert.equal(context.telemetry.bpm, 132);
  api.nativeHost.exportFile('ARRANGIA-arrangement.mid', new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0xff]));
  assert.deepEqual(Buffer.from(commands.at(-1).value.payload.base64, 'base64'), Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0xff]));
  assert.deepEqual(notifications, []);
});
