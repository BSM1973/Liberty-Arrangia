/* Optional end-to-end checks; the application and its build have no npm dependencies. */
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
  process.stderr.write('Optional browser checks require Playwright. Run npm install --no-save --package-lock=false playwright@1.56.1 and npx playwright install chromium.\n');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const qa = path.join(root, 'qa');
const screenshots = path.join(qa, 'screenshots');
const result = { checks: [], screenshots: [], pageErrors: [], remoteRequests: [] };
const tabs = ['compose', 'arrange', 'band', 'performance', 'styles', 'presets', 'mixer', 'settings'];
let browser, server, page;

function checked(description) {
  result.checks.push(description);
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

async function stateValue(expression) {
  return page.evaluate((pathExpression) => pathExpression.split('.').reduce((value, key) => value[key], window.Arrangia.store.getState()), expression);
}

async function goTab(id) {
  await page.locator(`[role="tab"][data-value="${id}"]`).click();
  assert.equal(await stateValue('activeTab'), id);
  assert.equal(await page.locator(`[role="tab"][data-value="${id}"]`).getAttribute('aria-selected'), 'true');
}

async function setNumber(selector, value) {
  const field = page.locator(selector);
  await field.fill(String(value));
  await field.press('Tab');
}

async function capture(name) {
  const filename = path.join(screenshots, `${name}.png`);
  await page.screenshot({ path: filename, fullPage: false, animations: 'disabled' });
  result.screenshots.push(path.relative(root, filename));
}

async function run() {
  await fsp.mkdir(screenshots, { recursive: true });
  const baseURL = await startServer();
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1728, height: 1138 }, deviceScaleFactor: 1, acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (error) => result.pageErrors.push(error.message));
  page.on('request', (request) => {
    const url = request.url();
    if (/^https?:/i.test(url) && !url.startsWith(baseURL)) result.remoteRequests.push(url);
  });
  await page.goto(baseURL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.Arrangia?.store && document.querySelectorAll('[role="tab"]').length === 8);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.musician-card').count(), 6);
  assert.equal(await stateValue('selectedMusician'), 'piano');
  checked('Eight workspaces and six persistent musician strips are present.');

  const commonBounds = await page.locator('.style-sidebar').boundingBox();
  for (const id of tabs) {
    await goTab(id);
    assert.equal(await page.locator('.musician-card').count(), 6);
    const sidebarBounds = await page.locator('.style-sidebar').boundingBox();
    assert.deepEqual(sidebarBounds, commonBounds, `The shared sidebar moved in ${id}.`);
    await capture(id);
  }
  checked('All eight reference views render with an unchanged sidebar and band strip.');

  await page.locator('#tab-settings').focus();
  await page.keyboard.press('Home');
  assert.equal(await stateValue('activeTab'), 'compose');
  await page.keyboard.press('ArrowRight');
  assert.equal(await stateValue('activeTab'), 'arrange');
  await page.keyboard.press('End');
  assert.equal(await stateValue('activeTab'), 'settings');
  checked('Tabs support Home, End and arrow-key navigation.');

  await goTab('compose');
  await page.locator('#chord-input').fill('Dm7');
  await page.locator('#chord-input').press('Enter');
  assert.equal(await stateValue('bars.0.chord'), 'Dm7');
  await page.locator('#chord-input').fill('not-a-chord');
  await page.locator('#chord-input').press('Enter');
  assert.equal(await stateValue('bars.0.chord'), 'Dm7');
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await stateValue('bars.0.chord'), 'Dm7');
  assert.equal(await page.locator('#chord-input').inputValue(), 'Dm7');
  checked('Chord edits apply, invalid input is rejected and the state survives reload.');

  await goTab('arrange');
  await setNumber('[data-bind="ui.barCount"]', 8);
  assert.equal(await page.evaluate(() => Arrangia.store.getState().bars.length), 8);
  await setNumber('[data-bind="ui.barCount"]', 4);
  assert.equal(await page.evaluate(() => Arrangia.store.getState().bars.length), 4);
  await page.locator('[data-action="toggle"][data-value="bars.0.musicians.guitar"]').click();
  assert.equal(await stateValue('bars.0.musicians.guitar'), false);
  await page.locator('[data-action="apply-section"]').click();
  assert.equal(await stateValue('bars.1.musicians.guitar'), false);
  checked('Arrangement length and section-wide musician changes update the underlying bars.');

  await goTab('band');
  await page.locator('.band-panel [data-bind="musicians.piano.source"]').selectOption('external');
  await setNumber('.band-panel [data-bind="musicians.piano.midiChannel"]', 9);
  await setNumber('.band-panel [data-bind="musicians.piano.octave"]', 1);
  assert.equal(await stateValue('musicians.piano.source'), 'external');
  assert.equal(await stateValue('musicians.piano.midiChannel'), 9);
  assert.equal(await stateValue('musicians.piano.octave'), 1);
  await goTab('mixer');
  assert.equal(await page.locator('.mixer-panel [data-bind="musicians.piano.source"]').inputValue(), 'external');
  assert.equal(await page.locator('.mixer-panel [data-bind="musicians.piano.midiChannel"]').inputValue(), '9');
  const volumeBefore = await stateValue('master.volume');
  await page.locator('.mixer-panel [data-bind="master.volume"]').focus();
  await page.keyboard.press('ArrowRight');
  assert.ok(await stateValue('master.volume') > volumeBefore);
  checked('Musician routing stays synchronized across Band and Mixer; the master slider responds to the keyboard.');

  await goTab('performance');
  assert.equal(await page.locator('.performance-panel [data-action="step"]').count(), 13 * 16);
  const oldKick = await stateValue('patterns.kick.0');
  await page.locator('[data-action="step"][data-value="kick:0"]').click();
  assert.notEqual(await stateValue('patterns.kick.0'), oldKick);
  await page.locator('[data-action="step"][data-value="kick:0"]').press('Space');
  assert.ok(await stateValue('patterns.kick.0') > 0);
  await page.locator('[data-action="toggle"][data-value="musicians.piano.freeze"]').click();
  const frozenPattern = await stateValue('patterns.piano');
  await page.locator('[data-action="variation"]').click();
  assert.deepEqual(await stateValue('patterns.piano'), frozenPattern);
  checked('All pattern lanes contain 16 interactive steps and variation preserves a frozen musician.');

  await goTab('styles');
  await page.locator('.styles-panel input[type="search"]').fill('Velvet Swing');
  assert.equal(await page.locator('.styles-panel [data-action="select-style"]').count(), 1);
  await page.locator('.styles-panel [data-action="favorite-style"][data-value="velvet-swing"]').click();
  assert.ok((await stateValue('favoriteStyles')).includes('velvet-swing'));
  await page.locator('.styles-panel [data-action="select-style"][data-value="velvet-swing"]').click();
  assert.equal(await stateValue('styleId'), 'velvet-swing');
  checked('Style search, favorites and selection are functional.');

  await goTab('presets');
  await page.locator('.presets-panel input[type="search"]').fill('Ninth Avenue');
  assert.equal(await page.locator('.presets-panel [data-action="preview-preset"]').count(), 1);
  const preset = page.locator('.presets-panel [data-action="preview-preset"]').first();
  const presetId = await preset.getAttribute('data-value');
  await preset.click();
  await page.locator('.presets-panel [data-action="load-preset"]').click();
  assert.equal(await stateValue('presetId'), presetId);
  checked('Preset search, preview and loading apply the selected session.');

  await page.locator('[data-action="save-session"]').first().click();
  await page.locator('#snapshot-name').fill('UI round-trip test');
  await page.locator('[data-action="confirm-save"]').click();
  assert.ok((await stateValue('snapshots')).some((snapshot) => snapshot.name === 'UI round-trip test'));
  assert.equal(await page.locator('[role="dialog"]').count(), 0);
  await page.locator('[data-action="save-session"]').first().click();
  await page.locator('#snapshot-name').press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), 'confirm-save');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'snapshot-name');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[role="dialog"]').count(), 0);
  checked('Snapshots save correctly and their modal traps focus and closes with Escape.');

  await goTab('settings');
  const originalSeed = await stateValue('seed');
  const downloadWait = page.waitForEvent('download');
  await page.locator('[data-action="export-state"]').click();
  const download = await downloadWait;
  const exportPath = path.join(qa, 'round-trip-session.json');
  await download.saveAs(exportPath);
  const exported = JSON.parse(await fsp.readFile(exportPath, 'utf8'));
  assert.equal(exported.version, 1);
  await setNumber('[data-bind="seed"]', 54321);
  assert.equal(await stateValue('seed'), 54321);
  const fileChooserWait = page.waitForEvent('filechooser');
  await page.locator('[data-action="import-state"]').click();
  await (await fileChooserWait).setFiles(exportPath);
  await page.waitForFunction((seed) => Arrangia.store.getState().seed === seed, originalSeed);
  assert.ok((await stateValue('snapshots')).some((snapshot) => snapshot.name === 'UI round-trip test'));
  checked('Session export/import restores settings and saved snapshots.');

  for (const size of [{ width: 1366, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await goTab('compose');
    const layout = await page.evaluate(() => ({
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      panels: [...document.querySelectorAll('.main-grid > .panel, .compose-grid > .panel')].map((element) => {
        const bounds = element.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, width: bounds.width, height: bounds.height };
      }),
    }));
    assert.ok(layout.scrollWidth <= layout.width + 2, `Page overflows horizontally at ${size.width}px (${layout.scrollWidth}px).`);
    for (let i = 0; i < layout.panels.length; i++) {
      for (let j = i + 1; j < layout.panels.length; j++) {
        const a = layout.panels[i], b = layout.panels[j];
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        assert.ok(overlapX <= 1 || overlapY <= 1, `Panels overlap at ${size.width}px.`);
      }
    }
    await capture(`compose-${size.width}`);
    await goTab('settings');
    assert.equal(await page.locator('[role="tab"]').count(), 8);
  }
  checked('The layout has no horizontal page overflow or overlapping panels at 1366, 1024 and 390 pixels.');

  const standalone = path.join(root, 'dist', 'ARRANGIA.html');
  assert.ok(fs.existsSync(standalone), 'Run npm run build before browser checks.');
  const offline = await browser.newContext({ viewport: { width: 1728, height: 1138 }, offline: true });
  const localPage = await offline.newPage();
  localPage.on('pageerror', (error) => result.pageErrors.push('Standalone: ' + error.message));
  await localPage.goto(pathToFileURL(standalone).href);
  await localPage.waitForFunction(() => window.Arrangia?.store && document.querySelectorAll('[role="tab"]').length === 8);
  await localPage.locator('#chord-input').fill('Fmaj7');
  await localPage.locator('#chord-input').press('Enter');
  assert.equal(await localPage.evaluate(() => Arrangia.store.getState().bars[0].chord), 'Fmaj7');
  await offline.close();
  checked('The standalone HTML opens from file:// and remains interactive with networking disabled.');

  assert.deepEqual(result.pageErrors, []);
  assert.deepEqual(result.remoteRequests, []);
  checked('No uncaught JavaScript error or external runtime request occurred.');
  result.success = true;
}

run().catch(async (error) => {
  result.success = false;
  result.error = error.stack || error.message;
  process.stderr.write(`${result.error}\n`);
  if (page && !page.isClosed()) {
    try { await page.screenshot({ path: path.join(qa, 'failure.png'), fullPage: true }); } catch {}
  }
  process.exitCode = 1;
}).finally(async () => {
  await fsp.mkdir(qa, { recursive: true });
  await fsp.writeFile(path.join(qa, 'browser-report.json'), JSON.stringify(result, null, 2) + '\n');
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
});
