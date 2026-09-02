exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/px.py").read().split("hits=collections")[0])
import collections
props=collections.Counter()
for r in RULES:
    for p,v in decls(r["body"]):
        n=len(re.findall(r'(?<![\w.-])(\d*\.?\d+)px',v))
        if n: props[p]+=n
for p,c in props.most_common(): print(f"{c:4d}  {p}")
