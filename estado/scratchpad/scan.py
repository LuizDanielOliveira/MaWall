import re,os,sys
def tags(src,names):
    out=[]
    for m in re.finditer(r'<('+'|'.join(names)+r')(?=[\s/>])',src):
        i=m.end(); depth=0; instr=None
        while i<len(src):
            ch=src[i]
            if instr:
                if ch=='\\': i+=2; continue
                if ch==instr: instr=None
            elif ch in '"\'`': instr=ch
            elif ch=='{': depth+=1
            elif ch=='}': depth-=1
            elif ch=='>' and depth==0:
                break
            i+=1
        out.append((m.start(),i+1,m.group(1),src[m.end():i]))
    return out
def label_spans(src):
    return [(m.start(),m.end()) for m in re.finditer(r'<label\b[\s\S]*?</label>',src)]
root=sys.argv[1]
res=[]
for dp,dn,fn in os.walk(root):
    if 'node_modules' in dp: continue
    for f in fn:
        if not f.endswith('.tsx'): continue
        p=os.path.join(dp,f); src=open(p,encoding='utf-8',errors='replace').read()
        spans=label_spans(src)
        for s,e,tag,attrs in tags(src,['input','select','textarea']):
            if re.search(r'type=["\']hidden["\']',attrs): continue
            if re.search(r'\baria-label\b|\baria-labelledby\b|\bid=',attrs): continue
            if re.search(r'tabIndex=\{-1\}',attrs): continue
            if any(a<=s<b for a,b in spans): continue
            res.append((p,src[:s].count('\n')+1,re.sub(r'\s+',' ','<'+tag+' '+attrs)[:130]))
print("TOTAL",len(res))
for r in res: print(f"{r[0]}:{r[1]}  {r[2]}")
