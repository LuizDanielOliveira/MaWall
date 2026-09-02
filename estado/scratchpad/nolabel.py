import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f); src=open(p,encoding='utf-8',errors='replace').read()
        # spans covered by <label ...> ... </label>
        spans=[(m.start(),m.end()) for m in re.finditer(r'<label\b.*?</label>',src,re.S)]
        for m in re.finditer(r'<(input|select|textarea)\b([^>]*?)/?>',src,re.S):
            a=m.group(2)
            if re.search(r'type=["\'](hidden)["\']',a): continue
            if re.search(r'aria-label|aria-labelledby|\bid=',a): continue
            if any(s<=m.start()<e for s,e in spans): continue
            line=src[:m.start()].count('\n')+1
            res.append((p,line,re.sub(r'\s+',' ',m.group(0))[:130]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
