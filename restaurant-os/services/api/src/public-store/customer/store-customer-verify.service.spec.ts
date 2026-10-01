import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import type { CaptchaService } from '../../antifraud/captcha.service';
import { MemoryQuoteQuotaStore } from '../../common/quota-window.store';
import type { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import type { TwilioVerifyService } from '../../messaging/twilio-verify.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import type { StoreCustomerAccountService } from './store-customer-account.service';
import type { StoreCustomerSessionResolver } from './store-customer.guard';
import {
  StoreCustomerOtpService,
  hashOtpCode,
} from './store-customer-otp.service';

const PHONE = '+5511999990000';
const VA = `VA${'a'.repeat(32)}`;
const VE = `VE${'b'.repeat(32)}`;
const SECRET = 'verify-test-hmac-secret';
const NOW = new Date('2026-09-30T20:00:00Z');
const STORE = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  slug: 'design',
  name: 'Design',
} as ResolvedStore;
type Row = Record<string, unknown>;
type Mutation = { where: Row; data: Row };
function matches(row: Row, where: Row) {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      const condition = value as { lt?: number; gt?: Date };
      if (condition.lt !== undefined) return Number(row[key]) < condition.lt;
      if (condition.gt)
        return (row[key] as Date).getTime() > condition.gt.getTime();
    }
    return row[key] === value;
  });
}
function harness() {
  const rows: Row[] = [];
  const otp = {
    findFirst: jest.fn(({ where }: { where: Row }) =>
      Promise.resolve(
        rows.find((row) => matches(row, where))
          ? { ...rows.find((row) => matches(row, where))! }
          : null,
      ),
    ),
    create: jest.fn(({ data }: { data: Row }) => {
      rows.push({
        attempts: 0,
        consumedAt: null,
        supersededAt: null,
        providerVerificationSid: null,
        providerApprovedAt: null,
        ...data,
      });
      return Promise.resolve({ id: data.id });
    }),
    updateMany: jest.fn(({ where, data }: Mutation) => {
      let count = 0;
      for (const row of rows)
        if (matches(row, where)) {
          count += 1;
          for (const [key, value] of Object.entries(data))
            row[key] =
              key === 'attempts'
                ? Number(row[key]) + (value as { increment: number }).increment
                : value;
        }
      return Promise.resolve({ count });
    }),
  };
  const prisma = {
    storeCustomerOtp: otp,
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({ publicOtpHourlyCap: 30 }),
    },
    tenant: { findUnique: jest.fn().mockResolvedValue({ name: 'Design' }) },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ storeCustomerOtp: otp, $queryRaw: jest.fn().mockResolvedValue([]) }),
    ),
  } as unknown as PrismaService;
  const config = new ConfigService({
    CUSTOMER_OTP_CHANNEL: 'sms',
    CUSTOMER_OTP_SMS_PROVIDER: 'twilio-verify',
    CUSTOMER_OTP_TRIAL_MODE: 'true',
    CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: PHONE,
    PUBLIC_STORE_TOKEN_SECRET: SECRET,
    PUBLIC_STORE_IP_HASH_SALT: 's'.repeat(32),
  });
  const provider = {
    serviceSid: jest.fn().mockReturnValue(VA),
    start: jest.fn().mockResolvedValue({ serviceSid: VA, verificationSid: VE }),
    check: jest.fn().mockResolvedValue(true),
  };
  const loginVerified = jest.fn(
    async (input: { beforeIssue: (tx: unknown) => Promise<void> }) => {
      await input.beforeIssue({ storeCustomerOtp: otp });
      return {
        sessionToken: 'session-secret',
        account: { customerContextRef: 'account:v1:fixture' },
      };
    },
  );
  const captcha = { verify: jest.fn().mockResolvedValue('passed') };
  const service = new StoreCustomerOtpService(
    prisma,
    config,
    new MemoryQuoteQuotaStore(),
    {
      customerOtpBudgetExhausted: jest.fn(),
    } as unknown as PublicStorefrontSignalsService,
    { loginVerified } as unknown as StoreCustomerAccountService,
    {
      resolve: jest.fn().mockResolvedValue(null),
    } as unknown as StoreCustomerSessionResolver,
    captcha as unknown as CaptchaService,
    undefined,
    provider as unknown as TwilioVerifyService,
  );
  const request = (phone = PHONE) =>
    service.request(STORE, {
      phone,
      captchaToken: 'captcha',
      ip: '203.0.113.1',
      now: NOW,
    });
  const verify = (
    challengeId: string,
    code = '123456',
    privacyNoticeVersion?: string,
  ) =>
    service.verify(STORE, {
      challengeId,
      code,
      privacyNoticeVersion,
      now: NOW,
    });
  return {
    service,
    rows,
    otp,
    config,
    provider,
    loginVerified,
    captcha,
    request,
    verify,
  };
}

describe('StoreCustomerOtpService with durable Verify challenges', () => {
  it('trial refuses an unlisted phone before captcha, challenge creation or provider; allowed phone is normalized', async () => {
    const h = harness();
    await expect(h.request('+5511999990001')).resolves.toMatchObject({
      resendAfterSeconds: 30,
    });
    expect(h.rows).toHaveLength(0);
    expect(h.captcha.verify).not.toHaveBeenCalled();
    expect(h.provider.start).not.toHaveBeenCalled();
    const out = await h.request('(11) 99999-0000');
    expect(h.rows[0]).toMatchObject({
      id: out.challengeId,
      verificationProvider: 'TWILIO_VERIFY',
      providerServiceSid: VA,
      providerVerificationSid: VE,
      phoneE164: PHONE,
      channel: 'SMS',
    });
    expect(h.provider.start).toHaveBeenCalledWith(
      PHONE,
      expect.any(AbortSignal),
    );
    expect(h.rows[0].codeHash).not.toBe(
      hashOtpCode(SECRET, out.challengeId, '123456'),
    );
  });
  it('never falls back to local OTP after provider start failed or its binding was not persisted', async () => {
    const h = harness();
    h.provider.start.mockRejectedValue(new Error('private-provider-response'));
    const out = await h.request();
    h.rows[0].codeHash = hashOtpCode(SECRET, out.challengeId, '123456');
    await expect(h.verify(out.challengeId)).rejects.toMatchObject({
      status: 400,
    });
    expect(h.provider.check).not.toHaveBeenCalled();
    expect(h.loginVerified).not.toHaveBeenCalled();
  });
  it.each(['pending', 'timeout'] as const)(
    '%s produces no account or session',
    async (failure) => {
      const h = harness();
      if (failure === 'pending') h.provider.check.mockResolvedValue(false);
      else
        h.provider.check.mockRejectedValue(
          new Error('secret provider details'),
        );
      const out = await h.request();
      await expect(h.verify(out.challengeId)).rejects.toMatchObject({
        status: 400,
      });
      expect(h.loginVerified).not.toHaveBeenCalled();
      expect(h.rows[0].providerApprovedAt).toBeNull();
      expect(h.rows[0].consumedAt).toBeNull();
    },
  );
  it('approved provider result is tied to persisted phone/service/SID and yields exactly one session', async () => {
    const h = harness();
    const out = await h.request();
    await expect(h.verify(out.challengeId)).resolves.toMatchObject({
      sessionToken: 'session-secret',
    });
    expect(h.provider.check).toHaveBeenCalledWith({
      toE164: PHONE,
      serviceSid: VA,
      verificationSid: VE,
      code: '123456',
      signal: expect.any(AbortSignal) as unknown,
    });
    expect(h.rows[0]).toMatchObject({
      providerApprovedAt: NOW,
      consumedAt: NOW,
      codeHash: hashOtpCode(SECRET, out.challengeId, '123456'),
    });
    await expect(h.verify(out.challengeId)).rejects.toMatchObject({
      status: 400,
    });
    expect(h.loginVerified).toHaveBeenCalledTimes(1);
  });
  it('privacy retry requires the same approved code without consuming Verify twice', async () => {
    const h = harness();
    h.loginVerified.mockRejectedValueOnce(new Error('privacy notice required'));
    const out = await h.request();
    await expect(h.verify(out.challengeId)).rejects.toThrow(
      'privacy notice required',
    );
    await expect(h.verify(out.challengeId, '654321')).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      h.verify(out.challengeId, '123456', '2026-09-02'),
    ).resolves.toMatchObject({ sessionToken: 'session-secret' });
    expect(h.provider.check).toHaveBeenCalledTimes(1);
    expect(h.loginVerified).toHaveBeenCalledTimes(2);
  });
  it('resend during provider check cannot authorize the superseded challenge', async () => {
    const h = harness();
    const out = await h.request();
    h.provider.check.mockImplementationOnce(() => {
      h.rows[0].supersededAt = NOW;
      return Promise.resolve(true);
    });
    await expect(h.verify(out.challengeId)).rejects.toMatchObject({
      status: 400,
    });
    expect(h.loginVerified).not.toHaveBeenCalled();
  });
  it('parallel checks consume only one local challenge and never cross tenant/branch scope', async () => {
    const h = harness();
    const out = await h.request();
    const foreign = h.service.verify(
      { ...STORE, tenantId: 'foreign' },
      { challengeId: out.challengeId, code: '123456', now: NOW },
    );
    await expect(foreign).rejects.toMatchObject({ status: 400 });
    const results = await Promise.allSettled([
      h.verify(out.challengeId),
      h.verify(out.challengeId),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(h.loginVerified).toHaveBeenCalledTimes(1);
  });
});
