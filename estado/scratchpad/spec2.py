exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import collections
def spec(sel):
    s=sel.strip()
    s=re.sub(r'::[a-zA-Z-]+(\([^)]*\))?',' ',s)
    a=len(re.findall(r'#[\w-]+',s))
    b=len(re.findall(r'\.[\w-]+',s))+len(re.findall(r'\[[^\]]*\]',s))+len(re.findall(r'(?<!:):(?!:)[a-zA-Z-]+',s))
    for m in re.finditer(r':where\(([^()]*)\)',s):
        b-=len(re.findall(r'\.[\w-]+',m.group(1)))+1
    c=len(re.findall(r'(?:^|[\s>+~(,])([a-zA-Z][\w-]*)',s))
    return (a,b,c)
dist=collections.Counter(); worst=[]
for r in RULES:
    for s in r["sel"].split(","):
        s=" ".join(s.split())
        if not s: continue
        sp=spec(s); dist[sp[1]]+=1
        worst.append((sp,r["file"],r["line"],s))
print("distribuicao por componente-classe (b):",dict(sorted(dist.items())))
worst.sort(reverse=True)
print("\nTOP 25 seletores mais especificos:")
for sp,f,l,s in worst[:25]: print(f"  {sp}  {f}:{l}  {s}")
# duplicatas INTRA-arquivo
idx=collections.defaultdict(list)
for r in RULES:
    for s in r["sel"].split(","):
        s=" ".join(s.split())
        if not s: continue
        for p,v in decls(r["body"]):
            idx[(r["file"]," ".join(r["cond"].split()),s,p)].append((r["line"],v))
print("\n=== DUPLICATAS DENTRO DO MESMO ARQUIVO (mesmo seletor+prop, valores diferentes) ===")
n=0
for k,vs in sorted(idx.items()):
    if len({v for _,v in vs})<2: continue
    n+=1
    print(f"  {k[0]} [{k[1] or '-'}] {k[2]} :: {k[3]}")
    for l,v in sorted(vs): print(f"      L{l} -> {v}")
print("total:",n)
