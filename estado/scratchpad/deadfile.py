exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import os,collections
BASE="/home/user/MaWall/restaurant-os/apps/menu/src/"
blob=""
for root,d,fs in os.walk(BASE):
    if "node_modules" in root: continue
    for fn in fs:
        if fn.endswith((".tsx",".ts")): blob+=open(os.path.join(root,fn),encoding="utf-8").read()+"\n"
blob+=open("/home/user/MaWall/restaurant-os/apps/menu/index.html",encoding="utf-8").read()
toks=set(re.findall(r'[A-Za-z_][\w-]*',blob))
dyn={"is-now","is-done","is-next","is-ok","is-bad","is-undo"}
dead=collections.Counter(); tot=collections.Counter(); lines=collections.Counter()
deadsel=collections.defaultdict(list)
for r in RULES:
    for s in r["sel"].split(","):
        s=" ".join(s.split())
        if not s: continue
        tot[r["file"]]+=1
        cls=re.findall(r'\.([A-Za-z_][\w-]*)',s)
        if cls and all(c not in toks and c not in dyn for c in cls):
            dead[r["file"]]+=1; deadsel[r["file"]].append((r["line"],s))
for f in FILES:
    if tot[f]: print(f"{f}: seletores mortos (toda classe ausente do TSX) {dead[f]}/{tot[f]} = {100*dead[f]/tot[f]:.1f}%")
print()
for f in FILES:
    if not deadsel[f]: continue
    ls=sorted(deadsel[f])
    print(f"--- {f} ({len(ls)}) linhas {ls[0][0]}..{ls[-1][0]}")
    for l,s in ls: print(f"    {f}:{l}  {s}")
