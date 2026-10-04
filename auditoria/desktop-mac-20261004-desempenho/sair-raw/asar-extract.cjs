'use strict';
// Le (somente leitura) o app.asar instalado e extrai src/*.cjs e package.json para comparar com o git.
const fs = require('node:fs');
const path = require('node:path');
const [asarFile, outDir] = process.argv.slice(2);
const fd = fs.openSync(asarFile, 'r');
const head = Buffer.alloc(16);
fs.readSync(fd, head, 0, 16, 0);
const headerSize = head.readUInt32LE(4);
const jsonLen = head.readUInt32LE(12);
const json = Buffer.alloc(jsonLen);
fs.readSync(fd, json, 0, jsonLen, 16);
const header = JSON.parse(json.toString('utf8'));
const base = 8 + headerSize;
function walk(node, rel) {
  for (const [name, entry] of Object.entries(node.files || {})) {
    const r = rel ? `${rel}/${name}` : name;
    if (entry.files) { walk(entry, r); continue; }
    if (entry.unpacked) continue;
    if (!(r === 'package.json' || /^src\/[^/]+\.(cjs|ps1)$/.test(r))) continue;
    const buf = Buffer.alloc(entry.size);
    fs.readSync(fd, buf, 0, entry.size, base + Number(entry.offset));
    const out = path.join(outDir, r);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, buf);
  }
}
walk(header, '');
