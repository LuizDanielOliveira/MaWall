'use strict';
const fs = require('node:fs');
const path = require('node:path');
const target = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(target ?? '')) throw Error('Exact target required');
const report = { checkedAt: new Date().toISOString(), target, mutations: 0, probes: [] };
const targets = [
  ['api-ready', 'https://intelligent-charm-production-277c.up.railway.app/api/health/ready'],
  ['menu', 'https://pedir.mawall.com.br/version.json'],
  ['web', 'https://restaurant-os.up.railway.app/version.json'],
  ['design', 'https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design'],
];
(async () => {
  for (const [name, url] of targets) {
    try {
      const r = await fetch(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
      const row = { name, status: r.status };
      if (r.ok && r.headers.get('content-type')?.includes('application/json')) {
        const b = await r.json();
        if (name === 'api-ready') row.ready = b.status === 'ok';
        else if (name === 'design') {
          row.capabilities = Object.fromEntries(Object.entries(b.capabilities ?? {}).filter(([, value]) => typeof value === 'boolean'));
          row.captchaConfigured = b.captcha != null;
        } else { row.commit = b.commit; row.targetMatches = b.commit === target; }
      }
      report.probes.push(row);
    } catch { report.probes.push({ name, error: 'READ_INCONCLUSIVE' }); }
  }
  report.publicReadsOkay = report.probes.every(r => r.status === 200);
  report.frontendTargetMatches = report.probes.filter(r => r.name === 'menu' || r.name === 'web').every(r => r.targetMatches);
  fs.writeFileSync(path.join(__dirname, 'public-release-' + report.checkedAt.replace(/[:.]/g, '-') + '.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(() => { console.log(JSON.stringify({ error: 'READ_INCONCLUSIVE' })); process.exitCode = 1; });
