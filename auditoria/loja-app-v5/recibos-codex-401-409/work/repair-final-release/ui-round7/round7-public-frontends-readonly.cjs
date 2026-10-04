'use strict';
const fs=require('node:fs'),path=require('node:path');
const target=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(target??''))throw Error('EXACT_TARGET_REQUIRED');
const expected=[
 {name:'primary-menu',url:'https://pedir.mawall.com.br/version.json',service:'restaurant-os-menu'},
 {name:'secondary-menu',url:'https://storefront-production-aa20.up.railway.app/version.json',service:'restaurant-os-menu'},
 {name:'web',url:'https://restaurant-os.up.railway.app/version.json',service:'restaurant-os-web'}
];
Promise.all(expected.map(async want=>{
 const checkedAt=new Date().toISOString();
 try{
  const response=await fetch(want.url,{headers:{accept:'application/json','cache-control':'no-cache'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
  const text=await response.text();if(text.length>1048576)throw Error('OVERSIZE');
  const body=JSON.parse(text),commit=/^[a-f0-9]{40}$/.test(body?.commit??'')?body.commit:null;
  return {name:want.name,url:want.url,checkedAt,status:response.status,service:body?.service===want.service?want.service:null,commit,target:response.status===200&&body?.service===want.service&&commit===target};
 }catch{return {name:want.name,url:want.url,checkedAt,status:null,service:null,commit:null,target:false,errorClass:'CLOSED_PUBLIC_VERSION_READ_UNAVAILABLE'};}
})).then(services=>{
 const report={status:'PUBLIC_VERSION_READ_ONLY',targetSha:target,observedAt:new Date().toISOString(),services,mutations:0,secretsEmitted:false};
 const file='round7-public-frontends-readonly-'+report.observedAt.replace(/[:.]/g,'-')+'.json';
 fs.writeFileSync(path.join(__dirname,file),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({...report,receipt:file}));
}).catch(()=>{console.error('CLOSED_PUBLIC_READBACK_FAILURE');process.exitCode=1;});
