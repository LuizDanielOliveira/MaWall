import {readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const file=process.argv[2],output=process.argv[3];
const raw=readFileSync(file),s=JSON.parse(file.endsWith('.gz')?gunzipSync(raw):raw);
const nf=s.snapshot.meta.node_fields,ef=s.snapshot.meta.edge_fields,N=nf.length,E=ef.length;
const nt=s.snapshot.meta.node_types[nf.indexOf('type')],et=s.snapshot.meta.edge_types[ef.indexOf('type')];
const ni=nf.indexOf('name'),ti=nf.indexOf('type'),ci=nf.indexOf('edge_count'),si=nf.indexOf('self_size'),ei=ef.indexOf('type'),en=ef.indexOf('name_or_index'),to=ef.indexOf('to_node');
const fields=new Set(['id','lat','lng','status','label','waitingLong','aria','tooltip','signature']);
let count=0,bytes=0,e=0;const idOccurrences=new Map();
for(let n=0;n<s.nodes.length;n+=N){const end=e+s.nodes[n+ci]*E;
  if(nt[s.nodes[n+ti]]==='object' && s.strings[s.nodes[n+ni]]==='Object'){
    let matches=0,id=null;
    for(let k=e;k<end;k+=E){if(et[s.edges[k+ei]]!=='property')continue;const name=s.strings[s.edges[k+en]];if(fields.has(name))matches++;if(name==='id')id=s.strings[s.nodes[s.edges[k+to]+ni]];}
    if(matches===fields.size){count++;bytes+=s.nodes[n+si];idOccurrences.set(id,(idOccurrences.get(id)||0)+1);}
  }
  e=end;
}
const histogram={};for(const value of idOccurrences.values())histogram[value]=(histogram[value]||0)+1;
const result={inputSha256:createHash('sha256').update(raw).digest('hex'),pinRecords:count,selfBytes:bytes,distinctDeliveryIds:idOccurrences.size,copiesPerDeliveryIdHistogram:histogram,method:'All heap Object nodes with all nine own PinRecord properties; no top-N censoring; contents and identifiers suppressed. Shape counting does not establish a retainer by itself; pair with strong-path analysis.'};
writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log(result);
