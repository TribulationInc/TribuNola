'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Core=require('../web/nola-core.js');

function almost(a,b,eps=1e-10){ assert.ok(Math.abs(a-b)<=eps,`${a} != ${b}`); }

test('legacy v1 track loads without gate/offset injection and serializes as v1',()=>{
  const raw={version:1,name:'LEGACY',bpm:82,tracks:[{
    id:1,name:'MT40 BASS',player:'mt40-bass',length:16,output:'device',volume:.85,baseNote:50,
    steps:[{on:true,velocity:100,note:49},{on:false}]
  }]};
  const song=Core.sanitizeSong(raw);
  assert.equal(song.tracks[0].cells[0].length,16);
  assert.equal(song.tracks[0].cells[0].steps[0].gate,undefined);
  assert.deepEqual(song.tracks[0].cells[0].steps[1],{on:false});
  const saved=Core.toSerializableSong(song);
  assert.equal(saved.version,1);
  assert.equal(saved.tracks[0].length,16);
  assert.equal(saved.tracks[0].cells,undefined);
});

test('gate 4 creates one note-on and one note-off four steps later',()=>{
  const ev=Core.makeNoteEvent({id:'e1',trackId:1,note:42,velocity:112,stepIndex:0,bpm:120,swing:.5,gate:4,originTime:0,originStep:0});
  const messages=Core.noteMessages(ev);
  assert.equal(messages.length,2);
  assert.equal(messages[0].type,'note-on');
  assert.equal(messages[1].type,'note-off');
  almost(messages[1].at-messages[0].at,4*Core.stepSeconds(120));
  assert.equal(messages[0].eventId,messages[1].eventId);
});

test('monophonic retrigger truncates the prior instance, not the new one',()=>{
  const a=Core.makeNoteEvent({id:'old',trackId:1,note:42,velocity:100,stepIndex:0,bpm:120,swing:.5,gate:4,originTime:0,originStep:0});
  const b=Core.makeNoteEvent({id:'new',trackId:1,note:45,velocity:100,stepIndex:2,bpm:120,swing:.5,gate:2,originTime:0,originStep:0});
  const out=Core.resolveMonophonicWindows([a,b]);
  assert.equal(out[0].id,'old');
  assert.equal(out[1].id,'new');
  almost(out[0].end,out[1].start);
  assert.ok(out[1].end>out[1].start);
});

test('legato overlap does not truncate previous semantic window',()=>{
  const a=Core.makeNoteEvent({id:'old',trackId:1,note:42,velocity:100,stepIndex:0,bpm:120,swing:.5,gate:4,originTime:0,originStep:0});
  const b=Core.makeNoteEvent({id:'new',trackId:1,note:45,velocity:100,stepIndex:2,bpm:120,swing:.5,gate:4,legato:true,originTime:0,originStep:0});
  const out=Core.resolveMonophonicWindows([a,b]);
  almost(out[0].end,a.end);
});


test('gate can cross loop boundary and retrigger at loop start truncates safely',()=>{
  const bpm=120;
  const crossing=Core.makeNoteEvent({id:'cross',trackId:1,note:42,velocity:100,stepIndex:15,bpm,swing:.5,gate:4,originTime:0,originStep:0});
  const nextLoop=Core.makeNoteEvent({id:'loop',trackId:1,note:45,velocity:100,stepIndex:16,bpm,swing:.5,gate:1,originTime:0,originStep:0});
  assert.ok(crossing.end>nextLoop.start);
  const planned=Core.resolveMonophonicWindows([crossing,nextLoop]);
  almost(planned[0].end,nextLoop.start);
});

test('gate ending exactly at pattern boundary lands on boundary time',()=>{
  const bpm=120;
  const ev=Core.makeNoteEvent({id:'edge',trackId:1,note:42,velocity:100,stepIndex:15,bpm,swing:.5,gate:1,originTime:0,originStep:0});
  almost(ev.end,Core.straightStepTime(0,0,16,bpm));
});

test('positive and negative offset move events by a fraction of one step',()=>{
  const d=Core.stepSeconds(100);
  const base=Core.eventStartTime(0,0,8,100,.5,0);
  almost(Core.eventStartTime(0,0,8,100,.5,.10)-base,.10*d);
  almost(Core.eventStartTime(0,0,8,100,.5,-.10)-base,-.10*d);
});

test('swing delays odd subdivisions without moving pair/downbeat boundaries',()=>{
  const bpm=120,d=Core.stepSeconds(bpm);
  almost(Core.eventStartTime(0,0,0,bpm,.60,0),0);
  almost(Core.eventStartTime(0,0,1,bpm,.60,0),2*.60*d);
  almost(Core.eventStartTime(0,0,2,bpm,.60,0),2*d);
  almost(Core.eventStartTime(0,0,4,bpm,.60,0),4*d);
});


test('offset bounds preserve chronological step order at maximum swing',()=>{
  const bpm=120;
  const oddLate=Core.eventStartTime(0,0,1,bpm,.75,Core.MAX_OFFSET);
  const nextEvenEarly=Core.eventStartTime(0,0,2,bpm,.75,Core.MIN_OFFSET);
  assert.ok(oddLate<nextEvenEarly,`${oddLate} should remain before ${nextEvenEarly}`);
});

test('track swing overrides song swing',()=>{
  assert.equal(Core.effectiveSwing(.58,.54),.58);
  assert.equal(Core.effectiveSwing(undefined,.54),.54);
  assert.equal(Core.effectiveSwing(undefined,undefined),.50);
});

test('BPM scales gate and offset musically',()=>{
  const slowGate=Core.gateDurationSeconds(4,60), fastGate=Core.gateDurationSeconds(4,120);
  almost(slowGate,fastGate*2);
  const slowOffset=Core.eventStartTime(0,0,2,60,.5,.1)-Core.eventStartTime(0,0,2,60,.5,0);
  const fastOffset=Core.eventStartTime(0,0,2,120,.5,.1)-Core.eventStartTime(0,0,2,120,.5,0);
  almost(slowOffset,fastOffset*2);
});

test('absolute timeline has no cumulative timer drift',()=>{
  const bpm=82, n=100000, d=Core.stepSeconds(bpm);
  almost(Core.straightStepTime(2.5,0,n,bpm),2.5+n*d,1e-9);
});

test('STOP cleanup primitive releases every registered source',()=>{
  const calls=[];
  function source(name){return {stop(at){calls.push([name,at]);}};}
  const r=new Core.VoiceRegistry();
  r.add(1,source('a')); r.add(1,source('b')); r.add(2,source('c'));
  assert.equal(r.count(),3);
  assert.equal(r.stopAll(1.25),3);
  assert.equal(r.count(),0);
  assert.deepEqual(calls,[['a',1.25],['b',1.25],['c',1.25]]);
});

test('minimal empty step is valid',()=>{
  const song=Core.sanitizeSong({version:2,bpm:84,tracks:[{name:'BASS',player:'mt40-bass',baseNote:42,length:2,steps:[{on:false},{on:true,note:42}]}]});
  assert.deepEqual(song.tracks[0].cells[0].steps[0],{on:false});
  assert.equal(song.tracks[0].cells[0].steps[1].velocity,100);
});

test('validation error names track, step, field and bad value',()=>{
  assert.throws(()=>Core.sanitizeSong({version:2,bpm:84,tracks:[{
    name:'BASS',player:'mt40-bass',baseNote:42,length:8,steps:[{on:false},{on:false},{on:false},{on:false},{on:false},{on:false},{on:true,note:42,velocity:100,offset:.85}]
  }]}),/track 1 "BASS", cell A, step 7: offset 0\.85 outside allowed range/);
});
