import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const name=process.argv[2];if(!/^central-v4-[a-z0-9-]+-dist$/.test(name??''))throw Error('Immutable dist required');
const root=resolve('.'),evidence=resolve('docs/reviews/entregas-v4-2026-09-29/evidencias');
const raw=resolve('.tmp/central-v4-final-frame-traces');mkdirSync(raw,{recursive:true});
const out=resolve(evidence,'perf-depois/linux-controlado-final/frames');mkdirSync(out,{recursive:true});
const common=['run','--rm','--network=none','--cpus=4','--cpuset-cpus=0-3','--memory=4g','--shm-size=1g','--mount',`type=bind,source=${root},target=/repo,readonly`,'--tmpfs','/repo/node_modules','--mount',`type=bind,source=${root}\\node_modules\\.pnpm\\typescript@5.9.3\\node_modules\\typescript,target=/repo/node_modules/typescript,readonly`,'--mount',`type=bind,source=${evidence},target=/evidence`,'--mount',`type=bind,source=${raw},target=/traces`,'-w','/repo','mawall-browser-v4:20260929'];
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
writeFileSync(resolve(out,'method.json'),JSON.stringify({preparedAt:new Date().toISOString(),dist:`.tmp/${name}`,limits:{cpus:4,cpuset:'0-3',memory:'4g',shm:'1g',network:'none'},traceRaw:raw,harness:{source:sha('scripts/bench-delivery-dock.mjs'),generated:sha('.tmp/bench-delivery-dock.frames.mjs'),probe:sha('.tmp/central-frame-probe.js')},method:'Instrumented diagnostic cell, separate from acceptance timing. All callbacks measured whole and per timestamp; trace records renderer work and actual DrawFrame/BeginFrame. Default software renderer, measured cadence must be reported rather than assuming 60Hz. Compare overhead with uninstrumented quality cells on the same host/artifact.'},null,2)+'\n');
for(const quality of ['full','lite','auto']){
 const args=[...common,'node','.tmp/bench-delivery-dock.frames.mjs','--profiles=pico','--runs=5','--warmup=1','--seed=7','--idle-ms=10000',`--quality=${quality}`,`--dist=.tmp/${name}`,`--trace=/traces/${quality}.json`,`--out=/evidence/perf-depois/linux-controlado-final/frames/${quality}`];
 await new Promise((accept,reject)=>{let output='';const startedAt=new Date().toISOString();const child=spawn('docker',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output+=chunk;process.stdout.write(chunk)});child.on('error',reject);child.on('close',code=>{writeFileSync(resolve(out,quality+'.log'),JSON.stringify({startedAt,endedAt:new Date().toISOString(),args,code})+'\n'+output);code===0?accept():reject(Error(`Frame cell ${quality} failed`));});});
}
