import { ApiError } from "./api";
import type { Order } from "./types";
export type TrackingState = "idle" | "connecting" | "live" | "reconnecting" | "unavailable";
export const terminal=(status:string)=>status==="DELIVERED"||status==="CANCELLED";
const statuses=["PLACED","ACCEPTED","PREPARING","OUT_FOR_DELIVERY","DELIVERED","CANCELLED"];
export const statusMessage:Record<string,string>={
  PLACED:"Your order has been placed.",
  ACCEPTED:"The restaurant accepted your order.",
  PREPARING:"The kitchen is preparing your order.",
  OUT_FOR_DELIVERY:"Your order is out for delivery.",
  DELIVERED:"Your order has been delivered.",
  CANCELLED:"Your order has been cancelled.",
};
export function isNewerOrder(current:Order,next:Order) {
  if(current.order_id!==next.order_id||current.status===next.status||terminal(current.status))return false;
  return next.status==="CANCELLED"||statuses.indexOf(next.status)>statuses.indexOf(current.status);
}
async function wait(ms:number,signal:AbortSignal) {
  if(signal.aborted)return;
  await new Promise<void>(resolve=>{
    const finish=()=>{clearTimeout(timer);signal.removeEventListener("abort",finish);resolve();};
    const timer=setTimeout(finish,ms);signal.addEventListener("abort",finish,{once:true});
  });
}

/** Bearer-safe SSE; never includes the token in the URL. */
export async function watchOrder(token:string,orderId:string,signal:AbortSignal,onOrder:(o:Order)=>void,onState:(s:TrackingState)=>void) {
  let delay=1000;
  onState("connecting");
  while(!signal.aborted){
    let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    const connection=new AbortController();
    const abortConnection=()=>connection.abort();
    signal.addEventListener("abort",abortConnection,{once:true});
    let idle=setTimeout(abortConnection,25000);
    try{
      const res=await fetch(`/api/genie/orders/${encodeURIComponent(orderId)}/events`,{
        headers:{Authorization:`Bearer ${token}`,Accept:"text/event-stream"},cache:"no-store",signal:connection.signal,
      });
      if([401,404].includes(res.status)){await res.body?.cancel();throw new ApiError(res.status,"Order tracking unavailable");}
      if(!res.ok||!res.body||!res.headers.get("content-type")?.includes("text/event-stream")){
        await res.body?.cancel();throw new Error("Tracking stream unavailable");
      }
      reader=res.body.getReader();
      const decoder=new TextDecoder();let buffer="";let finished=false;
      while(!signal.aborted&&!finished){
        const {done,value}=await reader.read();
        clearTimeout(idle);idle=setTimeout(abortConnection,25000);
        buffer+=decoder.decode(value,{stream:!done});
        if(buffer.length>65536)throw new Error("Oversized tracking frame");
        let boundary:RegExpExecArray|null;
        while((boundary=/\r?\n\r?\n/.exec(buffer))){
          const frame=buffer.slice(0,boundary.index);buffer=buffer.slice(boundary.index+boundary[0].length);
          const data=frame.split(/\r?\n/).filter(s=>s.startsWith("data:")).map(s=>s.slice(5).trimStart()).join("\n");
          if(!data)continue;
          const e=JSON.parse(data) as {type:string;order?:Order;code?:string};
          if(e.type==="tracking_error")throw new ApiError(e.code==="unauthorized"?401:404,"Order tracking unavailable");
          const o=e.order;
          if(e.type!=="order_status"||!o||o.order_id!==orderId||!statuses.includes(o.status)||!Number.isFinite(o.total))continue;
          if(signal.aborted)return;
          onState("live");delay=1000;onOrder(o);
          if(terminal(o.status)){finished=true;break;}
        }
        if(done)break;
      }
      if(finished){onState("idle");return;}
    }catch(e){
      if(signal.aborted)return;
      if(e instanceof ApiError&&(e.status===401||e.status===404)){onState("unavailable");throw e;}
    }finally{
      clearTimeout(idle);signal.removeEventListener("abort",abortConnection);
      await reader?.cancel().catch(()=>undefined);reader?.releaseLock();
    }
    if(signal.aborted)return;
    onState("reconnecting");
    await wait(delay,signal);delay=Math.min(delay*2,15000);
  }
}
