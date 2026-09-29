import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname} from 'node:path';
const configuration=JSON.parse(readFileSync(process.argv[2],'utf8'));
const sha=path=>createHash('sha256').update(readFileSync(path)).digest('hex');
for(const job of configuration.jobs){
  const receipt={startedAt:new Date().toISOString(),args:job.args,method:configuration.method,harnessSha256:sha(job.args[0]),indexSha256:job.index?sha(job.index):null};
  mkdirSync(dirname(job.receipt),{recursive:true});
  const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,job.args,{stdio:'inherit',windowsHide:true});child.on('error',reject);child.on('close',resolve);});
  receipt.endedAt=new Date().toISOString();receipt.exitCode=code;
  receipt.indexUnchanged=!job.index||receipt.indexSha256===sha(job.index);
  writeFileSync(job.receipt,JSON.stringify(receipt,null,2)+'\n');
  if(code!==0||!receipt.indexUnchanged)throw Error('Batch job failed: '+job.receipt);
}
