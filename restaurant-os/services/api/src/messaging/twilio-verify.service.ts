import {
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagingProviderCredentialsService } from './messaging-provider.factory';
import { customerOtpTrialAllowsPhone } from '../config/release-capabilities';

export const TWILIO_VERIFY_TRANSPORT = Symbol('TWILIO_VERIFY_TRANSPORT');
export type VerifyTransport = (request: {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}) => Promise<{ status: number; body: string }>;

const fetchVerify: VerifyTransport = async (request) => {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    redirect: 'error',
  });
  return { status: response.status, body: await response.text() };
};
const SERVICE = /^VA[0-9a-fA-F]{32}$/;
const VERIFICATION = /^VE[0-9a-fA-F]{32}$/;
const MOBILE = /^\+55[1-9]\d9\d{8}$/;

/** Provider-owned OTP, including the official Verify trial. No custom code/body. */
@Injectable()
export class TwilioVerifyService {
  private readonly transport: VerifyTransport;
  constructor(
    private readonly config: ConfigService,
    private readonly credentials: MessagingProviderCredentialsService,
    @Optional() @Inject(TWILIO_VERIFY_TRANSPORT) transport?: VerifyTransport,
  ) {
    this.transport = transport ?? fetchVerify;
  }

  serviceSid(): string {
    const value = this.config
      .get<string>('MESSAGING_TWILIO_VERIFY_SERVICE_SID', '')
      .trim();
    if (!SERVICE.test(value)) throw unavailable();
    return value;
  }

  async start(
    toE164: string,
    signal: AbortSignal,
  ): Promise<{ serviceSid: string; verificationSid: string }> {
    const serviceSid = this.serviceSid();
    const body = await this.call(
      serviceSid,
      'Verifications',
      toE164,
      { To: toE164, Channel: 'sms' },
      signal,
    );
    if (
      !VERIFICATION.test(String(body.sid)) ||
      body.service_sid !== serviceSid ||
      body.to !== toE164 ||
      body.channel !== 'sms' ||
      body.status !== 'pending'
    )
      throw unavailable();
    return { serviceSid, verificationSid: String(body.sid) };
  }

  async check(input: {
    toE164: string;
    serviceSid: string;
    verificationSid: string;
    code: string;
    signal: AbortSignal;
  }): Promise<boolean> {
    if (
      !SERVICE.test(input.serviceSid) ||
      input.serviceSid !== this.serviceSid() ||
      !VERIFICATION.test(input.verificationSid) ||
      !/^\d{6}$/.test(input.code)
    )
      return false;
    // Trial supports To+Code. The returned SID MUST match our persisted challenge.
    const body = await this.call(
      input.serviceSid,
      'VerificationCheck',
      input.toE164,
      { To: input.toE164, Code: input.code },
      input.signal,
    );
    return (
      body.sid === input.verificationSid &&
      body.service_sid === input.serviceSid &&
      body.to === input.toE164 &&
      body.channel === 'sms' &&
      body.status === 'approved' &&
      body.valid === true
    );
  }

  private async call(
    serviceSid: string,
    resource: 'Verifications' | 'VerificationCheck',
    toE164: string,
    form: Record<string, string>,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const accountSid = this.config
      .get<string>('MESSAGING_TWILIO_ACCOUNT_SID', '')
      .trim();
    const keySid = this.config
      .get<string>('MESSAGING_TWILIO_API_KEY_SID', '')
      .trim();
    if (
      !/^AC[0-9a-fA-F]{32}$/.test(accountSid) ||
      !/^SK[0-9a-fA-F]{32}$/.test(keySid) ||
      !MOBILE.test(toE164) ||
      !customerOtpTrialAllowsPhone(
        {
          CUSTOMER_OTP_TRIAL_MODE: this.config.get('CUSTOMER_OTP_TRIAL_MODE'),
          CUSTOMER_OTP_TRIAL_ALLOWED_PHONES: this.config.get(
            'CUSTOMER_OTP_TRIAL_ALLOWED_PHONES',
          ),
        },
        toE164,
      )
    )
      throw unavailable();
    try {
      signal.throwIfAborted();
      const secret = await this.credentials.resolveProviderSecret();
      if (
        secret.length < 16 ||
        secret.length > 256 ||
        /\s/.test(secret) ||
        [...secret].some(
          (character) =>
            character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
      )
        throw unavailable();
      signal.throwIfAborted();
      const response = await this.transport({
        url: `https://verify.twilio.com/v2/Services/${serviceSid}/${resource}`,
        headers: {
          authorization: `Basic ${Buffer.from(`${keySid}:${secret}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(form).toString(),
        signal,
      });
      if (response.status < 200 || response.status >= 300) throw unavailable();
      const body: unknown = JSON.parse(response.body);
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw unavailable();
      return body as Record<string, unknown>;
    } catch {
      // Never include provider bodies/errors: they may carry codes, phone or credentials.
      throw unavailable();
    }
  }
}

function unavailable() {
  return new ServiceUnavailableException('Verificação por SMS indisponível.');
}
