import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, Mic, Square, X } from "lucide-react";
import { api, errorText, transcribeAudio } from "../api";
export const MAX_RECORDING_BYTES=4*1024*1024;
export const RECORDING_SECONDS=30;
const mimeOptions=["audio/webm;codecs=opus","audio/mp4","audio/ogg;codecs=opus","audio/webm","audio/ogg","audio/wav"];
export function preferredRecordingType(supports:(type:string)=>boolean){return mimeOptions.find(supports);}
export function recordingError(error:unknown) {
  const name=error instanceof Error?error.name:"";
  if(name==="NotAllowedError"||name==="SecurityError")return "Microphone permission denied. Allow microphone access in your browser settings.";
  if(name==="NotFoundError"||name==="NotReadableError")return "No available microphone. Check your device or close other recording apps.";
  return errorText(error);
}
type Phase="ready"|"starting"|"recording"|"uploading"|"review"|"error";
type Capture={stream:MediaStream;recorder?:MediaRecorder;context?:AudioContext;frame?:number;timer?:ReturnType<typeof setTimeout>;controller:AbortController;chunks:Blob[];bytes:number};
function dispose(c:Capture){
  c.controller.abort();if(c.timer)clearTimeout(c.timer);
  if(c.frame!==undefined)cancelAnimationFrame(c.frame);
  if(c.recorder){c.recorder.ondataavailable=null;c.recorder.onstop=null;c.recorder.onerror=null;try{if(c.recorder.state!=="inactive")c.recorder.stop();}catch{/* already stopped */}}
  c.stream.getTracks().forEach(t=>t.stop());void c.context?.close().catch(()=>undefined);c.chunks=[];
}
export function RecordedDictation({token,onUse,onClose,onBrowser}:{token?:string;onUse:(text:string)=>void;onClose:()=>void;onBrowser:()=>void}){
  const [phase,setPhase]=useState<Phase>("ready");
  const [availability,setAvailability]=useState<"checking"|"available"|"unavailable">("checking");
  const [notice,setNotice]=useState("");
  const [language,setLanguage]=useState("auto");
  const [text,setText]=useState("");
  const [wave,setWave]=useState(false);
  const [seconds,setSeconds]=useState(0);
  const capture=useRef<Capture|null>(null);
  const generation=useRef(0);
  const permissionTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const supported=typeof window!=="undefined"&&!!navigator.mediaDevices?.getUserMedia&&typeof MediaRecorder!=="undefined";
  function cleanup(){if(permissionTimer.current){clearTimeout(permissionTimer.current);permissionTimer.current=null;}generation.current++;const c=capture.current;capture.current=null;if(c)dispose(c);}
  useEffect(()=>()=>cleanup(),[]);
  useEffect(()=>{
    const abort=new AbortController();
    if(!token){setAvailability("unavailable");return;}
    api<{available:boolean}>("/api/genie/voice/status",{token,signal:abort.signal})
      .then(r=>{if(!abort.signal.aborted)setAvailability(r.available?"available":"unavailable");})
      .catch(()=>{if(!abort.signal.aborted)setAvailability("unavailable");});
    return()=>abort.abort();
  },[token]);
  useEffect(()=>{
    if(phase!=="recording")return;
    const started=Date.now();const timer=setInterval(()=>setSeconds(Math.min(RECORDING_SECONDS,Math.floor((Date.now()-started)/1000))),250);
    return()=>clearInterval(timer);
  },[phase]);
  function fail(message:string){cleanup();setNotice(message);setPhase("error");}
  function stop(){
    const c=capture.current;
    if(c?.recorder?.state==="recording"){
      if(c.timer)clearTimeout(c.timer);
      setPhase("uploading");try{c.recorder.stop();}catch{fail("Recording could not finish. Try again.");}
    }
  }
  async function start(){
    if(!supported||!token||availability!=="available")return;
    cleanup();const version=generation.current;setPhase("starting");setNotice("");setText("");setSeconds(0);setWave(false);
    let stream:MediaStream|undefined;
    try{
      const mime=preferredRecordingType(t=>MediaRecorder.isTypeSupported(t));
      if(!mime)throw new Error("This browser has no supported audio recording format.");
      permissionTimer.current=setTimeout(()=>{if(generation.current===version)fail("Microphone did not respond. Check permissions and try again.");},15000);
      stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
      if(generation.current!==version){stream.getTracks().forEach(t=>t.stop());return;}
      if(permissionTimer.current){clearTimeout(permissionTimer.current);permissionTimer.current=null;}
      const recorder=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:64000});
      const c:Capture={stream,recorder,controller:new AbortController(),chunks:[],bytes:0};capture.current=c;
      recorder.ondataavailable=e=>{
        if(capture.current!==c||!e.data.size)return;
        c.bytes+=e.data.size;if(c.bytes>MAX_RECORDING_BYTES){fail("Recording exceeded the 4 MB limit. Try a shorter message.");return;}
        c.chunks.push(e.data);
      };
      recorder.onerror=()=>{if(capture.current===c)fail("Microphone recording failed. Try again.");};
      recorder.onstop=async()=>{
        if(capture.current!==c)return;
        setPhase("uploading");
        if(c.timer)clearTimeout(c.timer);if(c.frame!==undefined)cancelAnimationFrame(c.frame);
        c.stream.getTracks().forEach(t=>t.stop());void c.context?.close().catch(()=>undefined);
        const blob=new Blob(c.chunks,{type:recorder.mimeType||mime});c.chunks=[];
        try{
          if(!blob.size)throw new Error("No audio captured. Try recording again.");
          const result=await transcribeAudio(token,blob,language,c.controller.signal);
          if(capture.current!==c)return;
          cleanup();setText(result.text);setNotice(result.truncated?"Transcript reached the message limit. Review the complete meaning before sending.":"");setPhase("review");
        }catch(error){if(capture.current===c)fail(recordingError(error));}
      };
      recorder.start(250);setPhase("recording");
      c.timer=setTimeout(stop,RECORDING_SECONDS*1000);
      // Audio-level visualization uses the SAME stream as the recorder.
      try{
        if(!window.AudioContext)return;
        const context=new AudioContext();c.context=context;
        const analyser=context.createAnalyser();analyser.fftSize=512;
        context.createMediaStreamSource(stream).connect(analyser);
        const samples=new Uint8Array(analyser.fftSize);
        await context.resume();if(capture.current!==c)return;setWave(true);
        function draw(){
          if(capture.current!==c||c.recorder?.state!=="recording")return;
          const el=canvas.current,ctx=el?.getContext("2d");
          if(el&&ctx){
            analyser.getByteTimeDomainData(samples);ctx.clearRect(0,0,el.width,el.height);ctx.fillStyle="#a13c22";
            for(let i=0;i<50;i++){let level=0;for(let j=Math.floor(i*samples.length/50);j<Math.floor((i+1)*samples.length/50);j++)level=Math.max(level,Math.abs(samples[j]-128)/128);const h=Math.max(2,Math.min(el.height-4,level*el.height*2.3));ctx.fillRect(i*el.width/50+1,(el.height-h)/2,Math.max(1,el.width/50-3),h);}
          }
          c.frame=requestAnimationFrame(draw);
        }draw();
      }catch{/* Recording remains available without the visualizer. */}
    }catch(error){stream?.getTracks().forEach(t=>t.stop());if(generation.current===version)fail(recordingError(error));}
  }
  return <section className="voice-sheet recorded-sheet" aria-label="Recorded dictation">
    <div className="voice-heading"><span className={"voice-emblem "+(phase==="recording"?"listening":"")}><Mic size={19}/></span><div><strong>Recorded dictation</strong><small role="status">{phase==="starting"?"Waiting for microphone…":phase==="recording"?"Recording":phase==="uploading"?"Transcribing…":phase==="review"?"Review your words":"Speech-to-text fallback"}</small></div><button type="button" className="icon-btn" aria-label="Cancel recording" onClick={onClose}><X size={19}/></button></div>
    {(phase==="ready"||phase==="error")&&<><label className="voice-language">Language<select value={language} onChange={e=>setLanguage(e.target.value)}><option value="auto">Auto · English / Hindi</option><option value="en">English</option><option value="hi">Hindi</option></select></label><p className="voice-disclosure">With your consent, up to 30 seconds of audio is sent to Groq for transcription when recording stops. Twiggy does not save the recording. The transcript is editable and is not sent to Genie automatically.</p>{!supported&&<p className="voice-warning">Recording requires a supported browser, microphone and HTTPS or localhost.</p>}{availability!=="available"&&<p className="voice-warning">{availability==="checking"?"Checking transcription service…":"Recorded transcription is currently unavailable. Use browser dictation or type."}</p>}</>}
    {phase==="recording"&&<><div className="wave-frame"><canvas ref={canvas} width={500} height={66} aria-label="Live microphone audio level"/>{!wave&&<small>Audio-level display unavailable; recording can continue.</small>}</div><div className="recording-progress"><span>0:{String(seconds).padStart(2,"0")} / 0:30</span><progress value={seconds} max={RECORDING_SECONDS} aria-label="Recording duration"/></div></>}
    {phase==="review"&&<label className="voice-transcript">Transcript<textarea aria-label="Voice transcript" maxLength={2000} rows={4} value={text} onChange={e=>setText(e.target.value)}/></label>}
    {notice&&<p className="voice-warning" role="alert"><AlertCircle size={15}/>{notice}</p>}
    <div className="voice-actions">
      {phase==="recording"?<button type="button" className="primary" onClick={stop}><Square size={14}/> Stop &amp; transcribe</button>:phase==="starting"||phase==="uploading"?<button className="secondary" type="button" onClick={onClose}>Cancel</button>:<><button className="secondary" type="button" onClick={phase==="review"?start:onBrowser}>{phase==="review"?"Record again":"Browser dictation"}</button>{phase==="review"?<button type="button" className="primary" disabled={!text.trim()} onClick={()=>onUse(text.trim())}><Check size={15}/> Use text</button>:<button type="button" className="primary" disabled={!supported||availability!=="available"} onClick={start}><Mic size={15}/> Record &amp; transcribe</button>}</>}
    </div>
  </section>;
}
