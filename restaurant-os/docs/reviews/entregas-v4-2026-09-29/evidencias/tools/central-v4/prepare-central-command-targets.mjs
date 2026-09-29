import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const basePath='scripts/bench-delivery-scenarios.mjs';
const helperPath='.tmp/central-command-targets-source.mjs';
const targetPath='.tmp/bench-delivery-scenarios.comandos.mjs';
const base=readFileSync(basePath,'utf8'),helper=readFileSync(helperPath,'utf8');
let source=base.replaceAll('\r\n','\n').replaceAll('from "./','from "../scripts/');
const replace=(from,to)=>{
  if(source.split(from).length!==2)throw Error('COMMAND_GENERATOR_TEMPLATE_MISMATCH:'+from.slice(0,100));
  source=source.replace(from,to);
};
const replaceRange=(start,end,value)=>{
  const a=source.indexOf(start),b=source.indexOf(end,a);
  if(a<0||b<0||source.indexOf(start,a+start.length)>=0)throw Error('COMMAND_GENERATOR_RANGE_MISMATCH');
  source=source.slice(0,a)+value+source.slice(b);
};
replace('async function measureDispatch(page, { latencyMs, moving }) {',helper+'\nasync function measureDispatch(page, { latencyMs, moving, targets }) {');
replaceRange('  const target = await bench(\n', '  const rowButton = ', '  const preparation = await prepareCanonicalCommandTarget(page, targets, "dispatch");\n  const target = targets.dispatch.id;\n');
replace('  await delay(250);\n  await bench(', '  await delay(250);\n  await evaluate(page, `globalThis.__canonicalCommandGuard.phase="dispatch-confirm";true`);\n  await bench(');
// Exact template substitution retains the result shape consumed by reports.
replace('    target,\n    open: {', '    target,\n    preparation,\n    open: {');
replaceRange('async function measureCollect(page, { latencyMs, moving }) {', '  const card = ', 'async function measureCollect(page, { latencyMs, moving, targets }) {\n  const preparation = await prepareCanonicalCommandTarget(page, targets, "collect");\n  const runId = targets.collect.id;\n');
replace('    runId,\n    interaction,', '    runId,\n    preparation,\n    interaction,');
const tapStart=source.indexOf('async function tapAndStamp('),tapEnd=source.indexOf('/** O toque no n-esimo',tapStart);
if(tapStart<0||tapEnd<0)throw Error('COMMAND_TAP_TEMPLATE_MISSING');
let tap=source.slice(tapStart,tapEnd);
const before='  const before = await bench(page, "bench.interactions.length");\n  await click(page, box.x, box.y);';
if(tap.split(before).length!==2)throw Error('COMMAND_TAP_GUARD_TEMPLATE_MISMATCH');
tap=tap.replace(before,'  const before = await bench(page, "bench.interactions.length");\n  const targetGuard = await armCanonicalCommandClick(page, selector, box);\n  await click(page, box.x, box.y);');
tap=tap.replace('  return entries.find((entry) => entry.type === "pointerdown") ?? null;', '  const stamp = entries.find((entry) => entry.type === "pointerdown") ?? null;\n  const targetProof = await verifyCanonicalCommandClick(page, targetGuard, stamp);\n  return stamp ? {...stamp, targetProof} : null;');
source=source.slice(0,tapStart)+tap+source.slice(tapEnd);
const commandStart=source.indexOf('async function scenarioCommands('),commandEnd=source.indexOf('// Cenario: inspetor',commandStart);
if(commandStart<0||commandEnd<0)throw Error('COMMAND_SCENARIO_TEMPLATE_MISSING');
let commands=source.slice(commandStart,commandEnd);
commands=commands.replace('  const cells = [];','  const targets = chooseCanonicalCommandTargets(snapshot);\n  const cells = [];');
commands=commands.replace('          await bench(opened.page, `(bench.latencyMs = ${latencyMs})`);','          await installCanonicalCommandGuard(opened.page, targets);\n          await bench(opened.page, `(bench.latencyMs = ${latencyMs})`);');
commands=commands.replaceAll('            latencyMs,\n            moving,','            latencyMs,\n            moving,\n            targets,');
commands=commands.replace('          const commands = await bench(opened.page, "bench.commands");','          const commands = await bench(opened.page, "bench.commands");\n          const commandProof = await verifyCanonicalCommands(opened.page, targets, dispatch, collect, commands, errors);');
commands=commands.replace('            commands,\n            traceFile,','            commands,\n            commandProof,\n            traceFile,');
commands=commands.replace('    profile: "pico",','    profile: "pico",\n    targets,');
source=source.slice(0,commandStart)+commands+source.slice(commandEnd);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
writeFileSync(targetPath,source);
const manifest={preparedAt:new Date().toISOString(),base:{path:basePath,sha256:hash(base)},helper:{path:helperPath,sha256:hash(helper)},generated:{path:targetPath,sha256:hash(source)},method:'New command-target instrument, not a rewrite of executed evidence. Same ID-sorted canonical targets and native full-code search prep on both builds; full snapshot retained and map footprint invariant. Unique exact target hit-test plus trusted pointerdown; exact route-options/dispatch/collect counts, bodies, If-Match and key presence. No timing outcome selects targets. Full CLI unchanged; use scenarios=comandos only. Smoke both immutable artifacts before a new complete matrix. Preparation excluded from gesture timing; trace/EventTiming limitations unchanged.'};
writeFileSync('.tmp/central-command-targets-generation.json',JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify(manifest,null,2));
