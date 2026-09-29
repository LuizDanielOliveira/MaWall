import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root='docs/reviews/entregas-v4-2026-09-29/evidencias';
const directory=`${root}/perf-depois/linux-controlado-final/transition-control`;
mkdirSync(directory,{recursive:true});
const source=readFileSync('.tmp/bench-delivery-dock.frames.mjs','utf8');
const hash=s=>createHash('sha256').update(s).digest('hex');
const cells=[];
for(const mode of ['baseline','native-opacity']){
 let generated=source;
 const install=`(() => {
   const mode=${JSON.stringify(mode)};
   const map=document.querySelector('.rd-leaflet-map');
   if(!map) throw Error('Native map absent');
   if(mode==='native-opacity') { const style=document.createElement('style');style.textContent='.rd-leaflet-map .rd-leaflet-basemap .leaflet-tile {transition:filter 180ms ease-out;}';document.head.append(style); }
   let phase='idle';const rows=new Map();let count=0,overheadMs=0,overflow=false;
   const types=['transitionrun','transitionstart','transitioncancel','transitionend'];
   const listener=event=>{const start=performance.now();const target=event.target;const classes=typeof target.className==='string'?target.className:target.className?.baseVal??'';const key=[phase,event.type,target.tagName,classes,event.propertyName].join('|');let row=rows.get(key);if(!row&&rows.size<256){row={phase,type:event.type,tag:target.tagName,classes,property:event.propertyName,count:0};rows.set(key,row);}if(row)row.count++;else overflow=true;count++;overheadMs+=performance.now()-start;};
   for(const type of types) map.addEventListener(type,listener);
   const original=window.__mawallBench.phase;window.__mawallBench.phase=function(windowName,name){phase=name;return original.apply(this,arguments);};
   window.__transitionControl={read(){for(const type of types)map.removeEventListener(type,listener);return {mode,count,overheadMs,overflow,rows:[...rows.values()],tileTransition:getComputedStyle(document.querySelector('.leaflet-tile')??map).transition,markers:map.querySelectorAll('.leaflet-marker-icon').length,canvas:map.querySelectorAll('canvas').length};}};
 })()`;
 const before='    const tracing = trace ? await startTrace(page) : null;';
 if(generated.split(before).length!==2)throw Error('Install anchor count');
 generated=generated.replace(before,`    await evaluate(page, ${JSON.stringify(install)});\n${before}`);
 const after="    const frameProbe = await evaluate(page, 'window.__centralFrameProbe.read()');";
 if(generated.split(after).length!==2)throw Error('Read anchor count');
 generated=generated.replace(after,`${after}\n    const transitionControl = await evaluate(page, 'window.__transitionControl.read()');`);
 generated=generated.replace('      frameProbe,','      frameProbe,\n      transitionControl,');
 const path=`.tmp/bench-delivery-dock.transition-${mode}.mjs`;
 writeFileSync(path,generated);cells.push({mode,path,sha256:hash(generated)});
 copyFileSync(path,`${root}/tools/central-v4/bench-delivery-dock.transition-${mode}.mjs`);
}
const method={preparedAt:new Date().toISOString(),artifact:'.tmp/central-v4-3d8f30f6-dist',source:hash(source),cells,runs:'One discarded warm-up then one measured diagnostic per cell, baseline first. Fixed seed7 pico, full mode, identical frame probe/trace/histogram.',control:'Remove only app opacity160ms CSS transition on Leaflet tile; Leaflet native rAF opacity fade, filter180ms, zoom transform and all map contents preserved. No event propagation suppression.',limits:'Diagnostic causal pair, not five-run acceptance. Histogram listener attached in native map bubble, bounded256 keys; overhead included and exported.'};
writeFileSync(`${directory}/method.json`,JSON.stringify(method,null,2)+'\n');
console.log(JSON.stringify(method,null,2));
