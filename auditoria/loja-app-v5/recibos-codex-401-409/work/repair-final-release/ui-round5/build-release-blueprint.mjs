import {readFileSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const strict=require('./round5-schema-postdeploy-readonly.cjs'),freeze=require('./round5-source-freeze.cjs'),executor=require('./round5-release-executor.cjs');
const repo='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const {schemaIdentity}=await import(pathToFileURL(repo+'/scripts/lib/schema-identity.mjs').href);
const schema=schemaIdentity(repo+'/services/api/prisma/migrations');
if(schema.migrationCount!==293||schema.migrationHead!==strict.MIGRATION)throw Error('STRICT293_SOURCE_REQUIRED');
strict.validateRequiredMigrations(strict.REQUIRED_MIGRATIONS.map(r=>r.name),readFileSync(repo+'/services/api/src/database/onda3-schema-preflight.ts','utf8'),name=>readFileSync(`${repo}/services/api/prisma/migrations/${name}/migration.sql`,'utf8'));
const expectedPaths=['restaurant-os/apps/web/src/components/menu/menu-workspace.css','restaurant-os/deploy/railway/RELEASE_TRIGGER.md'];
const sourceFreeze=freeze.summary();
if(sourceFreeze.status==='FROZEN'){
 const snapshot=freeze.validate(JSON.parse(readFileSync(freeze.FILE,'utf8')));
 if(snapshot.count!==2||JSON.stringify(snapshot.entries.map(e=>e.path).sort())!==JSON.stringify(expectedPaths))throw Error('EXPECTED_TWO_SOURCE_PATHS_REQUIRED');
}
const timestamp=new Date().toISOString();
const blueprint={version:1,round:5,preparedAt:timestamp,network:0,productionMutations:0,sourceBase:freeze.BASE,candidateCommit:null,candidateState:'ROOT RECORDS REVIEWED MERGED SHA',sourceFreeze,expectedPaths,explicitNewFiles:[],sourceSchema:schema,headChecksum:strict.CHECKSUM,migrationContract:strict.REQUIRED_MIGRATIONS,serviceRoster:executor.ROSTER,
 flags:{mode:'VERIFY_EXISTING_ONLY',PUBLIC_TABLE:true,PUBLIC_CUSTOMER_PASSWORD_LOGIN:true,CUSTOMER_SAVED_CARDS_ENABLED:true,PUBLIC_CUSTOMER_LOGIN:false,CUSTOMER_OTP_CHANNEL:'must not enable sms/whatsapp'},
 sourceScope:'CSS inspector bottom offset above the permanent rail at 761–1023px; reviewed RELEASE_TRIGGER.md activates all seven existing watchPatterns. Prior 63 product files are already committed in the base.',
 rollout:[
  'Root completes CSS pointer/keyboard/rail regression QA and two-file offline security scan; menu/backend sources and schema stay unchanged.',
  'Root emits a new exclusive freeze from base35d for exactly CSS + RELEASE_TRIGGER, with newFiles=[]. Verify current bytes and ten shared manifest/watchdog inputs. Preserve all historical untracked work and ui-round4 receipts.',
  'Build this blueprint and dry-plan again after freeze. Observe seven healthy predecessor deployments and autodeploy=true originals. Pause only menu/web into a new round5 baseline; do not copy an earlier baseline.',
  'Root commits the two reviewed files and merges externally. Verify exact final SHA, remote/main, changed-file scope and every frozen Git blob. No Actions.',
  'Observe five automatic backend builds caused by RELEASE_TRIGGER. No redeploy for existing target SUCCESS or in-progress. Fallback exact-SHA deploy only for target missing/SKIPPED. Unknown write outcome stops without retry.',
  'Require fresh strict293 receipt on the five exact target deployment IDs: reviewed seven required migration checksums, Onda2/Onda3 strict logs and fresh fleet. API is the only migrator; workers wait strict.',
  'Promote menu/web only through the central executor after strict293, fresh fleet, unchanged flags, canonical public origin and paused round5 baseline. Standalone frontend promotion is rejected.',
  'Require seven SUCCESS and target public version manifests; restore exactly both original autodeploy states. Retag the existing watchdog once with all three service identities at target, preserving keep_vars and secrets.',
  'Observe four healthy post-retag states through normal cron/KV. API/fleet cadence5min and admin/menu cadence15min; KV may propagate later. Do not force cron, selftest, refresh, alerts or metrics.',
  'Root verifies the inspector and existing published test catalog/QR configuration in the real browser after the new web runtime is live.'
 ],limits:['Local preparation is not a new deployment or production acceptance.','No variable writes, billing reactivation, secret rotation or financial order mutation.','Real PSP/3DS, physical QR scanning and salon/waiter notifications remain separate proof.']};
const stem='release-blueprint-round5-'+(sourceFreeze.status==='FROZEN'?'frozen-':'prepared-')+timestamp.replace(/[:.]/g,'-');
writeFileSync(new URL(stem+'.json',import.meta.url),JSON.stringify(blueprint,null,2)+'\n',{flag:'wx'});
const markdown=`# Round5 — inspector CSS follow-up\n\nBase: ${freeze.BASE}. Delta: the two reviewed tracked files. Schema293 stays unchanged. Freeze: ${sourceFreeze.status}. No production mutation in preparation.\n\n${blueprint.rollout.map((line,index)=>`${index+1}. ${line}`).join('\n\n')}\n`;
writeFileSync(new URL(stem+'.md',import.meta.url),markdown,{flag:'wx'});
console.log(JSON.stringify({status:'LOCAL_BLUEPRINT_PREPARED',round:5,network:0,productionMutations:0,sourceBase:freeze.BASE,sourceFreeze,schema:293,expectedPaths,blueprint:stem+'.json'}));
