import json, pathlib, sys
sys.stdout.reconfigure(encoding='utf-8')
root = pathlib.Path(r'C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os')
request = json.loads(sys.stdin.read())
for item in request:
    rel = item['path']
    path = root / rel
    if '.env' in path.name or path.suffix in ('.log', '.key', '.pem'):
        raise ValueError('Sensitive or operational file excluded')
    rows = path.read_text(encoding='utf-8-sig').splitlines()
    indices = set()
    if 'ranges' in item:
        for first, last in item['ranges']:
            indices.update(range(first - 1, min(last, len(rows))))
    if 'terms' in item:
        for n, row in enumerate(rows):
            if any(term.lower() in row.lower() for term in item['terms']):
                indices.update(range(max(0,n-item.get('context',2)), min(len(rows),n+item.get('context',2)+1)))
    for n in sorted(indices):
        print(f'{rel}:{n+1}:{rows[n]}')
