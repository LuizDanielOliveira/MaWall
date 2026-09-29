import {spawn} from 'node:child_process';
import {readFile, writeFile, mkdir, readdir, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, relative} from 'node:path';
const root=resolve('.');
const evidence=resolve('docs/reviews/entregas-v4-2026-09-29/evidencias');
const common=['run','--rm','--network=none','--cpus=4','--cpuset-cpus=0-3','--memory=4g','--shm-size=1g',
  '--mount',`type=bind,source=${root},target=/repo,readonly`,
  '--tmpfs','/repo/node_modules',
  '--mount',`type=bind,source=${root}\\node_modules\\.pnpm\\typescript@5.9.3\\node_modules\\typescript,target=/repo/node_modules/typescript,readonly`,
  '--mount',`type=bind,source=${evidence},target=/evidence`,
  '-w','/repo','mawall-browser-v4:20260929'];
const run=(args,logFile)=>new Promise((accept,reject)=>{
  let output='';const started=new Date().toISOString();
  const child=spawn('docker',[...common,...args],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{process.stdout.write(chunk);output+=chunk;});
  child.on('error',reject);
  child.on('close',async code=>{await writeFile(logFile,JSON.stringify({started,ended:new Date().toISOString(),args:['docker',...common,...args],code})+'\n'+output);code===0?accept():reject(new Error(`docker exited ${code}`));});
});
const stage=process.argv[2]??'dock';
const finalDist=process.argv[3];
if(!['dock','comandos','qualidade'].includes(stage)||!/^central-v4-[\w-]+-dist$/.test(finalDist??''))throw Error('Use <dock|comandos|qualidade> <explicit immutable final dist directory name>');
const hash=buffer=>createHash('sha256').update(buffer).digest('hex');
async function filesAt(dir){const out=[];for(const entry of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,entry.name);if(entry.isDirectory())out.push(...await filesAt(path));else out.push(path);}return out;}
const sides=stage==='qualidade'?[['depois',finalDist]]:[['antes','central-v4-before-dist'],['depois',finalDist]];
for(const [side,dist] of sides){
  const folder=resolve(evidence,`perf-${side}`,'linux-controlado-final');await mkdir(folder,{recursive:true});
  const distRoot=resolve('.tmp',dist);const files=[];
  for(const file of (await filesAt(distRoot)).sort()){const bytes=await readFile(file);files.push({path:relative(distRoot,file).replaceAll('\\','/'),bytes:bytes.length,sha256:hash(bytes)});}
  const harness=[];for(const path of ['scripts/bench-delivery-dock.mjs','scripts/bench-delivery-scenarios.mjs','scripts/check-web-browser-quality.mjs','scripts/lib/bench-report.mjs'])harness.push({path,sha256:hash(await readFile(path))});
  const manifest={recordedAt:new Date().toISOString(),source:side==='antes'?'clean ccd7f6d10762b8fa447a485fa88ac2891c94b6f4 worktree':(process.env.MAWALL_PERF_SOURCE_DESCRIPTION??'Explicit frozen candidate; source/build identity is recorded in the linked artifact manifest, not inferred from the current checkout HEAD.'),dist:relative(root,distRoot),harness,files};
  await writeFile(resolve(folder,'artifact.json'),JSON.stringify(manifest,null,2)+'\n');
  await writeFile(resolve(folder,`${stage}-artifact.json`),JSON.stringify(manifest,null,2)+'\n');
  const out=`/evidence/perf-${side}/linux-controlado-final`;
  await run(['node','-e',`const fs=require('node:fs');const os=require('node:os');const read=p=>{try{return fs.readFileSync(p,'utf8').trim()}catch{return null}};const value={capturedAt:new Date().toISOString(),node:process.version,cpuMax:read('/sys/fs/cgroup/cpu.max'),cpuSet:read('/sys/fs/cgroup/cpuset.cpus.effective'),memoryMax:read('/sys/fs/cgroup/memory.max'),logicalCpus:os.cpus().length,availableParallelism:os.availableParallelism(),hostMemory:os.totalmem(),shm:fs.statfsSync('/dev/shm'),flags:{cpus:4,cpuset:'0-3',memory:'4g',shm:'1g',network:'none'},concurrency:'Exclusive benchmark window: no gate, DB tests, build, capture, trace or active soak. Normal host processes remain; timing includes any disturbance.'};fs.writeFileSync('${out}/limits.json',JSON.stringify(value,null,2));console.log(value);`],resolve(folder,`${stage}-limits.log`));
  const args=stage==='dock'?['scripts/bench-delivery-dock.mjs','--profiles=vazio,pequeno,operacao,pico,estresse','--runs=5','--warmup=1','--idle-ms=10000']
    :stage==='comandos'?['scripts/bench-delivery-scenarios.mjs','--scenarios=comandos','--latencies=0,800,3000','--runs=5','--warmup=1']
    :['scripts/bench-delivery-scenarios.mjs','--scenarios=qualidade','--runs=5','--warmup=1','--idle-ms=10000'];
  await run(['node',...args,'--seed=7',`--dist=.tmp/${dist}`,`--out=${out}/${stage}`],resolve(folder,`${stage}.log`));
}

