/*
 * ARRANGIA interface reconstruction — reference data.
 * These style/session configurations are newly authored preview data. The
 * original PluginMaker factory bank and audio engine were not supplied.
 */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const clone = value => JSON.parse(JSON.stringify(value));
  const slug = value => value.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  A.TABS = ['compose', 'arrange', 'band', 'performance', 'styles', 'presets', 'mixer', 'settings'];
  A.SECTIONS = ['INTRO', 'VERSE', 'PRE-CHORUS', 'CHORUS', 'BRIDGE', 'SOLO', 'BREAKDOWN', 'OUTRO'];
  A.KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  A.METERS = ['4/4', '3/4', '6/8', '5/4', '7/8'];
  A.SOURCES = [
    { value: 'internal', label: 'Internal' },
    { value: 'external', label: 'External MIDI' },
    { value: 'both', label: 'Both / Layer' }
  ];
  A.MUSICIANS = [
    { id: 'drums', name: 'Drums', role: 'DRUMMER', number: '01', channel: 10,
      tones: ['Studio Acoustic', 'Brush Kit', 'Vintage Dry', 'Modern Punch', 'Analog Electronic', 'Lo-Fi Dust'] },
    { id: 'bass', name: 'Bass', role: 'BASS PLAYER', number: '02', channel: 2,
      tones: ['Finger', 'Upright-inspired', 'Fretless', 'Pick', 'Slap', 'Analog Sub'] },
    { id: 'piano', name: 'Piano', role: 'PIANIST', number: '03', channel: 3,
      tones: ['Concert Grand-inspired', 'Studio Upright-inspired', 'Warm Electric', 'Tine Electric', 'Felt-inspired', 'Bright Keys'] },
    { id: 'guitar', name: 'Guitar', role: 'GUITARIST', number: '04', channel: 4,
      tones: ['Steel String-inspired', 'Nylon String-inspired', 'Clean Electric', 'Muted Rhythm', 'Warm Jazz', 'Driven Electric'] },
    { id: 'organ', name: 'Organ', role: 'ORGAN / KEYS', number: '05', channel: 5,
      tones: ['Gospel', 'Jazz Drawbars', 'Soul Rotary', 'Soft Harmonics', 'Bright Rock', 'Warm Pad'] },
    { id: 'lead', name: 'Lead', role: 'SOLOIST', number: '06', channel: 6,
      tones: ['Warm Analog', 'Sine Flute', 'Triangle Reed', 'Soft Pulse', 'Bright Saw', 'Copper Bell'] }
  ];

  // name, BPM, meter, mood, description. Each musical family has five grooves.
  const families = [
    ['Jazz', [
      ['Velvet Swing', 108, '4/4', 'Warm', 'Walking quarters, light ride and spacious seventh-chord comping.'],
      ['After Hours', 74, '4/4', 'Intimate', 'Sparse brush-like accents, rounded bass and late-night keyboard space.'],
      ['Copper Bebop', 158, '4/4', 'Energetic', 'Busy chord-tone bass, offbeat piano and short answering solo phrases.'],
      ['Three in Copper', 102, '3/4', 'Elegant', 'A genuine three-beat jazz waltz with broken chords and a floating bass.'],
      ['Modern Lines', 126, '4/4', 'Open', 'Angular syncopation, open voicings and a restrained modern pulse.']
    ]],
    ['Blues', [
      ['Lantern Shuffle', 96, '4/4', 'Warm', 'A rolling shuffle, rooted bass and conversational blues phrases.'],
      ['Midnight Twelve', 68, '6/8', 'Intimate', 'Slow triplet movement with soft organ and generous harmonic space.'],
      ['Delta Road', 112, '4/4', 'Raw', 'Dry backbeat, alternating bass and short guitar replies.'],
      ['Riverside Slow', 78, '4/4', 'Reflective', 'Laid-back straight blues with a round, unhurried rhythm section.'],
      ['Rust & Copper', 142, '4/4', 'Energetic', 'Driving boogie bass and bright piano accents over a firm shuffle.']
    ]],
    ['Rock', [
      ['Copper Highway', 124, '4/4', 'Driving', 'Open guitar pulses, steady eighth-note bass and a confident backbeat.'],
      ['Open Road', 104, '4/4', 'Warm', 'Broad chords and an easy, organic rhythm for a spacious song.'],
      ['Broken Amp', 148, '4/4', 'Raw', 'Short aggressive accents with a direct, tightly locked rhythm section.'],
      ['Velvet Stadium', 84, '4/4', 'Epic', 'Wide half-time drums, sustained harmony and gradual melodic answers.'],
      ['Afterglow', 118, '6/8', 'Reflective', 'A flowing six-beat guitar figure supported by long keyboard voices.']
    ]],
    ['Pop', [
      ['Copper Pop', 116, '4/4', 'Bright', 'Clean backbeat, round bass and interlocking keys for an immediate song.'],
      ['City Lights', 124, '4/4', 'Energetic', 'Bright repeated chords and a dancing bass line over crisp drums.'],
      ['Paper Hearts', 92, '4/4', 'Intimate', 'Gentle acoustic-inspired patterns with warm, understated keys.'],
      ['Golden Hour', 106, '4/4', 'Warm', 'Rounded syncopation, soft guitar and simple melodic conversation.'],
      ['Northern Sky', 72, '6/8', 'Reflective', 'A lilting piano ballad with restrained percussion and long phrases.']
    ]],
    ['Funk', [
      ['Pocket Theory', 102, '4/4', 'Tight', 'Kick-locked bass, clipped guitar and carefully spaced keyboard stabs.'],
      ['Syncopated City', 116, '4/4', 'Energetic', 'Sixteenth-note conversation with short, punchy ensemble answers.'],
      ['Brass Steps', 108, '4/4', 'Bright', 'Rhythmic unison accents and a buoyant, octave-rich bass groove.'],
      ['Tight Corner', 94, '4/4', 'Dry', 'Minimal drums, muted guitar and a deep, economical pocket.'],
      ['Electric Avenue', 122, '4/4', 'Driving', 'Forward bass motion and crisp syncopated keys across the bar.']
    ]],
    ['Soul / R&B', [
      ['Velvet Soul', 88, '4/4', 'Warm', 'Patient bass movement, rounded electric keys and soft drum accents.'],
      ['Sunday Gospel', 96, '6/8', 'Uplifting', 'Rolling organ harmony and expressive piano responses in six.'],
      ['After Midnight', 72, '4/4', 'Intimate', 'Sparse offbeats, deep bass and lightly overlapping keyboard voices.'],
      ['Amber R&B', 104, '4/4', 'Smooth', 'A modern syncopated pulse with gentle guitar and melodic bass.'],
      ['Slow Flame', 62, '4/4', 'Reflective', 'A spacious slow groove with delicate fills and sustained organ.']
    ]],
    ['Latin', [
      ['Rio in Copper', 132, '4/4', 'Bright', 'Lively bass anticipation and guitar figures around a light percussion pulse.'],
      ['Bossa Terrace', 124, '4/4', 'Intimate', 'A quiet bossa-inspired bass and guitar conversation with warm keys.'],
      ['Havana Steps', 164, '4/4', 'Energetic', 'Interlocking syncopated accents and repeated piano motifs.'],
      ['Desert Tango', 112, '4/4', 'Dramatic', 'Marked low accents, short chord gestures and deliberate melodic space.'],
      ['Coastal Samba', 176, '4/4', 'Uplifting', 'Fast, light subdivisions and buoyant bass movement.']
    ]],
    ['Electronic', [
      ['Night Circuit', 126, '4/4', 'Driving', 'Four-on-the-floor foundation, short bass pulses and repeating keys.'],
      ['Analog Horizon', 98, '4/4', 'Warm', 'Slow electronic drums with rounded synth voices and open space.'],
      ['Neon Pulse', 138, '4/4', 'Energetic', 'Insistent subdivisions and bright arpeggiated harmonic motion.'],
      ['Glass Motion', 114, '4/4', 'Airy', 'Delicate staggered patterns with clean, restrained electronic accents.'],
      ['Deep Current', 122, '4/4', 'Deep', 'A low, steady pulse and minimal chord fragments in a broad stereo field.']
    ]],
    ['Hip-Hop', [
      ['Dusty Pocket', 86, '4/4', 'Laid-back', 'Soft swung hats, a rounded bass phrase and sparse piano replies.'],
      ['Low Orbit', 70, '4/4', 'Deep', 'Half-time space with restrained percussion and sustained low notes.'],
      ['Midnight Tape', 92, '4/4', 'Intimate', 'A gently displaced backbeat with warm keys and short guitar textures.'],
      ['Broken Gold', 98, '4/4', 'Raw', 'Uneven accent groups, tight bass and clipped harmonic fragments.'],
      ['Skyline Beats', 106, '4/4', 'Bright', 'A forward, syncopated beat with an open melodic hook.']
    ]],
    ['Cinematic / Ambient', [
      ['Dawn Ensemble', 68, '4/4', 'Airy', 'Long harmonic arcs, soft piano entries and barely marked percussion.'],
      ['Quiet Constellation', 54, '3/4', 'Reflective', 'Three-beat floating keys and small, carefully spaced melodic motifs.'],
      ['Tidal Memory', 82, '6/8', 'Flowing', 'A slow six-beat rise and fall with warm sustained harmonies.'],
      ['Copper Horizon', 96, '5/4', 'Dramatic', 'A five-beat pulse with growing bass motion and broad chord voices.'],
      ['Last Light', 60, '4/4', 'Intimate', 'Sparse final-note gestures and a gentle, unhurried ensemble.']
    ]]
  ];
  A.STYLES = families.flatMap(([genre, rows], familyIndex) => rows.map((row, index) => ({
    id: slug(row[0]), name: row[0], bpm: row[1], meter: row[2], mood: row[3], description: row[4],
    genre, family: genre, familyIndex, variant: index,
    swing: genre === 'Jazz' ? [0.26, 0.18, 0.22, 0.12, 0.06][index]
      : genre === 'Blues' ? [0.3, 0.22, 0.12, 0.03, 0.28][index]
      : genre === 'Hip-Hop' ? [0.21, 0.08, 0.17, 0.12, 0.1][index] : 0,
    energy: [0.62, 0.42, 0.84, 0.54, 0.70][index],
    density: [0.65, 0.38, 0.82, 0.50, 0.68][index],
    groove: [0.70, 0.58, 0.88, 0.64, 0.76][index],
    complexity: [0.50, 0.32, 0.78, 0.44, 0.66][index]
  })));

  A.PROGRESSIONS = [
    { id: 'pop-c', name: 'Pop foundation — C · Am · F · G', chords: ['C', 'Am', 'F', 'G'] },
    { id: 'pop-g', name: 'Open road — G · D · Em · C', chords: ['G', 'D', 'Em', 'C'] },
    { id: 'minor-pop', name: 'Minor colours — Am · F · C · G', chords: ['Am', 'F', 'C', 'G'] },
    { id: 'jazz-251', name: 'Jazz turnaround — Dm7 · G7 · Cmaj7 · A7', chords: ['Dm7', 'G7', 'Cmaj7', 'A7'] },
    { id: 'jazz-minor', name: 'Minor jazz — Dm7b5 · G7 · Cm9 · Abmaj7', chords: ['Dm7b5', 'G7', 'Cm9', 'Abmaj7'] },
    { id: 'blues-c', name: 'Twelve-bar blues in C', chords: ['C7', 'F7', 'C7', 'C7', 'F7', 'F7', 'C7', 'C7', 'G7', 'F7', 'C7', 'G7'] },
    { id: 'soul-f', name: 'Soul colours — Fmaj7 · Am7 · Dm7 · Bbmaj7', chords: ['Fmaj7', 'Am7', 'Dm7', 'Bbmaj7'] },
    { id: 'funk-em', name: 'Funk pocket — Em9 · A13 · Em9 · B7', chords: ['Em9', 'A13', 'Em9', 'B7'] },
    { id: 'bossa-d', name: 'Bossa movement — Dmaj7 · Bm7 · Em9 · A13', chords: ['Dmaj7', 'Bm7', 'Em9', 'A13'] },
    { id: 'cinematic', name: 'Cinematic space — Cadd9 · Em7 · Am9 · Fmaj7', chords: ['Cadd9', 'Em7', 'Am9', 'Fmaj7'] },
    { id: 'suspended', name: 'Suspended horizon — Dsus2 · G · Bm7 · Asus4', chords: ['Dsus2', 'G', 'Bm7', 'Asus4'] },
    { id: 'descending', name: 'Descending bass — C · G/B · Am · F/A', chords: ['C', 'G/B', 'Am', 'F/A'] }
  ];
  A.PRESET_GROUPS = ['Jazz Sessions', 'Blues Club', 'Classic Rock', 'Modern Pop', 'Funk Groove', 'Soul Sessions', 'Latin Rhythms', 'Electronic Production', 'Hip-Hop Grooves', 'Cinematic Atmospheres', 'My snapshots'];
  const sessionNames = [
    ['Velvet Quartet', 'Ninth Avenue', 'After Hours Trio', 'Blue Window', 'Copper Conversation', 'Three at Midnight', 'Open Voicings', 'Late Train', 'Modern Sketch', 'Sunday Walk'],
    ['Lantern Room', 'Twelve Stories', 'Delta Sunrise', 'Slow River', 'Copper Boogie', 'Back Porch', 'Night Freight', 'Warm Valves', 'Low Lantern', 'Last Chorus'],
    ['Highway Session', 'Open Road Band', 'Broken Strings', 'Stadium Lights', 'Afterglow Six', 'Northern Drive', 'Wide Horizon', 'Backline', 'Copper Anthem', 'Empty Stage'],
    ['First Light', 'City Chorus', 'Paper Hearts', 'Golden Refrain', 'Northern Ballad', 'Copper Radio', 'Summer Window', 'Open Letters', 'Bright Room', 'Home Again'],
    ['Pocket Conversation', 'Syncopated Six', 'Brass Corner', 'Tight Ensemble', 'Electric Pocket', 'One More Accent', 'Short Steps', 'Locked In', 'Copper Shoes', 'Midnight Street'],
    ['Velvet Room', 'Sunday Morning', 'After Midnight Band', 'Amber Session', 'Slow Flame Trio', 'Warm Answer', 'Gospel Turn', 'Soft Corner', 'Deep Conversation', 'Late Letter'],
    ['Rio Terrace', 'Evening Bossa', 'Havana Band', 'Desert Steps', 'Coastal Sun', 'Warm Breeze', 'Copper Courtyard', 'Open Balcony', 'Latin Conversation', 'Midday Walk'],
    ['Night Circuit Band', 'Analog Sky', 'Neon Session', 'Glass Patterns', 'Deep Assembly', 'Afterimage', 'Copper Current', 'Pulse Room', 'Soft Machine', 'Last Signal'],
    ['Dusty Window', 'Low Orbit Session', 'Midnight Notes', 'Broken Gold Band', 'Skyline Groove', 'Warm Tape', 'Quiet Pocket', 'Amber Loop', 'Corner Beat', 'Night Sketch'],
    ['Dawn Sketch', 'Constellation', 'Tidal Ensemble', 'Five Horizons', 'Last Light Session', 'Quiet Architecture', 'A Distant Room', 'Copper Memory']
  ];
  A.PRESETS = [{
    id: 'init', name: 'Init', group: 'Initialization', category: 'Initialization',
    styleId: 'copper-pop', chords: ['C', 'Am', 'F', 'G'], seed: 1439,
    description: 'A clean starting point with all six musicians and an editable four-bar progression.'
  }];
  sessionNames.forEach((names, groupIndex) => names.forEach((name, index) => {
    const style = A.STYLES[groupIndex * 5 + index % 5];
    const progressionIndex = [3, 5, 1, 0, 7, 6, 8, 2, 2, 9][groupIndex];
    const progression = A.PROGRESSIONS[(progressionIndex + (index > 4 ? 1 : 0)) % A.PROGRESSIONS.length];
    A.PRESETS.push({
      id: slug(A.PRESET_GROUPS[groupIndex] + '-' + name),
      name: A.PRESET_GROUPS[groupIndex] + ' — ' + name,
      group: A.PRESET_GROUPS[groupIndex], category: A.PRESET_GROUPS[groupIndex],
      styleId: style.id, chords: progression.chords.slice(), seed: 1709 + groupIndex * 211 + index * 37,
      energy: Math.min(1, style.energy + (index > 4 ? 0.07 : 0)),
      description: style.description + ' A repeatable ' + progression.chords.length + '-bar ensemble session.'
    });
  }));
  A.PRESETS.push({
    id: 'first-session', name: 'ARRANGIA — First Session', group: 'Modern Pop', category: 'Modern Pop',
    styleId: 'copper-pop', chords: ['C', 'Am', 'F', 'G'], seed: 1439,
    description: 'Focused ensemble arrangement. An immediate C–Am–F–G session: clean backbeat, round bass and interlocking keys.'
  });

  A.PATTERN_LANES = [
    { id: 'kick', label: 'KICK', musician: 'drums' },
    { id: 'snare', label: 'SNARE', musician: 'drums' },
    { id: 'closedHat', label: 'CLOSED HAT', musician: 'drums' },
    { id: 'openHat', label: 'OPEN HAT', musician: 'drums' },
    { id: 'clap', label: 'CLAP', musician: 'drums' },
    { id: 'tom', label: 'TOM', musician: 'drums' },
    { id: 'cymbal', label: 'CYMBAL', musician: 'drums' },
    { id: 'bass', label: 'BASS · CHORD', musician: 'bass' },
    { id: 'piano', label: 'PIANO · CHORD', musician: 'piano' },
    { id: 'guitar', label: 'GUITAR · CHORD', musician: 'guitar' },
    { id: 'organ', label: 'ORGAN · CHORD', musician: 'organ' },
    { id: 'lead', label: 'LEAD · PHRASE', musician: 'lead' },
    { id: 'harmony', label: 'HARMONY', musician: null }
  ];
  const initialPatterns = {
    kick:      [96, 0, 0, 0, 72, 0, 70, 0, 98, 0, 0, 0, 76, 0, 0, 0],
    snare:     [0, 0, 104, 0, 0, 0, 99, 0, 0, 0, 101, 0, 0, 0, 102, 0],
    closedHat: [52, 0, 57, 0, 53, 0, 50, 0, 0, 0, 54, 0, 56, 0, 0, 0],
    openHat:   [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 52],
    clap:      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    tom:       [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 98, 102],
    cymbal:    [56, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass:      [90, 0, 0, 0, 64, 0, 70, 0, 96, 0, 0, 0, 69, 0, 0, 0],
    piano:     [78, 0, 0, 0, 76, 0, 0, 0, 76, 0, 0, 0, 0, 0, 0, 0],
    guitar:    [0, 0, 62, 0, 0, 0, 70, 0, 0, 0, 58, 0, 0, 0, 67, 0],
    organ:     [56, 0, 0, 0, 0, 0, 0, 0, 50, 0, 0, 0, 0, 0, 0, 0],
    lead:      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 65, 0, 0, 0, 72, 0],
    harmony:   [60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  };
  A.createBar = (chord = 'C', index = 0) => ({
    chord, section: index < 2 ? 'VERSE' : 'CHORUS', energy: 0.64, family: 'inherit',
    musicians: { drums: true, bass: true, piano: true, guitar: true, organ: true, lead: true }
  });
  A.createInitialState = function () {
    const musicians = {};
    const levels = [0.70, 0.65, 0.64, 0.42, 0.38, 0.42];
    const pans = [0, 0, -0.18, 0.28, -0.24, 0.13];
    A.MUSICIANS.forEach((musician, index) => {
      musicians[musician.id] = {
        tone: musician.tones[0], source: 'internal', midiChannel: musician.channel,
        octave: 0, velocity: 1, minNote: musician.id === 'drums' ? 35 : musician.id === 'bass' ? 28 : 48,
        maxNote: musician.id === 'drums' ? 81 : musician.id === 'bass' ? 67 : 108,
        pattern: 'Core', variation: 0, register: 'Natural', noteDensity: 0.8,
        toneAmount: 0.58, reverb: 0.20, delay: 0.08, decay: 0.72,
        level: levels[index], pan: pans[index], mute: false, solo: false, freeze: false,
        attack: 0.01, release: 0.3
      };
    });
    return {
      version: 1, activeTab: 'compose', sessionName: 'ARRANGIA — First Session',
      selectedMusician: 'piano', selectedBar: 0, presetId: 'first-session', previewPresetId: 'first-session',
      styleId: 'copper-pop', seed: 1439, bpm: 116, meter: '4/4', key: 'C',
      bandEnabled: true, voiceLeading: true, sendInternal: false, transpose: 0,
      bars: ['C', 'Am', 'F', 'G'].map(A.createBar),
      chemistry: { energy: 0.62, interaction: 0.65, density: 0.65, humanize: 0.18, complexity: 0.5, swing: 0 },
      performance: { groove: 0.7, dynamics: 0.55, tightness: 0.82 },
      master: { volume: -3, trim: 0, width: 1, tone: 0.65, compression: 0, saturation: 0, limiter: true },
      effects: { reverb: 0.18, delay: 0.12, delayTime: 0.280, feedback: 0.22, chorus: 0.08 },
      musicians, patterns: clone(initialPatterns),
      favoriteStyles: [], favoritePresets: [], snapshots: []
    };
  };
  A.DATA_ORIGIN = 'Reconstructed reference interface and newly authored preview configurations; original PluginMaker source not supplied.';
})(globalThis);
