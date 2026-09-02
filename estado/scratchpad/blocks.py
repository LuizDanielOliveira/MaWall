exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/conf.py").read().split("print(\"TOTAL cross-file")[0])
import collections
def block(sel):
    ms=re.findall(r'\.(shop[\w-]*)',sel)
    if not ms: return None
    # first class, strip element/modifier
    b=ms[0]
    b=re.split(r'__|--',b)[0]
    return b
bconf=collections.Counter(); bfiles=collections.defaultdict(set); brules=collections.Counter()
for r in RULES:
    b=block(r["sel"])
    if b: bfiles[b].add(r["file"]); brules[b]+=1
for k,vs in conf:
    b=block(k[0])
    if b: bconf[b]+=1
rows=[]
for b in bfiles:
    rows.append((bconf[b],len(bfiles[b]),brules[b],b,sorted(bfiles[b],key=lambda f:ORDER[f])))
rows.sort(reverse=True)
print(f"{'conf':>4} {'#arq':>4} {'#reg':>5}  bloco -> arquivos")
for c,nf,nr,b,fs in rows:
    if nf<2 and c==0: continue
    print(f"{c:>4} {nf:>4} {nr:>5}  .{b} -> {', '.join(x.replace('shop-','').replace('.css','').replace('shop','base') for x in fs)}")
print("\nblocos em UM SO arquivo (candidatos faceis):",sum(1 for c,nf,nr,b,fs in rows if nf==1))
