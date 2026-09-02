import re,sys,json,os,collections

FILES=["shop-tokens.css","shop.css","shop-v2.css","shop-checkout.css","shop-rodada2.css","shop-paridade.css","error-boundary.css","shop-accessibility.css"]
BASE="/home/user/MaWall/restaurant-os/apps/menu/src/"

def strip_comments(s):
    out=[];i=0
    while i<len(s):
        if s[i:i+2]=="/*":
            j=s.find("*/",i+2)
            if j<0: break
            out.append(" "*(j+2-i))  # keep length
            i=j+2
        else:
            out.append(s[i]); i+=1
    return "".join(out)

def parse(path):
    raw=open(path,encoding="utf-8").read()
    src=strip_comments(raw)
    # line offsets
    rules=[]  # (selector, decls_text, line, at_context)
    stack=[]
    i=0; buf=""
    n=len(src)
    def lineof(pos): return src.count("\n",0,pos)+1
    while i<n:
        c=src[i]
        if c=="{":
            prelude=buf.strip(); buf=""
            # find matching close
            depth=1;j=i+1
            while j<n and depth>0:
                if src[j]=="{":depth+=1
                elif src[j]=="}":depth-=1
                j+=1
            body=src[i+1:j-1]
            if prelude.startswith("@"):
                atname=prelude.split()[0]
                if atname in ("@media","@supports","@container","@layer","@scope"):
                    stack.append(prelude)
                    for r in parse_block(body, src, i+1, lineof):
                        rules.append(r)
                    stack.pop()
                # @keyframes/@font-face -> skip
            else:
                pass
            i=j; continue
        buf+=c; i+=1
    return rules

def parse_block(body, full, offset, lineof):
    res=[]
    return res
