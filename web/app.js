(() => {
  'use strict';

  const FX = window.NolaFX;
  const Core = window.NolaCore;
  const NJD = window.NolaNJD;
  if(!FX) throw new Error('NolaFX missing');
  if(!Core) throw new Error('NolaCore missing');
  if(!NJD) throw new Error('NolaNJD missing');

  const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
  const DEFAULT_BASS_PATCH = Object.freeze({
    waveform: 'square',
    cutoff: 900,
    resonance: 0.7,
    attack: 0.005,
    decay: 0.15,
    level: 0.26,
    detune: 0
  });
  const TONE_CLASSES = [
    'tone-red-a','tone-gold-a','tone-green-a',
    'tone-red-b','tone-gold-b','tone-green-b'
  ];
  const DEBUG_TIMING = new URLSearchParams(location.search).get('debugTiming') === '1';

  const defaultSong = () => ({
    version: 2,
    name: 'UNDER NOLA TEST',
    bpm: 82,
    swing: 0.50,
    tracks: [
      mkTrack(1,'MT40 BASS','mt40-bass',16,'device',[],50),
      mkTrack(2,'KICK','mt40-kick',16,'device',[0,8]),
      mkTrack(3,'SNARE','mt40-snare',16,'device',[4,12]),
      mkTrack(4,'CLOSED HH','mt40-hat',16,'device',[0,2,4,6,8,10,12,14]),
      mkTrack(5,'OPEN HH','mt40-openhat',16,'device',[7,15]),
      mkTrack(6,'CLAVE','mt40-clave',16,'device',[]),
      mkTrack(7,'SAMPLE A','sample',16,'device',[]),
      mkTrack(8,'NJD SIREN','njd-se1',16,'device',[])
    ]
  });

  function mkSteps(length,onSteps=[],baseNote=50,player='sample'){
    const steps = Array.from({length}, (_,i)=>({on:onSteps.includes(i), velocity:100, note:baseNote}));
    if(player==='mt40-bass') {
      const notes = Array(16).fill(baseNote);
      steps.forEach((s,i)=>s.note=notes[i%notes.length]);
    }
    return steps;
  }

  function mkCell(name,length,steps,repeat=1){ return {name,length,repeat,steps}; }

  function mkTrack(id,name,player,length,output,onSteps=[],baseNote=50){
    const track = {
      id,name,player,output,volume:0.85,muted:false,baseNote,effects:[],
      cells:[mkCell('A',length,mkSteps(length,onSteps,baseNote,player),1)]
    };
    if(player==='mt40-bass') track.synth = {...DEFAULT_BASS_PATCH};
    if(player==='njd-se1') track.njd = {...NJD.DEFAULT_CONFIG};
    return track;
  }

  let song;
  let activeTrack = 0;
  let activeCell = 0;
  let selectedStep = null;
  let runnerMode = 'steps';
  let fxOpen = false;
  let playing = false;
  let timer = null;
  let globalStep = 0; // next absolute musical step to schedule
  let lastPaintedStep = 0;
  let audio = null;
  let master = null;
  let noiseBuffer = null;
  let transportOriginTime = 0;
  let transportOriginStep = 0;
  let transportBpm = 82;
  let eventSerial = 0;

  const paintTimers = new Set();
  const voiceRegistry = new Core.VoiceRegistry();
  const activeBassVoices = new Map();
  const activeNjdVoices = new Map();
  const trackAudio = new Map();

  const $ = s => document.querySelector(s);
  const els = {
    bpm: $('#bpm'), swing: $('#swing'), play: $('#playBtn'), stop: $('#stopBtn'), reset: $('#resetBtn'), fill: $('#fillBtn'),
    rows: $('#trackRows'), tabs: $('#trackTabs'), grid: $('#stepGrid'), trackTitle: $('#trackTitle'),
    trackName: $('#trackName'), trackPlayer: $('#trackPlayer'), trackLength: $('#trackLength'), trackOutput: $('#trackOutput'),
    trackVolume: $('#trackVolume'), trackSwing: $('#trackSwing'), baseNoteWrap: $('#baseNoteWrap'), baseNote: $('#baseNote'), clear: $('#clearTrack'), left: $('#rotateLeft'), right: $('#rotateRight'),
    cellName: $('#cellName'), cellRepeat: $('#cellRepeat'), cellStrip: $('#cellStrip'), arrangeTitle: $('#arrangeTitle'),
    addCell: $('#addCell'), dupCell: $('#dupCell'), deleteCell: $('#deleteCell'), cellLeft: $('#cellLeft'), cellRight: $('#cellRight'),
    runnerSteps: $('#runnerSteps'), runnerSong: $('#runnerSong'),
    selectedInfo: $('#selectedInfo'), json: $('#jsonEditor'), applyJson: $('#applyJson'), copyJson: $('#copyJson'),
    downloadJson: $('#downloadJson'), loadJson: $('#loadJson'), bar: $('#barReadout'), run: $('#runState'),
    audioState: $('#audioState'), globalStep: $('#globalStep'), footer: $('#footerMsg'),
    bassPanel: $('#bassSynthPanel'), bassWaveform: $('#bassWaveform'), bassCutoff: $('#bassCutoff'), bassCutoffValue: $('#bassCutoffValue'),
    bassResonance: $('#bassResonance'), bassResonanceValue: $('#bassResonanceValue'), bassAttack: $('#bassAttack'), bassAttackValue: $('#bassAttackValue'),
    bassDecay: $('#bassDecay'), bassDecayValue: $('#bassDecayValue'), bassLevel: $('#bassLevel'), bassLevelValue: $('#bassLevelValue'),
    bassDetune: $('#bassDetune'), bassDetuneValue: $('#bassDetuneValue'), bassReset: $('#bassReset'), bassTest: $('#bassTest'),
    njdPanel: $('#njdSirenPanel'), njdTest: $('#njdTest'), njdReset: $('#njdReset'),
    njdBase: $('#njdBase'), njdMode: $('#njdMode'), njdBeat: $('#njdBeat'), njdReadout: $('#njdReadout'),
    stepInspector: $('#stepInspector'), stepEditTitle: $('#stepEditTitle'), stepTimingReadout: $('#stepTimingReadout'),
    stepNoteWrap: $('#stepNoteWrap'), stepNote: $('#stepNote'), stepVelocity: $('#stepVelocity'), stepVelocityValue: $('#stepVelocityValue'),
    velocityDown: $('#velocityDown'), velocityUp: $('#velocityUp'), stepGate: $('#stepGate'), gateDown: $('#gateDown'), gateUp: $('#gateUp'),
    stepOffset: $('#stepOffset'), stepOffsetValue: $('#stepOffsetValue'), offsetEarly: $('#offsetEarly'), offsetZero: $('#offsetZero'), offsetLate: $('#offsetLate'),
    stepLegatoWrap: $('#stepLegatoWrap'), stepLegato: $('#stepLegato'),
    fxArea: $('#fxArea'), fxTitle: $('#fxTitle'), fxList: $('#fxList'), fxChainLabel: $('#fxChainLabel'), addFxType: $('#addFxType'),
    addFxBtn: $('#addFxBtn'), resetFxBtn: $('#resetFxBtn'), closeFxBtn: $('#closeFxBtn')
  };

  const clamp = Core.clamp;
  function midiName(n){ return NOTE_NAMES[mod(n,12)]+(Math.floor(n/12)-1); }
  function midiFreq(n){ return 440*Math.pow(2,(n-69)/12); }
  function mod(n,m){ return ((n%m)+m)%m; }
  function cellDuration(c){ return c.length*c.repeat; }
  function trackDuration(t){ return Math.max(1,t.cells.reduce((sum,c)=>sum+cellDuration(c),0)); }
  function toneClass(trackIndex,cellIndex,stepIndex){ return TONE_CLASSES[mod(stepIndex + cellIndex*2 + trackIndex*3,TONE_CLASSES.length)]; }
  function cellToneClass(trackIndex,cellIndex){ return ['cell-red','cell-gold','cell-green'][mod(trackIndex+cellIndex,3)]; }
  function has(o,k){ return Core.hasOwn(o,k); }
  function stepVelocity(s){ return has(s,'velocity') ? s.velocity : 100; }
  function stepNote(s,t){ return has(s,'note') ? s.note : t.baseNote; }
  function stepGate(s){ return has(s,'gate') ? s.gate : 1; }
  function stepOffset(s){ return has(s,'offset') ? s.offset : 0; }

  function sanitizeBassPatch(p={}){
    const waveform = ['square','sawtooth','triangle','sine'].includes(p.waveform) ? p.waveform : DEFAULT_BASS_PATCH.waveform;
    return {
      waveform,
      cutoff: clamp(Number(p.cutoff ?? DEFAULT_BASS_PATCH.cutoff),120,5000),
      resonance: clamp(Number(p.resonance ?? DEFAULT_BASS_PATCH.resonance),0,20),
      attack: clamp(Number(p.attack ?? DEFAULT_BASS_PATCH.attack),0.001,0.25),
      decay: clamp(Number(p.decay ?? DEFAULT_BASS_PATCH.decay),0.02,1.2),
      level: clamp(Number(p.level ?? DEFAULT_BASS_PATCH.level),0.05,0.8),
      detune: clamp(Number(p.detune ?? DEFAULT_BASS_PATCH.detune),-100,100)
    };
  }

  function ensureBassPatch(t){ t.synth=sanitizeBassPatch(t.synth); return t.synth; }
  function ensureNjdConfig(t){
    try{ t.njd=NJD.sanitizeConfig(t.njd); return t.njd; }
    catch(e){ throw new Error(`track ${t.id} \"${t.name}\": ${e.message}`); }
  }

  function sanitizeSong(raw){
    const normalized=Core.sanitizeSong(raw);
    while(normalized.tracks.length<8){
      normalized.tracks.push(mkTrack(normalized.tracks.length+1,`TRACK ${normalized.tracks.length+1}`,'sample',16,'device',[]));
    }
    normalized.tracks=normalized.tracks.slice(0,8);
    normalized.tracks.forEach((t,i)=>{
      t.id=i+1;
      if(!Array.isArray(t.effects)) t.effects=[];
      if(t.player==='mt40-bass') ensureBassPatch(t);
      if(t.player==='njd-se1') ensureNjdConfig(t);
    });
    return normalized;
  }

  function defaultCellName(index){ return index<26 ? String.fromCharCode(65+index) : `C${index+1}`; }
  function currentTrack(){ return song.tracks[activeTrack]; }
  function currentCell(){
    const t=currentTrack();
    activeCell=clamp(activeCell,0,t.cells.length-1);
    return t.cells[activeCell];
  }
  function selectedStepData(){
    if(selectedStep==null) return null;
    const c=currentCell();
    return c.steps[selectedStep] || null;
  }

  function ensureStepDefaults(step,track){
    if(!has(step,'velocity')) step.velocity=100;
    if(!has(step,'note')) step.note=track.baseNote;
    return step;
  }

  function locateTrackStep(t,absoluteStep){
    const total=trackDuration(t);
    let pos=mod(absoluteStep,total), cursor=0;
    for(let ci=0;ci<t.cells.length;ci++){
      const c=t.cells[ci], duration=cellDuration(c);
      if(pos < cursor+duration){
        const inside=pos-cursor;
        return {cell:c,cellIndex:ci,localStep:inside%c.length,repeatIndex:Math.floor(inside/c.length),stepInTrack:pos,cellStart:cursor,total};
      }
      cursor+=duration;
    }
    return {cell:t.cells[0],cellIndex:0,localStep:0,repeatIndex:0,stepInTrack:0,cellStart:0,total};
  }

  async function initAudio(){
    if(audio) return;
    audio = new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
    master = audio.createGain(); master.gain.value=.65; master.connect(audio.destination);
    noiseBuffer = audio.createBuffer(1, audio.sampleRate*.5, audio.sampleRate);
    const d=noiseBuffer.getChannelData(0);
    let noiseState=0x6e6f6c61; // fixed "nola" seed: deterministic noise waveform
    for(let i=0;i<d.length;i++){
      noiseState^=noiseState<<13; noiseState^=noiseState>>>17; noiseState^=noiseState<<5;
      d[i]=((noiseState>>>0)/4294967295)*2-1;
    }
    song.tracks.forEach(ensureTrackAudio);
    els.audioState.textContent = `AUDIO: ${audio.sampleRate}HZ / ${audio.destination.maxChannelCount||2}CH`;
  }

  function ensureTrackAudio(track){
    if(!audio) return null;
    const key=String(track.id);
    let rt=trackAudio.get(key);
    if(!rt){
      const fx=new FX.TrackFxChain(audio);
      const volume=audio.createGain();
      fx.output.connect(volume).connect(master);
      rt={fx,volume};
      trackAudio.set(key,rt);
      fx.configure(track.effects||[]);
    }
    const target=track.muted?0:track.volume;
    rt.volume.gain.cancelScheduledValues(audio.currentTime);
    rt.volume.gain.setValueAtTime(target,audio.currentTime);
    return rt;
  }

  function configureTrackEffects(track){
    if(!audio) return;
    const rt=ensureTrackAudio(track);
    rt.fx.configure(track.effects||[]);
  }

  function updateTrackEffect(track,config){
    if(!audio) return;
    const rt=ensureTrackAudio(track);
    rt.fx.updateEffect(config);
  }

  function destroyTrackAudio(){
    for(const rt of trackAudio.values()){
      try{rt.fx.destroy();rt.volume.disconnect();}catch(_e){}
    }
    trackAudio.clear();
  }

  function destinationFor(track){ return track ? ensureTrackAudio(track).fx.input : master; }

  function registerSource(track,node){
    voiceRegistry.add(track ? track.id : 0,node);
    return node;
  }

  function releaseParam(param,at,value=.0001){
    try{
      if(typeof param.cancelAndHoldAtTime==='function') param.cancelAndHoldAtTime(at);
      else { param.cancelScheduledValues(at); param.setValueAtTime(Math.max(value,.0001),at); }
      param.exponentialRampToValueAtTime(.0001,at+.008);
    }catch(_e){}
  }

  function releaseBassVoice(voice,at){
    if(!voice || voice.ended) return;
    releaseParam(voice.gain.gain,at,voice.sustainLevel);
    try{ voice.osc.stop(at+.012); }catch(_e){}
    voice.endTime=at+.012;
    voice.released=true;
  }

  function releaseNjdVoice(voice,at){
    if(!voice || voice.ended) return;
    releaseParam(voice.gain.gain,at,voice.level);
    try{ voice.osc.stop(at+.016); }catch(_e){}
    voice.endTime=at+.016;
    voice.released=true;
  }

  function releaseTrack(trackId){
    if(!audio) return;
    const key=String(trackId), now=audio.currentTime;
    const bass=activeBassVoices.get(key);
    const njd=activeNjdVoices.get(key);
    if(bass) releaseBassVoice(bass,now);
    if(njd) releaseNjdVoice(njd,now);
    voiceRegistry.stopTrack(trackId,now+.018);
    activeBassVoices.delete(key);
    activeNjdVoices.delete(key);
  }

  function releaseAll(){
    if(!audio) return;
    const now=audio.currentTime;
    for(const voice of activeBassVoices.values()) releaseBassVoice(voice,now);
    for(const voice of activeNjdVoices.values()) releaseNjdVoice(voice,now);
    voiceRegistry.stopAll(now+.018);
    activeBassVoices.clear();
    activeNjdVoices.clear();
  }

  function setTrackMuted(track,muted){
    track.muted=!!muted;
    if(audio){
      const rt=ensureTrackAudio(track);
      rt.volume.gain.cancelScheduledValues(audio.currentTime);
      rt.volume.gain.setValueAtTime(track.muted?0:track.volume,audio.currentTime);
      if(track.muted){ releaseTrack(track.id); rt.fx.reset(); }
    }
  }

  function bass(track,event,v){
    const p={...ensureBassPatch(track)}, key=String(track.id);
    const previous=activeBassVoices.get(key);

    if(previous && !previous.ended && previous.endTime > event.start+.0005){
      if(event.legato){
        previous.osc.frequency.setValueAtTime(midiFreq(event.note),event.start);
        previous.osc.detune.setValueAtTime(p.detune,event.start);
        try{
          const g=previous.gain.gain;
          if(typeof g.cancelAndHoldAtTime==='function') g.cancelAndHoldAtTime(event.start);
          else g.cancelScheduledValues(event.start);
          const newSustain=Math.max(.0002,v*p.level*.72);
          g.setTargetAtTime(newSustain,event.start,.006);
          g.setValueAtTime(newSustain,Math.max(event.start+.01,event.end-.008));
          g.exponentialRampToValueAtTime(.0001,event.end);
          previous.sustainLevel=newSustain;
        }catch(_e){}
        try{ previous.osc.stop(event.end+.02); }catch(_e){}
        previous.endTime=event.end;
        previous.eventId=event.id;
        previous.note=event.note;
        previous.released=false;
        return previous;
      }
      releaseBassVoice(previous,event.start);
    }

    const osc=audio.createOscillator(), gain=audio.createGain(), filt=audio.createBiquadFilter();
    osc.type=p.waveform;
    osc.frequency.setValueAtTime(midiFreq(event.note),event.start);
    osc.detune.setValueAtTime(p.detune,event.start);
    filt.type='lowpass';
    filt.frequency.setValueAtTime(p.cutoff,event.start);
    filt.Q.setValueAtTime(p.resonance,event.start);
    const peak=Math.max(.0002,v*p.level);
    gain.gain.setValueAtTime(.0001,event.start);

    let stopTime;
    if(event.explicitGate){
      const release=0.008;
      const attack=Math.min(p.attack,Math.max(.001,event.duration*.35));
      const attackEnd=event.start+attack;
      const sustain=Math.max(.0002,peak*.72);
      const decayEnd=Math.min(event.end-release,attackEnd+p.decay);
      gain.gain.exponentialRampToValueAtTime(peak,attackEnd);
      if(decayEnd>attackEnd+.001) gain.gain.exponentialRampToValueAtTime(sustain,decayEnd);
      gain.gain.setValueAtTime(sustain,Math.max(decayEnd,event.end-release));
      gain.gain.exponentialRampToValueAtTime(.0001,event.end);
      stopTime=event.end+.02;
    }else{
      // Legacy v1/v0.5 behaviour: same short pluck envelope. Logical default gate
      // remains one step, but old songs keep their established sound.
      gain.gain.exponentialRampToValueAtTime(peak,event.start+p.attack);
      gain.gain.exponentialRampToValueAtTime(.0001,event.start+p.attack+p.decay);
      stopTime=event.start+p.attack+p.decay+.03;
    }

    osc.connect(filt).connect(gain).connect(destinationFor(track));
    const voice={eventId:event.id,trackId:track.id,note:event.note,osc,gain,filt,endTime:stopTime,sustainLevel:Math.max(.0002,peak*.72),ended:false,released:false};
    osc.onended=()=>{
      voice.ended=true;
      if(activeBassVoices.get(key)===voice) activeBassVoices.delete(key);
    };
    registerSource(track,osc);
    activeBassVoices.set(key,voice);
    osc.start(event.start);
    osc.stop(stopTime);
    return voice;
  }

  function njdSiren(track,event,v){
    const cfg={...ensureNjdConfig(track)}, key=String(track.id);
    const previous=activeNjdVoices.get(key);
    if(previous && !previous.ended && previous.endTime>event.start+.0005) releaseNjdVoice(previous,event.start);

    const osc=audio.createOscillator();
    const hp=audio.createBiquadFilter();
    const lp=audio.createBiquadFilter();
    const gain=audio.createGain();
    const prof=NJD.profile(cfg);
    const duration=Math.max(.035,event.duration);
    const phaseOffset=mod((event.start-transportOriginTime)*prof.beatHz,1);
    const curve=NJD.buildSweepCurve(cfg,duration,128,phaseOffset);

    osc.type=NJD.oscillatorType(cfg);
    osc.frequency.setValueCurveAtTime(curve,event.start,duration);
    hp.type='highpass'; hp.frequency.setValueAtTime(70,event.start); hp.Q.setValueAtTime(.55,event.start);
    lp.type='lowpass'; lp.frequency.setValueAtTime(prof.filter,event.start); lp.Q.setValueAtTime(prof.q,event.start);

    const level=Math.max(.0002,v*.34);
    const attack=Math.min(.006,duration*.16);
    const release=Math.min(.024,duration*.28);
    gain.gain.setValueAtTime(.0001,event.start);
    gain.gain.exponentialRampToValueAtTime(level,event.start+Math.max(.001,attack));
    const hold=Math.max(event.start+attack,event.start+duration-release);
    gain.gain.setValueAtTime(level,hold);
    gain.gain.exponentialRampToValueAtTime(.0001,event.start+duration);

    osc.connect(hp).connect(lp).connect(gain).connect(destinationFor(track));
    const voice={eventId:event.id,trackId:track.id,osc,gain,hp,lp,endTime:event.start+duration+.02,level,ended:false,released:false};
    osc.onended=()=>{
      voice.ended=true;
      if(activeNjdVoices.get(key)===voice) activeNjdVoices.delete(key);
    };
    registerSource(track,osc);
    activeNjdVoices.set(key,voice);
    osc.start(event.start);
    osc.stop(event.start+duration+.02);
    return voice;
  }

  function kick(track,v,t){
    const o=audio.createOscillator(), g=audio.createGain(); o.type='sine';
    o.frequency.setValueAtTime(130,t); o.frequency.exponentialRampToValueAtTime(48,t+.11);
    g.gain.setValueAtTime(Math.max(.0002,v*.9),t); g.gain.exponentialRampToValueAtTime(.0001,t+.16);
    o.connect(g).connect(destinationFor(track)); registerSource(track,o); o.start(t); o.stop(t+.18);
  }
  function snare(track,v,t){
    const src=audio.createBufferSource(), hp=audio.createBiquadFilter(), g=audio.createGain(); src.buffer=noiseBuffer;
    hp.type='highpass'; hp.frequency.value=1000; g.gain.setValueAtTime(v*.38,t); g.gain.exponentialRampToValueAtTime(.0001,t+.10);
    src.connect(hp).connect(g).connect(destinationFor(track)); registerSource(track,src); src.start(t); src.stop(t+.11);
    const o=audio.createOscillator(), og=audio.createGain(); o.type='triangle'; o.frequency.value=180;
    og.gain.setValueAtTime(v*.15,t); og.gain.exponentialRampToValueAtTime(.0001,t+.07); o.connect(og).connect(destinationFor(track)); registerSource(track,o); o.start(t); o.stop(t+.08);
  }
  function hat(track,v,t,open){
    const src=audio.createBufferSource(), hp=audio.createBiquadFilter(), g=audio.createGain(); src.buffer=noiseBuffer;
    hp.type='highpass'; hp.frequency.value=6500; const d=open?.24:.045;
    g.gain.setValueAtTime(v*.18,t); g.gain.exponentialRampToValueAtTime(.0001,t+d);
    src.connect(hp).connect(g).connect(destinationFor(track)); registerSource(track,src); src.start(t); src.stop(t+d+.01);
  }
  function clave(track,v,t){
    const o=audio.createOscillator(), g=audio.createGain(); o.type='sine'; o.frequency.value=2350;
    g.gain.setValueAtTime(v*.18,t); g.gain.exponentialRampToValueAtTime(.0001,t+.035); o.connect(g).connect(destinationFor(track)); registerSource(track,o); o.start(t); o.stop(t+.04);
  }
  function click(track,v,t){
    const o=audio.createOscillator(), g=audio.createGain(); o.frequency.value=900;
    g.gain.setValueAtTime(Math.max(.0001,v*.08),t); g.gain.exponentialRampToValueAtTime(.0001,t+.025); o.connect(g).connect(destinationFor(track)); registerSource(track,o); o.start(t); o.stop(t+.03);
  }

  function timingDebug(event){
    if(!DEBUG_TIMING || !audio) return;
    const delay=Math.max(0,(event.start-audio.currentTime)*1000);
    const id=setTimeout(()=>{
      const actual=audio.currentTime, delta=(actual-event.start)*1000;
      console.debug(`[NOLA TIMING] ${event.id} scheduled=${event.start.toFixed(6)} actual=${actual.toFixed(6)} delta=${delta.toFixed(2)}ms`);
    },delay);
    paintTimers.add(id);
  }

  function scheduleEvent(track,step,event){
    if(!step?.on || track.volume<=0 || track.muted) return;
    const velocity=stepVelocity(step);
    const v=(velocity/127);
    timingDebug(event);
    switch(track.player){
      case 'mt40-bass': bass(track,event,v); break;
      case 'mt40-kick': kick(track,v,event.start); break;
      case 'mt40-snare': snare(track,v,event.start); break;
      case 'mt40-hat': hat(track,v,event.start,false); break;
      case 'mt40-openhat': hat(track,v,event.start,true); break;
      case 'mt40-clave': clave(track,v,event.start); break;
      case 'njd-se1': njdSiren(track,event,v); break;
      case 'sample': click(track,v*.4,event.start); break;
    }
  }

  function straightTimeForStep(stepIndex){
    return Core.straightStepTime(transportOriginTime,transportOriginStep,stepIndex,transportBpm);
  }

  function scheduler(){
    if(!playing || !audio) return;
    const stepDur=Core.stepSeconds(transportBpm);
    const lookAhead=Math.max(.12,stepDur*.60);

    // If Android/browser was suspended, jump the scheduling cursor to the
    // current absolute grid instead of creating a catch-up burst.
    const tooOld=audio.currentTime-stepDur;
    if(straightTimeForStep(globalStep)<tooOld){
      const skipped=Math.max(0,Math.floor((audio.currentTime-transportOriginTime)/stepDur)+transportOriginStep);
      globalStep=Math.max(globalStep,skipped);
    }

    while(straightTimeForStep(globalStep) < audio.currentTime+lookAhead){
      const absoluteStep=globalStep;
      song.tracks.forEach(t=>{
        const pos=locateTrackStep(t,absoluteStep), step=pos.cell.steps[pos.localStep];
        if(!step?.on || t.muted || t.volume<=0) return;
        const swing=Core.effectiveSwing(has(t,'swing')?t.swing:undefined,has(song,'swing')?song.swing:undefined);
        const event=Core.makeNoteEvent({
          id:`${t.id}:${absoluteStep}:${++eventSerial}`,
          trackId:t.id,
          note:stepNote(step,t),
          velocity:stepVelocity(step),
          stepIndex:absoluteStep,
          bpm:transportBpm,
          swing,
          offset:stepOffset(step),
          gate:has(step,'gate')?step.gate:undefined,
          legato:!!step.legato,
          originTime:transportOriginTime,
          originStep:transportOriginStep
        });
        scheduleEvent(t,step,event);
      });

      const displayTime=straightTimeForStep(absoluteStep);
      const delay=Math.max(0,(displayTime-audio.currentTime)*1000);
      const id=setTimeout(()=>{
        paintTimers.delete(id);
        if(playing) paintPlayhead(absoluteStep);
      },delay);
      paintTimers.add(id);
      globalStep++;
    }
  }

  async function play(){
    await initAudio();
    if(audio.state==='suspended') await audio.resume();
    if(playing) return;
    transportBpm=Number(song.bpm);
    const stepDur=Core.stepSeconds(transportBpm);
    transportOriginStep=globalStep;
    transportOriginTime=audio.currentTime+Math.max(.08,stepDur*.55);
    song.tracks.forEach(t=>{
      const rt=ensureTrackAudio(t);
      rt.volume.gain.setValueAtTime(t.muted?0:t.volume,audio.currentTime);
    });
    playing=true;
    els.run.textContent='RUN';
    els.audioState.textContent=`AUDIO: ${audio.sampleRate}HZ / ${audio.destination.maxChannelCount||2}CH`;
    scheduler(); timer=setInterval(scheduler,20);
  }

  function stop(){
    playing=false;
    clearInterval(timer); timer=null;
    for(const id of paintTimers) clearTimeout(id);
    paintTimers.clear();
    releaseAll();
    for(const rt of trackAudio.values()) rt.fx.reset();
    els.run.textContent='HALT';
    clearPlayhead();
  }

  function reset(){ stop(); globalStep=0; lastPaintedStep=0; paintPlayhead(0); }

  function paintPlayhead(step){
    lastPaintedStep=step;
    els.globalStep.textContent=String(step%100).padStart(2,'0');
    const beat=Math.floor((step%16)/4)+1, bar=Math.floor(step/16)+1;
    els.bar.textContent=`BAR ${String(bar).padStart(3,'0')}:${String(beat).padStart(2,'0')}`;
    document.querySelectorAll('.playing,.playing-cell').forEach(e=>e.classList.remove('playing','playing-cell'));
    song.tracks.forEach((t,i)=>{
      const pos=locateTrackStep(t,step);
      if(runnerMode==='steps') document.querySelector(`.track-row[data-track="${i}"] .mini-step[data-abs-step="${pos.stepInTrack}"]`)?.classList.add('playing');
      else document.querySelector(`.track-row[data-track="${i}"] .runner-cell[data-cell="${pos.cellIndex}"]`)?.classList.add('playing-cell');
      if(i===activeTrack){
        document.querySelector(`.cell-card[data-cell="${pos.cellIndex}"]`)?.classList.add('playing-cell');
        if(activeCell===pos.cellIndex) document.querySelector(`.step[data-step="${pos.localStep}"]`)?.classList.add('playing');
      }
    });
  }
  function clearPlayhead(){ document.querySelectorAll('.playing,.playing-cell').forEach(e=>e.classList.remove('playing','playing-cell')); }

  function selectTrack(index,cellIndex=0){
    activeTrack=clamp(index,0,song.tracks.length-1);
    activeCell=clamp(cellIndex,0,song.tracks[activeTrack].cells.length-1);
    selectedStep=null;
    renderAll();
  }

  function renderAll(){
    renderRows(); renderTabs(); renderArrangement(); renderEditor(); renderFxArea(); syncJson();
    els.bpm.value=song.bpm;
    els.swing.value=has(song,'swing')?Number(song.swing).toFixed(2):'0.50';
    els.runnerSteps.classList.toggle('active',runnerMode==='steps');
    els.runnerSong.classList.toggle('active',runnerMode==='song');
  }

  function renderRows(){
    els.rows.innerHTML='';
    song.tracks.forEach((t,i)=>{
      const row=document.createElement('div');
      row.className='track-row'+(i===activeTrack?' active-track':'')+(t.muted?' muted-track':'');
      row.dataset.track=i;
      const hasFx=Array.isArray(t.effects)&&t.effects.length>0;
      const liveFx=hasFx&&t.effects.some(f=>f.enabled!==false);
      row.innerHTML=`<span>${String(i+1).padStart(2,'0')}</span><span class="track-name"></span><button type="button" class="key runner-mute${t.muted?' is-on':''}">MUTE</button><button type="button" class="key runner-fx${liveFx?' has-fx':''}">FX${hasFx?` ${t.effects.length}`:''}</button><span class="runner-content"></span>`;
      row.onclick=()=>selectTrack(i,0);
      row.querySelector('.track-name').textContent=t.name;
      const muteBtn=row.querySelector('.runner-mute');
      muteBtn.onclick=(ev)=>{
        ev.stopPropagation();
        setTrackMuted(t,!t.muted);
        renderRows(); syncJson();
        setMsg(`${t.name} ${t.muted?'MUTED':'UNMUTED'}`);
      };
      row.querySelector('.runner-fx').onclick=(ev)=>{
        ev.stopPropagation();
        activeTrack=i; activeCell=0; selectedStep=null; fxOpen=true; renderAll();
        requestAnimationFrame(()=>els.fxArea.scrollIntoView({behavior:'smooth',block:'nearest'}));
      };
      const content=row.querySelector('.runner-content');
      if(runnerMode==='steps') renderRunnerSteps(content,t,i);
      else renderRunnerCells(content,t,i);
      els.rows.appendChild(row);
    });
  }

  function renderRunnerSteps(container,t,trackIndex){
    container.className='runner-content mini-steps';
    let absolute=0;
    t.cells.forEach((c,ci)=>{
      for(let r=0;r<c.repeat;r++){
        c.steps.forEach((s,si)=>{
          const d=document.createElement('span');
          d.className='mini-step'+(s.on?' on '+toneClass(trackIndex,ci,si):'')+(si===0?' cell-break':'');
          d.dataset.absStep=absolute++;
          const expr=s.on?` G${stepGate(s)} ${formatOffset(stepOffset(s))}`:'';
          d.title=`${c.name} / ${si+1}${c.repeat>1?` / REP ${r+1}`:''}${expr}`;
          container.appendChild(d);
        });
      }
    });
  }

  function renderRunnerCells(container,t,trackIndex){
    container.className='runner-content runner-cells';
    t.cells.forEach((c,ci)=>{
      const d=document.createElement('button');
      d.type='button';
      d.className=`runner-cell ${cellToneClass(trackIndex,ci)}`;
      d.dataset.cell=ci;
      d.style.setProperty('--duration',cellDuration(c));
      d.innerHTML=`<b>${escapeHtml(c.name)}</b><span>${c.length}${c.repeat>1?` ×${c.repeat}`:''}</span>`;
      d.onclick=(ev)=>{ev.stopPropagation();selectTrack(trackIndex,ci);};
      container.appendChild(d);
    });
  }

  function renderTabs(){
    els.tabs.innerHTML='';
    song.tracks.forEach((t,i)=>{
      const b=document.createElement('button');
      b.className='key tab'+(i===activeTrack?' active':'');
      b.textContent=String(i+1).padStart(2,'0'); b.title=t.name;
      b.onclick=()=>selectTrack(i,0);
      els.tabs.appendChild(b);
    });
  }

  function renderArrangement(){
    const t=currentTrack();
    els.arrangeTitle.textContent=`ARRANGEMENT / ${String(activeTrack+1).padStart(2,'0')} ${t.name} / ${trackDuration(t)} STEPS`;
    els.cellStrip.innerHTML='';
    t.cells.forEach((c,ci)=>{
      const b=document.createElement('button');
      b.type='button';
      b.className=`cell-card ${cellToneClass(activeTrack,ci)}${ci===activeCell?' active':''}`;
      b.dataset.cell=ci;
      b.style.setProperty('--duration',cellDuration(c));
      b.innerHTML=`<span class="cell-name">${escapeHtml(c.name)}</span><span class="cell-meta">${c.length} STEP${c.length===1?'':'S'}${c.repeat>1?` / ×${c.repeat}`:''}</span>`;
      b.onclick=()=>{activeCell=ci;selectedStep=null;renderArrangement();renderEditor();syncJson();};
      els.cellStrip.appendChild(b);
    });
  }

  function computeGateTails(steps){
    const tails=new Set(), heads=new Set(), crosses=new Set();
    for(let i=0;i<steps.length;i++){
      const s=steps[i];
      if(!s?.on) continue;
      const gate=stepGate(s);
      if(gate<=1) continue;
      heads.add(i);
      if(i+gate>steps.length) crosses.add(i);
      for(let k=1;k<gate && i+k<steps.length;k++){
        if(steps[i+k]?.on) break;
        tails.add(i+k);
      }
    }
    return {tails,heads,crosses};
  }

  function microMark(offset){ return offset<-.0001?'←':offset>.0001?'→':''; }
  function formatOffset(offset){ return `${offset>0?'+':''}${Number(offset).toFixed(2)}`; }

  function renderEditor(){
    const t=currentTrack(), c=currentCell(), gateVisual=computeGateTails(c.steps);
    els.trackTitle.textContent=`${String(activeTrack+1).padStart(2,'0')} / ${t.name} / CELL ${c.name}`;
    els.trackName.value=t.name; els.trackPlayer.value=t.player; els.trackLength.value=String(c.length); els.trackOutput.value=String(t.output);
    els.trackVolume.value=t.volume; els.trackSwing.value=has(t,'swing')?Number(t.swing).toFixed(2):''; els.baseNote.value=t.baseNote; els.cellName.value=c.name; els.cellRepeat.value=c.repeat;
    els.baseNoteWrap.hidden=t.player==='njd-se1';
    renderBassPatch(t);
    renderNjdPanel(t);
    els.grid.innerHTML='';
    c.steps.forEach((s,i)=>{
      const d=document.createElement('div');
      let cls='step'+(s.on?' on '+toneClass(activeTrack,activeCell,i):'')+(i===selectedStep?' selected':'');
      if(isGateVisual(t) && gateVisual.heads.has(i)) cls+=' gate-head';
      if(isGateVisual(t) && gateVisual.tails.has(i) && !s.on) cls+=' gate-tail';
      if(isGateVisual(t) && gateVisual.crosses.has(i)) cls+=' gate-cross';
      d.className=cls; d.dataset.step=i;
      const off=stepOffset(s), micro=s.on?microMark(off):'';
      const noteText=isPitched(t) ? (s.on?midiName(stepNote(s,t)):(gateVisual.tails.has(i)?'━':'·')) : (s.on?'●':(isGateVisual(t)&&gateVisual.tails.has(i)?'━':'·'));
      d.innerHTML=`<span class="num">${String(i+1).padStart(2,'0')}</span><span class="note">${noteText}</span><span class="vel">${s.on?'v'+stepVelocity(s):''}</span>${micro?`<span class="micro">${micro}</span>`:''}${s.on&&s.legato?'<span class="legato-mark">L</span>':''}`;
      d.onclick=(ev)=>{
        selectedStep=i;
        if(ev.shiftKey){
          s.on=true; ensureStepDefaults(s,t); s.velocity=s.velocity>=127?64:Math.min(127,s.velocity+21);
        }else{
          s.on=!s.on; if(s.on) ensureStepDefaults(s,t);
        }
        renderRows(); renderEditor(); syncJson();
      };
      els.grid.appendChild(d);
    });
    els.selectedInfo.textContent=selectedStep==null?'SEL --':`SEL ${selectedStep+1} ${isPitched(t)?midiName(stepNote(c.steps[selectedStep],t)):''}`;
    renderStepInspector();
  }

  function renderStepInspector(){
    const t=currentTrack(), s=selectedStepData();
    if(!s){ els.stepInspector.hidden=true; return; }
    els.stepInspector.hidden=false;
    els.stepEditTitle.textContent=`STEP ${String(selectedStep+1).padStart(2,'0')}${s.on?' / ON':' / OFF'}`;
    els.stepNoteWrap.hidden=!isPitched(t);
    els.stepLegatoWrap.hidden=!isPitched(t);
    els.stepNote.value=stepNote(s,t);
    els.stepVelocity.value=stepVelocity(s); els.stepVelocityValue.textContent=String(stepVelocity(s));
    els.stepGate.value=stepGate(s);
    els.stepOffset.value=stepOffset(s); els.stepOffsetValue.textContent=formatOffset(stepOffset(s));
    els.stepLegato.checked=!!s.legato;
    const swing=Core.effectiveSwing(has(t,'swing')?t.swing:undefined,has(song,'swing')?song.swing:undefined);
    els.stepTimingReadout.textContent=`SWG ${swing.toFixed(2)} / OFF ${formatOffset(stepOffset(s))} / G${stepGate(s)}`;
  }

  function escapeHtml(v){ return String(v).replace(/[&<>'"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[ch])); }
  function isPitched(t){ return t.player==='mt40-bass'; }
  function isGateVisual(t){ return isPitched(t) || t.player==='njd-se1'; }

  function renderBassPatch(t){
    const active=t.player==='mt40-bass';
    els.bassPanel.hidden=!active;
    if(!active) return;
    const p=ensureBassPatch(t);
    els.bassWaveform.value=p.waveform;
    els.bassCutoff.value=p.cutoff; els.bassCutoffValue.textContent=`${Math.round(p.cutoff)} HZ`;
    els.bassResonance.value=p.resonance; els.bassResonanceValue.textContent=p.resonance.toFixed(1);
    els.bassAttack.value=p.attack; els.bassAttackValue.textContent=`${Math.round(p.attack*1000)} MS`;
    els.bassDecay.value=p.decay; els.bassDecayValue.textContent=`${Math.round(p.decay*1000)} MS`;
    els.bassLevel.value=p.level; els.bassLevelValue.textContent=p.level.toFixed(2);
    els.bassDetune.value=p.detune; els.bassDetuneValue.textContent=`${Math.round(p.detune)} CT`;
  }

  function renderNjdPanel(t){
    const active=t.player==='njd-se1';
    els.njdPanel.hidden=!active;
    if(!active) return;
    const cfg=ensureNjdConfig(t);
    els.njdReadout.textContent=`BASE ${cfg.base} / MODE ${cfg.mode} / BEAT ${cfg.beat}`;
    for(const [group,value] of [[els.njdBase,cfg.base],[els.njdMode,cfg.mode],[els.njdBeat,cfg.beat]]){
      group.querySelectorAll('button[data-value]').forEach(btn=>btn.classList.toggle('active',Number(btn.dataset.value)===value));
    }
  }

  function setNjdControl(name,value){
    const t=currentTrack(); if(t.player!=='njd-se1') return;
    const cfg={...ensureNjdConfig(t),[name]:Number(value)};
    try{ t.njd=NJD.sanitizeConfig(cfg); markExpressive(); renderNjdPanel(t); syncJson(); }
    catch(e){ setMsg(e.message); renderNjdPanel(t); }
  }

  function updateBassPatchFromControls(){
    const t=currentTrack(); if(t.player!=='mt40-bass') return;
    t.synth=sanitizeBassPatch({
      waveform:els.bassWaveform.value, cutoff:els.bassCutoff.value, resonance:els.bassResonance.value,
      attack:els.bassAttack.value, decay:els.bassDecay.value, level:els.bassLevel.value, detune:els.bassDetune.value
    });
    renderBassPatch(t); syncJson();
  }

  function defaultEffect(type,id){
    if(type==='gain') return {id,type:'gain',enabled:true,gain:1};
    if(type==='distortion') return {id,type:'distortion',enabled:true,shape:'soft',drive:.5,tone:.5,mix:1,level:1,bias:0};
    return {id,type:'reverb',enabled:true,time:.35,mix:.2,tone:.5,level:1};
  }

  function effectPrefix(type){ return type==='distortion'?'dist':type==='reverb'?'verb':'gain'; }
  function nextEffectId(track,type){
    const used=new Set((track.effects||[]).map(f=>f.id));
    const prefix=effectPrefix(type);
    let n=1; while(used.has(`${prefix}${n}`)) n++;
    return `${prefix}${n}`;
  }

  function effectValue(v,digits=2){ return Number(v).toFixed(digits); }

  function sliderRow(effect,key,label,min,max,step,digits=2){
    const row=document.createElement('label'); row.className='param-line fx-param';
    const head=document.createElement('span'), out=document.createElement('output');
    head.textContent=label; out.textContent=effectValue(effect[key],digits); head.appendChild(out);
    const input=document.createElement('input'); input.type='range'; input.min=String(min); input.max=String(max); input.step=String(step); input.value=String(effect[key]);
    input.dataset.fxParam=key;
    input.oninput=()=>{
      effect[key]=Number(input.value); out.textContent=effectValue(effect[key],digits);
      updateTrackEffect(currentTrack(),effect); syncJson();
    };
    row.append(head,input); return row;
  }

  function renderFxArea(){
    const t=currentTrack();
    els.fxArea.hidden=!fxOpen;
    if(!fxOpen) return;
    if(!Array.isArray(t.effects)) t.effects=[];
    els.fxTitle.textContent=`${String(activeTrack+1).padStart(2,'0')} ${t.name} / TRACK FX`;
    els.fxChainLabel.textContent=t.effects.length?t.effects.map(f=>f.id.toUpperCase()).join(' → '):'DRY';
    els.fxList.innerHTML='';

    if(!t.effects.length){
      const empty=document.createElement('div'); empty.className='fx-empty'; empty.textContent='NO INSERTS / DRY SIGNAL'; els.fxList.appendChild(empty); return;
    }

    t.effects.forEach((effect,index)=>{
      const panel=document.createElement('section'); panel.className='module-panel panel--fx effect-panel'; panel.dataset.fxId=effect.id;
      const head=document.createElement('div'); head.className='module-head';
      const name=document.createElement('div'); name.className='fx-name';
      name.innerHTML=`<b>${escapeHtml(effect.type.toUpperCase())}</b><span>fx.${escapeHtml(effect.id)}</span>`;
      const tools=document.createElement('div'); tools.className='fx-tools';
      const enableLabel=document.createElement('label'); enableLabel.className='fx-enable'; enableLabel.innerHTML='<span>ON</span>';
      const enabled=document.createElement('input'); enabled.type='checkbox'; enabled.checked=effect.enabled!==false;
      enabled.onchange=()=>{ effect.enabled=enabled.checked; updateTrackEffect(t,effect); panel.classList.toggle('is-bypassed',!effect.enabled); renderRows(); syncJson(); };
      enableLabel.appendChild(enabled);
      const up=document.createElement('button'); up.type='button'; up.className='key mini-key'; up.textContent='↑'; up.disabled=index===0;
      up.onclick=()=>moveEffect(index,-1);
      const down=document.createElement('button'); down.type='button'; down.className='key mini-key'; down.textContent='↓'; down.disabled=index===t.effects.length-1;
      down.onclick=()=>moveEffect(index,1);
      const remove=document.createElement('button'); remove.type='button'; remove.className='key mini-key'; remove.textContent='DEL'; remove.onclick=()=>removeEffect(index);
      tools.append(enableLabel,up,down,remove); head.append(name,tools); panel.appendChild(head);
      panel.classList.toggle('is-bypassed',effect.enabled===false);

      const body=document.createElement('div'); body.className='effect-controls';
      if(effect.type==='gain'){
        body.appendChild(sliderRow(effect,'gain','GAIN',0,4,.01,2));
      }else if(effect.type==='distortion'){
        body.append(
          sliderRow(effect,'drive','DRIVE',0,1,.01,2),
          sliderRow(effect,'tone','TONE',0,1,.01,2),
          sliderRow(effect,'mix','MIX',0,1,.01,2),
          sliderRow(effect,'level','LEVEL',0,2,.01,2),
          sliderRow(effect,'bias','BIAS',-1,1,.01,2)
        );
        const shape=document.createElement('div'); shape.className='fx-shape';
        const lab=document.createElement('span'); lab.textContent='SHAPE'; shape.appendChild(lab);
        const seg=document.createElement('div'); seg.className='fx-segment';
        FX.DISTORTION_SHAPES.forEach(value=>{
          const b=document.createElement('button'); b.type='button'; b.className='key mini-key'+(effect.shape===value?' active':''); b.textContent=value.toUpperCase();
          b.onclick=()=>{effect.shape=value;updateTrackEffect(t,effect);renderFxArea();syncJson();}; seg.appendChild(b);
        });
        shape.appendChild(seg); body.appendChild(shape);
      }else if(effect.type==='reverb'){
        body.append(
          sliderRow(effect,'time','TIME',0,1,.01,2),
          sliderRow(effect,'mix','MIX',0,1,.01,2),
          sliderRow(effect,'tone','TONE',0,1,.01,2),
          sliderRow(effect,'level','LEVEL',0,2,.01,2)
        );
      }
      panel.appendChild(body); els.fxList.appendChild(panel);
    });
  }

  function addEffect(){
    const t=currentTrack(), type=els.addFxType.value, id=nextEffectId(t,type);
    t.effects.push(defaultEffect(type,id)); markExpressive(); configureTrackEffects(t); renderFxArea(); renderRows(); syncJson(); setMsg(`${id.toUpperCase()} ADDED`);
  }

  function removeEffect(index){
    const t=currentTrack(), fx=t.effects[index]; if(!fx)return;
    t.effects.splice(index,1); configureTrackEffects(t); renderFxArea(); renderRows(); syncJson(); setMsg(`${fx.id.toUpperCase()} REMOVED`);
  }

  function moveEffect(index,dir){
    const t=currentTrack(), target=index+dir; if(target<0||target>=t.effects.length)return;
    [t.effects[index],t.effects[target]]=[t.effects[target],t.effects[index]];
    configureTrackEffects(t); renderFxArea(); renderRows(); syncJson();
  }

  function resetCurrentFxState(){
    const t=currentTrack(); if(audio) ensureTrackAudio(t).fx.reset(); setMsg('FX STATE RESET');
  }

  function resizeCell(c,len,baseNote){
    len=clamp(Math.round(Number(len)||16),1,128);
    const old=c.steps; c.length=len;
    c.steps=Array.from({length:len},(_,i)=>old[i]?{...old[i]}:{on:false});
    c.steps.forEach(s=>{ if(s.on) ensureStepDefaults(s,{baseNote}); });
  }
  function rotate(dir){
    const c=currentCell(); if(c.steps.length<2) return;
    if(dir<0)c.steps.push(c.steps.shift()); else c.steps.unshift(c.steps.pop());
    renderAll();
  }
  function nextCellName(t){
    const used=new Set(t.cells.map(c=>String(c.name).toUpperCase()));
    for(let i=0;i<26;i++){ const n=String.fromCharCode(65+i); if(!used.has(n)) return n; }
    return `C${t.cells.length+1}`;
  }
  function addCell(){
    const t=currentTrack(), source=currentCell(), name=nextCellName(t);
    const steps=Array.from({length:source.length},()=>({on:false}));
    t.cells.splice(activeCell+1,0,mkCell(name,source.length,steps,1));
    activeCell++; selectedStep=null; song.version=Math.max(2,Number(song.version)||2); renderAll(); setMsg(`CELL ${name} ADDED`);
  }
  function duplicateCell(){
    const t=currentTrack(), source=currentCell(), name=nextCellName(t);
    const clone={name,length:source.length,repeat:source.repeat,steps:source.steps.map(s=>({...s}))};
    t.cells.splice(activeCell+1,0,clone);
    activeCell++; selectedStep=null; song.version=Math.max(2,Number(song.version)||2); renderAll(); setMsg(`CELL ${name} DUPLICATED`);
  }
  function deleteCell(){
    const t=currentTrack(); if(t.cells.length===1){ setMsg('ONE CELL MINIMUM'); return; }
    const removed=t.cells.splice(activeCell,1)[0];
    activeCell=clamp(activeCell,0,t.cells.length-1); selectedStep=null; song.version=Math.max(2,Number(song.version)||2); renderAll(); setMsg(`CELL ${removed.name} DELETED`);
  }
  function moveCell(dir){
    const t=currentTrack(), target=activeCell+dir; if(target<0 || target>=t.cells.length) return;
    [t.cells[activeCell],t.cells[target]]=[t.cells[target],t.cells[activeCell]];
    activeCell=target; song.version=Math.max(2,Number(song.version)||2); renderAll();
  }

  function syncJson(){ els.json.value=JSON.stringify(Core.toSerializableSong(song),null,2); }
  function setMsg(s){ els.footer.textContent=s; clearTimeout(setMsg.t); setMsg.t=setTimeout(()=>els.footer.textContent='READY_',3000); }
  function markExpressive(){ song.version=Math.max(2,Number(song.version)||2); }

  function changeSelected(mutator){
    const s=selectedStepData(); if(!s) return;
    mutator(s,currentTrack());
    markExpressive(); renderEditor(); syncJson();
  }

  els.play.onclick=play; els.stop.onclick=stop; els.reset.onclick=reset;
  els.fill.onclick=async()=>{await initAudio(); const t=audio.currentTime+.02; snare(null,.8,t);snare(null,.6,t+.08);snare(null,.9,t+.16);kick(null,.8,t+.24);};
  els.bpm.onchange=()=>{
    const n=Number(els.bpm.value);
    if(!Number.isFinite(n)||n<30||n>240){ els.bpm.value=song.bpm; setMsg('BPM RANGE 30..240'); return; }
    song.bpm=n; syncJson();
    if(playing) setMsg(`BPM ${n} SAVED / ACTIVE ${transportBpm} UNTIL RESTART`);
  };
  els.swing.onchange=()=>{
    try{ song.swing=Core.normalizeSwing(Number(els.swing.value)); markExpressive(); renderEditor(); syncJson(); }
    catch(e){ els.swing.value=has(song,'swing')?song.swing:0.50; setMsg(e.message); }
  };
  els.runnerSteps.onclick=()=>{runnerMode='steps';renderRows();els.runnerSteps.classList.add('active');els.runnerSong.classList.remove('active');};
  els.runnerSong.onclick=()=>{runnerMode='song';renderRows();els.runnerSong.classList.add('active');els.runnerSteps.classList.remove('active');};

  els.trackName.onchange=()=>{currentTrack().name=els.trackName.value.trim()||`TRACK ${activeTrack+1}`;renderAll();};
  els.trackPlayer.onchange=()=>{
    const t=currentTrack(); releaseTrack(t.id); t.player=els.trackPlayer.value;
    if(t.player==='mt40-bass') ensureBassPatch(t);
    if(t.player==='njd-se1') ensureNjdConfig(t);
    markExpressive(); renderAll();
  };
  els.trackLength.onchange=()=>{const t=currentTrack(),c=currentCell();resizeCell(c,els.trackLength.value,t.baseNote);selectedStep=null;renderAll();};
  els.trackOutput.onchange=()=>{currentTrack().output=els.trackOutput.value;renderAll();};
  els.trackVolume.oninput=()=>{const t=currentTrack();t.volume=Number(els.trackVolume.value);if(audio){const rt=ensureTrackAudio(t);rt.volume.gain.setTargetAtTime(t.muted?0:t.volume,audio.currentTime,.006);}syncJson();};
  els.trackSwing.onchange=()=>{
    const t=currentTrack(), raw=els.trackSwing.value.trim();
    if(raw===''){ delete t.swing; renderEditor(); syncJson(); return; }
    try{ t.swing=Core.normalizeSwing(Number(raw)); markExpressive(); renderEditor(); syncJson(); }
    catch(e){ els.trackSwing.value=has(t,'swing')?t.swing:''; setMsg(e.message); }
  };
  els.baseNote.onchange=()=>{const t=currentTrack();t.baseNote=clamp(Number(els.baseNote.value),24,84);syncJson();};
  els.cellName.onchange=()=>{const c=currentCell();c.name=(els.cellName.value.trim()||defaultCellName(activeCell)).slice(0,12);renderAll();};
  els.cellRepeat.onchange=()=>{currentCell().repeat=clamp(Math.round(Number(els.cellRepeat.value)||1),1,64);song.version=Math.max(2,Number(song.version)||2);renderAll();};

  els.addCell.onclick=addCell; els.dupCell.onclick=duplicateCell; els.deleteCell.onclick=deleteCell;
  els.cellLeft.onclick=()=>moveCell(-1); els.cellRight.onclick=()=>moveCell(1);
  els.clear.onclick=()=>{currentCell().steps.forEach((s,i)=>currentCell().steps[i]={on:false});renderAll();};
  els.left.onclick=()=>rotate(-1); els.right.onclick=()=>rotate(1);

  els.grid.onkeydown=(ev)=>{
    if(selectedStep==null) return;
    const t=currentTrack(),s=selectedStepData();
    if(isPitched(t)&&(ev.key==='ArrowUp'||ev.key==='ArrowDown')){
      ev.preventDefault(); ensureStepDefaults(s,t); s.note=clamp(s.note+(ev.key==='ArrowUp'?1:-1),0,127); renderEditor();syncJson();
    }
  };

  els.stepNote.onchange=()=>changeSelected((s,t)=>{s.note=clamp(Math.round(Number(els.stepNote.value)||t.baseNote),0,127);});
  els.stepVelocity.oninput=()=>changeSelected(s=>{s.velocity=clamp(Math.round(Number(els.stepVelocity.value)||100),1,127);});
  els.velocityDown.onclick=()=>changeSelected(s=>{s.velocity=clamp(stepVelocity(s)-4,1,127);});
  els.velocityUp.onclick=()=>changeSelected(s=>{s.velocity=clamp(stepVelocity(s)+4,1,127);});
  els.stepGate.onchange=()=>changeSelected(s=>{s.gate=clamp(Math.round(Number(els.stepGate.value)||1),Core.MIN_GATE,Core.MAX_GATE);});
  els.gateDown.onclick=()=>changeSelected(s=>{s.gate=clamp(stepGate(s)-1,Core.MIN_GATE,Core.MAX_GATE);});
  els.gateUp.onclick=()=>changeSelected(s=>{s.gate=clamp(stepGate(s)+1,Core.MIN_GATE,Core.MAX_GATE);});
  els.stepOffset.oninput=()=>changeSelected(s=>{const v=clamp(Number(els.stepOffset.value)||0,Core.MIN_OFFSET,Core.MAX_OFFSET);if(Math.abs(v)<.0001)delete s.offset;else s.offset=Number(v.toFixed(2));});
  els.offsetEarly.onclick=()=>changeSelected(s=>{const v=clamp(stepOffset(s)-.01,Core.MIN_OFFSET,Core.MAX_OFFSET);if(Math.abs(v)<.0001)delete s.offset;else s.offset=Number(v.toFixed(2));});
  els.offsetLate.onclick=()=>changeSelected(s=>{const v=clamp(stepOffset(s)+.01,Core.MIN_OFFSET,Core.MAX_OFFSET);if(Math.abs(v)<.0001)delete s.offset;else s.offset=Number(v.toFixed(2));});
  els.offsetZero.onclick=()=>changeSelected(s=>{delete s.offset;});
  els.stepLegato.onchange=()=>changeSelected(s=>{if(els.stepLegato.checked)s.legato=true;else delete s.legato;});

  els.addFxBtn.onclick=addEffect;
  els.resetFxBtn.onclick=resetCurrentFxState;
  els.closeFxBtn.onclick=()=>{fxOpen=false;renderFxArea();};

  [els.bassWaveform,els.bassCutoff,els.bassResonance,els.bassAttack,els.bassDecay,els.bassLevel,els.bassDetune].forEach(el=>{
    el.oninput=updateBassPatchFromControls; el.onchange=updateBassPatchFromControls;
  });
  [els.njdBase,els.njdMode,els.njdBeat].forEach(group=>{
    group.addEventListener('click',ev=>{
      const btn=ev.target.closest('button[data-value]'); if(!btn) return;
      const name=group===els.njdBase?'base':(group===els.njdMode?'mode':'beat');
      setNjdControl(name,btn.dataset.value);
    });
  });
  els.njdReset.onclick=()=>{
    const t=currentTrack(); if(t.player!=='njd-se1') return;
    releaseTrack(t.id); t.njd={...NJD.DEFAULT_CONFIG}; markExpressive(); renderNjdPanel(t); syncJson(); setMsg('NJD PATCH RESET');
  };
  els.njdTest.onclick=async()=>{
    const t=currentTrack(); if(t.player!=='njd-se1') return;
    await initAudio(); if(audio.state==='suspended') await audio.resume();
    const start=audio.currentTime+.03, duration=Core.gateDurationSeconds(4,Number(song.bpm)||82);
    const event={id:`njd-test:${++eventSerial}`,trackId:t.id,note:t.baseNote,velocity:112,start,duration,end:start+duration,explicitGate:true,legato:false};
    njdSiren(t,event,112/127);
  };

  els.bassReset.onclick=()=>{const t=currentTrack();if(t.player!=='mt40-bass')return;t.synth={...DEFAULT_BASS_PATCH};renderBassPatch(t);syncJson();setMsg('BASS PATCH RESET');};
  els.bassTest.onclick=async()=>{
    const t=currentTrack(),c=currentCell(); if(t.player!=='mt40-bass')return;
    await initAudio(); if(audio.state==='suspended')await audio.resume();
    const s=selectedStep==null?{on:true,note:t.baseNote,velocity:100,gate:1}:c.steps[selectedStep];
    const event=Core.makeNoteEvent({id:`test:${++eventSerial}`,trackId:t.id,note:stepNote(s,t),velocity:stepVelocity(s),stepIndex:0,bpm:song.bpm,swing:.5,offset:0,gate:1,originTime:audio.currentTime+.02,originStep:0});
    bass(t,event,.9);
  };

  els.applyJson.onclick=()=>{
    try{ stop(); destroyTrackAudio(); song=sanitizeSong(JSON.parse(els.json.value)); globalStep=0;activeTrack=0;activeCell=0;selectedStep=null;fxOpen=false;renderAll();setMsg('JSON APPLIED'); }
    catch(e){ console.error(e); setMsg('JSON ERROR: '+e.message); }
  };
  els.copyJson.onclick=async()=>{try{await navigator.clipboard.writeText(els.json.value);setMsg('JSON COPIED');}catch{setMsg('COPY BLOCKED');}};
  els.downloadJson.onclick=()=>{const b=new Blob([els.json.value],{type:'application/json'}),u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='nola-song.json';a.click();URL.revokeObjectURL(u);};
  els.loadJson.onchange=async()=>{
    const f=els.loadJson.files[0]; if(!f)return;
    try{ stop(); destroyTrackAudio(); song=sanitizeSong(JSON.parse(await f.text())); globalStep=0;activeTrack=0;activeCell=0;selectedStep=null;fxOpen=false;renderAll();setMsg('JSON LOADED'); }
    catch(e){ console.error(e); setMsg('LOAD ERROR: '+e.message); }
  };

  song=sanitizeSong(defaultSong());
  renderAll();
})();
