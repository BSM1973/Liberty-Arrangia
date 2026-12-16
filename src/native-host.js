/* JUCE's local WebView bridge. No network connection or browser audio is used
 * in a native plugin. The processor remains authoritative when an editor opens. */
(function (global) {
  'use strict';
  const backend = global.__JUCE__ && global.__JUCE__.backend;
  const A = global.Arrangia;
  if (!backend || typeof backend.emitEvent !== 'function' || !A) return;
  const initial = global.__JUCE__.initialisationData || {};
  const config = Array.isArray(initial.arrangiaHost) ? initial.arrangiaHost[0] : initial.arrangiaHost || {};
  if (A.i18n) A.i18n.setLanguage(config.language === 'en' ? 'en' : 'fr');
  const receivers = new Set();
  let scoreKey = null;
  let uiRevision = 0;
  let ready = false;
  let pluginsRequested = false;
  const interfaceRoot = global.document && global.document.getElementById('arrangia');
  if (interfaceRoot) {
    interfaceRoot.inert = true;
    interfaceRoot.setAttribute('aria-busy', 'true');
    interfaceRoot.style.pointerEvents = 'none';
    interfaceRoot.querySelectorAll('button,input,select').forEach(control => { control.disabled = true; });
  }

  function send(command) {
    // Never let the temporary First Session overwrite a restored DAW project
    // while the first asynchronous native response is still in flight.
    if (!ready && command.action !== 'request-state') return false;
    const outgoing = { ...command };
    if (outgoing.state) {
      const key = A.nativeScoreKey(outgoing.state);
      if (key !== scoreKey) {
        outgoing.score = A.compileNativeScore(outgoing.state);
        scoreKey = key;
      }
      outgoing.uiRevision = ++uiRevision;
    }
    backend.emitEvent('arrangia:command', outgoing);
    return true;
  }

  A.nativeHost = {
    standalone: config.standalone === true,
    version: typeof config.version === 'string' ? config.version : '0.5.0',
    send(action, payload = null) { return send({ action, payload, version: 1, source: 'ui' }); },
    exportFile(filename, bytes) {
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 16384) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
      }
      this.send('export-file', { filename, base64: global.btoa(binary) });
    },
    importSession() { this.send('import-session'); }
  };

  global.addEventListener('arrangia:language', event => {
    const language = event.detail?.language;
    if (ready && (language === 'fr' || language === 'en')) A.nativeHost.send('set-language', { language });
  });

  backend.addEventListener('arrangia:host-state', update => {
    if (!update || !update.state) return;
    // An earlier native echo must not undo a more recent slider gesture.
    if (typeof update.ack === 'number' && update.ack < uiRevision) return;
    try {
      const validated = A.validateSession(update.state);
      scoreKey = A.nativeScoreKey(validated);
      ready = true;
      receivers.forEach(receive => receive({ state: validated }));
      if (interfaceRoot) {
        interfaceRoot.inert = false;
        interfaceRoot.removeAttribute('aria-busy');
        interfaceRoot.style.pointerEvents = '';
      }
      if (!pluginsRequested) {
        pluginsRequested = true;
        A.nativeHost.send('host-plugins-refresh');
      }
    } catch (error) { A.notify('Unable to restore the native session: ' + error.message); }
  });
  backend.addEventListener('arrangia:telemetry', values => A.updateTelemetry(values || {}));
  backend.addEventListener('arrangia:plugins', values => A.plugins?.update(values));
  backend.addEventListener('arrangia:host-error', result => A.notify(result.message || 'The native operation could not be completed.'));
  backend.addEventListener('arrangia:file-saved', () => A.notify('File saved.'));
  backend.addEventListener('arrangia:import-session', result => {
    try {
      A.store.restore(result.text);
      A.ui.chordDraft = null;
      A.render();
      A.notify('Session restored.');
    } catch (_) { A.notify('This file is not a valid ARRANGIA session.'); }
  });

  A.connectEngine({
    dispatch: send,
    subscribe(receive) { receivers.add(receive); return () => receivers.delete(receive); }
  });
})(globalThis);
