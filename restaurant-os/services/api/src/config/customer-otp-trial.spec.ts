import { ConfigService } from '@nestjs/config';
import {
  customerOtpTrialAllowsPhone,
  customerOtpTrialConfigured,
  customerLoginPrerequisitesMet,
  resolveReleaseCapabilitiesFrom,
} from './release-capabilities';
import { validateEnv } from './env.schema';
import { computeConfigFingerprint } from './build-identity';

const PHONE = '+5511999990000';
const base = {
  DATABASE_URL: 'postgresql://user@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  NODE_ENV: 'development',
};
describe('customer OTP trial configuration', () => {
  it('fingerprints provider modes without hashing recipient phone numbers or credentials', () => {
    const modes = {
      CUSTOMER_OTP_SMS_PROVIDER: 'twilio-verify',
      CUSTOMER_OTP_TRIAL_MODE: 'true',
    };
    const expected = computeConfigFingerprint(modes);
    expect(
      computeConfigFingerprint({
        ...modes,
        CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: PHONE,
        MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:private-test-reference',
        MESSAGING_TWILIO_VERIFY_SERVICE_SID: `VA${'c'.repeat(32)}`,
      }),
    ).toBe(expected);
    expect(
      computeConfigFingerprint({
        ...modes,
        CUSTOMER_OTP_SMS_PROVIDER: 'twilio-messaging',
      }),
    ).not.toBe(expected);
    expect(
      computeConfigFingerprint({
        ...modes,
        CUSTOMER_OTP_TRIAL_MODE: 'false',
      }),
    ).not.toBe(expected);
  });
  it('allows the verified-only trial and preserves paid Messaging compatibility by default', () => {
    expect(customerOtpTrialAllowsPhone({}, PHONE)).toBe(true);
    const trial = {
      CUSTOMER_OTP_TRIAL_MODE: 'true',
      CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: PHONE,
    };
    expect(customerOtpTrialConfigured(trial)).toBe(true);
    expect(customerOtpTrialAllowsPhone(trial, PHONE)).toBe(true);
    expect(customerOtpTrialAllowsPhone(trial, '+5511999990001')).toBe(false);
    expect(validateEnv({ ...base, ...trial })).toMatchObject(trial);
  });
  it.each([
    '',
    `${PHONE},`,
    `${PHONE},${PHONE}`,
    '+551133334444',
    '+14155550142',
    Array.from({ length: 6 }, (_, i) => `+551199999000${i}`).join(','),
  ])(
    'rejects invalid recipient configuration without echoing it (%s)',
    (value) => {
      const trial = {
        CUSTOMER_OTP_TRIAL_MODE: 'true',
        CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: value,
      };
      expect(customerOtpTrialConfigured(trial)).toBe(false);
      expect(customerOtpTrialAllowsPhone(trial, PHONE)).toBe(false);
      expect(() => validateEnv({ ...base, ...trial })).toThrow(
        'CUSTOMER_OTP_TRIAL_ALLOWED_PHONES',
      );
    },
  );
  it('resolves Verify capability through the same configuration reader only with all prerequisites', () => {
    const ready = {
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_CUSTOMER_LOGIN: 'true',
      CUSTOMER_OTP_CHANNEL: 'sms',
      CUSTOMER_OTP_SMS_PROVIDER: 'twilio-verify',
      CUSTOMER_OTP_TRIAL_MODE: 'true',
      CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: PHONE,
      PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
      PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'secret',
      PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'site',
      PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'shop.example.test',
      MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:opaque',
      MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
      MESSAGING_TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
      MESSAGING_TWILIO_VERIFY_SERVICE_SID: `VA${'c'.repeat(32)}`,
    };
    expect(customerLoginPrerequisitesMet(ready)).toBe(true);
    const config = new ConfigService(ready);
    expect(
      resolveReleaseCapabilitiesFrom((key) => config.get(key))
        .PUBLIC_CUSTOMER_LOGIN,
    ).toBe(true);
    for (const key of [
      'MESSAGING_TWILIO_VERIFY_SERVICE_SID',
      'MESSAGING_PROVIDER_SECRET_REF',
      'PUBLIC_CHECKOUT_CAPTCHA_SECRET',
      'CUSTOMER_OTP_TRIAL_ALLOWED_PHONES',
    ]) {
      expect(
        customerLoginPrerequisitesMet({ ...ready, [key]: undefined }),
      ).toBe(false);
    }
    expect(
      customerLoginPrerequisitesMet({
        ...ready,
        CUSTOMER_OTP_SMS_PROVIDER: 'invented',
      }),
    ).toBe(false);
  });
});
