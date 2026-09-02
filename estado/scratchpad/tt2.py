import re,os,sys
root=sys.argv[1]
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
        sel=m.group(1).strip()
        sel=re.sub(r'/\*.*?\*/','',sel,flags=re.S).strip()
        body=m.group(2)
        if not sel or sel.startswith('@'): continue
        parts=[p.strip() for p in sel.split(',')]
        # keep only selectors whose LAST simple part is an interactive element
        def interactive(p):
            if '::' in p: return False
            last=p.split()[-1] if p.split() else p
            last=last.split('>')[-1].strip()
            if re.search(r'\b(svg|b|strong|i|em|span|::before|::after)$',last): return False
            return bool(re.search(r'(^|[\s>])(button|a)(\[|:|\.|$)|button$|\ba$|\.ds-btn|\.btn|\[role="button"\]',p))
        if not any(interactive(p) for p in parts): continue
        vals={}
        for p in re.finditer(r'(min-height|height|min-block-size|block-size)\s*:\s*([^;!}]+)',body):
            vals[p.group(1)]=p.group(2).strip()
        bad=[]
        for k,v in vals.items():
            n=re.match(r'^(\d+(?:\.\d+)?)(px|rem)$',v)
            if not n: continue
            num=float(n.group(1)); px=num*16 if n.group(2)=='rem' else num
            if px<44: bad.append((k,v,px))
        if bad:
            line=src[:m.start()].count('\n')+1
            res.append((f,line,parts[0][:80],bad))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]} [{r[2]}] "+", ".join(f"{k}:{v}({px:.0f}px)" for k,v,px in r[3]))
