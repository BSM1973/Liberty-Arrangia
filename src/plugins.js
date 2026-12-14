/* Native instrument hosting is separate from the portable arrangement state.
 * Only the native rack can report that an instrument has actually loaded. */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const musicians = ['drums', 'bass', 'piano', 'guitar', 'organ', 'lead'];
  const statuses = new Set(['empty', 'loading', 'ready', 'missing', 'error']);
  const commands = new Set(['host-plugins-refresh', 'host-plugins-scan', 'host-plugin-browse',
    'host-plugin-load', 'host-plugin-editor', 'host-plugin-remove', 'host-plugin-bypass']);
  const text = (value, limit = 512) => typeof value === 'string' ? value.slice(0, limit) : '';
  const copy = value => JSON.parse(JSON.stringify(value));
  const emptySlot = () => ({ status: 'empty', name: '', format: '', error: '', hasEditor: false, bypassed: false });
  const initial = () => ({ received: false, supported: false, formats: [], scanning: false, catalog: [],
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
  A.pluginStatusLabel = slot => ({ empty: 'Internal', loading: 'Loading', ready: slot.bypassed ? 'Bypassed' : 'Ready',
    missing: 'Missing', error: 'Error' })[slot.status] || 'Unavailable';
  A.pluginOccupied = id => A.plugins.getSlot(id).status !== 'empty';
  A.internalSynthControl = (id, html) => A.pluginOccupied(id)
    ? '<fieldset class="internal-synth-control" disabled title="Internal synth only. Remove the hosted plug-in to use these controls.">' + html + '</fieldset>'
    : html;

  A.renderPluginStrip = function renderPluginStrip(id) {
    const e = A.escape, slot = A.plugins.getSlot(id);
    const musician = A.MUSICIANS.find(item => item.id === id);
    const label = slot.status === 'empty' ? 'Internal instrument' : slot.name || 'Hosted instrument';
    const status = A.pluginStatusLabel(slot);
    return '<div class="musician-plugin-row" data-plugin-slot="' + e(id) + '">' +
      A.button(A.icon('plugin') + '<span>Plugin…</span>', { action: 'plugin-dialog', value: id,
        raw: true, className: 'musician-plugin-button', attrs: 'aria-label="Choose plug-in for ' + e(musician?.name || id) + '"' }) +
      '<span class="musician-plugin-summary plugin-state-' + e(slot.status) + (slot.bypassed ? ' is-bypassed' : '') +
      '" title="' + e(label + ' · ' + status) + '"><i class="plugin-status-dot" aria-hidden="true"></i>' +
      '<span><strong>' + e(label) + '</strong><small>' + e(status + (slot.format ? ' · ' + A.pluginFormatLabel(slot.format) : '')) + '</small></span></span></div>';
  };

  A.renderPluginDialog = function renderPluginDialog(session, view) {
    const e = A.escape, button = A.button;
    const state = A.plugins.getState(), id = view.musician;
    const musician = A.MUSICIANS.find(item => item.id === id) || A.MUSICIANS[0];
    const slot = state.slots[musician.id], part = session.musicians[musician.id];
    const supported = state.supported && A.plugins.isAvailable();
    const busy = slot.status === 'loading', occupied = slot.status !== 'empty';
    const selected = state.catalog.find(item => item.id === view.selectedId);
    const query = String(view.query || '').trim().toLowerCase();
    const filtered = state.catalog.filter(item => (!query || (item.name + ' ' + item.manufacturer + ' ' + A.pluginFormatLabel(item.format)).toLowerCase().includes(query)) &&
      (!view.format || view.format === 'all' || item.format === view.format));
    const visible = filtered.slice(0, 250);
    const status = A.pluginStatusLabel(slot);
    const availableMessage = !A.plugins.isAvailable()
      ? 'Open the native ARRANGIA app or plug-in to use installed VST3 and Audio Unit instruments. This browser cannot scan, load or open native plug-ins.'
      : !state.received ? 'Waiting for the native instrument host. Refresh to request its current status.'
        : 'Instrument hosting is unavailable in this native build.';
    const disabled = enabled => enabled ? '' : 'disabled';
    const catalog = visible.map(item => '<li><button type="button" class="plugin-catalog-item' +
      (item.id === view.selectedId ? ' is-selected' : '') + '" data-action="plugin-select" data-value="' + e(item.id) +
      '" aria-pressed="' + (item.id === view.selectedId) + '"><span class="plugin-catalog-icon">' + A.icon('plugin') +
      '</span><span class="plugin-catalog-description"><strong>' + e(item.name) + '</strong><small>' +
      e(item.manufacturer || 'Manufacturer not reported') + '</small></span><span class="plugin-format-tag">' +
      e(A.pluginFormatLabel(item.format)) + '</span></button></li>').join('');
    const slotName = occupied ? slot.name || 'Hosted instrument' : part.tone;
    return '<div class="dialog-backdrop"><section class="dialog plugin-dialog" role="dialog" aria-modal="true" aria-labelledby="plugin-dialog-title" aria-describedby="plugin-dialog-description">' +
      '<header class="plugin-dialog-heading"><div><span class="section-kicker">04 / INSTRUMENT HOST</span><h2 id="plugin-dialog-title">' +
      e(musician.name) + ' · Plug-in instrument</h2></div>' + button(A.icon('close'), { action: 'close-dialog', raw: true,
        className: 'icon-button plugin-close', attrs: 'id="plugin-close" aria-label="Close plug-in chooser"' }) + '</header>' +
      '<p id="plugin-dialog-description">Your musician’s part, played by your instrument. One plug-in per musician.</p>' +
      '<div class="plugin-dialog-body"><section class="plugin-current plugin-state-' + e(slot.status) + (slot.bypassed ? ' is-bypassed' : '') + '" aria-label="Current instrument">' +
      '<div class="plugin-current-heading"><span class="plugin-slot-icon">' + A.icon('plugin') + '</span><div class="plugin-current-copy"><span class="micro-label">CURRENT INSTRUMENT</span>' +
      '<strong>' + e(slotName) + '</strong><span class="plugin-current-kind">' + e(occupied ? A.pluginFormatLabel(slot.format) || 'Native plug-in' : 'ARRANGIA internal synth') + '</span></div>' +
      '<span class="plugin-state-badge" role="status"><i class="plugin-status-dot" aria-hidden="true"></i>' + e(status) + '</span></div>' +
      (slot.error ? '<p class="plugin-message is-error" role="alert">' + e(slot.error) + '</p>' : '') +
      (slot.status === 'missing' ? '<p class="plugin-message">The saved instrument is not available on this computer. Install it and scan again, choose a replacement, or return to the internal instrument.</p>' : '') +
      (slot.bypassed && slot.status === 'ready' ? '<p class="plugin-message">The hosted instrument is silent while bypassed. MIDI sent to the DAW remains independent.</p>' : '') +
      '<div class="plugin-current-actions">' + button('Open editor', { action: 'plugin-editor', value: id,
        attrs: 'id="plugin-editor" ' + disabled(supported && slot.status === 'ready' && slot.hasEditor) }) +
      button(slot.bypassed ? 'Enable plug-in' : 'Bypass plug-in', { action: 'plugin-bypass', value: id,
        attrs: 'id="plugin-bypass" aria-pressed="' + slot.bypassed + '" ' + disabled(supported && slot.status === 'ready') }) +
      button('Use internal instrument', { action: 'plugin-remove', value: id,
        attrs: 'id="plugin-remove" ' + disabled(supported && occupied) }) + '</div>' +
      '<div class="plugin-route">' + A.select('musicians.' + id + '.source', A.PLUGIN_SOURCES, part.source,
        { label: 'Output route', attrs: 'data-plugin-route="' + e(id) + '"' }) +
      '<p>' + (part.source === 'external' ? 'MIDI goes to the DAW. The local instrument is silent and stays loaded.' :
        part.source === 'both' ? 'The local instrument plays and MIDI is also sent to the DAW.' : 'The internal synth or loaded plug-in plays this musician.') + '</p></div></section>' +
      (!supported ? '<div class="plugin-message plugin-unavailable" role="status"><strong>Native hosting required</strong><p>' + e(availableMessage) + '</p></div>' : '') +
      (state.error ? '<p class="plugin-message is-error" role="alert">' + e(state.error) + '</p>' : '') +
      '<section class="plugin-library" aria-label="Installed plug-in instruments"><div class="plugin-library-heading"><h3>INSTALLED INSTRUMENTS</h3>' +
      '<span role="status">' + (state.scanning ? 'Scanning installed plug-ins…' : supported ? state.catalog.length + ' instruments' : 'Native catalog unavailable') + '</span></div>' +
      '<div class="plugin-library-tools"><input type="search" id="plugin-search" placeholder="Search name or manufacturer…" aria-label="Search installed instruments" value="' + e(view.query || '') + '" ' + disabled(supported) + '>' +
      '<select id="plugin-format" aria-label="Plug-in format" ' + disabled(supported) + '><option value="all">All formats</option>' + state.formats.map(format =>
        '<option value="' + e(format) + '"' + (view.format === format ? ' selected' : '') + '>' + e(A.pluginFormatLabel(format)) + '</option>').join('') + '</select>' +
      button('Scan installed', { action: 'plugin-scan', attrs: 'id="plugin-scan" ' + disabled(supported && !state.scanning) }) +
      button('Browse…', { action: 'plugin-browse', value: id, attrs: 'id="plugin-browse" ' + disabled(supported && !busy && !state.scanning) }) +
      button(A.icon('refresh'), { action: 'plugin-refresh', raw: true, className: 'icon-button',
        attrs: 'id="plugin-refresh" aria-label="Refresh native plug-in status" ' + disabled(A.plugins.isAvailable()) }) + '</div>' +
      '<ul class="plugin-catalog-list" aria-label="Installed instruments" aria-busy="' + state.scanning + '">' +
      (catalog || '<li class="plugin-catalog-empty">' + (state.scanning ? 'Scanning… Instruments appear here when the native scan completes.' :
        !supported ? 'The installed instrument list is available in native ARRANGIA.' : state.catalog.length ? 'No matching instruments. Try another name or format.' :
          'No instruments in the catalog yet. Scan installed plug-ins or browse to a VST3 instrument.') + '</li>') + '</ul>' +
      (filtered.length > visible.length ? '<p class="plugin-catalog-count">Showing the first 250 matches. Refine the search to find another instrument.</p>' : '') +
      '</section></div><footer class="plugin-dialog-footer"><div><p class="plugin-selection">' +
      (selected ? '<strong>' + e(selected.name) + '</strong><span>' + e(selected.manufacturer + ' · ' + A.pluginFormatLabel(selected.format)) + '</span>' : '<span>Select an installed instrument to load it.</span>') + '</p>' +
      '<p class="plugin-session-note">Loading selects Local instrument. Plug-in states are saved in your DAW project or standalone Options → Save current state…, not in arrangement snapshots or JSON exports.</p></div>' +
      button(busy ? 'Loading…' : occupied ? 'Replace instrument' : 'Load instrument', { action: 'plugin-load', value: id,
        className: 'primary', attrs: 'id="plugin-load" ' + disabled(supported && !!selected && !busy && !state.scanning) }) + '</footer></section></div>';
  };
})(globalThis);
