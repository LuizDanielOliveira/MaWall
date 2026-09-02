import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f)
        src=open(p,encoding='utf-8',errors='replace').read()
        for m in re.finditer(r'<button\b([^>]*?)>(.*?)</button>', src, re.S):
            attrs=m.group(1); inner=m.group(2)
            if re.search(r'aria-label|aria-labelledby|title=',attrs): continue
            body=re.sub(r'\{/\*.*?\*/\}','',inner,flags=re.S).strip()
            # only self-closing JSX elements + whitespace + {" "}
            rest=re.sub(r'<[A-Z][A-Za-z0-9_.]*\b[^<>]*/>','',body)
            rest=re.sub(r'<(svg|i|span|em|b)\b[^<>]*>.*?</\1>','',rest,flags=re.S)
            rest=re.sub(r'\{"\s*"\}','',rest)
            rest=re.sub(r'\{[\'"][^\'"]*[\'"]\}','',rest)
            rest=rest.strip()
            if rest=='' and body!='':
                line=src[:m.start()].count('\n')+1
                res.append((p,line,re.sub(r'\s+',' ',m.group(0))[:200]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
