import re,sys,json,collections
BASE="/home/user/MaWall/restaurant-os/apps/menu/src/"
FILES=["shop-tokens.css","shop.css","shop-v2.css","shop-checkout.css","shop-rodada2.css","shop-paridade.css","error-boundary.css","shop-accessibility.css"]

def strip_comments(s):
    out=[];i=0;n=len(s)
    while i<n:
        if s[i:i+2]=="/*":
            j=s.find("*/",i+2)
            if j<0: j=n-2
            seg=s[i:j+2]
            out.append("".join(ch if ch=="\n" else " " for ch in seg))
            i=j+2
        else:
            out.append(s[i]);i+=1
    return "".join(out)

RULES=[]  # dict: file,line,selector,cond,decls
def walk(src, start, end, cond, fname, lines):
    i=start; buf=""; bufstart=start
    while i<end:
        c=src[i]
        if c=="{":
            prelude=" ".join(buf.split())
            depth=1;j=i+1
            while j<end and depth>0:
                if src[j]=="{":depth+=1
                elif src[j]=="}":depth-=1
                j+=1
            bstart=i+1;bend=j-1
            if prelude.startswith("@"):
                at=prelude.split()[0].lower()
                if at in ("@media","@supports","@container","@layer","@scope"):
                    nc=(cond+" && " if cond else "")+prelude
                    walk(src,bstart,bend,nc,fname,lines)
            elif prelude:
                RULES.append({"file":fname,"line":src.count("\n",0,bufstart)+1,
                              "sel":prelude,"cond":cond,"body":src[bstart:bend]})
            buf="";i=j; bufstart=j
            continue
        if c=="}":
            buf="";i+=1;bufstart=i;continue
        if c==";" and not buf.strip().startswith("@"):
            buf="";i+=1;bufstart=i;continue
        if c==";":
            buf="";i+=1;bufstart=i;continue
        if not buf.strip(): bufstart=i
        buf+=c;i+=1

for f in FILES:
    raw=open(BASE+f,encoding="utf-8").read()
    src=strip_comments(raw)
    walk(src,0,len(src),"",f,None)

def spec(sel):
    s=sel.strip()
    s=re.sub(r'::[a-zA-Z-]+(\([^)]*\))?',' PSEUDOEL ',s)
    # :not/:is/:where handled roughly
    a=len(re.findall(r'#[\w-]+',s))
    b=len(re.findall(r'\.[\w-]+',s))+len(re.findall(r'\[[^\]]*\]',s))+len(re.findall(r'(?<!:):(?!:)[a-zA-Z-]+',s))
    # :where contributes 0 -> subtract
    for m in re.finditer(r':where\(([^()]*(\([^()]*\))?[^()]*)\)',s):
        inner=m.group(1)
        b-=len(re.findall(r'\.[\w-]+',inner))+1
    c=len(re.findall(r'(?:^|[\s>+~(,])([a-zA-Z][\w-]*)',s))
    return (a,b,c)

def decls(body):
    out=[]
    depth=0;cur=""
    for ch in body:
        if ch=="{":depth+=1
        if ch=="}":depth-=1
        if ch==";" and depth==0:
            out.append(cur);cur=""
        else: cur+=ch
    out.append(cur)
    res=[]
    for d in out:
        d=d.strip()
        if not d or ":" not in d: continue
        p,_,v=d.partition(":")
        p=p.strip();v=v.strip()
        if not re.match(r'^[-a-zA-Z][-a-zA-Z0-9]*$',p): continue
        res.append((p,v))
    return res

# per-file stats
print("FILE | rules | decls | !important | sel_units | spec>=0,3,0")
perfile={}
for f in FILES:
    rs=[r for r in RULES if r["file"]==f]
    nd=0;ni=0;units=0;hi=0
    for r in rs:
        ds=decls(r["body"]); nd+=len(ds)
        ni+=sum(1 for p,v in ds if "!important" in v)
        for s in r["sel"].split(","):
            s=s.strip()
            if not s: continue
            units+=1
            sp=spec(s)
            if sp>=(0,3,0): hi+=1
    perfile[f]=(len(rs),nd,ni,units,hi)
    print(f"{f} | {len(rs)} | {nd} | {ni} | {units} | {hi}")
