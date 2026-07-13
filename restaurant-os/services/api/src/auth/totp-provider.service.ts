import { Injectable } from '@nestjs/common';

export type TotpVerificationResult =
  | { valid: false }
  | {
      valid: true;
      delta: number;
      epoch: number;
      timeStep: number;
    };

type VerifyTotpInput = {
  secret: string;
  token: string;
  epochTolerance: number | [number, number];
  afterTimeStep?: number;
};

function loadOtplib() {
  return import('otplib');
}

function loadUri() {
  return import('@otplib/uri');
}

/**
 * Keeps the ESM-only OTP dependency behind a narrow async boundary. The API is
 * currently emitted as CommonJS; dynamic import preserves Node's native ESM
 * loader instead of making Jest/Nest attempt to transpile audited dependencies.
 */
@Injectable()
export class TotpProviderService {
  async generateSecret() {
    const { generateSecret } = await loadOtplib();
    return generateSecret();
  }

  async generateUri(input: { issuer: string; label: string; secret: string }) {
    const { generateTOTP } = await loadUri();
    return generateTOTP(input);
  }

  async verify(input: VerifyTotpInput): Promise<TotpVerificationResult> {
    const { verify } = await loadOtplib();
    return (await verify({
      strategy: 'totp',
      ...input,
    })) as TotpVerificationResult;
  }
}
