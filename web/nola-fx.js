(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.NolaFX=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';

  const EFFECT_TYPES=['gain','distortion','reverb'];
  const DISTORTION_SHAPES=['soft','hard','fold'];
  const EFFECT_ID_RE=/^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

  const RANGES={
    gain:{gain:[0,4]},
    distortion:{drive:[0,1],tone:[0,1],mix:[0,1],level:[0,2],bias:[-1,1]},
    reverb:{time:[0,1],mix:[0,1],tone:[0,1],level:[0,2]}
  };

  function clamp(v,a,b){ return Math.max(a,Math.min(b,v)); }
  function hasOwn(o,k){ return Object.prototype.hasOwnProperty.call(o,k); }
  function num(v){ return typeof v==='number'?v:Number(v); }
  function finiteInRange(v,min,max,label){
    const n=num(v);
    if(!Number.isFinite(n) || n<min || n>max) throw new Error(`${label} ${String(v)} outside allowed range [${min}, ${max}]`);
    return n;
  }
  function sanitizeId(id){
    const s=String(id||'');
    if(!EFFECT_ID_RE.test(s)) throw new Error(`effect id ${JSON.stringify(s)} must match ${EFFECT_ID_RE}`);
    return s;
  }

  function sanitizeEffect(raw){
    if(!raw || typeof raw!=='object') throw new Error('effect must be an object');
    const type=String(raw.type||'');
    if(!EFFECT_TYPES.includes(type)) throw new Error(`effect type ${JSON.stringify(type)} is not supported`);
    const id=sanitizeId(raw.id);
    const enabled=hasOwn(raw,'enabled')?!!raw.enabled:true;
    if(type==='gain'){
      return {id,type,enabled,gain:finiteInRange(raw.gain??1,0,4,'gain')};
    }
    if(type==='distortion'){
      const shape=String(raw.shape??'soft');
      if(!DISTORTION_SHAPES.includes(shape)) throw new Error(`shape ${JSON.stringify(shape)} is not one of ${DISTORTION_SHAPES.join(', ')}`);
      return {
        id,type,enabled,shape,
        drive:finiteInRange(raw.drive??0.5,0,1,'drive'),
        tone:finiteInRange(raw.tone??0.5,0,1,'tone'),
        mix:finiteInRange(raw.mix??1,0,1,'mix'),
        level:finiteInRange(raw.level??1,0,2,'level'),
        bias:finiteInRange(raw.bias??0,-1,1,'bias')
      };
    }
    return {
      id,type,enabled,
      time:finiteInRange(raw.time??0.35,0,1,'time'),
      mix:finiteInRange(raw.mix??0.2,0,1,'mix'),
      tone:finiteInRange(raw.tone??0.5,0,1,'tone'),
      level:finiteInRange(raw.level??1,0,2,'level')
    };
  }

  function sanitizeEffects(raw){
    if(raw===undefined) return [];
    if(!Array.isArray(raw)) throw new Error('effects must be an array');
    const ids=new Set();
    return raw.map((fx,i)=>{
      const out=sanitizeEffect(fx);
      if(ids.has(out.id)) throw new Error(`duplicate effect id ${JSON.stringify(out.id)} at effects[${i}]`);
      ids.add(out.id);
      return out;
    });
  }

  function dryWetGains(mix){
    const m=clamp(Number(mix)||0,0,1);
    return {dry:Math.cos(m*Math.PI/2),wet:Math.sin(m*Math.PI/2)};
  }

  function foldSample(x){
    let y=x;
    // Deterministic triangle folding; loop count is bounded by our drive range.
    for(let i=0;i<8 && (y>1 || y<-1);i++){
      if(y>1) y=2-y;
      else if(y<-1) y=-2-y;
    }
    return clamp(y,-1,1);
  }

  function distortionTransfer(x,shape,drive,bias){
    const d=clamp(Number(drive)||0,0,1);
    const b=clamp(Number(bias)||0,-1,1);
    const pre=(Number(x)||0)*(1+d*9)+b*(0.15+d*0.55);
    let y;
    if(shape==='hard') y=clamp(pre,-1,1);
    else if(shape==='fold') y=foldSample(pre);
    else {
      const k=1.2+d*4.8;
      y=Math.tanh(pre*k)/Math.tanh(k);
    }
    return Number.isFinite(y)?clamp(y,-1,1):0;
  }

  function buildDistortionCurve(shape='soft',drive=0.5,bias=0,size=4096){
    if(!DISTORTION_SHAPES.includes(shape)) throw new Error(`unknown distortion shape ${shape}`);
    const n=Math.max(256,Math.min(16384,Math.trunc(size)||4096));
    const curve=new Float32Array(n);
    for(let i=0;i<n;i++){
      const x=i*2/(n-1)-1;
      curve[i]=distortionTransfer(x,shape,drive,bias);
    }
    return curve;
  }

  function distortionToneHz(tone){
    const t=clamp(Number(tone)||0,0,1);
    return 900+Math.pow(t,1.55)*17500;
  }

  function reverbParams(time,tone){
    const t=clamp(Number(time)||0,0,1), c=clamp(Number(tone)||0,0,1);
    const scale=0.72+t*1.55;
    const feedback=0.28+t*0.56; // <= .84: bounded feedback.
    const lpHz=1200+Math.pow(c,1.4)*15500;
    return {
      delays:[0.0297*scale,0.0371*scale,0.0411*scale],
      feedback:clamp(feedback,0,0.84),
      lpHz:clamp(lpHz,800,18000)
    };
  }

  // Small deterministic reference processors used by tests and offline diagnostics.
  function processGainBlock(input,cfg){
    const c=sanitizeEffect(cfg), out=new Float32Array(input.length);
    const g=c.enabled?c.gain:1;
    for(let i=0;i<input.length;i++) out[i]=Number.isFinite(input[i])?input[i]*g:0;
    return out;
  }

  function processDistortionBlock(input,cfg){
    const c=sanitizeEffect(cfg), out=new Float32Array(input.length);
    if(!c.enabled){ out.set(input); return out; }
    const {dry,wet}=dryWetGains(c.mix);
    for(let i=0;i<input.length;i++){
      const x=Number.isFinite(input[i])?input[i]:0;
      const y=distortionTransfer(x,c.shape,c.drive,c.bias);
      const z=(dry*x+wet*y)*c.level;
      out[i]=Number.isFinite(z)?z:0;
    }
    return out;
  }

  class SimpleReverbDSP{
    constructor(sampleRate=48000){
      this.sampleRate=sampleRate;
      this.buffers=[]; this.indices=[]; this.lp=[]; this.config=null;
    }
    setConfig(cfg){ this.config=sanitizeEffect(cfg); this._ensure(); }
    _ensure(){
      const c=this.config||sanitizeEffect({id:'verb',type:'reverb'}), p=reverbParams(c.time,c.tone);
      const lengths=p.delays.map(d=>Math.max(2,Math.round(d*this.sampleRate)));
      if(lengths.some((n,i)=>!this.buffers[i] || this.buffers[i].length!==n)){
        this.buffers=lengths.map(n=>new Float32Array(n)); this.indices=lengths.map(()=>0); this.lp=lengths.map(()=>0);
      }
    }
    reset(){ this.buffers.forEach(b=>b.fill(0)); this.indices.fill(0); this.lp.fill(0); }
    process(input){
      if(!this.config) throw new Error('reverb config missing');
      const c=this.config, out=new Float32Array(input.length);
      if(!c.enabled){ out.set(input); return out; }
      const p=reverbParams(c.time,c.tone), {dry,wet}=dryWetGains(c.mix);
      const alpha=clamp(p.lpHz/(p.lpHz+this.sampleRate),0.02,0.45);
      for(let n=0;n<input.length;n++){
        const x=Number.isFinite(input[n])?input[n]:0;
        let sum=0;
        for(let b=0;b<this.buffers.length;b++){
          const buf=this.buffers[b], idx=this.indices[b], delayed=buf[idx];
          this.lp[b]+=alpha*(delayed-this.lp[b]);
          const fb=this.lp[b]*p.feedback;
          buf[idx]=clamp(x+fb,-8,8);
          this.indices[b]=(idx+1)%buf.length;
          sum+=delayed;
        }
        const w=sum/this.buffers.length;
        const y=(dry*x+wet*w)*c.level;
        out[n]=Number.isFinite(y)?y:0;
      }
      return out;
    }
  }

  function setParam(param,value,ctx,timeConstant=.006){
    if(!param) return;
    const at=ctx.currentTime;
    try{
      param.cancelScheduledValues(at);
      param.setTargetAtTime(Number(value)||0,at,timeConstant);
    }catch(_e){ try{ param.value=Number(value)||0; }catch(_e2){} }
  }

  class GainRuntime{
    constructor(ctx,cfg){
      this.ctx=ctx; this.input=ctx.createGain(); this.output=ctx.createGain(); this.node=ctx.createGain();
      this.input.connect(this.node).connect(this.output); this.setConfig(cfg);
    }
    setConfig(cfg){ this.config=sanitizeEffect(cfg); setParam(this.node.gain,this.config.enabled?this.config.gain:1,this.ctx); }
    reset(){}
    destroy(){ try{this.input.disconnect();this.node.disconnect();this.output.disconnect();}catch(_e){} }
  }

  class DistortionRuntime{
    constructor(ctx,cfg){
      this.ctx=ctx; this.input=ctx.createGain(); this.output=ctx.createGain();
      this.bypass=ctx.createGain(); this.dry=ctx.createGain(); this.preCondition=ctx.createBiquadFilter(); this.pre=ctx.createGain(); this.shaper=ctx.createWaveShaper();
      this.tone=ctx.createBiquadFilter(); this.dc=ctx.createBiquadFilter(); this.wet=ctx.createGain(); this.sum=ctx.createGain(); this.level=ctx.createGain();
      this.preCondition.type='highpass'; this.preCondition.frequency.value=18; this.preCondition.Q.value=.5;
      this.tone.type='lowpass'; this.dc.type='highpass'; this.dc.frequency.value=22; this.shaper.oversample='none'; // internal switch point for future oversampling
      this.input.connect(this.bypass).connect(this.output);
      this.input.connect(this.dry).connect(this.sum);
      this.input.connect(this.preCondition).connect(this.pre).connect(this.shaper).connect(this.tone).connect(this.dc).connect(this.wet).connect(this.sum);
      this.sum.connect(this.level).connect(this.output);
      this.setConfig(cfg);
    }
    setConfig(cfg){
      const c=this.config=sanitizeEffect(cfg), m=dryWetGains(c.mix);
      this.shaper.curve=buildDistortionCurve(c.shape,c.drive,c.bias);
      setParam(this.pre.gain,1,this.ctx); setParam(this.tone.frequency,distortionToneHz(c.tone),this.ctx); setParam(this.tone.Q,.65,this.ctx);
      setParam(this.bypass.gain,c.enabled?0:1,this.ctx);
      setParam(this.dry.gain,c.enabled?m.dry:0,this.ctx); setParam(this.wet.gain,c.enabled?m.wet:0,this.ctx);
      setParam(this.level.gain,c.enabled?c.level:1,this.ctx);
    }
    reset(){}
    destroy(){
      for(const n of [this.input,this.bypass,this.dry,this.preCondition,this.pre,this.shaper,this.tone,this.dc,this.wet,this.sum,this.level,this.output]){ try{n.disconnect();}catch(_e){} }
    }
  }

  class ReverbRuntime{
    constructor(ctx,cfg){
      this.ctx=ctx; this.input=ctx.createGain(); this.output=ctx.createGain(); this.bypass=ctx.createGain(); this.dry=ctx.createGain();
      this.wet=ctx.createGain(); this.sum=ctx.createGain(); this.level=ctx.createGain(); this.network=null;
      this.input.connect(this.bypass).connect(this.output);
      this.input.connect(this.dry).connect(this.sum);
      this.wet.connect(this.sum); this.sum.connect(this.level).connect(this.output);
      this._buildNetwork(); this.setConfig(cfg);
    }
    _buildNetwork(){
      const wetIn=this.ctx.createGain(), wetOut=this.ctx.createGain(), all1=this.ctx.createBiquadFilter(), all2=this.ctx.createBiquadFilter();
      all1.type='allpass'; all1.frequency.value=780; all1.Q.value=.7; all2.type='allpass'; all2.frequency.value=1730; all2.Q.value=.6;
      wetOut.connect(all1).connect(all2).connect(this.wet);
      const branches=[];
      for(let i=0;i<3;i++){
        const delay=this.ctx.createDelay(.25), lp=this.ctx.createBiquadFilter(), fb=this.ctx.createGain(), tap=this.ctx.createGain();
        lp.type='lowpass'; tap.gain.value=.55;
        wetIn.connect(delay); delay.connect(lp); lp.connect(tap).connect(wetOut); lp.connect(fb).connect(delay);
        branches.push({delay,lp,fb,tap});
      }
      this.input.connect(wetIn);
      this.network={wetIn,wetOut,all1,all2,branches};
    }
    _destroyNetwork(){
      if(!this.network) return;
      try{this.input.disconnect(this.network.wetIn);}catch(_e){}
      for(const n of [this.network.wetIn,this.network.wetOut,this.network.all1,this.network.all2,...this.network.branches.flatMap(b=>[b.delay,b.lp,b.fb,b.tap])]){ try{n.disconnect();}catch(_e){} }
      this.network=null;
    }
    setConfig(cfg){
      const c=this.config=sanitizeEffect(cfg), p=reverbParams(c.time,c.tone), m=dryWetGains(c.mix);
      this.network.branches.forEach((b,i)=>{
        setParam(b.delay.delayTime,p.delays[i],this.ctx,.02); setParam(b.lp.frequency,p.lpHz,this.ctx,.02); setParam(b.lp.Q,.4,this.ctx); setParam(b.fb.gain,p.feedback,this.ctx,.02);
      });
      setParam(this.bypass.gain,c.enabled?0:1,this.ctx); setParam(this.dry.gain,c.enabled?m.dry:0,this.ctx); setParam(this.wet.gain,c.enabled?m.wet:0,this.ctx);
      setParam(this.level.gain,c.enabled?c.level:1,this.ctx);
    }
    reset(){ const cfg=this.config; this._destroyNetwork(); this._buildNetwork(); this.setConfig(cfg); }
    destroy(){ this._destroyNetwork(); for(const n of [this.input,this.bypass,this.dry,this.wet,this.sum,this.level,this.output]){ try{n.disconnect();}catch(_e){} } }
  }

  function createEffectRuntime(ctx,cfg){
    const c=sanitizeEffect(cfg);
    if(c.type==='gain') return new GainRuntime(ctx,c);
    if(c.type==='distortion') return new DistortionRuntime(ctx,c);
    if(c.type==='reverb') return new ReverbRuntime(ctx,c);
    throw new Error(`unsupported effect ${c.type}`);
  }

  class TrackFxChain{
    constructor(ctx){
      this.ctx=ctx; this.input=ctx.createGain(); this.output=ctx.createGain(); this.effects=new Map(); this.order=[];
      this.input.connect(this.output);
    }
    configure(configs){
      const clean=sanitizeEffects(configs||[]), next=new Map(), order=[];
      for(const cfg of clean){
        let runtime=this.effects.get(cfg.id);
        if(!runtime || runtime.config?.type!==cfg.type){ if(runtime)runtime.destroy(); runtime=createEffectRuntime(this.ctx,cfg); }
        else runtime.setConfig(cfg);
        next.set(cfg.id,runtime); order.push(cfg.id);
      }
      for(const [id,r] of this.effects){ if(!next.has(id)) r.destroy(); }
      try{this.input.disconnect();}catch(_e){}
      for(const r of next.values()){ try{r.output.disconnect();}catch(_e){} }
      let node=this.input;
      for(const id of order){ const r=next.get(id); node.connect(r.input); node=r.output; }
      node.connect(this.output);
      this.effects=next; this.order=order;
    }
    updateEffect(cfg){
      const c=sanitizeEffect(cfg), r=this.effects.get(c.id);
      if(!r || r.config?.type!==c.type){ this.configure([...this.order.map(id=>this.effects.get(id)?.config).filter(Boolean),c]); return; }
      r.setConfig(c);
    }
    reset(){ for(const id of this.order) this.effects.get(id)?.reset(); }
    destroy(){
      for(const r of this.effects.values()) r.destroy();
      this.effects.clear(); this.order=[]; try{this.input.disconnect();this.output.disconnect();}catch(_e){}
    }
  }

  return {
    EFFECT_TYPES,DISTORTION_SHAPES,RANGES,EFFECT_ID_RE,
    sanitizeEffect,sanitizeEffects,dryWetGains,distortionTransfer,buildDistortionCurve,distortionToneHz,reverbParams,
    processGainBlock,processDistortionBlock,SimpleReverbDSP,
    createEffectRuntime,TrackFxChain
  };
});
