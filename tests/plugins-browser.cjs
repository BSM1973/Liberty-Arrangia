/* Real DOM checks with an explicitly mocked native transport. This does not
 * load a VST3/AU or claim validation of a third-party instrument. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const report = { backend: 'explicit test mock; no native plug-in loaded', checks: [], pageErrors: [], screenshots: [] };
let server, browser;
function pass(message) { report.checks.push(message); console.log('PASS ' + message); }
async function serve() {
  if (process.env.ARRANGIA_TEST_URL) return process.env.ARRANGIA_TEST_URL;
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  server = spawn(process.execPath, ['scripts/serve.mjs', '--port', String(port)], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Preview server did not start')), 10000);
    server.stdout.on('data', chunk => {
      output += String(chunk);
      if (output.includes('ARRANGIA preview:')) { clearTimeout(timer); resolve(); }
    });
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', code => { clearTimeout(timer); reject(new Error('Preview server exited: ' + code)); });
  });
  return 'http://127.0.0.1:' + port;
}
async function screenshot(page, name) {
  const destination = path.join(root, 'qa', name + '.png');
  await page.screenshot({ path: destination, animations: 'disabled' });
  report.screenshots.push(path.relative(root, destination));
}
async function geometry(page) {
  const result = await page.evaluate(() => {
    const rect = document.querySelector('.plugin-dialog').getBoundingClientRect();
    const footer = document.querySelector('.plugin-dialog-footer').getBoundingClientRect();
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
      footerBottom: footer.bottom, width: innerWidth, height: innerHeight,
      scrollWidth: document.querySelector('.plugin-dialog').scrollWidth, dialogWidth: rect.width };
  });
  assert.ok(result.left >= 0 && result.top >= 0 && result.right <= result.width + 1 && result.bottom <= result.height + 1, JSON.stringify(result));
  assert.ok(result.footerBottom <= result.height && result.scrollWidth <= result.dialogWidth + 1, JSON.stringify(result));
}
async function run() {
  const url = await serve();
  await fs.mkdir(path.join(root, 'qa'), { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const web = await browser.newPage({ viewport: { width: 1728, height: 1138 } });
  web.on('pageerror', error => report.pageErrors.push(error.message));
  await web.goto(url);
  await web.locator('.musician-card').first().waitFor();
  assert.equal(await web.locator('.musician-card [data-action="plugin-dialog"]').count(), 6);
  assert.equal(await web.locator('html').getAttribute('lang'), 'fr');
  assert.equal(await web.locator('#open-instrument-browser').innerText(), 'Charger un plug-in…');
  assert.equal(await web.locator('[data-action="set-language"][data-value="fr"]').getAttribute('aria-pressed'), 'true');
  await web.locator('[data-action="set-language"][data-value="en"]').click();
  for (const tab of ['compose', 'arrange', 'band', 'performance', 'styles', 'presets', 'mixer', 'settings']) {
    await web.locator('[role="tab"][data-value="' + tab + '"]').click();
    assert.equal(await web.evaluate(() => Arrangia.store.getState().activeTab), tab);
    assert.ok(await web.locator('#workspace-panel .panel').count() > 0);
    assert.equal(await web.locator('#open-instrument-browser').isVisible(), true);
    const entry=await web.locator('#open-instrument-browser').boundingBox();
    assert.ok(entry.y >= 0 && entry.y + entry.height <= 1138, 'global plug-in entry is visible without scrolling');
    assert.equal(await web.locator('.musician-card [data-action="plugin-dialog"]').count(), 6);
  }
  assert.deepEqual(await web.evaluate(() => [...document.querySelectorAll('.musician-card')].filter(card => {
    const body = card.getBoundingClientRect(), row = card.querySelector('.musician-plugin-row').getBoundingClientRect();
    return row.bottom > body.bottom + 1 || row.right > body.right + 1 || row.left < body.left - 1;
  }).map(card => card.dataset.musician)), [], 'plug-in entry rows fit inside the original six mixer columns');
  pass('all eight workspaces retain six per-musician plug-in entry points');
  await web.locator('#open-instrument-browser').click();
  assert.match(await web.locator('.plugin-unavailable').innerText(), /browser cannot scan, load or open native/);
  for (const id of ['plugin-search', 'plugin-manufacturer', 'plugin-format', 'plugin-scan', 'plugin-browse', 'plugin-load', 'plugin-editor', 'plugin-remove', 'plugin-refresh']) {
    assert.equal(await web.locator('#' + id).isDisabled(), true, id);
  }
  await web.locator('[data-plugin-route="piano"]').focus();
  await web.keyboard.press('Tab');
  assert.equal(await web.evaluate(() => document.activeElement.id), 'plugin-close');
  await web.keyboard.press('Shift+Tab');
  assert.equal(await web.evaluate(() => document.activeElement.dataset.pluginRoute), 'piano');
  await geometry(web);
  await web.setViewportSize({ width: 375, height: 812 });
  await geometry(web);
  await screenshot(web, 'plugins-browser-unavailable-mobile');
  await web.keyboard.press('Escape');
  assert.equal(await web.locator('[role="dialog"]').count(), 0);
  assert.equal(await web.evaluate(() => document.activeElement.dataset.action), 'plugin-dialog');
  pass('browser explains unavailable native hosting, disables native commands and keeps keyboard focus usable');

  const native = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  native.on('pageerror', error => report.pageErrors.push(error.message));
  await native.addInitScript(() => {
    const listeners = new Map();
    window.__pluginCommands = [];
    window.__rack = { supported: true, formats: ['VST3', 'AudioUnit'], scanning: false, error: '',
      catalog: [
        { id: 'fixture-piano-vst3', name: 'Fixture Piano', manufacturer: 'Test Instruments', format: 'VST3' },
        { id: 'fixture-organ-au', name: 'Fixture Organ', manufacturer: 'Test Instruments', format: 'AudioUnit' },
        { id: 'fixture-synth-vst3', name: '<Bright & Soft>', manufacturer: 'Test Instruments', format: 'VST3' },
        { id: 'fixture-ornate-vst3', name: 'Piano Orné', manufacturer: 'Luthérie & Cie', format: 'VST3' }
      ], slots: {} };
    window.__nativeEvent = (name, value) => (listeners.get(name) || []).forEach(listener => listener(value));
    window.__setRack = changes => {
      window.__rack = { ...window.__rack, ...changes };
      window.__nativeEvent('arrangia:plugins', window.__rack);
    };
    window.__JUCE__ = { initialisationData: { arrangiaHost: [{ standalone: true }] }, backend: {
      addEventListener(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); },
      emitEvent(name, command) {
        window.__pluginCommands.push({ name, command: structuredClone(command) });
        if (command.action === 'request-state') setTimeout(() => window.__nativeEvent('arrangia:host-state', { state: Arrangia.createInitialState(), ack: 0 }), 0);
        if (command.action === 'host-plugins-refresh') setTimeout(() => window.__nativeEvent('arrangia:plugins', window.__rack), 0);
        if (command.state) setTimeout(() => window.__nativeEvent('arrangia:host-state', { state: command.state, ack: command.uiRevision }), 0);
      }
    } };
  });
  await native.goto(url);
  await native.waitForFunction(() => Arrangia.plugins.getState().supported && !document.getElementById('arrangia').inert);
  assert.equal(await native.locator('html').getAttribute('lang'), 'fr');
  const beforeLanguage=await native.evaluate(() => Arrangia.store.serialize());
  await native.locator('[data-action="set-language"][data-value="en"]').click();
  assert.equal(await native.evaluate(() => Arrangia.store.serialize()), beforeLanguage);
  assert.deepEqual(await native.evaluate(() => window.__pluginCommands.at(-1).command), {action:'set-language',payload:{language:'en'},version:1,source:'ui'});
  pass('French is the initial native UI language; visible FR/EN switch sends only the independent preference');
  await native.locator('[role="tab"][data-value="band"]').click();
  await native.locator('.musician-card [data-action="plugin-dialog"][data-value="piano"]').click();
  await native.locator('#plugin-manufacturer').selectOption('Luthérie & Cie');
  await native.locator('#plugin-search').fill('orne');
  assert.equal(await native.locator('.plugin-catalog-item').count(), 1);
  assert.match(await native.locator('.plugin-catalog-item').innerText(), /Piano Orné/);
  await native.locator('#plugin-search').fill('');
  await native.locator('#plugin-manufacturer').selectOption('Test Instruments');
  await native.locator('#plugin-format').selectOption('AudioUnit');
  assert.equal(await native.locator('.plugin-catalog-item').count(), 1);
  await native.locator('#plugin-search').fill('piano');
  assert.equal(await native.locator('.plugin-catalog-item').count(), 0);
  await native.locator('#plugin-format').selectOption('all');
  assert.equal(await native.locator('.plugin-catalog-item').count(), 1);
  await native.locator('.plugin-catalog-item').click();
  await native.locator('#plugin-load').click();
  let command = await native.evaluate(() => window.__pluginCommands.at(-1).command);
  assert.deepEqual(command.payload, { musician: 'piano', pluginId: 'fixture-piano-vst3' });
  assert.equal(command.action, 'host-plugin-load');
  assert.equal(command.state, undefined);
  assert.equal(await native.evaluate(() => Arrangia.plugins.getSlot('piano').status), 'empty');
  await native.evaluate(() => window.__setRack({ slots: { piano: { status: 'loading', name: 'Fixture Piano', format: 'VST3' } } }));
  assert.equal(await native.locator('#plugin-load').isDisabled(), true);
  assert.equal(await native.locator('#plugin-editor').isDisabled(), true);
  await native.evaluate(() => window.__setRack({ slots: { piano: { status: 'ready', name: 'Fixture Piano', format: 'VST3', hasEditor: true, bypassed: false } } }));
  assert.equal(await native.locator('#plugin-editor').isDisabled(), false);
  for (const field of ['tone', 'attack', 'decay', 'release', 'toneAmount']) {
    assert.equal(await native.locator('.band-panel [data-bind="musicians.piano.' + field + '"]').isDisabled(), true, field);
  }
  for (const field of ['level', 'pan', 'reverb', 'delay', 'velocity', 'octave', 'minNote', 'maxNote']) {
    assert.equal(await native.locator('.band-panel [data-bind="musicians.piano.' + field + '"]').isDisabled(), false, field);
  }
  await native.locator('#plugin-editor').click();
  assert.equal(await native.evaluate(() => window.__pluginCommands.at(-1).command.action), 'host-plugin-editor');
  await native.locator('[data-plugin-route="piano"]').selectOption('both');
  assert.equal(await native.evaluate(() => Arrangia.store.getState().musicians.piano.source), 'both');
  await native.locator('[data-plugin-route="piano"]').selectOption('external');
  assert.equal(await native.evaluate(() => Arrangia.plugins.getSlot('piano').status), 'ready');
  assert.match(await native.locator('.plugin-route').innerText(), /local instrument is silent and stays loaded/);
  await native.locator('#plugin-bypass').click();
  assert.deepEqual(await native.evaluate(() => window.__pluginCommands.at(-1).command.payload), { musician: 'piano', bypassed: true });
  assert.equal(await native.evaluate(() => Arrangia.plugins.getSlot('piano').bypassed), false);
  await native.evaluate(() => window.__setRack({ slots: { piano: { ...window.__rack.slots.piano, bypassed: true } } }));
  assert.equal(await native.locator('#plugin-bypass').innerText(), 'Enable plug-in');
  assert.match(await native.locator('.plugin-current').innerText(), /silent while bypassed/);
  assert.equal(await native.evaluate(() => Arrangia.store.serialize().includes('Fixture Piano')), false);
  pass('native mock validates search, formats, commands, authoritative load/bypass states, routes and synth-only control gating');

  await native.locator('#plugin-search').fill('');
  assert.equal(await native.getByRole('button', { name: '<Bright & Soft> Test Instruments VST3', exact: true }).count(), 1);
  await native.locator('#plugin-scan').click();
  assert.equal(await native.evaluate(() => window.__pluginCommands.at(-1).command.action), 'host-plugins-scan');
  await native.evaluate(() => window.__setRack({ scanning: true, architecture:'arm64', scan:{phase:'scanning',completed:2,total:5,accepted:1,rejected:1,currentFile:'/Library/Audio/Plug-Ins/VST3/Fixture.vst3'},searchPaths:['/Library/Audio/Plug-Ins/VST3'],diagnostics:[{code:'not-instrument',message:'This plug-in does not accept MIDI.',name:'Fixture Effect',path:'/Library/Audio/Plug-Ins/VST3/Fixture Effect.vst3',format:'VST3'}] }));
  assert.equal(await native.locator('#plugin-scan').isDisabled(), true);
  assert.match(await native.locator('.plugin-library-heading').innerText(), /Scanning/);
  assert.match(await native.locator('.plugin-scan-progress').innerText(), /2 \/ 5 checked/);
  await native.locator('#plugin-cancel-scan').click();
  assert.equal(await native.evaluate(() => window.__pluginCommands.at(-1).command.action), 'host-plugins-cancel');
  assert.equal(await native.evaluate(() => Arrangia.plugins.getState().scanning), true, 'cancellation waits for native confirmation');
  await native.evaluate(() => window.__setRack({ scanning: false, scan:{phase:'cancelled',completed:2,total:5,accepted:1,rejected:1,currentFile:''} }));
  await native.locator('#plugin-toggle-diagnostics').click();
  assert.match(await native.locator('#plugin-diagnostics').innerText(), /arm64/);
  assert.match(await native.locator('#plugin-diagnostics').innerText(), /Fixture Effect/);
  await native.locator('#plugin-export-diagnostics').click();
  assert.equal(await native.evaluate(() => window.__pluginCommands.at(-1).command.payload.filename), 'ARRANGIA-plugin-diagnostic.json');
  await native.locator('#plugin-toggle-diagnostics').click();
  pass('scan reports actual progress, supports cancel acknowledgement and exposes architecture, paths and refusal diagnostics');
  await native.locator('#plugin-browse').click();
  assert.deepEqual(await native.evaluate(() => window.__pluginCommands.at(-1).command.payload), { musician: 'piano' });
  await geometry(native);
  await screenshot(native, 'plugins-native-mock-desktop');
  await native.setViewportSize({ width: 600, height: 600 });
  await geometry(native);
  await screenshot(native, 'plugins-native-mock-compact');
  await native.evaluate(() => window.__setRack({ error: 'One plug-in scan failed.', slots: { piano: { status: 'missing', name: 'Fixture Piano', format: 'VST3', error: 'Instrument is no longer installed.' } } }));
  assert.equal(await native.locator('#plugin-editor').isDisabled(), true);
  assert.match(await native.locator('.plugin-dialog').innerText(), /One plug-in scan failed/);
  await native.locator('#plugin-remove').click();
  assert.equal(await native.evaluate(() => window.__pluginCommands.at(-1).command.action), 'host-plugin-remove');
  assert.equal(await native.evaluate(() => Arrangia.plugins.getSlot('piano').status), 'missing');
  await native.evaluate(() => window.__setRack({ error: '', slots: {} }));
  assert.equal(await native.locator('#plugin-remove').isDisabled(), true);
  assert.equal(await native.locator('.band-panel [data-bind="musicians.piano.tone"]').isDisabled(), false);
  await native.keyboard.press('Escape');
  assert.equal(await native.evaluate(() => document.activeElement.dataset.action), 'plugin-dialog');
  await native.evaluate(() => window.__setRack({ error: 'Could not save the hosted instrument state.' }));
  assert.equal(await native.locator('#toast.visible').innerText(), 'Could not save the hosted instrument state.');
  await native.evaluate(() => {
    document.getElementById('toast').classList.remove('visible');
    for (let i = 0; i < 20; i++) window.__nativeEvent('arrangia:plugins', window.__rack);
  });
  assert.equal(await native.locator('#toast.visible').count(), 0, 'unchanged native polling must not keep raising the same save failure');
  pass('scan, browse, missing/error recovery, native removal, safe display and responsive dialog remain usable');
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
}
run().catch(error => { report.status = 'failed'; report.error = error.stack; console.error(error); process.exitCode = 1; })
  .finally(async () => {
    if (browser) await browser.close();
    if (server) server.kill();
    await fs.mkdir(path.join(root, 'qa'), { recursive: true });
    await fs.writeFile(path.join(root, 'qa', 'plugins-browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  });
