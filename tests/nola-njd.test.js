'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const NJD=require('../web/nola-njd.js');
const Core=require('../web/nola-core.js');

function finite(a){ return Array.from(a).every(Number.isFinite); }

test('NJD config defaults are small discrete controls',()=>{
  assert.deepEqual(NJD.sanitizeConfig(),{base:2,mode:1,beat:2});
});

test('NJD config accepts valid BASE MODE BEAT and rejects invalid values',()=>{
  assert.deepEqual(NJD.sanitizeConfig({base:4,mode:3,beat:1}),{base:4,mode:3,beat:1});
  assert.throws(()=>NJD.sanitizeConfig({base:5}),/njd\.base 5 outside allowed integer range \[1, 4\]/);
  assert.throws(()=>NJD.sanitizeConfig({mode:0}),/njd\.mode 0 outside allowed integer range \[1, 3\]/);
  assert.throws(()=>NJD.sanitizeConfig({beat:9}),/njd\.beat 9 outside allowed integer range \[1, 4\]/);
});

test('NJD sweep is deterministic, finite and positive',()=>{
  const a=NJD.buildSweepCurve({base:2,mode:1,beat:2},1.25,128,.17);
  const b=NJD.buildSweepCurve({base:2,mode:1,beat:2},1.25,128,.17);
  assert.deepEqual(Array.from(a),Array.from(b));
  assert.ok(finite(a));
  assert.ok(Array.from(a).every(v=>v>0));
});

test('NJD BASE MODE and BEAT materially change the sweep',()=>{
  const a=Array.from(NJD.buildSweepCurve({base:1,mode:1,beat:1},1,64));
  const b=Array.from(NJD.buildSweepCurve({base:4,mode:1,beat:1},1,64));
  const c=Array.from(NJD.buildSweepCurve({base:1,mode:2,beat:1},1,64));
  const d=Array.from(NJD.buildSweepCurve({base:1,mode:1,beat:4},1,64));
  assert.notDeepEqual(a,b);
  assert.notDeepEqual(a,c);
  assert.notDeepEqual(a,d);
});

test('NJD config survives Nola song sanitize/serialization without affecting old tracks',()=>{
  const song=Core.sanitizeSong({version:2,bpm:82,tracks:[{
    id:1,name:'NJD SIREN',player:'njd-se1',volume:.8,njd:{base:3,mode:2,beat:4},length:4,
    steps:[{on:true,velocity:110,gate:2},{on:false},{on:false},{on:false}]
  }]});
  const saved=Core.toSerializableSong(song);
  assert.deepEqual(saved.tracks[0].njd,{base:3,mode:2,beat:4});
  assert.equal(saved.tracks[0].player,'njd-se1');
});
