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
const result = { checks: [], responsiveViews: [], screenshots: [], pageErrors: [], remoteRequests: [] };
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
  await page.locator('#toast.visible').waitFor({ state: 'hidden', timeout: 5000 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const filename = path.join(screenshots, `${name}.png`);
  await page.screenshot({ path: filename, fullPage: false, animations: 'disabled' });
  result.screenshots.push(path.relative(root, filename));
}

const responsiveControls = {
  compose: ['#chord-input', '[data-action="apply-chord"]', '[data-bind="ui.progression"]'],
  arrange: ['[data-bind="ui.barCount"]', '.section-character [data-action="apply-section"]', '.section-character [data-action="remove-bar"]'],
  band: ['.band-panel [data-action="regenerate"]', '.band-panel [data-bind$=".source"]', '.band-panel [data-bind$=".maxNote"]', '.band-panel [data-bind$=".release"]', '.band-panel [data-action="tab"][data-value="performance"]'],
  performance: ['.performance-panel [data-bind="performance.groove"]', '.performance-panel [data-bind="chemistry.complexity"]', '[data-action="step"][data-value="kick:0"]', '[data-action="step"][data-value="harmony:15"]'],
  styles: ['.styles-panel input[type="search"]', '.styles-panel [data-browser-filter="mood"]', '.styles-panel [data-action="browser-select"]', '.styles-panel [data-action="browser-load"]'],
  presets: ['.presets-panel input[type="search"]', '.presets-panel [data-action="browser-collection"][data-value="snapshots"]:visible', '.presets-panel [data-action="browser-load"]'],
  mixer: ['.mixer-panel [data-bind="master.volume"]', '.mixer-panel [data-bind="effects.chorus"]', '.mixer-panel [data-bind$=".midiChannel"]', '.mixer-panel [data-bind$=".velocity"]'],
  settings: ['.settings-panel [data-bind="seed"]', '.settings-panel [data-bind="transpose"]', '.settings-panel [data-bind="musicians.lead.midiChannel"]', '.settings-panel [data-action="export-state"]', '.settings-panel [data-action="import-state"]'],
};

async function assertResponsiveView(tab, size) {
  const context = `${tab} at ${size.width}×${size.height}`;
  const geometry = await page.evaluate(() => {
    const groups = ['.main-grid', '.compose-grid', '.arrange-body', '.browser-layout', '.mixer-columns', '.settings-layout'];
    const bounds = (element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    return {
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      groups: groups.map((selector) => ({
        selector,
        children: [...(document.querySelector(selector)?.children || [])]
          .filter((element) => element.getClientRects().length && getComputedStyle(element).display !== 'none')
          .map(bounds),
      })),
      clippedTitles: [...document.querySelectorAll('.panel-heading h2')]
        .filter((element) => element.getClientRects().length && element.scrollWidth > element.clientWidth + 2)
        .map((element) => ({ text: element.textContent, available: element.clientWidth, needed: element.scrollWidth })),
    };
  });
  assert.ok(geometry.scrollWidth <= geometry.width + 2, `Horizontal page overflow in ${context}: ${geometry.scrollWidth}px.`);
  for (const group of geometry.groups) {
    for (let i = 0; i < group.children.length; i++) {
      for (let j = i + 1; j < group.children.length; j++) {
        const a = group.children[i], b = group.children[j];
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        assert.ok(overlapX <= 1 || overlapY <= 1, `Columns overlap in ${group.selector}, ${context}.`);
      }
    }
  }
  assert.deepEqual(geometry.clippedTitles, [], `A panel title is clipped or extends over its neighbour in ${context}.`);

  const selectors = [
    '.style-sidebar [data-action="browser-previous"]',
    '.style-sidebar [data-action="browser-next"]',
    ...responsiveControls[tab],
  ];
  for (const selector of selectors) {
    const control = page.locator(selector).first();
    assert.ok(await control.count(), `Missing essential control ${selector} in ${context}.`);
    await control.waitFor({ state: 'visible', timeout: 3000 });
    await control.scrollIntoViewIfNeeded();
    // Trial checks hit testing without changing the user state or triggering a download.
    await control.click({ trial: true, timeout: 3000 });
    const visibility = await control.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      let left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
      let top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const clip = parent.getBoundingClientRect();
        if (/(hidden|clip|auto|scroll)/.test(style.overflowX)) {
          left = Math.max(left, clip.left + parent.clientLeft);
          right = Math.min(right, clip.left + parent.clientLeft + parent.clientWidth);
        }
        if (/(hidden|clip|auto|scroll)/.test(style.overflowY)) {
          top = Math.max(top, clip.top + parent.clientTop);
          bottom = Math.min(bottom, clip.top + parent.clientTop + parent.clientHeight);
        }
      }
      return { width: rect.width, height: rect.height, visibleWidth: Math.max(0, right - left), visibleHeight: Math.max(0, bottom - top) };
    });
    assert.ok(visibility.visibleWidth >= visibility.width - 2 && visibility.visibleHeight >= visibility.height - 2,
      `Essential control remains clipped after scrolling in ${context}: ${selector}, ${JSON.stringify(visibility)}.`);
  }
  result.responsiveViews.push({ tab, width: size.width, height: size.height, essentialControls: selectors.length, passed: true });
}

async function run() {
  await fsp.mkdir(screenshots, { recursive: true });
  const baseURL = await startServer();
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  browser = await chromium.launch({ executablePath, headless: true, ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--no-sandbox', '--disable-dev-shm-usage'] });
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
  const browserRows = '.styles-panel [data-action="browser-select"]';
  assert.equal(await page.locator(browserRows).count(), 50);
  assert.equal(await page.locator('.styles-panel .browser-families [data-action="browser-genre"]').count(), 11);
  await page.locator('.styles-panel [data-action="browser-genre"][data-value="Jazz"]').click();
  assert.equal(await page.locator(browserRows).count(), 5);
  assert.equal(await page.locator('#browser-sidebar-styles-genre').inputValue(), 'Jazz');
  assert.equal(await page.locator('.music-sidebar [data-action="browser-select"]').count(), 5);
  await page.locator('#browser-page-styles-tempo').selectOption('slow');
  await page.locator('#browser-page-styles-meter').selectOption('4/4');
  await page.locator('#browser-page-styles-mood').selectOption('Intimate');
  assert.equal(await page.locator(browserRows).count(), 1);
  assert.equal(await page.locator(browserRows).getAttribute('data-value'), 'after-hours');
  await page.locator('.styles-panel .browser-reset').click();
  assert.equal(await page.locator(browserRows).count(), 50);
  checked('The musical browser exposes ten families, shares sidebar filters and intersects tempo, meter and mood.');

  const previousLanguage = await page.evaluate(() => Arrangia.i18n.getLanguage());
  await page.evaluate(() => Arrangia.i18n.setLanguage('fr'));
  await page.locator('#browser-page-styles-query').fill('ELEGANT');
  const accentInsensitiveIds = await page.locator(browserRows).evaluateAll(rows => rows.map(row => row.dataset.value));
  assert.ok(accentInsensitiveIds.includes('three-in-copper'));
  await page.locator('#browser-page-styles-query').fill('ÉLÉGANT');
  assert.deepEqual(await page.locator(browserRows).evaluateAll(rows => rows.map(row => row.dataset.value)), accentInsensitiveIds);
  await page.locator('#browser-page-styles-query').fill('nothing in this musical library');
  assert.equal(await page.locator(browserRows).count(), 0);
  await page.locator('.styles-panel .browser-empty [data-action="browser-reset"]').click();
  assert.equal(await page.locator(browserRows).count(), 50);
  await page.locator('#browser-page-styles-sort').selectOption('tempo-desc');
  const tempos = await page.evaluate(() => Arrangia.browser.getView('styles').entries.map(entry => entry.bpm));
  assert.ok(tempos.every((tempo, index) => !index || tempos[index - 1] >= tempo));
  await page.locator('.styles-panel .browser-reset').click();
  checked('Accent-insensitive French search, empty-state recovery, sorting and complete filter reset work through real controls.');

  await page.locator('#browser-page-styles-query').fill('Velvet Swing');
  assert.equal(await page.locator(browserRows).count(), 1);
  const styleBeforePreview = await stateValue('styleId');
  await page.locator(`${browserRows}[data-value="velvet-swing"]`).click();
  assert.equal(await stateValue('styleId'), styleBeforePreview, 'Selecting a row must not load the style.');
  await page.locator('.styles-panel .browser-result [data-action="browser-favorite"][data-value="velvet-swing"]').click();
  assert.ok((await stateValue('favoriteStyles')).includes('velvet-swing'));
  await page.locator('.styles-panel [data-action="browser-collection"][data-value="favorites"]:visible').click();
  assert.equal(await page.locator(browserRows).count(), 1);
  const browserBeforeLanguage = await page.evaluate(() => ({ filters: Arrangia.browser.getView('styles').filters, state: Arrangia.store.getState() }));
  await page.evaluate(() => Arrangia.i18n.setLanguage('en'));
  assert.match(await page.locator('.styles-panel .panel-heading h2').innerText(), /MUSICAL BROWSER/);
  assert.equal(await page.locator('#browser-page-styles-query').inputValue(), 'Velvet Swing');
  assert.deepEqual(await page.evaluate(() => Arrangia.browser.getView('styles').filters), browserBeforeLanguage.filters);
  assert.deepEqual(await page.evaluate(() => Arrangia.store.getState()), browserBeforeLanguage.state);
  await page.evaluate(language => Arrangia.i18n.setLanguage(language), previousLanguage);
  await page.locator('.styles-panel [data-action="browser-load"]').click();
  assert.equal(await stateValue('styleId'), 'velvet-swing');
  await page.locator('.styles-panel .browser-reset').click();
  await page.locator(browserRows).first().click();
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.browserResult), 'after-hours');
  assert.equal(await stateValue('styleId'), 'velvet-swing');
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.browserResult), await page.evaluate(() => Arrangia.STYLES.at(-1).id));
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await stateValue('styleId'), 'after-hours');
  checked('Favorites and selection stay coherent across locale changes; only Load or Enter applies a style, and result navigation supports arrows/Home/End.');

  await goTab('presets');
  await page.locator('.presets-panel input[type="search"]').fill('Ninth Avenue');
  assert.equal(await page.locator('.presets-panel [data-action="browser-select"]').count(), 1);
  const preset = page.locator('.presets-panel [data-action="browser-select"]').first();
  const presetId = await preset.getAttribute('data-value');
  const presetBeforePreview = await stateValue('presetId');
  await preset.click();
  assert.equal(await stateValue('presetId'), presetBeforePreview);
  await page.locator('.presets-panel [data-action="browser-load"]').click();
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
  await page.locator('.presets-panel .browser-reset').click();
  await page.locator('.presets-panel [data-action="browser-collection"][data-value="snapshots"]:visible').click();
  assert.equal(await page.locator('.presets-panel [data-action="browser-select"]').count(), 1);
  assert.match(await page.locator('.presets-panel .browser-result-name').innerText(), /UI round-trip test/);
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

  await page.locator('#toast.visible').waitFor({ state: 'hidden', timeout: 5000 });
  await page.evaluate(() => {
    Arrangia.store.reset();
    Arrangia.store.patch({ favoriteStyles: [], favoritePresets: [] });
    Arrangia.browser.reset('styles');
    Arrangia.browser.reset('sessions');
    Arrangia.render();
  });
  for (const size of [{ width: 1366, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    for (const tab of tabs) {
      await goTab(tab);
      assert.equal(await page.locator('[role="tab"]').count(), 8);
      if (tab === 'compose') await capture(`compose-${size.width}`);
      await assertResponsiveView(tab, size);
    }
    checked(`All eight workspaces preserve their layout and essential controls at ${size.width}×${size.height}.`);
  }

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

  // Exercise the real UI with JUCE's documented low-level bridge shape. The
  // compiled processor is checked separately by CTest on macOS and Windows.
  for (const nativeStandalone of [true, false]) {
    const nativeContext = await browser.newContext({ viewport: { width: 1280, height: 850 }, offline: true });
    await nativeContext.addInitScript((standaloneMode) => {
      const callbacks = {};
      window.nativeCommands = [];
      window.publishNativeEvent = (name, value) => callbacks[name]?.(value);
      try { localStorage.setItem('arrangia-ui-state-v1', JSON.stringify({ sessionName: 'Another instance' })); } catch (_) {}
      window.__JUCE__ = { initialisationData: { arrangiaHost: [{ standalone: standaloneMode }] }, backend: {
        addEventListener(name, callback) { callbacks[name] = callback; },
        emitEvent(name, command) {
          window.nativeCommands.push(command);
          if (command.action === 'request-state') queueMicrotask(() => {
            const state = Arrangia.createInitialState(); state.sessionName = 'Native saved session';
            callbacks['arrangia:host-state']({ state, ack: 0 });
          });
        }
      } };
    }, nativeStandalone);
    const nativePage = await nativeContext.newPage();
    nativePage.on('pageerror', (error) => result.pageErrors.push('Native bridge: ' + error.message));
    await nativePage.goto(pathToFileURL(standalone).href);
    await nativePage.waitForFunction(() => window.Arrangia?.store.getState().sessionName === 'Native saved session');
    assert.equal(await nativePage.locator('[data-action="preview-toggle"]').isDisabled(), !nativeStandalone);
    assert.equal(await nativePage.evaluate(() => Arrangia.preview.getStatus().playing), false);
    if (nativeStandalone) {
      await nativePage.locator('[data-action="preview-toggle"]').click();
      assert.equal(await nativePage.evaluate(() => nativeCommands.at(-1).action), 'preview-play');
    }
    await nativePage.evaluate(() => publishNativeEvent('arrangia:telemetry', { playing: true, bpm: 141, barIndex: 2, step: 4, left: 0.3, right: 0.2 }));
    assert.equal(await nativePage.locator('[data-action="preview-toggle"]').getAttribute('aria-pressed'), 'true');
    assert.equal(await nativePage.evaluate(() => Arrangia.preview.getStatus().playing), false, 'native telemetry must never start browser audio');
    if (!nativeStandalone) {
      assert.equal(await nativePage.locator('#preview-tempo').inputValue(), '141');
      assert.equal(await nativePage.locator('#preview-tempo').evaluate(input => input.readOnly), true);
    }
    await nativePage.evaluate(() => dispatchEvent(new Event('pagehide')));
    assert.equal(await nativePage.evaluate(() => nativeCommands.filter(command => command.action === 'preview-stop').length), 0,
      'hiding or closing the editor must not stop native playback');
    await nativeContext.close();
  }
  checked('Native bridge restores per-instance state, routes standalone Play, follows DAW tempo and keeps browser audio silent.');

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
