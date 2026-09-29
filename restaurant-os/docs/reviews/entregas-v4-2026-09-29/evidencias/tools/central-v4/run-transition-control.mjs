import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
const root=resolve('.'),evidence=resolve('docs/reviews/entregas-v4-2026-09-29/evidencias');
const out=resolve(evidence,'perf-depois/linux-controlado-final/transition-control'),raw=resolve('.tmp/central-transition-control-traces');mkdirSync(raw,{recursive:true});
for(const mode of ['baseline','native-opacity']){
 const args=['run','--rm','--network=none','--cpus=4','--cpuset-cpus=0-3','--memory=4g','--shm-size=1g','--mount',`type=bind,source=${root},target=/repo,readonly`,'--tmpfs','/repo/node_modules','--mount',`type=bind,source=${root}\\node_modules\\.pnpm\\typescript@5.9.3\\node_modules\\typescript,target=/repo/node_modules/typescript,readonly`,'--mount',`type=bind,source=${evidence},target=/evidence`,'--mount',`type=bind,source=${raw},target=/traces`,'-w','/repo','mawall-browser-v4:20260929','node',`.tmp/bench-delivery-dock.transition-${mode}.mjs`,'--profiles=pico','--runs=1','--warmup=1','--seed=7','--idle-ms=5000','--quality=full','--dist=.tmp/central-v4-3d8f30f6-dist',`--trace=/traces/${mode}.json`,`--out=/evidence/perf-depois/linux-controlado-final/transition-control/${mode}`];
 await new Promise((ok,no)=>{const start=new Date().toISOString();let output='';const child=spawn('docker',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});for(const s of [child.stdout,child.stderr])s.on('data',chunk=>{output+=chunk;process.stdout.write(chunk)});child.on('error',no);child.on('close',code=>{writeFileSync(resolve(out,mode+'.log'),JSON.stringify({start,end:new Date().toISOString(),code,args})+'\n'+output);code===0?ok():no(Error('Control failed'));});});
}
