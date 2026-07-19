import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import { PagSeguroClient } from './pagseguro.client';

const CHARGE_EXPIRES_MIN = 30;

/** Ator-sistema do settle: quem "clica" é a confirmação do provedor. */
function settlementActor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'pagseguro-settlement',
    tenantId,
    branchId,
    email: 'payments@system',
    authVersion: 1,
  };
}

/**
 * M3 — cobrança Pix integrada (PagSeguro) com liquidação exactly-once.
 *
 * O jornal PaymentCharge nasce PENDING com o QR; o dinheiro só entra na conta
 * quando `settleIfPaid` CONSULTA o provedor (webhook nunca é confiado) e o
 * registro passa pelas regras financeiras REAIS do bills.registerPayment —
 * com a chave de idempotência derivada da cobrança, reprocessar webhook ou
 * poll repetido nunca duplica pagamento. Se o domínio recusar (ex.: caixa
 * fechado), a cobrança fica PAID com `settleError` visível para conciliação
 * manual — dinheiro recebido jamais some silenciosamente.
 */
@Injectable()
export class PaymentChargesService {
  private readonly logger = new Logger(PaymentChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pagseguro: PagSeguroClient,
    private readonly bills: BillsService,
  ) {}

  async createPixCharge(
    user: JwtPayload,
    billId: string,
    input: { amountCents: number },
  ) {
    if (!this.pagseguro.enabled()) {
      throw new ServiceUnavailableException(
        'Pix integrado desligado — configure PAGSEGURO_TOKEN.',
      );
    }
    const branchId = this.requireBranch(user);
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }

    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, tenantId: user.tenantId, branchId },
      select: { id: true, status: true, totalCents: true, paidCents: true },
    });
    if (!bill) throw new NotFoundException('Conta nao encontrada.');
    if (bill.status !== 'OPEN' && bill.status !== 'PARTIALLY_PAID') {
      throw new BadRequestException(
        'A conta precisa estar aberta para gerar cobranca Pix.',
      );
    }
    const dueCents = Math.max(0, bill.totalCents - bill.paidCents);
    if (input.amountCents > dueCents) {
      throw new BadRequestException(
        `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
      );
    }

    const expiresAt = new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000);
    const charge = await this.prisma.paymentCharge.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        billId,
        provider: 'pagseguro',
        environment: this.pagseguro.environment(),
        amountCents: input.amountCents,
        status: 'PENDING',
        createdBy: user.sub,
        expiresAt,
      },
    });

    try {
      const created = await this.pagseguro.createPixCharge({
        referenceId: charge.id,
        amountCents: input.amountCents,
        expiresAtIso: expiresAt.toISOString(),
      });
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: created.providerChargeId,
          qrText: created.qrText,
          qrImageUrl: created.qrImageUrl,
        },
      });
    } catch (error) {
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          status: 'FAILED',
          settleError: safeErrorDescriptor(error).errorType,
        },
      });
      throw error;
    }
  }

  async getCharge(user: JwtPayload, chargeId: string) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    return charge;
  }

  /**
   * Poll da UI: consulta o provedor e liquida se pago. Idempotente — pode ser
   * chamado quantas vezes for; a chave de idempotencia trava o registro.
   */
  async refreshAndSettle(user: JwtPayload, chargeId: string) {
    const charge = await this.getCharge(user, chargeId);
    return this.settleIfPaid(charge.id);
  }

  /**
   * Webhook: recebe SO o id de referencia e re-consulta o provedor
   * (anti-spoof por construcao — payload do webhook nunca decide nada).
   */
  async settleFromWebhook(referenceOrProviderId: string): Promise<void> {
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        provider: 'pagseguro',
        OR: [
          { id: referenceOrProviderId },
          { providerChargeId: referenceOrProviderId },
        ],
      },
      select: { id: true },
    });
    if (!charge) return;
    try {
      await this.settleIfPaid(charge.id);
    } catch (error) {
      this.logger.warn(
        `Settle via webhook falhou: ${safeErrorDescriptor(error).errorType}`,
      );
    }
  }

  private async settleIfPaid(chargeId: string) {
    const charge = await this.prisma.paymentCharge.findUnique({
      where: { id: chargeId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    if (charge.status === 'SETTLED') return charge;
    if (
      charge.status === 'CANCELLED' ||
      charge.status === 'FAILED' ||
      !charge.providerChargeId
    ) {
      return charge;
    }

    const consulted = await this.pagseguro.consultCharge(
      charge.providerChargeId,
    );
    if (!consulted.paid) {
      if (
        charge.expiresAt &&
        charge.expiresAt.getTime() < Date.now() &&
        charge.status === 'PENDING'
      ) {
        return this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: { status: 'EXPIRED' },
        });
      }
      return charge;
    }

    const paid = await this.prisma.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
        },
      },
      data: { status: 'PAID', paidAt: charge.paidAt ?? new Date() },
    });

    try {
      await this.bills.registerPayment(
        settlementActor(charge.tenantId, charge.branchId),
        charge.billId,
        {
          method: 'PIX_EXTERNAL',
          amountCents: charge.amountCents,
          note: `Pix integrado PagSeguro (${charge.providerChargeId})`,
        },
        `payment-charge:${charge.id}`,
      );
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { status: 'SETTLED', settledAt: new Date(), settleError: null },
      });
    } catch (error) {
      const descriptor = safeErrorDescriptor(error);
      this.logger.warn(
        `Cobranca paga sem liquidar (conciliar manualmente): ${descriptor.errorType}`,
      );
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: paid.tenantId,
            branchId: paid.branchId,
            id: paid.id,
          },
        },
        data: {
          settleError: descriptor.errorType.slice(0, 500),
        },
      });
    }
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
