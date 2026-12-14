/*
 * ARRANGIA browser audition engine, newly authored for this reconstruction.
 * Oscillators, generated noise and native Web Audio effects only; no samples,
 * network resources, external plug-in hosting or claims of native DAW audio.
 */
(function (global) {
  'use strict';

  const A = global.Arrangia = global.Arrangia || {};
  const IDS = ['drums', 'bass', 'piano', 'guitar', 'organ', 'lead'];
  const POLYPHONY = { drums: 28, bass: 8, piano: 32, guitar: 32, organ: 28, lead: 8 };
  const LOOKAHEAD = 0.11;
  const TICK_MS = 25;
  const ZERO = 0.00001;
  const MAX_RENDER_SECONDS = 90;
  const MAX_RENDER_EVENTS = 6000;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const finite = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const number = (value, min, max, fallback = min) => clamp(finite(value, fallback), min, max);
  const copy = value => typeof global.structuredClone === 'function' ? global.structuredClone(value) : JSON.parse(JSON.stringify(value));
  const dbGain = value => Math.pow(10, number(value, -90, 18, 0) / 20);
  const frequency = note => 440 * Math.pow(2, (number(note, 0, 127, 60) - 69) / 12);
  const quietCall = (callback, value) => { if (typeof callback === 'function') { try { callback(value); } catch (_) { /* A UI observer cannot stop the audio clock. */ } } };

  function randomGenerator(seed) {
    let value = (finite(seed, 1439) >>> 0) || 1439;
    return function () {
      value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
      return (value >>> 0) / 4294967296;
    };
  }

  function assertState(state) {
    if (!state || !Array.isArray(state.bars) || state.bars.length < 1 || state.bars.length > 64 || !state.musicians) {
      throw new TypeError('An ARRANGIA session with 1–64 bars is required.');
    }
    if (typeof A.scoreTiming !== 'function' || typeof A.scoreBar !== 'function') {
      throw new Error('The ARRANGIA score scheduler is not loaded.');
    }
    IDS.forEach(id => { if (!state.musicians[id]) throw new TypeError('Missing musician: ' + id); });
  }

  function allowedMusicians(state) {
    const solo = IDS.some(id => Boolean(state.musicians[id].solo));
    const result = {};
    IDS.forEach(id => {
      const m = state.musicians[id];
      result[id] = state.bandEnabled !== false && !m.mute && (!solo || m.solo) && m.source !== 'external' && finite(m.level) > 0;
    });
    return result;
  }

  function voiceSignature(state) {
    return JSON.stringify({
      bpm: state.bpm, meter: state.meter, bars: state.bars, seed: state.seed,
      key: state.key, transpose: state.transpose, patterns: state.patterns,
      bandEnabled: state.bandEnabled, voiceLeading: state.voiceLeading,
      performance: state.performance, chemistry: state.chemistry,
      musicians: IDS.map(id => {
        const m = state.musicians[id];
        return [id, m.mute, m.solo, m.source, finite(m.level) > 0, m.tone, m.toneAmount,
          m.attack, m.decay, m.release, m.register, m.noteDensity, m.pattern, m.variation];
      })
    });
  }

  function mixSignature(state) {
    return JSON.stringify({
      bandEnabled: state.bandEnabled, master: state.master, effects: state.effects,
      musicians: IDS.map(id => {
        const m = state.musicians[id];
        return [id, m.level, m.pan, m.mute, m.solo, m.source, m.toneAmount, m.tone, m.reverb, m.delay];
      })
    });
  }

  function makeNoise(context, seed) {
    const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 2), context.sampleRate);
    const data = buffer.getChannelData(0);
    const rand = randomGenerator(seed);
    for (let i = 0; i < data.length; i++) data[i] = rand() * 2 - 1;
    return buffer;
  }

  function makeImpulse(context, seed) {
    const duration = 1.35;
    const buffer = context.createBuffer(2, Math.ceil(context.sampleRate * duration), context.sampleRate);
    const rand = randomGenerator(seed ^ 0x4c494245);
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < data.length; i++) {
        const t = i / context.sampleRate;
        const fade = Math.min(1, t / 0.012) * Math.pow(1 - t / duration, 3.2);
        data[i] = (rand() * 2 - 1) * fade * 0.45;
      }
      [0.031, 0.053, 0.089, 0.131].forEach((time, index) => {
        const offset = Math.floor((time + channel * 0.003) * context.sampleRate);
        data[offset] += 0.22 / (index + 1);
      });
    }
    return buffer;
  }

  const HARMONICS = {
    bass: [
      [1, .30, .12, .07, .035], [1, .17, .08, .045], [1, .25, .055, .02],
      [1, .48, .24, .12, .07, .045], [1, .38, .20, .14, .09, .055], [1, .035, .02]
    ],
    piano: [
      [1, .58, .31, .18, .10, .065, .04], [1, .46, .22, .10, .065],
      [1, .13, .32, .045, .12], [1, .11, .26, .07, .16, .025, .04],
      [1, .25, .08, .025], [1, .65, .40, .28, .18, .12, .08]
    ],
    guitar: [
      [1, .62, .35, .22, .14, .09, .065, .045], [1, .33, .13, .06, .025],
      [1, .50, .20, .23, .06, .07], [1, .40, .16, .07, .025],
      [1, .28, .11, .045, .02], [1, .60, .40, .28, .21, .16, .11]
    ],
    organ: [
      [1, .72, .24, .32, .13, .12, .07, .055], [1, .43, .14, .44, .04, .13],
      [1, .61, .22, .37, .1, .1], [1, .19, .07, .03],
      [1, .83, .4, .48, .19, .2, .12], [1, .28, .14, .075, .035]
    ],
    lead: [
      [1, .38, .16, .09, .06], [1, .015, .07, .01], [1, 0, .22, 0, .08, 0, .035],
      [1, 0, .33, 0, .20, 0, .14], [1, .5, .333, .25, .2, .166, .14, .125], [1, .02, .06]
    ]
  };

  function toneIndex(id, tone) {
    const definition = A.MUSICIANS && A.MUSICIANS.find(item => item.id === id);
    return definition ? Math.max(0, definition.tones.indexOf(tone)) : 0;
  }

  function createGraph(context, initialState, options = {}) {
    const offline = Boolean(options.offline);
    const nodes = new Set();
    const sustainedSources = new Set();
    const voices = new Set();
    const channels = {};
    const waves = new Map();
    const noise = makeNoise(context, initialState.seed);
    const impulse = makeImpulse(context, initialState.seed);
    const parameterTargets = new WeakMap();
    let state = initialState;
    let connected = true;
    let effects = null;
    let scheduledTotal = 0;
    let allow = allowedMusicians(state);
    let previousChannelState = '';

    const node = value => { nodes.add(value); return value; };
    const gain = (value = 1) => { const result = node(context.createGain()); result.gain.value = value; return result; };
    const filter = (type, cutoff, q = .7) => {
      const result = node(context.createBiquadFilter());
      result.type = type; result.frequency.value = Math.min(cutoff, context.sampleRate * .45); result.Q.value = q;
      return result;
    };
    const set = (parameter, value, at, immediate = false) => {
      if (!Number.isFinite(value) || parameterTargets.get(parameter) === value) return;
      parameterTargets.set(parameter, value);
      parameter.cancelScheduledValues(at);
      if (offline || immediate || at === 0) parameter.setValueAtTime(value, at);
      else parameter.setTargetAtTime(value, at, .008);
    };
    const disconnect = value => { try { value.disconnect(); } catch (_) { /* Already detached. */ } nodes.delete(value); };
    const stopSource = (source, at) => { try { source.stop(Math.max(0, at)); } catch (_) { /* Source may already have ended. */ } };

    const dryBus = gain();
    // Fixed preview calibration before saturation, compression and limiting; saved balances stay unchanged.
    const masterBus = gain(4);
    const reverbBus = gain();
    const delayBus = gain();
    const chorusBus = gain();
    const masterTone = filter('lowpass', 14000, .65);
    const saturation = node(context.createWaveShaper());
    const compressor = node(context.createDynamicsCompressor());
    const split = node(context.createChannelSplitter(2));
    const merge = node(context.createChannelMerger(2));
    const widthGains = [gain(1), gain(0), gain(0), gain(1)];
    const masterGain = gain();
    const limiter = node(context.createDynamicsCompressor());
    const output = gain(1);
    const meterSplit = node(context.createChannelSplitter(2));
    const analyserL = node(context.createAnalyser());
    const analyserR = node(context.createAnalyser());
    const silentMonitor = gain(0);
    analyserL.fftSize = 1024; analyserR.fftSize = 1024;
    analyserL.smoothingTimeConstant = 0; analyserR.smoothingTimeConstant = 0;
    const meterLeft = new Float32Array(analyserL.fftSize);
    const meterRight = new Float32Array(analyserR.fftSize);

    dryBus.connect(masterBus); dryBus.connect(chorusBus);
    masterBus.connect(masterTone); masterTone.connect(saturation); saturation.connect(compressor);
    compressor.connect(split);
    split.connect(widthGains[0], 0); split.connect(widthGains[1], 0);
    split.connect(widthGains[2], 1); split.connect(widthGains[3], 1);
    widthGains[0].connect(merge, 0, 0); widthGains[1].connect(merge, 0, 1);
    widthGains[2].connect(merge, 0, 0); widthGains[3].connect(merge, 0, 1);
    merge.connect(masterGain); masterGain.connect(limiter); limiter.connect(output);
    output.connect(context.destination); output.connect(meterSplit);
    meterSplit.connect(analyserL, 0); meterSplit.connect(analyserR, 1);
    analyserL.connect(silentMonitor); analyserR.connect(silentMonitor); silentMonitor.connect(context.destination);

    IDS.forEach(id => {
      const input = gain();
      const tone = filter('lowpass', 12000);
      const volume = gain();
      const pan = node(context.createStereoPanner());
      const section = gain();
      const gate = gain();
      const reverb = gain();
      const delay = gain();
      const analyser = node(context.createAnalyser());
      analyser.fftSize = 256; analyser.smoothingTimeConstant = 0;
      input.connect(tone); tone.connect(volume); volume.connect(pan); pan.connect(section); section.connect(gate);
      gate.connect(dryBus); gate.connect(reverb); gate.connect(delay); gate.connect(analyser);
      reverb.connect(reverbBus); delay.connect(delayBus); analyser.connect(silentMonitor);
      channels[id] = { input, tone, volume, pan, section, gate, reverb, delay, analyser, meter: new Float32Array(256) };
    });

    function clearEffects(at) {
      reverbBus.disconnect(); delayBus.disconnect(); chorusBus.disconnect();
      if (effects) {
        effects.sources.forEach(source => { stopSource(source, at); source.onended = null; sustainedSources.delete(source); });
        effects.nodes.forEach(disconnect);
      }
      const owned = [], sources = [];
      const own = value => { node(value); owned.push(value); return value; };
      const fxGain = value => { const result = own(context.createGain()); result.gain.value = value; return result; };
      const convolver = own(context.createConvolver()); convolver.buffer = impulse;
      const reverbReturn = fxGain(0);
      reverbBus.connect(convolver); convolver.connect(reverbReturn); reverbReturn.connect(masterBus);

      const echo = own(context.createDelay(2.1));
      const echoTone = own(context.createBiquadFilter()); echoTone.type = 'lowpass'; echoTone.frequency.value = Math.min(6200, context.sampleRate * .4);
      const feedback = fxGain(0); const delayReturn = fxGain(0);
      delayBus.connect(echo); echo.connect(echoTone); echoTone.connect(feedback); feedback.connect(echo);
      echo.connect(delayReturn); delayReturn.connect(masterBus);

      const chorusReturn = fxGain(0);
      [-1, 1].forEach((side, index) => {
        const shortDelay = own(context.createDelay(.05)); shortDelay.delayTime.value = index ? .019 : .013;
        const lfo = own(context.createOscillator()); lfo.frequency.value = index ? .31 : .27;
        const depth = fxGain(.0028); const sidePan = own(context.createStereoPanner()); sidePan.pan.value = side * .8;
        const mix = fxGain(.5);
        lfo.connect(depth); depth.connect(shortDelay.delayTime);
        chorusBus.connect(shortDelay); shortDelay.connect(sidePan); sidePan.connect(mix); mix.connect(chorusReturn);
        lfo.start(Math.max(0, at)); sources.push(lfo); sustainedSources.add(lfo);
      });
      chorusReturn.connect(masterBus);
      effects = { nodes: owned, sources, reverbReturn, delayReturn, echo, feedback, chorusReturn };
      updateEffects(at, true);
    }

    function updateEffects(at, immediate) {
      const e = state.effects || {};
      set(effects.reverbReturn.gain, number(e.reverb, 0, 1, .18) * .68, at, immediate);
      set(effects.delayReturn.gain, number(e.delay, 0, 1, .12) * .65, at, immediate);
      set(effects.echo.delayTime, number(e.delayTime, .01, 2, .28), at, immediate);
      set(effects.feedback.gain, number(e.feedback, 0, .95, .22), at, immediate);
      set(effects.chorusReturn.gain, number(e.chorus, 0, 1, .08) * .45, at, immediate);
    }

    function update(nextState, at = context.currentTime, immediate = false) {
      state = nextState;
      const nextAllowed = allowedMusicians(state);
      const channelState = JSON.stringify([state.bandEnabled, ...IDS.map(id => {
        const m = state.musicians[id]; return [m.mute, m.solo, m.source, finite(m.level) > 0];
      })]);
      if (!offline && previousChannelState && previousChannelState !== channelState) {
        // A shared delay/reverb must not keep an audible tail after mute, solo,
        // a silent source selection or a zero fader. Rebuild only this small FX graph.
        clearEffects(at);
      }
      previousChannelState = channelState;
      IDS.forEach(id => {
        const m = state.musicians[id], channel = channels[id];
        if (allow[id] && !nextAllowed[id]) killVoices(id, at);
        set(channel.volume.gain, number(m.level, 0, 1, .5), at, immediate);
        set(channel.pan.pan, number(m.pan, -1, 1, 0), at, immediate);
        set(channel.gate.gain, nextAllowed[id] ? 1 : 0, at, immediate || !nextAllowed[id]);
        set(channel.reverb.gain, number(m.reverb, 0, 1, .2), at, immediate);
        set(channel.delay.gain, number(m.delay, 0, 1, .08), at, immediate);
        const tone = number(m.toneAmount, 0, 1, .58);
        let cutoff = id === 'bass' ? 350 + tone * 6200 : 650 + Math.pow(tone, .8) * 14500;
        if (id === 'drums' && toneIndex(id, m.tone) === 5) cutoff *= .46;
        set(channel.tone.frequency, Math.min(cutoff, context.sampleRate * .45), at, immediate);
      });
      allow = nextAllowed;
      const master = state.master || {};
      set(masterGain.gain, dbGain(number(master.volume, -60, 6, -3) + number(master.trim, -24, 12, 0)), at, immediate);
      set(masterTone.frequency, Math.min(900 + Math.pow(number(master.tone, 0, 1, .65), .75) * 17000, context.sampleRate * .45), at, immediate);
      const width = number(master.width, 0, 2, 1);
      [(.5 + width * .5), (.5 - width * .5), (.5 - width * .5), (.5 + width * .5)].forEach((value, index) => set(widthGains[index].gain, value, at, immediate));
      const compression = number(master.compression, 0, 1, 0);
      set(compressor.threshold, -12 - compression * 22, at, immediate);
      set(compressor.knee, 8, at, immediate);
      set(compressor.ratio, 1 + compression * 7, at, immediate);
      set(compressor.attack, .008, at, immediate); set(compressor.release, .18, at, immediate);
      set(limiter.threshold, master.limiter === false ? 0 : -1.5, at, immediate);
      set(limiter.knee, 0, at, immediate); set(limiter.ratio, master.limiter === false ? 1 : 20, at, immediate);
      set(limiter.attack, .001, at, immediate); set(limiter.release, .08, at, immediate);
      set(output.gain, state.bandEnabled === false ? 0 : 1, at, immediate || state.bandEnabled === false);
      const drive = number(master.saturation, 0, 1, 0);
      if (saturation._arrangiaDrive !== drive) {
        saturation._arrangiaDrive = drive;
        if (!drive) saturation.curve = null;
        else {
          const curve = new Float32Array(2048), amount = 1 + drive * 5;
          for (let i = 0; i < curve.length; i++) { const x = i * 2 / (curve.length - 1) - 1; curve[i] = Math.tanh(x * amount) / Math.sqrt(amount); }
          saturation.curve = curve; saturation.oversample = '2x';
        }
      }
      updateEffects(at, immediate);
    }

    function applySection(snapshot, barIndex, at) {
      const section = snapshot.bars[barIndex] && snapshot.bars[barIndex].musicians || {};
      IDS.forEach(id => { channels[id].section.gain.setValueAtTime(section[id] === false ? 0 : 1, Math.max(0, at)); });
    }

    function clearSectionAutomation(at) {
      IDS.forEach(id => channels[id].section.gain.cancelScheduledValues(at));
    }

    function wave(id, index) {
      const key = id + ':' + index;
      if (!waves.has(key)) {
        const values = HARMONICS[id][index % HARMONICS[id].length];
        const real = new Float32Array(values.length + 1), imag = new Float32Array(values.length + 1);
        values.forEach((value, i) => { imag[i + 1] = value; });
        waves.set(key, context.createPeriodicWave(real, imag));
      }
      return waves.get(key);
    }

    function finishVoice(record) {
      if (record.finished) return;
      record.finished = true;
      record.nodes.forEach(disconnect);
      record.sources.forEach(source => { source.onended = null; });
      voices.delete(record);
    }

    function releaseVoice(record, at) {
      if (record.finished || record.end <= at) return;
      record.end = Math.max(record.start, at);
      record.envelope.gain.cancelScheduledValues(at);
      record.envelope.gain.setValueAtTime(0, at);
      record.sources.forEach(source => stopSource(source, at));
      if (!offline && at <= context.currentTime + .001) finishVoice(record);
    }

    function killVoices(id, at = context.currentTime) {
      voices.forEach(record => { if (!id || record.musician === id) releaseVoice(record, at); });
    }

    function cancelFuture(at) {
      voices.forEach(record => { if (record.start >= at) releaseVoice(record, Math.max(context.currentTime, at - .001)); });
    }

    function schedule(event, at, snapshot = state) {
      const id = event.musician;
      if (!connected || !IDS.includes(id) || !allowedMusicians(snapshot)[id]) return null;
      if (!Number.isFinite(event.note) || !Number.isFinite(at)) return null;
      const m = snapshot.musicians[id], index = toneIndex(id, m.tone);
      const velocity = number(event.velocity, .001, 1, .65);
      const noteDuration = number(event.duration, .015, 12, .2);
      const start = Math.max(0, at);
      const pruneTime = offline ? start : context.currentTime;
      voices.forEach(record => { if (record.end <= pruneTime) voices.delete(record); });
      const concurrent = Array.from(voices).filter(record => record.musician === id && record.start <= start && record.end > start);
      if (concurrent.length >= POLYPHONY[id]) {
        concurrent.sort((a, b) => a.start - b.start);
        releaseVoice(concurrent[0], start);
      }

      const envelope = gain(0);
      const record = { musician: id, lane: event.lane, start, end: start + noteDuration, sources: [], nodes: [envelope], envelope, velocity, finished: false };
      const own = value => { node(value); record.nodes.push(value); return value; };
      const voiceGain = value => { const result = own(context.createGain()); result.gain.value = value; return result; };
      const voiceFilter = (type, cutoff, q = .7) => { const result = own(context.createBiquadFilter()); result.type = type; result.frequency.value = Math.min(cutoff, context.sampleRate * .44); result.Q.value = q; return result; };
      envelope.connect(channels[id].input);
      const connectSource = (source, target, amplitude = 1) => {
        const level = voiceGain(amplitude); source.connect(level); level.connect(target); record.sources.push(source); return source;
      };
      const oscillator = (hz, target, amplitude = 1, custom = null, type = 'sine') => {
        const source = own(context.createOscillator());
        source.frequency.value = Math.min(hz, context.sampleRate * .44);
        if (custom) source.setPeriodicWave(custom); else source.type = type;
        return connectSource(source, target, amplitude);
      };
      const noisy = (target, amplitude = 1) => {
        const source = own(context.createBufferSource()); source.buffer = noise; source.loop = true;
        return connectSource(source, target, amplitude);
      };

      if (id === 'drums') {
        const pitchScale = [1, .94, .9, 1.08, .82, .96][index % 6];
        const kitDecay = [1, 1.35, .62, .85, 1.1, .72][index % 6];
        const decay = clamp((.38 + number(m.decay, .01, 5, .72) * .88) * kitDecay, .25, 3.4);
        const release = number(m.release, .01, 10, .3) * .07;
        const attack = clamp(number(m.attack, .001, 2, .01) * .24, .001, .025);
        let length = .2, peak = .3;
        if (event.lane === 'kick') {
          length = .23 * decay + release; peak = .44;
          const body = oscillator(146 * pitchScale, envelope);
          body.frequency.setValueAtTime(146 * pitchScale, start);
          body.frequency.exponentialRampToValueAtTime(48 * pitchScale, start + .085 * decay);
          const click = voiceFilter('lowpass', 1900); click.connect(envelope); noisy(click, index === 4 ? .012 : .026);
        } else if (event.lane === 'snare') {
          length = .16 * decay + release; peak = index === 1 ? .23 : .31;
          const rattle = voiceFilter('bandpass', index === 1 ? 1800 : 2800, .6); rattle.connect(envelope); noisy(rattle, .88);
          oscillator(180 * pitchScale, envelope, .28, null, 'triangle');
        } else if (event.lane === 'closedHat' || event.lane === 'openHat') {
          length = (event.lane === 'closedHat' ? .055 : .29) * decay + release * .35; peak = event.lane === 'closedHat' ? .105 : .095;
          const hat = voiceFilter('highpass', Math.min(6500 * pitchScale, context.sampleRate * .3), .6); hat.connect(envelope); noisy(hat);
          oscillator(7100 * pitchScale, hat, .15, null, 'square');
        } else if (event.lane === 'clap') {
          length = .17 * decay + release; peak = .26;
          const hands = voiceFilter('bandpass', 1700, .8); hands.connect(envelope); noisy(hands);
        } else if (event.lane === 'tom') {
          length = .26 * decay + release; peak = .30;
          const body = oscillator(165 * pitchScale, envelope);
          body.frequency.setValueAtTime(165 * pitchScale, start);
          body.frequency.exponentialRampToValueAtTime(78 * pitchScale, start + .15);
          oscillator(250 * pitchScale, envelope, .09);
        } else {
          length = .72 * decay + release; peak = .075;
          const metal = voiceFilter('highpass', 3900, .6); metal.connect(envelope); noisy(metal, .85);
          [2870, 4490, 6190].forEach(hz => oscillator(hz * pitchScale, metal, .11, null, 'square'));
        }
        length = clamp(length, .025, 4);
        record.end = start + length + .01;
        const amplitude = peak * velocity * (index === 1 ? .8 : 1);
        envelope.gain.setValueAtTime(ZERO, start);
        envelope.gain.linearRampToValueAtTime(amplitude, start + Math.min(attack, event.lane === 'clap' ? .002 : length * .2));
        if (event.lane === 'clap' && length > .08) {
          envelope.gain.exponentialRampToValueAtTime(amplitude * .12, start + .011);
          envelope.gain.linearRampToValueAtTime(amplitude * .8, start + .016);
          envelope.gain.exponentialRampToValueAtTime(amplitude * .12, start + .025);
          envelope.gain.linearRampToValueAtTime(amplitude * .7, start + .032);
        }
        envelope.gain.exponentialRampToValueAtTime(ZERO, start + length);
        envelope.gain.setValueAtTime(0, record.end);
      } else {
        const hz = frequency(event.note);
        const tone = number(m.toneAmount, 0, 1, .58);
        const config = {
          bass: { amplitude: .235, attack: .55, decay: .82, sustain: .28, cutoff: 1000, bright: 5500 },
          piano: { amplitude: .108, attack: .38, decay: 1.0, sustain: .17, cutoff: 1700, bright: 9000 },
          guitar: { amplitude: .094, attack: .27, decay: .60, sustain: .12, cutoff: 1700, bright: 9500 },
          organ: { amplitude: .064, attack: 1.4, decay: .30, sustain: .88, cutoff: 2100, bright: 10000 },
          lead: { amplitude: .142, attack: 1.0, decay: .65, sustain: .60, cutoff: 1800, bright: 8500 }
        }[id];
        let attack = Math.min(noteDuration * .8, number(m.attack, .001, 2, .01) * config.attack);
        if ((id === 'bass' && index === 2) || (id === 'organ' && index === 5)) attack = Math.max(attack, .035);
        attack = clamp(attack, .001, 1.8);
        let decay = number(m.decay, .01, 5, .72) * config.decay;
        if (id === 'guitar' && index === 3) decay *= .26;
        if (id === 'piano' && index === 4) decay *= .65;
        const hold = Math.max(noteDuration, attack + .008);
        const release = number(m.release, .01, 10, .3) * (id === 'bass' ? .55 : id === 'guitar' ? .75 : 1);
        record.end = start + hold + release + .015;
        const amplitude = config.amplitude * velocity;
        const bright = voiceFilter('lowpass', config.cutoff + tone * config.bright, .65);
        bright.connect(envelope);
        const upper = Math.min(config.cutoff + tone * config.bright, context.sampleRate * .44);
        const lower = Math.max(hz * 2, upper * (id === 'organ' ? .94 : .38));
        bright.frequency.setValueAtTime(upper, start);
        bright.frequency.exponentialRampToValueAtTime(Math.min(lower, context.sampleRate * .44), start + Math.max(.02, Math.min(hold, decay)));
        oscillator(hz, bright, 1, wave(id, index));
        if (id === 'piano') oscillator(hz * (index === 3 ? 2.71 : 2.003), bright, index === 3 ? .21 : .11);
        if (id === 'guitar' && index === 5) oscillator(hz * .997, bright, .18, null, 'sawtooth');
        if (id === 'organ') oscillator(hz * .5, bright, index === 3 ? .10 : .24);
        if (id === 'lead' && index === 5) oscillator(hz * 2.76, bright, .32);
        if (id === 'bass' && index === 4) oscillator(hz * 4, bright, .12);
        const heldLevel = id === 'organ' || id === 'lead'
          ? amplitude * config.sustain
          : amplitude * Math.max(.035, Math.exp(-Math.max(0, hold - attack) / Math.max(.02, decay) * 1.7));
        envelope.gain.setValueAtTime(ZERO, start);
        envelope.gain.linearRampToValueAtTime(amplitude, start + attack);
        if (id === 'organ' || id === 'lead') {
          const decayEnd = Math.min(hold, attack + Math.max(.01, decay));
          envelope.gain.exponentialRampToValueAtTime(Math.max(ZERO, heldLevel), start + decayEnd);
          if (decayEnd < hold) envelope.gain.setValueAtTime(Math.max(ZERO, heldLevel), start + hold);
        } else envelope.gain.exponentialRampToValueAtTime(Math.max(ZERO, heldLevel), start + hold);
        envelope.gain.exponentialRampToValueAtTime(ZERO, start + hold + release);
        envelope.gain.setValueAtTime(0, record.end);
      }

      let remaining = record.sources.length;
      record.sources.forEach(source => {
        source.onended = function () { if (--remaining <= 0) finishVoice(record); };
        if (source.buffer) {
          const offset = ((finite(event.note) * 37 + finite(event.step) * 83 + finite(event.barIndex) * 19) % 997) / 997;
          source.start(start, offset);
        } else source.start(start);
        source.stop(record.end);
      });
      voices.add(record); scheduledTotal++;
      return record;
    }

    function samples() {
      if (!connected) return { left: new Float32Array(1024), right: new Float32Array(1024) };
      analyserL.getFloatTimeDomainData(meterLeft); analyserR.getFloatTimeDomainData(meterRight);
      return { left: meterLeft.slice(), right: meterRight.slice() };
    }

    function measure(data) {
      let peak = 0, energy = 0;
      for (let i = 0; i < data.length; i++) { const value = Number.isFinite(data[i]) ? data[i] : 0; peak = Math.max(peak, Math.abs(value)); energy += value * value; }
      return { peak, rms: Math.sqrt(energy / Math.max(1, data.length)) };
    }

    function telemetry() {
      const data = samples(), l = measure(data.left), r = measure(data.right), activity = {};
      IDS.forEach(id => {
        if (!connected || !allow[id]) { activity[id] = 0; return; }
        const channel = channels[id]; channel.analyser.getFloatTimeDomainData(channel.meter);
        activity[id] = measure(channel.meter).peak;
      });
      return { left: l.peak, right: r.peak, peakL: l.peak, peakR: r.peak, rmsL: l.rms, rmsR: r.rms, clip: l.peak >= .999 || r.peak >= .999, activity };
    }

    function counts(now = context.currentTime) {
      let active = 0, scheduled = 0;
      if (connected) voices.forEach(record => {
        if (!record.finished && record.end > now) {
          scheduled++;
          if (record.start <= now && allow[record.musician]) active++;
        }
      });
      return { activeVoiceCount: active, voiceCount: active, scheduledVoiceCount: scheduled, totalScheduled: scheduledTotal, graphConnected: connected };
    }

    function destroy() {
      if (!connected) return;
      connected = false;
      const now = context.currentTime;
      output.gain.cancelScheduledValues(now); output.gain.setValueAtTime(0, now);
      voices.forEach(record => {
        record.sources.forEach(source => { source.onended = null; stopSource(source, now); });
        record.finished = true;
      });
      sustainedSources.forEach(source => { source.onended = null; stopSource(source, now); });
      nodes.forEach(value => { try { value.disconnect(); } catch (_) { /* Detached node. */ } });
      nodes.clear(); voices.clear(); sustainedSources.clear(); waves.clear();
      effects = null;
    }

    clearEffects(0);
    update(initialState, 0, true);
    return {
      schedule, update, applySection, clearSectionAutomation, cancelFuture, killVoices, samples, telemetry, counts, destroy,
      fadeAt(end) {
        const at = Math.max(0, end - .02);
        output.gain.setValueAtTime(initialState.bandEnabled === false ? 0 : 1, at);
        output.gain.linearRampToValueAtTime(0, end);
      }
    };
  }

  A.createAudioPreview = function createAudioPreview(store, callbacks = {}) {
    if (!store || typeof store.getState !== 'function' || typeof store.subscribe !== 'function') throw new TypeError('An ARRANGIA store is required.');
    let state = store.getState(); assertState(state);
    let context = null, graph = null, timer = null, pendingStart = null;
    let playing = false, disposed = false, generation = 0, error = null;
    let windows = [], nextTelemetry = 0, statusKey = '', lastPosition = { barIndex: 0, step: 0, cycle: 0 };
    let voicesKey = voiceSignature(state), mixKey = mixSignature(state);
    let lastMeters = { left: 0, right: 0, peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clip: false, activity: Object.fromEntries(IDS.map(id => [id, 0])) };

    const hasHost = () => typeof store.isEngineConnected === 'function' && store.isEngineConnected();
    function position(now) {
      if (!playing || !windows.length) return lastPosition;
      const current = windows.find(w => now >= w.start && now < w.start + w.duration) || (now < windows[0].start ? windows[0] : windows[windows.length - 1]);
      return { barIndex: current.barIndex, step: clamp(Math.floor((now - current.start) / current.stepDuration), 0, 15), cycle: current.cycle };
    }
    function getStatus() {
      const current = position(context ? context.currentTime : 0);
      const counts = graph ? graph.counts() : { activeVoiceCount: 0, voiceCount: 0, scheduledVoiceCount: 0, totalScheduled: 0, graphConnected: false };
      return { playing, pending: Boolean(pendingStart), ...current, bpm: A.scoreTiming(state).bpm,
        contextState: context ? context.state : 'uninitialized', error, disposed, ...counts };
    }
    function notifyStatus() {
      const status = getStatus();
      const key = JSON.stringify([status.playing, status.pending, status.contextState, status.error, status.disposed]);
      if (key !== statusKey) { statusKey = key; quietCall(callbacks.onStatus, status); }
    }
    function emitTelemetry(force = false) {
      if (graph && playing) lastMeters = graph.telemetry();
      else lastMeters = { left: 0, right: 0, peakL: 0, peakR: 0, rmsL: 0, rmsR: 0, clip: false, activity: Object.fromEntries(IDS.map(id => [id, 0])) };
      const status = getStatus();
      quietCall(callbacks.onTelemetry, { ...lastMeters, ...status });
      if (force) notifyStatus();
    }
    function stop() {
      generation++;
      pendingStart = null;
      playing = false;
      if (timer !== null) { global.clearInterval(timer); timer = null; }
      if (graph) { graph.destroy(); graph = null; }
      windows = []; lastPosition = { barIndex: 0, step: 0, cycle: 0 };
      emitTelemetry(true);
    }
    function fail(message) { error = String(message || 'The browser audio preview could not start.'); stop(); }
    function makeWindow(barIndex, cycle, start) {
      const score = A.scoreBar(state, barIndex, { cycle });
      if (!score || !Number.isFinite(score.duration) || score.duration <= 0 || !Array.isArray(score.events)) throw new Error('The score scheduler returned an invalid bar.');
      graph.applySection(state, barIndex, Math.max(start, context.currentTime));
      return { barIndex, cycle, start, duration: score.duration, stepDuration: score.stepDuration, events: score.events, scheduled: new Set() };
    }
    function rebuildRemaining(previous) {
      if (!playing || !context || !graph || !windows.length) return;
      const now = context.currentTime;
      const current = windows.find(w => now >= w.start && now < w.start + w.duration) || windows[0];
      const fraction = clamp((now - current.start) / current.duration, 0, .999999);
      const timing = A.scoreTiming(state);
      const barIndex = current.barIndex % state.bars.length;
      const changedTiming = previous.bpm !== state.bpm || previous.meter !== state.meter;
      const start = now < current.start ? current.start : changedTiming ? now - fraction * timing.barDuration : current.start;
      graph.cancelFuture(now + .003);
      graph.clearSectionAutomation(now);
      windows = [makeWindow(barIndex, current.cycle, start)];
      windows[0].events.forEach((event, index) => { if (start + event.time < now + .003) windows[0].scheduled.add(index); });
      tick();
    }
    function tick() {
      if (!playing || !context || !graph) return;
      if (hasHost()) { stop(); return; }
      if (context.state !== 'running') { notifyStatus(); return; }
      try {
        const now = context.currentTime, horizon = now + LOOKAHEAD;
        if (!windows.length) windows = [makeWindow(0, 0, now + .025)];
        let first = windows[0];
        if (now > first.start + first.duration * 3) {
          // A throttled/background tab skips expired bars instead of emitting a burst of late notes.
          const skip = Math.floor((now - first.start) / first.duration);
          const absolute = first.cycle * state.bars.length + first.barIndex + skip;
          graph.clearSectionAutomation(now);
          windows = [makeWindow(absolute % state.bars.length, Math.floor(absolute / state.bars.length), first.start + skip * first.duration)];
        }
        while (windows.length > 1 && windows[0].start + windows[0].duration <= now) windows.shift();
        let last = windows[windows.length - 1];
        while (last.start + last.duration < horizon) {
          const index = (last.barIndex + 1) % state.bars.length;
          const cycle = last.cycle + (index === 0 ? 1 : 0);
          last = makeWindow(index, cycle, last.start + last.duration); windows.push(last);
        }
        windows.forEach(w => w.events.forEach((event, index) => {
          if (w.scheduled.has(index)) return;
          const time = w.start + event.time;
          if (time < now - .012) { w.scheduled.add(index); return; }
          if (time <= horizon) { graph.schedule(event, Math.max(time, now + .002), state); w.scheduled.add(index); }
        }));
        lastPosition = position(now);
        if (now >= nextTelemetry) { nextTelemetry = now + .05; emitTelemetry(); }
      } catch (problem) { fail(problem.message); }
    }

    const unsubscribe = store.subscribe(nextState => {
      const previous = state; state = nextState;
      const nextVoices = voiceSignature(state), nextMix = mixSignature(state);
      if (playing && graph) {
        try {
          if (nextMix !== mixKey) graph.update(state);
          if (nextVoices !== voicesKey) rebuildRemaining(previous);
        } catch (problem) { fail(problem.message); }
      }
      voicesKey = nextVoices; mixKey = nextMix;
    });

    function start() {
      if (disposed) { error = 'This preview has been disposed.'; notifyStatus(); return Promise.resolve(false); }
      if (hasHost()) { error = 'A native engine is connected; use its transport.'; stop(); return Promise.resolve(false); }
      if (playing && context && context.state === 'running') return Promise.resolve(true);
      if (playing) stop();
      if (pendingStart) return pendingStart.promise;
      const request = { token: ++generation, promise: null };
      pendingStart = request; error = null; notifyStatus();
      request.promise = (async function () {
        const AudioContext = global.AudioContext || global.webkitAudioContext;
        if (typeof AudioContext !== 'function') throw new Error('Web Audio is not available in this browser.');
        if (!context || context.state === 'closed') {
          context = new AudioContext({ latencyHint: 'interactive' });
          context.onstatechange = function () {
            if (playing && context.state !== 'running') {
              error = 'Audio was suspended. Press Play to resume the preview.';
              stop();
            } else notifyStatus();
          };
        }
        if (context.state !== 'running') {
          let timeout;
          try {
            await Promise.race([context.resume(), new Promise((_, reject) => { timeout = global.setTimeout(() => reject(new Error('Audio could not resume. Press Play again in this browser.')), 4000); })]);
          } finally { if (timeout) global.clearTimeout(timeout); }
        }
        if (disposed || generation !== request.token || hasHost()) return false;
        if (context.state !== 'running') throw new Error('The audio context is not running.');
        state = store.getState(); assertState(state);
        graph = createGraph(context, state);
        playing = true; pendingStart = null; windows = []; nextTelemetry = 0;
        voicesKey = voiceSignature(state); mixKey = mixSignature(state);
        tick();
        if (!playing) return false;
        timer = global.setInterval(tick, TICK_MS);
        notifyStatus();
        return true;
      })().catch(problem => {
        if (generation === request.token) fail(problem.message);
        return false;
      }).finally(() => {
        if (pendingStart === request) pendingStart = null;
        notifyStatus();
      });
      return request.promise;
    }

    function dispose() {
      if (disposed) return;
      disposed = true; stop(); unsubscribe();
      if (context) {
        context.onstatechange = null;
        try { const result = context.close(); if (result && result.catch) result.catch(() => {}); } catch (_) { /* Already closed. */ }
      }
      notifyStatus();
    }

    return {
      start, stop, dispose, getStatus,
      readOutput: () => graph ? graph.samples() : { left: new Float32Array(1024), right: new Float32Array(1024) },
      getDiagnostics: () => ({ ...getStatus(), ...(graph ? graph.telemetry() : lastMeters) })
    };
  };

  A.renderPreview = async function renderPreview(input, options = {}) {
    const snapshot = copy(input);
    const state = typeof A.validateSession === 'function' ? A.validateSession(snapshot) : snapshot;
    assertState(state);
    const OfflineAudioContext = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (typeof OfflineAudioContext !== 'function') throw new Error('Offline audio rendering is not available in this browser.');
    function option(name, fallback, min, max, integer = false) {
      const value = options[name] === undefined ? fallback : Number(options[name]);
      if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
        throw new RangeError(name + ' must be ' + (integer ? 'an integer ' : '') + 'between ' + min + ' and ' + max + '.');
      }
      return value;
    }
    const bars = option('bars', state.bars.length, 1, 64, true);
    const sampleRate = option('sampleRate', 22050, 8000, 48000, true);
    const tail = option('tail', .5, 0, 10);
    const maxSeconds = option('maxSeconds', MAX_RENDER_SECONDS, .05, MAX_RENDER_SECONDS);
    const timing = A.scoreTiming(state);
    const duration = timing.barDuration * bars + tail;
    if (!Number.isFinite(duration) || duration <= 0 || duration > maxSeconds) throw new RangeError('This preview exceeds the requested rendering duration limit.');
    const frames = Math.ceil(duration * sampleRate);
    if (frames > 4320000) throw new RangeError('The preview would allocate too many audio frames.');
    const context = new OfflineAudioContext(2, frames, sampleRate);
    const graph = createGraph(context, state, { offline: true });
    let eventCount = 0, start = 0;
    try {
      for (let bar = 0; bar < bars; bar++) {
        const index = bar % state.bars.length, cycle = Math.floor(bar / state.bars.length);
        const score = A.scoreBar(state, index, { cycle });
        graph.applySection(state, index, start);
        eventCount += score.events.length;
        if (eventCount > MAX_RENDER_EVENTS) throw new RangeError('This preview contains too many simultaneous rendering tasks.');
        score.events.forEach(event => graph.schedule(event, start + event.time, state));
        start += score.duration;
      }
      graph.fadeAt(duration);
      const buffer = await context.startRendering();
      return buffer;
    } finally {
      // Offline nodes stay connected until rendering has completed. Polyphony is
      // managed by note intervals, never by the count of all scheduled future notes.
      graph.destroy();
    }
  };
})(globalThis);
