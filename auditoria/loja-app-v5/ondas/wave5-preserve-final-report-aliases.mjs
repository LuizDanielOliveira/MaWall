/** Preserve explicit final 6ed report names without modifying their receipts. */
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const base=new URL('./',import.meta.url);
const read=async file=>JSON.parse((await readFile(new URL(file,base),'utf8')).replace(/^\uFEFF/,''));
const manifest=await read('wave5-gallery-manifest.json');
const commit='6ed5a6f84db184ff1bff6c9c0775bbbb0b89a7cd';
if(manifest.artifact.commit!==commit)throw Error('Final 6ed gallery is missing');
for(const phase of ['before','after']){
 const identity=await read('wave5-linux-browser-artifact-'+phase+'.json');
 if(identity.receipt.commit!==commit||identity.receipt.artifactHash!==manifest.artifact.artifactHash||identity.htmlSha256!==manifest.artifact.htmlSha256)throw Error('Linux identity differs:'+phase);
}
for(const profile of ['default','conditional']){
 const result=await read('wave5-menu-browser-linux-'+profile+'.json');
 if(result.status!=='passed'||result.sourceSha!==commit)throw Error('Linux profile is not final PASS:'+profile);
}
const canonicalFiles=['wave5-menu-browser-linux-default.json','wave5-menu-browser-linux-conditional.json','wave5-menu-browser-linux-run.json','wave5-linux-browser-artifact-before.json','wave5-linux-browser-artifact-after.json','wave5-menu-payment-recovery-windows.json','wave5-card-reflow-built-final.json','wave5-functional-run.json','wave5-gallery-manifest.json'];
const aliases=[];
for(const canonical of canonicalFiles){
 const versioned=canonical.replace(/\.json$/,'-6ed5a6f8.json');
 const bytes=await readFile(new URL(canonical,base));
 const sha256=createHash('sha256').update(bytes).digest('hex');
 await copyFile(new URL(canonical,base),new URL(versioned,base));
 if(createHash('sha256').update(await readFile(new URL(versioned,base))).digest('hex')!==sha256)throw Error('Versioned report copy differs:'+versioned);
 aliases.push({canonical,versioned,sha256});
}
await writeFile(new URL('wave5-final-report-aliases-6ed5a6f8.json',base),JSON.stringify({schema:1,artifact:manifest.artifact,method:'Byte-exact copies of newly executed 6ed reports; no historical receipt relabeling or runtime binary equivalence claim.',aliases},null,2)+'\n');
console.log(JSON.stringify({status:'PRESERVED',aliases:aliases.length,artifact:manifest.artifact},null,2));
