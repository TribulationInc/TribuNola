(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.NolaNJD=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';

  const DEFAULT_CONFIG=Object.freeze({base:2,mode:1,beat:2});
  const BASE_PROFILES=Object.freeze({
    1:Object.freeze({low:250,high:650,filter:1550,q:1.15}),
    2:Object.freeze({low:360,high:920,filter:2150,q:1.25}),
    3:Object.freeze({low:510,high:1270,filter:2920,q:1.35}),
    4:Object.freeze({low:690,high:1680,filter:3850,q:1.45})
  });
  const BEAT_HZ=Object.freeze({1:0.65,2:1.00,3:1.55,4:2.35});

  function integerChoice(value,min,max,name){
    const n=Number(value);
    if(!Number.isInteger(n) || n<min || n>max) throw new Error(`njd.${name} ${String(value)} outside allowed integer range [${min}, ${max}]`);
    return n;
  }

  function sanitizeConfig(input){
    const src=(input && typeof input==='object')?input:{};
    return {
      base:integerChoice(src.base ?? DEFAULT_CONFIG.base,1,4,'base'),
      mode:integerChoice(src.mode ?? DEFAULT_CONFIG.mode,1,3,'mode'),
      beat:integerChoice(src.beat ?? DEFAULT_CONFIG.beat,1,4,'beat')
    };
  }

  function normalizeExpRise(x,k){
    x=Math.max(0,Math.min(1,x));
    const den=1-Math.exp(-k);
    return den===0?x:(1-Math.exp(-k*x))/den;
  }
  function normalizeExpFall(x,k){ return 1-normalizeExpRise(x,k); }

  // Deterministic RC-like modulation shapes. These are an intentionally small
  // musical model of the SE-1 behaviour, not a transistor-level emulation.
  function rcSweepValue(phase,mode){
    phase=((Number(phase)%1)+1)%1;
    mode=integerChoice(mode,1,3,'mode');
    if(mode===1){
      const split=.34;
      return phase<split
        ? normalizeExpRise(phase/split,4.8)
        : normalizeExpFall((phase-split)/(1-split),2.8);
    }
    if(mode===2){
      const split=.58;
      const v=phase<split
        ? normalizeExpRise(phase/split,2.2)
        : normalizeExpFall((phase-split)/(1-split),5.2);
      return 1-v;
    }
    // MODE 3 creates two asymmetric RC excursions per cycle; still continuous
    // and deterministic, but more pulse-like than modes 1/2.
    const p=(phase*2)%1;
    const split=.24;
    const v=p<split
      ? normalizeExpRise(p/split,6.0)
      : normalizeExpFall((p-split)/(1-split),3.6);
    return Math.max(0,Math.min(1,v));
  }

  function profile(config){
    const c=sanitizeConfig(config);
    return {...BASE_PROFILES[c.base],beatHz:BEAT_HZ[c.beat],mode:c.mode,base:c.base,beat:c.beat};
  }

  function buildSweepCurve(config,durationSeconds,samples=128,phaseOffset=0){
    const c=sanitizeConfig(config), p=profile(c);
    const duration=Math.max(.001,Number(durationSeconds)||.001);
    const count=Math.max(16,Math.min(1024,Math.round(Number(samples)||128)));
    const out=new Float32Array(count);
    for(let i=0;i<count;i++){
      const t=(i/(count-1))*duration;
      const phase=phaseOffset+t*p.beatHz;
      const m=rcSweepValue(phase,c.mode);
      // Exponential interpolation keeps the sweep musically useful across the
      // broad BASE ranges and guarantees strictly positive frequencies.
      out[i]=p.low*Math.pow(p.high/p.low,m);
    }
    return out;
  }

  function oscillatorType(config){
    const c=sanitizeConfig(config);
    return c.mode===2?'sawtooth':'square';
  }

  return {DEFAULT_CONFIG,BASE_PROFILES,BEAT_HZ,sanitizeConfig,rcSweepValue,profile,buildSweepCurve,oscillatorType};
});
