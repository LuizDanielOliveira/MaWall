import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentMethod } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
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
    input: { amountCents: number; billSplitId?: string },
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

    // PaymentCharge is the durable provider intent. Creation and active-target
    // lookup happen under the bill lock; a retry reuses the same row and the
    // same provider idempotency key instead of minting a second QR.
    const charge = await this.prisma.$transaction(async (tx) => {
      const locked = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        billId,
      );
      if (!locked) throw new NotFoundException('Conta nao encontrada.');

      const bill = await tx.bill.findFirst({
        where: { id: billId, tenantId: user.tenantId, branchId },
        select: { id: true, status: true, totalCents: true, paidCents: true },
      });
      if (!bill) throw new NotFoundException('Conta nao encontrada.');
      if (
        bill.status !== 'PAYMENT_REQUESTED' &&
        bill.status !== 'PARTIALLY_PAID'
      ) {
        throw new BadRequestException(
          'Solicite a conta antes de gerar cobranca Pix.',
        );
      }

      const billRemainingCents = Math.max(0, bill.totalCents - bill.paidCents);
      let dueCents = billRemainingCents;
      if (input.billSplitId) {
        const split = await tx.billSplit.findFirst({
          where: {
            id: input.billSplitId,
            billId,
            tenantId: user.tenantId,
            branchId,
          },
          include: { payments: { include: { reversals: true } } },
        });
        if (!split) {
          throw new BadRequestException(
            'A parte selecionada nao pertence a esta conta.',
          );
        }
        const paidCents = split.payments.reduce(
          (total, payment) =>
            total +
            payment.amountCents -
            payment.reversals.reduce(
              (reversed, reversal) => reversed + reversal.amountCents,
              0,
            ),
          0,
        );
        dueCents = Math.max(0, split.totalCents - paidCents);
      } else if (
        (await tx.billSplit.count({
          where: { tenantId: user.tenantId, branchId, billId },
        })) > 0
      ) {
        // Mesma regra do bills.registerPayment: as partes cobrem o SNAPSHOT do
        // total no momento da divisao. Consumo retomado depois disso vira saldo
        // sem dono, que `split()` nao consegue mais rateiar (ele se tranca no
        // primeiro pagamento). Exigir um quinhao para esse excedente deixava a
        // conta impagavel tambem pelo Pix — a porta paralela tem de aceitar o
        // mesmo que o registro manual aceita, senao o QR mente sobre a regra.
        const allocated = await tx.billSplit.aggregate({
          where: { tenantId: user.tenantId, branchId, billId },
          _sum: { totalCents: true },
        });
        const unallocatedCents = Math.max(
          0,
          bill.totalCents - (allocated._sum.totalCents ?? 0),
        );
        // O saldo fora das partes desconta o que ja foi pago sem quinhao, senao
        // ele seria um balde estatico e o mesmo excedente renderia um QR novo a
        // cada clique.
        const unallocatedPayments = await tx.externalPaymentRecord.findMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            billId,
            billSplitId: null,
            // Mesma regra de `paidCents`: pendencia nao e dinheiro recebido.
            method: { not: PaymentMethod.PENDING },
          },
          select: {
            amountCents: true,
            reversals: { select: { amountCents: true } },
          },
        });
        const unallocatedPaidCents = unallocatedPayments.reduce(
          (total, payment) =>
            total +
            Math.max(
              0,
              payment.amountCents -
                payment.reversals.reduce(
                  (reversed, reversal) => reversed + reversal.amountCents,
                  0,
                ),
            ),
          0,
        );
        dueCents = Math.max(0, unallocatedCents - unallocatedPaidCents);
        if (dueCents <= 0) {
          throw new BadRequestException(
            'Selecione uma parte da divisao para gerar o Pix.',
          );
        }
      }
      // Nenhum alvo cobra mais do que a CONTA ainda deve. Na conta sadia
      // soma(partes) == total e o teto nunca morde; com desconto aplicado
      // depois da divisao o quinhao fica MAIOR que o saldo, e sem este Math.min
      // o Pix emitiria um QR a maior — dinheiro que entra de verdade no
      // provedor e que o dominio depois recusa em `registerPayment`.
      dueCents = Math.min(dueCents, billRemainingCents);
      if (input.amountCents > dueCents) {
        throw new BadRequestException(
          `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
        );
      }

      const active = await tx.paymentCharge.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId,
          billSplitId: input.billSplitId ?? null,
          provider: 'pagseguro',
          status: { in: ['PENDING', 'PAID'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (active) {
        if (active.amountCents !== input.amountCents) {
          throw new ConflictException(
            'Ja existe uma cobranca Pix ativa para este saldo. Use-a ou concilie-a antes de gerar outro valor.',
          );
        }
        return active;
      }

      const expiresAt = new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000);
      return tx.paymentCharge.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          billId,
          billSplitId: input.billSplitId ?? null,
          provider: 'pagseguro',
          environment: this.pagseguro.environment(),
          amountCents: input.amountCents,
          status: 'PENDING',
          createdBy: user.sub,
          expiresAt,
        },
      });
    });

    if (
      charge.status === 'PAID' ||
      (charge.providerChargeId && charge.qrText)
    ) {
      return charge;
    }

    try {
      const created = await this.pagseguro.createPixCharge({
        referenceId: charge.id,
        amountCents: input.amountCents,
        expiresAtIso: (
          charge.expiresAt ?? new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000)
        ).toISOString(),
        idempotencyKey: charge.id,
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
          settleError: null,
        },
      });
    } catch (error) {
      // A resposta pode ter se perdido depois de o PagBank criar o pedido.
      // Mantemos a intencao PENDING: novo clique reutiliza a mesma chave no
      // provedor. Marcar FAILED e criar outra linha abriria overcollection.
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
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
          billSplitId: charge.billSplitId ?? undefined,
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
