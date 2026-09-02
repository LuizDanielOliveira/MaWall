exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import re
ELS={"p","li","dt","dd","label","em","small"}
dead=[]
for r in RULES:
    if r["file"]=="shop-accessibility.css": continue
    for s in r["sel"].split(","):
        s=" ".join(s.split())
        last=re.split(r'[\s>+~]',s)[-1]
        last=re.sub(r'::?[\w-]+(\([^)]*\))?$','',last)
        if last in ELS:
            for p,v in decls(r["body"]):
                if p=="font-size" and "!important" not in v:
                    dead.append((r["file"],r["line"],s,v))
seen=set();out=[]
for d in dead:
    if d[:2] in seen: continue
    seen.add(d[:2]);out.append(d)
print("declaracoes font-size mortas (perdem para .shop :where(...) !important):",len(out))
for f,l,s,v in out: print(f"  {f}:{l}  {s}  ->  font-size: {v}")
