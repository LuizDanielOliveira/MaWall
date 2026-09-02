import re,glob,os,sys
root=sys.argv[1]
files=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if f.endswith('.css'): files.append(os.path.join(dp,f))
rule=re.compile(r'([^{}]+)\{([^{}]*)\}',re.S)
btn=re.compile(r'(button|btn|\bcta\b|chip|tab\b|icon-b|-b\b|close|toggle|action)',re.I)
res=[]
for f in sorted(files):
    src=open(f,encoding='utf-8',errors='replace').read()
    for m in rule.finditer(src):
        sel=m.group(1).strip()
        body=m.group(2)
        if sel.startswith('@'): continue
        if not btn.search(sel): continue
        vals={}
        for p in re.finditer(r'(min-height|height|min-width|width|min-block-size|block-size|min-inline-size)\s*:\s*([^;!]+)',body):
            vals[p.group(1)]=p.group(2).strip()
        bad=[]
        for k,v in vals.items():
            n=re.match(r'^(\d+(?:\.\d+)?)(px|rem)$',v)
            if not n: continue
            num=float(n.group(1))
            px=num*16 if n.group(2)=='rem' else num
            if px<44: bad.append(f"{k}:{v}")
        if bad:
            line=src[:m.start()].count('\n')+1
            res.append((f,line,sel.replace('\n',' ')[:90],', '.join(bad)))
print(len(res))
for r in res: print(f"{r[0]}:{r[1]}  [{r[2]}]  {r[3]}")
