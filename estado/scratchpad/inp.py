import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f)
        src=open(p,encoding='utf-8',errors='replace').read()
        ids=set(re.findall(r'htmlFor=\{?["\{]?([^"}\s]+)',src))
        for m in re.finditer(r'<(input|select|textarea)\b([^>]*?)/?>', src, re.S):
            tag=m.group(1); attrs=m.group(2)
            if re.search(r'type=["\'](hidden)["\']',attrs): continue
            if re.search(r'aria-label|aria-labelledby',attrs): continue
            # id present and matched by a htmlFor anywhere in file?
            idm=re.search(r'\bid=\{?["\{]?([^"}\s]+)',attrs)
            if idm and (idm.group(1) in ids or 'htmlFor' in src): 
                has_id=True
            else:
                has_id=False
            if idm: continue  # has id, assume label may exist; checked separately
            line=src[:m.start()].count('\n')+1
            res.append((p,line,tag,re.sub(r'\s+',' ',m.group(0))[:150]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]} {r[3]}")
