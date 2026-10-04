'use strict';
// Bounded read-only control-plane inspection; raw values exist only in RAM.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const run = promisify(execFile);
const cli = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const project = 'e479532f-934b-48c4-a03b-e4fb52b685e2';
const services = ['intelligent-charm', 'restaurant-os-worker', 'restaurant-os-worker-outbound', 'restaurant-os-worker-analytics', 'restaurant-os-kafka-consumer'];
const flag = value => value === 'true' ? true : value === 'false' ? false : value === undefined || value === '' ? 'MISSING' : 'INVALID';
const present = value => typeof value === 'string' && value.trim().length > 0;
const member = (value, allowed) => allowed.includes(value) ? value : present(value) ? 'OTHER' : 'MISSING';
const origin = value => {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && url.pathname === '/' && !url.search && !url.hash; } catch { return false; }
};
async function read(service) {
  try {
    const { stdout } = await run(cli, ['variables', '-p', project, '-e', 'production', '-s', service, '--json'], { cwd: 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os', windowsHide: true, timeout: 30000, maxBuffer: 3000000, encoding: 'utf8' });
    const values = JSON.parse(stdout);
    return { service, values };
  } catch { return { service, error: 'CONFIG_READ_INCONCLUSIVE' }; }
}
(async () => {
  const rows = [];
  for (let i = 0; i < services.length; i += 2) rows.push(...await Promise.all(services.slice(i, i + 2).map(read)));
  const compare = rows.filter(row => row.values).map(row => row.values);
  const names = ['PUBLIC_CUSTOMER_PASSWORD_LOGIN', 'PUBLIC_CUSTOMER_LOGIN', 'PUBLIC_TABLE', 'PUBLIC_CHECKOUT_CAPTCHA_PROVIDER', 'PUBLIC_CHECKOUT_CAPTCHA_SECRET', 'PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY', 'PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES', 'PUBLIC_CHECKOUT_CAPTCHA_SEND_IP'];
  const report = { capturedAt: new Date().toISOString(), project, environment: 'production', mutations: 0, secretsEmitted: false, boundary: 'Control-plane configuration only; not loaded process values, siteverify proof, email delivery or activation.', consistentAcrossFive: Object.fromEntries(names.map(key => [key, compare.length === 5 && compare.every(value => value[key] === compare[0][key])])), services: rows.map(({ service, values: v, error }) => error ? { service, error } : {
    service,
    storefront: flag(v.PUBLIC_STOREFRONT), passwordLogin: flag(v.PUBLIC_CUSTOMER_PASSWORD_LOGIN), smsOtpLogin: flag(v.PUBLIC_CUSTOMER_LOGIN), table: flag(v.PUBLIC_TABLE), savedCards: flag(v.CUSTOMER_SAVED_CARDS_ENABLED),
    otpChannel: member(v.CUSTOMER_OTP_CHANNEL, ['sms', 'whatsapp', 'noop']),
    captcha: { provider: member(v.PUBLIC_CHECKOUT_CAPTCHA_PROVIDER, ['turnstile', 'recaptcha', 'none']), secretPresent: present(v.PUBLIC_CHECKOUT_CAPTCHA_SECRET), siteKeyPresent: present(v.PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY), allowedHostsPresent: present(v.PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES), sendIp: flag(v.PUBLIC_CHECKOUT_CAPTCHA_SEND_IP) },
    mail: { enabled: flag(v.MAIL_ENABLED), provider: member(v.MAIL_PROVIDER, ['resend', 'fake', 'noop']), secretReferenceValidShape: /^(sealed|scoped):v\d+:/.test(v.MAIL_PROVIDER_SECRET_REF ?? ''), fromAddressPresent: present(v.MAIL_FROM_ADDRESS), customerOriginValidHttpsOrigin: origin(v.CUSTOMER_ACCOUNT_PUBLIC_ORIGIN) },
  }) };
  fs.writeFileSync(path.join(__dirname, 'activation-config-readonly.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (rows.some(row => row.error)) process.exitCode = 1;
})().catch(() => { console.log(JSON.stringify({ error: 'CONFIG_READ_INCONCLUSIVE', secretsEmitted: false })); process.exitCode = 1; });
