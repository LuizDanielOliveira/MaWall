exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import collections
defs=collections.defaultdict(list); uses=collections.Counter()
for r in RULES:
    for p,v in decls(r["body"]):
        if p.startswith("--"): defs[p].append((r["file"],r["line"]," ".join(r["cond"].split()),v))
    for m in re.finditer(r'var\((--[\w-]+)',r["body"]): uses[m.group(1)]+=1
pref=collections.Counter(p.split("-")[2] if p.startswith("--") and len(p.split("-"))>2 else p for p in defs)
byprefix=collections.Counter()
for p in defs:
    for k in ("--ros-","--store-","--shop-"):
        if p.startswith(k): byprefix[k]+=1;break
    else: byprefix["outro"]+=1
print("tokens definidos por prefixo:",dict(byprefix))
print("total tokens definidos:",len(defs))
fdist=collections.Counter(f for p in defs for f,_,_,_ in defs[p])
print("definicoes por arquivo:",dict(fdist))
print("\ntokens REDEFINIDOS em 2+ arquivos:")
n=0
for p,vs in sorted(defs.items()):
    fs={f for f,_,_,_ in vs}
    if len(fs)>1:
        n+=1;print(f"  {p}");
        for f,l,c,v in vs: print(f"      {f}:{l} [{c or '-'}] -> {v}")
print("total redefinidos entre arquivos:",n)
# tokens usados mas nunca definidos
undef=sorted(t for t in uses if t not in defs)
print("\ntokens USADOS mas NUNCA definidos nestas folhas:",len(undef))
for t in undef: print(f"  {t}  ({uses[t]}x)")
# tokens definidos e nunca usados
unused=sorted(t for t in defs if t not in uses)
print("\ntokens DEFINIDOS e nunca usados via var():",len(unused))
print("  ",", ".join(unused))
