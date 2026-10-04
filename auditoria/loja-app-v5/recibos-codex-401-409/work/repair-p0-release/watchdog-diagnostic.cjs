const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const path=require('node:path');
const cwd='C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/external-watchdog';
const cli=path.join(cwd,'node_modules/wrangler/bin/wrangler.js');
async function inspect(mode,args){
 let out='',err='',exit=0;
 try {const r=await run(process.execPath,[cli,...args],{cwd,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:2e6,env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_WRITE_LOGS:'false'}});out=r.stdout;err=r.stderr;}catch(e){out=e.stdout||'';err=e.stderr||'';exit=e.code;}
 const all=out+'\n'+err;
 const flags=['Authentication error','Unknown arguments','Could not resolve','permission','EPERM','ENOENT','certificate','Unable to authenticate','not allowed','cancelled','interactive','CLOUDFLARE_API_TOKEN','non-interactive','SyntaxError','BUILD','Unauthorized','Bad Request'].filter(s=>all.toLowerCase().includes(s.toLowerCase()));
 const result={mode,exit,flags,stdoutBytes:out.length,stderrBytes:err.length};
 if(mode==='deployments'&&exit===0){try{const value=JSON.parse(out); const rows=Array.isArray(value)?value:value.deployments;result.keys=Object.keys(value);result.deployments=rows?.sort((a,b)=>Date.parse(b.created_on)-Date.parse(a.created_on)).slice(0,3).map(x=>({id:x.id,created_on:x.created_on,versions:x.versions}));}catch{result.json=false;}}
 console.log(JSON.stringify(result));
}
(async()=>{await inspect('deployments',['deployments','list','--json']);await inspect('dry-run',['deploy','--dry-run','--tag','0afce5fb0b301ddf0a731dc534109e071f308241']);})();

