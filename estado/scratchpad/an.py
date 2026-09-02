import re,sys,os,json
root='/home/user/MaWall/restaurant-os'
files=[l.strip() for l in open('/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/testfiles.txt') if l.strip()]
itre=re.compile(r'(^|[^.\w])(it|test)\s*(\.each\(.*?\))?\s*\(')
tot=0; noexp=[]; mockonly=[]; perfile={}
allblocks=0
for f in files:
    p=os.path.join(root,f)
    try: src=open(p,encoding='utf-8').read()
    except: continue
    lines=src.split('\n')
    # find it( starts
    starts=[i for i,l in enumerate(lines) if itre.search(l)]
    for idx,s in enumerate(starts):
        e = starts[idx+1] if idx+1<len(starts) else len(lines)
        body='\n'.join(lines[s:e])
        allblocks+=1
        exps=re.findall(r'expect\(', body)
        if not exps:
            # maybe helper assertion
            if not re.search(r'assert|\.rejects|\.resolves|toThrow|expect', body):
                noexp.append((f,s+1))
        else:
            calls=len(re.findall(r'toHaveBeenCalled|toBeCalled|toHaveBeenNthCalledWith|toHaveBeenLastCalledWith', body))
            if calls>0 and calls==len(exps):
                mockonly.append((f,s+1))
    perfile[f]=len(starts)
print('blocks',allblocks)
print('no-expect',len(noexp))
print('mock-only',len(mockonly))
json.dump({'noexp':noexp,'mockonly':mockonly,'perfile':perfile},open('/tmp/claude-0/-home-user-MaWall/9204ac41-3662-5b8d-9308-c270589a85aa/scratchpad/an.json','w'))
