import { readFileSync, writeFileSync, existsSync } from 'node:fs';

// Copies only audited helper source/tests. Historical receipts/baselines stay in round3.
const old = new URL('../ui-round3/', import.meta.url);
const here = new URL('./', import.meta.url);
const files = ['release-executor', 'frontend-rollout', 'schema-postdeploy-readonly', 'watchdog-readonly'];
for (const stem of files) for (const suffix of ['.cjs', '.test.cjs']) {
  const destination = new URL(`round4-${stem}${suffix}`, here);
  if (existsSync(destination)) throw Error('ROUND4_HELPER_ALREADY_EXISTS');
  let source = readFileSync(new URL(`round3-${stem}${suffix}`, old), 'utf8');
  source = source.replaceAll('round3-', 'round4-').replaceAll('ROUND3_', 'ROUND4_')
    .replaceAll('STRICT292', 'STRICT293').replaceAll('strict292', 'strict293')
    .replaceAll('===292', '===293').replaceAll('count:292', 'count:293')
    .replaceAll('Count:292', 'Count:293');
  if (stem === 'release-executor' && suffix === '.cjs') {
    source = source.replace(/const SNAPSHOT=.*\r?\nconst MATRIX=.*\r?\n/, "const freeze=require('./round4-source-freeze.cjs');\n");
    source = source.replace(/function defaultBranchWalletDisabled\(\).*?\r?\n/, '');
    const start = source.indexOf('const source=async target=>');
    const end = source.indexOf('const deps=', start);
    if (start < 0 || end < 0) throw Error('SOURCE_HELPER_SHAPE_CHANGED');
    source = source.slice(0, start) + `const source=async target=>{
 guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');
 const git=args=>native('git',args,REPO);
 guard((await git(['rev-parse','origin/main'])).trim()===target,'LOCAL_MAIN_CHANGED');
 await freeze.verify(target,{git,repo:REPO});
 guard((await git(['ls-remote','origin','refs/heads/main'])).trim().split(/\\s+/)[0]===target,'REMOTE_MAIN_CHANGED');
 guard((await git(['diff','--name-only',target,'--','restaurant-os'])).trim()==='','LOCAL_PRODUCT_SOURCE_DIRTY');
 const config=fs.readFileSync(path.join(WORKER,'wrangler.jsonc'),'utf8');
 guard(/"name"\\s*:\\s*"mawall-external-watchdog"/.test(config)&&/"keep_vars"\\s*:\\s*true/.test(config)&&/"WATCHDOG_ENVIRONMENT"\\s*:\\s*"production"/.test(config),'WATCHDOG_CONFIG_IDENTITY_MISMATCH');
 const module=await import(pathToFileURL(path.join(WORKER,'scripts/release-roster.mjs')).href);
 const services=module.buildReleaseRoster(target);
 guard(Object.keys(services).length===3&&Object.values(services).every(s=>s===target),'WHOLE_RELEASE_ROSTER_MISMATCH');
 return {services,line:module.releaseRosterLine(target,services)};
};
` + source.slice(end);
    source = source.replace(',walletDefaultDisabled:defaultBranchWalletDisabled', '');
    source = source.replace(/function unchangedSensitiveFlags\(values\).*?\r?\n/, `function unchangedSensitiveFlags(values){
 guard(values.PUBLIC_CUSTOMER_PASSWORD_LOGIN==='true'&&values.CUSTOMER_SAVED_CARDS_ENABLED==='true','PASSWORD_OR_WALLET_CHANGED');
 guard(values.PUBLIC_CUSTOMER_LOGIN==='false'&&values.PUBLIC_TABLE==='true','OTP_OR_TABLE_CHANGED');
 guard(values.CUSTOMER_OTP_CHANNEL!=='sms'&&values.CUSTOMER_OTP_CHANNEL!=='whatsapp','OTP_CHANNEL_CHANGED');
}
async function validateBackendFlags(d,rows){
 const maps=await Promise.all(rows.slice(0,5).map(row=>d.variables(row.id)));
 maps.forEach(unchangedSensitiveFlags);
 return maps[0];
}
`);
    source = source.replace("value.version===1&&value.projectId", "value.version===1&&value.round===4&&value.projectId");
    source = source.replace("const values=await d.variables(API_ID);unchangedSensitiveFlags(values);", "const values=await validateBackendFlags(d,rows);");
    source = source.replace("['dry-plan','read-status','pause-frontends','configure-origin','configure-wallet-global','deploy-backends'", "['dry-plan','read-status','pause-frontends','deploy-backends'");
    source = source.replace(/report\.watchPatterns=\{snapshot:MATRIX.*?\};/, 'report.sourceFreeze=freeze.summary();');
    source = source.replace("'configure-origin','configure-wallet-global (authorized global transition; branch eligibility separate)',", "'root confirms authorized TABLE=true and preserves password/wallet=true OTP=false on all five backends',");
    const configStart = source.indexOf(" if(['configure-origin','configure-wallet-global'].includes(operation))");
    const configEnd = source.indexOf(" guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');await d.source", configStart);
    if (configStart < 0 || configEnd < 0) throw Error('CONFIG_HELPER_SHAPE_CHANGED');
    source = source.slice(0, configStart) + source.slice(configEnd);
    source = source.replace("if(operation==='deploy-backends'){await requirePaused(d);for", "if(operation==='deploy-backends'){await requirePaused(d);await validateBackendFlags(d,rows);for");
    source = source.replace(',defaultBranchWalletDisabled,', ',validateBackendFlags,');
  }
  if (stem === 'frontend-rollout') {
    source = source.replaceAll('value.version===1&&value.projectId', 'value.version===1&&value.round===4&&value.projectId');
    source = source.replaceAll('{version:1,capturedAt:', '{version:1,round:4,capturedAt:');
    // Frontend helper only pauses/restores. Central executor owns strict293 promotion.
    source = source.replace("guard(['read-status','pause-frontends','deploy-frontends','restore-frontends'].includes(operation)", "guard(operation!=='deploy-frontends','CENTRAL_STRICT293_PROMOTION_REQUIRED');\n    guard(['read-status','pause-frontends','restore-frontends'].includes(operation)");
    source = source.replace("JSON.stringify(value,null,2)),", "JSON.stringify(value,null,2),{flag:'wx'}),");
  }
  writeFileSync(destination, source, {flag:'wx'});
}
const contract=JSON.parse(readFileSync(new URL('round3-schema-contract.json', old), 'utf8'));
contract.expectedMigrationDirectoryCount=293;
contract.migrationHead='20261001010000_loyalty_teaser_presentation';
contract.requiredMigrations.push({name:contract.migrationHead,checksum:'f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e'});
writeFileSync(new URL('round4-schema-contract.json',here), JSON.stringify(contract,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:'PREPARED_LOCAL_ONLY',mutations:0,network:0,helpers:8,schemaCount:293,head:contract.migrationHead,sourceFreeze:'PENDING_FINAL_SCOPE'}));
