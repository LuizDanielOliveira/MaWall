const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const root = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const base = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5';
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const relativeApp = 'restaurant-os/apps/menu/src/App.tsx';
const baselineApp = cp.execFileSync('git', ['show', `${base}:${relativeApp}`], {cwd:root, encoding:'utf8'});
const currentApp = fs.readFileSync(path.join(root, relativeApp), 'utf8');
const frozen = text => {
  const match = text.replace(/\r\n/g, '\n').match(/\/\/ \[freeze:submit:start\]([\s\S]*?)\/\/ \[freeze:submit:end\]/);
  if (!match) throw new Error('Frozen submit markers absent');
  return sha(match[1]);
};
const unchanged = frozen(baselineApp) === frozen(currentApp);
if (!unchanged) throw new Error('Frozen submit changed');
const files = [
  relativeApp,
  'restaurant-os/apps/menu/src/screens/TableCheckoutScreen.tsx',
  'restaurant-os/apps/menu/src/shop-table.css',
  'restaurant-os/apps/menu/src/strings-table.ts',
  'restaurant-os/apps/menu/src/state/table-order.ts',
  'restaurant-os/apps/menu/src/state/table-order.test.ts',
  'restaurant-os/apps/menu/src/table-checkout.behavior.test.ts',
  'restaurant-os/services/api/src/public-store/tables/table-qr.integration.spec.ts',
];
const pg = JSON.parse(fs.readFileSync(path.join(__dirname, 'table-qr-postgres-293.json'), 'utf8').replace(/^\uFEFF/, ''));
if (pg.suiteExit !== 0 || pg.stopExit !== 0) throw new Error('Postgres suite not clean');
const menuLog = fs.readFileSync(path.join(__dirname, 'table-menu-final2.log'), 'utf8');
const apiLog = fs.readFileSync(path.join(__dirname, 'table-api-unit-final.log'), 'utf8');
const pgLog = fs.readFileSync(path.join(__dirname, 'table-qr-postgres-293.log'), 'utf8');
if (!/# pass 30\b/.test(menuLog) || !/# fail 0\b/.test(menuLog) || !/51 passed, 51 total/.test(apiLog) || !/6 passed, 6 total/.test(pgLog) || !/293 migrations found/.test(pgLog) || !/20261001010000_loyalty_teaser_presentation/.test(pgLog)) throw new Error('Selected tests not all passing on the current schema');
const receipt = {
  kind:'qr-per-table-round4-local-proof', recordedAt:new Date().toISOString(),
  baseCommit:base,
  checkedHead:cp.execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  status:'PASS_LOCAL_PRODUCTION_CONFIGURATION_AND_SCAN_PENDING',
  tests:{menu:30,apiUnit:51,postgres:6,postgresVersion:'18.6',migrationCount:293,migrationHead:'20261001010000_loyalty_teaser_presentation',clusterStopped:true,postgresReceipt:'table-qr-postgres-293.json'},
  frozenSubmit:{unchanged,normalizedBlockSha256:frozen(currentApp)},
  productionWrites:false, gitMutations:false,
  remaining:['Enable PUBLIC_TABLE only through coordinated production rollout.','Enable branch publicOrderAcceptsTable and print a separate QR for each real restaurant table.','Open attendance from the salon or waiter before ordering.','Verify physical scan, accept inbox ticket and view the exact table bill in authenticated salon/waiter.'],
  selectedSourceFiles:files.map(relative=>({path:relative,sha256:sha(fs.readFileSync(path.join(root,relative)))})),
  dependencyFiles:['restaurant-os/apps/menu/src/components/CheckoutPrivacyNotice.tsx','restaurant-os/apps/menu/src/shop-checkout-privacy.css'],
};
fs.writeFileSync(path.join(__dirname,'table-final-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify({status:receipt.status,tests:receipt.tests,frozenSubmit:receipt.frozenSubmit,selectedFiles:files.length},null,2));
