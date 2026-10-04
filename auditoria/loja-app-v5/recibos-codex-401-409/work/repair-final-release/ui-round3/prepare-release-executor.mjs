import { readFileSync, writeFileSync } from 'node:fs';
import { SERVICES, REPO, EXPECTED_HEAD, EXPECTED_SQL } from './read-release-round3.mjs';

const here = new URL('./', import.meta.url);
const previous = new URL('../', import.meta.url);
const copies = [
  ['wave5-frontend-rollout.cjs', 'round3-frontend-rollout.cjs'],
  ['wave5-frontend-rollout.test.cjs', 'round3-frontend-rollout.test.cjs'],
  ['wave5-schema-postdeploy-readonly.cjs', 'round3-schema-postdeploy-readonly.cjs'],
  ['wave5-schema-postdeploy-readonly.test.cjs', 'round3-schema-postdeploy-readonly.test.cjs'],
];
for (const [from, to] of copies) {
  let text = readFileSync(new URL(from, previous), 'utf8');
  text = text.replaceAll('wave5-frontend', 'round3-frontend').replaceAll('wave5-schema', 'round3-schema');
  if (to === 'round3-frontend-rollout.cjs') text = text.replace('module.exports={execute,inventory,PROJECT,ENVIRONMENT,TARGETS,API_ID};', 'module.exports={execute,inventory,PROJECT,ENVIRONMENT,TARGETS,API_ID,dependencies};');
  if (to === 'round3-schema-postdeploy-readonly.cjs') {
    text = text.replace('EXPECTED_COUNT>=291', 'EXPECTED_COUNT===292');
    text = text.replace("accept:'application/json',authorization:'Bearer '+token,'cache-control'", "accept:'application/json',...(token?{authorization:'Bearer '+token}:{}),'cache-control'");
    text = text.replace("write:value=>fs.writeFileSync(path.join(__dirname,'round3-schema-postdeploy-readonly.json'),JSON.stringify(value,null,2))", "write:value=>{const serialized=JSON.stringify(value,null,2)+'\\n';fs.writeFileSync(path.join(__dirname,'round3-schema-'+value.status+'-'+(value.finishedAt??new Date().toISOString()).replace(/[:.]/g,'-')+'.json'),serialized,{flag:'wx'});fs.writeFileSync(path.join(__dirname,'round3-schema-postdeploy-readonly.json'),serialized);}");
  }
  writeFileSync(new URL(to, here), text);
}
const contract = JSON.parse(readFileSync(new URL('wave5-schema-contract.json', previous), 'utf8'));
contract.expectedMigrationDirectoryCount = 292;
contract.migrationHead = EXPECTED_HEAD;
contract.requiredMigrations.push({ name: EXPECTED_HEAD, checksum: EXPECTED_SQL });
writeFileSync(new URL('round3-schema-contract.json', here), `${JSON.stringify(contract, null, 2)}\n`);
const snapshot = JSON.parse(readFileSync(new URL('security-final4/snapshot.json', here), 'utf8'));
const coverage = JSON.parse(readFileSync(new URL('security-final4/freshness-and-coverage.json', here), 'utf8'));
function match(path, pattern) {
  const normalized = pattern.replace(/^\/+/, '');
  return normalized.endsWith('/**') ? path.startsWith(normalized.slice(0, -2)) : path === normalized;
}
const watchMatrix = {
  preparedAt: new Date().toISOString(), mutations: 0, snapshot: coverage.snapshot, snapshotCount: snapshot.count,
  markerAdded: false, markerPresentInSnapshot: snapshot.entries.some((entry) => entry.path === 'restaurant-os/deploy/railway/RELEASE_TRIGGER.md'),
  services: SERVICES.map((service) => {
    const manifest = JSON.parse(readFileSync(`${REPO}/deploy/railway/${service.manifest}/railway.json`, 'utf8'));
    const matches = snapshot.entries.filter((entry) => manifest.build.watchPatterns.some((pattern) => match(entry.path, pattern))).map((entry) => entry.path);
    return { role: service.role, service: service.name, matches, matchedCount: matches.length, autoDeployExpectedFromChangedPaths: matches.length > 0 };
  }),
};
watchMatrix.allSevenMatched = watchMatrix.services.every((s) => s.autoDeployExpectedFromChangedPaths);
writeFileSync(new URL('round3-watch-patterns.json', here), `${JSON.stringify(watchMatrix, null, 2)}\n`);
console.log(JSON.stringify({ filesPrepared: copies.map(([, to]) => to), schemaCount: contract.expectedMigrationDirectoryCount, schemaHead: contract.migrationHead, watchMatrix: { snapshot: watchMatrix.snapshot, count: snapshot.count, markerPresent: watchMatrix.markerPresentInSnapshot, allSevenMatched: watchMatrix.allSevenMatched, services: watchMatrix.services.map((s) => ({ role: s.role, matchedCount: s.matchedCount })) }, mutations: 0 }, null, 2));
