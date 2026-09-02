exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("# scale-sensitive")[0])
import collections
c=collections.Counter(); byfile=collections.defaultdict(collections.Counter)
for r in RULES:
    cd=" ".join(r["cond"].split())
    if cd: c[cd]+=1; byfile[r["file"]][cd]+=1
print("condicoes distintas (contagem = nº de regras sob ela):")
for k,v in c.most_common(): print(f"  {v:4d}  {k}")
print("\nnº de blocos @media/@supports por arquivo (regras agrupadas):")
for f in FILES:
    if byfile[f]: print(f"  {f}: {len(byfile[f])} condicoes distintas, {sum(byfile[f].values())} regras condicionais")
