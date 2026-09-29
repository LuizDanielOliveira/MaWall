import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const base='.tmp/bench-central-cold-surfaces.mjs',helper='.tmp/scenario-disclosure-source.mjs',output='.tmp/bench-central-disclosure.mjs';
let source=readFileSync(base,'utf8');
for(const [a,b]of [['const ALL_SCENARIOS = [','const ALL_SCENARIOS = [\n "destinos",'],['const RENDERERS = {',readFileSync(helper,'utf8')+'\nconst RENDERERS = {\n destinos: result=>JSON.stringify(result,null,2),'],['const RUNNERS = {','const RUNNERS = {\n destinos: scenarioDestinations,']]){if(source.split(a).length!==2)throw Error('Template changed');source=source.replace(a,b);}
writeFileSync(output,source);const sha=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
writeFileSync('.tmp/central-disclosure-generation.json',JSON.stringify({preparedAt:new Date().toISOString(),base:{path:base,sha256:sha(base)},helper:{path:helper,sha256:sha(helper)},generated:{path:output,sha256:sha(output)},method:'Prepared before execution, short first-open diagnostic only. --scenarios=destinos --runs=1 --warmup=0 --gpu=hardware --dist=<immutable pin>. No mutation, native user click; full fixture and exact light-destination count, one map, no runtime errors. Missing paint remains unknown.'},null,2)+'\n');
for(const file of [helper,output,'.tmp/prepare-disclosure-diagnostic.mjs','.tmp/central-disclosure-generation.json'])copyFileSync(file,'docs/reviews/entregas-v4-2026-09-29/evidencias/tools/central-v4/'+file.split('/').at(-1));
