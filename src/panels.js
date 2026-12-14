(function (global) {
  'use strict';

  const A = global.Arrangia = global.Arrangia || {};
  const sources = A.PLUGIN_SOURCES;
  const patterns = ['Core', 'Sparse', 'Syncopated', 'Arpeggio', 'Walking', 'Broken chords'];
  const registers = ['Natural', 'Low', 'High', 'Wide'];

  function heading(title, description, actions) {
    return '<header class="panel-heading"><div class="heading-copy"><h2>' +
      A.escape(title) + '</h2><p>' + A.escape(description) + '</p></div>' +
      (actions || '') + '</header>';
  }

  function selected(state) {
    const id = state.musicians[state.selectedMusician] ? state.selectedMusician : 'piano';
    const definition = A.MUSICIANS.find(function (item) { return item.id === id; }) || A.MUSICIANS[0];
    return { id: id, definition: definition, musician: state.musicians[id], path: 'musicians.' + id + '.' };
  }

  function dot(active) {
    return '<span class="panel-state-dot' + (active ? ' is-active' : '') + '" aria-hidden="true"></span>';
  }

  function stateButton(label, path, active, className) {
    return A.button(dot(active) + '<span>' + A.escape(label) + '</span>', {
      action: 'toggle', value: path, raw: true,
      className: 'panel-state-button ' + (active ? 'is-on ' : '') + (className || ''),
      attrs: 'aria-pressed="' + Boolean(active) + '"'
    });
  }

  function bandField(content, extra) {
    return '<div class="band-field' + (extra ? ' ' + extra : '') + '">' + content + '</div>';
  }

  function mixerControl(content, extra) {
    return '<div class="mixer-control' + (extra ? ' ' + extra : '') + '">' + content + '</div>';
  }

  A.renderBand = function (state) {
    const current = selected(state);
    const m = current.musician;
    const p = current.path;
    const lane = A.PATTERN_LANES.find(function (item) { return item.musician === current.id; });
    const values = lane && state.patterns[lane.id] ? state.patterns[lane.id] : Array(16).fill(0);
    const tabs = A.MUSICIANS.map(function (item) {
      return A.button(item.name, {
        action: 'select-musician', value: item.id,
        className: 'band-musician-tab' + (item.id === current.id ? ' is-selected' : ''),
        attrs: 'aria-pressed="' + (item.id === current.id) + '"'
      });
    }).join('');

    const controls = [
      bandField(A.internalSynthControl(current.id, A.select(p + 'tone', current.definition.tones, m.tone, { label: 'Internal instrument tone' }))),
      bandField(A.select(p + 'pattern', patterns, m.pattern, { label: 'Rhythmic pattern' })),
      bandField(A.number(p + 'variation', m.variation, { label: 'Variation', min: 0, max: 127 })),
      bandField(A.select(p + 'register', registers, m.register, { label: 'Register' })),

      bandField(A.select(p + 'source', sources, m.source, { label: 'Output route' })),
      bandField(A.number(p + 'midiChannel', m.midiChannel, { label: 'DAW MIDI channel', min: 1, max: 16 })),
      bandField(A.number(p + 'octave', m.octave, { label: 'MIDI output octave', min: -3, max: 3 })),
      bandField(A.range(p + 'velocity', 'MIDI velocity', m.velocity, { max: 2 })),

      bandField('<span class="band-midi-status">' + dot(m.source !== 'internal') + 'MIDI lanes</span>' +
        A.button('Reset MIDI notes', { action: 'reset-midi', value: current.id, className: 'band-midi-reset' }), 'band-midi-lanes'),
      bandField(A.number(p + 'minNote', m.minNote, { label: 'Lowest MIDI note', min: 0, max: 127 })),
      bandField(A.number(p + 'maxNote', m.maxNote, { label: 'Highest MIDI note', min: 0, max: 127 })),
      bandField(A.range(p + 'noteDensity', 'Note density', m.noteDensity)),

      bandField(A.internalSynthControl(current.id, A.range(p + 'toneAmount', 'Tone', m.toneAmount))),
      bandField(A.range(p + 'reverb', 'Reverb send', m.reverb)),
      bandField(A.range(p + 'delay', 'Delay send', m.delay)),
      bandField(A.internalSynthControl(current.id, A.range(p + 'decay', 'Decay', m.decay, { min: 0.05, max: 4, skew: 0.235, format: 'decay' }))),

      bandField(A.internalSynthControl(current.id, A.range(p + 'attack', 'Attack', m.attack, { min: 0.001, max: 2, step: 0.001, format: 'seconds' }))),
      bandField(A.internalSynthControl(current.id, A.range(p + 'release', 'Release', m.release, { min: 0.02, max: 4, format: 'seconds' }))),
      bandField(A.range(p + 'level', 'Level', m.level, { format: 'level' })),
      bandField(A.range(p + 'pan', 'Pan', m.pan, { min: -1, max: 1, format: 'pan' }))
    ].join('');

    return '<section class="panel main-panel band-panel" aria-label="Virtual Band sound and pattern">' +
      heading('04 / VIRTUAL BAND / SOUND & PATTERN', 'Every control shapes the instrument or its generated part.',
        A.button(A.icon('refresh') + '<span>Regenerate ' + A.escape(current.definition.name) + '</span>', {
          action: 'regenerate', value: current.id, className: 'primary band-regenerate', raw: true
        })) +
      '<div class="band-musician-tabs" role="group" aria-label="Selected musician">' + tabs + '</div>' +
      '<div class="band-editor-scroll" data-scroll="band-editor" tabindex="0" aria-label="Instrument sound and MIDI controls"><div class="band-plugin-summary">' +
      A.renderPluginStrip(current.id) + (A.pluginOccupied(current.id) ? '<p>Open the plug-in editor to shape its sound. Dimmed controls belong to the internal synth.</p>' : '') +
      '</div><div class="band-controls-grid">' + controls + '</div></div>' +
      '<div class="band-pattern-overview"><h3>PATTERN AT A GLANCE / FIRST 16 STEPS</h3>' +
        '<div class="band-pattern-row"><span class="band-pattern-label">' + A.escape(current.definition.name) + '</span>' +
        '<div class="band-pattern-steps" aria-label="First sixteen generated steps">' +
          Array.from({ length: 16 }, function (_, index) {
            return '<span class="band-pattern-step' + (Number(values[index]) > 0 ? ' is-active' : '') + '" title="Step ' + (index + 1) + ': ' + (Number(values[index]) || 0) + '"></span>';
          }).join('') + '</div></div></div>' +
      '<footer class="band-panel-footer"><p>' + dot(true) + '<span>Local = internal synth or hosted plug-in. MIDI = DAW output. Octave, velocity and note range affect plug-in and outgoing MIDI. Register shapes the part. Generate applies pattern choices.</span></p>' +
        A.button('<span>Edit steps</span>' + A.icon('arrowRight'), { action: 'tab', value: 'performance', className: 'band-edit-steps', raw: true }) + '</footer></section>';
  };

  A.renderPerformance = function (state) {
    const macros = [
      A.range('performance.groove', 'Groove', state.performance.groove),
      A.range('performance.dynamics', 'Dynamics', state.performance.dynamics),
      A.range('performance.tightness', 'Tightness', state.performance.tightness),
      A.range('chemistry.complexity', 'Complexity', state.chemistry.complexity)
    ].join('');

    const lanes = A.PATTERN_LANES.map(function (lane) {
      const values = state.patterns[lane.id] || [];
      return '<div class="performance-lane"><span class="performance-lane-label" title="' + A.escape(lane.label) + '">' + A.escape(lane.label) + '</span>' +
        '<div class="performance-steps" role="group" aria-label="' + A.escape(lane.label) + ' pattern">' +
        Array.from({ length: 16 }, function (_, index) {
          const value = Math.max(0, Math.min(127, Number(values[index]) || 0));
          return '<button type="button" class="performance-step' + (value > 0 ? ' is-active' : '') +
            '" data-action="step" data-value="' + A.escape(lane.id) + ':' + index +
            '" data-step-lane="' + A.escape(lane.id) + '" data-step-index="' + index +
            '" aria-pressed="' + (value > 0) + '" aria-label="' + A.escape(lane.label) + ', step ' + (index + 1) + ', value ' + value +
            '" title="' + A.escape(lane.label) + ' · Step ' + (index + 1) + ' · ' + value +
            '"><span class="performance-step-fill" style="height:' + (value / 127 * 100).toFixed(2) + '%" aria-hidden="true"></span></button>';
        }).join('') + '</div></div>';
    }).join('');

    return '<section class="panel main-panel performance-panel" aria-label="Performance Lab">' +
      heading('05 / PERFORMANCE LAB', 'Edit the real pattern, not a visual simulation.',
        stateButton('Voice leading', 'voiceLeading', state.voiceLeading, 'performance-voice-leading')) +
      '<div class="performance-macros">' + macros + '</div>' +
      '<div class="performance-grid" data-scroll="performance-grid" tabindex="0" aria-label="Musician step patterns">' + lanes + '</div>' +
      '<p class="performance-footnote">Step height sets velocity. Pitched parts follow each bar’s chord; choose arpeggios in Band, then Generate. The harmony lane is a reference: edit chords in Song Architect. Play runs the arrangement.</p>' +
      '</section>';
  };

  A.renderMixer = function (state) {
    const current = selected(state);
    const m = current.musician;
    const p = current.path;
    const master = [
      mixerControl(A.range('master.volume', 'Master volume', state.master.volume, { min: -60, max: 6, skew: 3.214, step: 0.1, format: 'db' })),
      mixerControl(A.range('master.trim', 'Output trim', state.master.trim, { min: -24, max: 12, skew: 0.55, step: 0.1, format: 'db' })),
      mixerControl(A.range('master.width', 'Stereo width', state.master.width, { max: 1.5 })),
      mixerControl(A.range('master.tone', 'Master tone', state.master.tone, { skew: 1.34 })),
      mixerControl(A.range('master.compression', 'Bus compression', state.master.compression)),
      mixerControl(A.range('master.saturation', 'Bus saturation', state.master.saturation)),
      stateButton('Limiter', 'master.limiter', state.master.limiter, 'mixer-limiter')
    ].join('');
    const effects = [
      mixerControl(A.range('effects.reverb', 'Reverb return', state.effects.reverb, { max: 0.6 })),
      mixerControl(A.range('effects.delay', 'Delay return', state.effects.delay, { max: 0.5 })),
      mixerControl(A.range('effects.delayTime', 'Delay time', state.effects.delayTime, { min: 0.03, max: 0.65, step: 0.001, format: 'seconds' })),
      mixerControl(A.range('effects.feedback', 'Delay feedback', state.effects.feedback, { max: 0.55 })),
      mixerControl(A.range('effects.chorus', 'Chorus', state.effects.chorus, { max: 0.4 }))
    ].join('');
    const musician = [
      '<div class="mixer-plugin-summary">' + A.renderPluginStrip(current.id) + '</div>',
      mixerControl(A.internalSynthControl(current.id, A.select(p + 'tone', current.definition.tones, m.tone, { label: current.definition.name + ' · internal tone' })), 'mixer-selected-field'),
      mixerControl(A.select(p + 'source', sources, m.source, { label: 'Output route' }), 'mixer-selected-field'),
      mixerControl(A.number(p + 'midiChannel', m.midiChannel, { label: 'DAW MIDI channel', min: 1, max: 16 }), 'mixer-selected-field'),
      mixerControl(A.number(p + 'octave', m.octave, { label: 'MIDI output octave', min: -3, max: 3 }), 'mixer-selected-field'),
      mixerControl(A.range(p + 'velocity', 'MIDI velocity', m.velocity, { max: 2 })),
      mixerControl(A.range(p + 'level', 'Level', m.level, { format: 'level' })),
      mixerControl(A.range(p + 'pan', 'Pan', m.pan, { min: -1, max: 1, format: 'pan' })),
      mixerControl(A.internalSynthControl(current.id, A.range(p + 'toneAmount', 'Tone', m.toneAmount))),
      mixerControl(A.range(p + 'reverb', 'Reverb send', m.reverb)),
      mixerControl(A.range(p + 'delay', 'Delay send', m.delay))
    ].join('');

    return '<section class="panel main-panel mixer-panel" aria-label="Studio Bridge mixer">' +
      heading('07 / STUDIO BRIDGE / MIXER', 'The six musician channels remain available below. Sends feed shared stereo effects.') +
      '<div class="mixer-columns" data-scroll="mixer-columns">' +
        '<section class="mixer-column mixer-master" data-scroll="mixer-master" tabindex="0" aria-label="Master bus"><h3 class="panel-section-title">MASTER BUS</h3>' + master + '</section>' +
        '<section class="mixer-column mixer-effects" data-scroll="mixer-effects" tabindex="0" aria-label="Space and motion"><h3 class="panel-section-title">SPACE &amp; MOTION</h3>' + effects + '</section>' +
        '<section class="mixer-column mixer-selected" data-scroll="mixer-selected" tabindex="0" aria-label="Selected musician"><h3 class="panel-section-title">SELECTED MUSICIAN</h3>' + musician + '</section>' +
      '</div></section>';
  };

  A.renderSettings = function (state) {
    const routing = A.MUSICIANS.map(function (definition) {
      const musician = state.musicians[definition.id];
      const path = 'musicians.' + definition.id + '.';
      return '<div class="settings-routing-row"><span class="settings-routing-name">' + A.escape(definition.name) + '</span>' +
        A.select(path + 'source', sources, musician.source, { label: definition.name + ' source' }) +
        A.number(path + 'midiChannel', musician.midiChannel, { label: 'DAW channel', min: 1, max: 16 }) + '</div>';
    }).join('');

    return '<section class="panel main-panel settings-panel" aria-label="Musical engine settings">' +
      heading('08 / SETTINGS / MUSICAL ENGINE', 'A self-contained, deterministic virtual ensemble. No online generation.') +
      '<div class="settings-layout" data-scroll="settings-layout"><section class="settings-arrangement" aria-label="Arrangement settings">' +
        '<h3 class="panel-section-title">ARRANGEMENT</h3>' +
        '<div class="settings-seed">' + A.number('seed', state.seed, { label: 'Arrangement seed', min: 0, max: 2147483647 }) + '</div>' +
        '<div class="settings-transpose">' + A.range('transpose', 'Global transpose', state.transpose, { min: -12, max: 12, step: 1, format: 'semitones' }) + '</div>' +
        '<div class="settings-toggles">' +
          stateButton('Smooth voice leading', 'voiceLeading', state.voiceLeading) +
          stateButton('Band enabled', 'bandEnabled', state.bandEnabled) +
          stateButton('Also send local parts', 'sendInternal', state.sendInternal) +
        '</div></section>' +
        '<div class="settings-playback-scroll" data-scroll="settings-playback" tabindex="0" aria-label="Playback and musician routing">' +
          '<section class="settings-playback"><h3 class="panel-section-title">PLAYBACK &amp; STATE</h3>' +
            '<p class="settings-headline">Real instruments. Real musical parts.</p>' +
            '<p class="settings-playback-copy">Press Play in the standalone app or browser preview; ARRANGIA in a DAW follows its transport. The Band switch silences accompaniment without moving the playhead. Each musician can use an internal synth or one hosted instrument in the native app.</p></section>' +
          '<section class="settings-midi"><h3 class="panel-section-title">EXTERNAL MIDI / MUSICIAN ROUTING</h3>' +
            '<div class="settings-routing">' + routing + '</div>' +
            '<p class="settings-routing-note">Local instrument uses the internal synth or the plug-in chosen with Plugin… on that musician’s strip. MIDI to DAW keeps the local instrument silent; Local + MIDI uses both paths. DAW MIDI channel affects external output; a hosted instrument receives its own part on channel 1. Installed VST3 and AU instruments can be loaded in the native ARRANGIA app or plug-in.</p></section>' +
          '<section class="settings-session"><h3 class="panel-section-title">SESSION STATE</h3>' +
            '<p>Export arrangement and mixer settings as JSON, or export a MIDI file with one track per musician. Hosted plug-in states belong to the native host project and are not included in JSON exports or arrangement snapshots.</p>' +
            '<div class="settings-session-actions">' +
              A.button('Export session', { action: 'export-state' }) +
              A.button('Import session', { action: 'import-state' }) +
              A.button('Export MIDI', { action: 'export-midi', className: 'primary' }) +
              A.button('Reset session', { action: 'reset-session' }) +
            '</div></section>' +
        '</div></div></section>';
  };
})(globalThis);
