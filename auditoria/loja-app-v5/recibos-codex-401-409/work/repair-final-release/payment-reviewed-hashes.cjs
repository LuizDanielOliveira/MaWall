const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const lf = s => s.replace(/\r\n/g, '\n');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const read = p => lf(fs.readFileSync(path.join(root,p),'utf8'));
function block(file,name) {
  const text = read(file), start = text.indexOf(`[freeze:${name}:start]`), end = text.indexOf(`[freeze:${name}:end]`);
  if(start < 0 || end <= start || text.indexOf(`[freeze:${name}:start]`,start+1)>=0) throw new Error('Invalid marker '+name);
  return sha(text.slice(text.indexOf('\n',start)+1,text.lastIndexOf('\n',end)+1));
}
const paymentsDir = 'services/api/src/payments';
function walk(dir) {
  return fs.readdirSync(path.join(root,dir),{withFileTypes:true}).flatMap(e => {
    const rel = dir+'/'+e.name;
    return e.isDirectory() ? walk(rel) : e.name.endsWith('.ts') && !/\.(spec|test|d)\.ts$/.test(e.name) ? [rel] : [];
  });
}
const rows = walk(paymentsDir).sort().map(p => p.slice(paymentsDir.length+1)+'\t'+sha(read(p)));
const result = {
  scope:'Reviewed saved-card extension and product-bound reward quote; not a provider certification',
  blocks:{
    cobrarCartaoSeNecessario:block('services/api/src/public-store/public-order.service.ts','cobrarCartaoSeNecessario'),
    'dto:card':block('services/api/src/public-store/dto/create-public-order.dto.ts','dto:card'),
    submit:block('apps/menu/src/App.tsx','submit'),
    'api:payment-types':block('apps/menu/src/api.ts','api:payment-types'),
  },
  paymentsManifest:{files:rows.length,sha256:sha(rows.join('\n')+'\n'),rows}
};
fs.writeFileSync(path.join(__dirname,'payment-reviewed-hashes.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({...result,paymentsManifest:{files:rows.length,sha256:result.paymentsManifest.sha256}},null,2));
