import re,os,collections
BASE="/home/user/MaWall/restaurant-os/apps/menu/src/"
FILES=["shop-tokens.css","shop.css","shop-v2.css","shop-checkout.css","shop-rodada2.css","shop-paridade.css","error-boundary.css","shop-accessibility.css"]
def strip_comments(s):
    out=[];i=0;n=len(s)
    while i<n:
        if s[i:i+2]=="/*":
            j=s.find("*/",i+2)
            if j<0:j=n-2
            out.append("".join(c if c=="\n" else " " for c in s[i:j+2]));i=j+2
        else: out.append(s[i]);i+=1
    return "".join(out)
cssblob="".join(strip_comments(open(BASE+f,encoding="utf-8").read()) for f in FILES)
css_classes=set(re.findall(r'\.([A-Za-z_][\w-]*)',cssblob))
used=collections.defaultdict(list)
for root,d,fs in os.walk(BASE):
    if "node_modules" in root: continue
    for fn in fs:
        if not fn.endswith((".tsx",".ts")): continue
        p=os.path.join(root,fn)
        txt=open(p,encoding="utf-8").read()
        for m in re.finditer(r'className\s*=\s*(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})',txt):
            s=m.group(1) or m.group(2) or m.group(3) or ""
            s=re.sub(r'\$\{[^}]*\}',' ',s)
            for c in s.split():
                if c: used[c].append((p.replace(BASE,""),txt.count("\n",0,m.start())+1))
        # classList.add / string class arrays
        for m in re.finditer(r'classList\.(?:add|remove|toggle)\(\s*"([^"]+)"',txt):
            used[m.group(1)].append((p.replace(BASE,""),txt.count("\n",0,m.start())+1))
miss=sorted(c for c in used if c not in css_classes)
print(f"classes usadas em className (literais): {len(used)}")
print(f"SEM NENHUMA REGRA CSS: {len(miss)}")
for c in miss:
    print(f"  .{c}  <- "+", ".join(f"{a}:{b}" for a,b in used[c][:3]))
