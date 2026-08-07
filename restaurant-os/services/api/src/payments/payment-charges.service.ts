import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentMethod, PaymentReversalKind } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { safeErrorDescriptor } from '../observability/safe-log';
import { PagSeguroClient } from './pagseguro.client';

const CHARGE_EXPIRES_MIN = 30;

/**
 * Marcador de estorno feito no provedor mas ainda nao espelhado no dominio
 * (crash entre o cancel e o reversePayment). Formato:
 * `REFUND_UNSETTLED:{amountCents}:{providerRefundId}` — a retentativa le o
 * marcador e pula o provedor, indo direto para a compensacao local.
 */
const REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';

/**
 * Marcador de INTENCAO de estorno, persistido ANTES da chamada ao provedor.
 * Formato: `REFUND_ATTEMPT:{amountCents}`. Enquanto ele existir, o desfecho
 * no provedor e desconhecido e TODA retentativa e obrigada a repetir o MESMO
 * valor — sem ele, uma resposta cacheada pela chave de idempotencia (o cancel
 * da 1a tentativa) poderia virar comprovante de um valor DIFERENTE no razao.
 */
const REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';

function isRefundMarker(settleError: string | null): boolean {
  return Boolean(
    settleError?.startsWith(REFUND_UNSETTLED_PREFIX) ||
    settleError?.startsWith(REFUND_ATTEMPT_PREFIX),
  );
}

export interface StuckChargeReconciliationSummary {
  scanned: number;
  settled: number;
  stillPending: number;
  expired: number;
  /**
   * Dinheiro em transito exigindo humano: PAID com settleError (dominio
   * recusou o registro) ou SETTLED com estorno interrompido no meio
   * (REFUND_ATTEMPT/REFUND_UNSETTLED aguardando retentativa).
   */
  requiresManual: number;
  failed: number;
}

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

  /**
   * Estorno de uma cobranca Pix JA LIQUIDADA, amarrado ao PaymentReversal
   * existente do dominio (bills.reversePayment) — nenhuma tabela nova.
   *
   * Ordem provedor-primeiro, espelho do settle: o dinheiro so "volta" nos
   * livros DEPOIS de o provedor confirmar o cancel. Se a compensacao local
   * falhar depois disso, a cobranca ganha o marcador REFUND_UNSETTLED (mesmo
   * papel do settleError no settle) e a retentativa converge SEM chamar o
   * provedor de novo. Idempotencia em duas camadas: `x-idempotency-key`
   * derivada no provedor e a chave unica do PaymentReversal no dominio.
   * Escopo do piloto: UM estorno por cobranca (total ou parcial).
   */
  async refundSettledCharge(
    user: JwtPayload,
    chargeId: string,
    input: { amountCents?: number; reason: string },
  ) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    if (charge.provider !== 'pagseguro') {
      throw new BadRequestException('Provedor sem estorno integrado.');
    }
    const amountCents = input.amountCents ?? charge.amountCents;
    if (
      !Number.isInteger(amountCents) ||
      amountCents <= 0 ||
      amountCents > charge.amountCents
    ) {
      throw new BadRequestException('Valor do estorno invalido.');
    }
    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException('Informe o motivo do estorno.');
    }

    const localKey = `payment-charge-refund:${charge.id}`;
    const existing = await this.prisma.paymentReversal.findFirst({
      where: { tenantId: user.tenantId, branchId, idempotencyKey: localKey },
    });
    if (existing) {
      // Replay: o estorno ja aconteceu de ponta a ponta. Repetir com outro
      // valor e um SEGUNDO estorno — fora do escopo do piloto, recusar.
      if (existing.amountCents !== amountCents) {
        throw new ConflictException(
          'Esta cobranca ja tem um estorno registrado com outro valor.',
        );
      }
      // Crash entre a compensacao e a limpeza do marcador: o reversal existe,
      // entao o marcador (intencao ou cancel pendente) ja cumpriu o papel —
      // o replay termina a convergencia.
      if (isRefundMarker(charge.settleError)) {
        const cleared = await this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: { settleError: null },
        });
        return { charge: cleared, reversalId: existing.id, replayed: true };
      }
      return { charge, reversalId: existing.id, replayed: true };
    }

    if (charge.status !== 'SETTLED') {
      throw new ConflictException(
        'So cobrancas liquidadas aceitam estorno integrado. Concilie a cobranca antes.',
      );
    }

    // A liquidacao gravou o pagamento com a chave `payment-charge:{id}` — e
    // por ela que o registro exato e reencontrado, nunca por heuristica.
    const idempotencyRow = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: user.tenantId,
        scope: 'bill.register-payment',
        key: `payment-charge:${charge.id}`,
      },
      select: { id: true },
    });
    const payment = idempotencyRow
      ? await this.prisma.externalPaymentRecord.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            idempotencyKeyId: idempotencyRow.id,
          },
          include: { reversals: { select: { amountCents: true } } },
        })
      : null;
    if (!payment) {
      throw new ConflictException(
        'Pagamento da liquidacao nao encontrado — concilie manualmente.',
      );
    }
    const reversedCents = payment.reversals.reduce(
      (total, reversal) => total + reversal.amountCents,
      0,
    );
    if (amountCents > payment.amountCents - reversedCents) {
      throw new BadRequestException(
        'Estorno excede o saldo reversivel deste pagamento.',
      );
    }

    let providerRefundId = this.pendingRefundFromMarker(
      charge.settleError,
      amountCents,
    );
    if (!providerRefundId) {
      this.assertRefundAttemptMatches(charge.settleError, amountCents);
      if (!this.pagseguro.enabled()) {
        throw new ServiceUnavailableException(
          'Pix integrado desligado — configure PAGSEGURO_TOKEN.',
        );
      }
      if (!charge.providerChargeId) {
        throw new ConflictException(
          'Cobranca liquidada sem id do provedor — concilie manualmente.',
        );
      }
      const consulted = await this.pagseguro.consultCharge(
        charge.providerChargeId,
      );
      if (consulted.paid && consulted.paidChargeId) {
        // Persistir a INTENCAO antes do fio: se a resposta do cancel se
        // perder, o valor tentado sobrevive ao crash e trava retentativas
        // com outro valor ate o desfecho resolver.
        await this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: { settleError: `${REFUND_ATTEMPT_PREFIX}${amountCents}` },
        });
        const refund = await this.pagseguro.refundPixCharge({
          providerPaidChargeId: consulted.paidChargeId,
          amountCents,
          idempotencyKey: `refund:${charge.id}`,
        });
        providerRefundId = refund.providerRefundId;
      } else if (
        consulted.canceledChargeId &&
        consulted.refundedCents !== null &&
        consulted.refundedCents > 0
      ) {
        // Estorno TOTAL ja processado no provedor com a resposta perdida: a
        // charge aparece CANCELED na consulta e o cancel nao pode (nem
        // precisa) ser repetido. Em vez de um 409 sem saida, o proprio
        // summary vira o comprovante — validado por centavo antes de
        // qualquer escrita no razao.
        if (consulted.refundedCents !== amountCents) {
          throw new ConflictException(
            `Provedor mostra ${consulted.refundedCents} centavos ja estornados nesta cobranca, mas o pedido foi de ${amountCents} — concilie manualmente.`,
          );
        }
        providerRefundId = consulted.canceledChargeId;
        await this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: {
            settleError:
              `${REFUND_UNSETTLED_PREFIX}${amountCents}:${providerRefundId}`.slice(
                0,
                500,
              ),
          },
        });
      } else {
        throw new ConflictException(
          'Provedor nao confirma o pagamento desta cobranca — concilie manualmente.',
        );
      }
    }

    try {
      const bill = await this.bills.reversePayment(
        user,
        charge.billId,
        payment.id,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents,
          reason,
          providerReference: providerRefundId,
        },
        localKey,
      );
      const updated = await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { settleError: null },
      });
      return { charge: updated, bill, replayed: false };
    } catch (error) {
      // O dinheiro JA voltou no provedor. Persistir o marcador ANTES de
      // propagar: a retentativa pula o provedor e so refaz a compensacao.
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          settleError:
            `${REFUND_UNSETTLED_PREFIX}${amountCents}:${providerRefundId}`.slice(
              0,
              500,
            ),
        },
      });
      throw error;
    }
  }

  /**
   * Reconciliador de stuck-paid: cobranca PAID no provedor e pendente local
   * (webhook perdido, crash entre o PAID e o registerPayment) e detectada e
   * convergida re-consultando o provedor — a MESMA rotina idempotente do
   * settle, com a mesma chave. `scope` explicito: o monitor varre o sistema
   * inteiro; a rota autenticada so varre o tenant/filial do operador.
   *
   * O que ele NUNCA faz: reexecutar um registerPayment cujo desfecho ficou
   * ambiguo no journal de idempotencia. Esses casos saem como requiresManual
   * e seguem para o runbook de conciliacao (IdempotencyService.listAmbiguous).
   */
  async reconcileStuckCharges(options: {
    scope: { tenantId: string; branchId: string } | 'SYSTEM_SWEEP';
    now?: Date;
    limit?: number;
    graceMs?: number;
  }): Promise<StuckChargeReconciliationSummary> {
    const summary: StuckChargeReconciliationSummary = {
      scanned: 0,
      settled: 0,
      stillPending: 0,
      expired: 0,
      requiresManual: 0,
      failed: 0,
    };
    // Default-off por construcao: sem token nao existe consulta autoritativa,
    // entao nao existe varredura — e nenhuma chamada de rede.
    if (!this.pagseguro.enabled()) return summary;

    const now = options.now ?? new Date();
    const graceMs = options.graceMs ?? 60_000;
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    // A varredura de sistema e deliberadamente sem tenantId: o journal de
    // cobrancas e varrido por identidade propria (ids nossos) e cada settle
    // re-escopa por tenant/filial na chave composta. A rota de operador passa
    // scope explicito e fica confinada ao proprio tenant.
    const stuck = await this.prisma.paymentCharge.findMany({
      where: {
        provider: 'pagseguro',
        providerChargeId: { not: null },
        updatedAt: { lt: new Date(now.getTime() - graceMs) },
        OR: [
          { status: { in: ['PENDING', 'PAID'] } },
          // Estorno interrompido no meio (intencao com desfecho desconhecido
          // ou cancel confirmado sem compensacao local): a charge e SETTLED,
          // mas ha dinheiro em transito — a varredura LISTA o caso em vez de
          // deixa-lo invisivel ate alguem conferir o extrato do provedor.
          {
            status: 'SETTLED',
            settleError: { startsWith: REFUND_ATTEMPT_PREFIX },
          },
          {
            status: 'SETTLED',
            settleError: { startsWith: REFUND_UNSETTLED_PREFIX },
          },
        ],
        ...(options.scope === 'SYSTEM_SWEEP'
          ? {}
          : {
              tenantId: options.scope.tenantId,
              branchId: options.scope.branchId,
            }),
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    summary.scanned = stuck.length;

    for (const { id } of stuck) {
      try {
        const outcome = await this.settleIfPaid(id);
        if (outcome.status === 'SETTLED') {
          // SETTLED com marcador de estorno = fila de conciliacao (a
          // retentativa do estorno e quem converge; a varredura so reporta).
          if (isRefundMarker(outcome.settleError)) summary.requiresManual += 1;
          else summary.settled += 1;
        } else if (outcome.status === 'EXPIRED') summary.expired += 1;
        else if (outcome.status === 'PAID' && outcome.settleError) {
          summary.requiresManual += 1;
        } else summary.stillPending += 1;
      } catch (error) {
        // Uma cobranca com o provedor fora do ar nao pode travar a varredura
        // das demais — ela volta no proximo ciclo.
        summary.failed += 1;
        this.logger.warn(
          `Reconciliacao da cobranca ${id} falhou: ${safeErrorDescriptor(error).errorType}`,
        );
      }
    }
    return summary;
  }

  /** Varredura confinada ao tenant/filial do operador autenticado. */
  reconcileForUser(
    user: JwtPayload,
  ): Promise<StuckChargeReconciliationSummary> {
    const branchId = this.requireBranch(user);
    return this.reconcileStuckCharges({
      scope: { tenantId: user.tenantId, branchId },
      graceMs: 0,
    });
  }

  /**
   * Um `REFUND_ATTEMPT` pendente e uma chamada ao provedor com desfecho
   * desconhecido. Ate ele resolver (comprovante do cancel ou conversao via
   * consulta), toda retentativa e obrigada a usar o MESMO valor — aceitar
   * outro valor casaria a resposta cacheada da chave de idempotencia com um
   * razao de valor diferente. Marcador ilegivel tambem barra (fail-closed).
   */
  private assertRefundAttemptMatches(
    settleError: string | null,
    amountCents: number,
  ): void {
    if (!settleError?.startsWith(REFUND_ATTEMPT_PREFIX)) return;
    const markedAmount = Number(
      settleError.slice(REFUND_ATTEMPT_PREFIX.length),
    );
    if (markedAmount !== amountCents) {
      throw new ConflictException(
        `Ja existe uma tentativa de estorno de ${markedAmount} centavos com desfecho desconhecido — repita com esse valor.`,
      );
    }
  }

  private pendingRefundFromMarker(
    settleError: string | null,
    amountCents: number,
  ): string | null {
    if (!settleError?.startsWith(REFUND_UNSETTLED_PREFIX)) return null;
    const rest = settleError.slice(REFUND_UNSETTLED_PREFIX.length);
    const separator = rest.indexOf(':');
    if (separator <= 0) return null;
    const markedAmount = Number(rest.slice(0, separator));
    const providerRefundId = rest.slice(separator + 1);
    if (!providerRefundId) return null;
    if (markedAmount !== amountCents) {
      throw new ConflictException(
        `Ja existe um estorno de ${markedAmount} centavos aguardando compensacao — repita com esse valor.`,
      );
    }
    return providerRefundId;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
