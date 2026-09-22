import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, open, readFile, writeFile, rm, access } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, dirname, join, delimiter, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const root=join(repo,'restaurant-os');
const require=createRequire(join(root,'services/api/package.json'));
const {S3Client,HeadObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
const {readRestoreConfig}=await import(pathToFileURL(join(root,'services/db-backup/src/config.mjs')));
const {executeRestore}=await import(pathToFileURL(join(root,'services/db-backup/src/core.mjs')));
const {recipientFingerprint}=await import(pathToFileURL(join(root,'services/db-backup/src/manifest.mjs')));
const {createProcessAdapter}=await import(pathToFileURL(join(root,'services/db-backup/src/process-adapter.mjs')));
const {runProcess,childEnvironment,sourceFingerprint}=await import(pathToFileURL(join(root,'scripts/drill-restore-fixture.mjs')));
const evidenceDir=join(root,'docs/releases/evidence');
const previous=JSON.parse(await readFile(join(evidenceDir,'backup-current-manifest-2026-09-22.json'),'utf8'));
const inspected=JSON.parse(await readFile(join(evidenceDir,'backup-current-readonly-summary-2026-09-22.json'),'utf8'));
const pgBin=join(repo,'.tmp/restore-drill-20260922/postgresql-18.6/runtime/pgsql/bin');
const ageBin='C:/Users/Luiz/AppData/Local/Packages/Claude_pzs8sxrjxfjjc/LocalCache/Local/mawall-tools/age/age';
const key='C:/Users/Luiz/Documents/mawall-backup-production.agekey';
const marker=randomUUID().replaceAll('-','');
const summary={schemaVersion:1,scope:'CURRENT_PRODUCTION_BACKUP_RESTORED_ONLY_TO_LOCAL_PG18',startedAt:new Date().toISOString(),sourceAccess:'R2 read only through existing watchdog credentials',projectId:inspected.projectId,manifestKey:previous.manifestKey,manifestSha256:inspected.manifestSha256,status:'STARTED',operations:{GET_MANIFEST:0,GET_CIPHERTEXT:0,HEAD:0,WRITE_R2:0,WRITE_RAILWAY:0,CONNECT_SOURCE_DATABASE:0},privateKeyLocated:true,applicationStarted:false,externalIntegrationsStarted:false,cleanup:{},notProven:['APPLICATION_SMOKE_AFTER_RESTORE','RAILWAY_VOLUME_RECOVERY','FULL_RELEASE_APPROVAL','INDEPENDENT_EXTERNAL_ATTESTATION']};
let client,cluster,port,config;const scratches=[];
const env=childEnvironment();const pathKey=Object.keys(env).find(k=>k.toLowerCase()==='path')??'PATH';env[pathKey]=[pgBin,ageBin,env[pathKey]??''].join(delimiter);process.env.PATH=env[pathKey];
const summaryFile=await open(join(evidenceDir,'restore-current-local-summary-2026-09-22.json'),'wx',0o600);
const reportFile=await open(join(evidenceDir,'restore-current-local-2026-09-22.json'),'wx',0o600);
const run=async(command,args,timeoutMs=30000,extra={})=>{const r=await runProcess(command,args,{env:{...env,...extra},timeoutMs,detachOutputOnExit:command===join(pgBin,'pg_ctl.exe')&&args.includes('start')});if(r.exitCode!==0)throw new Error('LOCAL_TOOL_FAILED');return r.stdout.trim();};
const identity=(await run('whoami.exe',['/user','/fo','csv','/nh'])).match(/S-1-[0-9-]+/)[0];
async function privateDirectory(prefix){const dir=await mkdtemp(join(tmpdir(),prefix));await run('icacls.exe',[dir,'/inheritance:r','/grant:r',`*${identity}:(OI)(CI)F`]);await writeFile(join(dir,'owner'),marker,{flag:'wx',mode:0o600});return dir;}
async function owned(dir,prefix){if(!resolve(dir).startsWith(`${resolve(tmpdir())}${sep}${prefix}`)||await readFile(join(dir,'owner'),'utf8')!==marker)throw new Error('LOCAL_OWNERSHIP_REFUSED');}
async function removeScratch(dir){await owned(dir,'mawall-live-restore-scratch-');await rm(dir,{recursive:true,force:true});}
try {
 summary.toolchain={postgres:await run(join(pgBin,'postgres.exe'),['--version']),pgRestore:await run(join(pgBin,'pg_restore.exe'),['--version']),age:await run(join(ageBin,'age.exe'),['--version'])};
 if(!/PostgreSQL\) 18\./.test(summary.toolchain.postgres))throw new Error('POSTGRES_18_REQUIRED');
 const recipient=await run(join(ageBin,'age-keygen.exe'),['-y',key]);
 if(recipientFingerprint(recipient)!==previous.recipientFingerprint)throw new Error('IDENTITY_FINGERPRINT_MISMATCH');
 summary.identityMatchesManifest=true;
 const fetched=await promisify(execFile)(process.execPath,['C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js','variable','list','--service','db-backup-watchdog','--environment','production','--project',summary.projectId,'--json'],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 const vars=JSON.parse(fetched.stdout);const selected=Object.fromEntries(Object.entries(vars).filter(([name])=>/^(R2_|BACKUP_)/.test(name)));
 // Fresh cluster password is local and ephemeral; no external credential is created.
 const password=randomBytes(32).toString('hex');
 cluster=await privateDirectory('mawall-live-restore-cluster-');summary.clusterDirectory=cluster;
 const pw=join(cluster,'password');await writeFile(pw,password,{flag:'wx',mode:0o600});
 console.log('restore phase: initialize private local PG18');
 await run(join(pgBin,'initdb.exe'),['-D',join(cluster,'data'),'--username=drill','--auth=scram-sha-256',`--pwfile=${pw}`,'--no-locale','--encoding=UTF8']);await rm(pw);
 const listener=createServer();await new Promise((ok,no)=>{listener.once('error',no);listener.listen(0,'127.0.0.1',ok);});port=listener.address().port;await new Promise((ok,no)=>listener.close(e=>e?no(e):ok()));
 await run(join(pgBin,'pg_ctl.exe'),['-D',join(cluster,'data'),'-l',join(cluster,'postgres.log'),'-w','-t','30','-o',`-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0`,'start'],35000);
 const database=`mawall_restore_drill_${marker}`;
 await run(join(pgBin,'createdb.exe'),['-h','127.0.0.1','-p',String(port),'-U','drill',database],30000,{PGPASSWORD:password});
 config=readRestoreConfig({...selected,BACKUP_EXECUTION_MODE:'drill',BACKUP_AGE_IDENTITY_FILE:key,RESTORE_DATABASE_URL:`postgresql://drill:${password}@127.0.0.1:${port}/${database}`,RESTORE_CONFIRM_DATABASE:database,RESTORE_TIMEOUT_SECONDS:'3600'});
 if(config.environment!=='production'||!new URL(config.storage.endpoint).hostname.endsWith('.r2.cloudflarestorage.com'))throw new Error('STORAGE_SCOPE_MISMATCH');
 summary.target={host:'127.0.0.1',port,database,scramAuthentication:true,privateFilesystemAcl:true,logicalReplicationWorkers:0};
 client=new S3Client({region:config.storage.region,endpoint:config.storage.endpoint,credentials:{accessKeyId:config.storage.accessKeyId,secretAccessKey:config.storage.secretAccessKey},forcePathStyle:true,maxAttempts:2});
 const native=createProcessAdapter();
 const adapter={...native,log(event){if(event.event)console.log(`restore event: ${event.event}`);},async createTemporaryDirectory(){const dir=await privateDirectory('mawall-live-restore-scratch-');scratches.push(dir);return dir;},async removeTemporaryDirectory(dir){await removeScratch(dir);},async downloadObject({key:object,path,signal}){const kind=object===previous.manifestKey?'GET_MANIFEST':object===previous.objectKey?'GET_CIPHERTEXT':null;if(!kind||summary.operations[kind])throw new Error('ONLY_SELECTED_BACKUP_ALLOWED');summary.operations[kind]++;console.log(`restore phase: ${kind}`);const response=await client.send(new GetObjectCommand({Bucket:config.storage.bucket,Key:object}),{abortSignal:signal});await pipeline(response.Body,createWriteStream(path,{flags:'wx',mode:0o600}),{signal});if(kind==='GET_MANIFEST'&&await native.sha256File(path)!==inspected.manifestSha256)throw new Error('MANIFEST_CHANGED_SINCE_VERIFY');},async headObject({key:object,signal}){if(object!==previous.objectKey)throw new Error('UNPLANNED_HEAD');summary.operations.HEAD++;const value=await client.send(new HeadObjectCommand({Bucket:config.storage.bucket,Key:object}),{abortSignal:signal});return{size:Number(value.ContentLength),metadata:value.Metadata??{}};}};
 for(const name of ['listObjects','getJson','sendAlert','putFile','putJson','copyObject','deleteObject','pgDump','encryptAge'])adapter[name]=async()=>{throw new Error('FORBIDDEN_OPERATION');};
 for(const name of ['decryptAge','pgRestore','analyze','acquireConsistentSnapshot'])adapter[name]=async(...args)=>{console.log(`restore phase: ${name}`);return native[name](...args);};
 const report=await executeRestore({config,adapter,manifestKey:previous.manifestKey});
 if(report.status!=='VERIFIED'||!report.financialFingerprintMatch||!report.sentinelsMatch||!report.migrationsMatch)throw new Error('RESTORE_RECONCILIATION_FAILED');
 const bytes=Buffer.from(JSON.stringify(report,null,2)+'\n');await reportFile.writeFile(bytes);
 summary.status='VERIFIED';summary.reportSha256=createHash('sha256').update(bytes).digest('hex');summary.rpoHours=report.rpoHours;summary.rtoSeconds=report.rtoSeconds;summary.financialMetricsCompared=report.financialMetricsCompared;summary.sources=await sourceFingerprint();
}catch(error){summary.status='FAILED';summary.errorCode=/^[A-Za-z0-9_]{1,80}$/.test(error.code??'')?error.code:/^[A-Za-z0-9_]{1,80}$/.test(error.message??'')?error.message:'RESTORE_LOCAL_FAILED';process.exitCode=1;}
finally{
 client?.destroy();
 for(const dir of scratches){try{try{await access(dir);await removeScratch(dir);}catch(e){if(e.code!=='ENOENT')throw e;}summary.cleanup[dir]='REMOVED';}catch{summary.cleanup[dir]='FAILED';summary.status='FAILED';process.exitCode=1;}}
 if(cluster){try{await owned(cluster,'mawall-live-restore-cluster-');const status=await runProcess(join(pgBin,'pg_ctl.exe'),['-D',join(cluster,'data'),'status'],{env,timeoutMs:10000});if(status.exitCode===0)await run(join(pgBin,'pg_ctl.exe'),['-D',join(cluster,'data'),'-m','fast','-w','-t','30','stop'],35000);else if(![3,4].includes(status.exitCode))throw new Error('STOP_UNCONFIRMED');await rm(cluster,{recursive:true,force:true});summary.cleanup[cluster]='STOPPED_AND_REMOVED';}catch{summary.cleanup[cluster]='FAILED';summary.status='FAILED';process.exitCode=1;}}
 summary.finishedAt=new Date().toISOString();summary.runnerSha256=createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');await summaryFile.writeFile(JSON.stringify(summary,null,2)+'\n');await summaryFile.close();await reportFile.close();console.log(JSON.stringify({status:summary.status,errorCode:summary.errorCode,rpoHours:summary.rpoHours,rtoSeconds:summary.rtoSeconds,financialMetricsCompared:summary.financialMetricsCompared,cleanup:summary.cleanup}));
}
