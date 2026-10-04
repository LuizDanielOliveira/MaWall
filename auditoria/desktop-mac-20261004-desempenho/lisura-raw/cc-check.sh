#!/usr/bin/env bash
# uso: cc-check.sh <prefixo> <variante> <n>: n aberturas seguidas no mesmo perfil, com rastro leve,
# e o resumo do cache de codigo de cada uma.
P=$1; V=$2; N=${3:-3}; U=$P-$(date +%s)
for n in $(seq 1 $N); do LISURA_PROBE=0 LISURA_TRACE=1 LISURA_TRACE_CATS=devtools.timeline,v8 LISURA_SETTLE_MS=3000 timeout 150 ./run.sh $P-$n $V darwin abertura $U >/dev/null 2>&1 || powershell.exe -NoProfile -Command "Get-Process electron -EA SilentlyContinue | Stop-Process -Force"; done
for n in $(seq 1 $N); do node --max-old-space-size=4096 -e "
const raw=JSON.parse(require('fs').readFileSync('out/$P-$n.trace.json','utf8')); const ev=raw.traceEvents||raw;
const cm=ev.filter(e=>(e.name==='v8.compileModule'||e.name==='v8.compile') && (e.args?.data?.url||'').startsWith('https://'));
const consumed=cm.filter(e=>e.args.data.consumedCacheSize>0); const reasons={}; for(const e of cm){const r=e.args.data.notStreamedReason||('streamed='+e.args.data.streamed); reasons[r]=(reasons[r]||0)+1;}
const prod=ev.filter(e=>/produce(Module)?Cache/.test(e.name)); const pb=prod.reduce((a,e)=>a+(e.args?.data?.producedCacheSize||0),0);
const r=require('./out/$P-$n.json');
console.log('$P-$n', 'consumed', consumed.length+'/'+cm.length, Math.round(consumed.reduce((a,e)=>a+e.args.data.consumedCacheSize,0)/1024)+'KB', 'rejected', cm.filter(e=>e.args.data.cacheRejected).length, JSON.stringify(reasons), 'producedKB', Math.round(pb/1024), 'dfl', r.views.painel?.events['did-finish-load:painel'], 'fcp', r.panel?.sinceLaunch?.fcp, 'lcp', r.panel?.sinceLaunch?.lcp);
"; done
