import re,sys,collections
files={
 'styles.css':'apps/web/src/styles.css',
 'brain-legacy.css':'apps/web/src/components/brain/brain-legacy.css',
 'shift-command.css':'apps/web/src/components/brain/shift-command.css',
}
occ=collections.defaultdict(list)
for name,path in files.items():
    src=open(path,encoding='utf8').read()
    # strip comments
    src=re.sub(r'/\*.*?\*/','',src,flags=re.S)
    lines=open(path,encoding='utf8').read()
    # naive: find "selector {" blocks
    for m in re.finditer(r'([^{}@;]+)\{([^{}]*)\}',src):
        sel=' '.join(m.group(1).split())
        if not sel or sel.startswith('@'): continue
        if 'bchat' not in sel and 'brain-chat' not in sel and not re.search(r'(^|\s|,)\.md(-|\b)',sel): continue
        occ[sel].append((name,m.group(2).strip()))
for sel,v in occ.items():
    if len(v)>1:
        print('=== DUP:',sel)
        for n,b in v: print('   ',n,'::',b[:200])
