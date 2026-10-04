'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const cli = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const services = [['api','28b1fb2a-f2a0-4a43-bb5a-5d628908decb'],['critical','70ef1c61-4fba-4f1c-b23f-ab7534df8b4b'],['outbound','ffae3e8b-5eae-4e8a-8ec5-f7f3dd244334'],['analytics','8ff27a4a-b77b-4629-b898-2933969b604a'],['kafka','71ea93b4-738c-4037-8254-935104163259']];
const flag = value => value === 'true' ? true : value === 'false' ? false : null;
const report = {capturedAt:new Date().toISOString(),kind:'prepared-config-not-runtime-proof',mutations:0,secretsPrinted:false,services:[]};
for (const [name,id] of services) {
  try {
    const v = JSON.parse(execFileSync(cli,['variable','list','-p','e479532f-934b-48c4-a03b-e4fb52b685e2','-e','462e1f50-6a07-4673-8e63-d3251d91eb78','-s',id,'--json'],{cwd:'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os',encoding:'utf8',windowsHide:true,timeout:25000,maxBuffer:4194304,stdio:['ignore','pipe','pipe']}));
    report.services.push({name,password:flag(v.PUBLIC_CUSTOMER_PASSWORD_LOGIN),sms:flag(v.PUBLIC_CUSTOMER_LOGIN),wallet:flag(v.PUBLIC_CUSTOMER_CARDS),table:flag(v.PUBLIC_TABLE),captchaProvider:v.PUBLIC_CHECKOUT_CAPTCHA_PROVIDER==='turnstile'?'turnstile':'other-or-missing',captchaSecretPresent:typeof v.PUBLIC_CHECKOUT_CAPTCHA_SECRET==='string'&&v.PUBLIC_CHECKOUT_CAPTCHA_SECRET.length>10,captchaSiteKeyExpected:v.PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY==='0x4AAAAAAFKSaydERiU8je7s',captchaHostnamesExpected:v.PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES==='pedir.mawall.com.br,storefront-production-aa20.up.railway.app',mailEnabled:flag(v.MAIL_ENABLED),mailProviderResend:v.MAIL_PROVIDER==='resend',mailReferenceSealed:/^(sealed|scoped):/.test(v.MAIL_PROVIDER_SECRET_REF||''),mailSenderPresent:typeof v.MAIL_FROM_ADDRESS==='string'&&v.MAIL_FROM_ADDRESS.includes('@'),accountOriginExpected:v.CUSTOMER_ACCOUNT_PUBLIC_ORIGIN==='https://pedir.mawall.com.br'});
  } catch { report.services.push({name,error:'READ_UNAVAILABLE'}); }
}
fs.writeFileSync(path.join(__dirname,'account-config-readonly.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report));
