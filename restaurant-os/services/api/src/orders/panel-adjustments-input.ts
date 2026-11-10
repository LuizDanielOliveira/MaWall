import { ServiceUnavailableException } from '@nestjs/common';
import type { ApprovalGrantService } from '../auth/approval-grant.service';
import type { JwtPayload } from '../auth/auth.types';
import type { DirectOrderInput } from './direct-order.service';
import type { PanelOrderAdjustmentsDto } from './dto/order-adjustments.dto';

/**
 * QUEM PRECISA DO GERENTE NO DESCONTO (decisao do dono, 10/11/2026): com
 * R$ 50,00 ou mais, ou quando quem lanca nao tem `bill.discount.apply`. O
 * limite e o mesmo do step-up financeiro (`FINANCIAL_STEP_UP_DISCOUNT_CENTS`).
 */
export function discountNeedsApproval(
  discountCents: number,
  permissions: readonly string[],
  isHighDiscount: (cents: number) => boolean,
) {
  return (
    isHighDiscount(discountCents) ||
    !permissions.includes('bill.discount.apply')
  );
}

/** Do corpo HTTP para `DirectOrderInput.panelAdjustments`. */
export function panelAdjustmentsFrom(
  dto: PanelOrderAdjustmentsDto,
  user: JwtPayload,
  permissions: readonly string[],
  approvals: ApprovalGrantService | undefined,
  isHighDiscount: (cents: number) => boolean,
): DirectOrderInput['panelAdjustments'] {
  const hasDiscount =
    (dto.discountCents ?? 0) > 0 || dto.discountPercentTenths !== undefined;
  const hasSurcharge = (dto.surcharges?.length ?? 0) > 0;
  if (!hasDiscount && !hasSurcharge) return undefined;
  return {
    discount: hasDiscount
      ? {
          discountCents: dto.discountCents ?? 0,
          discountPercentTenths: dto.discountPercentTenths ?? null,
          reason: dto.discountReason ?? null,
          note: dto.discountNote ?? null,
        }
      : null,
    surcharges: dto.surcharges ?? null,
    authorizeDiscount: async (tx, discountCents, orderId) => {
      if (!discountNeedsApproval(discountCents, permissions, isHighDiscount)) {
        return null;
      }
      if (!approvals) {
        throw new ServiceUnavailableException('Aprovação indisponível.');
      }
      return approvals.authorizeWithin(tx, user, permissions, {
        action: 'bill.discount.high',
        amountCents: discountCents,
        token: dto.approvalToken ?? null,
        ref: `order:${orderId}`,
      });
    },
  };
}
