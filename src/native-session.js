/* Convert the shared arrangement into immutable quarter-note events for C++.
 * Mixing, transposition and MIDI routing remain live native parameters. */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const ids = ['drums', 'bass', 'piano', 'guitar', 'organ', 'lead'];

  A.nativeScoreKey = function nativeScoreKey(state) {
    return JSON.stringify({
      bpm: state.bpm, meter: state.meter, seed: state.seed,
      styleId: state.styleId, voiceLeading: state.voiceLeading,
      chemistry: state.chemistry, performance: state.performance,
      bars: state.bars, patterns: state.patterns,
      musicians: ids.map(id => ({
        register: state.musicians[id].register,
        pattern: state.musicians[id].pattern
      }))
    });
  };

  A.compileNativeScore = function compileNativeScore(input) {
    const state = A.validateSession(input);
    const masks = state.bars.map(bar => ids.map(id => bar.musicians[id] !== false));
    state.transpose = 0;
    state.bandEnabled = true;
    for (const id of ids) {
      state.musicians[id].mute = false;
      state.musicians[id].solo = false;
      state.musicians[id].source = 'internal';
      for (const bar of state.bars) bar.musicians[id] = true;
    }
    const timing = A.scoreTiming(state);
    const beatsPerSecond = timing.bpm / 60;
    const [numerator, denominator] = state.meter.split('/').map(Number);
    return {
      version: 1,
      timeSignature: { numerator, denominator },
      beatsPerBar: timing.barDuration * beatsPerSecond,
      bars: state.bars.map((bar, index) => ({
        musicians: masks[index],
        events: A.scoreBar(state, index, { cycle: 0 }).events.map(event => ({
          beat: event.time * beatsPerSecond,
          duration: event.duration * beatsPerSecond,
          musician: ids.indexOf(event.musician),
          note: event.note,
          velocity: event.velocity
        }))
      }))
    };
  };
})(globalThis);
