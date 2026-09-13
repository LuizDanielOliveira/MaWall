import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {relative} from 'node:path';

// Read-only: hash-object is deliberately used without -w. No index is opened
// for writing and no Git objects, commits or worktree files are created.
const here=new URL('./',import.meta.url);
const git=(args,input)=>execFileSync('git',args,{encoding:'utf8',input,windowsHide:true});
const repo=git(['rev-parse','--show-toplevel']).trim();
const manifest=JSON.parse(await readFile(new URL('manifest.json',here),'utf8'));
const paths=[...manifest.files.map(f=>f.path),'manifest.json'].map(p=>relative(repo,fileURLToPath(new URL(p,here))).replaceAll('\\','/'));
const names=paths.join('\n')+'\n';
const raw=git(['hash-object','--no-filters','--stdin-paths'],names).trim().split('\n');
const attrs=git(['check-attr','-z','--stdin','text','eol','filter','working-tree-encoding'],paths.join('\0')+'\0').split('\0');
for(let i=0;i<attrs.length-1;i+=3){const[path,name,value]=attrs.slice(i,i+3);if(name==='text')assert.equal(value,'unset',path+' text');else assert.equal(value,'unspecified',path+' '+name);}
const configurations=[['true','crlf'],['false','lf'],['input','lf']];
for(const[autocrlf,eol]of configurations){
 const clean=git(['-c','core.autocrlf='+autocrlf,'-c','core.eol='+eol,'hash-object','--stdin-paths'],names).trim().split('\n');
 assert.equal(clean.length,paths.length);
 for(let i=0;i<paths.length;i++)assert.equal(clean[i],raw[i],paths[i]+' autocrlf='+autocrlf+' eol='+eol);
}
const eols={lf:0,crlf:0,mixed:0,noNewline:0,binary:0};
for(const path of paths){const bytes=await readFile(path);if(bytes.includes(0)){eols.binary++;continue;}const text=bytes.toString('utf8'),crlf=(text.match(/\r\n/g)||[]).length,lf=(text.match(/(?<!\r)\n/g)||[]).length;eols[crlf&&lf?'mixed':crlf?'crlf':lf?'lf':'noNewline']++;}
console.log(JSON.stringify({files:paths.length,configurations:configurations.length,normalizedBlobHashesEqualRawBytes:true,attributes:'text unset; eol/filter/encoding unspecified',lineEndings:eols,indexTouched:false,objectsWritten:false},null,2));
