/*
 * Web Audio signal verification in an actual browser.
 * OfflineAudioContext renders and live AnalyserNode reads use the preview engine.
 * This does not certify a native plugin, a physical audio device or DAW MIDI routing.
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  process.stderr.write('Audio verification requires the optional Playwright test driver. Run npm install --no-save --ignore-scripts --package-lock=false playwright@1.56.1, then supply CHROMIUM_PATH or install its Chromium browser.\n');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const qa = path.join(root, 'qa');
const sampleRate = 22050;
const musicianIds = ['drums', 'bass', 'piano', 'guitar', 'organ', 'lead'];
const clone = (value) => JSON.parse(JSON.stringify(value));
const report = {
  version: 1,
  scope: 'Web Audio preview: rendered PCM and live browser transport; no native plugin or DAW validation.',
  nativePluginTested: false,
  sampleRate,
  checks: [],
  renders: {},
  comparisons: {},
  live: [],
  pageErrors: [],
  remoteRequests: [],
  files: {},
};
let browser, server, page, initialState;

function checked(description) {
  report.checks.push(description);
  process.stdout.write(`PASS ${description}\n`);
}

async function unusedPort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  return port;
}

async function startServer() {
  if (process.env.ARRANGIA_TEST_URL) return process.env.ARRANGIA_TEST_URL;
  const port = await unusedPort();
  server = spawn(process.execPath, ['scripts/serve.mjs', '--port', String(port)], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Preview server did not start.')), 10000);
    server.stdout.on('data', (chunk) => {
      output += chunk.toString();
      if (output.includes('ARRANGIA preview:')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.stderr.on('data', (chunk) => { output += chunk.toString(); });
    server.once('error', (error) => { clearTimeout(timer); reject(error); });
    server.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Preview server exited (${code}): ${output}`));
    });
  });
  return `http://127.0.0.1:${port}`;
}

function dryState(musician = null) {
  const state = clone(initialState);
  state.bandEnabled = true;
  state.bars = state.bars.slice(0, 1);
  state.selectedBar = 0;
  state.effects.reverb = 0;
  state.effects.delay = 0;
  state.effects.chorus = 0;
  state.master.compression = 0;
  state.master.saturation = 0;
  state.master.width = 1;
  for (const id of musicianIds) {
    Object.assign(state.musicians[id], { mute: false, solo: id === musician, source: 'internal', reverb: 0, delay: 0, pan: 0 });
    state.bars[0].musicians[id] = true;
  }
  return state;
}

async function render(name, state, { bars = 1, tail = 0.3, keep = false, compare = null } = {}) {
  const metrics = await page.evaluate(async ({ name, state, options, keep, compare }) => {
    const buffer = await Arrangia.renderPreview(state, options);
    if (!(buffer instanceof AudioBuffer)) throw new Error('renderPreview must return a real AudioBuffer.');
    if (buffer.numberOfChannels !== 2) throw new Error('The preview output must be stereo.');
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    let peakL = 0, peakR = 0, sumL = 0, sumR = 0, dcL = 0, dcR = 0;
    let nonFinite = 0, nearClipSamples = 0;
    for (let i = 0; i < buffer.length; i++) {
      const l = left[i], r = right[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) { nonFinite++; continue; }
      peakL = Math.max(peakL, Math.abs(l)); peakR = Math.max(peakR, Math.abs(r));
      sumL += l * l; sumR += r * r; dcL += l; dcR += r;
      if (Math.abs(l) >= 0.99999) nearClipSamples++;
      if (Math.abs(r) >= 0.99999) nearClipSamples++;
    }
    const metrics = {
      channels: buffer.numberOfChannels,
      sampleRate: buffer.sampleRate,
      frames: buffer.length,
      duration: buffer.duration,
      peakL, peakR, peak: Math.max(peakL, peakR),
      rmsL: Math.sqrt(sumL / buffer.length),
      rmsR: Math.sqrt(sumR / buffer.length),
      rms: Math.sqrt((sumL + sumR) / (2 * buffer.length)),
      dcL: dcL / buffer.length, dcR: dcR / buffer.length,
      nonFinite, nearClipSamples,
    };
    const buffers = window.__arrangiaAudioTestBuffers ||= {};
    if (compare) {
      const reference = buffers[compare];
      if (!reference) throw new Error('Missing reference render: ' + compare);
      const frames = Math.min(buffer.length, reference.length);
      let difference = 0, referenceEnergy = 0;
      for (let channel = 0; channel < 2; channel++) {
        const samples = buffer.getChannelData(channel), original = reference.getChannelData(channel);
        for (let i = 0; i < frames; i++) {
          const delta = samples[i] - original[i];
          difference += delta * delta;
          referenceEnergy += original[i] * original[i];
        }
      }
      metrics.comparison = {
        reference: compare,
        sameLength: buffer.length === reference.length,
        rmsDifference: Math.sqrt(difference / (2 * frames)),
        relativeDifference: referenceEnergy > 0 ? Math.sqrt(difference / referenceEnergy) : null,
      };
    }
    if (keep) buffers[name] = buffer;
    return metrics;
  }, { name, state, options: { bars, sampleRate, tail, maxSeconds: 30 }, keep, compare });
  report.renders[name] = metrics;
  assert.equal(metrics.sampleRate, sampleRate, `${name}: unexpected sample rate.`);
  assert.ok(metrics.frames > 1000, `${name}: empty or truncated render.`);
  assert.equal(metrics.nonFinite, 0, `${name}: non-finite audio samples.`);
  return metrics;
}

function audible(metrics, name) {
  assert.ok(metrics.rms > 1e-5 && metrics.peak > 2e-4, `${name}: the audio signal is silent or negligibly small (${JSON.stringify(metrics)}).`);
}

function silent(metrics, name) {
  assert.ok(metrics.peak <= 1e-7 && metrics.rms <= 1e-8, `${name}: an excluded part still produces audio (${JSON.stringify(metrics)}).`);
}

async function saveDemo() {
  const encoded = await page.evaluate(() => {
    const buffer = window.__arrangiaAudioTestBuffers.defaultBand;
    if (!buffer) throw new Error('The default ensemble must be rendered before WAV export.');
    const channels = 2, sampleBytes = 2, dataBytes = buffer.length * channels * sampleBytes;
    const bytes = new Uint8Array(44 + dataBytes), view = new DataView(bytes.buffer);
    const word = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
    word(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); word(8, 'WAVE'); word(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true); view.setUint32(28, buffer.sampleRate * channels * sampleBytes, true);
    view.setUint16(32, channels * sampleBytes, true); view.setUint16(34, 16, true);
    word(36, 'data'); view.setUint32(40, dataBytes, true);
    const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    for (let i = 0; i < buffer.length; i++) {
      for (let channel = 0; channel < channels; channel++) {
        const sample = Math.max(-1, Math.min(1, channel === 0 ? left[i] : right[i]));
        if (!Number.isFinite(sample)) throw new Error('Cannot export a non-finite PCM sample.');
        view.setInt16(44 + (i * channels + channel) * sampleBytes, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
    }
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return btoa(binary);
  });
  const file = path.join(qa, 'ARRANGIA-preview.wav');
  const bytes = Buffer.from(encoded, 'base64');
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt32LE(24), sampleRate);
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
  await fsp.writeFile(file, bytes);
  report.files.demo = { path: 'qa/ARRANGIA-preview.wav', bytes: bytes.length, channels: 2, sampleRate, bitsPerSample: 16, duration: report.renders.defaultBand.duration };
}

async function requireRunning(target = page, label = 'Preview') {
  await target.waitForFunction(() => {
    const engine = window.Arrangia?.preview;
    if (!engine) return false;
    const status = engine.getStatus();
    if (!status.playing || !status.graphConnected) return false;
    const data = engine.readOutput();
    return [...data.left, ...data.right].some((value) => Number.isFinite(value) && Math.abs(value) > 1e-4);
  }, null, { timeout: 8000 });
  const diagnostics = await target.evaluate(() => Arrangia.preview.getDiagnostics());
  assert.equal(diagnostics.playing, true, `${label}: transport did not start.`);
  assert.equal(diagnostics.contextState, 'running', `${label}: the AudioContext is not running.`);
  assert.equal(diagnostics.graphConnected, true, `${label}: no connected graph.`);
  assert.ok(!diagnostics.error, `${label}: ${diagnostics.error}`);
  report.live.push({ label, diagnostics });
}

async function requireStopped(target = page, label = 'Stop') {
  await target.waitForFunction(() => {
    const status = window.Arrangia.preview.getStatus();
    return !status.playing && !status.graphConnected && status.activeVoiceCount === 0 && status.scheduledVoiceCount === 0;
  }, null, { timeout: 4000 });
  const evidence = await target.evaluate(() => {
    const output = Arrangia.preview.readOutput();
    const samples = [...output.left, ...output.right];
    return {
      status: Arrangia.preview.getStatus(),
      peak: samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0),
      finite: samples.every(Number.isFinite),
    };
  });
  assert.equal(evidence.finite, true, `${label}: invalid samples after stopping.`);
  assert.ok(evidence.peak <= 1e-7, `${label}: residual output remains after stopping.`);
  report.live.push({ label, ...evidence });
}

async function playUI(target = page) {
  await target.locator('[data-action="preview-toggle"]:visible').first().click();
  await requireRunning(target);
}

async function stopUI(target = page) {
  await target.locator('[data-action="preview-stop"]:visible').first().click();
  await requireStopped(target);
}

async function checkTransportLayout(width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(() => window.scrollTo(0, 0));
  await playUI();
  const selectors = ['[data-action="preview-toggle"]:visible', '[data-action="preview-stop"]:visible', '[data-bind="bpm"]:visible'];
  for (const selector of selectors) {
    const matches = page.locator(selector);
    assert.equal(await matches.count(), 1, `Expected one visible ${selector} at ${width}px.`);
    const control = matches.first();
    await control.scrollIntoViewIfNeeded();
    await control.click({ trial: true, timeout: 3000 });
    const visibility = await control.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      let left = Math.max(rect.left, 0), right = Math.min(rect.right, innerWidth);
      let top = Math.max(rect.top, 0), bottom = Math.min(rect.bottom, innerHeight);
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent), box = parent.getBoundingClientRect();
        if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) {
          left = Math.max(left, box.left + parent.clientLeft);
          right = Math.min(right, box.left + parent.clientLeft + parent.clientWidth);
        }
        if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) {
          top = Math.max(top, box.top + parent.clientTop);
          bottom = Math.min(bottom, box.top + parent.clientTop + parent.clientHeight);
        }
      }
      return { width: rect.width, height: rect.height, visibleWidth: Math.max(0, right - left), visibleHeight: Math.max(0, bottom - top) };
    });
    assert.ok(visibility.visibleWidth >= visibility.width - 2 && visibility.visibleHeight >= visibility.height - 2,
      `The ${selector} transport control is clipped at ${width}px: ${JSON.stringify(visibility)}.`);
  }
  await stopUI();
  checked(`Play, Stop and the editable tempo remain visible and operable at ${width}×${height}.`);
}

async function run() {
  await fsp.mkdir(qa, { recursive: true });
  const baseURL = await startServer();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ viewport: { width: 1728, height: 1138 }, deviceScaleFactor: 1, acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url()) && !request.url().startsWith(baseURL)) report.remoteRequests.push(request.url());
  });
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.Arrangia?.store && window.Arrangia?.preview && typeof window.Arrangia.renderPreview === 'function');
  initialState = await page.evaluate(() => Arrangia.createInitialState());
  const initialStatus = await page.evaluate(() => Arrangia.preview.getStatus());
  assert.equal(initialStatus.playing, false);
  assert.equal(initialStatus.graphConnected, false);
  checked('The application opens without autoplay or a connected sound graph.');

  const ensemble = await render('defaultBand', initialState, { bars: 4, tail: 0.5, keep: true });
  audible(ensemble, 'Default ensemble');
  assert.ok(ensemble.peak >= 0.25 && ensemble.rms >= 0.05, `Default preview is too quiet: peak=${ensemble.peak}, RMS=${ensemble.rms}.`);
  assert.ok(ensemble.peak < 1, `Default ensemble exceeds full scale: ${ensemble.peak}.`);
  assert.equal(ensemble.nearClipSamples, 0, 'The default arrangement reaches hard clipping.');
  await saveDemo();
  checked('The four-bar default arrangement renders finite stereo PCM without hard clipping and exports a real PCM16 WAV.');

  for (const id of musicianIds) {
    const metrics = await render('solo-' + id, dryState(id));
    audible(metrics, id);
    assert.ok(metrics.peak < 1, `${id}: solo output exceeds full scale.`);
  }
  checked('Each of the six synthesized musicians independently produces a finite, non-zero audio signal.');

  const bandOff = dryState(); bandOff.bandEnabled = false;
  silent(await render('band-disabled', bandOff), 'Band disabled');
  const muted = dryState(); musicianIds.forEach((id) => { muted.musicians[id].mute = true; });
  silent(await render('all-muted', muted), 'All musicians muted');
  const soloMuted = dryState('piano'); soloMuted.musicians.piano.mute = true;
  silent(await render('solo-muted', soloMuted), 'The only solo musician is muted');
  const sectionOff = dryState(); musicianIds.forEach((id) => { sectionOff.bars[0].musicians[id] = false; });
  silent(await render('section-disabled', sectionOff), 'All musicians disabled in the section');
  const external = dryState(); musicianIds.forEach((id) => { external.musicians[id].source = 'external'; });
  silent(await render('external-midi-only', external), 'External MIDI sources');
  checked('Band enable, mute, solo exclusion, section activation and External MIDI source each enforce internal silence.');

  const both = dryState('piano'); both.musicians.piano.source = 'both';
  const bothMetrics = await render('piano-both', both);
  audible(bothMetrics, 'Both source');
  const layerRatio = bothMetrics.rms / report.renders['solo-piano'].rms;
  report.comparisons.bothToInternalRms = layerRatio;
  assert.ok(layerRatio > 0.8 && layerRatio < 1.2, `Both source duplicates or removes the internal voice: ratio ${layerRatio}.`);
  checked('Both source retains one internal signal without doubling its audio level.');

  const left = dryState('bass'); left.musicians.bass.pan = -1;
  const right = dryState('bass'); right.musicians.bass.pan = 1;
  const leftMetrics = await render('bass-pan-left', left), rightMetrics = await render('bass-pan-right', right);
  audible(leftMetrics, 'Left pan'); audible(rightMetrics, 'Right pan');
  assert.ok(leftMetrics.rmsR <= leftMetrics.rmsL * 0.02 + 1e-8, 'Hard left pan leaks excessive signal to the right channel.');
  assert.ok(rightMetrics.rmsL <= rightMetrics.rmsR * 0.02 + 1e-8, 'Hard right pan leaks excessive signal to the left channel.');
  checked('Hard panning routes the dry musician to the expected stereo channel.');

  const louder = dryState('piano'); louder.master.volume = -6;
  const quieter = clone(louder); quieter.master.volume = -18;
  const louderMetrics = await render('master-minus-6-db', louder), quieterMetrics = await render('master-minus-18-db', quieter);
  const gainRatio = quieterMetrics.rms / louderMetrics.rms;
  const expectedGain = Math.pow(10, -12 / 20);
  report.comparisons.master = { expectedGain, measuredGain: gainRatio };
  assert.ok(gainRatio > expectedGain * 0.85 && gainRatio < expectedGain * 1.15, `A −12 dB master change has the wrong signal response: ${gainRatio}.`);
  checked('The master volume produces the expected twelve-decibel reduction in the rendered signal.');

  const cMajor = dryState('piano'); cMajor.bars[0].chord = 'C';
  await render('harmony-c', cMajor, { keep: true });
  const unchanged = await render('harmony-c-repeat', cMajor, { compare: 'harmony-c' });
  assert.ok(unchanged.comparison.relativeDifference < 1e-4, 'Identical input does not reproduce the reference waveform; harmony comparisons would be inconclusive.');
  const fMajor = clone(cMajor); fMajor.bars[0].chord = 'Fmaj7';
  const harmony = await render('harmony-fmaj7', fMajor, { compare: 'harmony-c' });
  const transposed = clone(cMajor); transposed.transpose = 12;
  const octave = await render('harmony-transposed', transposed, { compare: 'harmony-c' });
  audible(harmony, 'Fmaj7'); audible(octave, 'Transposed C');
  assert.ok(harmony.comparison.relativeDifference > 0.1, 'Changing the chord did not change the synthesized waveform.');
  assert.ok(octave.comparison.relativeDifference > 0.1, 'Transposition did not change the synthesized waveform.');
  checked('Chord edits and octave transposition change the actual melodic waveform.');

  await playUI();
  await page.evaluate(() => { window.__originalPreviewInstance = Arrangia.preview; });
  for (const tab of ['band', 'performance', 'mixer', 'settings', 'compose']) {
    await page.locator(`[role="tab"][data-value="${tab}"]`).click();
    assert.equal(await page.evaluate(() => Arrangia.preview === window.__originalPreviewInstance), true, 'Navigation replaced the active preview engine.');
    assert.equal(await page.evaluate(() => Arrangia.preview.getStatus().playing), true, `${tab}: navigation stopped playback.`);
  }
  await requireRunning(page, 'Playback after navigation');
  await stopUI();
  checked('A real UI Play click starts measurable audio; navigation keeps the same running engine and Stop clears all voices and output.');

  for (let i = 0; i < 2; i++) { await playUI(); await stopUI(); }
  checked('Repeated UI start/stop cycles leave no scheduled voices, connected graph or residual output.');

  await checkTransportLayout(1024, 768);
  await checkTransportLayout(390, 844);
  await page.setViewportSize({ width: 1728, height: 1138 });

  await playUI();
  await page.evaluate(() => {
    window.__hostTestCommands = [];
    window.__disconnectHostForTest = Arrangia.connectEngine({ dispatch(command) { window.__hostTestCommands.push(command.action); } });
  });
  await requireStopped(page, 'Host-adapter handoff');
  assert.equal(await page.locator('[data-action="preview-toggle"]:visible').first().isDisabled(), true);
  assert.ok((await page.evaluate(() => window.__hostTestCommands)).includes('request-state'));
  await page.evaluate(() => window.__disconnectHostForTest());
  assert.equal(await page.locator('[data-action="preview-toggle"]:visible').first().isEnabled(), true);
  await playUI(); await stopUI();
  checked('Attaching a host adapter stops browser audio and disables Play; detaching re-enables it (control-boundary test only).');

  await page.locator('[role="tab"][data-value="settings"]').click();
  const midiDownloadWait = page.waitForEvent('download');
  await page.locator('[data-action="export-midi"]').click();
  const midiDownload = await midiDownloadWait;
  const midiPath = path.join(qa, 'ARRANGIA-arrangement.mid');
  await midiDownload.saveAs(midiPath);
  const midiBytes = await fsp.readFile(midiPath);
  assert.ok(midiBytes.length > 14, 'The MIDI download is empty.');
  assert.equal(midiBytes.toString('ascii', 0, 4), 'MThd');
  assert.equal(midiBytes.readUInt16BE(10), 7);
  report.files.midi = { path: 'qa/ARRANGIA-arrangement.mid', bytes: midiBytes.length, tracks: 7 };
  checked('The Settings MIDI export downloads a real seven-track MIDI file through the UI.');

  const standalone = path.join(root, 'dist', 'ARRANGIA.html');
  assert.ok(fs.existsSync(standalone), 'Run npm run build before audio verification.');
  const offline = await browser.newContext({ viewport: { width: 1728, height: 1138 }, offline: true });
  const localPage = await offline.newPage();
  localPage.setDefaultTimeout(8000);
  localPage.on('pageerror', (error) => report.pageErrors.push('Standalone: ' + error.message));
  localPage.on('request', (request) => {
    if (/^https?:/i.test(request.url())) report.remoteRequests.push(request.url());
  });
  await localPage.goto(pathToFileURL(standalone).href);
  await localPage.waitForFunction(() => window.Arrangia?.preview);
  assert.equal(await localPage.evaluate(() => Arrangia.preview.getStatus().playing), false);
  await playUI(localPage);
  await stopUI(localPage);
  await offline.close();
  checked('The standalone file:// document plays measurable audio after a user click with networking disabled.');

  assert.deepEqual(report.pageErrors, []);
  assert.deepEqual(report.remoteRequests, []);
  checked('Audio rendering and playback produce no uncaught JavaScript error or external runtime request.');
  report.success = true;
}

run().catch(async (error) => {
  report.success = false;
  report.error = error.stack || error.message;
  process.stderr.write(`${report.error}\n`);
  if (page && !page.isClosed()) {
    try { await page.screenshot({ path: path.join(qa, 'audio-failure.png'), fullPage: true }); } catch {}
  }
  process.exitCode = 1;
}).finally(async () => {
  await fsp.mkdir(qa, { recursive: true });
  await fsp.writeFile(path.join(qa, 'audio-report.json'), JSON.stringify(report, null, 2) + '\n');
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
});
