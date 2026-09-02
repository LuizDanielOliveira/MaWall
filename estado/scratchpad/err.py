import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f)
        src=open(p,encoding='utf-8',errors='replace').read()
        for m in re.finditer(r'<(div|p|span|small|strong|section)\b([^>]*(?:class[nN]ame=[^>]*?(?:error|erro|alert|warn|invalid|danger)[^>]*?))>', src):
            attrs=m.group(2)
            if re.search(r'role=|aria-live',attrs): continue
            line=src[:m.start()].count('\n')+1
            res.append((p,line,re.sub(r'\s+',' ',m.group(0))[:120]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
