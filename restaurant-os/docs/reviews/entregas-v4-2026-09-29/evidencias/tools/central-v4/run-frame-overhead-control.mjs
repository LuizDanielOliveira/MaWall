import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const name=process.argv[2];if(!/^central-v4-[a-z0-9-]+-dist$/.test(name??''))throw Error('Immutable dist required');
const root=resolve('.'),evidence=resolve('docs/reviews/entregas-v4-2026-09-29/evidencias');
const out=resolve(evidence,'perf-depois/linux-controlado-final/frame-overhead-'+name),raw=resolve('.tmp/central-frame-overhead-'+name);mkdirSync(raw,{recursive:true});mkdirSync(out,{recursive:true});
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
writeFileSync(resolve(out,'method.json'),JSON.stringify({preparedAt:new Date().toISOString(),artifact:name,indexSha256:hash('.tmp/'+name+'/index.html'),generation:JSON.parse(readFileSync('.tmp/central-frame-overhead-generation.json','utf8')),order:['minimal','complete'],runs:'Each arm one excluded warm-up then one measured, full/pico/seed7, no host concurrency; diagnostic only, no timing discount.',limits:{cpus:4,cpuset:'0-3',memory:'4g',shm:'1g',network:'none'},raw},null,2)+'\n');
for(const mode of ['minimal','complete']){
 const harness=mode==='minimal'?'.tmp/bench-delivery-dock.frames-minimal.mjs':'.tmp/bench-delivery-dock.frames.mjs';
 const args=['run','--rm','--network=none','--cpus=4','--cpuset-cpus=0-3','--memory=4g','--shm-size=1g','--mount',`type=bind,source=${root},target=/repo,readonly`,'--tmpfs','/repo/node_modules','--mount',`type=bind,source=${root}\\node_modules\\.pnpm\\typescript@5.9.3\\node_modules\\typescript,target=/repo/node_modules/typescript,readonly`,'--mount',`type=bind,source=${evidence},target=/evidence`,'--mount',`type=bind,source=${raw},target=/traces`,'-w','/repo','mawall-browser-v4:20260929','node',harness,'--profiles=pico','--runs=1','--warmup=1','--seed=7','--idle-ms=10000','--quality=full',`--dist=.tmp/${name}`,`--trace=/traces/${mode}.json`,`--out=/evidence/perf-depois/linux-controlado-final/frame-overhead-${name}/${mode}`];
 await new Promise((ok,no)=>{const start=new Date().toISOString();let output='';const child=spawn('docker',args,{windowsHide:true,stdio:['ignore','pipe','pipe']});for(const s of [child.stdout,child.stderr])s.on('data',chunk=>{output+=chunk;process.stdout.write(chunk)});child.on('error',no);child.on('close',code=>{writeFileSync(resolve(out,mode+'.log'),JSON.stringify({start,end:new Date().toISOString(),code,args,harnessSha256:hash(harness)})+'\n'+output);code===0?ok():no(Error('Control failed'));});});
}
