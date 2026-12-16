'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/data.js');
require('../src/model.js');
require('../src/controls.js');
require('../src/plugins.js');
require('../src/panels.js');
const A = globalThis.Arrangia;

const catalog = [
  { id: 'opaque-piano-vst3', name: 'Studio Piano', manufacturer: 'Example Audio', format: 'VST3' },
  { id: 'opaque-organ-au', name: 'Studio Organ', manufacturer: 'Example Audio', format: 'AudioUnit' }
];
function snapshot(slots = {}, options = {}) {
  return { supported: true, formats: ['VST3', 'AudioUnit'], scanning: false, catalog, slots, ...options };
}
function controller() {
  const sent = [];
  return { sent, rack: A.createPluginHostController({ available: () => true,
    send(action, payload) { sent.push({ action, payload }); return true; } }) };
}

test('browser and unqualified native hosts cannot claim or initiate native loading', () => {
  const calls = [];
  const browser = A.createPluginHostController({ available: () => false, send: (...args) => calls.push(args) });
  browser.update(snapshot());
  for (const action of ['host-plugins-refresh', 'host-plugins-scan', 'host-plugin-load', 'host-plugin-browse']) {
    assert.equal(browser.request(action, { musician: 'piano', pluginId: catalog[0].id }).sent, false);
  }
  assert.deepEqual(calls, []);
  const { rack, sent } = controller();
  assert.equal(rack.request('host-plugin-load', { musician: 'piano', pluginId: catalog[0].id }).sent, false);
  assert.equal(rack.request('host-plugins-refresh').sent, true);
  assert.deepEqual(sent, [{ action: 'host-plugins-refresh', payload: null }]);
  rack.update({ supported: false });
  assert.equal(rack.request('host-plugins-scan').sent, false);
  assert.equal(rack.getSlot('piano').status, 'empty');
});

test('load requests send only a catalog identity and preserve authoritative native status', () => {
  const { rack, sent } = controller();
  rack.update(snapshot());
  assert.equal(rack.request('host-plugin-load', { musician: 'piano', pluginId: '/tmp/foreign.vst3' }).sent, false);
  assert.equal(rack.request('host-plugin-load', { musician: 'unknown', pluginId: catalog[0].id }).sent, false);
  assert.equal(rack.request('host-plugin-load', { musician: 'piano', pluginId: catalog[0].id, path: '/tmp/foreign.vst3', state: 'opaque binary' }).sent, true);
  assert.deepEqual(sent, [{ action: 'host-plugin-load', payload: { musician: 'piano', pluginId: catalog[0].id } }]);
  assert.equal(rack.getSlot('piano').status, 'empty', 'sending a command does not claim successful loading');
  rack.update(snapshot({ piano: { status: 'loading', name: catalog[0].name, format: 'VST3' } }));
  assert.equal(rack.request('host-plugin-load', { musician: 'piano', pluginId: catalog[0].id }).sent, false);
  assert.equal(rack.request('host-plugin-editor', { musician: 'piano' }).sent, false);
  rack.update(snapshot({ piano: { status: 'ready', name: catalog[0].name, format: 'VST3', hasEditor: true } }));
  assert.equal(rack.request('host-plugin-editor', { musician: 'piano' }).sent, true);
  assert.equal(rack.request('host-plugin-bypass', { musician: 'piano', bypassed: true }).sent, true);
  assert.equal(rack.getSlot('piano').bypassed, false, 'bypass waits for the native response');
  assert.equal(rack.request('host-plugin-remove', { musician: 'piano' }).sent, true);
  assert.equal(rack.getSlot('piano').status, 'ready', 'remove waits for the native response');
  rack.update(snapshot());
  assert.equal(rack.getSlot('piano').status, 'empty');
  assert.equal(rack.request('host-plugin-remove', { musician: 'piano' }).sent, false);
});

test('scan failures, missing instruments and unavailable editors remain actionable without fake success', () => {
  const { rack, sent } = controller();
  rack.update(snapshot({ piano: { status: 'missing', name: 'Saved Piano', error: 'Instrument is no longer installed.' } },
    { scanning: true, error: 'One instrument could not be scanned.' }));
  assert.equal(rack.request('host-plugins-scan').sent, false);
  assert.equal(rack.request('host-plugin-load', { musician: 'piano', pluginId: catalog[0].id }).sent, false, 'keyboard/API load cannot bypass the disabled button during a scan');
  assert.equal(rack.getState().error, 'One instrument could not be scanned.');
  assert.equal(rack.getSlot('piano').status, 'missing');
  assert.equal(rack.request('host-plugin-editor', { musician: 'piano' }).sent, false);
  assert.equal(rack.request('host-plugin-remove', { musician: 'piano' }).sent, true);
  assert.equal(sent.at(-1).action, 'host-plugin-remove');
  rack.update(snapshot({ piano: { status: 'ready', name: 'No editor', hasEditor: false } }));
  assert.equal(rack.request('host-plugin-editor', { musician: 'piano' }).sent, false);
  const detached = rack.getState(); detached.slots.piano.status = 'empty';
  assert.equal(rack.getSlot('piano').status, 'ready', 'consumers cannot mutate the rack snapshot');
  const blocked = A.createPluginHostController({ available: () => true, send: () => false });
  blocked.update(snapshot());
  assert.equal(blocked.request('host-plugin-browse', { musician: 'bass' }).sent, false);
});

test('repeated native status does not rebuild controls or repeat an error notification', () => {
  const { rack } = controller();
  const received = [];
  const unsubscribe = rack.subscribe(state => received.push(state));
  const failure = snapshot({}, { error: 'The plug-in state could not be saved.' });
  assert.equal(rack.update(failure), true);
  for (let i = 0; i < 20; i++) assert.equal(rack.update(structuredClone(failure)), false);
  assert.equal(received.length, 1);
  rack.update(snapshot());
  rack.update(failure);
  assert.equal(received.length, 3, 'a new failure after recovery is observable again');
  unsubscribe();
  rack.update(snapshot());
  assert.equal(received.length, 3);
});

test('hosted slots stay out of JSON sessions and routing enum remains compatible', () => {
  const { rack } = controller();
  const previous = A.plugins;
  A.plugins = rack;
  const store = A.createStore({ storage: false });
  const original = store.serialize();
  try {
    rack.update(snapshot({ piano: { status: 'ready', name: 'PRIVATE PLUGIN STATE', format: 'VST3', hasEditor: true,
      binaryState: 'unportable data' } }));
    assert.equal(store.serialize(), original);
    assert.deepEqual(A.PLUGIN_SOURCES.map(item => item.value), ['internal', 'external', 'both']);
    for (const source of ['internal', 'external', 'both']) {
      store.set('musicians.piano.source', source);
      assert.equal(store.getState().musicians.piano.source, source);
      assert.equal(A.plugins.getSlot('piano').status, 'ready', 'MIDI-only routing must not unload the instrument');
      const state = store.getState();
      const band = A.renderBand(state);
      assert.match(band, /Internal synth only/);
      assert.match(band, /DAW MIDI channel/);
      assert.match(band, /data-bind="musicians.piano.level"/);
      assert.equal(store.serialize().includes('PRIVATE PLUGIN STATE'), false);
    }
    const dialog = A.renderPluginDialog(store.getState(), { musician: 'piano', selectedId: catalog[0].id });
    assert.match(dialog, /role="dialog"/);
    assert.match(dialog, /not in arrangement snapshots or JSON exports/);
    rack.update(snapshot({ piano: { status: 'error', name: '<img src=x onerror=evil()>', error: '<script>evil()</script>' } }));
    const errorDialog = A.renderPluginDialog(store.getState(), { musician: 'piano', query: '', format: 'all' });
    assert.ok(!errorDialog.includes('<script>evil()'));
    assert.ok(errorDialog.includes('&lt;script&gt;evil()&lt;/script&gt;'));
  } finally { A.plugins = previous; }
});


test('native scan progress, cancellation and diagnostics remain separate from musical state', () => {
  const { rack, sent } = controller();
  const state = snapshot({}, {
    scanning: true, architecture: 'arm64', scan: { phase: 'scanning', completed: 3, total: 9, accepted: 2, rejected: 1, currentFile: '/plugins/Piano.vst3' },
    searchPaths: ['/plugins'], catalogPersistence: { path: '/settings/catalog.json', loaded: true },
    diagnostics: [{ code: 'scan-empty', message: '<script>scan()</script>', detail: 'Vendor text: é', path: '/plugins/Test.vst3', name: 'Test' }]
  });
  rack.update(state);
  assert.equal(rack.request('host-plugins-cancel').sent, true);
  assert.deepEqual(sent.at(-1), { action: 'host-plugins-cancel', payload: null });
  assert.equal(rack.getState().scanning, true, 'sending Cancel does not claim that a native operation has finished');
  const previous = A.plugins;
  A.plugins = rack;
  try {
    const view = { musician: 'piano', query: '', format: 'all', diagnosticsOpen: true };
    const html = A.renderPluginDialog(A.createInitialState(), view);
    assert.match(html, /3 \/ 9 checked/);
    assert.match(html, /&lt;script&gt;scan\(\)&lt;\/script&gt;/);
    assert.ok(!html.includes('<script>scan()'));
    const report = A.pluginDiagnosticReport();
    assert.equal(report.architecture, 'arm64');
    assert.equal(report.catalogPersistence.loaded, true);
    assert.deepEqual(report.searchPaths, ['/plugins']);
    assert.equal(report.scan.completed, 3);
    assert.equal(report.diagnostics[0].detail, 'Vendor text: é');
    assert.equal(report.state, undefined);
  } finally { A.plugins = previous; }
  rack.update(snapshot({}, { scanning: false, scan: { phase: 'cancelled', completed: 3, total: 9 } }));
  assert.equal(rack.getState().scan.phase, 'cancelled');
  assert.equal(rack.request('host-plugins-cancel').sent, false);
});
