exec(open("/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/p.py").read().split("# per-file stats")[0])
import re,collections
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
# scale-sensitive props where px does not scale with user font-size
SCALE=set("""font-size line-height width height min-width max-width min-height max-height
inline-size block-size min-inline-size max-inline-size min-block-size max-block-size
padding padding-top padding-right padding-bottom padding-left padding-block padding-inline
padding-block-start padding-block-end padding-inline-start padding-inline-end
margin margin-top margin-right margin-bottom margin-left margin-block margin-inline
gap row-gap column-gap top right bottom left inset flex-basis
border-radius scroll-margin-top scroll-padding-block-end letter-spacing text-indent""".split())
hits=collections.defaultdict(list)
tot=collections.Counter(); allpx=collections.Counter()
for r in RULES:
    for p,v in decls(r["body"]):
        for m in re.finditer(r'(?<![\w.-])(\d*\.?\d+)px',v):
            allpx[r["file"]]+=1
            val=float(m.group(1))
            if p in SCALE and val>2:
                tot[r["file"]]+=1
                hits[r["file"]].append((r["line"],r["sel"][:70],p,v[:70]))
print("px total por arquivo (qualquer prop):",dict(allpx))
print("px em prop sensivel a zoom e >2px:",dict(tot))
for f in FILES:
    if f not in hits: continue
    print(f"\n=== {f} ===")
    for l,s,p,v in sorted(hits[f]): print(f"  {f}:{l}  {s}  ->  {p}: {v}")
