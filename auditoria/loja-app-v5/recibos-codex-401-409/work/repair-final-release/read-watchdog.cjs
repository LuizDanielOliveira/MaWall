const { readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');
const { execute } = require('../wave5-watchdog-state-readonly.cjs');
(async () => {
  const receipt = JSON.parse(await readFile(path.join(__dirname, 'retag-watchdog.json'), 'utf8'));
  if (receipt.status !== 'RETAG_DEPLOYED_PROBES_PENDING' || !receipt.retagStartedAt) throw new Error('Missing verified retag receipt');
  const target = receipt.target;
  const roster = Object.fromEntries(['restaurant-os-api', 'restaurant-os-web', 'restaurant-os-menu'].map(name => [name, target]));
  const report = await execute(['read-status', target, receipt.retagStartedAt], { buildRoster: () => roster });
  report.rosterBasis = receipt.rosterBasis;
  const output = JSON.stringify(report, null, 2);
  await writeFile(path.join(__dirname, 'watchdog-readonly.json'), output + '\n');
  process.stdout.write(output + '\n');
})().catch(() => { process.stderr.write('READONLY_WATCHDOG_FAILED\n'); process.exitCode = 1; });
