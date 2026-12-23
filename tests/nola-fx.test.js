'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const FX=require('../web/nola-fx.js');
const Core=require('../web/nola-core.js');

function songWith(effects){
  return Core.sanitizeSong({
    version:2,name:'FX TEST',bpm:82,
    tracks:[{id:1,name:'BASS',player:'mt40-bass',length:4,baseNote:42,effects,steps:[{on:true,note:42,velocity:100},{on:false},{on:false},{on:false}]}]
  });
}

function finiteArray(a){ return Array.from(a).every(Number.isFinite); }
function approxArray(a,b,eps=1e-6){
  assert.equal(a.length,b.length);
  for(let i=0;i<a.length;i++) assert.ok(Math.abs(a[i]-b[i])<=eps,`index ${i}: ${a[i]} != ${b[i]}`);
}

test('track without effects loads as an empty universal FX chain',()=>{
  const s=songWith(undefined);
  assert.deepEqual(s.tracks[0].effects,[]);
});


test('legacy v1 with no effects stays v1, adding an effect upgrades serialization to v2',()=>{
  const raw={version:1,name:'LEGACY',bpm:82,tracks:[{id:1,name:'BASS',player:'mt40-bass',length:4,baseNote:42,steps:[{on:true,note:42,velocity:100},{on:false},{on:false},{on:false}]}]};
  const clean=Core.sanitizeSong(raw);
  assert.equal(Core.toSerializableSong(clean).version,1);
  clean.tracks[0].effects=[FX.sanitizeEffect({id:'gain1',type:'gain',gain:1.1})];
  const saved=Core.toSerializableSong(clean);
  assert.equal(saved.version,2);
  assert.equal(saved.tracks[0].effects[0].id,'gain1');
});

test('gain, distortion and reverb configs validate and retain order',()=>{
  const s=songWith([
    {id:'gain1',type:'gain',enabled:true,gain:1.1},
    {id:'dist1',type:'distortion',enabled:true,shape:'soft',drive:.55,tone:.32,mix:.75,level:.82,bias:.12},
    {id:'verb1',type:'reverb',enabled:false,time:.4,mix:.18,tone:.45,level:1}
  ]);
  assert.deepEqual(s.tracks[0].effects.map(f=>f.id),['gain1','dist1','verb1']);
  const saved=Core.toSerializableSong(s);
  assert.deepEqual(saved.tracks[0].effects.map(f=>f.type),['gain','distortion','reverb']);
});

test('invalid effect type is rejected with track context',()=>{
  assert.throws(()=>songWith([{id:'x1',type:'flanger'}]),/track 1 "BASS": effect type "flanger" is not supported/);
});

test('invalid distortion shape is rejected',()=>{
  assert.throws(()=>songWith([{id:'dist1',type:'distortion',shape:'broken'}]),/shape "broken" is not one of/);
});

test('duplicate effect ids are rejected',()=>{
  assert.throws(()=>songWith([{id:'gain1',type:'gain'},{id:'gain1',type:'reverb'}]),/duplicate effect id "gain1"/);
});

test('bypass returns the dry signal',()=>{
  const input=Float32Array.from([-.8,-.25,0,.25,.8]);
  approxArray(FX.processGainBlock(input,{id:'gain1',type:'gain',enabled:false,gain:3}),input);
  approxArray(FX.processDistortionBlock(input,{id:'dist1',type:'distortion',enabled:false,shape:'hard',drive:1,tone:1,mix:1,level:2,bias:.7}),input);
  const r=new FX.SimpleReverbDSP(48000); r.setConfig({id:'verb1',type:'reverb',enabled:false,time:1,mix:1,tone:1,level:1});
  approxArray(r.process(input),input);
});

test('distortion mix=0 returns dry at unity level and stays finite',()=>{
  const input=Float32Array.from([-.9,-.3,0,.3,.9]);
  const out=FX.processDistortionBlock(input,{id:'dist1',type:'distortion',enabled:true,shape:'fold',drive:1,tone:.5,mix:0,level:1,bias:.3});
  approxArray(out,input);
  assert.ok(finiteArray(out));
});

test('different gain/distortion parameters produce different output',()=>{
  const input=Float32Array.from([-.6,-.2,.1,.5]);
  const g1=FX.processGainBlock(input,{id:'gain1',type:'gain',gain:1});
  const g2=FX.processGainBlock(input,{id:'gain1',type:'gain',gain:2});
  assert.notDeepEqual(Array.from(g1),Array.from(g2));
  const d1=FX.processDistortionBlock(input,{id:'dist1',type:'distortion',shape:'soft',drive:.1,tone:.5,mix:1,level:1,bias:0});
  const d2=FX.processDistortionBlock(input,{id:'dist1',type:'distortion',shape:'soft',drive:.9,tone:.5,mix:1,level:1,bias:0});
  assert.notDeepEqual(Array.from(d1),Array.from(d2));
});

test('distortion transfer and generated curve are bounded and finite',()=>{
  for(const shape of FX.DISTORTION_SHAPES){
    const curve=FX.buildDistortionCurve(shape,1,.8,2048);
    assert.ok(finiteArray(curve));
    assert.ok(Array.from(curve).every(v=>v>=-1 && v<=1));
  }
});

test('reverb is deterministic, finite and stable under an impulse',()=>{
  const cfg={id:'verb1',type:'reverb',enabled:true,time:1,mix:.8,tone:.65,level:1};
  const input=new Float32Array(48000); input[0]=1;
  const a=new FX.SimpleReverbDSP(48000); a.setConfig(cfg);
  const b=new FX.SimpleReverbDSP(48000); b.setConfig(cfg);
  const outA=a.process(input), outB=b.process(input);
  approxArray(outA,outB,1e-7);
  assert.ok(finiteArray(outA));
  const max=Math.max(...outA.map(Math.abs));
  assert.ok(max<8,`reverb runaway: ${max}`);
});

test('reverb reset clears delay state',()=>{
  const r=new FX.SimpleReverbDSP(48000);
  r.setConfig({id:'verb1',type:'reverb',enabled:true,time:.7,mix:1,tone:.5,level:1});
  const impulse=new Float32Array(4096); impulse[0]=1;
  r.process(impulse);
  const tailBefore=r.process(new Float32Array(4096));
  assert.ok(Array.from(tailBefore).some(v=>Math.abs(v)>1e-8));
  r.reset();
  const tailAfter=r.process(new Float32Array(4096));
  assert.ok(Array.from(tailAfter).every(v=>Math.abs(v)<=1e-8));
});

test('reverb feedback coefficient remains below unity',()=>{
  for(const time of [0,.25,.5,.75,1]) assert.ok(FX.reverbParams(time,.5).feedback<1);
});
