import { ConfigService } from '@nestjs/config';
import {
  TwilioVerifyService,
  type VerifyTransport,
} from './twilio-verify.service';
import type { MessagingProviderCredentialsService } from './messaging-provider.factory';

const PHONE = '+5511999990000';
const SERVICE = `VA${'c'.repeat(32)}`;
const SID = `VE${'d'.repeat(32)}`;
const SECRET = 'verify-secret-never-log-this';
const receipt = {
  sid: SID,
  service_sid: SERVICE,
  to: PHONE,
  channel: 'sms',
  status: 'pending',
  valid: false,
};
function harness(overrides: Record<string, unknown> = {}) {
  const config = new ConfigService({
    MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    MESSAGING_TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
    MESSAGING_TWILIO_VERIFY_SERVICE_SID: SERVICE,
    CUSTOMER_OTP_TRIAL_MODE: 'true',
    CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: PHONE,
    ...overrides,
  });
  const credentials = {
    resolveProviderSecret: jest.fn().mockResolvedValue(SECRET),
  };
  const transport = jest
    .fn<ReturnType<VerifyTransport>, Parameters<VerifyTransport>>()
    .mockResolvedValue({ status: 201, body: JSON.stringify(receipt) });
  const service = new TwilioVerifyService(
    config,
    credentials as unknown as MessagingProviderCredentialsService,
    transport,
  );
  return { service, credentials, transport };
}
const checkInput = () => ({
  toE164: PHONE,
  serviceSid: SERVICE,
  verificationSid: SID,
  code: '123456',
  signal: AbortSignal.timeout(1000),
});

describe('Twilio Verify provider boundary', () => {
  it('starts the official trial flow without a custom OTP, message body or sender', async () => {
    const h = harness();
    await expect(
      h.service.start(PHONE, AbortSignal.timeout(1000)),
    ).resolves.toEqual({ serviceSid: SERVICE, verificationSid: SID });
    const request = h.transport.mock.calls[0][0];
    expect(request.url).toBe(
      `https://verify.twilio.com/v2/Services/${SERVICE}/Verifications`,
    );
    expect(Object.fromEntries(new URLSearchParams(request.body))).toEqual({
      To: PHONE,
      Channel: 'sms',
    });
    expect(request.headers.authorization).toBe(
      `Basic ${Buffer.from(`SK${'b'.repeat(32)}:${SECRET}`).toString('base64')}`,
    );
  });
  it('accepts only approved results for the exact persisted provider SID, service and phone', async () => {
    const h = harness();
    const approved = { ...receipt, status: 'approved', valid: true };
    h.transport.mockResolvedValue({
      status: 200,
      body: JSON.stringify(approved),
    });
    await expect(h.service.check(checkInput())).resolves.toBe(true);
    expect(
      Object.fromEntries(
        new URLSearchParams(h.transport.mock.calls[0][0].body),
      ),
    ).toEqual({ To: PHONE, Code: '123456' });
    for (const patch of [
      { sid: `VE${'e'.repeat(32)}` },
      { service_sid: `VA${'e'.repeat(32)}` },
      { to: '+5511999990001' },
      { status: 'pending' },
      { status: 'canceled' },
      { valid: false },
      { channel: 'call' },
    ]) {
      h.transport.mockResolvedValue({
        status: 200,
        body: JSON.stringify({ ...approved, ...patch }),
      });
      await expect(h.service.check(checkInput())).resolves.toBe(false);
    }
  });
  it('trial refuses unlisted recipients, malformed allowlists and service switching before credentials/network', async () => {
    for (const allowlist of [
      '',
      `${PHONE},`,
      Array(6).fill(PHONE).join(','),
      '+1bad',
    ]) {
      const h = harness({ CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: allowlist });
      await expect(
        h.service.start(PHONE, AbortSignal.timeout(1000)),
      ).rejects.toThrow('indisponível');
      expect(h.credentials.resolveProviderSecret).not.toHaveBeenCalled();
      expect(h.transport).not.toHaveBeenCalled();
    }
    const h = harness();
    await expect(
      h.service.start('+5511999990001', AbortSignal.timeout(1000)),
    ).rejects.toThrow('indisponível');
    await expect(
      h.service.check({ ...checkInput(), serviceSid: `VA${'e'.repeat(32)}` }),
    ).resolves.toBe(false);
    expect(h.transport).not.toHaveBeenCalled();
  });
  it('provider rejection, timeout, malformed response and receipt mismatch never disclose payloads', async () => {
    const h = harness();
    for (const response of [
      { status: 403, body: `${PHONE} 123456 ${SECRET}` },
      { status: 200, body: 'invalid JSON' },
      {
        status: 200,
        body: JSON.stringify({ ...receipt, to: '+5511999990001' }),
      },
    ]) {
      h.transport.mockResolvedValue(response);
      await expect(
        h.service.start(PHONE, AbortSignal.timeout(1000)),
      ).rejects.toThrow('Verificação por SMS indisponível.');
    }
    h.transport.mockRejectedValue(new Error(`${PHONE} 123456 ${SECRET}`));
    await expect(h.service.check(checkInput())).rejects.toThrow(
      'Verificação por SMS indisponível.',
    );
    const denied = harness();
    const signal = AbortSignal.abort();
    await expect(denied.service.start(PHONE, signal)).rejects.toThrow(
      'indisponível',
    );
    expect(denied.transport).not.toHaveBeenCalled();
  });
});
