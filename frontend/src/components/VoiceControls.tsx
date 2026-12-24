import { useEffect, useRef, useState } from "react";
import { RecordedDictation } from "./RecordedDictation";
import { Mic, Square, Volume2, VolumeX, X, Check, AlertCircle } from "lucide-react";

type RecognitionResult = { isFinal:boolean; 0:{ transcript:string } };
type Recognition = {
  lang:string; continuous:boolean; interimResults:boolean;
  onstart:(()=>void)|null;
  onresult:((event:{resultIndex:number;results:ArrayLike<RecognitionResult>})=>void)|null;
  onerror:((event:{error:string})=>void)|null; onend:(()=>void)|null;
  start():void; stop():void; abort():void;
};
type RecognitionWindow=Window & {SpeechRecognition?:new()=>Recognition;webkitSpeechRecognition?:new()=>Recognition};
const speechCtor=()=>{
  if(typeof window==="undefined")return undefined;
  const w=window as RecognitionWindow;return w.SpeechRecognition??w.webkitSpeechRecognition;
};
export function voiceError(code:string) {
  switch(code){
    case "not-allowed":case "service-not-allowed":return "Microphone or speech service permission denied. Check browser site permissions.";
    case "audio-capture":return "No accessible microphone. Check your input device.";
    case "network":return "The browser speech service could not connect. Try again or type your request.";
    case "no-speech":return "No speech detected. Try speaking closer to the microphone.";
    case "language-not-supported":return "This recognition language is unavailable. Try English or Hindi.";
    default:return "Voice recognition unavailable. You can still type your request.";
  }
}
export function transcriptParts(results:ArrayLike<RecognitionResult>) {
  const final:string[]=[];const interim:string[]=[];
  for(let i=0;i<results.length;i++){const r=results[i];if(r?.[0]?.transcript)(r.isFinal?final:interim).push(r[0].transcript);}
  return {final:final.join(" ").trim(),interim:interim.join(" ").trim()};
}
export function waveformLevels(samples:Uint8Array,bars:number):number[] {
  if(!Number.isInteger(bars)||bars<1)return [];
  return Array.from({length:bars},(_,i)=>{
    const start=Math.floor(i*samples.length/bars),end=Math.floor((i+1)*samples.length/bars);
    let amp=0;for(let j=start;j<end;j++)amp=Math.max(amp,Math.abs(samples[j]-128)/128);
    return amp;
  });
}
type AudioCapture={stream:MediaStream;context:AudioContext;frame:number;analyser:AnalyserNode};
type Phase="choose"|"recorded"|"idle"|"starting"|"listening"|"finishing"|"review"|"error";
let stopCurrentSpeech:(()=>void)|undefined;

export function VoiceInput({disabled,onText,token}:{disabled:boolean;onText:(text:string)=>void;token?:string}){
  const [language,setLanguage]=useState("en-IN");
  const [phase,setPhase]=useState<Phase>("idle");
  const [notice,setNotice]=useState("");
  const [text,setText]=useState("");
  const [seconds,setSeconds]=useState(0);
  const [wave,setWave]=useState<"pending"|"live"|"unavailable">("pending");
  const active=useRef<Recognition|null>(null);
  const audio=useRef<AudioCapture|null>(null);
  const waveAllowed=useRef(false);
  const canvas=useRef<HTMLCanvasElement>(null);
  const transcript=useRef("");
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const latest=useRef(onText);latest.current=onText;
  const supported=!!speechCtor();
  const live=phase==="starting"||phase==="listening"||phase==="finishing";
  function releaseAudio(){
    waveAllowed.current=false;
    const capture=audio.current;audio.current=null;
    if(capture){cancelAnimationFrame(capture.frame);capture.stream.getTracks().forEach(t=>t.stop());void capture.context.close().catch(()=>undefined);}
  }
  function clearTimer(){if(timer.current){clearTimeout(timer.current);timer.current=null;}}
  function releaseRecognition(){
    clearTimer();const r=active.current;active.current=null;
    if(r){r.onstart=null;r.onresult=null;r.onerror=null;r.onend=null;try{r.abort();}catch{/* already closed */}}
    releaseAudio();
  }
  function close(){releaseRecognition();setPhase("idle");setText("");setNotice("");}
  useEffect(()=>()=>releaseRecognition(),[]);
  useEffect(()=>{if(disabled&&phase!=="idle")close();},[disabled]);
  useEffect(()=>{
    if(phase!=="listening")return;
    const started=Date.now();const t=setInterval(()=>setSeconds(Math.floor((Date.now()-started)/1000)),250);
    return()=>clearInterval(t);
  },[phase]);

  async function startWave(r:Recognition){
    let stream:MediaStream|undefined;let context:AudioContext|undefined;
    try{
      if(!navigator.mediaDevices?.getUserMedia||!window.AudioContext)throw Error("unavailable");
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(active.current!==r||!waveAllowed.current){stream.getTracks().forEach(t=>t.stop());return;}
      context=new AudioContext();
      if(active.current!==r||!waveAllowed.current){stream.getTracks().forEach(t=>t.stop());await context.close();return;}
      const analyser=context.createAnalyser();analyser.fftSize=512;
      context.createMediaStreamSource(stream).connect(analyser); // never connect to speakers
      const data=new Uint8Array(analyser.fftSize);
      const capture:AudioCapture={stream,context,frame:0,analyser};audio.current=capture;setWave("live");
      void context.resume().catch(()=>{if(audio.current===capture){releaseAudio();setWave("unavailable");}});
      function draw(){
        if(audio.current!==capture)return;
        const c=canvas.current,ctx=c?.getContext("2d");
        if(c&&ctx){
          analyser.getByteTimeDomainData(data);
          const w=c.width,h=c.height;ctx.clearRect(0,0,w,h);
          ctx.fillStyle="#a13c22";const bars=50;const levels=waveformLevels(data,bars);
          for(let i=0;i<bars;i++){
            const amp=levels[i]??0;
            const height=Math.max(2,Math.min(h-4,amp*h*2.3));ctx.fillRect(i*w/bars+1,(h-height)/2,Math.max(1,w/bars-3),height);
          }
        }
        capture.frame=requestAnimationFrame(draw);
      }
      draw();
    }catch{
      stream?.getTracks().forEach(t=>t.stop());if(context&&context.state!=="closed")void context.close().catch(()=>undefined);
      if(active.current===r)setWave("unavailable");
    }
  }
  function start(){
    if(disabled)return;
    const Ctor=speechCtor();
    if(!Ctor){setPhase("error");setNotice("Voice recognition is not supported in this browser. Try Chrome or Edge, or type your request.");return;}
    stopCurrentSpeech?.();
    releaseRecognition();transcript.current="";setText("");setNotice("");setWave("pending");setSeconds(0);setPhase("starting");
    const r=new Ctor();active.current=r;r.lang=language;r.continuous=false;r.interimResults=true;
    r.onstart=()=>{
      if(active.current!==r)return;
      clearTimer();setPhase("listening");waveAllowed.current=true;void startWave(r);
      timer.current=setTimeout(()=>finish(),60_000);
    };
    r.onresult=e=>{
      if(active.current!==r)return;
      const parts=transcriptParts(e.results);
      transcript.current=[parts.final,parts.interim].filter(Boolean).join(" ");
      setText(transcript.current.slice(0,2000));
    };
    r.onerror=e=>{
      if(active.current!==r)return;
      const draft=transcript.current;releaseRecognition();setNotice(voiceError(e.error));
      setPhase(draft.trim()?"review":"error");
    };
    r.onend=()=>{
      if(active.current!==r)return;
      active.current=null;clearTimer();releaseAudio();
      if(transcript.current.trim())setPhase("review");
      else {setNotice("No speech captured. Try again or type your request.");setPhase("error");}
    };
    try{timer.current=setTimeout(()=>{if(active.current===r){releaseRecognition();setNotice("Microphone did not start. Check permissions and try again.");setPhase("error");}},12_000);r.start();}
    catch{releaseRecognition();setNotice("Could not start microphone. Check browser permissions.");setPhase("error");}
  }
  function finish(){
    const r=active.current;if(!r)return;
    clearTimer();setPhase("finishing");releaseAudio();
    try{r.stop();}catch{releaseRecognition();setPhase(transcript.current.trim()?"review":"error");}
    // A browser service may never emit the end event; retain editable partial text.
    if(active.current===r)timer.current=setTimeout(()=>{if(active.current===r){releaseRecognition();setNotice("Speech service timed out. Review any captured text.");setPhase(transcript.current.trim()?"review":"error");}},4000);
  }
  return <div className="voice-input" onKeyDown={e=>{if(e.key==="Escape"&&phase!=="idle"){e.stopPropagation();close();}}}>
    <button type="button" className={live?"voice-button recording":"voice-button"} aria-label={live?"Stop microphone":"Dictate message"} aria-pressed={live} aria-expanded={phase!=="idle"} disabled={disabled} title={live?"Stop microphone":"Dictate message"} onClick={()=>live?finish():phase==="idle"?setPhase("choose"):close()}>{live?<Square size={16}/>:<Mic size={18}/>}</button>
    <select aria-label="Voice recognition language" value={language} disabled={disabled||live} onChange={e=>setLanguage(e.target.value)}><option value="en-IN">EN</option><option value="hi-IN">HI</option></select>
    {phase==="recorded"?<RecordedDictation token={token} onClose={close} onUse={value=>{latest.current(value);close();}} onBrowser={()=>{setPhase("choose");}}/>:phase!=="idle"&&<section className="voice-sheet" aria-label="Voice dictation">
      <div className="voice-heading"><span className={live?"voice-emblem listening":"voice-emblem"}><Mic size={19}/></span><div><strong>Genie voice</strong><small role="status">{phase==="choose"?"Choose a dictation method":phase==="starting"?"Connecting microphone…":phase==="listening"?"Listening":phase==="finishing"?"Finishing transcript…":phase==="review"?"Review your words":"Voice unavailable"}</small></div>{live&&<span className="voice-timer">{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</span>}<button className="icon-btn" type="button" aria-label="Cancel voice" onClick={close}><X size={19}/></button></div>
      {live&&<div className="wave-frame"><canvas ref={canvas} width={500} height={66} aria-label="Live microphone audio level"/>{wave!=="live"&&<small>{wave==="pending"?"Waiting for microphone audio…":"Audio-level display unavailable; dictation may still work."}</small>}</div>}
      {(live||phase==="review")&&<label className="voice-transcript">Transcript<textarea aria-label="Voice transcript" maxLength={2000} rows={3} readOnly={live} value={text} placeholder="Speak naturally…" onChange={e=>setText(e.target.value)}/></label>}
      {phase==="choose"&&<div className="voice-methods"><button type="button" className="secondary" disabled={!supported} onClick={start}>Browser dictation<small>{supported?"Live speech recognition":"Not supported by this browser"}</small></button><button type="button" className="secondary" onClick={()=>{stopCurrentSpeech?.();releaseRecognition();setPhase("recorded");}}>Recorded dictation<small>Server transcription · English / Hindi</small></button></div>}
      {notice&&<p className="voice-warning" role="status"><AlertCircle size={14}/>{notice}</p>}
      {phase!=="choose"&&<div className="voice-actions">
        {live?<button type="button" className="primary" disabled={phase==="finishing"} onClick={finish}><Square size={14}/> Stop</button>:<><button className="secondary" type="button" onClick={start} disabled={!supported}>Try again</button>{phase==="error"&&<button className="primary" type="button" onClick={()=>{releaseRecognition();setPhase("recorded");}}>Recorded dictation</button>}{phase==="review"&&<button type="button" className="primary" disabled={!text.trim()} onClick={()=>{latest.current(text.trim());close();}}><Check size={16}/> Use text</button>}</>}
      </div>}
      <small className="voice-disclosure">Browser speech recognition may use an online service. Review text before sending.</small>
    </section>}
  </div>;
}

export function ReadAloud({text}:{text:string}){
  const [speaking,setSpeaking]=useState(false);
  const [error,setError]=useState("");
  const utterance=useRef<SpeechSynthesisUtterance|null>(null);
  const stop=()=>{
    if(!utterance.current)return;
    utterance.current=null;
    if(stopCurrentSpeech===stop)stopCurrentSpeech=undefined;
    window.speechSynthesis.cancel();setSpeaking(false);
  };
  const stopRef=useRef(stop); // stable owner across renders
  useEffect(()=>()=>stopRef.current(),[]);
  if(typeof window==="undefined"||!("speechSynthesis" in window)||!("SpeechSynthesisUtterance" in window)||!text.trim())return null;
  function speak(){
    if(speaking){stopRef.current();return;}
    stopCurrentSpeech?.();setError("");
    const next=new SpeechSynthesisUtterance(text.replace(/[`*_#]/g,""));
    next.lang=/[\u0900-\u097F]/.test(text)?"hi-IN":"en-IN";
    const voices=window.speechSynthesis.getVoices();
    const voice=voices.find(v=>v.lang===next.lang)??voices.find(v=>v.lang.startsWith(next.lang.split("-")[0]));
    if(voice)next.voice=voice;next.rate=0.95;
    const done=()=>{if(utterance.current===next){utterance.current=null;setSpeaking(false);if(stopCurrentSpeech===stopRef.current)stopCurrentSpeech=undefined;}};
    next.onend=done;next.onerror=()=>{if(utterance.current===next){setError("Playback unavailable");done();}};
    utterance.current=next;stopCurrentSpeech=stopRef.current;setSpeaking(true);
    try{window.speechSynthesis.speak(next);}catch{setError("Playback unavailable");done();}
  }
  return <><button className={speaking?"read-aloud speaking":"read-aloud"} type="button" title={speaking?"Stop reading":"Read aloud"} aria-label={speaking?"Stop reading":"Read aloud"} aria-pressed={speaking} onClick={speak}>{speaking?<VolumeX size={15}/>:<Volume2 size={15}/>}</button>{error&&<small className="voice-playback-error" role="status">{error}</small>}</>;
}
