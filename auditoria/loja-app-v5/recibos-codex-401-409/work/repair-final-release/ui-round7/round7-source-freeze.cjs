'use strict';
// Local filesystem/Git reads only; this module never contacts a remote or changes the index.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process'),run=require('node:util').promisify(execFile);
const {pathToFileURL}=require('node:url');
const REPO='C:/Users/Luiz/Documents/GitHub/MaWall';
const BASE='93a5a9d9cc9546ce701c4a2286290c59fffc3968';
const FILE=path.join(__dirname,'round7-source-freeze.json');
const SCHEMA=require('./round7-schema-contract.json');
const SERVICES=['api','worker','worker-outbound','worker-analytics','kafka-consumer','menu','web'];
const INPUTS=[...SERVICES.map(role=>`restaurant-os/deploy/railway/${role}/railway.json`),
 'restaurant-os/railway.json','restaurant-os/services/external-watchdog/wrangler.jsonc',
 'restaurant-os/services/external-watchdog/scripts/release-roster.mjs'];
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const guard=(value,code)=>{if(!value)throw Error(code);};
const SHA=/^[a-f0-9]{40}$/;
function validPath(value){return typeof value==='string'&&value.length<500&&/^(restaurant-os\/|auditoria\/)/.test(value)&&!value.includes('\\')&&!value.split('/').some(part=>!part||part==='.'||part==='..'||part.startsWith('.env'))&&!/[\u0000-\u001f]/.test(value);}
function explicitPaths(manifest){
 guard(manifest?.baseSha===BASE&&Array.isArray(manifest.expectedPaths)&&manifest.expectedPaths.length>0&&manifest.expectedPaths.every(validPath),'ROOT_FINAL_EXPLICIT_SOURCE_SCOPE_REQUIRED');
 guard(new Set(manifest.expectedPaths).size===manifest.expectedPaths.length,'EXPLICIT_SOURCE_DUPLICATE');
 guard(Array.isArray(manifest.newFiles)&&manifest.newFiles.every(validPath)&&new Set(manifest.newFiles).size===manifest.newFiles.length&&manifest.newFiles.every(name=>manifest.expectedPaths.includes(name)),'EXPLICIT_NEW_SOURCE_SCOPE_REQUIRED');
 return [...manifest.expectedPaths].sort();
}
function bindExplicitPaths(expected,actual){guard(JSON.stringify([...expected].sort())===JSON.stringify([...actual].sort()),'SOURCE_DIFF_OUTSIDE_EXPLICIT_REVIEW_SCOPE');}
function frozenDigest(value){return hash(JSON.stringify({baseSha:value.baseSha,entries:value.entries,dependencyInputs:value.dependencyInputs,schema:value.schema,watchPatterns:value.watchPatterns}));}
const nativeGit=async args=>(await run('git',args,{cwd:REPO,windowsHide:true,timeout:15000,maxBuffer:8*1024*1024,encoding:'utf8'})).stdout;
function bytes(repo,relative){
 guard(validPath(relative),'SOURCE_PATH_INVALID');
 const filename=path.resolve(repo,relative), root=path.resolve(repo)+path.sep;
 guard(filename.startsWith(root),'SOURCE_PATH_ESCAPES_REPO');
 guard(fs.realpathSync(filename).startsWith(fs.realpathSync(repo)+path.sep),'SOURCE_PATH_ESCAPES_REPO');
 const stat=fs.lstatSync(filename);
 guard(stat.isFile()&&!stat.isSymbolicLink(),'SOURCE_REGULAR_FILE_REQUIRED');
 return fs.readFileSync(filename);
}
async function entry(relative,git,repo){const value=bytes(repo,relative);const gitBlob=(await git(['hash-object','--path='+relative,relative])).trim();guard(SHA.test(gitBlob),'SOURCE_BLOB_INVALID');return {path:relative,bytes:value.length,sha256:hash(value),gitBlob};}
function matches(relative,pattern){const normalized=pattern.replace(/^\/+/,'');return normalized.endsWith('/**')?relative.startsWith(normalized.slice(0,-2)):relative===normalized;}
function checkSchema(value){guard(value?.migrationCount===293&&value.migrationHead===SCHEMA.migrationHead&&/^sha256:[a-f0-9]{16}$/.test(value.schemaFingerprint),'STRICT293_SOURCE_REQUIRED');}
function validate(value){
 guard(value?.version===1&&value.round===7&&value.baseSha===BASE,'ROUND7_SOURCE_FREEZE_REQUIRED');
 guard(Array.isArray(value.entries)&&value.entries.length>0&&value.count===value.entries.length,'SOURCE_FREEZE_SCOPE_INVALID');
 guard(new Set(value.entries.map(row=>row.path)).size===value.entries.length,'SOURCE_FREEZE_DUPLICATE_PATH');
 for(const row of [...value.entries,...(value.dependencyInputs??[])])guard(validPath(row.path)&&Number.isSafeInteger(row.bytes)&&row.bytes>=0&&/^[a-f0-9]{64}$/.test(row.sha256)&&SHA.test(row.gitBlob),'SOURCE_FREEZE_ENTRY_INVALID');
 guard(Array.isArray(value.dependencyInputs)&&JSON.stringify(value.dependencyInputs.map(row=>row.path).sort())===JSON.stringify([...INPUTS].sort()),'SOURCE_FREEZE_INPUTS_MISSING');
 guard(value.watchPatterns?.services?.length===7&&JSON.stringify(value.watchPatterns.services.map(row=>row.role).sort())===JSON.stringify([...SERVICES].sort())&&value.watchPatterns.services.every(row=>row.matchedCount>0&&row.autoDeployExpectedFromChangedPaths===true),'ALL_SEVEN_WATCH_PATTERNS_REQUIRED');
 checkSchema(value.schema);
 guard(frozenDigest(value)===value.snapshotDigest,'SOURCE_FREEZE_DIGEST_MISMATCH');
 return value;
}
async function freeze(manifest,options={}){
 const git=options.git??nativeGit,repo=options.repo??REPO,filename=options.file??FILE;
 guard(!fs.existsSync(filename),'SOURCE_FREEZE_ALREADY_EXISTS_DO_NOT_OVERWRITE');
 const expectedPaths=explicitPaths(manifest);
 guard((await git(['rev-parse','HEAD'])).trim()===BASE,'REVIEW_BASE_HEAD_CHANGED');
 const tracked=(await git(['diff','--name-only',BASE,'--'])).split(/\r?\n/).filter(Boolean);
 guard(tracked.every(validPath),'TRACKED_DIFF_OUTSIDE_REVIEW_SCOPE');
 const untracked=(await git(['ls-files','--others','--exclude-standard'])).split(/\r?\n/).filter(Boolean);
 guard(manifest.newFiles.every(name=>untracked.includes(name)),'EXPLICIT_NEW_SOURCE_NOT_UNTRACKED');
 const names=[...new Set([...tracked,...manifest.newFiles])].sort();
 bindExplicitPaths(expectedPaths,names);
 const entries=[];for(const name of names)entries.push(await entry(name,git,repo));
 const dependencyInputs=[];for(const name of [...INPUTS].sort())dependencyInputs.push(await entry(name,git,repo));
 const watchPatterns={markerAdded:entries.some(row=>row.path==='restaurant-os/deploy/railway/RELEASE_TRIGGER.md'),services:SERVICES.map(role=>{
  const config=JSON.parse(bytes(repo,`restaurant-os/deploy/railway/${role}/railway.json`).toString('utf8'));
  guard(Array.isArray(config.build?.watchPatterns),'WATCH_PATTERN_CONTRACT_MISSING');
  const found=entries.filter(row=>config.build.watchPatterns.some(pattern=>matches(row.path,pattern))).map(row=>row.path);
  return {role,matches:found,matchedCount:found.length,autoDeployExpectedFromChangedPaths:found.length>0};
 })};
 const module=await import(pathToFileURL(path.join(repo,'restaurant-os/scripts/lib/schema-identity.mjs')).href);
 const schema=module.schemaIdentity(path.join(repo,'restaurant-os/services/api/prisma/migrations'));
 const value={version:1,round:7,createdAt:new Date().toISOString(),baseSha:BASE,count:entries.length,entries,dependencyInputs,schema,watchPatterns};
 value.snapshotDigest=frozenDigest(value);validate(value);
 fs.writeFileSync(filename,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 return {status:'FROZEN_LOCAL_NO_INDEX_MUTATION',network:0,mutations:0,count:value.count,snapshotDigest:value.snapshotDigest,schema:value.schema,allSevenMatched:true};
}
async function verify(target,options={}){
 const git=options.git??nativeGit,repo=options.repo??REPO;
 guard(SHA.test(target??''),'EXACT_SHA_REQUIRED');
 const value=validate(options.snapshot??JSON.parse(fs.readFileSync(options.file??FILE,'utf8')));
 const changed=(await git(['diff','--name-only',value.baseSha,target,'--'])).split(/\r?\n/).filter(Boolean).sort();
 guard(JSON.stringify(changed)===JSON.stringify(value.entries.map(row=>row.path).sort()),'MERGED_SOURCE_SCOPE_CHANGED');
 for(const expected of [...value.entries,...value.dependencyInputs]){
  const current=await (options.readEntry??entry)(expected.path,git,repo);
  guard(current.sha256===expected.sha256&&current.bytes===expected.bytes&&current.gitBlob===expected.gitBlob,'FROZEN_SOURCE_BYTES_CHANGED');
  guard((await git(['rev-parse',`${target}:${expected.path}`])).trim()===expected.gitBlob,'TARGET_SOURCE_BLOB_CHANGED');
 }
 return {count:value.count,snapshotDigest:value.snapshotDigest,schema:value.schema};
}
async function verifyWorking(options={}){
 const git=options.git??nativeGit,repo=options.repo??REPO;
 const value=validate(options.snapshot??JSON.parse(fs.readFileSync(options.file??FILE,'utf8')));
 const tracked=(await git(['diff','--name-only',value.baseSha,'--'])).split(/\r?\n/).filter(Boolean);
 const untracked=(await git(['ls-files','--others','--exclude-standard'])).split(/\r?\n/).filter(Boolean);
 const names=[...new Set([...tracked,...value.entries.filter(row=>untracked.includes(row.path)).map(row=>row.path)])].sort();
 guard(JSON.stringify(names)===JSON.stringify(value.entries.map(row=>row.path).sort()),'CURRENT_SOURCE_SCOPE_CHANGED');
 for(const expected of [...value.entries,...value.dependencyInputs]){
  const current=await (options.readEntry??entry)(expected.path,git,repo);
  guard(current.sha256===expected.sha256&&current.bytes===expected.bytes&&current.gitBlob===expected.gitBlob,'FROZEN_SOURCE_BYTES_CHANGED');
 }
 return {count:value.count,snapshotDigest:value.snapshotDigest,schema:value.schema};
}
function summary(){try{const value=validate(JSON.parse(fs.readFileSync(FILE,'utf8')));return {status:'FROZEN',count:value.count,snapshotDigest:value.snapshotDigest,schema:value.schema,allSevenMatched:true};}catch{return {status:'PENDING_FINAL_SOURCE_FREEZE',count:null,allSevenMatched:false};}}
module.exports={freeze,verify,verifyWorking,validate,summary,validPath,explicitPaths,bindExplicitPaths,frozenDigest,BASE,INPUTS,SERVICES,FILE};
if(require.main===module){const command=process.argv[2]??'dry-plan';Promise.resolve().then(async()=>{
 if(command==='dry-plan'&&process.argv.length<=3)return {status:'DRY_PLAN_NO_NETWORK',sourceFreeze:summary(),network:0,mutations:0};
 guard(command==='freeze'&&process.argv.length===4,'INVALID_ARGS');
 return freeze(JSON.parse(fs.readFileSync(process.argv[3],'utf8')));
}).then(value=>console.log(JSON.stringify(value))).catch(error=>{console.error(/^[A-Z0-9_]+$/.test(error.message)?error.message:'SOURCE_FREEZE_LOCAL_FAILURE');process.exitCode=1;});}
