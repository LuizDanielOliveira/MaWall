import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const strict=require('./round6-schema-postdeploy-readonly.cjs'),freeze=require('./round6-source-freeze.cjs'),executor=require('./round6-release-executor.cjs');
const scope=require('./round6-new-source-scope.json');
const repo='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const {schemaIdentity}=await import(pathToFileURL(repo+'/scripts/lib/schema-identity.mjs').href);
const schema=schemaIdentity(repo+'/services/api/prisma/migrations');
if(schema.migrationCount!==293||schema.migrationHead!==strict.MIGRATION)throw Error('STRICT293_SOURCE_REQUIRED');
strict.validateRequiredMigrations(strict.REQUIRED_MIGRATIONS.map(r=>r.name),readFileSync(repo+'/services/api/src/database/onda3-schema-preflight.ts','utf8'),name=>readFileSync(`${repo}/services/api/prisma/migrations/${name}/migration.sql`,'utf8'));
if(scope.baseSha!==freeze.BASE||scope.expectedPaths?.length!==8||new Set(scope.expectedPaths).size!==8||!scope.expectedPaths.every(freeze.validPath)||scope.newFiles?.length!==1||!scope.expectedPaths.includes(scope.newFiles[0]))throw Error('EXPECTED_EIGHT_SOURCE_PATHS_REQUIRED');
const expectedPaths=[...scope.expectedPaths].sort();
const sourceFreeze=freeze.summary();
if(sourceFreeze.status==='FROZEN'){
 const snapshot=freeze.validate(JSON.parse(readFileSync(freeze.FILE,'utf8')));
 if(snapshot.count!==expectedPaths.length||JSON.stringify(snapshot.entries.map(e=>e.path).sort())!==JSON.stringify(expectedPaths))throw Error('FROZEN_EIGHT_SOURCE_PATHS_REQUIRED');
}
const timestamp=new Date().toISOString();
const blueprint={version:1,round:6,preparedAt:timestamp,network:0,productionMutations:0,sourceBase:freeze.BASE,candidateCommit:null,candidateState:'ROOT RECORDS REVIEWED MERGED SHA',sourceFreeze,expectedPaths,explicitNewFiles:scope.newFiles,sourceSchema:schema,headChecksum:strict.CHECKSUM,migrationContract:strict.REQUIRED_MIGRATIONS,serviceRoster:executor.ROSTER,
 flags:{mode:'VERIFY_EXISTING_ONLY',PUBLIC_TABLE:true,PUBLIC_CUSTOMER_PASSWORD_LOGIN:true,CUSTOMER_SAVED_CARDS_ENABLED:true,PUBLIC_CUSTOMER_LOGIN:false,CUSTOMER_OTP_CHANNEL:'must not enable sms/whatsapp'},
 sourceScope:'AuthProvider confirms the restored /me session fingerprint only for its current epoch/transition tuple; public cart removal retains immediate persistence and a discreet live announcement without a temporary undo surface. Reviewed RELEASE_TRIGGER activates all seven existing watchPatterns.',
 rollout:[
  'Root completes AuthProvider epoch/tuple tests and independent review, public cart persistence/removal/browser acceptance, pinned builds and the exact eight-path offline security scan.',
  'Root emits a new exclusive freeze from base707 for exactly the seven tracked changes and one explicit new auth test. Verify source bytes/Git blobs and ten shared manifest/watchdog inputs. Preserve 349 historical untracked files and all ui-round4/ui-round5 receipts.',
  'Build this blueprint and dry-plan again after freeze. Run fresh premerge read-only observation of seven SUCCESS predecessors707, fleet293 and both original autodeploy=true states. Only after root authorization pause menu/web into a new round6 baseline.',
  'Root commits only the frozen eight paths, creates/merges the PR externally and supplies the exact SHA40. Verify origin/main, changed scope and every frozen target Git blob. Do not manually dispatch or rerun workflows; record automatic deployment_status events separately from Railway proof.',
  'Observe five automatic backend builds from RELEASE_TRIGGER. Do not redeploy target SUCCESS or in-progress. Fallback exact-SHA deployment only for target missing/SKIPPED; failed or unknown write outcomes stop without retry.',
  'Require strict293 at the five exact current target deployment IDs: reviewed seven migration checksums, Onda2/Onda3 strict logs and fresh fleet. API remains the only migrator and workers wait in strict mode.',
  'Promote menu/web only through the central executor with strict293, fresh fleet, unchanged flags, canonical public origin and the new paused round6 baseline. Standalone frontend promotion is rejected.',
  'Require seven target SUCCESS and public version manifests. Restore exactly the two original autodeploy states. Retag the existing watchdog once with the complete three-surface target roster, preserving keep_vars and secrets.',
  'Observe four healthy post-retag states and the target roster through normal cron/KV. Cadence is five minutes for API/fleet and fifteen for admin/menu; await propagation without forcing cron, selftest, refresh, alerts or metrics.',
  'Root verifies authenticated bootstrap without the stale Confirmando state and public cart removal on the published runtime. Product photos/catalog edits are production data coordinated separately by root.'
 ],limits:['Preparation is local only; no freeze, baseline or deployment proof is inferred.','No feature-flag rewrites, billing reactivation, secret rotation or financial order mutation.','Provider payments, physical QR scanning and salon/waiter notifications remain separate proof.']};
const stem='release-blueprint-round6-'+(sourceFreeze.status==='FROZEN'?'frozen-':'prepared-')+timestamp.replace(/[:.]/g,'-');
writeFileSync(new URL(stem+'.json',import.meta.url),JSON.stringify(blueprint,null,2)+'\n',{flag:'wx'});
writeFileSync(new URL(stem+'.md',import.meta.url),`# Round6 — session restore and cart removal\n\nBase: ${freeze.BASE}. Eight reviewed paths; schema293 unchanged. Freeze: ${sourceFreeze.status}. No production mutation in preparation.\n\n${blueprint.rollout.map((line,index)=>`${index+1}. ${line}`).join('\n\n')}\n`,{flag:'wx'});
console.log(JSON.stringify({status:'LOCAL_BLUEPRINT_PREPARED',round:6,network:0,productionMutations:0,sourceBase:freeze.BASE,sourceFreeze,schema:293,expectedPaths,blueprint:stem+'.json'}));
