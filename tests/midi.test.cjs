/* Decode the delivered file independently and inspect MIDI events and duration. */
const test = require('node:test');
const assert = require('node:assert/strict');
require('../src/data.js');
require('../src/model.js');
require('../src/score.js');
require('../src/midi.js');
const A=globalThis.Arrangia;
function parse(bytes) {
  const b=Buffer.from(bytes);
  assert.equal(b.toString('ascii',0,4),'MThd');
  assert.equal(b.readUInt32BE(4),6);
  assert.equal(b.readUInt16BE(8),1);
  const count=b.readUInt16BE(10),ppq=b.readUInt16BE(12);
  let p=14;
  const tracks=[];
  for(let n=0;n<count;n++){
    assert.equal(b.toString('ascii',p,p+4),'MTrk');
    const end=p+8+b.readUInt32BE(p+4);p+=8;
    assert.ok(end<=b.length);
    let tick=0,lastStatus=0;
    const events=[];
    function vlq(){let value=0;for(let i=0;i<4;i++){assert.ok(p<end);const byte=b[p++];value=value*128+(byte&127);if(byte<128)return value;}throw new Error('Invalid VLQ');}
    while(p<end){
      tick+=vlq();let status=b[p++];
      if(status<128){p--;status=lastStatus;}else if(status<240)lastStatus=status;
      if(status===255){const type=b[p++],length=vlq();assert.ok(p+length<=end);events.push({tick,type,data:[...b.subarray(p,p+length)]});p+=length;if(type===47){assert.equal(p,end);break;}}
      else{assert.ok(status>=128&&status<240);const size=[192,208].includes(status&240)?1:2;const data=[...b.subarray(p,p+size)];p+=size;assert.ok(data.every(v=>v<128));events.push({tick,status,channel:status&15,data});}
    }
    assert.equal(events.at(-1).type,47);assert.equal(p,end);tracks.push(events);
  }
  assert.equal(p,b.length);
  return {ppq,tracks};
}
const on=track=>track.filter(e=>(e.status&240)===144&&e.data[1]>0);
function assertBalanced(track){
  const active=new Set();
  for(const event of track){
    if(!event.status)continue;
    const key=event.channel+':'+event.data[0],kind=event.status&240;
    if(kind===144&&event.data[1]>0){assert.ok(!active.has(key),'overlapping note-on: '+key);active.add(key);}
    if(kind===128||(kind===144&&event.data[1]===0)){assert.ok(active.has(key),'unpaired note-off: '+key);active.delete(key);}
  }
  assert.equal(active.size,0,'hanging notes');
}
test('export is a complete type1 MIDI file with conductor and six independently routed tracks',()=>{
  const state=A.createInitialState(),before=JSON.stringify(state);
  const {ppq,tracks}=parse(A.exportMIDI(state));
  assert.equal(ppq,480);assert.equal(tracks.length,7);assert.equal(JSON.stringify(state),before);
  const tempo=tracks[0].find(e=>e.type===81).data;
  assert.equal((tempo[0]<<16)|(tempo[1]<<8)|tempo[2],Math.round(60000000/116));
  assert.deepEqual(tracks[0].find(e=>e.type===88).data,[4,2,24,8]);
  assert.deepEqual(tracks[0].filter(e=>e.type===6).map(e=>e.tick),[0,1920,3840,5760]);
  const names=tracks.slice(1).map(t=>Buffer.from(t.find(e=>e.type===3).data).toString());
  assert.deepEqual(names,['Drums','Bass','Piano','Guitar','Organ','Lead']);
  const channels=[9,1,2,3,4,5];
  tracks.slice(1).forEach((t,i)=>{assert.ok(on(t).length>0);assert.ok(on(t).every(e=>e.channel===channels[i]));assertBalanced(t);assert.equal(t.at(-1).tick,7680);});
});
test('meter, note positions and arrangement length are encoded as musical ticks at every tempo',()=>{
  for(const [meter,numerator,power,duration] of [['3/4',3,2,1440],['6/8',6,3,1440],['5/4',5,2,2400],['7/8',7,3,1680]]){
    const s=A.createInitialState();s.meter=meter;s.bars=[A.createBar('C')];s.bpm=273;s.chemistry.humanize=0;s.chemistry.swing=0;s.performance.tightness=1;
    const {tracks}=parse(A.exportMIDI(s));
    assert.deepEqual(tracks[0].find(e=>e.type===88).data,[numerator,power,24,8]);
    tracks.forEach(t=>assert.equal(t.at(-1).tick,duration));
    const kick=on(tracks[1]).filter(e=>e.data[0]===36);
    assert.equal(kick[0].tick,0);
    assert.ok(kick.some(e=>Math.abs(e.tick-duration/2)<=1));
  }
});
test('MIDI-only octave, velocity, tessitura and channel affect exported notes; external source still exports',()=>{
  const s=A.createInitialState();s.musicians.piano.solo=true;s.musicians.piano.source='external';
  s.musicians.piano.pan=-1;s.musicians.piano.level=.5;
  const baseline=on(parse(A.exportMIDI(s)).tracks[3]);assert.ok(baseline.length);
  s.musicians.piano.octave=1;s.musicians.piano.velocity=.5;s.musicians.piano.midiChannel=14;
  const track=parse(A.exportMIDI(s)).tracks[3],notes=on(track);
  assert.deepEqual(notes.map(e=>e.data[0]),baseline.map(e=>e.data[0]+12));
  notes.forEach((e,i)=>{assert.equal(e.channel,13);assert.ok(Math.abs(e.data[1]-baseline[i].data[1]*.5)<=1);});
  assert.ok(track.some(e=>(e.status&240)===176&&e.data[0]===10&&e.data[1]===0));
  s.musicians.piano.minNote=60;s.musicians.piano.maxNote=71;
  const folded=parse(A.exportMIDI(s)).tracks[3];assert.ok(on(folded).every(e=>e.data[0]>=60&&e.data[0]<=71));assertBalanced(folded);
  s.musicians.piano.velocity=0;assert.equal(on(parse(A.exportMIDI(s)).tracks[3]).length,0);
});
test('mute/solo/section masks and Band silence prevent exported notes without corrupting tracks',()=>{
  const s=A.createInitialState();s.musicians.bass.solo=true;
  let tracks=parse(A.exportMIDI(s)).tracks;
  assert.ok(on(tracks[2]).length>0);[1,3,4,5,6].forEach(i=>assert.equal(on(tracks[i]).length,0));
  s.bars.forEach(b=>b.musicians.bass=false);
  tracks=parse(A.exportMIDI(s)).tracks;assert.ok(tracks.every(t=>on(t).length===0));
  s.bars.forEach(b=>b.musicians.bass=true);s.musicians.bass.mute=true;
  assert.ok(parse(A.exportMIDI(s)).tracks.every(t=>on(t).length===0));
  s.musicians.bass.mute=false;s.bandEnabled=false;
  assert.ok(parse(A.exportMIDI(s)).tracks.every(t=>on(t).length===0));
});
test('long dense arrangements have valid chunk lengths, retriggers and balanced note-offs',()=>{
  const s=A.createInitialState();s.bars=Array.from({length:64},(_,i)=>A.createBar(i%2?'Bbmaj9':'G13',i));
  s.bpm=20;s.musicians.piano.minNote=60;s.musicians.piano.maxNote=71;
  for(const id of Object.keys(s.patterns))s.patterns[id].fill(127);
  const bytes=A.exportMIDI(s),result=parse(bytes);
  result.tracks.forEach(t=>{assert.equal(t.at(-1).tick,64*1920);assertBalanced(t);});
  assert.ok(bytes.length>20000);assert.deepEqual(bytes,A.exportMIDI(s));
});
test('export validation never contacts an attached native host or changes its session',()=>{
  const received=[];const disconnect=A.connectEngine({dispatch:command=>received.push(command)});
  try{const before=received.length;A.exportMIDI(A.createInitialState());assert.equal(received.length,before);assert.throws(()=>A.exportMIDI({version:1}));}
  finally{disconnect();}
});
