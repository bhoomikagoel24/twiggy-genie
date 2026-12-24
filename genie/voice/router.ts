import { Router, raw } from "express";
import { authenticate } from "../../auth";
import { audioFormat, MAX_AUDIO_BYTES, transcribeVoice, VoiceError } from "./transcription";

export const voiceRouter = Router();
const limits = new Map<string,{count:number;until:number}>();
const active = new Set<string>();
function permit(id:string) {
  const now=Date.now();
  for(const [key,entry] of limits) if(entry.until<=now) limits.delete(key);
  if(!limits.has(id)){
    if(limits.size>=1000)return false;
    limits.set(id,{count:0,until:now+60_000});
  }
  return ++limits.get(id)!.count<=5;
}
voiceRouter.get("/status",async(req,res)=>{
  const user=await authenticate(req.headers.authorization);
  if(!user){res.status(401).json({error:"Authentication required"});return;}
  res.json({available:!!process.env.GROQ_API_KEY?.trim()});
});
voiceRouter.post("/transcribe",async(req,res,next)=>{
  const user=await authenticate(req.headers.authorization);
  if(!user){res.status(401).json({error:"Authentication required"});return;}
  if(!process.env.GROQ_API_KEY?.trim()){res.status(503).json({error:"Recorded transcription is not configured."});return;}
  if(!audioFormat(req.get("content-type")??"")){res.status(415).json({error:"Unsupported recording format."});return;}
  if(active.size>=4||active.has(user.id)||!permit(user.id)){res.status(429).json({error:"Transcription is busy. Wait a moment and try again."});return;}
  active.add(user.id);
  let released=false;
  const release=()=>{if(!released){released=true;active.delete(user.id);}};
  res.once("finish",release);res.once("close",release);
  next();
},raw({type:()=>true,limit:MAX_AUDIO_BYTES,inflate:false}),async(req,res)=>{
  const controller=new AbortController();
  const disconnect=()=>controller.abort();
  res.once("close",disconnect);
  try{
    if(res.destroyed)controller.abort();
    const result=await transcribeVoice(req.body,req.get("content-type")??"",req.query.language,process.env.GROQ_API_KEY,controller.signal);
    if(!res.destroyed)res.json(result);
  }catch(error){
    if(!res.destroyed)res.status(error instanceof VoiceError?error.status:503).json({error:error instanceof VoiceError?error.message:"Transcription unavailable."});
  }finally{res.removeListener("close",disconnect);}
});
