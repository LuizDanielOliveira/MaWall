import { Injectable, Logger, Optional } from '@nestjs/common';
import { PublicOrderTicketStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RefundIntentService } from '../payments/refund-intent.service';

export type PublicOrderExpiryResult = {
  /** Pares (tenant, filial) com ticket vencido nesta varredura. */
  branches: number;
  /** Tickets que TRANSICIONARAM para EXPIRED nesta execucao. */
  expired: number;
  /** Filiais em que a transicao falhou; a proxima varredura tenta de novo. */
  failed: number;
};

/**
 * A varredura que faz `expiresAt` significar alguma coisa.
 *
 * `PublicOrderTicketStatus.EXPIRED` existia no enum e `expiresAt` era gravado em
 * todo ticket desde o primeiro dia — mas nada no repositório inteiro lia essa
 * coluna. O efeito prático: um pedido anônimo de seis dias atrás continuava
 * `PENDING_REVIEW` no topo da caixa de entrada (que ordena do mais antigo para o
 * mais novo), e um operador com pressa podia aceitá-lo. Aceitar materializa
 * `Order` + `KitchenTicket` + `Bill` e manda a comanda para a cozinha: comida
 * feita para alguém que pediu na semana passada.
 *
 * ESTE JOB LIMPA A FILA; ELE NÃO É A GARANTIA. Quem impede o aceite tardio é o
 * CAS de `PublicOrderInboxService.accept`, que exige `expiresAt: { gt: now }` na
 * própria transação — síncrono, sem depender de worker, de kill switch nem de
 * intervalo de agendamento. Sem aquela condição, tudo aqui vira defesa única: e
 * uma defesa única que mora num job de 5 em 5 minutos com
 * `PUBLIC_ORDER_EXPIRY_ENABLED`, `BackgroundJobsStatus.mode` e DLQ no caminho
 * some em três estados operacionais reais.
 *
 * SAIR DA INBOX É CONSEQUÊNCIA, NÃO EFEITO SEPARADO. `PublicOrderInboxService.list`
 * filtra por `PENDING_REVIEW` por padrão; sair daquele status é sair da fila.
 *
 * ESCOPO. A descoberta é a única leitura do módulo que atravessa tenants — é o
 * que uma varredura global é. Ela lê APENAS as chaves de escopo
 * (`tenantId`, `branchId`) e nenhuma coluna de conteúdo; a transição roda depois,
 * uma filial por vez, com `tenantId` e `branchId` explícitos no `where` e
 * apoiada no índice `@@index([tenantId, branchId, expiresAt])` que o modelo já
 * declara.
 *
 * E ela está DECLARADA: `GLOBAL_SWEEP_ALLOWLIST` em
 * `scripts/check-public-store-isolation.mjs` nomeia esta consulta (arquivo,
 * modelo, operação) com motivo, e o gate verifica que ela continua lendo só as
 * chaves de escopo. Não confunda o verde daquele gate com prova de escopo desta
 * consulta: até esta correção ele casava SUBSTRING no texto do argumento
 * inteiro, então `by: ['tenantId','branchId']` bastava para aprová-la sem que
 * ninguém olhasse o `where`.
 *
 * IDEMPOTÊNCIA. O `where` da transição exige `status: PENDING_REVIEW`: uma
 * segunda execução sobre o mesmo instante casa zero linhas. Isso é o que torna a
 * varredura segura sob retry do BullMQ, sob takeover de lease e sob duas
 * réplicas do worker — a lease dá exclusão mútua, o CAS dá a garantia.
 *
 * RELÓGIO INJETADO. `now` vem do slot do agendador, não de `new Date()` dentro
 * do laço: duas filiais processadas com meio segundo de diferença precisam
 * concordar sobre o que estava vencido, senão o mesmo ticket pertence a dois
 * instantes lógicos diferentes — e o teste não teria como afirmar nada.
 */
@Injectable()
export class PublicOrderExpiryService {
  private readonly logger = new Logger(PublicOrderExpiryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
    @Optional() private readonly refunds?: RefundIntentService,
  ) {}

  async expireDue(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<PublicOrderExpiryResult> {
    execution?.signal.throwIfAborted();

    const scopes = await this.prisma.publicOrderTicket.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        expiresAt: { lte: now },
      },
      _count: { _all: true },
    });

    if (scopes.length === 0) {
      return { branches: 0, expired: 0, failed: 0 };
    }

    let expired = 0;
    let failed = 0;

    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;

      try {
        const transitioned = await this.prisma.$transaction(async (tx) => {
          // Fence e efeito na MESMA transação, como no `DeadlineService`: o
          // takeover da lease não pode acontecer entre "eu ainda sou o dono" e
          // a escrita.
          await execution?.assertOwnedWithin(tx);
          execution?.signal.throwIfAborted();

          const candidates = await tx.publicOrderTicket.findMany({
            where: {
              tenantId,
              branchId,
              status: PublicOrderTicketStatus.PENDING_REVIEW,
              expiresAt: { lte: now },
            },
            select: { id: true },
            orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
          });
          let transitioned = 0;
          for (const candidate of candidates) {
            const result = await tx.publicOrderTicket.updateMany({
              where: {
                tenantId,
                branchId,
                id: candidate.id,
                status: PublicOrderTicketStatus.PENDING_REVIEW,
                expiresAt: { lte: now },
              },
              data: {
                status: PublicOrderTicketStatus.EXPIRED,
                reviewedAt: now,
                rejectReason: 'Expirado sem revisao dentro do prazo do ticket',
              },
            });
            if (result.count !== 1) continue;
            transitioned += 1;
            await this.refunds?.createForPublicOrderWithin(tx, {
              tenantId,
              branchId,
              publicOrderTicketId: candidate.id,
              reason: 'Pedido do link expirado sem revisao',
              createdBy: 'public-order-expiry',
            });
          }

          if (transitioned === 0) return 0;

          await this.audit.createWithin(tx, {
            tenantId,
            branchId,
            action: 'public_order.expired',
            entity: 'PublicOrderTicket',
            metadata: { expiredCount: transitioned, at: now.toISOString() },
          });

          return transitioned;
        });

        if (transitioned === 0) continue;
        expired += transitioned;

        // Pós-commit e irreversível — por isso fora da transação. A caixa de
        // entrada aberta na tela do gerente precisa perder a linha sem F5.
        this.realtime.emitToBranch(tenantId, branchId, 'public_order.expired', {
          expiredCount: transitioned,
        });
      } catch (error) {
        // Uma filial que falha não pode impedir as outras: o ticket velho da
        // filial B é tão perigoso quanto o da filial A. O CAS garante que a
        // próxima varredura retoma exatamente o que ficou.
        failed += 1;
        this.logger.warn(
          `Falha ao expirar tickets publicos (tenant=${tenantId} branch=${branchId}): ${
            error instanceof Error ? error.message : 'erro desconhecido'
          }`,
        );
      }
    }

    return { branches: scopes.length, expired, failed };
  }
}
