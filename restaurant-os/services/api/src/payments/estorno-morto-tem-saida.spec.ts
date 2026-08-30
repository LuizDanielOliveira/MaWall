import { RefundIntentOutcome, RefundIntentStatus } from '@prisma/client';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { RefundIntentService } from './refund-intent.service';

/**
 * O ESTORNO MORTO GANHA SAIDA — e a saida e do OPERADOR, nao do worker.
 *
 * O QUE EXISTIA. `recordFailure` escrevia `DEAD_LETTER` + `deadLetteredAt` e
 * criava um `OperationalAlert` CRITICAL. Dali em diante nada mais tocava a
 * linha: `processDue` reivindica PENDING, RETRYING e PROCESSING velho — nunca
 * DEAD_LETTER — e nenhum caminho do sistema inteiro limpava `deadLetteredAt`.
 * O intent ficava preso para sempre, o alerta ficava aberto para sempre, e a
 * unica alavanca que se movia na tela era "Ignorar".
 *
 * O QUE ESTAS PROVAS EXIGEM. Duas saidas nomeadas, cada uma com o motivo
 * declarado por quem clica:
 *
 *   - REPROCESSAR: devolve o intent a JANELA de `processDue`. Nao adianta so
 *     mudar o status: se `deadLetteredAt` continuar preenchido, o dinheiro
 *     segue contado como preso em `payment-attention.query.ts` e o alerta
 *     segue com causa ativa. E `attempts` precisa voltar a zero, senao o
 *     primeiro erro re-mata o intent (o teto e `attempts >= MAX_ATTEMPTS`).
 *   - ENCERRAR SEM DEVOLVER: o caso real dos oito presos hoje — a cobranca
 *     nunca foi capturada, entao nao ha centavo para voltar. O desfecho
 *     `NOT_CAPTURED` ja existia no dominio (e o que o worker escreve quando o
 *     PSP confirma que nao capturou); o que faltava era um humano poder
 *     declara-lo.
 *
 * A DISCIPLINA E COPIADA DE `outbox-admin.controller.ts` + `redriveDeadLetter`,
 * e cada peca dela e provada aqui: confirmacao DERIVADA (nao ha corpo generico
 * que sirva para duas linhas diferentes), motivo com piso, `auditLog` gravado
 * ANTES da mutacao (uma acao de dinheiro sem rastro nao pode existir nem por um
 * instante) e `updateMany` reafirmando o estado esperado — para duas pessoas
 * clicando junto nao produzirem duas acoes.
 */

const TENANT = 'tenant-px02';
const BRANCH = 'branch-px02';
const INTENT_ID = 'refund-morto-1';

const USER: JwtPayload = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'dono@restaurante.test',
  authVersion: 1,
};

type Registro = Record<string, unknown>;
type Escrita = { where: Registro; data: Registro };
type Contagem = { count: number };
type Criacao = { data: Registro };

function morto(overrides: Registro = {}) {
  return {
    id: INTENT_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    paymentChargeId: 'charge-1',
    billId: null,
    deliveryOrderId: null,
    publicOrderTicketId: 'ticket-1',
    reason: 'pedido recusado',
    amountCents: 4200,
    provider: 'mercadopago',
    providerChargeId: 'MP-1',
    status: RefundIntentStatus.DEAD_LETTER,
    outcome: null,
    attempts: 8,
    lastErrorCode: 'REFUND_PROVIDER_NOT_TERMINAL',
    deadLetteredAt: new Date('2026-08-27T12:00:00.000Z'),
    ...overrides,
  };
}

/**
 * Os mocks sao TIPADOS (`jest.fn<Retorno, [Argumento]>`) em vez de lidos com
 * `as` depois. Nao e preciosismo de tipo: e o que permite afirmar sobre o
 * ARGUMENTO da escrita sem um cast, e cast em prova de dinheiro e como o
 * `_data` que a tela usava — apaga o unico lugar onde o compilador ainda podia
 * discordar da gente.
 */
function harness(intentRow: Registro | null = morto()) {
  const ordem: string[] = [];
  const tx = {
    refundIntent: {
      findFirst: jest.fn<Promise<Registro | null>, [{ where: Registro }]>(
        () => {
          ordem.push('findFirst');
          return Promise.resolve(intentRow);
        },
      ),
      updateMany: jest.fn<Promise<Contagem>, [Escrita]>(() => {
        ordem.push('updateMany');
        return Promise.resolve({ count: 1 });
      }),
    },
    auditLog: {
      create: jest.fn<Promise<{ id: string }>, [Criacao]>(() => {
        ordem.push('auditLog');
        return Promise.resolve({ id: 'audit-1' });
      }),
    },
    outboxEvent: {
      create: jest.fn<Promise<{ id: string }>, [Criacao]>(() => {
        ordem.push('outbox');
        return Promise.resolve({ id: 'outbox-1' });
      }),
    },
    operationalAlert: {
      updateMany: jest.fn<Promise<Contagem>, [Escrita]>(() => {
        ordem.push('alerta');
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      Promise.resolve(callback(tx)),
    ),
  };
  const service = new RefundIntentService(
    prisma as never,
    { enabled: () => true } as never,
    {} as never,
  );
  return { service, prisma, tx, ordem };
}

function dadosDoUpdate(
  tx: ReturnType<typeof harness>['tx'],
): Escrita | undefined {
  return tx.refundIntent.updateMany.mock.calls.at(0)?.at(0);
}

describe('estorno morto: o operador tem saida', () => {
  describe('reprocessar', () => {
    it('devolve o intent a janela de processDue: limpa deadLetteredAt, zera attempts e agenda agora', async () => {
      const { service, tx } = harness();

      const resultado = await service.redriveDeadLetter(USER, INTENT_ID, {
        confirmation: `REDRIVE:REFUND:${INTENT_ID}`,
        reason: 'conta do Mercado Pago revinculada',
      });

      const update = dadosDoUpdate(tx);
      expect(update?.data.status).toBe(RefundIntentStatus.PENDING);
      /*
       * `deadLetteredAt: null` NAO e cosmetico e nao e opcional. Tres leitores
       * decidem por ele: a constraint `RefundIntent_terminal_shape` (status
       * fora de SUCCEEDED/DEAD_LETTER exige os tres campos terminais nulos),
       * `attentionOf` em `payment-attention.query.ts:169` e o ramo novo de
       * `inspect`. Sem esta linha o banco recusa a escrita, e se recusasse
       * menos o dinheiro seguiria contado como preso.
       */
      expect(update?.data.deadLetteredAt).toBeNull();
      expect(update?.data.outcome).toBeNull();
      expect(update?.data.completedAt).toBeNull();
      // Sem zerar, `attempts: 8 >= MAX_ATTEMPTS` re-mata no primeiro erro.
      expect(update?.data.attempts).toBe(0);
      expect(update?.data.nextAttemptAt).toBeInstanceOf(Date);
      expect(update?.data.lockedAt).toBeNull();
      expect(update?.data.lockedBy).toBeNull();
      expect(resultado.status).toBe(RefundIntentStatus.PENDING);
      expect(resultado.refundIntentId).toBe(INTENT_ID);
    });

    it('reafirma o estado esperado no proprio updateMany, escopado por tenant e filial', async () => {
      const { service, tx } = harness();

      await service.redriveDeadLetter(USER, INTENT_ID, {
        confirmation: `REDRIVE:REFUND:${INTENT_ID}`,
        reason: 'conta do Mercado Pago revinculada',
      });

      const update = dadosDoUpdate(tx);
      expect(update?.where).toMatchObject({
        id: INTENT_ID,
        tenantId: TENANT,
        branchId: BRANCH,
        status: RefundIntentStatus.DEAD_LETTER,
      });
    });

    it('grava o auditLog ANTES de mudar a linha', async () => {
      const { service, ordem } = harness();

      await service.redriveDeadLetter(USER, INTENT_ID, {
        confirmation: `REDRIVE:REFUND:${INTENT_ID}`,
        reason: 'conta do Mercado Pago revinculada',
      });

      expect(ordem.indexOf('auditLog')).toBeGreaterThanOrEqual(0);
      expect(ordem.indexOf('auditLog')).toBeLessThan(
        ordem.indexOf('updateMany'),
      );
    });

    it('recusa confirmacao derivada de OUTRA linha', async () => {
      const { service, tx } = harness();

      await expect(
        service.redriveDeadLetter(USER, INTENT_ID, {
          confirmation: 'REDRIVE:REFUND:refund-do-vizinho',
          reason: 'conta do Mercado Pago revinculada',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.refundIntent.updateMany).not.toHaveBeenCalled();
    });

    it('recusa motivo curto demais para servir de rastro', async () => {
      const { service } = harness();

      await expect(
        service.redriveDeadLetter(USER, INTENT_ID, {
          confirmation: `REDRIVE:REFUND:${INTENT_ID}`,
          reason: 'ok',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('perde a corrida com honestidade quando outra pessoa clicou primeiro', async () => {
      const { service, tx } = harness();
      tx.refundIntent.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.redriveDeadLetter(USER, INTENT_ID, {
          confirmation: `REDRIVE:REFUND:${INTENT_ID}`,
          reason: 'conta do Mercado Pago revinculada',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('encerrar sem devolver', () => {
    it('fecha como NOT_CAPTURED, com completedAt e sem deadLetteredAt', async () => {
      const { service, tx } = harness();

      const resultado = await service.closeDeadLetter(USER, INTENT_ID, {
        confirmation: `CLOSE:REFUND:${INTENT_ID}`,
        reason: 'cobranca nunca foi paga pelo cliente',
        closeReason: 'SEM_CAPTURA',
      });

      const update = dadosDoUpdate(tx);
      expect(update?.data.status).toBe(RefundIntentStatus.SUCCEEDED);
      expect(update?.data.outcome).toBe(RefundIntentOutcome.NOT_CAPTURED);
      expect(update?.data.completedAt).toBeInstanceOf(Date);
      expect(update?.data.deadLetteredAt).toBeNull();
      expect(resultado.outcome).toBe(RefundIntentOutcome.NOT_CAPTURED);
    });

    it('nao inventa recibo de provedor nem valor devolvido', async () => {
      const { service, tx } = harness();

      await service.closeDeadLetter(USER, INTENT_ID, {
        confirmation: `CLOSE:REFUND:${INTENT_ID}`,
        reason: 'cobranca nunca foi paga pelo cliente',
        closeReason: 'SEM_CAPTURA',
      });

      /*
       * O worker so grava `providerReceiptDigest` com resposta autoritativa do
       * PSP na mao. Este caminho nao fala com ninguem: escrever um digest aqui
       * seria fabricar a prova que a constraint
       * `RefundIntent_receipt_digest_shape` existe para guardar.
       */
      const update = dadosDoUpdate(tx);
      expect(update?.data).not.toHaveProperty('providerReceiptDigest');
      expect(update?.data).not.toHaveProperty('providerRefundId');
      expect(update?.data.providerRefundedCents).toBe(0);
    });

    it('recusa vocabulario de motivo fora da lista declarada', async () => {
      const { service, tx } = harness();

      await expect(
        service.closeDeadLetter(USER, INTENT_ID, {
          confirmation: `CLOSE:REFUND:${INTENT_ID}`,
          reason: 'cobranca nunca foi paga pelo cliente',
          closeReason: 'PORQUE_SIM' as never,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.refundIntent.updateMany).not.toHaveBeenCalled();
    });

    it('grava o auditLog antes da mutacao e emite o evento de encerramento', async () => {
      const { service, ordem, tx } = harness();

      await service.closeDeadLetter(USER, INTENT_ID, {
        confirmation: `CLOSE:REFUND:${INTENT_ID}`,
        reason: 'cobranca nunca foi paga pelo cliente',
        closeReason: 'SEM_CAPTURA',
      });

      expect(ordem.indexOf('auditLog')).toBeLessThan(
        ordem.indexOf('updateMany'),
      );
      const evento = tx.outboxEvent.create.mock.calls.at(0)?.at(0);
      expect(evento?.data).toMatchObject({
        eventType: 'payment.refund.dead_letter_closed',
        aggregateId: INTENT_ID,
      });
    });
  });

  it('fecha o AVISO na mesma transacao da acao, sem exigir um segundo clique', async () => {
    /*
     * O defeito que esta prova impede de voltar: o operador faz a acao de
     * verdade e o cartao CRITICAL continua aberto na central, porque encerrar
     * o alerta era um segundo botao que ninguem tem como adivinhar que precisa
     * apertar. Na mesma transacao, ou nao aconteceu.
     */
    const { service, tx } = harness();

    const resultado = await service.closeDeadLetter(USER, INTENT_ID, {
      confirmation: `CLOSE:REFUND:${INTENT_ID}`,
      reason: 'cobranca nunca foi paga pelo cliente',
      closeReason: 'SEM_CAPTURA',
    });

    const fechamento = tx.operationalAlert.updateMany.mock.calls.at(0)?.at(0);
    expect(fechamento?.where).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      type: 'PAYMENT_REFUND_DEAD_LETTER',
      entityId: INTENT_ID,
    });
    expect(fechamento?.data.status).toBe('RESOLVED');
    // Quem resolveu foi uma PESSOA, com nome. "Resolvida automaticamente" e
    // um carimbo diferente e a tela mostra os dois de forma diferente.
    expect(fechamento?.data.autoResolved).toBe(false);
    expect(fechamento?.data.resolvedBy).toBe(USER.sub);
    expect(resultado.alertsResolved).toBe(1);
  });

  it('nao encontra a linha de outra filial (escopo escrito na propria consulta)', async () => {
    const { service, tx } = harness(null);

    await expect(
      service.closeDeadLetter(USER, INTENT_ID, {
        confirmation: `CLOSE:REFUND:${INTENT_ID}`,
        reason: 'cobranca nunca foi paga pelo cliente',
        closeReason: 'SEM_CAPTURA',
      }),
    ).rejects.toThrow(/nao encontrad/i);

    const busca = tx.refundIntent.findFirst.mock.calls.at(0)?.at(0);
    expect(busca?.where).toMatchObject({
      id: INTENT_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: RefundIntentStatus.DEAD_LETTER,
    });
  });
});
