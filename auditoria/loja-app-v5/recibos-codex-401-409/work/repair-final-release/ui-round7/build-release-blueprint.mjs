import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const strict=require('./round7-schema-postdeploy-readonly.cjs'),freeze=require('./round7-source-freeze.cjs'),executor=require('./round7-release-executor.cjs');
const scope=require('./round7-new-source-scope.json');
const expectedPaths=freeze.explicitPaths(scope);
const repo='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const {schemaIdentity}=await import(pathToFileURL(repo+'/scripts/lib/schema-identity.mjs').href);
const schema=schemaIdentity(repo+'/services/api/prisma/migrations');
if(schema.migrationCount!==293||schema.migrationHead!==strict.MIGRATION)throw Error('STRICT293_SOURCE_REQUIRED');
strict.validateRequiredMigrations(strict.REQUIRED_MIGRATIONS.map(r=>r.name),readFileSync(repo+'/services/api/src/database/onda3-schema-preflight.ts','utf8'),name=>readFileSync(`${repo}/services/api/prisma/migrations/${name}/migration.sql`,'utf8'));
const sourceFreeze=freeze.summary();
if(sourceFreeze.status==='FROZEN'){
 const snapshot=freeze.validate(JSON.parse(readFileSync(freeze.FILE,'utf8')));
 freeze.bindExplicitPaths(expectedPaths,snapshot.entries.map(row=>row.path));
}
const timestamp=new Date().toISOString();
const blueprint={version:1,round:7,preparedAt:timestamp,network:0,productionMutations:0,sourceBase:freeze.BASE,candidateCommit:null,candidateState:'ROOT RECORDS REVIEWED MERGED SHA',sourceFreeze,expectedPaths,explicitNewFiles:scope.newFiles,sourceSchema:schema,headChecksum:strict.CHECKSUM,migrationContract:strict.REQUIRED_MIGRATIONS,serviceRoster:executor.ROSTER,
 flags:{mode:'VERIFY_EXISTING_ONLY',PUBLIC_TABLE:true,PUBLIC_CUSTOMER_PASSWORD_LOGIN:true,CUSTOMER_SAVED_CARDS_ENABLED:true,PUBLIC_CUSTOMER_LOGIN:false,CUSTOMER_OTP_CHANNEL:'must not enable sms/whatsapp'},
 sourceScope:'Customer passwords accept a minimum of five characters in the existing customer frontend and backend flows. Root supplies the final explicit source list after owner reviews and tests. No password normalization, staff policy, hashing, rate limits, recovery semantics, schema or flag changes are inferred.',
 rollout:[
  'Root completes frontend/backend password boundary tests, real disposable PostgreSQL checks, builds and independent review. Offline security must cover the final explicit root source scope and exact current bytes.',
  'Root writes round7-new-source-scope.json with baseSha93, expectedPaths and explicit newFiles; the owner proposal is not approved scope. Freeze creation rejects any tracked or explicitly new path outside that final list before writing. Preserve historical untracked files and immutable ui-round4/ui-round5/ui-round6 evidence.',
  'Root emits the new exclusive source freeze, then builds this blueprint and dry-plan. Fresh readonly premerge observation requires base93 locally/remotely, seven predecessor SUCCESS93, fresh fleet293 and original autodeploy true2. Root authorizes pause into a NEW round7 baseline only after those gates.',
  'Root commits only final frozen paths, creates and merges the reviewed PR, and supplies SHA40. Verify origin/main and target Git blobs against every frozen source/deployment input. No manually dispatched or rerun workflows; automatic deployment_status events are separate evidence.',
  'Observe five automatic backend builds activated by RELEASE_TRIGGER. Fallback exact-SHA deployment only for missing/SKIPPED. Do not redeploy target SUCCESS or an in-progress build; failed or unknown write outcomes stop without retry.',
  'Require strict293 on the five exact current deployment IDs: seven reviewed migration checksums, strict Onda2/Onda3 logs and fresh fleet. API remains the only migrator; workers stay strict.',
  'Promote menu/web centrally only with strict293, fresh fleet, unchanged flags, canonical public origin and the new paused baseline. All successful runtime identities must match the final SHA.',
  'Verify seven target SUCCESS and public versions, restore exactly the two original autodeploy values, then retag watchdog once with the complete three-surface roster and keep_vars preserved. Never retry an unknown mutation.',
  'Observe the target roster and four healthy post-retag states through normal cron/KV; no forced cron, selftest, refresh, metrics or alerts. Root verifies the customer password UX separately from deployment proof.'
 ],limits:['Preparation alone proves no freeze, baseline, deployment or production customer signup.','No flag rewrite, billing reactivation, secret rotation or financial order mutation.','Schema contract293 does not claim a directly queried total database migration count.']};
const stem='release-blueprint-round7-'+(sourceFreeze.status==='FROZEN'?'frozen-':'prepared-')+timestamp.replace(/[:.]/g,'-');
writeFileSync(new URL(stem+'.json',import.meta.url),JSON.stringify(blueprint,null,2)+'\n',{flag:'wx'});
writeFileSync(new URL(stem+'.md',import.meta.url),`# Round7 — customer password minimum\n\nBase: ${freeze.BASE}. Final explicit paths: ${expectedPaths.length}; schema293 unchanged. Freeze: ${sourceFreeze.status}. No production mutation in preparation.\n\n${blueprint.rollout.map((line,index)=>`${index+1}. ${line}`).join('\n\n')}\n`,{flag:'wx'});
console.log(JSON.stringify({status:'LOCAL_BLUEPRINT_PREPARED',round:7,network:0,productionMutations:0,sourceBase:freeze.BASE,sourceFreeze,schema:293,expectedPaths,blueprint:stem+'.json'}));
