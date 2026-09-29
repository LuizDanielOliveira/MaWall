import {open,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
export const categories=['devtools.timeline','blink.user_timing','latency','input','latencyInfo','cc','viz','disabled-by-default-devtools.timeline.frame'];
export async function beginInteractionTrace(page){
  let complete;
  const completion=new Promise(done=>{complete=done;});
  const listener=event=>{const message=JSON.parse(String(event.data));if(message.method==='Tracing.tracingComplete')complete(message.params);};
  page.socket.addEventListener('message',listener);
  await page.send('Tracing.start',{transferMode:'ReturnAsStream',traceConfig:{recordMode:'recordAsMuchAsPossible',includedCategories:categories}});
  let closed=false;
  return {async stop(path){
    if(closed)throw new Error('Trace already closed');closed=true;
    await page.send('Tracing.end');
    let timer;
    try{
      const {stream}=await Promise.race([completion,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('TRACE_COMPLETE_TIMEOUT')),20000);})]);
      const handle=await open(path,'wx');
      try{for(;;){const chunk=await page.send('IO.read',{handle:stream,size:1<<20});if(chunk.data)await handle.write(chunk.base64Encoded?Buffer.from(chunk.data,'base64'):chunk.data);if(chunk.eof)break;}}
      finally{await handle.close();await page.send('IO.close',{handle:stream}).catch(()=>{});}
      return path;
    }finally{clearTimeout(timer);page.socket.removeEventListener('message',listener);}
  }};
}

const trackKey=event=>event.pid+':'+event.tid+':'+JSON.stringify(event.id2??event.id);
const eventType={pointerdown:'POINTER_DOWN_EVENT',pointerup:'POINTER_UP_EVENT',click:'CLICK_EVENT'};

// Chrome's JSON export retains the NamedTrack as a process-local string id2.
// Match the exact event payload to an enclosing animation-frame slice, then its
// presentation instant on that same track. Never join by a nearby DrawFrame or
// numeric uint64 latency IDs (JSON numbers can lose their precision).
export function presentationProof(events,paired){
  const groups=[],stack=new Map();
  for(const e of events.filter(e=>e.name==='EventsInAnimationFrame').sort((a,b)=>a.ts-b.ts)){
    const key=trackKey(e);
    if(e.ph==='b'){const values=stack.get(key)??[];values.push(e);stack.set(key,values);}
    if(e.ph==='e'){const begin=stack.get(key)?.pop();if(begin)groups.push({key,startUs:begin.ts,endUs:e.ts});}
  }
  return paired.map(item=>{
    const proof={type:item.type,interactionId:item.interactionId,frame:item.frame,nodeId:item.nodeId,confirmed:false};
    const finiteFields=['startUs','endUs','exactReportedDurationMs','pairedDurationMs','inputDelayMs','processingMs'];
    if(!finiteFields.every(name=>Number.isFinite(item[name])))return {...proof,reason:'missing-or-nonfinite-time'};
    if(item.startUs<0||item.endUs<item.startUs||item.exactReportedDurationMs<0||item.pairedDurationMs<0||item.inputDelayMs<0||item.processingMs<0||item.startUs+(item.inputDelayMs+item.processingMs)*1000>item.endUs+2)return {...proof,reason:'nonmonotonic-or-negative-time'};
    const matches=events.filter(e=>e.name==='EventProcessing'&&['b','n'].includes(e.ph)&&
      e.pid===item.tracePid&&e.tid===item.traceTid&&e.args?.event_timing?.frame===item.frame&&
      e.args.event_timing.interaction_id===item.interactionId&&e.args.event_timing.node_id===item.nodeId&&
      e.args.event_timing.type===eventType[item.type]&&Math.abs(e.ts-(item.startUs+item.inputDelayMs*1000))<=2);
    proof.processingMatchCount=matches.length;
    if(matches.length!==1)return {...proof,reason:'missing-or-ambiguous-exact-processing'};
    const processing=matches[0];proof.processingStartUs=processing.ts;proof.track=trackKey(processing);
    proof.fallbackReason=processing.args.fallback_reason;proof.fallbackTime=processing.args.fallback_time;
    if(proof.fallbackReason!=='None'||proof.fallbackTime!==0)return {...proof,reason:'fallback-or-unknown-endpoint'};
    const frames=groups.filter(g=>g.key===proof.track&&g.startUs<=processing.ts&&g.endUs>=processing.ts);
    if(frames.length!==1)return {...proof,reason:'missing-or-ambiguous-enclosing-animation-frame'};
    const group=frames[0];proof.animationFrame=group;
    const nextStart=Math.min(...groups.filter(g=>g.key===group.key&&g.startUs>group.startUs).map(g=>g.startUs));
    const presented=events.filter(e=>e.name==='EventPresentation'&&e.ph==='n'&&trackKey(e)===group.key&&
      e.ts>=group.endUs&&e.ts<nextStart&&Math.abs(e.ts-item.endUs)<=1);
    const fallback=events.filter(e=>e.name==='EventFallbackTime'&&trackKey(e)===group.key&&e.ts>=group.startUs&&e.ts<nextStart);
    const endpoint=events.filter(e=>e.name==='EventEndTime'&&e.ph==='n'&&trackKey(e)===group.key&&Math.abs(e.ts-item.endUs)<=1);
    proof.presentationMatchCount=presented.length;proof.frameFallbackCount=fallback.length;proof.endTimeMatches=endpoint.length;
    if(presented.length!==1||fallback.length||!endpoint.length)return {...proof,reason:'presentation-or-endpoint-not-uniquely-proven'};
    if(Math.abs(item.exactReportedDurationMs-item.pairedDurationMs)>0.002)return {...proof,reason:'inconsistent-duration'};
    return {...proof,confirmed:true,presentationUs:presented[0].ts,durationMs:(presented[0].ts-item.startUs)/1000,reason:'exact-event-payload-and-enclosing-frame-track-presentation'};
  });
}

export async function inspectInteractionTrace(path,sample,frameId){
  const raw=await readFile(path),events=JSON.parse(raw).traceEvents;
  const begins=events.filter(event=>event.name==='EventTiming'&&event.ph==='b');
  const anchors=begins.filter(event=>{
    const data=event.args?.data;
    return data?.frame===frameId&&data?.interactionId&&sample.gestures.some(gesture=>gesture.name===data.type&&Math.abs(gesture.stamp-data.timeStamp)<2);
  });
  const ids=[...new Set(anchors.map(event=>event.args.data.interactionId))];
  const matches=ids.length===1?begins.filter(event=>event.args?.data?.frame===frameId&&event.args?.data?.interactionId===ids[0]):[];
  const ordered=events.filter(event=>event.name==='EventTiming').sort((a,b)=>a.ts-b.ts),stacks=new Map(),ends=new Map();
  for(const event of ordered){const key=event.pid+':'+JSON.stringify(event.id??event.id2);if(event.ph==='b'){const stack=stacks.get(key)??[];stack.push(event);stacks.set(key,stack);}else if(event.ph==='e'){const begin=stacks.get(key)?.pop();if(begin)ends.set(begin,event);}}
  const paired=matches.map(begin=>{const data=begin.args.data,end=ends.get(begin);return {type:data.type,frame:data.frame,nodeId:data.nodeId,interactionId:data.interactionId,stamp:data.timeStamp,traceId:begin.id??begin.id2,tracePid:begin.pid,traceTid:begin.tid,startUs:begin.ts,endUs:end?.ts??null,exactReportedDurationMs:data.duration,pairedDurationMs:end?(end.ts-begin.ts)/1000:null,inputDelayMs:data.processingStart-data.timeStamp,processingMs:data.processingEnd-data.processingStart,commitFinishTime:data.commitFinishTime??null};});
  const lower=Math.min(...paired.map(item=>item.startUs))-1000,upper=Math.max(...paired.map(item=>item.endUs??item.startUs))+1000;
  const latencyCandidates=events.filter(event=>event.ts>=lower&&event.ts<=upper&&['EventProcessing','EventPresentation','EventFallbackTime','EventCreation','FirstEventCreation','EventEndTime','EventsInAnimationFrame','EventLatency','LatencyInfo.Flow'].includes(event.name));
  const latencyCandidateCounts=Object.fromEntries([...new Set(latencyCandidates.map(event=>event.name))].map(name=>[name,latencyCandidates.filter(event=>event.name===name).length]));
  const proofs=presentationProof(events,paired);
  const presentationConfirmed=ids.length===1&&paired.length===3&&['pointerdown','pointerup','click'].every(type=>paired.filter(item=>item.type===type).length===1)&&proofs.every(proof=>proof.confirmed);
  return {path,sha256:createHash('sha256').update(raw).digest('hex'),bytes:raw.length,categories,frameId,candidateInteractionIds:ids,correlation:ids.length===1&&paired.length&&paired.every(item=>item.endUs!==null)?'paired-event-timing':'missing-or-ambiguous',paired,latencyCandidateCounts,
    proofs,presentationConfirmed,presentationInteractionMs:presentationConfirmed?Math.max(...proofs.map(proof=>proof.durationMs)):null,
    presentationNote:'Requires all three exact frame/node/interaction/type payloads, matching processing timestamps, enclosing animation-frame track, same-track EventPresentation and EventEndTime, consistent exact duration and no fallback. No first-DrawFrame or imprecise numeric latency-ID join.'};
}
