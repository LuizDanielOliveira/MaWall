import { createHash } from 'node:crypto';
import type { SecretScope } from '../secrets/secret-resolver.service';

type PaymentProfileIdentity = {
  id: string;
  tenantId: string;
  accountId: string;
  merchantAccountRef: string;
  environment: string;
};

/** The vault's branch slot carries the account identity for this network-wide resource. */
export function paymentProfileRecoveryScope(
  profile: PaymentProfileIdentity,
): SecretScope {
  return {
    tenantId: profile.tenantId,
    branchId: profile.accountId,
    provider: `mercadopago:wallet-recovery:${createHash('sha256')
      .update(
        JSON.stringify([
          profile.id,
          profile.merchantAccountRef,
          profile.environment,
        ]),
      )
      .digest('hex')}`,
  };
}
