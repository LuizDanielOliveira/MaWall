import re,os,glob,json
root='/home/user/MaWall/restaurant-os/apps/web/src/lib'
tre=re.compile(r'(^|[^.\w])test\s*\(')
tot=0; grepfiles=[]; greptests=0; behavtests=0
detail=[]
for f in sorted(glob.glob(root+'/*.test.mjs')):
    src=open(f,encoding='utf-8').read()
    n=len(tre.findall(src))
    tot+=n
    reads = bool(re.search(r'readFile(Sync)?\s*\(', src))
    imports_src = bool(re.search(r"from\s+['\"]\.\.?/", src))
    if reads and not imports_src:
        grepfiles.append((os.path.basename(f),n))
        greptests+=n
    else:
        behavtests+=n
print('web test cases total:',tot)
print('pure source-grep files:',len(grepfiles),'cases:',greptests)
print('other files cases:',behavtests)
grepfiles.sort(key=lambda x:-x[1])
for a,b in grepfiles[:20]: print(b,a)
