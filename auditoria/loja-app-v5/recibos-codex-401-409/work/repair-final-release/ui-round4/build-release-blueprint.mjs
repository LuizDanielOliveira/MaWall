import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require=createRequire(import.meta.url);
const {schemaIdentity}=await import(pathToFileURL('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/lib/schema-identity.mjs').href);
const executor=require('./round4-release-executor.cjs');
const strict=require('./round4-schema-postdeploy-readonly.cjs');
const freeze=require('./round4-source-freeze.cjs');
const source=schemaIdentity('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/api/prisma/migrations');
if(source.migrationCount!==293||source.migrationHead!==strict.MIGRATION)throw Error('STRICT293_SOURCE_REQUIRED');
const schemaSQL=readFileSync(`C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/api/prisma/migrations/${strict.MIGRATION}/migration.sql`,'utf8');
strict.validateRequiredMigrations(strict.REQUIRED_MIGRATIONS.map(r=>r.name),readFileSync('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/api/src/database/onda3-schema-preflight.ts','utf8'),name=>readFileSync(`C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/api/prisma/migrations/${name}/migration.sql`,'utf8'));
const blueprint={
 version:1,round:4,preparedAt:new Date().toISOString(),network:0,productionMutations:0,
 candidateCommit:null,candidateState:'UNCOMMITTED; ROOT RECORDS REVIEWED MERGED SHA',
 sourceBase:freeze.BASE,sourceSchema:source,headChecksum:strict.CHECKSUM,sourceFreeze:freeze.summary(),
 migrationContract:strict.REQUIRED_MIGRATIONS,serviceRoster:executor.ROSTER,
 flags:{PUBLIC_TABLE:true,PUBLIC_CUSTOMER_PASSWORD_LOGIN:true,CUSTOMER_SAVED_CARDS_ENABLED:true,PUBLIC_CUSTOMER_LOGIN:false,CUSTOMER_OTP_CHANNEL:'must not enable sms/whatsapp'},
 rootControlledChanges:{table:'User authorized QR per real table. Set PUBLIC_TABLE=true consistently on five backends after local gates, before branch QR activation; helper performs no variable writes.',branch:'Design only: scheduling disabled; acceptsTable requires current branch QR prerequisites. Eight new half-and-half builders remain paused until new menu runtime is confirmed.',club:'13 branch-scoped presentation fields; actual earning rules, balances and existing rewards remain authoritative.'},
 rollout:[
  'Complete local UI/security/tenant checks and browser QA; record explicit new source files. Freeze tracked diff from base faa plus ONLY those files. Preserve historical untracked files; do not stage-all.',
  'Pause only storefront and web with a fresh round4 exclusive baseline. Do not copy a round3 baseline or receipts. Root coordinates authorized TABLE flag activation consistently on five backends, preserving password/wallet true and OTP false.',
  'Commit and merge reviewed frozen bytes externally; record final SHA40. All seven application services target that exact SHA. Executor checks local origin/main, remote main, frozen bytes, target blobs, full changed-file scope, manifests and watchdog input identities.',
  'Observe automatic five-backend deployments. Exact-SHA fallback is allowed only for missing/SKIPPED target. SUCCESS/in-progress are not redeployed; failed target needs inspection, and unknown write outcome is never retried automatically.',
  'API alone runs prisma migrate deploy; workers wait strict schema before startup. Require all 293 migrations with head010000 checksum and strict Onda2/Onda3 readiness in logs of the five exact deployment IDs, plus fresh live fleet schema/SHA.',
  'Only central executor promotes storefront/web after fresh strict293 receipt, whole-backend matching flags, fleet age<=90sec and paused round4 baseline. The frontend helper rejects standalone promotion.',
  'Require seven SUCCESS target deployments, API/fleet matching exact schema and both public runtime version manifests matching the final SHA. Refresh strict proof if older than ten minutes.',
  'Restore exactly the original two frontend auto-deploy states explicitly. Retag existing watchdog once using the full release roster only after all seven runtime identities are proven; preserve keep_vars and secrets.',
  'Read normal cron KV after retag, using one unique round4 receipt bound to frozen strict293 source and all seven services. Require four healthy observations after retag; no forced cron/selftest/metrics writes.',
  'Root verifies Design storefront settings, publishes paused test builders only after the new menu is live, and verifies actual QR table/session flow, checkout/payment UI, Club editor and persistent account in browser.'
 ],
 limits:['No production inventory was read by this preparation; prior round3 deployment status is historical, not current proof.','This preparation does not mutate Railway, Cloudflare, PostgreSQL production or customer/restaurant data.','Payment configuration/UI is distinct from real PSP/card/3DS approval. Physical QR scan, authenticated salon/waiter notification and live Club save require root browser proof.','Design billing reactivation remains deferred by the user.'],
 compatibility:'Nullable additive BranchSettings JSONB presentation and validated object CHECK. Keep migration010000 on rollback; do not erase data or rotate credentials.'
};
writeFileSync(new URL('./release-blueprint-round4.json',import.meta.url),JSON.stringify(blueprint,null,2)+'\n');
const text=`# Round4 — plano preparado localmente\n\nNenhuma leitura externa ou alteração de produção foi feita nesta preparação. O SHA final ainda será registrado pelo responsável. A origem de revisão é \`${freeze.BASE}\`.\n\nSchema atual: **293** migrations, head \`${source.migrationHead}\`, fingerprint \`${source.schemaFingerprint}\`, checksum SQL \`${strict.CHECKSUM}\`. Freeze: ${blueprint.sourceFreeze.status}.\n\n${blueprint.rollout.map((line,index)=>`${index+1}. ${line}`).join('\n\n')}\n\n${blueprint.limits.map(line=>`- ${line}`).join('\n')}\n`;
writeFileSync(new URL('./release-blueprint-round4.md',import.meta.url),text);
console.log(JSON.stringify({status:'LOCAL_BLUEPRINT_PREPARED',network:0,productionMutations:0,schema:source,sourceFreeze:blueprint.sourceFreeze.status}));
