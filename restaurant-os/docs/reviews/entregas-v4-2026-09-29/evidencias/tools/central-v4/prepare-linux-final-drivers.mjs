import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const name=process.argv[2];if(!/^central-v4-[a-z0-9-]+-dist$/.test(name??''))throw Error('Immutable dist required');
const tag=name.replace(/^central-v4-/,'').replace(/-dist$/,'');
const archive='docs/reviews/entregas-v4-2026-09-29/evidencias/tools/central-v4';
const specs=[['.tmp/central-linux-v4.mjs',`.tmp/central-linux-${tag}.mjs`],['.tmp/central-linux-frames-v4.mjs',`.tmp/central-linux-frames-${tag}.mjs`],['.tmp/analyze-central-final-frames.mjs',`.tmp/analyze-central-${tag}-frames.mjs`]];
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const rows=[];
for(const [input,output]of specs){const base=readFileSync(input,'utf8');if(!base.includes('linux-controlado-final'))throw Error('Versioned path anchor missing');const result=base.replaceAll('linux-controlado-final',`linux-${tag}`).replaceAll('central-v4-final-frame-traces',`central-${tag}-frame-traces`);writeFileSync(output,result);copyFileSync(output,archive+'/'+output.split('/').at(-1));rows.push({input,inputSha256:hash(base),output,outputSha256:hash(result)});}
const path=`.tmp/central-linux-${tag}-generation.json`;writeFileSync(path,JSON.stringify({preparedAt:new Date().toISOString(),artifact:name,rows,method:'Only versioned output/raw-trace directory paths differ from frozen earlier drivers. Profiles/fixtures/sample sizes/instrumentation/limits/algorithms unchanged. Existing 3d results remain intact. Execute dock and quality stages explicitly; frame captures are separate from primary timing.'},null,2)+'\n');copyFileSync(path,archive+'/'+path.split('/').at(-1));console.log(JSON.stringify(rows,null,2));
