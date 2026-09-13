import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

// Run from the repository root. Only ignored .tmp files are materialized.
// Supply --dist=<immutable build> and optionally --dynamic, --only, --label.
const here = new URL('./', import.meta.url);
const mode = process.argv.find(arg => arg.startsWith('--harness='))?.slice(10) || 'matrix';
const names = {matrix:'harness-ba20f9f1.mjs',orders:'orders-functional-ba20f9f1.mjs',pass:'pass-details-ba20f9f1.mjs',initial:'orders-initial-load-ba20f9f1.mjs'};
if (!(mode in names)) throw new Error('Supported harnesses: matrix, orders, pass, initial');
const root=resolve('.tmp/operacao-ui');
await mkdir(root,{recursive:true});
const fixtures=await readFile(new URL('fixtures.json',here));
const fixtureHash=createHash('sha256').update(fixtures).digest('hex');
if(fixtureHash!=='89430b731fc1be2cf7d89fc990af53701178b19ba672dadbac774c6f14372f2b')throw new Error('Fixture identity changed');
try {const existing=await readFile(join(root,'fixtures.json'));if(!existing.equals(fixtures))throw new Error('Refusing to replace another local QA fixture');}
catch(error){if(error.code!=='ENOENT')throw error;await writeFile(join(root,'fixtures.json'),fixtures);}
const target=join(root,'reproduction-'+mode+'.mjs');
await writeFile(target,await readFile(new URL(names[mode],here)));
const args=process.argv.slice(2).filter(arg=>!arg.startsWith('--harness='));
if(!args.some(arg=>arg.startsWith('--dist=')))throw new Error('Pass --dist=<immutable production artifact directory>');
if(!args.some(arg=>arg.startsWith('--label=')))args.push('--label=reproduction-'+mode+'-'+Date.now());
const child=spawn(process.execPath,[target,...args],{stdio:'inherit',windowsHide:true});
child.on('exit',code=>{process.exitCode=code??1;});
