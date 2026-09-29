import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const original=readFileSync('scripts/bench-delivery-dock.mjs','utf8');
let source=original.replace(/^#![^\n]*\n/,'').replaceAll('from "./','from "../scripts/');
source='import {toGeometryRefs} from "../apps/web/src/lib/testing/geometry-refs.mjs";\n'+source;
const replace=(from,to)=>{if(!source.includes(from))throw Error('Template changed: '+from.slice(0,70));source=source.replace(from,to);};
replace('  const embedded = JSON.stringify(JSON.stringify(snapshot));',`  const reference = toGeometryRefs(snapshot);
  const refsByDelivery = Object.fromEntries(reference.snapshot.deliveries.map(row => [row.id, Object.fromEntries(['routeGeometry','returnGeometry'].flatMap(key => row[key+'Ref'] ? [[key,row[key+'Ref']]] : []))]));
  const embeddedRefs = JSON.stringify(JSON.stringify(refsByDelivery));
  const embedded = JSON.stringify(JSON.stringify(snapshot));`);
replace('    let snapshot = JSON.parse(${embedded});',`    let snapshot = JSON.parse(\$\{embedded\});
    const refsByDelivery = JSON.parse(\$\{embeddedRefs\});
    const geometryLines = {};
    for (const delivery of snapshot.deliveries) for (const [key,ref] of Object.entries(refsByDelivery[delivery.id] || {})) geometryLines[ref] = delivery[key];
    const withReferences = source => ({...source, deliveries: source.deliveries.map(row => {
      const out = {...row};
      for (const [key,ref] of Object.entries(refsByDelivery[row.id] || {})) {out[key]=null;out[key+'Ref']=ref;}
      return out;
    })});`);
replace('          return respond(includeReturned === "true" ? snapshot : withoutReturned);',`          const source = includeReturned === "true" ? snapshot : withoutReturned;
          return respond(url.searchParams.get('geometry') === 'ref' ? withReferences(source) : source);`);
replace('        case "/api/delivery/overview":',`        case "/api/delivery/map-geometry": {
          const refs = (url.searchParams.get('refs') || '').split(',').filter(Boolean);
          if (refs.length > 100) return respond({code:'GEOMETRY_BATCH_TOO_LARGE'},400);
          return respond(Object.fromEntries(refs.filter(ref => ref in geometryLines).map(ref => [ref,geometryLines[ref]])));
        }
        case "/api/delivery/overview":`);
writeFileSync('.tmp/bench-delivery-dock.geometry-ref.mjs',source);
writeFileSync('.tmp/geometry-ref-generation.json',JSON.stringify({generatedAt:new Date().toISOString(),originalSha256:createHash('sha256').update(original).digest('hex'),generatedSha256:createHash('sha256').update(source).digest('hex'),method:'Additional reference-transport control only, identical on baseline and candidate. The same full fixture remains canonical. SHA256 references use the tested server mirror; only requests with geometry=ref omit line coordinates, and map-geometry returns at most100 requested references. No product changes. Does not replace primary legacy-transport A/B results.'},null,2)+'\n');
