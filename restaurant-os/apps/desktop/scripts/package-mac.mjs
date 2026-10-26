#!/usr/bin/env node
// Gera o MaWall para Mac (chip Apple e Intel) a partir do Windows, dentro do Docker.
//
//   node scripts/package-mac.mjs          (Docker ligado; ~10 min na primeira vez)
//
// Saída em dist/: MaWall-<versão>-macos-arm64.zip, MaWall-<versão>-macos-x64.zip,
// macos-release.json (nome, bytes e SHA-256 de cada zip) e macos-build.json (versões das
// ferramentas e o que foi conferido). Publicar é outro passo; veja o README.
//
// Por que Docker, e não o disco do Windows: o Electron.framework do Mac é feito de links
// simbólicos (Versions/Current -> A e os atalhos da raiz). Um checkout NTFS ou um bind mount
// do Windows perde esses links, e o app sai "danificado". Por isso o app é copiado para o disco
// do contêiner, montado, assinado e zipado lá; só os zips prontos saem para dist/.
//
// No contêiner (node:22.23.4-bookworm fixado por digest), em ordem:
//   1. `npm ci` instala electron-builder e electron pelo package-lock.json versionado em
//      build/mac-builder/ (as versões repetem as do package.json; a árvore inteira, com
//      integridade de cada pacote, fica fixada), sem o binário Linux do Electron
//      (ELECTRON_SKIP_BINARY_DOWNLOAD);
//   2. electron-builder monta os dois .app e grava os fuses (baixa os zips darwin oficiais do
//      Electron dos releases do GitHub);
//   3. rcodesign (versão e SHA-256 fixados aqui e conferidos com o checksum publicado no
//      release) assina cada .app ad-hoc, por inteiro: helpers, frameworks e binário principal.
//      Sem conta da Apple: sem certificado, sem notarização e sem hardened runtime;
//   4. zip de cada .app preservando os links (zipfile do Python: a imagem não traz o zip);
//   5. o zip é aberto de novo (unzip) e é a cópia aberta que se confere: árvore idêntica à
//      assinada, todo Mach-O com assinatura ad-hoc válida (páginas e slots refeitos aqui; o
//      rcodesign verify só pode tropeçar no CMS vazio) e da arquitetura certa, CodeResources
//      batendo arquivo a arquivo, Info.plist, integridade do app.asar e fuses. Num Mac, uma assinatura quebrada no chip Apple vira "MaWall está danificado",
//      sem "Abrir Mesmo Assim"; por isso nada sai daqui sem essas provas.
// Downloads, e só eles: a imagem, os pacotes npm listados no package-lock.json, os zips
// darwin do Electron e o rcodesign. O volume Docker mawall-desktop-mac-cache guarda os três
// últimos.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, closeSync, copyFileSync, cpSync, createReadStream, existsSync, lstatSync, mkdirSync,
  openSync, readFileSync, readSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE = process.env.MAWALL_MAC_IMAGE
  || 'node:22.23.4-bookworm@sha256:63538dfe497cc29dfafdda25ada09b46db68a3f4cc205abf1f5d6bf0913f3384';
const CACHE_VOLUME = 'mawall-desktop-mac-cache';
// Manifesto e lockfile das ferramentas do build, relativos à raiz do app (apps/desktop). O
// pnpm-lock.yaml do monorepo não serve aqui: o build roda com npm, no Linux do contêiner, numa
// cópia do app sem o workspace. Sem lockfile, cada build resolveria de novo as ~280
// dependências do electron-builder, e dois builds da mesma versão poderiam usar ferramentas
// diferentes sem ninguém ver.
const BUILDER_DIR = 'build/mac-builder';
const RCODESIGN = Object.freeze({
  version: '0.29.0',
  asset: 'apple-codesign-0.29.0-x86_64-unknown-linux-musl.tar.gz',
  // Do SHA256SUMS do release apple-codesign/0.29.0 (github.com/indygreg/apple-platform-rs).
  sha256: 'dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002',
});
const ARCHES = Object.freeze({
  // Pasta que o electron-builder usa para cada arquitetura e o cputype do Mach-O.
  arm64: { outDir: 'mac-arm64', cputype: 0x0100000c, fileToken: 'arm64' },
  x64: { outDir: 'mac', cputype: 0x01000007, fileToken: 'x86_64' },
});
const MIN_MACOS = '13.0';
const FUSE_INDEX = Object.freeze({
  runAsNode: 0, enableCookieEncryption: 1, enableNodeOptionsEnvironmentVariable: 2,
  enableNodeCliInspectArguments: 3, enableEmbeddedAsarIntegrityValidation: 4, onlyLoadAppFromAsar: 5,
  loadBrowserProcessSpecificV8Snapshot: 6, grantFileProtocolExtraPrivileges: 7,
});
const FUSE_SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const CS_ADHOC = 0x2;
const CS_RUNTIME = 0x10000;

function fail(message) {
  console.error(`package-mac: ${message}`);
  process.exit(1);
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Versões exatas do electron e do electron-builder, lidas das devDependencies do app. */
function toolPins(pkg) {
  const pins = { electron: pkg.devDependencies.electron, 'electron-builder': pkg.devDependencies['electron-builder'] };
  for (const [name, pin] of Object.entries(pins)) if (!/^\d+\.\d+\.\d+$/.test(pin)) fail(`${name} precisa de versão exata no package.json (${pin}).`);
  return pins;
}

/**
 * Confere build/mac-builder antes de instalar. O `npm ci` já recusa um lockfile fora de
 * sincronia com o próprio manifesto, mas não sabe das versões do app: sem esta conferência,
 * subir o Electron no package.json e esquecer o lockfile geraria o Mac com o Electron antigo.
 * O SHA-256 vai para o macos-build.json; é calculado com LF porque o checkout do Windows
 * pode entregar o arquivo com CRLF, e o recibo precisa ser o mesmo nos dois sistemas.
 */
function checkBuilderTools(root, pins) {
  const dir = path.join(root, BUILDER_DIR);
  const manifest = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lockText = readFileSync(path.join(dir, 'package-lock.json'), 'utf8').replace(/\r\n/g, '\n');
  const lock = JSON.parse(lockText);
  const declared = manifest.devDependencies || {};
  if (manifest.dependencies || Object.keys(declared).sort().join() !== Object.keys(pins).sort().join()) {
    fail(`${BUILDER_DIR}/package.json deve declarar só ${Object.keys(pins).join(' e ')} em devDependencies.`);
  }
  for (const [name, pin] of Object.entries(pins)) {
    if (declared[name] !== pin) fail(`${BUILDER_DIR}/package.json pede ${name} ${declared[name]}, e o app usa ${pin}.`);
    const locked = lock.packages?.[`node_modules/${name}`]?.version;
    if (locked !== pin) fail(`${BUILDER_DIR}/package-lock.json fixa ${name} ${locked}, e o app usa ${pin}. Gere o lockfile de novo (README).`);
  }
  const packages = Object.keys(lock.packages || {}).filter(Boolean).length;
  return { dir, lockSha256: sha256(lockText), packages };
}

// ---------------------------------------------------------------------------------------------
// Fora do contêiner (Windows): sobe o Docker e confere o que voltou.

async function fileSha256(target) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest('hex');
}

async function host() {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  // Falha aqui, antes de subir o Docker, se o lockfile não acompanha as versões do app.
  checkBuilderTools(root, toolPins(pkg));
  const dist = path.join(root, 'dist');
  mkdirSync(dist, { recursive: true });
  for (const name of readdirSync(dist)) {
    if (/^MaWall-.*-macos-(arm64|x64)\.zip$|^macos-(build|release)\.json$/.test(name)) rmSync(path.join(dist, name));
  }

  // A fonte entra só leitura e o trabalho todo fica no disco do contêiner; dist/ recebe só os
  // zips já conferidos. O volume de cache poupa baixar tudo de novo numa segunda geração.
  const docker = spawnSync('docker', ['run', '--rm',
    '--mount', `type=bind,source=${path.resolve(root)},target=/src,readonly`,
    '--mount', `type=bind,source=${path.resolve(dist)},target=/out`,
    '--mount', `type=volume,source=${CACHE_VOLUME},target=/cache`,
    '-e', `MAWALL_MAC_IMAGE=${IMAGE}`,
    IMAGE, 'node', '/src/scripts/package-mac.mjs', '--inside'], { stdio: 'inherit' });
  if (docker.error) fail(`não consegui rodar o Docker (${docker.error.message}).`);
  if (docker.status !== 0) fail(`o build no contêiner falhou (saída ${docker.status}).`);

  // A cópia para o Windows passa por um bind mount: medir de novo do lado de cá.
  const build = JSON.parse(readFileSync(path.join(dist, 'macos-build.json'), 'utf8'));
  if (build.version !== pkg.version) fail(`o contêiner gerou ${build.version}, o package.json diz ${pkg.version}.`);
  const release = {
    schema: 1, platform: 'macos', channel: /-/.test(pkg.version) ? 'piloto' : 'estavel', version: pkg.version,
    builtAt: build.builtAt, publishedAt: null, signed: false, adhoc: true, minimumSystemVersion: MIN_MACOS,
  };
  for (const arch of Object.keys(ARCHES)) {
    const { name, bytes, sha256: expected } = build[arch];
    const file = path.join(dist, name);
    const size = statSync(file).size;
    const digest = await fileSha256(file);
    if (size !== bytes || digest !== expected) fail(`${name} mudou na cópia para o Windows (${size} bytes, ${digest}).`);
    release[arch] = { name, bytes, sha256: digest };
  }
  writeFileSync(path.join(dist, 'macos-release.json'), `${JSON.stringify(release, null, 2)}\n`);
  console.log(`\nPronto em ${path.relative(process.cwd(), dist) || '.'}:`);
  console.log(JSON.stringify(release, null, 2));
}

// ---------------------------------------------------------------------------------------------
// Dentro do contêiner (Linux).

function run(cmd, args, options = {}, shown = args) {
  console.log(`\n$ ${[cmd, ...shown].join(' ')}`);
  const result = spawnSync(cmd, args, { stdio: 'inherit', ...options });
  if (result.error) fail(`${cmd}: ${result.error.message}`);
  if (result.status !== 0) fail(`${path.basename(cmd)} saiu com ${result.status ?? result.signal}.`);
}

function capture(cmd, args) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: result.status, out: `${result.stdout || ''}${result.stderr || ''}`.trim() };
}

/** Pastas 0755 e arquivos 0644: o bind mount do Windows mostra tudo como executável, e o asar
 * guardaria esse bit em cada arquivo. */
function normalizeModes(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) { chmodSync(target, 0o755); normalizeModes(target); } else if (entry.isFile()) chmodSync(target, 0o644);
  }
}

async function download(url) {
  const response = await fetch(url);
  if (!response.ok) fail(`${url} respondeu ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

async function setupRcodesign() {
  const base = `https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/${RCODESIGN.version}`;
  // O SHA-256 fixado aqui precisa ser o mesmo que o release publica: se o release for
  // refeito com outro arquivo, o build para em vez de assinar com um binário desconhecido.
  const published = (await download(`${base}/${RCODESIGN.asset}.sha256`)).toString('utf8').trim().split(/\s+/)[0];
  if (published !== RCODESIGN.sha256) fail(`o checksum publicado do rcodesign (${published}) não é o fixado.`);
  const dir = '/cache/rcodesign';
  mkdirSync(dir, { recursive: true });
  const tarball = path.join(dir, RCODESIGN.asset);
  if (!existsSync(tarball) || sha256(readFileSync(tarball)) !== RCODESIGN.sha256) {
    console.log(`\nBaixando ${RCODESIGN.asset}…`);
    const body = await download(`${base}/${RCODESIGN.asset}`);
    if (sha256(body) !== RCODESIGN.sha256) fail(`o ${RCODESIGN.asset} baixado não confere com o SHA-256 fixado.`);
    writeFileSync(`${tarball}.partial`, body);
    renameSync(`${tarball}.partial`, tarball);
  }
  if (sha256(readFileSync(tarball)) !== RCODESIGN.sha256) fail('o rcodesign em cache não confere com o SHA-256 fixado.');
  mkdirSync('/tools', { recursive: true });
  run('tar', ['-xzf', tarball, '-C', '/tools']);
  const bin = `/tools/apple-codesign-${RCODESIGN.version}-x86_64-unknown-linux-musl/rcodesign`;
  const version = capture(bin, ['--version']).out;
  if (version !== `apple-codesign ${RCODESIGN.version}`) fail(`rcodesign respondeu "${version}".`);
  return bin;
}

// Tipos do .icns e o lado em pixels do PNG de cada um (16 a 512 em 1x e 2x, mais o 1024).
const ICNS_TYPES = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512],
  ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];

/** .icns a partir do assets/icon-mac.png (1024 px): reduções pelo ImageMagick da imagem, sem
 * data nos PNG, e o 1024 entra como está. */
function buildIcns(source, dir) {
  const png = readFileSync(source);
  if (png.readUInt32BE(16) !== 1024 || png.readUInt32BE(20) !== 1024) fail('assets/icon-mac.png precisa ter 1024 × 1024 px.');
  mkdirSync(dir, { recursive: true });
  const bySize = new Map([[1024, png]]);
  for (const [, size] of ICNS_TYPES) {
    if (bySize.has(size)) continue;
    const out = path.join(dir, `${size}.png`);
    run('convert', [source, '-filter', 'Lanczos', '-resize', `${size}x${size}`, '-strip',
      '-define', 'png:exclude-chunks=date,time', `PNG32:${out}`]);
    const small = readFileSync(out);
    if (small.readUInt32BE(16) !== size || small.readUInt32BE(20) !== size) fail(`a redução para ${size} px saiu com outro tamanho.`);
    bySize.set(size, small);
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, 'latin1');
    head.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([head, data]);
  };
  const body = Buffer.concat(ICNS_TYPES.map(([type, size]) => chunk(type, bySize.get(size))));
  const bytes = chunk('icns', body);
  const file = path.join(dir, 'icon.icns');
  writeFileSync(file, bytes);
  return { file, bytes, sizes: ICNS_TYPES.map(([type, size]) => `${type}:${size}`),
    imagemagick: capture('convert', ['-version']).out.split('\n')[0] };
}

// Zip com links simbólicos como links (modo S_IFLNK nos atributos Unix, que o Arquivador do
// macOS e o unzip respeitam), pastas como entradas próprias e o bit de execução preservado.
const ZIP_PY = String.raw`
import os, shutil, stat, sys, time, zipfile
src, dest = os.path.abspath(sys.argv[1]), sys.argv[2]
base = os.path.dirname(src)
def info(p, suffix=''):
    st = os.lstat(p)
    zi = zipfile.ZipInfo(os.path.relpath(p, base).replace(os.sep, '/') + suffix, time.gmtime(st.st_mtime)[:6])
    zi.create_system = 3
    zi.external_attr = (st.st_mode & 0xFFFF) << 16
    return zi, st
with zipfile.ZipFile(dest, 'w', zipfile.ZIP_DEFLATED, allowZip64=True, strict_timestamps=False) as zf:
    def add(p):
        st = os.lstat(p)
        if stat.S_ISLNK(st.st_mode):
            zi, _ = info(p)
            zi.compress_type = zipfile.ZIP_STORED
            zf.writestr(zi, os.readlink(p).encode('utf-8'))
        elif stat.S_ISDIR(st.st_mode):
            zi, _ = info(p, '/')
            zi.external_attr |= 0x10
            zi.compress_type = zipfile.ZIP_STORED
            zf.writestr(zi, b'')
            for name in sorted(os.listdir(p)):
                add(os.path.join(p, name))
        elif stat.S_ISREG(st.st_mode):
            zi, _ = info(p)
            zi.compress_type = zipfile.ZIP_DEFLATED
            with open(p, 'rb') as f, zf.open(zi, 'w') as out:
                shutil.copyfileobj(f, out, 1 << 20)
        else:
            raise SystemExit('tipo de arquivo inesperado: ' + p)
    add(src)
`;

/** Foto da árvore: tipo, destino dos links, bit de execução, tamanho e SHA-256 de cada arquivo. */
function snapshot(dir) {
  const out = new Map();
  (function walk(rel) {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const relPath = rel ? `${rel}/${name}` : name;
      const target = path.join(dir, relPath);
      const st = lstatSync(target);
      if (st.isSymbolicLink()) out.set(relPath, `link ${readlinkSync(target)}`);
      else if (st.isDirectory()) { out.set(relPath, 'dir'); walk(relPath); } else if (st.isFile()) {
        out.set(relPath, `file ${st.mode & 0o111 ? 'x' : '-'} ${st.size} ${sha256(readFileSync(target))}`);
      } else out.set(relPath, 'other');
    }
  })('');
  return out;
}

// --- plist XML (Info.plist do electron-builder e CodeResources do rcodesign) -----------------

function parsePlist(text) {
  if (text.startsWith('bplist')) throw new Error('plist binário');
  const body = text.replace(/<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<!--[\s\S]*?-->/g, '');
  const tokens = [];
  for (const m of body.matchAll(/<(\/?)([A-Za-z]+)[^>]*?(\/?)>|([^<]+)/g)) {
    tokens.push(m[4] !== undefined ? { text: m[4] } : { close: m[1] === '/', name: m[2], empty: m[3] === '/' });
  }
  const unescape = (s) => s.replace(/&(lt|gt|quot|apos|amp);/g, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e]);
  let i = 0;
  const skip = () => { while (tokens[i] && tokens[i].text !== undefined && !tokens[i].text.trim()) i += 1; };
  const textUntil = (name) => {
    let s = '';
    while (!(tokens[i].close && tokens[i].name === name)) { s += tokens[i].text ?? ''; i += 1; }
    i += 1;
    return s;
  };
  const value = () => {
    skip();
    const t = tokens[i++];
    if (t.empty) return { true: true, false: false, dict: {}, array: [], string: '', data: Buffer.alloc(0) }[t.name];
    switch (t.name) {
      case 'plist': { const v = value(); skip(); i += 1; return v; }
      case 'dict': {
        const o = Object.create(null);
        for (;;) {
          skip();
          if (tokens[i].close) { i += 1; return o; }
          i += 1;
          const key = unescape(textUntil('key'));
          o[key] = value();
        }
      }
      case 'array': {
        const a = [];
        for (;;) { skip(); if (tokens[i].close) { i += 1; return a; } a.push(value()); }
      }
      case 'string': return unescape(textUntil('string'));
      case 'data': return Buffer.from(textUntil('data').replace(/\s+/g, ''), 'base64');
      case 'integer': case 'real': return Number(textUntil(t.name));
      case 'date': return textUntil('date');
      default: throw new Error(`plist: <${t.name}> inesperado`);
    }
  };
  return value();
}

const readPlist = (file) => parsePlist(readFileSync(file, 'utf8'));

// --- Mach-O e assinatura -------------------------------------------------------------------

function machOMagic(file) {
  const fd = openSync(file, 'r');
  const head = Buffer.alloc(8);
  const read = readSync(fd, head, 0, 8, 0);
  closeSync(fd);
  if (read < 8) return false;
  if (head.readUInt32LE(0) === 0xfeedfacf || head.readUInt32LE(0) === 0xfeedface) return true;
  // 0xcafebabe também abre classes Java; um Mach-O universal tem poucas fatias.
  return head.readUInt32BE(0) === 0xcafebabe && head.readUInt32BE(4) > 0 && head.readUInt32BE(4) < 16;
}

const HASHES = { 1: 'sha1', 2: 'sha256', 3: 'sha256', 4: 'sha384' };
// Slots especiais amarrados a blobs da própria assinatura: requisitos, entitlements, entitlements DER.
const BLOB_SLOTS = [2, 5, 7];

/**
 * Lê a assinatura de uma fatia Mach-O e refaz as contas que o macOS faz numa assinatura
 * ad-hoc (que não tem criptografia, só hashes): cada página do código até codeLimit e os slots
 * especiais dos blobs. Os slots de Info.plist (1) e CodeResources (3) ficam para quem conhece
 * o bundle. Necessário porque o `rcodesign verify` 0.29.0 tropeça no blob CMS vazio de toda
 * assinatura ad-hoc e para antes de conferir qualquer hash.
 */
function parseSlice(b) {
  const cputype = b.readUInt32LE(4);
  const ncmds = b.readUInt32LE(16);
  let p = b.readUInt32LE(0) === 0xfeedfacf ? 32 : 28;
  let sig = null;
  for (let n = 0; n < ncmds; n += 1) {
    const cmd = b.readUInt32LE(p);
    if (cmd === 0x1d) sig = { off: b.readUInt32LE(p + 8), size: b.readUInt32LE(p + 12) };
    p += b.readUInt32LE(p + 4);
  }
  const slice = { cputype, signed: false, cds: [], cmsBytes: 0, issues: [] };
  if (!sig) return slice;
  const sb = b.subarray(sig.off, sig.off + sig.size);
  if (sb.readUInt32BE(0) !== 0xfade0cc0) return slice;
  slice.signed = true;
  const blobs = new Map();
  const cdBlobs = [];
  for (let n = 0; n < sb.readUInt32BE(8); n += 1) {
    const type = sb.readUInt32BE(12 + n * 8);
    const off = sb.readUInt32BE(16 + n * 8);
    const blob = sb.subarray(off, off + sb.readUInt32BE(off + 4));
    blobs.set(type, blob);
    if (type === 0x10000) slice.cmsBytes = blob.length;
    if ((type === 0 || (type >= 0x1000 && type < 0x1005)) && blob.readUInt32BE(0) === 0xfade0c02) cdBlobs.push(blob);
  }
  for (const blob of cdBlobs) {
    const version = blob.readUInt32BE(8);
    const hashOffset = blob.readUInt32BE(16);
    const identOffset = blob.readUInt32BE(20);
    const nSpecialSlots = blob.readUInt32BE(24);
    const nCodeSlots = blob.readUInt32BE(28);
    const codeLimit = blob.readUInt32BE(32) || (version >= 0x20300 ? Number(blob.readBigUInt64BE(56)) : 0);
    const hashSize = blob[36];
    const algorithm = HASHES[blob[37]];
    const pageSize = blob[39] ? 2 ** blob[39] : codeLimit;
    const digest = (data) => createHash(algorithm).update(data).digest().subarray(0, hashSize);
    const special = (slot) => blob.subarray(hashOffset - slot * hashSize, hashOffset - (slot - 1) * hashSize);
    const zero = Buffer.alloc(hashSize);
    if (codeLimit !== sig.off) slice.issues.push(`codeLimit ${codeLimit} não é o início da assinatura (${sig.off})`);
    if (nCodeSlots !== Math.ceil(codeLimit / pageSize)) slice.issues.push(`${nCodeSlots} páginas para ${codeLimit} bytes`);
    for (let k = 0; k < nCodeSlots; k += 1) {
      const page = b.subarray(k * pageSize, Math.min((k + 1) * pageSize, codeLimit));
      if (digest(page).compare(blob.subarray(hashOffset + k * hashSize, hashOffset + (k + 1) * hashSize)) !== 0) {
        slice.issues.push(`página ${k} não confere (${algorithm})`);
        break;
      }
    }
    for (let slot = 1; slot <= nSpecialSlots; slot += 1) {
      if (slot === 1 || slot === 3) continue;
      const expected = BLOB_SLOTS.includes(slot) && blobs.has(slot) ? digest(blobs.get(slot)) : zero;
      if (special(slot).compare(expected) !== 0) slice.issues.push(`slot especial ${slot} não confere`);
    }
    slice.cds.push({
      flags: blob.readUInt32BE(12),
      identifier: blob.toString('utf8', identOffset, blob.indexOf(0, identOffset)),
      algorithm,
      hashSize,
      nSpecialSlots,
      special,
      digest,
      zero,
      cdhash: createHash(algorithm).update(blob).digest().subarray(0, 20).toString('hex'),
    });
  }
  return slice;
}

// O `rcodesign verify` 0.29.0 falha em toda assinatura ad-hoc ao ler o blob CMS vazio (8 bytes,
// o mesmo que o codesign da Apple grava) e avisa que o próprio verify não é confiável. Essas
// linhas, e só elas, são toleradas, e só quando o CMS está mesmo vazio; os hashes são
// conferidos por parseSlice.
const RCODESIGN_ADHOC_NOISE = [
  /known to be buggy/,
  /^CMS error: missing further values \(at position 0\)$/,
  /^Error: problems reported during verification$/,
];

function parseMachO(file) {
  const b = readFileSync(file);
  if (b.readUInt32BE(0) !== 0xcafebabe) return [parseSlice(b)];
  const slices = [];
  for (let n = 0; n < b.readUInt32BE(4); n += 1) {
    const off = b.readUInt32BE(8 + n * 20 + 8);
    slices.push(parseSlice(b.subarray(off, off + b.readUInt32BE(8 + n * 20 + 12))));
  }
  return slices;
}

/** Onde mora cada parte de um bundle: raiz das assinaturas, executável e Info.plist. */
function bundleLayout(bundle) {
  if (bundle.endsWith('.framework')) {
    const root = path.join(bundle, 'Versions', readlinkSync(path.join(bundle, 'Versions/Current')));
    return { root, exe: path.join(root, path.basename(bundle, '.framework')), plist: path.join(root, 'Resources/Info.plist') };
  }
  const root = path.join(bundle, 'Contents');
  const plist = path.join(root, 'Info.plist');
  return { root, exe: path.join(root, 'MacOS', readPlist(plist).CFBundleExecutable), plist };
}

function verifyApp({ app, arch, rcodesign, pkg, tree, icns }) {
  const spec = ARCHES[arch];
  const problems = [];
  const files = [...tree].filter(([, kind]) => kind.startsWith('file ')).map(([rel]) => rel);
  const bundles = [...tree].filter(([rel, kind]) => kind === 'dir' && /\.(app|framework)$/.test(rel)).map(([rel]) => rel);
  const mainExes = new Set();
  for (const rel of ['', ...bundles]) {
    try { mainExes.add(path.relative(app, bundleLayout(rel ? path.join(app, rel) : app).exe)); } catch {}
  }
  const machO = [];

  // Cada Mach-O: arquitetura certa, assinatura ad-hoc sem hardened runtime, páginas e slots
  // conferidos, e o rcodesign verify sem nada além do tropeço conhecido no CMS vazio.
  for (const rel of files) {
    const file = path.join(app, rel);
    if (!machOMagic(file)) continue;
    const slices = parseMachO(file);
    const entry = { path: rel, arches: [], flags: [], identifier: null, bytes: statSync(file).size };
    for (const slice of slices) {
      entry.arches.push(Object.entries(ARCHES).find(([, s]) => s.cputype === slice.cputype)?.[0] || `cpu 0x${slice.cputype.toString(16)}`);
      if (!slice.signed || !slice.cds.length) { problems.push(`${rel}: sem assinatura`); continue; }
      for (const issue of slice.issues) problems.push(`${rel}: ${issue}`);
      for (const cd of slice.cds) {
        entry.flags.push(`0x${cd.flags.toString(16)}`);
        entry.identifier = cd.identifier;
        if (!(cd.flags & CS_ADHOC)) problems.push(`${rel}: assinatura não é ad-hoc (flags 0x${cd.flags.toString(16)})`);
        // Hardened runtime com assinatura ad-hoc: a validação de bibliotecas exige o mesmo Team
        // ID, que o ad-hoc não tem, e o app não carregaria os próprios frameworks.
        if (cd.flags & CS_RUNTIME) problems.push(`${rel}: hardened runtime ligado em assinatura ad-hoc`);
        if (!mainExes.has(rel)) {
          for (const slot of [1, 3]) {
            if (cd.nSpecialSlots >= slot && cd.special(slot).compare(cd.zero) !== 0) problems.push(`${rel}: slot ${slot} preenchido fora de um bundle`);
          }
        }
      }
      if (slice.cmsBytes > 8) problems.push(`${rel}: assinatura CMS inesperada (${slice.cmsBytes} bytes)`);
    }
    if (!entry.arches.includes(arch)) problems.push(`${rel}: sem fatia ${arch} (${entry.arches.join(', ')})`);
    entry.file = capture('file', ['-b', file]).out;
    if (!entry.file.includes(spec.fileToken)) problems.push(`${rel}: file diz "${entry.file}"`);
    const verified = capture(rcodesign, ['verify', file]);
    const unexpected = verified.code === 0 ? []
      : verified.out.split('\n').map((line) => line.trim()).filter(Boolean).filter((line) => !RCODESIGN_ADHOC_NOISE.some((re) => re.test(line)));
    if (unexpected.length || (verified.code !== 0 && slices.some((slice) => slice.cmsBytes > 8))) {
      problems.push(`${rel}: rcodesign verify: ${unexpected.slice(0, 3).join(' | ') || verified.out}`);
    }
    entry.rcodesignVerify = verified.code === 0 ? 'ok' : 'só o tropeço conhecido no CMS vazio do ad-hoc';
    machO.push(entry);
  }
  if (machO.length < 5) problems.push(`só ${machO.length} Mach-O encontrados`);
  for (const rel of mainExes) if (!machO.some((entry) => entry.path === rel)) problems.push(`${rel}: executável principal não é Mach-O`);

  // Cada bundle (o app, os helpers e os frameworks): CodeResources bate arquivo a arquivo e o
  // executável principal amarra Info.plist (slot 1) e CodeResources (slot 3).
  const cdhashesOf = (target) => {
    const file = lstatSync(target).isDirectory() ? bundleLayout(target).exe : target;
    return parseMachO(file).flatMap((slice) => slice.cds.map((cd) => cd.cdhash));
  };
  let resources = 0;
  for (const rel of ['', ...bundles]) {
    const bundle = rel ? path.join(app, rel) : app;
    const name = rel || path.basename(app);
    let layout;
    try { layout = bundleLayout(bundle); } catch (error) { problems.push(`${name}: ${error.message}`); continue; }
    const codeResources = path.join(layout.root, '_CodeSignature/CodeResources');
    if (!existsSync(codeResources)) { problems.push(`${name}: sem _CodeSignature/CodeResources`); continue; }
    const files2 = readPlist(codeResources).files2 || {};
    for (const [key, entry] of Object.entries(files2)) {
      resources += 1;
      const target = path.join(layout.root, key);
      let st = null;
      try { st = lstatSync(target); } catch {}
      if (!st) { if (!entry.optional) problems.push(`${name}: falta ${key}`); continue; }
      if (entry.symlink !== undefined) {
        if (!st.isSymbolicLink() || readlinkSync(target) !== entry.symlink) problems.push(`${name}: link ${key} diferente`);
      } else if (entry.cdhash) {
        if (!cdhashesOf(target).includes(entry.cdhash.toString('hex'))) problems.push(`${name}: cdhash de ${key} não confere`);
      } else if (entry.hash2) {
        if (!st.isFile() || createHash('sha256').update(readFileSync(target)).digest().compare(entry.hash2) !== 0) problems.push(`${name}: hash de ${key} não confere`);
      } else problems.push(`${name}: entrada ${key} sem hash`);
    }
    // Os helpers só têm o executável e o Info.plist, então o CodeResources deles vem vazio.
    if (!rel && !Object.keys(files2).length) problems.push(`${name}: CodeResources vazio`);
    const plistBytes = readFileSync(layout.plist);
    const resourcesBytes = readFileSync(codeResources);
    for (const slice of parseMachO(layout.exe)) {
      for (const cd of slice.cds) {
        if (cd.nSpecialSlots < 3) { problems.push(`${name}: executável sem slots de Info.plist e CodeResources`); continue; }
        if (cd.special(1).compare(cd.digest(plistBytes)) !== 0) problems.push(`${name}: Info.plist não confere com a assinatura`);
        if (cd.special(3).compare(cd.digest(resourcesBytes)) !== 0) problems.push(`${name}: CodeResources não confere com a assinatura`);
      }
    }
  }

  // O app em si: identidade, versão, macOS mínimo, integridade do app.asar e fuses.
  const info = readPlist(path.join(app, 'Contents/Info.plist'));
  const expect = { CFBundleIdentifier: pkg.build.appId, CFBundleExecutable: pkg.build.productName,
    CFBundleShortVersionString: pkg.version, LSMinimumSystemVersion: MIN_MACOS };
  for (const [key, value] of Object.entries(expect)) if (info[key] !== value) problems.push(`Info.plist ${key} = ${info[key]}, esperado ${value}`);
  const mainExe = path.join(app, 'Contents/MacOS', info.CFBundleExecutable);
  const mainIds = parseMachO(mainExe).flatMap((s) => s.cds.map((cd) => cd.identifier));
  if (!mainIds.every((id) => id === pkg.build.appId)) problems.push(`identificador da assinatura: ${mainIds.join(', ')}`);
  const iconFile = path.join(app, 'Contents/Resources', String(info.CFBundleIconFile || ''));
  if (!existsSync(iconFile) || sha256(readFileSync(iconFile)) !== sha256(icns)) problems.push(`ícone ${info.CFBundleIconFile} não é o .icns gerado`);
  const integrity = info.ElectronAsarIntegrity?.['Resources/app.asar'];
  const asar = readFileSync(path.join(app, 'Contents/Resources/app.asar'));
  const header = asar.toString('utf8', 16, 16 + asar.readUInt32LE(12));
  if (!integrity || integrity.algorithm !== 'SHA256' || integrity.hash !== sha256(header)) problems.push('ElectronAsarIntegrity não confere com o app.asar');
  const framework = readFileSync(path.join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework'));
  const at = framework.indexOf(FUSE_SENTINEL);
  const fuses = {};
  if (at < 0 || framework.indexOf(FUSE_SENTINEL, at + 1) >= 0) problems.push('fio de fuses não encontrado (ou repetido)');
  else {
    const wire = framework.subarray(at + FUSE_SENTINEL.length + 2, at + FUSE_SENTINEL.length + 2 + framework[at + FUSE_SENTINEL.length + 1]).toString('latin1');
    for (const [fuse, enabled] of Object.entries(pkg.build.electronFuses)) {
      fuses[fuse] = wire[FUSE_INDEX[fuse]];
      if (wire[FUSE_INDEX[fuse]] !== (enabled ? '1' : '0')) problems.push(`fuse ${fuse} = "${wire[FUSE_INDEX[fuse]]}"`);
    }
  }
  return { problems, machO, bundles: bundles.length + 1, resources, fuses,
    info: Object.fromEntries(Object.keys(expect).map((key) => [key, info[key]])) };
}

async function inside() {
  const pkg = JSON.parse(readFileSync('/src/package.json', 'utf8'));
  const { version } = pkg;
  const pins = toolPins(pkg);
  const tools = checkBuilderTools('/src', pins);

  // 1. Cópia para o disco do contêiner: só o que o electron-builder empacota.
  const work = '/build/app';
  rmSync('/build', { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  for (const entry of ['package.json', 'src', 'assets']) cpSync(path.join('/src', entry), path.join(work, entry), { recursive: true });
  normalizeModes(work);

  // As ferramentas entram por `npm ci` numa pasta à parte, com o manifesto e o lockfile de
  // build/mac-builder: a árvore é exatamente a do lockfile, com a integridade de cada pacote
  // conferida, e o `npm ci` para se o lockfile não bater com o manifesto. Depois a árvore
  // vai para o lado do app, onde o electron-builder a procura. A cópia do app continua sem
  // lockfile, como no beta.4: o electron-builder segue detectando o npm pelo ambiente.
  const toolsDir = '/build/tools';
  mkdirSync(toolsDir, { recursive: true });
  for (const name of ['package.json', 'package-lock.json']) copyFileSync(path.join(tools.dir, name), path.join(toolsDir, name));
  run('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], {
    cwd: toolsDir, env: { ...process.env, ELECTRON_SKIP_BINARY_DOWNLOAD: '1', npm_config_cache: '/cache/npm', npm_config_update_notifier: 'false' },
  });
  renameSync(path.join(toolsDir, 'node_modules'), path.join(work, 'node_modules'));
  for (const [name, pin] of Object.entries(pins)) {
    const installed = JSON.parse(readFileSync(path.join(work, 'node_modules', name, 'package.json'), 'utf8')).version;
    if (installed !== pin) fail(`${name} instalado ${installed}, esperado ${pin}.`);
  }
  if (existsSync(path.join(work, 'node_modules/electron/dist'))) fail('o npm baixou o Electron do Linux, que não deveria.');

  // 2. Os dois .app. identity null: o electron-builder não assina (nem saberia, fora do macOS).
  // npmRebuild desligado porque o app não tem dependência de produção: nada a recompilar, e
  // assim o electron-builder não busca headers do Electron. O ícone vai pronto em .icns:
  // de PNG, o electron-builder 26 baixaria um conversor à parte (electron-builder-binaries,
  // icons@1.2.3), fora do que foi combinado; a pasta vazia em ELECTRON_BUILDER_ICONS_TOOLSET_DIR
  // faz qualquer conversão que sobrar falhar em vez de baixar. XDG_CACHE_HOME é de onde o
  // electron-builder 26 tira a pasta dos zips do Electron (/cache/electron, no volume).
  const icns = buildIcns(path.join(work, 'assets/icon-mac.png'), '/build/icon');
  mkdirSync('/build/no-icons-toolset', { recursive: true });
  const builderArgs = ['--mac', 'dir', '--arm64', '--x64', '--publish', 'never', '--config.npmRebuild=false', `--config.mac.icon=${icns.file}`];
  console.log(`\n$ electron-builder ${builderArgs.join(' ')}`);
  const builder = spawnSync(path.join(work, 'node_modules/.bin/electron-builder'), builderArgs, {
    cwd: work, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false', XDG_CACHE_HOME: '/cache',
      ELECTRON_BUILDER_CACHE: '/cache/electron-builder', ELECTRON_BUILDER_ICONS_TOOLSET_DIR: '/build/no-icons-toolset' },
  });
  const builderLog = `${builder.stdout || ''}${builder.stderr || ''}`;
  process.stdout.write(builderLog);
  if (builder.status !== 0) fail(`electron-builder saiu com ${builder.status ?? builder.signal}.`);
  // Só os zips do Electron podem vir da rede; qualquer outro download reprova o build.
  const downloads = [...builderLog.matchAll(/download\w*\s+label=(\S+)/g)].map((m) => m[1]);
  const foreign = [...new Set(downloads.filter((label) => label !== 'electron'))];
  if (foreign.length) fail(`o electron-builder baixou algo fora do combinado: ${foreign.join(', ')}.`);

  // 3-5. Assinar, zipar, abrir de novo e conferir a cópia aberta.
  const rcodesign = await setupRcodesign();
  const result = {
    version, builtAt: new Date().toISOString(), image: process.env.MAWALL_MAC_IMAGE || null, node: process.version,
    npm: capture('npm', ['--version']).out, electron: pins.electron, electronBuilder: pins['electron-builder'],
    builderLock: { file: `${BUILDER_DIR}/package-lock.json`, sha256: tools.lockSha256, packages: tools.packages },
    rcodesign: { ...RCODESIGN }, minimumSystemVersion: MIN_MACOS,
    icns: { bytes: icns.bytes.length, sha256: sha256(icns.bytes), sizes: icns.sizes, imagemagick: icns.imagemagick },
    electronZips: /using cached artifact/.test(builderLog) && !downloads.length ? 'cache' : 'baixados dos releases do Electron',
  };
  mkdirSync('/build/zips', { recursive: true });
  for (const arch of Object.keys(ARCHES)) {
    const app = path.join(work, 'dist', ARCHES[arch].outDir, `${pkg.build.productName}.app`);
    if (!existsSync(app)) fail(`o electron-builder não gerou ${app}.`);
    run(rcodesign, ['sign', app]);
    const signed = snapshot(app);

    const name = `MaWall-${version}-macos-${arch}.zip`;
    const zip = path.join('/build/zips', name);
    run('python3', ['-c', ZIP_PY, app, zip], {}, ['-c', '<ZIP_PY>', app, zip]);
    const check = path.join('/build/check', arch);
    rmSync(check, { recursive: true, force: true });
    mkdirSync(check, { recursive: true });
    run('unzip', ['-q', zip, '-d', check]);
    const opened = path.join(check, path.basename(app));
    const tree = snapshot(opened);
    const problems = [];
    const keys = new Set([...signed.keys(), ...tree.keys()]);
    for (const key of keys) if (signed.get(key) !== tree.get(key)) problems.push(`zip alterou ${key}: ${signed.get(key)} -> ${tree.get(key)}`);
    const verified = verifyApp({ app: opened, arch, rcodesign, pkg, tree, icns: icns.bytes });
    problems.push(...verified.problems);
    const symlinks = [...tree.values()].filter((kind) => kind.startsWith('link ')).length;
    if (symlinks < 4) problems.push(`só ${symlinks} links simbólicos no app aberto`);
    const signatureInfo = capture(rcodesign, ['print-signature-info', path.join(opened, 'Contents/MacOS', pkg.build.productName)]).out;
    writeFileSync(path.join('/out', `macos-signature-${arch}.txt`), `${signatureInfo}\n`);
    if (problems.length) fail(`${name} reprovado:\n  - ${problems.slice(0, 40).join('\n  - ')}`);

    const bytes = statSync(zip).size;
    const digest = sha256(readFileSync(zip));
    copyFileSync(zip, path.join('/out', `${name}.partial`));
    renameSync(path.join('/out', `${name}.partial`), path.join('/out', name));
    result[arch] = { name, bytes, sha256: digest, entries: tree.size + 1, symlinks, bundles: verified.bundles,
      resourcesChecked: verified.resources, machO: verified.machO, info: verified.info, fuses: verified.fuses };
    console.log(`\n${name}: ${bytes} bytes, SHA-256 ${digest}`);
    console.log(`  ${verified.machO.length} Mach-O ${arch} ad-hoc válidos, ${verified.bundles} bundles, ${verified.resources} recursos conferidos, ${symlinks} links`);
  }
  writeFileSync('/out/macos-build.json', `${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv.includes('--inside')) await inside();
else await host();
