import re,os,collections,subprocess
BASE="/home/user/MaWall/restaurant-os/apps/menu/src/"
FILES=["shop-tokens.css","shop.css","shop-v2.css","shop-checkout.css","shop-rodada2.css","shop-paridade.css","error-boundary.css","shop-accessibility.css"]
def strip_comments(s):
    out=[];i=0;n=len(s)
    while i<n:
        if s[i:i+2]=="/*":
            j=s.find("*/",i+2)
            if j<0:j=n-2
            seg=s[i:j+2];out.append("".join(c if c=="\n" else " " for c in seg));i=j+2
        else: out.append(s[i]);i+=1
    return "".join(out)
css_classes=collections.defaultdict(list)
for f in FILES:
    src=strip_comments(open(BASE+f,encoding="utf-8").read())
    # only selector regions: text before '{' at depth0/1 -- approximate: remove declaration blocks values
    for m in re.finditer(r'\.([A-Za-z_][\w-]*)',src):
        line=src.count("\n",0,m.start())+1
        css_classes[m.group(1)].append((f,line))
# tsx/ts sources
srcs=[]
for root,d,fs in os.walk(BASE):
    if "node_modules" in root: continue
    for fn in fs:
        if fn.endswith((".tsx",".ts",".html")): srcs.append(os.path.join(root,fn))
srcs.append("/home/user/MaWall/restaurant-os/apps/menu/index.html")
blob=""
for p in srcs:
    try: blob+=open(p,encoding="utf-8").read()+"\n"
    except: pass
tsx_tokens=set(re.findall(r'[A-Za-z_][\w-]*',blob))
orph=sorted(c for c in css_classes if c not in tsx_tokens)
print(f"CSS classes distintas: {len(css_classes)}")
print(f"ORFAS (nao aparecem em nenhum .ts/.tsx/.html do apps/menu): {len(orph)}")
for c in orph:
    locs=css_classes[c][:3]
    print("  ."+c+"  <- "+", ".join(f"{a}:{b}" for a,b in locs))
