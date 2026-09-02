import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f)
        src=open(p,encoding='utf-8',errors='replace').read()
        for m in re.finditer(r'<label\b([^>]*)>(.*?)</label>', src, re.S):
            attrs=m.group(1); inner=m.group(2)
            if 'htmlFor' in attrs: continue
            if not re.search(r'<(input|select|textarea)\b',inner): continue
            if re.search(r'aria-label',inner+attrs): continue
            body=re.sub(r'\{/\*.*?\*/\}','',inner,flags=re.S)
            # remove the control tags entirely (incl nested)
            body=re.sub(r'<(input|select|textarea)\b.*?(/>|</\1>)','',body,flags=re.S)
            body=re.sub(r'<[A-Z][A-Za-z0-9_.]*\b[^<>]*/>','',body)  # icon components
            body=re.sub(r'<svg\b.*?</svg>','',body,flags=re.S)
            txt=re.sub(r'<[^>]*>','',body)
            txt=re.sub(r'\{["\'][^"\']*["\']\}','X',txt)
            txt=txt.strip()
            if txt=='' :
                line=src[:m.start()].count('\n')+1
                res.append((p,line,re.sub(r'\s+',' ',m.group(0))[:170]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
