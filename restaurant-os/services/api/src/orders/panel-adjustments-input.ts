import { ServiceUnavailableException } from '@nestjs/common';
import type { ApprovalGrantService } from '../auth/approval-grant.service';
import type { JwtPayload } from '../auth/auth.types';
import type { DirectOrderInput } from './direct-order.service';
import type { PanelOrderAdjustmentsDto } from './dto/order-adjustments.dto';
import {
  discountApprovalReason,
  discountApprovalRefusal,
  type DiscountLimitCheck,
} from './order-adjustments';

/**
 * QUEM PRECISA DO GERENTE NO DESCONTO (decisoes do dono, 10 e 11/11/2026):
 * a partir do limite do step-up financeiro (`FINANCIAL_STEP_UP_DISCOUNT_CENTS`,
 * R$ 50,00), acima do limite percentual da filial, ou quando quem lanca nao
 * tem `bill.discount.apply`.
 */
export function discountNeedsApproval(
  discountCents: number,
  permissions: readonly string[],
  isHighDiscount: (cents: number) => boolean,
  overLimit = false,
) {
  return (
    overLimit ||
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
    authorizeDiscount: async (
      tx,
      discountCents,
      orderId,
      check: DiscountLimitCheck,
    ) => {
      const reason = discountApprovalReason(
        check,
        isHighDiscount(discountCents),
        permissions.includes('bill.discount.apply'),
      );
      if (!reason) return null;
      if (!approvals) {
        throw new ServiceUnavailableException({
          statusCode: 503,
          code: 'APPROVAL_UNAVAILABLE',
          message: 'Aprovação indisponível.',
        });
      }
      return approvals.authorizeWithin(tx, user, permissions, {
        action: 'bill.discount.high',
        amountCents: discountCents,
        token: dto.approvalToken ?? null,
        ref: `order:${orderId}`,
        refusal: () => discountApprovalRefusal(reason, check),
      });
    },
  };
}
