'use strict';
const fs=require('node:fs'),path=require('node:path');
for(const stem of ['build-observation','fleet-observation']){
 const destination=path.join(__dirname,'round5-'+stem+'.cjs');
 if(fs.existsSync(destination))throw Error('ROUND5_OBSERVER_ALREADY_EXISTS');
 const source=fs.readFileSync(path.join(__dirname,'../ui-round4/round4-'+stem+'.cjs'),'utf8').replaceAll('round4-','round5-');
 fs.writeFileSync(destination,source,{flag:'wx'});
}
console.log(JSON.stringify({status:'READONLY_OBSERVERS_PREPARED',network:0,productionMutations:0}));
