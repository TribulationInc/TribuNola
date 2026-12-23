(function(root,factory){
  const fx=(typeof module==='object' && module.exports) ? require('./nola-fx.js') : root.NolaFX;
  const api=factory(fx);
  if(typeof module==='object' && module.exports) module.exports=api;
  if(root) root.NolaCore=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(FX){
  'use strict';
  if(!FX) throw new Error('NolaFX missing');

  const PPQN=4;
  const MIN_SWING=0.50;
  const MAX_SWING=0.75;
  // Kept narrower than +/- 0.49 so event order cannot become ambiguous
  // when maximum swing is also applied.
  const MIN_OFFSET=-0.24;
  const MAX_OFFSET=0.24;
  const MIN_GATE=1;
  const MAX_GATE=128;

  function clamp(v,a,b){ return Math.max(a,Math.min(b,v)); }
  function finiteNumber(v){ return typeof v==='number' ? v : Number(v); }
  function hasOwn(o,k){ return Object.prototype.hasOwnProperty.call(o,k); }
  function deepClone(v){ return JSON.parse(JSON.stringify(v)); }

  function describeTrack(index,name){
    return `track ${index+1} "${String(name||`TRACK ${index+1}`)}"`;
  }
  function valueText(v){
    if(typeof v==='string') return JSON.stringify(v);
    if(Number.isNaN(v)) return 'NaN';
    return String(v);
  }
  function failTrack(index,name,field,value,reason){
    throw new Error(`${describeTrack(index,name)}: ${field} ${valueText(value)} ${reason}`);
  }
  function failStep(trackIndex,trackName,cellName,stepIndex,field,value,reason){
    const cell=cellName ? `, cell ${cellName}` : '';
    throw new Error(`${describeTrack(trackIndex,trackName)}${cell}, step ${stepIndex+1}: ${field} ${valueText(value)} ${reason}`);
  }

  function numberInRange(value,min,max,onError){
    const n=finiteNumber(value);
    if(!Number.isFinite(n) || n<min || n>max) onError(n);
    return n;
  }
  function integerInRange(value,min,max,onError){
    const n=finiteNumber(value);
    if(!Number.isInteger(n) || n<min || n>max) onError(n);
    return n;
  }

  function sanitizeStep(old,track,trackIndex,cellName,stepIndex){
    old=(old && typeof old==='object') ? old : {};
    const out={on:!!old.on};

    if(hasOwn(old,'velocity')){
      out.velocity=integerInRange(old.velocity,1,127,n=>failStep(trackIndex,track.name,cellName,stepIndex,'velocity',n,'outside allowed range [1, 127]'));
    }else if(out.on){
      out.velocity=100;
    }

    if(hasOwn(old,'note')){
      out.note=integerInRange(old.note,0,127,n=>failStep(trackIndex,track.name,cellName,stepIndex,'note',n,'outside MIDI range [0, 127]'));
    }else if(out.on){
      out.note=track.baseNote;
    }

    if(hasOwn(old,'gate')){
      out.gate=integerInRange(old.gate,MIN_GATE,MAX_GATE,n=>failStep(trackIndex,track.name,cellName,stepIndex,'gate',n,`outside allowed integer range [${MIN_GATE}, ${MAX_GATE}]`));
    }

    if(hasOwn(old,'offset')){
      const n=finiteNumber(old.offset);
      if(!Number.isFinite(n) || n<MIN_OFFSET || n>MAX_OFFSET){
        failStep(trackIndex,track.name,cellName,stepIndex,'offset',n,`outside allowed range [${MIN_OFFSET}, ${MAX_OFFSET}]`);
      }
      out.offset=n;
    }

    if(hasOwn(old,'legato')) out.legato=!!old.legato;
    return out;
  }

  function sanitizeCell(cell,track,trackIndex,cellIndex){
    cell=(cell && typeof cell==='object') ? cell : {};
    const name=String(cell.name || defaultCellName(cellIndex)).slice(0,12);
    const length=integerInRange(cell.length ?? 16,1,128,n=>failTrack(trackIndex,track.name,'length',n,'outside allowed integer range [1, 128]'));
    const repeat=integerInRange(cell.repeat ?? 1,1,64,n=>failTrack(trackIndex,track.name,'repeat',n,'outside allowed integer range [1, 64]'));
    const source=Array.isArray(cell.steps)?cell.steps:[];
    const steps=Array.from({length},(_,i)=>sanitizeStep(source[i],track,trackIndex,name,i));
    return {name,length,repeat,steps};
  }

  function sanitizeTrack(raw,index){
    const t=(raw && typeof raw==='object') ? raw : {};
    const name=String(t.name || `TRACK ${index+1}`);
    const baseNote=integerInRange(t.baseNote ?? 50,0,127,n=>failTrack(index,name,'baseNote',n,'outside MIDI range [0, 127]'));
    const volume=numberInRange(t.volume ?? 0.85,0,1,n=>failTrack(index,name,'volume',n,'outside allowed range [0, 1]'));
    const out={
      id:Number.isInteger(Number(t.id)) ? Number(t.id) : index+1,
      name,
      player:String(t.player || 'sample'),
      output:t.output ?? 'device',
      volume,
      muted:!!t.muted,
      baseNote
    };
    if(hasOwn(t,'swing')){
      out.swing=numberInRange(t.swing,MIN_SWING,MAX_SWING,n=>failTrack(index,name,'swing',n,`outside allowed range [${MIN_SWING}, ${MAX_SWING}]`));
    }
    if(t.synth && typeof t.synth==='object') out.synth=deepClone(t.synth);
    if(t.njd && typeof t.njd==='object') out.njd=deepClone(t.njd);
    try{
      out.effects=FX.sanitizeEffects(t.effects);
    }catch(e){
      throw new Error(`${describeTrack(index,name)}: ${e.message}`);
    }

    const legacy=!Array.isArray(t.cells) || t.cells.length===0;
    const rawCells=legacy
      ? [{name:'A',length:t.length ?? 16,repeat:1,steps:Array.isArray(t.steps)?t.steps:[]}]
      : t.cells;
    out.cells=rawCells.map((c,ci)=>sanitizeCell(c,out,index,ci));
    return out;
  }

  function sanitizeSong(input){
    if(!input || typeof input!=='object') throw new Error('song must be an object');
    if(!Array.isArray(input.tracks)) throw new Error('tracks[] missing');
    const sourceVersion=Number.isInteger(Number(input.version)) ? Number(input.version) : 1;
    const bpm=numberInRange(input.bpm ?? 82,30,240,n=>{throw new Error(`song: bpm ${valueText(n)} outside allowed range [30, 240]`);});
    const out={
      version:sourceVersion,
      name:String(input.name || 'UNTITLED NOLA'),
      bpm,
      tracks:input.tracks.slice(0,8).map((t,i)=>sanitizeTrack(t,i))
    };
    if(hasOwn(input,'swing')){
      out.swing=numberInRange(input.swing,MIN_SWING,MAX_SWING,n=>{throw new Error(`song: swing ${valueText(n)} outside allowed range [${MIN_SWING}, ${MAX_SWING}]`);});
    }
    Object.defineProperty(out,'_sourceVersion',{value:sourceVersion,enumerable:false,writable:true});
    return out;
  }

  function stepHasExpression(s){ return hasOwn(s,'gate') || hasOwn(s,'offset') || hasOwn(s,'legato'); }
  function canSerializeLegacyV1(song){
    if(song?._sourceVersion!==1) return false;
    if(hasOwn(song,'swing')) return false;
    return song.tracks.every(t=>{
      if(hasOwn(t,'swing') || t.njd || (Array.isArray(t.effects) && t.effects.length>0) || !Array.isArray(t.cells) || t.cells.length!==1 || t.cells[0].repeat!==1) return false;
      return !t.cells[0].steps.some(stepHasExpression);
    });
  }

  function serializableStep(s){
    const out={on:!!s.on};
    if(hasOwn(s,'velocity')) out.velocity=s.velocity;
    if(hasOwn(s,'note')) out.note=s.note;
    if(hasOwn(s,'gate')) out.gate=s.gate;
    if(hasOwn(s,'offset')) out.offset=s.offset;
    if(hasOwn(s,'legato')) out.legato=!!s.legato;
    return out;
  }

  function serializableTrackBase(t){
    const out={
      id:t.id,
      name:t.name,
      player:t.player,
      output:t.output,
      volume:t.volume,
      baseNote:t.baseNote
    };
    if(t.muted) out.muted=true;
    if(hasOwn(t,'swing')) out.swing=t.swing;
    if(t.synth) out.synth=deepClone(t.synth);
    if(t.njd) out.njd=deepClone(t.njd);
    if(Array.isArray(t.effects) && t.effects.length) out.effects=deepClone(t.effects);
    return out;
  }

  function toSerializableSong(song){
    if(canSerializeLegacyV1(song)){
      return {
        version:1,
        name:song.name,
        bpm:song.bpm,
        tracks:song.tracks.map(t=>{
          const base=serializableTrackBase(t);
          const c=t.cells[0];
          base.length=c.length;
          base.steps=c.steps.map(serializableStep);
          return base;
        })
      };
    }
    const out={version:Math.max(2,Number(song.version)||2),name:song.name,bpm:song.bpm};
    if(hasOwn(song,'swing')) out.swing=song.swing;
    out.tracks=song.tracks.map(t=>{
      const base=serializableTrackBase(t);
      base.cells=t.cells.map(c=>({
        name:c.name,
        length:c.length,
        repeat:c.repeat,
        steps:c.steps.map(serializableStep)
      }));
      return base;
    });
    return out;
  }

  function defaultCellName(index){
    return index<26 ? String.fromCharCode(65+index) : `C${index+1}`;
  }

  function stepSeconds(bpm){
    const n=finiteNumber(bpm);
    if(!Number.isFinite(n) || n<=0) throw new Error('bpm must be > 0');
    return 60/n/PPQN;
  }
  function normalizeSwing(v){
    if(v===undefined || v===null || v==='') return MIN_SWING;
    const n=finiteNumber(v);
    if(!Number.isFinite(n) || n<MIN_SWING || n>MAX_SWING) throw new Error(`swing ${valueText(n)} outside allowed range [${MIN_SWING}, ${MAX_SWING}]`);
    return n;
  }
  function effectiveSwing(trackSwing,songSwing){
    return normalizeSwing(trackSwing!==undefined ? trackSwing : (songSwing!==undefined ? songSwing : MIN_SWING));
  }
  function swingShiftSeconds(stepIndex,bpm,swing){
    const d=stepSeconds(bpm), s=normalizeSwing(swing);
    return (Math.abs(Math.trunc(stepIndex))%2===1) ? (2*s-1)*d : 0;
  }
  function straightStepTime(originTime,originStep,stepIndex,bpm){
    return originTime + (stepIndex-originStep)*stepSeconds(bpm);
  }
  function eventStartTime(originTime,originStep,stepIndex,bpm,swing,offset=0){
    const off=finiteNumber(offset ?? 0);
    if(!Number.isFinite(off) || off<MIN_OFFSET || off>MAX_OFFSET) throw new Error(`offset ${valueText(off)} outside allowed range [${MIN_OFFSET}, ${MAX_OFFSET}]`);
    return straightStepTime(originTime,originStep,stepIndex,bpm)+swingShiftSeconds(stepIndex,bpm,swing)+off*stepSeconds(bpm);
  }
  function gateDurationSeconds(gate,bpm){
    const g=gate===undefined ? 1 : finiteNumber(gate);
    if(!Number.isInteger(g) || g<MIN_GATE || g>MAX_GATE) throw new Error(`gate ${valueText(g)} outside allowed integer range [${MIN_GATE}, ${MAX_GATE}]`);
    return g*stepSeconds(bpm);
  }
  function makeNoteEvent(opts){
    const start=eventStartTime(opts.originTime||0,opts.originStep||0,opts.stepIndex,opts.bpm,opts.swing,opts.offset||0);
    const duration=gateDurationSeconds(opts.gate,opts.bpm);
    return {
      id:String(opts.id),
      trackId:opts.trackId,
      note:opts.note,
      velocity:opts.velocity,
      start,
      duration,
      end:start+duration,
      explicitGate:opts.gate!==undefined,
      legato:!!opts.legato
    };
  }
  function noteMessages(event){
    return [
      {type:'note-on',eventId:event.id,note:event.note,velocity:event.velocity,at:event.start},
      {type:'note-off',eventId:event.id,note:event.note,at:event.end}
    ];
  }
  function resolveMonophonicWindows(events){
    const sorted=events.map(e=>({...e})).sort((a,b)=>a.start-b.start || String(a.id).localeCompare(String(b.id)));
    for(let i=1;i<sorted.length;i++){
      const prev=sorted[i-1], next=sorted[i];
      if(prev.end>next.start && !next.legato) prev.end=next.start;
    }
    return sorted;
  }

  class VoiceRegistry{
    constructor(){ this.byTrack=new Map(); }
    add(trackId,node){
      if(!node || typeof node.stop!=='function') return node;
      const key=String(trackId);
      if(!this.byTrack.has(key)) this.byTrack.set(key,new Set());
      const set=this.byTrack.get(key); set.add(node);
      const prior=node.onended;
      node.onended=(...args)=>{
        set.delete(node); if(set.size===0) this.byTrack.delete(key);
        if(typeof prior==='function') prior.apply(node,args);
      };
      return node;
    }
    stopTrack(trackId,when=0){
      const key=String(trackId), set=this.byTrack.get(key);
      if(!set) return 0;
      let n=0;
      for(const node of [...set]){
        try{ node.stop(when); n++; }catch(_e){}
        set.delete(node);
      }
      this.byTrack.delete(key);
      return n;
    }
    stopAll(when=0){
      let n=0;
      for(const key of [...this.byTrack.keys()]) n+=this.stopTrack(key,when);
      return n;
    }
    count(trackId){
      if(trackId===undefined){ let n=0; for(const s of this.byTrack.values()) n+=s.size; return n; }
      return this.byTrack.get(String(trackId))?.size || 0;
    }
  }

  return {
    PPQN,MIN_SWING,MAX_SWING,MIN_OFFSET,MAX_OFFSET,MIN_GATE,MAX_GATE,
    clamp,hasOwn,sanitizeStep,sanitizeTrack,sanitizeSong,toSerializableSong,
    stepSeconds,normalizeSwing,effectiveSwing,swingShiftSeconds,straightStepTime,eventStartTime,gateDurationSeconds,
    makeNoteEvent,noteMessages,resolveMonophonicWindows,VoiceRegistry
  };
});
