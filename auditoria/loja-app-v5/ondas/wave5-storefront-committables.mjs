/** Exact audit staging list. Run only after the strict final gallery is generated. */
import { readFile, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const base = new URL('./', import.meta.url);
const read = async name => JSON.parse(await readFile(new URL(name, base), 'utf8'));
const manifest = await read('wave5-gallery-manifest.json');
if (manifest.totalStates !== 25 || manifest.themePairs !== 25) throw Error('Incomplete final gallery');
const same = value => value?.sourceHash === manifest.artifact.sourceHash && value?.artifactHash === manifest.artifact.artifactHash && value?.commit === manifest.artifact.commit;
for (const kind of ['functional','linux-browser','recovery','card']) {
  const before=await read(`wave5-${kind}-artifact-before.json`),after=await read(`wave5-${kind}-artifact-after.json`);
  if(!same(before.receipt)||!same(after.receipt)||before.htmlSha256!==manifest.artifact.htmlSha256||after.htmlSha256!==manifest.artifact.htmlSha256)throw Error('Stale final identity:'+kind);
}
for (const phase of ['before','after']) {
  const live = await read(`wave5-recovery-live-${phase}.json`);
  if(!same(live.receipt)||live.htmlSha256!==manifest.artifact.htmlSha256)throw Error('Stale canonical recovery live input:'+phase);
}
for(const profile of ['default','conditional'])if((await read(`wave5-menu-browser-linux-${profile}.json`)).status!=='passed')throw Error('Canonical profile not passed:'+profile);
const recovery=await read('wave5-menu-payment-recovery-windows.json');
if(recovery.status!=='PASS'||recovery.cases?.length!==3||recovery.cases.some(row=>row.status!=='PASS')||recovery.error)throw Error('Recovery not passed');
const functional=await read('wave5-functional-run.json');if(functional.probes.length!==5||functional.probes.some(row=>row.exitCode!==0))throw Error('Functional runner incomplete');
const card=await read('wave5-card-reflow-built-final.json');if(card.results.length!==8||card.results.some(row=>row.status!=='passed')||!same(card.receipt)||card.cleanupErrors?.length)throw Error('Card reflow incomplete');
const aliases=await read('wave5-final-report-aliases-6ed5a6f8.json');
if(!same(aliases.artifact)||aliases.artifact.htmlSha256!==manifest.artifact.htmlSha256)throw Error('Stale final report aliases');
for(const row of aliases.aliases){
  const canonicalBytes=await readFile(new URL(row.canonical,base)),versionedBytes=await readFile(new URL(row.versioned,base));
  if(createHash('sha256').update(canonicalBytes).digest('hex')!==row.sha256||createHash('sha256').update(versionedBytes).digest('hex')!==row.sha256)throw Error('Changed report alias:'+row.versioned);
}
const inputReports=['wave2-S1-captures','wave2-S2-probe','wave2-S3a-probe','wave2-S5-probe','wave2-captcha-App-isolated-policy-probe','wave2-S3a-3ds-probe','wave3-final-order-app-probe','wave2-table-tracking-browser-probe'];
const tools=['wave2-S2-probe.mjs','wave2-S3a-probe.mjs','wave2-S5-probe.mjs','wave2-captcha-App-browser-probe.mjs','wave2-S3a-3ds-probe.mjs','probe-source-artifact.mjs','wave5-gallery-manifest.mjs','wave5-release-evidence-index.mjs','wave5-preserve-final-report-aliases.mjs','wave5-storefront-committables.mjs','wave5-artifact-identity.mjs','wave5-run-canonical.ps1','wave5-run-functional.ps1','wave5-run-recovery.ps1','wave5-run-card-reflow.ps1','wave5-linux-browser.Dockerfile'];
const reports=[...inputReports.map(name=>name+'.json'),'wave5-gallery-manifest.json','wave5-storefront-browser-review.json','wave5-functional-run.json','wave5-menu-browser-linux-run.json','wave5-menu-browser-linux-default.json','wave5-menu-browser-linux-conditional.json','wave5-menu-payment-recovery-windows.json','wave5-recovery-environment.json','wave5-recovery-live-before.json','wave5-recovery-live-after.json','wave5-card-reflow-built-final.json','wave5-checkout-buttons-source.json',...['functional','linux-browser','recovery','card'].flatMap(kind=>[`wave5-${kind}-artifact-before.json`,`wave5-${kind}-artifact-after.json`])];
const handoffs=['wave2-S2-handoff.md','wave2-S3a-handoff.md','wave2-S5-independent-review.md','wave2-captcha-independent-review.md','wave5-checkout-reflow-review.md'];
const photographs=[...new Set([...manifest.screens.flatMap(screen=>Object.values(screen.files)),'evidence/S3a-checkout-buttons-directed-payment-confirmed-dark.png','evidence/S3a-checkout-buttons-directed-review-awaiting-consent-dark.png'])];
const historical=['wave5-S3a-text200-frame-negative-eaf-with-image.json','evidence/S3a-checkout-steps-text200-built-dist-frame-failure.png'];
const files=[...new Set([...tools,...reports,...handoffs,...photographs,...historical,'wave5-final-report-aliases-6ed5a6f8.json',...aliases.aliases.map(row=>row.versioned)])].sort();
const hashes={};
for(const file of files){await access(new URL(file,base));hashes['auditoria/loja-app-v5/ondas/'+file]=createHash('sha256').update(await readFile(new URL(file,base))).digest('hex');}
const releaseFiles=['restaurant-os/docs/releases/evidence/loja-app-v5-screens/README.md','restaurant-os/docs/releases/evidence/loja-app-v5-screens/manifest.json'];
const releaseManifest=JSON.parse(await readFile(new URL('../../../'+releaseFiles[1],base),'utf8'));
if(!same(releaseManifest.artifact)||releaseManifest.artifact.htmlSha256!==manifest.artifact.htmlSha256||releaseManifest.totalStates!==25||releaseManifest.themePairs!==25)throw Error('Stale DoD20 release index');
for(const file of releaseFiles)hashes[file]=createHash('sha256').update(await readFile(new URL('../../../'+file,base))).digest('hex');
const result={schema:1,scope:'This storefront front only; root/backend/admin own additional audit files.',artifact:manifest.artifact,files:[...files.map(file=>'auditoria/loja-app-v5/ondas/'+file),...releaseFiles],sha256:hashes,photographs:photographs.length,excluded:'Build distributions, raw logs, stale reports, unused photographs and unrelated local work are excluded.',historicalNegative:{commit:'eaf0e0deb267506a817d49b901ea0363f2e00d60',files:historical,purpose:'Persistent number height0 at text200 before the product reflow; separate from the final gallery.'}};
await writeFile(new URL('wave5-storefront-committables.json',base),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({files:result.files.length,photographs:photographs.length,artifact:manifest.artifact},null,2));
