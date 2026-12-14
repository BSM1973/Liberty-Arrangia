/*
 * Validated UI state and deterministic pattern previews.
 * This module is not the missing PluginMaker DSP engine. A native engine may
 * connect through Arrangia.connectEngine({ dispatch, subscribe }).
 */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const STORAGE_KEY = 'arrangia-ui-state-v1';
  const clone = value => JSON.parse(JSON.stringify(value));
  const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const modulo = (value, n) => ((value % n) + n) % n;
  const musicianIds = () => A.MUSICIANS.map(item => item.id);
  const stores = new Set();
  let sharedBridge = null;
  let detachSharedBridge = null;

  const number = (value, min, max, integer = false) => {
    if (value === '' || value === null || typeof value === 'boolean' || !Number.isFinite(Number(value))) {
      throw new TypeError('Expected a finite numeric value.');
    }
    const result = Math.max(min, Math.min(max, Number(value)));
    return integer ? Math.round(result) : result;
  };
  const boolean = value => {
    if (value === true || value === 1 || value === 'true') return true;
    if (value === false || value === 0 || value === 'false') return false;
    throw new TypeError('Expected an on/off value.');
  };
  const text = (value, max = 120) => {
    if (typeof value !== 'string') throw new TypeError('Expected text.');
    const result = value.trim().slice(0, max);
    if (!result) throw new TypeError('The value cannot be empty.');
    return result;
  };
  const oneOf = (value, choices, label) => {
    if (!choices.includes(value)) throw new RangeError('Unknown ' + (label || 'value') + ': ' + value);
    return value;
  };
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
  function mergeKnown(base, patch) {
    if (!plain(patch)) throw new TypeError('Expected a state object.');
    const result = clone(base);
    Object.keys(patch).forEach(key => {
      if (['__proto__', 'prototype', 'constructor'].includes(key) || !own(base, key)) return;
      result[key] = plain(base[key]) && plain(patch[key]) ? mergeKnown(base[key], patch[key]) : clone(patch[key]);
    });
    return result;
  }

  /**
   * Parse a chord to pitch classes and MIDI pitches (middle-C register by default).
   * Examples: C, F#m7, Bbmaj9, Dm7b5, G13, A7b9, Csus4, C6/9, G/B.
   * Invalid input throws instead of quietly turning an unknown chord into C.
   */
  A.parseChord = function parseChord(input, octave = 4) {
    const symbol = text(input, 32).replace(/\s+/g, '').replace(/♯/g, '#').replace(/♭/g, 'b');
    const source = symbol.replace(/6\/9(?=\/|$)/, '69');
    const match = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g])([#b]?))?$/.exec(source);
    if (!match) throw new RangeError('Chord not recognised: ' + symbol);
    const pitch = (letter, accidental) => modulo({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter.toUpperCase()] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0), 12);
    const root = pitch(match[1], match[2]);
    let tail = match[3].replace(/Δ/g, 'maj').replace(/ø7?/g, 'm7b5');
    let quality = 'major';
    let seventh = 10;
    let intervals = [0, 4, 7];
    let qualityMatch;
    if ((qualityMatch = /^(mmaj|mM(?=\d)|minmaj)/i.exec(tail))) {
      quality = 'minor-major'; intervals = [0, 3, 7]; seventh = 11; tail = tail.slice(qualityMatch[0].length);
    } else if ((qualityMatch = /^(?:[Mm][Aa][Jj](?:[Oo][Rr])?|M(?=\d|$))/.exec(tail))) {
      seventh = 11; tail = tail.slice(qualityMatch[0].length);
    } else if ((qualityMatch = /^(minor|min|m|-)/.exec(tail))) {
      quality = 'minor'; intervals = [0, 3, 7]; tail = tail.slice(qualityMatch[0].length);
    } else if ((qualityMatch = /^(diminished|dim|°|o)/i.exec(tail))) {
      quality = 'diminished'; intervals = [0, 3, 6]; seventh = 9; tail = tail.slice(qualityMatch[0].length);
    } else if ((qualityMatch = /^(augmented|aug|\+)/i.exec(tail))) {
      quality = 'augmented'; intervals = [0, 4, 8]; tail = tail.slice(qualityMatch[0].length);
    } else if ((qualityMatch = /^(sus2|sus4|sus)/i.exec(tail))) {
      quality = qualityMatch[0].toLowerCase() === 'sus2' ? 'suspended2' : 'suspended4';
      intervals = [0, quality === 'suspended2' ? 2 : 5, 7]; tail = tail.slice(qualityMatch[0].length);
    }
    if (tail.startsWith('69')) {
      intervals.push(9, 14); tail = tail.slice(2);
    } else {
      const extension = /^(13|11|9|7|6)/.exec(tail);
      if (extension) {
        const n = Number(extension[1]);
        if (n === 6) intervals.push(9);
        else intervals.push(seventh);
        if (n >= 9) intervals.push(14);
        if (n >= 11) intervals.push(17);
        if (n >= 13) intervals.push(21);
        tail = tail.slice(extension[0].length);
      }
    }
    while (tail) {
      const modifier = /^(add(?:2|4|9|11|13)|(?:no|omit)[35]|sus[24]|[#b](?:5|9|11|13))/.exec(tail);
      if (!modifier) throw new RangeError('Chord not recognised: ' + symbol);
      const token = modifier[0];
      if (token.startsWith('add')) {
        intervals.push({ 2: 2, 4: 5, 9: 14, 11: 17, 13: 21 }[Number(token.slice(3))]);
      } else if (token.startsWith('no') || token.startsWith('omit')) {
        const degree = Number(token.slice(-1));
        intervals = intervals.filter(interval => degree === 3 ? interval !== 3 && interval !== 4 : ![6, 7, 8].includes(interval));
      } else if (token.startsWith('sus')) {
        intervals = intervals.filter(interval => interval !== 3 && interval !== 4);
        intervals.push(token === 'sus2' ? 2 : 5);
      } else {
        const degree = Number(token.slice(1));
        const natural = { 5: 7, 9: 14, 11: 17, 13: 21 }[degree];
        intervals = intervals.filter(interval => degree === 5 ? ![6, 7, 8].includes(interval) : interval !== natural);
        intervals.push(natural + (token[0] === '#' ? 1 : -1));
      }
      tail = tail.slice(token.length);
    }
    intervals = Array.from(new Set(intervals)).sort((a, b) => a - b);
    const rootName = match[1].toUpperCase() + match[2];
    const bassName = match[4] ? match[4].toUpperCase() + (match[5] || '') : rootName;
    const bass = match[4] ? pitch(match[4], match[5]) : root;
    const midiRoot = (number(octave, -1, 8, true) + 1) * 12 + root;
    const notes = intervals.map(interval => Math.min(127, midiRoot + interval));
    return {
      symbol, root, rootName, bass, bassName, quality, intervals,
      pitchClasses: Array.from(new Set(intervals.map(interval => modulo(root + interval, 12)))),
      midiRoot, midiBass: Math.max(0, midiRoot - 12 - root + bass), notes, midiNotes: notes.slice(),
      slash: Boolean(match[4])
    };
  };

  const numericGroups = {
    chemistry: { energy: [0, 1], interaction: [0, 1], density: [0, 1], humanize: [0, 1], complexity: [0, 1], swing: [0, 1] },
    performance: { groove: [0, 1], dynamics: [0, 1], tightness: [0, 1] },
    master: { volume: [-60, 6], trim: [-24, 12], width: [0, 2], tone: [0, 1], compression: [0, 1], saturation: [0, 1] },
    effects: { reverb: [0, 1], delay: [0, 1], delayTime: [0.01, 2], feedback: [0, 0.95], chorus: [0, 1] }
  };
  const musicianRanges = {
    midiChannel: [1, 16, true], octave: [-3, 3, true], velocity: [0, 2], minNote: [0, 127, true], maxNote: [0, 127, true],
    variation: [0, 127, true], noteDensity: [0, 1], toneAmount: [0, 1], reverb: [0, 1], delay: [0, 1],
    decay: [0.01, 5], level: [0, 1], pan: [-1, 1], attack: [0.001, 2], release: [0.01, 10]
  };

  function validateState(input, base = A.createInitialState(), allowSnapshots = true) {
    if (!plain(input)) throw new TypeError('The session must be an object.');
    if (own(input, 'version') && input.version !== 1) throw new RangeError('This session version is not supported.');
    const state = mergeKnown(base, input);
    state.version = 1;
    state.activeTab = oneOf(state.activeTab, A.TABS, 'tab');
    state.selectedMusician = oneOf(state.selectedMusician, musicianIds(), 'musician');
    state.sessionName = text(state.sessionName, 100);
    state.styleId = oneOf(state.styleId, A.STYLES.map(style => style.id), 'style');
    state.seed = number(state.seed, 0, 2147483647, true);
    state.bpm = number(state.bpm, 20, 300);
    state.transpose = number(state.transpose, -24, 24, true);
    state.meter = oneOf(state.meter, A.METERS, 'time signature');
    state.key = text(state.key, 3);
    if (!/^[A-G](?:#|b)?$/.test(state.key)) throw new RangeError('Invalid musical key.');
    ['bandEnabled', 'voiceLeading', 'sendInternal'].forEach(key => { state[key] = boolean(state[key]); });
    Object.entries(numericGroups).forEach(([group, fields]) => {
      if (!plain(state[group])) throw new TypeError('Invalid ' + group + ' controls.');
      Object.entries(fields).forEach(([key, range]) => { state[group][key] = number(state[group][key], ...range); });
    });
    state.master.limiter = boolean(state.master.limiter);
    if (!Array.isArray(state.bars) || state.bars.length < 1 || state.bars.length > 64) throw new RangeError('A session must contain between 1 and 64 bars.');
    state.bars = state.bars.map((bar, index) => {
      if (!plain(bar)) throw new TypeError('Invalid bar ' + (index + 1) + '.');
      const next = mergeKnown(A.createBar(), bar);
      next.chord = A.parseChord(next.chord).symbol;
      next.section = oneOf(next.section, A.SECTIONS, 'section');
      next.energy = number(next.energy, 0, 1);
      next.family = oneOf(next.family, ['inherit', ...new Set(A.STYLES.map(style => style.genre))], 'musical family');
      musicianIds().forEach(id => { next.musicians[id] = boolean(next.musicians[id]); });
      return next;
    });
    state.selectedBar = number(state.selectedBar, 0, state.bars.length - 1, true);
    if (!plain(state.musicians)) throw new TypeError('Invalid musician controls.');
    A.MUSICIANS.forEach(musician => {
      const item = state.musicians[musician.id];
      if (!plain(item)) throw new TypeError('Invalid musician: ' + musician.id);
      item.tone = oneOf(item.tone, musician.tones, 'instrument tone');
      item.source = oneOf(item.source === 'layer' ? 'both' : item.source === 'external-midi' ? 'external' : item.source, ['internal', 'external', 'both'], 'instrument source');
      item.pattern = oneOf(item.pattern, ['Core', 'Sparse', 'Syncopated', 'Arpeggio', 'Walking', 'Broken chords'], 'rhythmic pattern');
      item.register = oneOf(item.register, ['Natural', 'Low', 'High', 'Wide'], 'register');
      Object.entries(musicianRanges).forEach(([key, range]) => { item[key] = number(item[key], ...range); });
      if (item.minNote > item.maxNote) [item.minNote, item.maxNote] = [item.maxNote, item.minNote];
      ['mute', 'solo', 'freeze'].forEach(key => { item[key] = boolean(item[key]); });
    });
    if (!plain(state.patterns)) throw new TypeError('Invalid pattern data.');
    A.PATTERN_LANES.forEach(lane => {
      const values = state.patterns[lane.id];
      if (!Array.isArray(values) || values.length !== 16) throw new RangeError('Each pattern lane must contain exactly 16 steps.');
      state.patterns[lane.id] = values.map(value => number(value, 0, 127, true));
    });
    state.favoriteStyles = Array.isArray(state.favoriteStyles) ? Array.from(new Set(state.favoriteStyles.filter(id => A.STYLES.some(style => style.id === id)))) : [];
    if (!Array.isArray(state.snapshots)) throw new TypeError('Invalid snapshots.');
    if (state.snapshots.length > 100) throw new RangeError('A maximum of 100 personal snapshots is supported.');
    state.snapshots = allowSnapshots ? state.snapshots.map(snapshot => {
      if (!plain(snapshot) || !plain(snapshot.state)) throw new TypeError('Invalid snapshot.');
      return {
        id: text(snapshot.id, 100), name: text(snapshot.name, 100), createdAt: text(snapshot.createdAt, 64),
        state: validateState({ ...snapshot.state, snapshots: [] }, A.createInitialState(), false)
      };
    }) : [];
    const presetIds = [...A.PRESETS.map(preset => preset.id), ...state.snapshots.map(snapshot => snapshot.id)];
    state.presetId = presetIds.includes(state.presetId) ? state.presetId : 'first-session';
    state.previewPresetId = presetIds.includes(state.previewPresetId) ? state.previewPresetId : state.presetId;
    state.favoritePresets = Array.isArray(state.favoritePresets) ? Array.from(new Set(state.favoritePresets.filter(id => presetIds.includes(id)))) : [];
    return state;
  }

  // Validate a portable session without creating a store or contacting a host.
  A.validateSession = function validateSession(input) {
    if (!plain(input) || input.version !== 1 || !Array.isArray(input.bars)
      || !plain(input.musicians) || !plain(input.patterns)) {
      throw new TypeError('This file is not a complete ARRANGIA session export.');
    }
    return validateState(input);
  };

  function hash(value) {
    let result = 2166136261;
    for (const char of String(value)) { result ^= char.charCodeAt(0); result = Math.imul(result, 16777619); }
    return result >>> 0;
  }
  function randomFrom(seed) {
    let x = seed >>> 0 || 0x9e3779b9;
    return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  }
  // Distinct per-family onsets. Variants, density, complexity and seed shape these.
  const familyRhythms = [
    { kick: [0, 8], snare: [4, 12], closedHat: [2, 6, 10, 14], cymbal: [0, 4, 6, 8, 12, 14], bass: [0, 4, 8, 12], piano: [2, 7, 10, 14], guitar: [4, 12], organ: [0, 8], lead: [6, 8, 10] },
    { kick: [0, 6, 8, 14], snare: [4, 12], closedHat: [0, 3, 4, 7, 8, 11, 12, 15], bass: [0, 3, 4, 7, 8, 11, 12, 15], piano: [0, 6, 8, 14], guitar: [0, 4, 8, 12], organ: [0, 8], lead: [6, 10, 14] },
    { kick: [0, 2, 8, 10], snare: [4, 12], closedHat: [0, 2, 4, 6, 8, 10, 12, 14], cymbal: [0], bass: [0, 2, 4, 6, 8, 10, 12, 14], piano: [0, 8], guitar: [0, 2, 4, 6, 8, 10, 12, 14], organ: [0], lead: [8, 11, 14] },
    { kick: [0, 4, 6, 8, 12], snare: [2, 6, 10, 14], closedHat: [0, 2, 4, 6, 10, 12], openHat: [15], tom: [14, 15], cymbal: [0], bass: [0, 4, 6, 8, 12], piano: [0, 4, 8], guitar: [2, 6, 10, 14], organ: [0, 8], lead: [10, 14] },
    { kick: [0, 3, 6, 8, 11, 14], snare: [4, 12], closedHat: [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14], clap: [12], bass: [0, 3, 6, 8, 11, 14], piano: [3, 7, 11, 15], guitar: [2, 5, 7, 10, 13, 15], organ: [4, 12], lead: [7, 10, 15] },
    { kick: [0, 7, 8], snare: [4, 12], closedHat: [0, 2, 4, 6, 8, 10, 12, 14], bass: [0, 7, 8, 14], piano: [0, 6, 10], guitar: [2, 10], organ: [0, 8], lead: [10, 12] },
    { kick: [0, 6, 8, 14], snare: [3, 6, 10, 12], closedHat: [0, 2, 4, 6, 8, 10, 12, 14], clap: [0, 3, 6, 10, 12], bass: [0, 6, 8, 14], piano: [0, 3, 6, 8, 11, 14], guitar: [0, 3, 6, 10, 12], organ: [0, 8], lead: [3, 6, 11, 14] },
    { kick: [0, 4, 8, 12], snare: [4, 12], closedHat: [2, 6, 10, 14], openHat: [6, 14], clap: [4, 12], bass: [0, 3, 4, 7, 8, 11, 12, 15], piano: [0, 3, 6, 9, 12, 15], guitar: [2, 10], organ: [0, 8], lead: [2, 5, 8, 11, 14] },
    { kick: [0, 7, 10], snare: [4, 12], closedHat: [0, 2, 5, 6, 8, 10, 13, 14], clap: [12], bass: [0, 7, 10, 15], piano: [0, 7, 12], guitar: [3, 11], organ: [0], lead: [10, 13] },
    { kick: [0], cymbal: [0], bass: [0, 8], piano: [0, 6, 11], guitar: [3, 10], organ: [0], lead: [8, 14] }
  ];
  function generatedPatterns(state, onlyMusician = null) {
    const style = A.STYLES.find(item => item.id === state.styleId);
    const result = clone(state.patterns);
    const family = familyRhythms[style.familyIndex];
    A.PATTERN_LANES.forEach(lane => {
      if (!lane.musician || (onlyMusician && lane.musician !== onlyMusician)) return;
      const musician = state.musicians[lane.musician];
      if (musician.freeze) return;
      const random = randomFrom(hash([state.seed, style.id, lane.id, musician.variation, musician.pattern].join(':')));
      let onsets = (family[lane.id] || []).slice();
      if (musician.pattern === 'Sparse') onsets = onsets.filter((_, index) => index % 2 === 0);
      if (musician.pattern === 'Syncopated') onsets = onsets.map(step => modulo(step + (step % 4 === 0 ? 1 : 0), 16));
      if (['Arpeggio', 'Walking', 'Broken chords'].includes(musician.pattern) && lane.musician !== 'drums') {
        onsets = musician.pattern === 'Walking' ? [0, 4, 8, 12] : musician.pattern === 'Arpeggio' ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 3, 6, 8, 11, 14];
      }
      if (style.variant === 1) onsets = onsets.filter((_, index) => index % 3 !== 2);
      if (style.variant === 2 && !['organ', 'cymbal'].includes(lane.id)) onsets.push(15);
      if (style.variant === 3) onsets = onsets.map(step => modulo(step + (lane.musician === 'drums' ? 0 : 1), 16));
      if (style.variant === 4) onsets.push(lane.musician === 'drums' ? 11 : 5);
      const strength = state.chemistry.energy * 0.45 + state.performance.dynamics * 0.25 + 0.3;
      result[lane.id] = Array.from({ length: 16 }, (_, step) => {
        if (musician.noteDensity === 0) return 0;
        const base = onsets.includes(step);
        const extraChance = state.chemistry.complexity * state.chemistry.density * musician.noteDensity * (lane.id === 'organ' ? 0.018 : 0.075);
        const active = base ? random() < Math.min(1, musician.noteDensity + 0.2) : random() < extraChance;
        if (!active) return 0;
        const accent = step % 4 === 0 ? 1 : step % 2 === 0 ? 0.84 : 0.67;
        const laneGain = ['closedHat', 'openHat', 'cymbal'].includes(lane.id) ? 0.67 : 1;
        const expression = 1 + (random() - 0.5) * state.chemistry.humanize * 0.5;
        return number(117 * strength * accent * laneGain * expression, 1, 127, true);
      });
    });
    const chord = A.parseChord(state.bars[state.selectedBar].chord);
    result.harmony = [60 + chord.root, ...Array(15).fill(0)];
    return result;
  }

  function sendEvent(name, detail) {
    if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
      global.dispatchEvent(new global.CustomEvent(name, { detail: clone(detail) }));
    }
  }
  function connectSubscription(bridge, receiver) {
    if (!bridge || typeof bridge.subscribe !== 'function') return null;
    const cleanup = bridge.subscribe(receiver);
    return typeof cleanup === 'function' ? cleanup : null;
  }
  A.connectEngine = function connectEngine(adapter) {
    if (adapter !== null && (!plain(adapter) || typeof adapter.dispatch !== 'function')) {
      throw new TypeError('An engine adapter must expose dispatch(command).');
    }
    if (detachSharedBridge) detachSharedBridge();
    sharedBridge = adapter;
    sendEvent('arrangia:engine-connection', { connected: Boolean(adapter) });
    detachSharedBridge = adapter ? connectSubscription(adapter, update => {
      stores.forEach(store => { if (!store.ownBridge) store.receive(update); });
    }) : null;
    if (adapter) {
      try { adapter.dispatch({ action: 'request-state', payload: null, version: 1, source: 'ui' }); }
      catch (error) { sendEvent('arrangia:error', { message: error.message, source: 'engine' }); }
    }
    return () => { if (sharedBridge === adapter) A.connectEngine(null); };
  };
  // Reports an attached command adapter, not native audio/MIDI compatibility.
  A.isEngineConnected = () => Boolean(sharedBridge) || Array.from(stores).some(store => store.ownBridge);

  A.createStore = function createStore(options = {}) {
    let storage = null;
    try { storage = options.storage === false ? null : options.storage || global.localStorage || null; } catch (_) { /* Private browsing may deny storage access. */ }
    const bridge = options.bridge || null;
    if (bridge && typeof bridge.dispatch !== 'function') throw new TypeError('A bridge must expose dispatch(command).');
    let state = A.createInitialState();
    let lastError = null;
    const listeners = new Set();
    if (storage && typeof storage.getItem === 'function') {
      try { const saved = storage.getItem(STORAGE_KEY); if (saved) state = validateState(JSON.parse(saved)); }
      catch (error) { lastError = error.message; }
    }

    function persist() {
      if (!storage || typeof storage.setItem !== 'function') return;
      try { storage.setItem(STORAGE_KEY, JSON.stringify(state)); }
      catch (error) { lastError = error.message; sendEvent('arrangia:storage-error', { message: error.message }); }
    }
    function command(action, payload = null) {
      const event = { action, payload: payload === undefined ? null : clone(payload), state: clone(state), version: 1, source: 'ui' };
      sendEvent('arrangia:command', event);
      const adapter = bridge || sharedBridge;
      if (adapter) {
        try { adapter.dispatch(clone(event)); }
        catch (error) { lastError = error.message; sendEvent('arrangia:error', { message: error.message, source: 'engine' }); }
      }
      return event;
    }
    function commit(next, meta, notifyEngine = true) {
      const validated = validateState(next);
      state = validated;
      persist();
      listeners.forEach(listener => listener(clone(state), { ...meta }));
      if (notifyEngine) command(meta.action, meta.payload === undefined ? null : meta.payload);
      return clone(state);
    }
    function receive(update) {
      try {
        const incoming = plain(update) && own(update, 'state') ? update.state : update;
        commit(mergeKnown(state, incoming), { action: 'engine-state', payload: null }, false);
      } catch (error) { lastError = error.message; sendEvent('arrangia:error', { message: error.message, source: 'engine-state' }); }
    }
    const record = { receive, ownBridge: Boolean(bridge) };
    stores.add(record);
    const detachOwnBridge = connectSubscription(bridge, receive);

    const api = {
      getState: () => clone(state),
      getLastError: () => lastError,
      isEngineConnected: () => Boolean(bridge || sharedBridge),
      set(path, value) {
        if (typeof path !== 'string' || !/^[A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*$/.test(path)) throw new TypeError('Invalid parameter path.');
        const segments = path.split('.');
        if (segments.some(segment => ['__proto__', 'prototype', 'constructor'].includes(segment))) throw new TypeError('Invalid parameter path.');
        const next = clone(state);
        let target = next;
        for (const segment of segments.slice(0, -1)) {
          if (!own(target, segment) || target[segment] === null || typeof target[segment] !== 'object') throw new RangeError('Unknown parameter: ' + path);
          target = target[segment];
        }
        const key = segments[segments.length - 1];
        if (!own(target, key)) throw new RangeError('Unknown parameter: ' + path);
        target[key] = clone(value);
        const validated = validateState(next);
        const finalValue = segments.reduce((item, segment) => item[segment], validated);
        return commit(validated, { action: 'parameter-change', path, payload: { path, value: finalValue } });
      },
      patch(patch) {
        return commit(mergeKnown(state, patch), { action: 'state-patch', payload: patch });
      },
      subscribe(listener) {
        if (typeof listener !== 'function') throw new TypeError('Expected a subscriber function.');
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      dispatch(action, payload) { return command(text(action, 80), payload); },
      generate({ variation = false, musician = null } = {}) {
        if (musician !== null) oneOf(musician, musicianIds(), 'musician');
        const next = clone(state);
        if (musician && next.musicians[musician].freeze) return clone(state);
        if (variation && !musician) next.seed = (next.seed + 1) % 2147483648;
        if (musician) next.musicians[musician].variation = (next.musicians[musician].variation + 1) % 128;
        next.patterns = generatedPatterns(next, musician);
        return commit(next, { action: 'generate', payload: { variation: Boolean(variation), musician } });
      },
      applyStyle(id) {
        const style = A.STYLES.find(item => item.id === id);
        if (!style) throw new RangeError('Unknown style.');
        const next = clone(state);
        next.styleId = id; next.bpm = style.bpm; next.meter = style.meter;
        next.chemistry.swing = style.swing; next.chemistry.energy = style.energy;
        next.chemistry.density = style.density; next.chemistry.complexity = style.complexity;
        next.performance.groove = style.groove;
        next.patterns = generatedPatterns(next);
        return commit(next, { action: 'style-change', payload: { id, suggestedBpm: style.bpm } });
      },
      loadPreset(id) {
        const snapshot = state.snapshots.find(item => item.id === id);
        if (snapshot) {
          const next = mergeKnown(A.createInitialState(), snapshot.state);
          next.snapshots = clone(state.snapshots); next.favoriteStyles = state.favoriteStyles.slice(); next.favoritePresets = state.favoritePresets.slice();
          next.presetId = id; next.previewPresetId = id; next.sessionName = snapshot.name; next.activeTab = state.activeTab;
          return commit(next, { action: 'preset-load', payload: { id, snapshot: true } });
        }
        const preset = A.PRESETS.find(item => item.id === id);
        if (!preset) throw new RangeError('Unknown session.');
        const next = A.createInitialState();
        const style = A.STYLES.find(item => item.id === preset.styleId);
        next.presetId = id; next.previewPresetId = id; next.sessionName = preset.name;
        next.styleId = style.id; next.bpm = style.bpm; next.meter = style.meter; next.seed = preset.seed;
        next.bars = preset.chords.map(A.createBar);
        next.snapshots = clone(state.snapshots); next.favoriteStyles = state.favoriteStyles.slice(); next.favoritePresets = state.favoritePresets.slice();
        next.activeTab = state.activeTab; next.selectedMusician = state.selectedMusician;
        next.chemistry.energy = preset.energy === undefined ? style.energy : preset.energy;
        next.chemistry.swing = style.swing; next.chemistry.density = style.density; next.chemistry.complexity = style.complexity;
        next.performance.groove = style.groove;
        if (!['first-session', 'init'].includes(id)) next.patterns = generatedPatterns(next);
        return commit(next, { action: 'preset-load', payload: { id, snapshot: false } });
      },
      saveSnapshot(name = state.sessionName) {
        name = text(name, 100);
        if (state.snapshots.length >= 100) throw new RangeError('100 snapshots already saved. Export a session before removing an older snapshot.');
        const next = clone(state);
        const baseId = 'snapshot-' + Date.now().toString(36);
        let id = baseId;
        let suffix = 1;
        while (next.snapshots.some(item => item.id === id)) id = baseId + '-' + suffix++;
        const captured = clone(state);
        captured.snapshots = []; captured.favoritePresets = []; captured.favoriteStyles = [];
        captured.sessionName = name;
        next.snapshots.push({ id, name, createdAt: new Date().toISOString(), state: captured });
        next.presetId = id; next.previewPresetId = id; next.sessionName = name;
        commit(next, { action: 'snapshot-save', payload: { id, name } });
        return clone(next.snapshots[next.snapshots.length - 1]);
      },
      serialize() { return JSON.stringify(state, null, 2); },
      restore(json) {
        const parsed = typeof json === 'string' ? JSON.parse(json) : json;
        const next = A.validateSession(parsed);
        return commit(next, { action: 'session-restore', payload: { sessionName: next.sessionName } });
      },
      reset() {
        const next = A.createInitialState();
        next.snapshots = clone(state.snapshots); next.favoriteStyles = state.favoriteStyles.slice(); next.favoritePresets = state.favoritePresets.slice();
        next.activeTab = state.activeTab;
        return commit(next, { action: 'session-reset', payload: null });
      },
      destroy() {
        if (detachOwnBridge) detachOwnBridge();
        stores.delete(record); listeners.clear();
      }
    };
    if (bridge || sharedBridge) {
      try { (bridge || sharedBridge).dispatch({ action: 'request-state', payload: null, version: 1, source: 'ui' }); }
      catch (error) { lastError = error.message; }
    }
    return api;
  };
  A.STORAGE_KEY = STORAGE_KEY;
})(globalThis);
