import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
const require=createRequire(resolve('apps/web/package.json'));
const ts=require('typescript');
function values(source) {
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const context={exports:{}};vm.runInNewContext(compiled,context,{timeout:1000});
  const result={};
  const walk=(value,path='')=>{for(const [key,entry]of Object.entries(value)){const name=path?path+'.'+key:key;if(entry&&typeof entry==='object')walk(entry,name);else result[name]=entry}};
  walk(context.exports.default);return result;
}
const results=[];
for(const locale of ['pt-BR','en-US']) {
  const before={},after={};
  for(const part of ['delivery','deliveryOnDemand']) {
    const file=`apps/web/src/i18n/locales/parts/${locale}.${part}.ts`;
    Object.assign(before,values(execFileSync('git',['show',`7419b301:restaurant-os/${file}`],{encoding:'utf8'})));
    Object.assign(after,values(readFileSync(file,'utf8')));
  }
  assert.deepEqual(Object.keys(after).sort(),Object.keys(before).sort());
  const changed=Object.keys(before).filter(key=>before[key]!==after[key]);
  assert.deepEqual(changed,['delivery.map.lightPinsList']);
  results.push({locale,beforeLeaves:Object.keys(before).length,afterLeaves:Object.keys(after).length,changed:changed.map(key=>({key,before:before[key],after:after[key]})),unchangedAllOtherValues:true});
}
writeFileSync('docs/reviews/entregas-v4-2026-09-29/evidencias/testes/map-destinations-locales.json',JSON.stringify({base:'7419b301',results},null,2)+'\n');
console.log(JSON.stringify(results));
