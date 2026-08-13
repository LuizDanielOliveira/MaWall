import type { JwtPayload } from './auth.types';

export function hasRecentStepUpProof(
  payload: JwtPayload,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const verifiedAt = payload.mfaVerifiedAt;
  const amr = payload.amr;
  return (
    typeof verifiedAt === 'number' &&
    Number.isInteger(verifiedAt) &&
    verifiedAt <= nowSeconds + 30 &&
    verifiedAt > nowSeconds - ttlSeconds &&
    Array.isArray(amr) &&
    amr.includes('mfa')
  );
}
