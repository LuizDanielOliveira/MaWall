import {readFileSync,writeFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const file=process.argv[2],output=process.argv[3];
const raw=readFileSync(file),s=JSON.parse(gunzipSync(raw));
const nf=s.snapshot.meta.node_fields,ef=s.snapshot.meta.edge_fields,N=nf.length,E=ef.length;
const nt=s.snapshot.meta.node_types[nf.indexOf('type')],et=s.snapshot.meta.edge_types[ef.indexOf('type')];
const ti=nf.indexOf('type'),ni=nf.indexOf('name'),ci=nf.indexOf('edge_count'),di=nf.indexOf('detachedness'),si=nf.indexOf('self_size'),ei=ef.indexOf('type'),en=ef.indexOf('name_or_index'),to=ef.indexOf('to_node');
const count=s.nodes.length/N,first=new Uint32Array(count+1);for(let i=0,p=0;i<count;i++){first[i]=p;p+=s.nodes[i*N+ci]*E;}first[count]=s.edges.length;
const previous=new Int32Array(count).fill(-1),via=new Uint32Array(count),queue=new Uint32Array(count);let head=0,tail=1;queue[0]=0;previous[0]=0;
while(head<tail){const from=queue[head++];for(let e=first[from];e<first[from+1];e+=E){const kind=et[s.edges[e+ei]];if(kind==='weak'||(kind==='shortcut'&&from!==0))continue;const target=s.edges[e+to]/N;if(previous[target]>=0)continue;previous[target]=from;via[target]=e;queue[tail++]=target;}}
function label(index){const kind=nt[s.nodes[index*N+ti]],name=s.strings[s.nodes[index*N+ni]];if(kind==='string'||kind.includes('string'))return '(string)';if(kind==='number'||kind==='array'||kind==='code'||kind==='hidden')return `(${kind})`;const tag=/^<([\w-]{1,40})/.exec(name);if(tag)return `<${tag[1].toLowerCase()}>`;return String(name).split(/[\s/<>'"=]/)[0].slice(0,80)||`(${kind})`;}
function edgeLabel(e){const kind=et[s.edges[e+ei]],v=s.edges[e+en];if(kind==='element')return '[index]';const name=s.strings[v];return /^[A-Za-z_$][\w$.: -]{0,80}$/.test(name??'')?name:`(${kind})`;}
function path(index){const rows=[];for(let n=index,guard=0;n&&guard<80;guard++){rows.push({node:label(n),edge:edgeLabel(via[n])});n=previous[n];if(n<0){rows.push({node:'unreachable'});break;}}return rows.reverse();}
const detached=[];const classes=new Map();for(let i=0;i<count;i++){if(di>=0&&s.nodes[i*N+di]===2){detached.push(i);const name=label(i);classes.set(name,(classes.get(name)||0)+1);}}
const paths=new Map();for(const i of detached){const p=path(i);const key=p.map(x=>x.node+':'+x.edge).join('/');const entry=paths.get(key);if(entry)entry.count++;else paths.set(key,{count:1,path:p});}
const result={capturedAt:new Date().toISOString(),inputSha256:createHash('sha256').update(raw).digest('hex'),nodes:count,reachable:tail,detached:detached.length,classes:[...classes].sort((a,b)=>b[1]-a[1]),paths:[...paths.values()].sort((a,b)=>b.count-a.count).slice(0,20),method:'Shortest strong path from V8 synthetic root, weak edges excluded and shortcut edges only from root. Content strings are suppressed; only constructor/tag/property labels emitted. These paths describe retainers, not necessarily leaks; compare equivalent post-GC checkpoints.'};
if(process.argv.includes('--collections')){
  const groups=new Map();
  for(let i=0;i<count;i++){
    if(previous[i]<0)continue;
    const kind=nt[s.nodes[i*N+ti]],name=label(i);
    if(!['Array','Object','Map','Set','(string)'].includes(name))continue;
    const p=path(i).map(x=>`${x.node}:${x.edge??''}`);
    // Group by structural ownership, not indices or customer/fixture values.
    const key=p.join('/').replace(/__react(Fiber|Props)\$[^: /]+/g,'__react$1$[id]');
    let entry=groups.get(key);if(!entry){entry={nodeClass:name,path:p,count:0,selfBytes:0};groups.set(key,entry);}
    entry.count++;entry.selfBytes+=s.nodes[i*N+si];
  }
  result.collectionPaths=[...groups.values()].sort((a,b)=>b.selfBytes-a.selfBytes).slice(0,120);
  result.collectionPathGroups=groups.size;
}

const listenerGroups=new Map(); let listenerTotal=0, listenerStrong=0;
for(let i=0;i<count;i++) if(s.strings[s.nodes[i*N+ni]]==='EventListener') {
 listenerTotal++; if(previous[i]>=0)listenerStrong++;
 const p=previous[i]<0?['unreachable']:path(i).map(x=>x.node+':'+x.edge);
 const owner=p.findIndex(x=>x.startsWith('EventListener:'));
 const key=p.slice(0,owner<0?p.length:owner).join('/').replace(/__react(Fiber|Props)$[^: /]+/g,'__react$1$[id]');
 listenerGroups.set(key,(listenerGroups.get(key)||0)+1);
}
result.listenerOwnership={allNodes:listenerTotal,stronglyReachable:listenerStrong,groups:[...listenerGroups].sort((a,b)=>b[1]-a[1])};
const detachedOwners=new Map();
for(const i of detached) {
 const p=path(i);const classify=p.some(x=>x.node==='blink::MeasureCache')?'native layout measure cache':p.some(x=>x.node==='ScriptedAnimationController')?'animation callback':p.some(x=>x.edge==='current')?'JavaScript ref current':p.some(x=>x.node==='MutationObserver::Delegate')?'mutation observer': 'other';
 detachedOwners.set(classify,(detachedOwners.get(classify)||0)+1);
}
result.detachedOwnership=[...detachedOwners];
writeFileSync(output,JSON.stringify(result,null,2)+'\n');console.log({output,nodes:count,detached:detached.length,classes:result.classes.slice(0,8)});
