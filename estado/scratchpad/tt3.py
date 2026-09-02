import re,os,sys
root=sys.argv[1]; LIM=float(sys.argv[2])
files=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if f.endswith('.css'): files.append(os.path.join(dp,f))
rule=re.compile(r'([^{}]+)\{([^{}]*)\}',re.S)
res=[]
for f in sorted(files):
    src=open(f,encoding='utf-8',errors='replace').read()
    for m in rule.finditer(src):
        sel=re.sub(r'/\*.*?\*/','',m.group(1),flags=re.S).strip()
        body=m.group(2)
        if not sel or sel.startswith('@'): continue
        parts=[p.strip() for p in sel.split(',')]
        def interactive(p):
            if '::' in p: return False
            toks=p.replace('>',' ').split()
            if not toks: return False
            last=toks[-1]
            if re.match(r'^(svg|b|strong|i|em|span|path|kbd|small)([.:\[]|$)',last): return False
            return bool(re.match(r'^(button|a)([.:\[]|$)',last) or 'btn' in last or 'button' in last)
        if not any(interactive(p) for p in parts): continue
        d={}
        for p in re.finditer(r'(min-height|height|min-block-size|block-size|min-width|width|min-inline-size|inline-size)\s*:\s*([^;!}]+)',body):
            d[p.group(1)]=p.group(2).strip()
        bad=[]
        for k,v in d.items():
            n=re.match(r'^(\d+(?:\.\d+)?)(px|rem)$',v)
            if not n: continue
            px=float(n.group(1))*(16 if n.group(2)=='rem' else 1)
            if px<LIM: bad.append((k,v,px))
        if bad:
            line=src[:m.start()].count('\n')+1
            res.append((f,line,parts[0][:75],bad))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]} [{r[2]}] "+", ".join(f"{k}:{v}={px:.0f}px" for k,v,px in r[3]))
