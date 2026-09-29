import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockDeliveryRunForUpdate } from '../database/transaction-locks';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { internalError } from '../observability/safe-log';
import { parseRunKey } from './delivery-run-collect';
import {
  countCorrectionRefusal,
  countCorrectionResultFromRevision,
  countCorrectionRevision,
  headFromLegacySummary,
  type CountCorrectionRefusal,
  type CountCorrectionResult,
  type ReceiptHead,
} from './delivery-run-receipt';
import {
  insertReceiptRevisionWithin,
  readReceiptHeadWithin,
  type RunReceiptRevised,
} from './delivery-run-receipt-revisions';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
  type StaffRunReceipt,
} from './delivery-run-receipt.service';
import type { CorrectRunCountDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

/**
 * A CORRECAO DA CONTAGEM DO RECIBO DA CORRIDA (Entregas V3 6.5, FIN03, P5).
 *
 * O Recolher registrou 90 contra 100 e depois a nota de 10 apareceu na
 * mochila; ou o operador errou uma pilha e contou 110. A contagem registrada
 * e um fato fisico, e ele nao se apaga: a correcao e OUTRO fato, uma revisao
 * `COUNT_CORRECTION` so de acrescimo que sucede a cabeca. O R1 continua na
 * linha do tempo exatamente como foi gravado.
 *
 * O QUE ELA NAO FAZ. Nao move dinheiro: nenhum pagamento, conta, parada,
 * caixa, `settledAt` ou `closedAt` e tocado — a revisao descreve, e a gaveta
 * continua com o ajuste do proprio caixa (`cash_register.adjust` no modulo de
 * caixa). Nao acerta nem reabre a corrida: o estado do acerto e o da linha.
 * Nao recalcula o esperado: a diferenca e medida contra o esperado da cabeca.
 *
 * QUEM PODE. `delivery.deliver` + `cash_register.adjust` (P5), no controller:
 * reescrever o que foi CONTADO e a mesma autoridade de reescrever o saldo
 * esperado do caixa.
 *
 * AS TRAVAS. So a corrida (`lockDeliveryRunForUpdate`): nada mais e escrito
 * alem dela, da revisao e da trilha. A versao da corrida entra no CAS
 * (If-Match) e SOBE — e isso que faz um "Acertar agora" aberto numa tela
 * velha falhar limpo com 409, em vez de acertar por cima de uma contagem que
 * o operador nao viu. O acerto seguinte carrega a contagem CORRIGIDA: ele le
 * a cabeca do recibo (`readReceiptHeadWithin`), e a cabeca e esta revisao.
 *
 * O JOURNAL. Dominio pelo caminho legado (`IdempotencyService.run`), como o
 * recolhimento: a mesma chave devolve a mesma resposta; uma resposta perdida
 * depois do commit e recuperada pela revisao cujo `commandId` e o do journal.
 */

/** Recibo da correcao no journal: permanente, como o do recolhimento. */
const PERMANENT_CORRECTION_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);

const REFUSAL_MESSAGES: Record<CountCorrectionRefusal | 'VERSION', string> = {
  VERSION:
    'A corrida mudou desde que o recibo foi aberto. Confira o recibo atualizado antes de corrigir.',
  DELIVERY_RUN_RECEIPT_REVISION_CONFLICT:
    'O recibo ganhou outra revisão desde que foi aberto. Confira a revisão atual antes de corrigir.',
  DELIVERY_RUN_NOT_COLLECTED:
    'Esta corrida não tem contagem registrada para corrigir.',
  DELIVERY_RUN_COUNT_NO_CHANGE:
    'O valor informado é o mesmo da contagem atual: não há o que corrigir.',
};

type Refused = { refused: CountCorrectionRefusal | 'VERSION' };
type Applied = {
  refused: null;
  result: CountCorrectionResult;
  version: number;
  receipt: RunReceiptRevised;
};

@Injectable()
export class DeliveryRunReceiptCorrectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryService,
    private readonly audit: AuditLogService,
    private readonly receipts: DeliveryRunReceiptService,
    /*
     * O journal do comando. `@Optional()` pelo contrato dos vizinhos (specs
     * constroem por posicao): sem ele a correcao continua correta — a versao
     * da corrida e o `seq` impedem a duplicata —, mas a MESMA chave deixa de
     * devolver a mesma resposta. Em producao o Nest injeta o real, e
     * `grafo-de-injecao.spec.ts` confere.
     */
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  async correct(
    tenantId: string,
    branchId: string,
    runKey: string,
    body: CorrectRunCountDto,
    actor: JwtPayload,
    idempotencyKey: string,
    ifMatchVersion: number,
  ): Promise<CountCorrectionResult> {
    if (actor.tenantId !== tenantId || actor.branchId !== branchId) {
      throw new BadRequestException(
        'O operador não pertence à filial desta corrida',
      );
    }
    const parsed = parseRunKey(runKey);
    if (!parsed) throw new BadRequestException('Chave de corrida inválida.');
    if (parsed.kind === 'LEGACY') {
      // Um grupo legado nunca foi recolhido: nao ha contagem para corrigir.
      throw new NotFoundException('Esta corrida ainda não foi recolhida');
    }
    const reason = body.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException({
        code: 'DELIVERY_RUN_CORRECTION_REASON_REQUIRED',
        message: 'Escreva o motivo da correção (pelo menos 3 caracteres).',
      });
    }
    const command = {
      runId: parsed.runId,
      countedCashCents: body.countedCashCents,
      reason,
      baseReceiptId: body.baseReceiptId,
    };
    if (!this.idempotency) {
      return this.execute(tenantId, branchId, command, actor, ifMatchVersion, {
        commandId: randomUUID(),
      });
    }
    return this.idempotency.run<CountCorrectionResult>({
      tenantId,
      branchId,
      scope: MONEY_COMMAND_SCOPES.correctDeliveryRunReceipt,
      key: idempotencyKey,
      request: { ...command, ifMatchVersion },
      expiresAt: PERMANENT_CORRECTION_IDEMPOTENCY_EXPIRY,
      resourceType: 'DeliveryRun',
      resourceId: parsed.runId,
      recoverResult: ({ id }) => this.recover(tenantId, branchId, id),
      handler: ({ id }) =>
        this.execute(tenantId, branchId, command, actor, ifMatchVersion, {
          commandId: id,
        }),
    });
  }

  /**
   * A resposta perdida depois do commit: a revisao DESTE comando, lida pelo
   * `commandId` (unico), e nao a cabeca atual do recibo.
   */
  private async recover(
    tenantId: string,
    branchId: string,
    commandId: string,
  ): Promise<{ result: CountCorrectionResult } | null> {
    const revision = await this.prisma.deliveryRunReceiptRevision.findFirst({
      where: { tenantId, branchId, commandId },
      select: {
        id: true,
        runId: true,
        seq: true,
        kind: true,
        supersedesId: true,
        expectedCashCents: true,
        countedCashCents: true,
        differenceCents: true,
      },
    });
    const result = revision
      ? countCorrectionResultFromRevision(revision)
      : null;
    return result ? { result } : null;
  }

  private async execute(
    tenantId: string,
    branchId: string,
    command: {
      runId: string;
      countedCashCents: number;
      reason: string;
      baseReceiptId: string;
    },
    actor: JwtPayload,
    ifMatchVersion: number,
    journal: { commandId: string },
  ): Promise<CountCorrectionResult> {
    const now = new Date();
    const { runId } = command;
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Refused | Applied> => {
        // SO a corrida: nada mais e escrito aqui alem dela e da revisao.
        const locked = await lockDeliveryRunForUpdate(
          tx,
          tenantId,
          branchId,
          runId,
        );
        if (!locked) throw new NotFoundException('Corrida não encontrada');
        const run = await tx.deliveryRun.findFirst({
          where: { id: runId, tenantId, branchId },
          select: {
            version: true,
            courierId: true,
            collectedAt: true,
            closedAt: true,
            settlementPendingReason: true,
            receiptSeq: true,
            collectionSummary: true,
          },
        });
        if (!run) throw new NotFoundException('Corrida não encontrada');
        // A versao que o operador viu. Recusa sem escrever nada.
        if (run.version !== ifMatchVersion) return { refused: 'VERSION' };

        // A CABECA sob a trava: a ultima revisao da tabela ou, na corrida
        // recolhida antes dela, o recibo v1 lido como cabeca (P2).
        const head: (ReceiptHead & { id: string | null }) | null =
          run.receiptSeq > 0
            ? await readReceiptHeadWithin(tx, {
                tenantId,
                branchId,
                runId,
                seq: run.receiptSeq,
              })
            : run.collectedAt
              ? headFromLegacySummary(run.collectionSummary)
              : null;
        // O recibo que a tela mostra: a revisao, ou o recibo v1 do legado.
        const headReceiptId =
          head?.id ?? head?.body.supersedesLegacyReceiptId ?? null;
        const refusal = countCorrectionRefusal({
          head,
          headReceiptId,
          baseReceiptId: command.baseReceiptId,
          countedCashCents: command.countedCashCents,
        });
        if (refusal || !head) {
          return { refused: refusal ?? 'DELIVERY_RUN_NOT_COLLECTED' };
        }

        // O acerto e o da corrida AGORA: corrigir nao acerta nem reabre.
        const settlement = run.closedAt ? 'SETTLED' : 'PENDING';
        const settlementPendingReason = run.closedAt
          ? null
          : run.settlementPendingReason;
        if (settlement === 'PENDING' && !settlementPendingReason) {
          // Recolhida, nao fechada e sem motivo: a linha contradiz o proprio
          // recolhimento. Falha fechado em vez de gravar um PENDING sem porque.
          throw internalError(
            'DELIVERY_RUN_PENDING_WITHOUT_REASON',
            'A corrida recolhida e aberta nao diz por que o acerto esta pendente.',
          );
        }
        const columns = countCorrectionRevision({
          head,
          countedCashCents: command.countedCashCents,
          reason: command.reason,
          settlement,
          settlementPendingReason,
        });

        // A corrida: versao e sequencia do recibo sobem UMA vez, por CAS na
        // versao lida sob a trava. `collectedCashCents` continua o do gesto.
        const stamped = await tx.deliveryRun.updateMany({
          where: { id: runId, tenantId, branchId, version: run.version },
          data: {
            version: { increment: 1 },
            receiptSeq: { increment: 1 },
          },
        });
        if (stamped.count !== 1) {
          // A linha esta travada por nos: sumir aqui e defeito, nunca corrida.
          throw internalError(
            'DELIVERY_RUN_CORRECTION_CAS_LOST',
            'A corrida travada nao aceitou a correcao.',
          );
        }
        const seq = run.receiptSeq + 1;
        await insertReceiptRevisionWithin(tx, {
          id: journal.commandId,
          tenantId,
          branchId,
          runId,
          seq,
          kind: 'COUNT_CORRECTION',
          supersedesId: head.id,
          commandId: journal.commandId,
          actorId: actor.sub,
          createdAt: now,
          columns,
        });

        // A TRILHA: antes e depois, na mesma transacao, dinheiro so em
        // centavos. O motivo e o mesmo texto livre da nota de
        // `delivery.run.difference` (pode nomear o entregador) e vai na MESMA
        // chave, `note`, que a auditoria redige na escrita
        // (`audit-personal-data-redaction.ts`): o texto fica no recibo, que e
        // a explicacao da diferenca; a trilha guarda que houve motivo. O
        // motivo anterior nao e copiado: ele esta na revisao `supersedesId`.
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: actor.sub,
          action: 'delivery.run.receipt_corrected',
          entity: 'DeliveryRun',
          entityId: runId,
          metadata: {
            receiptId: journal.commandId,
            seq,
            supersedesId: head.id,
            supersedesLegacyReceiptId: columns.body.supersedesLegacyReceiptId,
            courierId: run.courierId,
            expectedCashCents: columns.expectedCashCents,
            previousCountKind: head.countKind,
            previousCountedCashCents: head.countedCashCents,
            previousDifferenceCents: head.differenceCents,
            countedCashCents: columns.countedCashCents,
            differenceCents: columns.differenceCents,
            note: columns.countReason,
            settlement,
            settlementPendingReason,
            previousVersion: run.version,
            version: run.version + 1,
          },
        });

        const result: CountCorrectionResult = {
          ok: true,
          runId,
          receiptId: journal.commandId,
          seq,
          supersedesId: head.id,
          expectedCashCents: columns.expectedCashCents ?? 0,
          countedCashCents: command.countedCashCents,
          differenceCents: columns.differenceCents ?? 0,
        };
        return {
          refused: null,
          result,
          version: run.version + 1,
          receipt: { runId, receiptId: journal.commandId, seq },
        };
      },
    );

    if (outcome.refused !== null) {
      // O 409 leva o recibo ATUAL: a tela redesenha com ele em vez de mandar
      // "tente de novo" no escuro. Sem recibo (nunca recolhida), nulo.
      const current = await this.currentReceipt(tenantId, branchId, runId);
      const code =
        outcome.refused === 'VERSION'
          ? 'DELIVERY_RUN_VERSION_CONFLICT'
          : outcome.refused;
      throw new ConflictException({
        code,
        message: REFUSAL_MESSAGES[outcome.refused],
        current,
      });
    }

    // DEPOIS DO COMMIT: a doca (versao nova da corrida) e o caixa (revisao
    // nova do recibo). So ids e numeros no socket.
    this.delivery.announceRunUpdated(
      tenantId,
      branchId,
      runId,
      outcome.version,
    );
    this.delivery.announceRunReceiptRevised(
      tenantId,
      branchId,
      outcome.receipt,
    );
    return outcome.result;
  }

  private async currentReceipt(
    tenantId: string,
    branchId: string,
    runId: string,
  ): Promise<StaffRunReceipt | null> {
    try {
      return await this.receipts.receipt(
        tenantId,
        branchId,
        runId,
        STAFF_RECEIPT_SCOPE,
      );
    } catch (error) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }
}
