'use strict';
const fs=require('node:fs'),path=require('node:path');
const destination=path.join(__dirname,'assemble-production-rollout-receipt.cjs');
if(fs.existsSync(destination))throw Error('ROUND5_RECEIPT_ASSEMBLER_ALREADY_EXISTS');
let source=fs.readFileSync(path.join(__dirname,'../ui-round4/assemble-production-rollout-receipt.cjs'),'utf8');
source=source.replaceAll('round4','round5').replaceAll('round:4','round:5').replaceAll('baseline.round===4','baseline.round===5').replaceAll('count===63','count===2')
 .replaceAll('35d1815fbd537c2f558a7761aa500e244e215344','7078515e6621347068eb719ffef06ce1af563a75')
 .replaceAll('957987ce29f1e3dad0050b8c7da105958f6b3a414ca1e51384fd02521f0eeb34','1a4cd91c2d335614a5f4e0a512f2436c692310ac2fae06b348d04d32fee89ce7')
 .replace('Branch catalog/QR/table enablement and the later inspector CSS fix are coordinated separately by the parent.','This release includes the inspector CSS fix; branch catalog/QR/table enablement and browser acceptance are coordinated separately by the parent.');
fs.writeFileSync(destination,source,{flag:'wx'});
console.log(JSON.stringify({status:'ROUND5_RECEIPT_ASSEMBLER_PREPARED',network:0,productionMutations:0,target:'7078515e6621347068eb719ffef06ce1af563a75',freezeCount:2}));
