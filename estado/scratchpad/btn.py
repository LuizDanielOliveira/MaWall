import re,os,sys
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f)
        src=open(p,encoding='utf-8',errors='replace').read()
        # find <button ...> ... </button>
        for m in re.finditer(r'<button\b(.*?)>(.*?)</button>', src, re.S):
            attrs=m.group(1); inner=m.group(2)
            if 'aria-label' in attrs or 'aria-labelledby' in attrs or 'title=' in attrs: continue
            # strip JSX comments
            body=re.sub(r'\{/\*.*?\*/\}','',inner,flags=re.S)
            # remove nested tags
            text=re.sub(r'<[^>]*>','',body)
            text=re.sub(r'\{[^{}]*\}','',text)
            text=text.strip()
            if text: continue
            # inner has only elements/expressions -> check for icon-only heuristic
            if re.search(r'aria-label|children|\{t\(|\{label|\{title|\{\s*\w+\s*\}', body):
                # expression could be text; flag as suspect only if pure icon component
                pass
            line=src[:m.start()].count('\n')+1
            res.append((p,line,re.sub(r'\s+',' ',m.group(0))[:180]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
