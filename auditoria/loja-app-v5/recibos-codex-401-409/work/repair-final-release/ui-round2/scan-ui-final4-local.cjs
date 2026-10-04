'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync, spawnSync} = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const out = path.join(__dirname, 'security-final4');
const source = path.join(out, 'source');
const fixtures = path.join(out, 'fixtures');
const tools = path.resolve(__dirname, '../security-tools');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const git = (...args) => execFileSync('git', args, {cwd:repo,maxBuffer:24*1024*1024});
const list = b => b.toString('utf8').split('\0').filter(Boolean);
const linux = p => '/mnt/' + p[0].toLowerCase() + p.slice(2).replaceAll('\\','/');
const write = (name,data) => fs.writeFileSync(path.join(out,name),JSON.stringify(data,null,2)+'\n');
function names() {
  const tracked = list(git('diff','HEAD','--name-only','--diff-filter=ACMR','-z'));
  const added = list(git('ls-files','--others','--exclude-standard','-z','--','restaurant-os/apps/menu/src'));
  const allowedNew = new Set(['restaurant-os/apps/menu/src/components/AccountClubInvitation.tsx','restaurant-os/apps/menu/src/home-presentation.behavior.test.ts']);
  if (added.some(p=>!allowedNew.has(p))) throw Error('Unreviewed new source path');
  const result = [...new Set([...tracked,...added])].sort();
  if (!result.length || result.some(p=>!/^restaurant-os\/apps\/menu\/src\/.+\.(?:ts|tsx|css)$/.test(p))) throw Error('Diff outside reviewed UI source scope');
  if (list(git('diff','HEAD','--name-only','--diff-filter=D','-z')).length) throw Error('Deletion needs separate review');
  return result;
}
function snapshot() {
  if(fs.existsSync(path.join(out,'snapshot.json'))) throw Error('Snapshot already exists; never overwrite');
  fs.mkdirSync(source,{recursive:true});fs.mkdirSync(fixtures,{recursive:true});
  const entries = names().map(name=>{
    const target=path.resolve(source,name);
    if(!target.startsWith(path.resolve(source)+path.sep))throw Error('Escaped snapshot');
    const bytes=fs.readFileSync(path.join(repo,name));
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
    return {path:name,bytes:bytes.length,sha256:sha(bytes)};
  });
  const rules=fs.readFileSync(path.join(repo,'.github/security/semgrep.yml'));
  fs.writeFileSync(path.join(out,'semgrep.yml'),rules);
  const workflow=fs.readFileSync(path.join(repo,'.github/workflows/security.yml'),'utf8').replaceAll('\r\n','\n');
  for(const kind of ['positive','negative']){
    const prefix=`cat >"$FIXTURE_ROOT/${kind}.tsx" <<'EOF'\n`;
    const start=workflow.indexOf(prefix)+prefix.length,end=workflow.indexOf('\n          EOF',start);
    if(start<prefix.length||end<0)throw Error('Missing canonical Semgrep canary');
    fs.writeFileSync(path.join(fixtures,kind+'.tsx'),workflow.slice(start,end).replace(/^          /gm,''));
  }
  // Random, never issued by a provider; used only to prove offline detection.
  const fake='ghp_'+crypto.randomBytes(18).toString('hex');
  fs.writeFileSync(path.join(fixtures,'secret-positive.txt'),'SYNTHETIC_CANARY_ONLY\ngithub_token='+fake+'\n');
  fs.writeFileSync(path.join(fixtures,'secret-negative.txt'),'PUBLIC_STORE_NAME=Design\nPAYMENT_PROVIDER=mercadopago\n');
  const provenance=JSON.parse(fs.readFileSync(path.join(tools,'provenance.json'),'utf8'));
  const archive=path.join(tools,'trufflehog_3.95.2_linux_amd64.tar.gz');
  if(sha(fs.readFileSync(archive))!==provenance.sha256)throw Error('Archive provenance drift');
  const archivedBinary=execFileSync('tar',['-xOf',archive,'trufflehog'],{maxBuffer:64*1024*1024});
  const binary=fs.readFileSync(path.join(tools,'trufflehog'));
  if(sha(archivedBinary)!==sha(binary))throw Error('Scanner binary differs from verified archive');
  const receipt={createdAt:new Date().toISOString(),head:git('rev-parse','HEAD').toString().trim(),branch:git('branch','--show-current').toString().trim(),scope:'Exact working-tree bytes of tracked UI diff plus two reviewed new UI sources; no index mutation; no historical artifacts or history',count:entries.length,entries,rulesSha256:sha(rules),workflowSha256:sha(workflow),indexSha256:sha(git('ls-files','--stage','-z')),contentSetSha256:sha(entries.map(e=>e.path+'\0'+e.sha256+'\n').join('')),trufflehogArchiveSha256:provenance.sha256,trufflehogBinarySha256:sha(binary)};
  write('snapshot.json',receipt);console.log(JSON.stringify({count:entries.length,snapshot:receipt.contentSetSha256}));
}
function isolated(executable,args,timeout=240000){
 return spawnSync('wsl.exe',['-d','Ubuntu','--exec','unshare','--user','--map-root-user','--net','env','SEMGREP_SEND_METRICS=off','SEMGREP_ENABLE_VERSION_CHECK=0','SEMGREP_APP_TOKEN=',executable,...args],{windowsHide:true,encoding:'utf8',timeout,maxBuffer:32*1024*1024});
}
function semgrep(){
 const cases=[];
 for(const kind of ['positive','negative','source']){
  const target=kind==='source'?source:path.join(fixtures,kind+'.tsx');
  const run=isolated('/home/luiz/.cache/mawall-audit-semgrep-20260921/bin/semgrep',['scan','--config',linux(path.join(out,'semgrep.yml')),'--strict','--metrics=off','--disable-version-check','--error','--json','--jobs','1',linux(target)]);
  let report;try{report=JSON.parse(run.stdout||'{}')}catch{throw Error('Invalid scanner JSON; output redacted')}
  const findings=(report.results??[]).map(f=>({rule:f.check_id,file:f.path,line:f.start?.line,severity:f.extra?.severity}));
  const rules=[...new Set(findings.map(f=>f.rule))];
  const errors=(report.errors??[]).map(e=>({type:e.type,level:e.level,file:e.path,code:e.code}));
  cases.push({kind,exit:run.status,error:run.error?.code??null,scannedPaths:report.paths?.scanned??[],findings,errors,matchedRuleCount:rules.length,passed:!run.error&&!errors.length&&(kind==='positive'?run.status===1&&rules.length===6:run.status===0&&!findings.length),stderrBytes:Buffer.byteLength(run.stderr??''),stderrSha256:sha(run.stderr??'')});
 }
 const result={at:new Date().toISOString(),version:'1.162.0',network:'isolated user+network namespace, metrics/version check off, local rules only',cases};write('semgrep-sanitized.json',result);console.log(JSON.stringify(cases.map(c=>({kind:c.kind,files:c.scannedPaths.length,findings:c.findings.length,errors:c.errors.length,passed:c.passed}))));if(cases.some(c=>!c.passed))process.exitCode=1;
}
function secrets(){
 const cases=[];
 for(const kind of ['positive','negative','source']){
  const target=kind==='source'?source:path.join(fixtures,'secret-'+kind+'.txt');
  const run=isolated(linux(path.join(tools,'trufflehog')),['filesystem','--json','--no-verification','--no-update','--fail','--fail-on-scan-errors','--concurrency','1',linux(target)]);
  const findings=(run.stdout??'').split(/\r?\n/).filter(Boolean).map(line=>{let f;try{f=JSON.parse(line)}catch{throw Error('Invalid secret JSON; output redacted')}const m=f.SourceMetadata?.Data?.Filesystem??{};return {detector:f.DetectorName,verified:f.Verified,file:m.file,line:m.line,secretSha256:sha(String(f.Raw??'')+'\0'+String(f.RawV2??''))};});
  const events=(run.stderr??'').split(/\r?\n/).filter(Boolean).flatMap(line=>{try{const e=JSON.parse(line);return [{level:e.level,msg:e.msg,chunks:e.chunks,bytes:e.bytes,verified_secrets:e.verified_secrets,unverified_secrets:e.unverified_secrets}]}catch{return []}});
  const errors=events.filter(e=>e.level==='error');
  cases.push({kind,exit:run.status,error:run.error?.code??null,findings,events,passed:!run.error&&!errors.length&&(kind==='positive'?run.status===183&&findings.some(f=>f.detector==='Github'):run.status===0&&!findings.length),stderrBytes:Buffer.byteLength(run.stderr??''),stderrSha256:sha(run.stderr??'')});
 }
 const result={at:new Date().toISOString(),version:'3.95.2',network:'isolated user+network namespace; no external verification or update',cases};write('secrets-sanitized.json',result);console.log(JSON.stringify(cases.map(c=>({kind:c.kind,findings:c.findings.length,exit:c.exit,passed:c.passed}))));if(cases.some(c=>!c.passed))process.exitCode=1;
}
function verify(){
 const receipt=JSON.parse(fs.readFileSync(path.join(out,'snapshot.json'),'utf8'));
 const current=names(),prior=receipt.entries.map(e=>e.path);
 const changed=receipt.entries.filter(e=>!fs.existsSync(path.join(repo,e.path))||sha(fs.readFileSync(path.join(repo,e.path)))!==e.sha256).map(e=>e.path);
 const snapshotStable=receipt.entries.every(e=>sha(fs.readFileSync(path.join(source,e.path)))===e.sha256);
 const indexUnchanged=sha(git('ls-files','--stage','-z'))===receipt.indexSha256;
 const pathSetStable=JSON.stringify(current)===JSON.stringify(prior);
 const rulesUnchanged=sha(fs.readFileSync(path.join(repo,'.github/security/semgrep.yml')))===receipt.rulesSha256;
 const s=JSON.parse(fs.readFileSync(path.join(out,'semgrep-sanitized.json'),'utf8'));
 const covered=new Set(s.cases.filter(c=>c.kind==='source').flatMap(c=>c.scannedPaths).map(p=>p.split('/source/')[1]));
 const expected=receipt.entries.filter(e=>/\.(?:ts|tsx)$/.test(e.path)).map(e=>e.path),missing=expected.filter(p=>!covered.has(p));
 const secrets=JSON.parse(fs.readFileSync(path.join(out,'secrets-sanitized.json'),'utf8'));
 const result={checkedAt:new Date().toISOString(),snapshot:receipt.contentSetSha256,changed,snapshotStable,indexUnchanged,pathSetStable,rulesUnchanged,semgrepCoverage:{expected:expected.length,covered:expected.filter(p=>covered.has(p)).length,missing,cssFilesNotSemgrepLanguage:receipt.entries.filter(e=>e.path.endsWith('.css')).length},allSemgrepCasesPass:s.cases.every(c=>c.passed),allSecretCasesPass:secrets.cases.every(c=>c.passed)};
 result.passed=!changed.length&&snapshotStable&&indexUnchanged&&pathSetStable&&rulesUnchanged&&!missing.length&&result.allSemgrepCasesPass&&result.allSecretCasesPass;
 write('freshness-and-coverage.json',result);console.log(JSON.stringify(result,null,2));if(!result.passed)process.exitCode=1;
}
const mode=process.argv[2];if(mode==='snapshot')snapshot();else if(mode==='semgrep')semgrep();else if(mode==='secrets')secrets();else if(mode==='verify')verify();else throw Error('Expected snapshot/semgrep/secrets/verify');




