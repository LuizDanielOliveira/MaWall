'use strict';
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const fs=require('node:fs');
const path=require('node:path');
const run=promisify(execFile);
const cli='C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const project='e479532f-934b-48c4-a03b-e4fb52b685e2';
const env='462e1f50-6a07-4673-8e63-d3251d91eb78';
const cwd='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const services=['intelligent-charm','restaurant-os-worker','restaurant-os-worker-outbound','restaurant-os-worker-analytics','restaurant-os-kafka-consumer'];
const report={startedAt:new Date().toISOString(),operation:'PREPARE_PASSWORD_LOGIN_SKIP_DEPLOYS',secretsEmitted:false,actions:[],before:[],after:[]};
async function native(args){try{return (await run(cli,args,{cwd,windowsHide:true,timeout:30000,maxBuffer:3000000,encoding:'utf8'})).stdout;}catch{throw Error('CLI_OUTCOME_REQUIRES_READBACK');}}
function ensure(v,label){if(!v)throw Error(label);}
async function read(service){const v=JSON.parse(await native(['variables','-p',project,'-e',env,'-s',service,'--json']));return {service,password:v.PUBLIC_CUSTOMER_PASSWORD_LOGIN==='true',sms:v.PUBLIC_CUSTOMER_LOGIN==='true',table:v.PUBLIC_TABLE==='true',wallet:v.CUSTOMER_SAVED_CARDS_ENABLED==='true',turnstile:v.PUBLIC_CHECKOUT_CAPTCHA_PROVIDER==='turnstile'&&!!v.PUBLIC_CHECKOUT_CAPTCHA_SECRET&&!!v.PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY};}
(async()=>{
 ensure(process.argv[2]==='prepare','EXPLICIT_PREPARE_REQUIRED');
 const status=JSON.parse(await native(['status','--json']));
 ensure(status.id===project&&status.environments?.edges?.some(e=>e.node.id===env&&e.node.name==='production'),'IDENTITY_MISMATCH');
 for(const service of services){const row=await read(service);ensure(!row.sms&&!row.table&&!row.wallet&&row.turnstile,'PREFLIGHT_CONFIG_MISMATCH');report.before.push(row);}
 for(const row of report.before){if(row.password)continue;const action={service:row.service,attemptedAt:new Date().toISOString()};report.actions.push(action);await native(['variable','set','-p',project,'-e',env,'-s',row.service,'--skip-deploys','PUBLIC_CUSTOMER_PASSWORD_LOGIN=true']);action.acknowledgedAt=new Date().toISOString();}
 for(const service of services)report.after.push(await read(service));
 ensure(report.after.every(r=>r.password&&!r.sms&&!r.table&&!r.wallet&&r.turnstile),'READBACK_MISMATCH');
 report.status='PREPARED_ALL_FIVE_NOT_RUNTIME_PROOF';
})().catch(e=>{report.status='STOPPED_READ_BEFORE_RETRY';report.error=/^[A-Z_]+$/.test(e.message)?e.message:'INCONCLUSIVE';process.exitCode=1;}).finally(()=>{report.finishedAt=new Date().toISOString();fs.writeFileSync(path.join(__dirname,'password-activation-prepared.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));});
