/* Native instrument hosting is separate from the portable arrangement state.
 * Only the native rack can report that an instrument has actually loaded. */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const t = (key, params) => A.t ? A.t(key, params) : key.replace(/\{(\w+)\}/g, (_, name) => String(params?.[name] ?? '{' + name + '}'));
  const message = value => A.message ? A.message(value) : value;
  const musicians = ['drums', 'bass', 'piano', 'guitar', 'organ', 'lead'];
  const statuses = new Set(['empty', 'loading', 'ready', 'missing', 'error']);
  const commands = new Set(['host-plugins-refresh', 'host-plugins-scan', 'host-plugins-cancel', 'host-plugin-browse',
    'host-plugin-load', 'host-plugin-editor', 'host-plugin-remove', 'host-plugin-bypass']);
  const text = (value, limit = 512) => typeof value === 'string' ? value.slice(0, limit) : '';
  const copy = value => JSON.parse(JSON.stringify(value));
  const emptySlot = () => ({ status: 'empty', name: '', format: '', error: '', errorCode: '', errorDetail: '', inputs: 0, outputs: 0, mainOutputChannels: 0, hasEditor: false, bypassed: false });
  const count = value => Number.isFinite(Number(value)) ? Math.max(0, Math.min(1000000, Math.floor(Number(value)))) : 0;
  const initial = () => ({ received: false, supported: false, formats: [], scanning: false, catalog: [],
    scan: { phase: 'idle', completed: 0, total: 0, currentFile: '', accepted: 0, rejected: 0 },
    searchPaths: [], diagnostics: [], diagnosticsOmitted: 0, architecture: '',
    catalogPersistence: { path: '', loaded: false, saved: false, error: '' },
    error: '', slots: Object.fromEntries(musicians.map(id => [id, emptySlot()])) });

  A.PLUGIN_SOURCES = [
    { value: 'internal', label: 'Local instrument' },
    { value: 'external', label: 'MIDI to DAW' },
    { value: 'both', label: 'Local + MIDI to DAW' }
  ];

  A.createPluginHostController = function createPluginHostController(options = {}) {
    let state = initial();
    const listeners = new Set();
    const available = options.available || (() => typeof A.nativeHost?.send === 'function');
    const send = options.send || ((action, payload) => A.nativeHost.send(action, payload));
    function update(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const next = initial();
      next.received = true;
      next.supported = value.supported === true;
      next.formats = Array.isArray(value.formats) ? [...new Set(value.formats.filter(format =>
        format === 'VST3' || format === 'AudioUnit'))] : [];
      next.scanning = next.supported && value.scanning === true;
      next.error = text(value.error, 2048);
      if (next.supported) {
        const scan = value.scan || {};
        next.scan = { phase: ['idle', 'discovering', 'scanning', 'complete', 'cancelled'].includes(scan.phase) ? scan.phase : 'idle',
          completed: count(scan.completed), total: count(scan.total), currentFile: text(scan.currentFile, 4096),
          accepted: count(scan.accepted), rejected: count(scan.rejected) };
        next.searchPaths = (Array.isArray(value.searchPaths) ? value.searchPaths : []).slice(0, 100).map(path => text(path, 4096)).filter(Boolean);
        next.architecture = text(value.architecture, 64);
        const diagnostics = Array.isArray(value.diagnostics) ? value.diagnostics : [];
        next.diagnostics = diagnostics.slice(-500).filter(item => item && typeof item === 'object').map(item => ({
          code: text(item.code, 64), message: text(item.message, 2048), detail: text(item.detail, 4096),
          path: text(item.path, 4096), name: text(item.name, 512), format: text(item.format, 32) }));
        next.diagnosticsOmitted = Math.max(0, diagnostics.length - next.diagnostics.length);
        const persistence = value.catalogPersistence || {};
        next.catalogPersistence = { path: text(persistence.path, 4096), loaded: persistence.loaded === true,
          saved: persistence.saved === true, error: text(persistence.error, 2048) };
        const seen = new Set();
        next.catalog = (Array.isArray(value.catalog) ? value.catalog : []).filter(item => {
          if (!item || typeof item !== 'object' || !text(item.id, 4096) || !text(item.name) ||
              !next.formats.includes(item.format) || seen.has(item.id)) return false;
          seen.add(item.id); return true;
        }).map(item => ({ id: text(item.id, 4096), name: text(item.name),
          manufacturer: text(item.manufacturer), format: item.format }));
        for (const id of musicians) {
          const slot = value.slots?.[id];
          if (!slot || typeof slot !== 'object') continue;
          next.slots[id] = {
            status: statuses.has(slot.status) ? slot.status : 'error',
            name: text(slot.name), format: text(slot.format, 32), error: text(slot.error, 2048),
            errorCode: text(slot.errorCode, 64), errorDetail: text(slot.errorDetail, 4096),
            inputs: count(slot.inputs), outputs: count(slot.outputs), mainOutputChannels: count(slot.mainOutputChannels),
            hasEditor: slot.hasEditor === true, bypassed: slot.bypassed === true
          };
          if (!statuses.has(slot.status)) next.slots[id].error = 'The native instrument returned an unknown status.';
        }
      }
      // Rack polling may repeat the same snapshot. Preserve focus and slider
      // gestures instead of rebuilding the DOM for identical native data.
      if (JSON.stringify(next) === JSON.stringify(state)) return false;
      state = next;
      listeners.forEach(listener => listener(copy(state)));
      return true;
    }
    function request(action, payload = {}) {
      const fail = message => ({ sent: false, message });
      if (!commands.has(action)) return fail('Unknown plug-in command.');
      if (!available()) return fail('VST3 and Audio Unit instruments require the native ARRANGIA app or plug-in.');
      if (action !== 'host-plugins-refresh' && !state.supported) {
        return fail(state.received ? 'Instrument hosting is unavailable in this native build.' : 'Waiting for the native instrument host.');
      }
      let clean = null;
      if (action.startsWith('host-plugin-')) {
        const id = payload?.musician;
        if (!musicians.includes(id)) return fail('Choose one of the six musicians.');
        clean = { musician: id };
        const slot = state.slots[id];
        if (action === 'host-plugin-load') {
          if (state.scanning) return fail('A plug-in scan is already running.');
          if (!state.catalog.some(item => item.id === payload.pluginId)) return fail('Choose an instrument from the installed plug-in list.');
          if (slot.status === 'loading') return fail('This instrument is still loading.');
          clean.pluginId = payload.pluginId;
        }
        if (action === 'host-plugin-editor' && (slot.status !== 'ready' || !slot.hasEditor)) {
          return fail('This instrument does not have an available editor.');
        }
        if (action === 'host-plugin-remove' && slot.status === 'empty') return fail('This musician already uses the internal instrument.');
        if (action === 'host-plugin-bypass') {
          if (slot.status !== 'ready') return fail('Load an instrument before changing bypass.');
          if (typeof payload.bypassed !== 'boolean') return fail('Invalid bypass value.');
          clean.bypassed = payload.bypassed;
        }
      }
      if (action === 'host-plugins-scan' && state.scanning) return fail('A plug-in scan is already running.');
      if (action === 'host-plugins-cancel' && !state.scanning) return fail('No plug-in scan is running.');
      try {
        if (send(action, clean) === false) return fail('The native host is not ready yet.');
        return { sent: true };
      } catch (error) { return fail(error?.message || 'The native plug-in command could not be sent.'); }
    }
    return {
      getState: () => copy(state),
      getSlot: id => copy(state.slots[id] || emptySlot()),
      isAvailable: () => !!available(), update, request,
      subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
    };
  };

  A.plugins = A.createPluginHostController();
  A.pluginFormatLabel = format => format === 'AudioUnit' ? 'AU' : format;
  A.pluginStatusLabel = slot => t(({ empty: 'Internal', loading: 'Loading', ready: slot.bypassed ? 'Bypassed' : 'Ready',
    missing: 'Missing', error: 'Error' })[slot.status] || 'Unavailable');
  A.pluginOccupied = id => A.plugins.getSlot(id).status !== 'empty';
  A.internalSynthControl = (id, html) => A.pluginOccupied(id)
    ? '<fieldset class="internal-synth-control" disabled title="' + A.escape(t('Internal synth only. Remove the hosted plug-in to use these controls.')) + '">' + html + '</fieldset>'
    : html;
  const normalise = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  A.filterPluginCatalog = function (state, view) {
    const query = normalise(view.query).trim();
    return state.catalog.filter(item => (!query || normalise(item.name + ' ' + item.manufacturer + ' ' + A.pluginFormatLabel(item.format)).includes(query)) &&
      (!view.format || view.format === 'all' || item.format === view.format) &&
      (!view.manufacturer || view.manufacturer === 'all' || item.manufacturer === view.manufacturer))
      .sort((left, right) => left.name.localeCompare(right.name) || left.format.localeCompare(right.format));
  };
  A.pluginDiagnosticReport = function () {
    const state = A.plugins.getState();
    return { product: 'ARRANGIA', version: A.nativeHost?.version || '0.5.0', generatedAt: new Date().toISOString(),
      standalone: A.nativeHost?.standalone === true, nativeAvailable: A.plugins.isAvailable(),
      supported: state.supported, architecture: state.architecture, formats: state.formats,
      catalogSize: state.catalog.length, catalogPersistence: state.catalogPersistence,
      searchPaths: state.searchPaths, scan: state.scan, diagnostics: state.diagnostics,
      diagnosticsOmitted: state.diagnosticsOmitted, error: state.error, slots: state.slots };
  };

  A.renderPluginStrip = function renderPluginStrip(id) {
    const e = A.escape, slot = A.plugins.getSlot(id);
    const musician = A.MUSICIANS.find(item => item.id === id);
    const label = slot.status === 'empty' ? t('Internal instrument') : slot.name || t('Hosted instrument');
    const status = A.pluginStatusLabel(slot);
    return '<div class="musician-plugin-row" data-plugin-slot="' + e(id) + '">' +
      A.button(A.icon('plugin') + '<span>' + e(t(slot.status === 'empty' ? 'Load a plug-in…' : 'Change plug-in…')) + '</span>', {
        action: 'plugin-dialog', value: id, raw: true, className: 'musician-plugin-button',
        attrs: 'aria-label="' + e(t('Choose plug-in for {musician}', { musician: t(musician?.name || id) })) + '"' }) +
      '<span class="musician-plugin-summary plugin-state-' + e(slot.status) + (slot.bypassed ? ' is-bypassed' : '') +
      '" title="' + e(label + ' · ' + status) + '"><i class="plugin-status-dot" aria-hidden="true"></i>' +
      '<span><strong>' + e(label) + '</strong><small>' + e(status + (slot.format ? ' · ' + A.pluginFormatLabel(slot.format) : '')) + '</small></span></span></div>';
  };

  A.renderPluginDialog = function renderPluginDialog(session, view) {
    const e = A.escape, et = (key, params) => e(t(key, params)), button = A.button;
    const state = A.plugins.getState();
    const musician = A.MUSICIANS.find(item => item.id === view.musician) || A.MUSICIANS[0];
    const id = musician.id, name = t(musician.name), slot = state.slots[id], part = session.musicians[id];
    const supported = state.supported && A.plugins.isAvailable();
    const busy = slot.status === 'loading', occupied = slot.status !== 'empty';
    const filtered = A.filterPluginCatalog(state, view), visible = filtered.slice(0, 250);
    const selected = filtered.find(item => item.id === view.selectedId);
    const manufacturers = [...new Set(state.catalog.map(item => item.manufacturer).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const status = A.pluginStatusLabel(slot);
    const availableMessage = !A.plugins.isAvailable()
      ? 'Open the native ARRANGIA app or plug-in to use installed VST3 and Audio Unit instruments. This browser cannot scan, load or open native plug-ins.'
      : !state.received ? 'Waiting for the native instrument host. Refresh to request its current status.'
        : 'Instrument hosting is unavailable in this native build.';
    const disabled = enabled => enabled ? '' : 'disabled';
    const catalog = visible.map(item => `<li><button type="button" class="plugin-catalog-item${item.id === view.selectedId ? ' is-selected' : ''}"
      data-action="plugin-select" data-value="${e(item.id)}" aria-pressed="${item.id === view.selectedId}">
      <span class="plugin-catalog-icon">${A.icon('plugin')}</span><span class="plugin-catalog-description"><strong>${e(item.name)}</strong>
      <small>${e(item.manufacturer || t('Manufacturer not reported'))}</small></span><span class="plugin-format-tag">${e(A.pluginFormatLabel(item.format))}</span></button></li>`).join('');
    const slotName = occupied ? slot.name || t('Hosted instrument') : (A.i18n?.dataLabel(part.tone, 'tones') || part.tone);
    const countLabel = state.scanning ? t('Scanning installed plug-ins…') : supported ? t('{count} instruments', { count: state.catalog.length }) : t('Native catalog unavailable');
    const scan = state.scan, fileName = scan.currentFile.split(/[\\/]/).pop();
    const progress = state.scanning || scan.phase === 'complete' || scan.phase === 'cancelled'
      ? `<div class="plugin-scan-progress" role="status" aria-live="polite"><div><strong>${et(scan.phase === 'discovering' ? 'Finding plug-ins…' : scan.phase === 'cancelled' ? 'Scan cancelled' : state.scanning ? 'Analysing plug-ins…' : 'Scan complete')}</strong>
        <span>${et('{done} / {total} checked · {accepted} accepted · {rejected} refused', { done: scan.completed, total: scan.total, accepted: scan.accepted, rejected: scan.rejected })}</span></div>
        ${state.scanning ? `<progress max="${Math.max(1, scan.total)}"${scan.phase === 'discovering' ? '' : ` value="${Math.min(scan.total, scan.completed)}"`} aria-label="${et('Plug-in scan progress')}"></progress>` : ''}
        ${state.scanning && fileName ? `<small title="${e(scan.currentFile)}">${e(fileName)}</small>` : ''}</div>` : '';
    const diagnosticCount = state.diagnostics.length;
    const diagnostics = view.diagnosticsOpen ? `<section id="plugin-diagnostics" class="plugin-diagnostics" aria-label="${et('Scan details')}">
      <p>${et('ARRANGIA architecture')}: <strong>${e(state.architecture || t('Not reported'))}</strong> · ${state.formats.map(format => e(A.pluginFormatLabel(format))).join(' / ')}</p>
      <p>${et(state.catalogPersistence.loaded || state.catalogPersistence.saved ? 'The instrument catalogue is saved on this computer.' : 'The catalogue is saved after a successful scan.')}</p>
      ${state.catalogPersistence.error ? `<p class="plugin-message is-error">${e(message(state.catalogPersistence.error))}</p>` : ''}
      <h4>${et('Searched locations')}</h4>${state.searchPaths.length ? `<ul>${state.searchPaths.map(path => `<li>${e(path)}</li>`).join('')}</ul>` : `<p>${et('No locations scanned in this session.')}</p>`}
      <h4>${et('Refused plug-ins and scan messages')}</h4>${diagnosticCount ? `<ul class="plugin-diagnostic-items">${state.diagnostics.map(item => `<li><strong>${e(item.name || item.path.split(/[\\/]/).pop() || item.code)}</strong><span>${e(message(item.message || item.code))}</span>${item.detail ? `<span>${e(message(item.detail))}</span>` : ''}${item.path ? `<small>${e(item.path)}</small>` : ''}</li>`).join('')}</ul>` : `<p>${et('No scan errors reported.')}</p>`}
      ${state.diagnosticsOmitted ? `<p>${et('{count} older messages omitted.', { count: state.diagnosticsOmitted })}</p>` : ''}
      ${button(t('Save diagnostic report…'), { action: 'plugin-export-diagnostics', attrs: 'id="plugin-export-diagnostics"' })}</section>` : '';
    const route = part.source === 'external' ? 'MIDI goes to the DAW. The local instrument is silent and stays loaded.' :
      part.source === 'both' ? 'The local instrument plays and MIDI is also sent to the DAW.' : 'The internal synth or loaded plug-in plays this musician.';
    return `<div class="dialog-backdrop"><section class="dialog plugin-dialog" role="dialog" aria-modal="true" aria-labelledby="plugin-dialog-title" aria-describedby="plugin-dialog-description">
      <header class="plugin-dialog-heading"><div><span class="section-kicker">${et('04 / INSTRUMENT HOST')}</span><h2 id="plugin-dialog-title">${et('Load an external instrument')}</h2></div>
        ${button(A.icon('close'), { action: 'close-dialog', raw: true, className: 'icon-button plugin-close', attrs: `id="plugin-close" aria-label="${et('Close plug-in chooser')}"` })}</header>
      <p id="plugin-dialog-description">${et('Your musician’s part, played by your instrument. One plug-in per musician.')}</p>
      <div class="plugin-dialog-body"><div class="plugin-target"><label for="plugin-musician">${et('Musician to replace')}</label><select id="plugin-musician">${A.MUSICIANS.map(item => `<option value="${e(item.id)}"${item.id === id ? ' selected' : ''}>${et(item.name)}</option>`).join('')}</select></div>
      <ol class="plugin-load-steps" aria-label="${et('How to load a plug-in')}"><li>${et('Scan your installed instruments')}</li><li>${et('Select an instrument in the list')}</li><li>${et('Click Load into the musician')}</li></ol>
      <section class="plugin-current plugin-state-${e(slot.status)}${slot.bypassed ? ' is-bypassed' : ''}" aria-label="${et('Current instrument')}">
        <div class="plugin-current-heading"><span class="plugin-slot-icon">${A.icon('plugin')}</span><div class="plugin-current-copy"><span class="micro-label">${et('CURRENT INSTRUMENT')}</span>
        <strong>${e(slotName)}</strong><span class="plugin-current-kind">${e(occupied ? A.pluginFormatLabel(slot.format) || t('Native plug-in') : t('ARRANGIA internal synth'))}</span></div>
        <span class="plugin-state-badge" role="status"><i class="plugin-status-dot" aria-hidden="true"></i>${e(status)}</span></div>
        ${slot.error ? `<p class="plugin-message is-error" role="alert">${e(message(slot.error))}</p>` : ''}
        ${slot.errorDetail ? `<p class="plugin-message is-error">${e(message(slot.errorDetail))}</p>` : ''}
        ${slot.status === 'missing' ? `<p class="plugin-message">${et('The saved instrument is not available on this computer. Install it and scan again, choose a replacement, or return to the internal instrument.')}</p>` : ''}
        ${slot.bypassed && slot.status === 'ready' ? `<p class="plugin-message">${et('The hosted instrument is silent while bypassed. MIDI sent to the DAW remains independent.')}</p>` : ''}
        <div class="plugin-current-actions">${button(t('Open editor'), { action: 'plugin-editor', value: id, attrs: 'id="plugin-editor" ' + disabled(supported && slot.status === 'ready' && slot.hasEditor) })}
        ${button(t(slot.bypassed ? 'Enable plug-in' : 'Bypass plug-in'), { action: 'plugin-bypass', value: id, attrs: `id="plugin-bypass" aria-pressed="${slot.bypassed}" ` + disabled(supported && slot.status === 'ready') })}
        ${button(t('Use internal instrument'), { action: 'plugin-remove', value: id, attrs: 'id="plugin-remove" ' + disabled(supported && occupied) })}</div>
        <div class="plugin-route">${A.select('musicians.' + id + '.source', A.i18n ? A.i18n.options(A.PLUGIN_SOURCES, 'sources') : A.PLUGIN_SOURCES, part.source,
          { label: t('Output route'), attrs: `data-plugin-route="${e(id)}"` })}<p>${et(route)}</p></div></section>
      ${!supported ? `<div class="plugin-message plugin-unavailable" role="status"><strong>${et('Native hosting required')}</strong><p>${et(availableMessage)}</p></div>` : ''}
      ${state.error ? `<p class="plugin-message is-error" role="alert">${e(message(state.error))}</p>` : ''}
      <section class="plugin-library" aria-label="${et('Installed plug-in instruments')}"><div class="plugin-library-heading"><h3>${et('INSTALLED INSTRUMENTS')}</h3><span role="status">${e(countLabel)}</span></div>
      <div class="plugin-library-actions">${button(t('Scan plug-ins'), { action: 'plugin-scan', className: state.catalog.length ? '' : 'primary', attrs: 'id="plugin-scan" ' + disabled(supported && !state.scanning) })}
        ${button(t('Choose a file or folder…'), { action: 'plugin-browse', value: id, attrs: 'id="plugin-browse" ' + disabled(supported && !busy && !state.scanning) })}
        ${state.scanning ? button(t('Cancel scan'), { action: 'plugin-cancel-scan', title: t('Cancellation takes effect after the current plug-in finishes.'), attrs: 'id="plugin-cancel-scan"' }) : ''}
        ${button(A.icon('refresh'), { action: 'plugin-refresh', raw: true, className: 'icon-button', attrs: `id="plugin-refresh" aria-label="${et('Refresh native plug-in status')}" ` + disabled(A.plugins.isAvailable()) })}</div>
      ${progress}<div class="plugin-library-tools"><input type="search" id="plugin-search" placeholder="${et('Search name or manufacturer…')}" aria-label="${et('Search installed instruments')}" value="${e(view.query || '')}" ${disabled(supported)}>
        <select id="plugin-manufacturer" aria-label="${et('Plug-in manufacturer')}" ${disabled(supported)}><option value="all">${et('All manufacturers')}</option>${manufacturers.map(value => `<option value="${e(value)}"${view.manufacturer === value ? ' selected' : ''}>${e(value)}</option>`).join('')}</select>
        <select id="plugin-format" aria-label="${et('Plug-in format')}" ${disabled(supported)}><option value="all">${et('All formats')}</option>${state.formats.map(format => `<option value="${e(format)}"${view.format === format ? ' selected' : ''}>${e(A.pluginFormatLabel(format))}</option>`).join('')}</select></div>
      <ul class="plugin-catalog-list" aria-label="${et('Installed instruments')}" aria-busy="${state.scanning}">${catalog || `<li class="plugin-catalog-empty">${et(state.scanning ? 'Scanning… Instruments appear here as they are found.' : !supported ? 'The installed instrument list is available in native ARRANGIA.' : state.catalog.length ? 'No matching instruments. Try another name, manufacturer or format.' : 'Start with Scan plug-ins. You can also choose a VST3 file, an AU component or a folder.')}</li>`}</ul>
      ${filtered.length > visible.length ? `<p class="plugin-catalog-count">${et('Showing the first 250 matches. Refine the search to find another instrument.')}</p>` : ''}
      ${supported ? `<div class="plugin-diagnostics-toggle">${button(t('Scan details ({count})', { count: diagnosticCount }), { action: 'plugin-toggle-diagnostics', attrs: `id="plugin-toggle-diagnostics" aria-expanded="${!!view.diagnosticsOpen}" aria-controls="plugin-diagnostics"` })}</div>${diagnostics}` : ''}</section></div>
      <footer class="plugin-dialog-footer"><div><p class="plugin-selection">${selected ? `<strong>${e(selected.name)}</strong><span>${e(selected.manufacturer + ' · ' + A.pluginFormatLabel(selected.format))}</span>` : `<span>${et('Select an installed instrument to load it.')}</span>`}</p>
        <p class="plugin-session-note">${et('Loading selects Local instrument. Plug-in states are saved in your DAW project or standalone Options → Save current state…, not in arrangement snapshots or JSON exports.')}</p></div>
        ${button(busy ? t('Loading…') : t('Load into {musician}', { musician: name }), { action: 'plugin-load', value: id, className: 'primary', attrs: 'id="plugin-load" ' + disabled(supported && !!selected && !busy && !state.scanning) })}</footer></section></div>`;
  };
})(globalThis);
