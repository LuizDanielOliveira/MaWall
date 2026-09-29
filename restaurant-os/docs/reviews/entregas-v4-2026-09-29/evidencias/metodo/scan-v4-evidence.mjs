import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
const root = 'docs/reviews/entregas-v4-2026-09-29';
const final = process.argv.includes('--final');
const excluded = final ? [] : [
  'evidencias/testes/gate-database-original-final-52/',
  'evidencias/perf-depois/permanencia-retention-fixed/',
];
const rules = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
  ['credentialed-service-url', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[A-Za-z0-9._%-]+:[^@\s'"`]+@/g],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g],
  ['mapbox-secret', /\bsk\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b/g],
  ['stripe-secret', /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
];
const report = { checkedAt: new Date().toISOString(), kind: 'limited-pattern-review-not-complete-secret-certification', final, excluded, textFiles: 0, bytes: 0, encodings: { utf8: 0, utf16le: 0, utf16be: 0 }, findings: [], binaryFiles: 0 };
const textExtensions = new Set(['.md', '.json', '.jsonl', '.mjs', '.cjs', '.js', '.ts', '.tsx', '.txt', '.tap', '.log', '.csv', '.ps1', '.sh', '.html', '.css', '.yml', '.yaml']);
async function walk(folder) {
  for (const item of await readdir(folder, { withFileTypes: true })) {
    const path = join(folder, item.name);
    const name = relative(root, path).replaceAll('\\', '/');
    if (excluded.some((prefix) => (name + (item.isDirectory() ? '/' : '')).startsWith(prefix))) continue;
    if (item.isDirectory()) { await walk(path); continue; }
    if (!textExtensions.has(extname(path).toLowerCase())) { report.binaryFiles++; continue; }
    if (name.endsWith('evidence-pattern-review.json')) continue;
    const raw = await readFile(path);
    let encoding = 'utf8';
    if (raw[0] === 0xff && raw[1] === 0xfe) encoding = 'utf16le';
    if (raw[0] === 0xfe && raw[1] === 0xff) encoding = 'utf16be';
    const body = encoding === 'utf16be'
      ? new TextDecoder('utf-16be').decode(raw)
      : raw.toString(encoding).replace(/^\uFEFF/, '');
    report.textFiles++; report.bytes += raw.length; report.encodings[encoding]++;
    for (const [rule, pattern] of rules) {
      pattern.lastIndex = 0;
      for (const match of body.matchAll(pattern)) {
        if (rule === 'credentialed-service-url' && /:(?:[A-Z_]{4,}|<[^>]+>|\$\{[^}]+\}|\*{3,}|__[^_]+__)@/.test(match[0])) continue;
        report.findings.push({ file: name, line: body.slice(0, match.index).split('\n').length, rule, matchSha256: createHash('sha256').update(match[0]).digest('hex') });
      }
    }
  }
}
await walk(root);
await writeFile(join(root, 'evidencias/testes/evidence-pattern-review.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
if (report.findings.length) process.exitCode = 1;
