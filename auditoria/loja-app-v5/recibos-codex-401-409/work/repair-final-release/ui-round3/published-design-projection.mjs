import { writeFile } from 'node:fs/promises';
const recordedAt = new Date().toISOString();
const response = await fetch('https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design', { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15000) });
const body = await response.json();
const report = {
  recordedAt,
  status: response.status,
  authenticated: false,
  privateDataIncluded: false,
  requireAccount: body.requireCustomerAccountBeforePayment === true,
  passwordLogin: body.capabilities?.customerPasswordLogin === true,
  otpLogin: body.capabilities?.customerOtpLogin === true,
  loyaltyAvailable: body.capabilities?.loyalty === true,
  checkoutVariant: ['SINGLE', 'STEPS'].includes(body.variants?.checkout) ? body.variants.checkout : null,
  loyaltyPointsPerReal: typeof body.loyalty?.pointsPerReal === 'number' ? body.loyalty.pointsPerReal : null,
  cardProvider: body.onlinePayment?.card?.provider === 'mercadopago' ? 'mercadopago' : null,
  cardOffered: body.onlinePayment?.card?.mode === 'offered',
  cardEnvironment: ['production', 'sandbox'].includes(body.onlinePayment?.card?.environment) ? body.onlinePayment.card.environment : null,
};
await writeFile(new URL('./published-design-projection-' + recordedAt.replace(/[:.]/g, '-') + '.json', import.meta.url), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report));
if (response.status !== 200) process.exitCode = 1;
