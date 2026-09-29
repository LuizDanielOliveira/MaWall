import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {percentiles} from '../scripts/lib/bench-report.mjs';
const raw=readFileSync(process.argv[2]);
const input=JSON.parse(raw);
const runs=input.runs.filter(run=>!run.warmup).map(run=>({index:run.index,windows:run.frameProbe.windows.map(window=>{
 const frames=window.frames;
 const active=frames.filter(frame=>frame.applicationMs>0);
 return {name:window.name,durationMs:window.end-window.start,overflow:window.overflow,frames:frames.length,applicationActiveFrames:active.length,
  allCallbacksMs:percentiles(frames.map(frame=>frame.totalMs)),applicationMs:percentiles(frames.map(frame=>frame.applicationMs)),applicationActiveMs:percentiles(active.map(frame=>frame.applicationMs)),externalMs:percentiles(frames.map(frame=>frame.externalMs)),instrumentOrUnknownMs:percentiles(frames.map(frame=>frame.instrumentOrUnknownMs)),maxCallbackMs:Math.max(0,...frames.map(frame=>frame.maxCallbackMs)),classificationMs:window.classificationMs,classificationCount:window.classificationCount,schedulingWrapperMs:window.schedulingWrapperMs,recordingMs:window.recordingMs,wrapperFractionOfWallTime:(window.schedulingWrapperMs+window.recordingMs)/(window.end-window.start),callsites:window.callsites};
 })}));
if(runs.some(run=>run.windows.some(window=>window.overflow)))throw Error('Frame instrumentation overflow; refuse incomplete percentiles');
const output={sourceSha256:createHash('sha256').update(raw).digest('hex'),method:input.runs.find(run=>!run.warmup).frameProbe.method,limitations:['Callback timings include synchronous style/layout performed inside that callback; asynchronously scheduled style/layout is measured separately by Chromium trace.','No work is clipped to display cadence; a100ms callback remains100ms in its timestamp group.','Scheduling wrapper duration includes native registration as well as instrumentation; it is reported, never subtracted from primary latency.','These are separate instrumented runs, not primary benchmark results.'],runs};
writeFileSync(process.argv[3],JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(runs.map(run=>({index:run.index,windows:run.windows.map(({callsites,...window})=>window)})),null,2));
