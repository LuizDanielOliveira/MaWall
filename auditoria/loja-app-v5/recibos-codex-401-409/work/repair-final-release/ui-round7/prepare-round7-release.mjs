import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const prior=new URL('../ui-round6/',import.meta.url),here=new URL('./',import.meta.url);
const stems=['release-executor','frontend-rollout','schema-postdeploy-readonly','watchdog-readonly','source-freeze'];
const files=stems.flatMap(stem=>['.cjs','.test.cjs'].map(suffix=>({prior:`round6-${stem}${suffix}`,fresh:`round7-${stem}${suffix}`})));
files.push({prior:'round6-schema-contract.json',fresh:'round7-schema-contract.json'});
for(const stem of ['build-observation','fleet-observation','premerge-readonly'])files.push({prior:`round6-${stem}.cjs`,fresh:`round7-${stem}.cjs`});
for(const file of files)if(existsSync(new URL(file.fresh,here)))throw Error('ROUND7_HELPER_ALREADY_EXISTS_DO_NOT_OVERWRITE');
const prepared=files.map(file=>{
 let value=readFileSync(new URL(file.prior,prior),'utf8');
 if(file.fresh.endsWith('.cjs')){
  value=value.replaceAll('round6','round7').replaceAll('Round6','Round7').replaceAll('ROUND6','ROUND7');
  value=value.replaceAll('round===6','round===7').replaceAll('round:6','round:7').replaceAll('round: 6','round: 7');
  value=value.replaceAll('assert.equal(baseline.round,6)','assert.equal(baseline.round,7)');
  if(file.fresh==='round7-source-freeze.cjs')value=value.replace("const BASE='7078515e6621347068eb719ffef06ce1af563a75';","const BASE='93a5a9d9cc9546ce701c4a2286290c59fffc3968';");
  if(file.fresh==='round7-premerge-readonly.cjs'){
   value=value.replace("fail(scope.baseSha===freeze.BASE&&scope.expectedPaths?.length===8&&new Set(scope.expectedPaths).size===8&&scope.expectedPaths.every(freeze.validPath),'EXPECTED_EIGHT_SOURCE_PATHS_REQUIRED');","freeze.explicitPaths(scope);");
   value=value.replaceAll('FROZEN_EIGHT_SOURCE_FILES_REQUIRED','FROZEN_EXPLICIT_SOURCE_FILES_REQUIRED');
  }
  if(/round6-[a-z-]+\.(?:cjs|json)/.test(value))throw Error('ROUND7_IMPORT_ISOLATION_REQUIRED');
 }
 return {...file,value};
});
for(const file of prepared)writeFileSync(new URL(file.fresh,here),file.value,{flag:'wx'});
console.log(JSON.stringify({status:'ROUND7_HELPERS_PREPARED_LOCAL_ONLY',network:0,gitCommands:0,productionMutations:0,helpers:prepared.length,schemaCount:293,sourceBase:'93a5a9d9cc9546ce701c4a2286290c59fffc3968',sourceFreeze:'PENDING_ROOT_FINAL_EXPLICIT_SCOPE',copiedReceipts:0,copiedBaselines:0,copiedFreeze:0,readOnlyTimeoutMs:30000}));
