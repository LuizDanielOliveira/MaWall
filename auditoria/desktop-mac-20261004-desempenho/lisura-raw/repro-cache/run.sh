#!/usr/bin/env bash
# uso: run.sh <rotulo> <n> [opts-json] [classic]
SP=/c/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad
E=/c/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/desktop/node_modules/electron/dist/electron.exe
D=$(cd "$(dirname "$0")" && pwd)
L=$1; N=$2; U=$SP/lisura/userdata/repro-$L-$(date +%s)
for n in $(seq 1 $N); do
  REPRO_DIST=$(cygpath -w $SP/prova/dist-after) REPRO_USERDATA=$(cygpath -w $U) REPRO_OUT=$(cygpath -w $D/out-$L-$n.json) REPRO_OPTS=${3:-'{}'} REPRO_CLASSIC=${4:-0} REPRO_DISABLE=$REPRO_DISABLE REPRO_JSFLAGS=$REPRO_JSFLAGS REPRO_PORT=47913 timeout 60 "$E" "$(cygpath -w $D)"
done
for n in $(seq 1 $N); do node --max-old-space-size=4096 -e "
const raw=JSON.parse(require('fs').readFileSync('$(cygpath -m $D)/out-$L-$n.json','utf8')); const ev=raw.traceEvents||raw;
const cm=ev.filter(e=>(e.name==='v8.compileModule'||e.name==='v8.compile') && (e.args?.data?.url||'').startsWith('http://127'));
const consumed=cm.filter(e=>e.args.data.consumedCacheSize>0); const reasons={}; for(const e of cm){const r=e.args.data.notStreamedReason||('streamed='+e.args.data.streamed); reasons[r]=(reasons[r]||0)+1;}
const prod=ev.filter(e=>/produce(Module)?Cache/.test(e.name)); const pb=prod.reduce((a,e)=>a+(e.args?.data?.producedCacheSize||0),0);
console.log('$L-$n consumed', consumed.length+'/'+cm.length, Math.round(consumed.reduce((a,e)=>a+e.args.data.consumedCacheSize,0)/1024)+'KB', JSON.stringify(reasons), 'producedKB', Math.round(pb/1024));
"; done
rm -f $D/out-$L-*.json
