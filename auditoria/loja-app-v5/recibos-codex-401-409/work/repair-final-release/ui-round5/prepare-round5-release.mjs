import {readFileSync,writeFileSync,existsSync} from 'node:fs';
const old=new URL('../ui-round4/',import.meta.url),here=new URL('./',import.meta.url);
const stems=['release-executor','frontend-rollout','schema-postdeploy-readonly','watchdog-readonly','source-freeze'];
const files=stems.flatMap(stem=>[`.cjs`,`.test.cjs`].map(suffix=>({old:`round4-${stem}${suffix}`,fresh:`round5-${stem}${suffix}`})));
files.push({old:'round4-schema-contract.json',fresh:'round5-schema-contract.json'});
for(const file of files)if(existsSync(new URL(file.fresh,here)))throw Error('ROUND5_HELPER_ALREADY_EXISTS_DO_NOT_OVERWRITE');
for(const file of files){
 let value=readFileSync(new URL(file.old,old),'utf8');
 if(file.fresh.endsWith('.cjs')){
  value=value.replaceAll('round4','round5').replaceAll('Round4','Round5').replaceAll('ROUND4','ROUND5').replaceAll('round3','round4');
  value=value.replaceAll('round===4','round===5').replaceAll('round:4','round:5').replaceAll('round: 4','round: 5');
  value=value.replaceAll('assert.equal(baseline.round,4)','assert.equal(baseline.round,5)');
  if(file.fresh==='round5-frontend-rollout.test.cjs')value=value.replaceAll('round:3','round:4');
  if(file.fresh==='round5-source-freeze.cjs'){
   value=value.replace("const BASE='faa96e7b6be95e2564a6faa5773dfeb48b75cae5';","const BASE='35d1815fbd537c2f558a7761aa500e244e215344';");
   value=value.replace('const watchPatterns={markerAdded:false,','const watchPatterns={markerAdded:entries.some(row=>row.path===\'restaurant-os/deploy/railway/RELEASE_TRIGGER.md\'),');
  }
  if(/round4-[a-z-]+\.(?:cjs|json)/.test(value))throw Error('ROUND5_IMPORT_ISOLATION_REQUIRED');
 }
 writeFileSync(new URL(file.fresh,here),value,{flag:'wx'});
}
console.log(JSON.stringify({status:'ROUND5_HELPERS_PREPARED_LOCAL_ONLY',network:0,productionMutations:0,helpers:10,schemaCount:293,sourceBase:'35d1815fbd537c2f558a7761aa500e244e215344',sourceFreeze:'PENDING_FINAL_SCOPE',copiedReceipts:0,copiedBaselines:0,copiedFreeze:0}));
