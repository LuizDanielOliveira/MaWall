import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const prior=new URL('../ui-round5/',import.meta.url),here=new URL('./',import.meta.url);
const stems=['release-executor','frontend-rollout','schema-postdeploy-readonly','watchdog-readonly','source-freeze'];
const files=stems.flatMap(stem=>['.cjs','.test.cjs'].map(suffix=>({prior:`round5-${stem}${suffix}`,fresh:`round6-${stem}${suffix}`})));
files.push({prior:'round5-schema-contract.json',fresh:'round6-schema-contract.json'});
for(const stem of ['build-observation','fleet-observation','premerge-readonly'])files.push({prior:`round5-${stem}.cjs`,fresh:`round6-${stem}.cjs`});
for(const file of files)if(existsSync(new URL(file.fresh,here)))throw Error('ROUND6_HELPER_ALREADY_EXISTS_DO_NOT_OVERWRITE');
for(const file of files){
 let value=readFileSync(new URL(file.prior,prior),'utf8');
 if(file.fresh.endsWith('.cjs')){
  value=value.replaceAll('round5','round6').replaceAll('Round5','Round6').replaceAll('ROUND5','ROUND6');
  value=value.replaceAll('round===5','round===6').replaceAll('round:5','round:6').replaceAll('round: 5','round: 6');
  value=value.replaceAll('assert.equal(baseline.round,5)','assert.equal(baseline.round,6)');
  if(file.fresh==='round6-source-freeze.cjs')value=value.replace("const BASE='35d1815fbd537c2f558a7761aa500e244e215344';","const BASE='7078515e6621347068eb719ffef06ce1af563a75';");
  if(file.fresh==='round6-premerge-readonly.cjs')value=value.replaceAll('source.count===2','source.count===3').replaceAll('verified.count===2','verified.count===3').replaceAll('FROZEN_TWO_SOURCE_FILES_REQUIRED','FROZEN_THREE_SOURCE_FILES_REQUIRED');
  if(/round5-[a-z-]+\.(?:cjs|json)/.test(value))throw Error('ROUND6_IMPORT_ISOLATION_REQUIRED');
 }
 writeFileSync(new URL(file.fresh,here),value,{flag:'wx'});
}
console.log(JSON.stringify({status:'ROUND6_HELPERS_PREPARED_LOCAL_ONLY',network:0,productionMutations:0,helpers:13,schemaCount:293,sourceBase:'7078515e6621347068eb719ffef06ce1af563a75',sourceFreeze:'PENDING_FINAL_SCOPE',copiedReceipts:0,copiedBaselines:0,copiedFreeze:0}));
