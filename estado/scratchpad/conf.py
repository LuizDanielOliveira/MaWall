exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/p.py").read().split("# per-file stats")[0])
import collections,re
ORDER={f:i for i,f in enumerate(FILES)}
def decls(body):
    out=[];depth=0;cur=""
    for ch in body:
        if ch=="{":depth+=1
        if ch=="}":depth-=1
        if ch==";" and depth==0: out.append(cur);cur=""
        else: cur+=ch
    out.append(cur);res=[]
    for d in out:
        d=d.strip()
        if not d or ":" not in d: continue
        p,_,v=d.partition(":");p=p.strip();v=" ".join(v.split())
        if not re.match(r'^[-a-zA-Z][-a-zA-Z0-9]*$',p): continue
        res.append((p,v))
    return res
def norm(s): return " ".join(s.split())
# map (selector_unit, cond, prop) -> list of (file,line,value)
idx=collections.defaultdict(list)
for r in RULES:
    ds=decls(r["body"])
    for s in r["sel"].split(","):
        s=norm(s)
        if not s: continue
        for p,v in ds:
            idx[(s,norm(r["cond"]),p)].append((r["file"],r["line"],v))
conf=[]
for k,vs in idx.items():
    files={f for f,l,v in vs}
    if len(files)<2: continue
    vals={v for f,l,v in vs}
    if len(vals)<2: continue
    conf.append((k,vs))
conf.sort(key=lambda x:(x[0][0],x[0][2]))
print("TOTAL cross-file conflicting (selector,cond,prop):",len(conf))
sels=collections.Counter(k[0] for k,_ in conf)
print("\nTOP selectors by number of conflicting props:")
for s,c in sels.most_common(40): print(f"  {c:3d}  {s}")

print("\n===== DETALHE (todos os 214) =====")
for k,vs in conf:
    s,cond,p=k
    vs2=sorted(vs,key=lambda t:(ORDER[t[0]],t[1]))
    print(f"\n{s}   [{cond or 'sem media'}]   prop={p}")
    for f,l,v in vs2:
        print(f"    {f}:{l}  ->  {v}")
