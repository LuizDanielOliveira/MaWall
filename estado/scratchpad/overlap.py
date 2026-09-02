exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import collections
ORDER={f:i for i,f in enumerate(FILES)}
sel_by_file=collections.defaultdict(set)
for r in RULES:
    for s in r["sel"].split(","):
        s=" ".join(s.split())
        if s: sel_by_file[r["file"]].add((s," ".join(r["cond"].split())))
print("sobreposicao: quantos seletores(+cond) de cada folha JA existem em folha ANTERIOR")
for f in FILES:
    prev=set()
    for g in FILES:
        if ORDER[g]<ORDER[f]: prev|=sel_by_file[g]
    own=sel_by_file[f]
    inter=own&prev
    if own: print(f"  {f}: {len(inter)}/{len(own)} = {100*len(inter)/len(own):.0f}%")
# quantas declaracoes de shop.css/shop-v2 sao totalmente sobrescritas depois
def decl_map():
    m=collections.defaultdict(list)
    for r in RULES:
        for s in r["sel"].split(","):
            s=" ".join(s.split())
            if not s: continue
            for p,v in decls(r["body"]):
                m[(s," ".join(r["cond"].split()),p)].append((ORDER[r["file"]],r["file"],r["line"],v))
    return m
m=decl_map()
overridden=collections.Counter(); total=collections.Counter()
for k,vs in m.items():
    vs.sort()
    for i,(o,f,l,v) in enumerate(vs):
        total[f]+=1
        if i<len(vs)-1 and vs[-1][3]!=v and "!important" not in v:
            overridden[f]+=1
print("\ndeclaracoes que NUNCA vencem (mesmo seletor+cond, valor diferente vence depois):")
for f in FILES:
    if total[f]: print(f"  {f}: {overridden[f]}/{total[f]} = {100*overridden[f]/total[f]:.1f}%")
