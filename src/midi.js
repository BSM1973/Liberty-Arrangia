/* Standard MIDI File type 1, generated from the same score as the audio preview. */
(function (global) {
  'use strict';
  const A = global.Arrangia = global.Arrangia || {};
  const PPQ = 480;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const ascii = text => Array.from(String(text).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, '?'), c => c.charCodeAt(0));
  const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  function variable(value) {
    if (!Number.isInteger(value) || value < 0 || value > 0x0fffffff) throw new RangeError('MIDI time is out of range.');
    const bytes = [value & 127];
    while ((value = Math.floor(value / 128)) > 0) bytes.unshift((value & 127) | 128);
    return bytes;
  }
  const meta = (type, bytes) => [255, type, ...variable(bytes.length), ...bytes];
  const named = (type, text) => meta(type, ascii(text));
  function track(events, endTick) {
    // Note-offs precede retriggers. Meta and channel controls precede notes.
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    let last = 0;
    const body = [];
    for (const event of events) {
      body.push(...variable(event.tick - last), ...event.bytes);
      last = event.tick;
    }
    body.push(...variable(Math.max(0, endTick - last)), 255, 47, 0);
    return [...ascii('MTrk'), ...u32(body.length), ...body];
  }
  function midiPitch(note, musician) {
    let n = Math.round(note + musician.octave * 12);
    // The user's MIDI tessitura folds by octaves, preserving chord tones.
    while (n < musician.minNote) n += 12;
    while (n > musician.maxNote) n -= 12;
    return n >= musician.minNote && n <= musician.maxNote && n >= 0 && n <= 127 ? n : null;
  }
  A.exportMIDI = function exportMIDI(input) {
    // Reuse the model's validation without touching the displayed session.
    const state = A.validateSession(input);
    const [numerator, denominator] = state.meter.split('/').map(Number);
    const timing = A.scoreTiming(state);
    const ticksPerSecond = PPQ * state.bpm / 60;
    const barTicks = PPQ * numerator * 4 / denominator;
    const endTick = Math.round(barTicks * state.bars.length);
    const micros = Math.round(60000000 / state.bpm);
    const conductor = [
      {tick:0,order:0,bytes:named(3,state.sessionName)},
      {tick:0,order:0,bytes:meta(81,[(micros>>>16)&255,(micros>>>8)&255,micros&255])},
      {tick:0,order:0,bytes:meta(88,[numerator,Math.log2(denominator),24,8])}
    ];
    state.bars.forEach((bar,i)=>conductor.push({tick:Math.round(i*barTicks),order:0,bytes:named(6,bar.section+' | '+bar.chord)}));
    // A file exports every enabled part regardless of internal/external destination.
    // Mute, solo, Band and per-bar exclusions retain their musical meaning.
    const scoreState = JSON.parse(JSON.stringify(state));
    A.MUSICIANS.forEach(m => {scoreState.musicians[m.id].source='internal';});
    const notes = Object.fromEntries(A.MUSICIANS.map(m=>[m.id,[]]));
    for (let barIndex=0;barIndex<state.bars.length;barIndex++) {
      const score = A.scoreBar(scoreState,barIndex);
      for (const event of score.events) {
        const musician=state.musicians[event.musician];
        const note=midiPitch(event.note,musician);
        const velocity=clamp(Math.round(event.velocity*127*musician.velocity),0,127);
        if(note===null||velocity===0)continue;
        const start=clamp(Math.round((barIndex*timing.barDuration+event.time)*ticksPerSecond),0,endTick-1);
        const end=clamp(Math.round((barIndex*timing.barDuration+event.time+event.duration)*ticksPerSecond),start+1,endTick);
        notes[event.musician].push({start,end,note,velocity});
      }
    }
    const tracks=[track(conductor,endTick)];
    for (const definition of A.MUSICIANS) {
      const musician=state.musicians[definition.id];
      const channel=musician.midiChannel-1;
      const events=[
        {tick:0,order:0,bytes:named(3,definition.name)},
        {tick:0,order:1,bytes:[176|channel,7,Math.round(musician.level*127)]},
        {tick:0,order:1,bytes:[176|channel,10,Math.round((musician.pan+1)*63.5)]}
      ];
      const byPitch=new Map();
      notes[definition.id].sort((a,b)=>a.start-b.start||a.note-b.note);
      const unique=[];
      for (const note of notes[definition.id]) {
        const previous=byPitch.get(note.note);
        if(previous&&previous.start===note.start){
          previous.end=Math.max(previous.end,note.end);
          previous.velocity=Math.max(previous.velocity,note.velocity);
          continue;
        }
        if(previous&&previous.end>note.start)previous.end=note.start;
        unique.push(note);byPitch.set(note.note,note);
      }
      for (const note of unique) {
        events.push({tick:note.start,order:3,bytes:[144|channel,note.note,note.velocity]});
        events.push({tick:note.end,order:2,bytes:[128|channel,note.note,0]});
      }
      tracks.push(track(events,endTick));
    }
    const output=[...ascii('MThd'),0,0,0,6,0,1,0,tracks.length,(PPQ>>>8)&255,PPQ&255];
    // Avoid spread argument limits when exporting long arrangements.
    for(const bytes of tracks)for(const byte of bytes)output.push(byte);
    return new Uint8Array(output);
  };
})(globalThis);
