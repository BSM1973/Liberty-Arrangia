/*
 * ARRANGIA browser preview score.
 * Pure, deterministic conversion from the saved arrangement to internal note
 * events. MIDI routing controls are intentionally separate from this renderer.
 */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const modulo = (value, n) => ((value % n) + n) % n;
  const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const unit = (value, fallback) => clamp(finite(value, fallback), 0, 1);
  const drumNotes = { kick: 36, snare: 38, closedHat: 42, openHat: 46, clap: 39, tom: 45, cymbal: 49 };
  const drumGates = { kick: 1.6, snare: 1.3, closedHat: 0.35, openHat: 2.4, clap: 0.9, tom: 1.8, cymbal: 5.5 };
  const instrumentBounds = { piano: [48, 88, 24], guitar: [40, 87, 32], organ: [42, 83, 25] };

  function randomUnit(seed, ...parts) {
    let value = 2166136261;
    const string = [seed, ...parts].join(':');
    for (let index = 0; index < string.length; index += 1) {
      value ^= string.charCodeAt(index);
      value = Math.imul(value, 16777619);
    }
    value ^= value >>> 16;
    value = Math.imul(value, 0x7feb352d);
    value ^= value >>> 15;
    value = Math.imul(value, 0x846ca68b);
    value ^= value >>> 16;
    return (value >>> 0) / 4294967296;
  }

  function midiNote(value) {
    let result = Math.round(value);
    while (result < 0) result += 12;
    while (result > 127) result -= 12;
    return result;
  }

  function nearPitch(pitchClass, target, min, max) {
    const candidates = [];
    for (let note = modulo(pitchClass, 12); note <= 127; note += 12) {
      if (note >= min && note <= max) candidates.push(note);
    }
    return candidates.reduce((best, note) => Math.abs(note - target) < Math.abs(best - target) ? note : best, candidates[0]);
  }

  A.scoreTiming = function scoreTiming(state) {
    const bpm = Number(state && state.bpm);
    if (!Number.isFinite(bpm) || bpm <= 0) throw new RangeError('Preview tempo must be a positive BPM value.');
    const meter = /^(\d+)\/(1|2|4|8|16|32)$/.exec(String(state && state.meter));
    if (!meter || Number(meter[1]) < 1 || Number(meter[1]) > 32) throw new RangeError('Preview time signature is invalid.');
    // BPM is a quarter-note tempo, including compound and asymmetric meters.
    const barDuration = Number(meter[1]) * (4 / Number(meter[2])) * 60 / bpm;
    return { bpm, barDuration, stepDuration: barDuration / 16, steps: 16 };
  };

  function chordParts(chord) {
    const values = chord.intervals;
    const third = values.find(value => [2, 3, 4, 5].includes(value));
    const fifth = values.find(value => [6, 7, 8].includes(value));
    const seventh = values.find(value => [9, 10, 11].includes(value));
    const extensions = values.filter(value => value >= 12);
    return {
      third: third === undefined ? 0 : third,
      fifth: fifth === undefined ? 0 : fifth,
      seventh,
      extension: extensions.length ? extensions[extensions.length - 1] : undefined
    };
  }

  function baseVoicing(chord, musician) {
    const tones = chordParts(chord);
    const extension = tones.extension === undefined ? undefined : modulo(tones.extension, 12) + (tones.extension === 14 ? 12 : 0);
    let notes;
    let octave;
    if (musician === 'piano') {
      octave = 60;
      notes = extension === undefined
        ? [0, tones.third, tones.fifth, tones.seventh].filter(value => value !== undefined)
        : [0, tones.third, tones.seventh === undefined ? tones.fifth : tones.seventh, extension];
    } else if (musician === 'guitar') {
      octave = 48;
      // Low root and fifth, followed by upper strings. Extended chord colours
      // replace the upper fifth while remaining tones of the actual chord.
      notes = [0, tones.fifth, 12, 12 + tones.third,
        12 + (extension !== undefined ? modulo(extension, 12) : tones.seventh === undefined ? tones.fifth : tones.seventh)];
    } else {
      octave = 48;
      notes = extension === undefined
        ? [0, tones.third, tones.fifth, tones.seventh === undefined ? 12 : tones.seventh]
        : [0, tones.third, tones.seventh === undefined ? tones.fifth : tones.seventh, extension];
    }
    return Array.from(new Set(notes.map(interval => octave + chord.root + interval))).sort((a, b) => a - b);
  }

  function leadVoicing(base, previous, musician) {
    if (!previous || previous.length === 0) return base;
    const [min, max, maxSpan] = instrumentBounds[musician];
    const centre = base.reduce((sum, note) => sum + note, 0) / base.length;
    let best = base;
    let bestCost = Infinity;
    const candidate = [];
    function consider(index) {
      if (index < base.length) {
        for (const shift of [-12, 0, 12]) {
          const value = base[index] + shift;
          if (value >= min && value <= max) {
            candidate.push(value); consider(index + 1); candidate.pop();
          }
        }
        return;
      }
      const sorted = candidate.slice().sort((a, b) => a - b);
      if (new Set(sorted).size !== sorted.length || sorted[sorted.length - 1] - sorted[0] > maxSpan) return;
      let cost = 0;
      for (let voice = 0; voice < sorted.length; voice += 1) {
        const previousIndex = sorted.length === 1 ? 0 : Math.round(voice * (previous.length - 1) / (sorted.length - 1));
        cost += Math.abs(sorted[voice] - previous[previousIndex]);
        if (voice > 0 && sorted[voice] < 55 && sorted[voice] - sorted[voice - 1] < 4) cost += 2;
      }
      cost += 0.08 * Math.abs(sorted.reduce((sum, note) => sum + note, 0) / sorted.length - centre);
      if (cost < bestCost) { bestCost = cost; best = sorted; }
    }
    consider(0);
    return best;
  }

  function chordVoicing(state, chords, barIndex, musician) {
    let previous = null;
    for (let index = 0; index <= barIndex; index += 1) {
      const base = baseVoicing(chords[index], musician);
      previous = state.voiceLeading ? leadVoicing(base, previous, musician) : base;
    }
    return previous;
  }

  function registerNotes(notes, register, transpose, ordinal = 0, monophonic = false) {
    const shift = register === 'Low' ? -12 : register === 'High' ? 12 : 0;
    return notes.map((note, index) => {
      const wide = register === 'Wide'
        ? monophonic ? (ordinal % 2 ? 12 : 0) : (index === 0 ? -12 : index === notes.length - 1 ? 12 : 0)
        : 0;
      return midiNote(note + shift + wide + transpose);
    });
  }

  function activeSteps(values) {
    return Array.from({ length: 16 }, (_, index) => index).filter(index => finite(values && values[index], 0) > 0);
  }

  function melodicLine(state, chords, barIndex, musician, onsets) {
    let previous = musician === 'bass' ? 40 : 76;
    let result = [];
    const style = A.STYLES && A.STYLES.find(item => item.id === state.styleId);
    for (let bar = 0; bar <= barIndex; bar += 1) {
      const chord = chords[bar];
      const tones = chordParts(chord);
      const chordIntervals = Array.from(new Set(chord.intervals.map(value => modulo(value, 12))));
      result = onsets.map((step, ordinal) => {
        let pitchClass;
        let target;
        if (musician === 'bass') {
          const walking = state.musicians.bass.pattern === 'Walking' || (style && style.genre === 'Jazz');
          // A slash chord always supplies the first and strongest bass note.
          const intervals = walking
            ? [null, tones.third, tones.fifth, tones.seventh === undefined ? tones.fifth : tones.seventh]
            : [null, 0, tones.fifth, null];
          const interval = intervals[ordinal % intervals.length];
          pitchClass = ordinal === 0 || (!walking && step % 8 === 0) || interval === null ? chord.bass : chord.root + interval;
          target = state.voiceLeading ? previous : 36 + modulo(pitchClass, 12);
          const note = nearPitch(pitchClass, target, 28, 55);
          previous = note;
          return note;
        }
        const motif = [0, 2, 1, 2, 0, 1, 3, 2];
        const degree = motif[(ordinal + bar) % motif.length] % chordIntervals.length;
        pitchClass = chord.root + chordIntervals[degree];
        target = state.voiceLeading ? previous : 72 + modulo(pitchClass, 12);
        const note = nearPitch(pitchClass, target, 64, 88);
        previous = note;
        return note;
      });
    }
    return result;
  }

  function offsetFor(state, barIndex, cycle, lane, musician, step, stepDuration) {
    const chemistry = state.chemistry || {};
    const performance = state.performance || {};
    const swing = step % 2 ? stepDuration * unit(chemistry.swing, 0) / 3 : 0;
    const human = unit(chemistry.humanize, 0);
    const tightness = unit(performance.tightness, 1);
    const interaction = unit(chemistry.interaction, 0.65);
    const shared = randomUnit(state.seed, barIndex, cycle, step, 'ensemble') * 2 - 1;
    const independent = randomUnit(state.seed, barIndex, cycle, step, musician, lane, 'timing') * 2 - 1;
    const jitter = (shared * interaction + independent * (1 - interaction))
      * Math.min(0.018, stepDuration * 0.12) * human * (1 - 0.75 * tightness);
    return swing + jitter;
  }

  function eventVelocity(state, bar, laneValue, barIndex, cycle, lane, step) {
    const chemistry = state.chemistry || {};
    const performance = state.performance || {};
    const dynamics = unit(performance.dynamics, 0.55);
    const source = clamp(finite(laneValue, 0), 0, 127) / 127;
    const expressed = 0.72 + (source - 0.72) * (0.35 + 0.65 * dynamics);
    const energy = (0.4 + 0.6 * unit(chemistry.energy, 0.62)) * (0.55 + 0.45 * unit(bar.energy, 0.64));
    const accent = step % 4 === 0 ? 1 + unit(performance.groove, 0.7) * 0.08 : 1;
    const human = 1 + (randomUnit(state.seed, barIndex, cycle, lane, step, 'velocity') * 2 - 1) * unit(chemistry.humanize, 0) * 0.12;
    return clamp(expressed * energy * accent * human, 0.001, 1);
  }

  A.scoreBar = function scoreBar(state, barIndex, options = {}) {
    const timing = A.scoreTiming(state);
    if (!Array.isArray(state.bars) || state.bars.length === 0) throw new RangeError('The preview needs an arrangement.');
    if (!Number.isInteger(barIndex) || barIndex < 0 || barIndex >= state.bars.length) throw new RangeError('Preview bar index is outside the arrangement.');
    const cycle = options.cycle === undefined ? 0 : options.cycle;
    if (!Number.isInteger(cycle) || cycle < 0) throw new RangeError('Preview cycle must be a non-negative integer.');
    const events = [];
    const score = { duration: timing.barDuration, stepDuration: timing.stepDuration, events };
    if (!state.bandEnabled) return score;
    const bar = state.bars[barIndex];
    const chords = state.bars.slice(0, barIndex + 1).map(item => A.parseChord(item.chord));
    const musicians = state.musicians || {};
    const solo = Object.values(musicians).some(part => part && part.solo);
    const transpose = Math.round(finite(state.transpose, 0));
    const laneDefinitions = A.PATTERN_LANES || [];
    for (const lane of laneDefinitions) {
      // The harmony lane is a visual encoding, never a playable velocity lane.
      const musician = lane.musician;
      const part = musician && musicians[musician];
      if (!part || lane.id === 'harmony' || part.mute || (solo && !part.solo)
        || part.source === 'external' || part.source === 'external-midi'
        || (bar.musicians && bar.musicians[musician] === false)) continue;
      const values = state.patterns && state.patterns[lane.id];
      const onsets = activeSteps(values);
      if (!onsets.length) continue;
      const drums = musician === 'drums';
      if (drums && drumNotes[lane.id] === undefined) continue;
      const chordNotes = ['piano', 'guitar', 'organ'].includes(musician) ? chordVoicing(state, chords, barIndex, musician) : null;
      const line = ['bass', 'lead'].includes(musician) ? melodicLine(state, chords, barIndex, musician, onsets) : null;
      onsets.forEach((step, ordinal) => {
        const onset = clamp(step * timing.stepDuration + offsetFor(state, barIndex, cycle, lane.id, musician, step, timing.stepDuration), 0, timing.barDuration - 0.001);
        const nextStep = ordinal + 1 < onsets.length ? onsets[ordinal + 1] : 16;
        const gap = (nextStep - step) * timing.stepDuration;
        const gate = drums ? timing.stepDuration * drumGates[lane.id]
          : musician === 'organ' ? gap * 0.98
            : musician === 'bass' ? gap * 0.82
              : musician === 'guitar' ? gap * 0.74
                : musician === 'lead' ? Math.min(gap * 0.68, timing.stepDuration * 4)
                  : gap * 0.88;
        let pitched = chordNotes || (line ? [line[ordinal]] : []);
        const arpeggiated = Boolean(chordNotes) && ['Arpeggio', 'Broken chords'].includes(part.pattern);
        if (arpeggiated) {
          // Rhythmic onsets come exclusively from the generated lane. These
          // modes assign a chord tone to each onset instead of playing a block.
          const pattern = part.pattern === 'Arpeggio'
            ? pitched.map((_, index) => index)
            : [0, pitched.length - 1, Math.min(1, pitched.length - 1), Math.max(0, pitched.length - 2)];
          pitched = [pitched[pattern[ordinal % pattern.length]]];
        }
        const notes = drums ? [drumNotes[lane.id]]
          : registerNotes(pitched, part.register, transpose, ordinal, Boolean(line) || arpeggiated);
        // Alternating up/down strums change note order, not chord membership.
        const orderedNotes = musician === 'guitar' && ordinal % 2 ? notes.slice().reverse() : notes;
        const strum = musician === 'guitar' ? Math.min(0.012, timing.stepDuration * 0.065) : 0;
        const velocity = eventVelocity(state, bar, values[step], barIndex, cycle, lane.id, step);
        orderedNotes.forEach((note, voice) => {
          const time = Math.min(timing.barDuration - 0.001, onset + voice * strum);
          const duration = Math.min(Math.max(0.001, gate - voice * strum), timing.barDuration - time);
          events.push({ time, duration, musician, lane: lane.id, note,
            velocity: clamp(velocity * (musician === 'guitar' ? 1 - voice * 0.035 : 1), 0.001, 1), barIndex, step });
        });
      });
    }
    events.sort((left, right) => left.time - right.time || left.musician.localeCompare(right.musician)
      || left.lane.localeCompare(right.lane) || left.note - right.note);
    return score;
  };
})(globalThis);
