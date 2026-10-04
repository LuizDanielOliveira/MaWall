'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {capture,projectFlags,projectPR,readonlyRailway,AUTO_QUERY}=require('./read-release-round4.cjs');
const release=require('./round4-release-executor.cjs');
const SECRET='[REDIGIDO:segredo]',PII='CUSTOMER_PRIVATE_SHOULD_NEVER_APPEAR';
test('closed flag projection never persists raw values, tokens, DSNs, provider credentials or PII',()=>{
 const value=projectFlags({PUBLIC_TABLE:'false',PUBLIC_CUSTOMER_PASSWORD_LOGIN:'true',CUSTOMER_SAVED_CARDS_ENABLED:'true',PUBLIC_CUSTOMER_LOGIN:'false',CUSTOMER_OTP_CHANNEL:SECRET,DATABASE_URL:SECRET,METRICS_TOKEN:SECRET,CUSTOMER_NAME:PII});
 assert.equal(value.otpDisabled,true);assert.equal(value.smsEffective,false);assert.equal(value.otpChannel,'INVALID');assert.equal(value.tableDesiredValueMatchesRound4,false);
 const output=JSON.stringify(value);assert.ok(!output.includes(SECRET)&&!output.includes(PII));
});
test('Railway command allowlist rejects every write and unknown service/query',()=>{
 const args=['variable','list','-p',release.PROJECT,'-e',release.ENVIRONMENT,'-s',release.API_ID,'--json'];assert.equal(readonlyRailway(args),true);
 for(const value of [['variable','set','PUBLIC_TABLE=true'],['redeploy'],['api','mutation{}','--variables','{}','--compact'],[...args.slice(0,-2),'foreign','--json']])assert.equal(readonlyRailway(value),false);
 const variables={environmentId:release.ENVIRONMENT,projectId:release.PROJECT,serviceId:release.ROSTER[5].id};assert.equal(readonlyRailway(['api',AUTO_QUERY,'--variables',JSON.stringify(variables),'--compact']),true);
});
test('PR projection retains only expected branch/base facts and canonical number URL',()=>{
 const result=projectPR([{number:405,state:'MERGED',baseRefName:'main',headRefName:'feat/loja-app-v5',headRefOid:'a'.repeat(40),title:PII,url:SECRET}]);assert.equal(result[0].baseIsMain,true);assert.equal(result[0].url,'https://github.com/LuizDanielOliveira/MaWall/pull/405');assert.ok(!JSON.stringify(result).includes(PII));
});
test('all unavailable read operations produce closed errors and never dispatch write/action',async()=>{
 const fail=async()=>{throw Error(SECRET);};let written;
 const result=await capture({now:()=> '2026-10-01T10:00:00.000Z',git:fail,gh:fail,railway:fail,write:r=>written=r});
 assert.equal(result.status,'INCOMPLETE_READ_ONLY_INVENTORY');assert.equal(result.productionMutations,0);assert.equal(result.actionsDispatched,false);assert.equal(result.backendFlags.length,5);assert.ok(!JSON.stringify(written).includes(SECRET));
});
