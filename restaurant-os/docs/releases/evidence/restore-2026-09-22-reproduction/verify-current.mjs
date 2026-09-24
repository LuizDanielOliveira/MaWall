import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const root=join(repo,'restaurant-os');
const require=createRequire(join(root,'services/api/package.json'));
const {S3Client,ListObjectsV2Command,HeadObjectCommand,GetObjectCommand}=require('@aws-sdk/client-s3');
const {readVerifyConfig}=await import(pathToFileURL(join(root,'services/db-backup/src/config.mjs')));
const {executeVerify}=await import(pathToFileURL(join(root,'services/db-backup/src/core.mjs')));
const {createProcessAdapter}=await import(pathToFileURL(join(root,'services/db-backup/src/process-adapter.mjs')));
const metadata={schemaVersion:1,scope:'READ_ONLY_CURRENT_R2_MANIFEST',startedAt:new Date().toISOString(),projectId:'e479532f-934b-48c4-a03b-e4fb52b685e2',environment:'production',credentialService:'db-backup-watchdog',operations:{LIST:0,GET_MANIFEST:0,HEAD:0,GET_CIPHERTEXT:0,WRITE:0},privateKeyLocated:false};
let client;
try {
 const command=await promisify(execFile)(process.execPath,['C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js','variable','list','--service','db-backup-watchdog','--environment','production','--project',metadata.projectId,'--json'],{windowsHide:true,timeout:30000,maxBuffer:1024*1024});
 const vars=JSON.parse(command.stdout);
 const selected=Object.fromEntries(Object.entries(vars).filter(([key])=>/^(R2_|BACKUP_)/.test(key)&&!key.includes('ALERT')));
 const config=readVerifyConfig(selected);
 if(config.environment!=='production'||!new URL(config.storage.endpoint).hostname.endsWith('.r2.cloudflarestorage.com')) throw new Error('STORAGE_SCOPE_MISMATCH');
 metadata.credentialPresence={r2:true,privateAge:false};
 client=new S3Client({region:config.storage.region,endpoint:config.storage.endpoint,credentials:{accessKeyId:config.storage.accessKeyId,secretAccessKey:config.storage.secretAccessKey},forcePathStyle:true,maxAttempts:2});
 let next;const manifests=[];
 do { metadata.operations.LIST++; const page=await client.send(new ListObjectsV2Command({Bucket:config.storage.bucket,Prefix:`${config.objectRoot}/daily/`,MaxKeys:1000,ContinuationToken:next}));for(const object of page.Contents??[])if(object.Key.endsWith('.manifest.json'))manifests.push(object.Key);next=page.IsTruncated?page.NextContinuationToken:undefined;}while(next);
 const manifestKey=manifests.sort().at(-1);if(!manifestKey)throw new Error('NO_DAILY_MANIFEST');
 metadata.dailyManifestsListed=manifests.length;metadata.manifestKey=manifestKey;
 let objectKey;
 const adapter={...createProcessAdapter(),log(){},async listObjects(){throw new Error('UNPLANNED_LIST');},async getJson(){throw new Error('UNPLANNED_JSON');},async downloadObject({key,path,signal}){if(key!==manifestKey||metadata.operations.GET_MANIFEST)throw new Error('ONLY_ONE_MANIFEST_ALLOWED');metadata.operations.GET_MANIFEST++;const response=await client.send(new GetObjectCommand({Bucket:config.storage.bucket,Key:key}),{abortSignal:signal});if(response.ContentLength>1024*1024)throw new Error('MANIFEST_TOO_LARGE');const bytes=Buffer.from(await response.Body.transformToByteArray());metadata.manifestBytes=bytes.length;metadata.manifestSha256=createHash('sha256').update(bytes).digest('hex');objectKey=JSON.parse(bytes.toString('utf8')).objectKey;await writeFile(path,bytes,{flag:'wx',mode:0o600});},async headObject({key,signal}){if(key!==manifestKey&&key!==objectKey)throw new Error('UNPLANNED_HEAD');metadata.operations.HEAD++;const value=await client.send(new HeadObjectCommand({Bucket:config.storage.bucket,Key:key}),{abortSignal:signal});return{size:Number(value.ContentLength),metadata:value.Metadata??{}};}};
 for(const name of ['sendAlert','acquireDatabaseLock','acquireConsistentSnapshot','pgRestore','analyze','putObject','copyObject','deleteObject'])adapter[name]=async()=>{throw new Error('FORBIDDEN_MUTATION');};
 const report=await executeVerify({config,adapter,manifestKey,maxAgeHours:25});
 const bytes=Buffer.from(JSON.stringify(report,null,2)+'\n');
 const reportPath=join(root,'docs/releases/evidence/backup-current-manifest-2026-09-22.json');
 await writeFile(reportPath,bytes,{flag:'wx',mode:0o600});
 metadata.status='VERIFIED_MANIFEST_ONLY';metadata.reportSha256=createHash('sha256').update(bytes).digest('hex');metadata.backupFinishedAt=report.backupFinishedAt;metadata.ageHours=report.ageHours;metadata.maxAgeHours=report.maxAgeHours;metadata.notProven=report.notProven;
}catch(error){metadata.status='FAILED';metadata.errorCode=/^[A-Za-z0-9_]{1,80}$/.test(error.code??'')?error.code:/^[A-Za-z0-9_]{1,80}$/.test(error.message??'')?error.message:'READ_ONLY_VERIFY_FAILED';process.exitCode=1;}
finally{client?.destroy();metadata.finishedAt=new Date().toISOString();metadata.runnerSha256=createHash('sha256').update(await readFile(fileURLToPath(import.meta.url))).digest('hex');await writeFile(join(root,'docs/releases/evidence/backup-current-readonly-summary-2026-09-22.json'),JSON.stringify(metadata,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(metadata));}
