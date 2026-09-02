import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { PaymentChargeRail, PublicOrderTicketStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { BackgroundJobLeaseExecutionContext } from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import { RefundIntentService } from '../payments/refund-intent.service';
import {
  PUBLIC_ORDER_RELEASE,
  PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS,
  type PublicOrderRelease,
} from '../payments/public-order-release.port';
import {
  PUBLIC_ORDER_CHARGE_RECONCILER,
  type PublicOrderChargeReconciler,
} from '../payments/public-order-charge-reconciler.port';

export type PublicOrderStrandedReleaseResult = {
  branches: number;
  /** Tickets retidos com cobranca paga que foram entregues a loja. */
  released: number;
  /**
   * Tickets ja liberados cujo aviso/aceite automatico nao tinha sido entregue
   * (marcador `releaseEffectsPendingAt` mais velho que a carencia) e foram
   * passados de novo pela porta de liberacao. Um numero diferente de zero e o
   * sinal de que houve crash entre o commit e o efeito — vale olhar o log.
   */
  redelivered: number;
  failed: number;
};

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
    /*
     * QUEM ENTREGA O PEDIDO PAGO A LOJA — a MESMA implementacao que a
     * liquidacao usa, e nao uma copia.
     *
     * Injetado por INTERFACE e por token explicito: a implementacao concreta
     * (`PublicOrderInboxService`) ja depende de `PaymentChargesService`, e
     * amarrar a classe aqui puxaria metade do modulo de pagamentos para dentro
     * de um job de varredura. A interface e a superficie inteira que este
     * arquivo precisa — um metodo, idempotente por contrato.
     *
     * `@Optional()` pelo mesmo motivo de `refunds`: specs antigas constroem
     * este servico a mao, e sem o parametro a varredura simplesmente nao acha
     * ninguem para liberar e devolve zero — que e o comportamento certo para um
     * processo que nao carrega o storefront.
     */
    @Optional()
    @Inject(PUBLIC_ORDER_RELEASE)
    private readonly release?: PublicOrderRelease,
    /*
     * QUEM RECONSULTA UMA COBRANCA PRESA (cartao OU Pix) — ver
     * `PublicOrderChargeReconciler`. Mesma doutrina do `release` acima: porta,
     * token explicito, `@Optional()`.
     */
    @Optional()
    @Inject(PUBLIC_ORDER_CHARGE_RECONCILER)
    private readonly chargeReconciler?: PublicOrderChargeReconciler,
  ) {}

  /**
   * O ELO QUE FALTAVA ANTES DE `releaseStrandedPaid` — para OS DOIS trilhos.
   *
   * `releaseStrandedPaid` resgata ticket retido cuja cobranca ja esta `PAID`.
   * Ele nunca resgatou a cobranca parada em `PENDING`, porque para ela o
   * dinheiro "nao entrou" — e ninguem, em lugar nenhum, voltava a perguntar ao
   * provedor se tinha entrado:
   *
   *  - o CARTAO liquidava SO na resposta sincrona de `createCardCharge`;
   *    `in_process`, um soluco de rede, um 5xx deixavam a cobranca `PENDING`
   *    para sempre (fechado nos PRs #113/#114);
   *  - o PIX parecia ter rede ("webhook E varredura"), mas a varredura morava
   *    no `PixChargeReconcilerMonitor`, que exige `legacyTimers` — FALSO em
   *    producao, onde o modo real e queue. Em producao o PIX tinha uma chance
   *    so, o webhook, e webhook se perde. Esta varredura, que roda em QUEUE,
   *    filtrava `rail: CARD` e deixava o PIX de fora (auditoria 27/08/2026).
   *
   * Nos dois casos o ticket fica RETIDO junto — invisivel na fila, na cozinha
   * e na lista, com o cliente vendo "aguardando a confirmacao da loja" numa
   * tela que a loja nunca recebeu.
   *
   * ORDEM: esta varredura roda ANTES de `releaseStrandedPaid`, que roda antes
   * de `expireDue`. Reconsultar transforma `PENDING` em `PAID`; liberar
   * transforma `PAID` em pedido na fila; expirar so alcanca o que sobrou. Trocar
   * a ordem faz o pedido pago vencer no mesmo ciclo em que seria resgatado.
   *
   * A CARENCIA DE UM MINUTO existe para nao brigar com o caminho sincrono: uma
   * cobranca criada agora ainda esta sendo respondida (ou com o QR aberto na
   * tela do cliente), e reconsultar por cima dela so gasta rede para chegar na
   * mesma resposta.
   *
   * A DESCOBERTA GLOBAL le APENAS as chaves de escopo, igual as duas irmas, e
   * esta declarada em `GLOBAL_SWEEP_ALLOWLIST` no gate de isolamento.
   */
  async reconcileStuckPublicOrderCharges(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{ branches: number; reconciled: number; failed: number }> {
    if (!this.chargeReconciler) {
      return { branches: 0, reconciled: 0, failed: 0 };
    }
    const carencia = new Date(now.getTime() - 60_000);
    /*
     * OS DOIS TRILHOS, por lista explicita e nao por ausencia de filtro: a
     * maquininha (TERMINAL) nao emite cobranca de link publico, e um dia em
     * que emitir alguem vai ter de decidir DE PROPOSITO se ela entra aqui.
     */
    const trilhos = [PaymentChargeRail.CARD, PaymentChargeRail.PIX];
    const scopes = await this.prisma.paymentCharge.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        rail: { in: trilhos },
        status: 'PENDING',
        /*
         * SEM FILTRO DE `providerChargeId` — e a ausencia dele e o conserto.
         *
         * A primeira versao desta varredura exigia `providerChargeId: { not:
         * null }`, e com isso deixava de fora exatamente a linha em que o
         * dinheiro tem MAIS chance de estar preso: aquela cuja CRIACAO lancou.
         * Nesse caminho a excecao aconteceu do NOSSO lado da conversa, entao
         * ela nao prova que o provedor nao criou e cobrou o pagamento.
         *
         * `reconcilePublicOrderCharge` sabe achar essa linha pela referencia
         * externa (que e o proprio id da cobranca) antes de liquidar — nos
         * dois trilhos.
         */
        publicOrderTicketId: { not: null },
        createdAt: { lt: carencia },
      },
      _count: { _all: true },
    });
    if (scopes.length === 0) return { branches: 0, reconciled: 0, failed: 0 };

    let reconciled = 0;
    let failed = 0;

    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;
      try {
        const presas = await this.prisma.paymentCharge.findMany({
          where: {
            tenantId,
            branchId,
            rail: { in: trilhos },
            status: 'PENDING',
            publicOrderTicketId: { not: null },
            createdAt: { lt: carencia },
          },
          select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          // Teto por ciclo: a varredura roda a cada cinco minutos e nao pode
          // virar uma tempestade de rede contra o provedor num dia ruim.
          take: 50,
        });
        for (const cobranca of presas) {
          execution?.signal.throwIfAborted();
          try {
            await this.chargeReconciler.reconcilePublicOrderCharge({
              tenantId,
              branchId,
              chargeId: cobranca.id,
            });
            reconciled += 1;
          } catch (error) {
            /*
             * UMA COBRANCA QUE FALHA NAO DERRUBA AS OUTRAS. Falha aqui e quase
             * sempre transporte, e o proximo ciclo tenta de novo — o estado no
             * banco nao mudou, entao repetir e seguro.
             */
            failed += 1;
            this.logger.warn(
              JSON.stringify({
                event: 'public_order_charge_reconcile_failed',
                chargeRef: opaqueOperationalRef(cobranca.id),
                ...safeErrorDescriptor(error),
              }),
            );
          }
        }
      } catch (error) {
        failed += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'public_order_charge_reconcile_branch_failed',
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }

    return { branches: scopes.length, reconciled, failed };
  }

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

  /**
   * O PEDIDO QUE FOI PAGO E QUE NINGUEM ENTREGOU A LOJA.
   *
   * POR QUE ESTA VARREDURA PRECISOU EXISTIR. `publicOrderPaymentFirst` passou a
   * nascer LIGADO em 27/08/2026, e com isso a retencao deixou de ser uma opcao
   * que poucas filiais ligavam e virou o caminho normal de todo pedido pago
   * online. Isso muda a gravidade de uma falha que sempre esteve la.
   *
   * O UNICO caminho que entrega um ticket retido a loja e
   * `PublicOrderInboxService.releaseAfterPayment`, chamado pelo hub logo depois
   * de a cobranca virar `PAID`. Essa chamada NAO propaga erro — de proposito,
   * porque uma falha ali nao pode desfazer um pagamento que ja aconteceu. O
   * preco desse desenho e que a falha fica muda: se o hub nao estiver ligado,
   * se a chamada estourar, ou se o processo morrer entre a escrita do `PAID` e
   * a liberacao, o cliente pagou e o pedido nunca aparece para ninguem.
   *
   * E NADA RETENTAVA. O reconciliador de cobrancas re-consulta o provedor para
   * cobranca PENDENTE; cobranca ja `PAID` ele nao revisita, e nao deveria
   * mesmo — o trabalho dele e descobrir pagamento, nao entregar pedido. Ficava
   * um buraco entre os dois: dinheiro no lugar certo, comida que nunca foi
   * feita, e ninguem varrendo o meio.
   *
   * POR QUE AQUI, e nao num job novo. Este servico ja varre exatamente o mesmo
   * conjunto — ticket `PENDING_REVIEW` — sob a mesma lease, no mesmo slot, com
   * o mesmo relogio injetado. Um job separado duplicaria a descoberta global
   * (que e a parte cara e a unica que atravessa tenants) para reler as mesmas
   * linhas meio minuto depois.
   *
   * ORDEM IMPORTA, e o chamador a respeita: liberar ANTES de expirar. Um ticket
   * pago que vence no mesmo slot precisa chegar a loja, e nao virar estorno —
   * `releaseAfterPayment` exige `PENDING_REVIEW`, entao expirar primeiro
   * fecharia a porta para o pedido que tinha o melhor direito de passar.
   *
   * A LIBERACAO CONTINUA SENDO A DE SEMPRE. Este metodo nao escreve
   * `releasedToStoreAt` com as proprias maos: ele descobre quem esta preso e
   * chama o mesmo `releaseAfterPayment`, que ja carrega o CAS, a auditoria, o
   * evento de tempo real e o aceite automatico. Duplicar aquilo aqui criaria
   * dois lugares que precisam concordar sobre o que "chegar a loja" significa.
   */
  async releaseStrandedPaid(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<PublicOrderStrandedReleaseResult> {
    execution?.signal.throwIfAborted();
    if (!this.release) {
      return { branches: 0, released: 0, redelivered: 0, failed: 0 };
    }

    /*
     * A DESCOBERTA GLOBAL, e ela e a mesma da expiracao em forma e em escopo:
     * le APENAS as chaves de escopo, e o trabalho roda uma filial por vez com
     * `tenantId`/`branchId` explicitos. Esta declarada em
     * `GLOBAL_SWEEP_ALLOWLIST` no gate de isolamento junto com a irma.
     *
     * `expiresAt: { gt: now }` estreita o conjunto ao que ainda pode virar
     * pedido — e o mesmo recorte que `releaseAfterPayment` faria adiante, so
     * que aplicado antes de ler qualquer linha.
     */
    const scopes = await this.prisma.publicOrderTicket.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        releasedToStoreAt: null,
        expiresAt: { gt: now },
      },
      _count: { _all: true },
    });

    let released = 0;
    let failed = 0;

    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;

      try {
        const presos = await this.prisma.publicOrderTicket.findMany({
          where: {
            tenantId,
            branchId,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releasedToStoreAt: null,
            expiresAt: { gt: now },
          },
          select: { id: true },
          orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
        });
        if (presos.length === 0) continue;

        /*
         * QUEM PAGOU, e a pergunta e feita ao BANCO e nao ao provedor.
         *
         * `PAID` nesta tabela ja significa "consultamos o provedor com a
         * credencial da conta e o dinheiro entrou" — quem escreve esse estado e
         * `settleIfPaid`, nunca um payload de webhook. Reconsultar o provedor
         * aqui seria pagar de novo por uma resposta que ja temos gravada, e
         * ainda por cima transformaria uma varredura de reparo numa varredura
         * de rede.
         */
        const pagas = await this.prisma.paymentCharge.findMany({
          where: {
            tenantId,
            branchId,
            publicOrderTicketId: { in: presos.map((t) => t.id) },
            status: 'PAID',
          },
          select: { publicOrderTicketId: true },
        });

        for (const ticketId of new Set(
          pagas
            .map((c) => c.publicOrderTicketId)
            .filter((id): id is string => id !== null),
        )) {
          execution?.signal.throwIfAborted();
          await this.release.releaseAfterPayment({
            tenantId,
            branchId,
            ticketId,
          });
          released += 1;
        }
      } catch (error) {
        // Uma filial que falha nao pode impedir as outras — mesma razao da
        // expiracao. O CAS de `releaseAfterPayment` garante que a proxima
        // varredura retoma sem entregar nada duas vezes.
        failed += 1;
        this.logger.warn(
          `Falha ao liberar tickets pagos retidos (tenant=${tenantId} branch=${branchId}): ${
            error instanceof Error ? error.message : 'erro desconhecido'
          }`,
        );
      }
    }

    /*
     * A SEGUNDA DESCOBERTA: liberacao que commitou e nao avisou. Roda DEPOIS
     * da primeira e nao dentro dela porque o conjunto e outro
     * (`releasedToStoreAt` ja preenchido), e porque uma filial que aparece
     * nas duas nao pode ser contada como duas.
     */
    const reentrega = await this.redeliverPendingReleaseEffects(now, execution);
    const filiais = new Set(
      [...scopes, ...reentrega.scopes].map(
        (scope) => `${scope.tenantId}::${scope.branchId}`,
      ),
    );

    return {
      branches: filiais.size,
      released,
      redelivered: reentrega.redelivered,
      failed: failed + reentrega.failed,
    };
  }

  /**
   * O PEDIDO PAGO QUE CHEGOU A FILA E NINGUEM FOI AVISADO.
   *
   * A varredura acima resgata o ticket cuja LIBERACAO nao aconteceu. Esta
   * resgata o ticket cuja liberacao aconteceu e cujo EFEITO nao: o CAS de
   * `releaseAfterPayment` commitou `releasedToStoreAt` e o processo morreu
   * antes de emitir `public_order.received` e tentar o aceite automatico
   * (auditoria de 01/09/2026, CACE-DL-02). Ate 02/09/2026 esse ticket era
   * invisivel para qualquer reparo: a descoberta acima exige
   * `releasedToStoreAt IS NULL`, e o webhook reentregue batia no CAS e saia.
   *
   * O QUE A TORNA POSSIVEL e o marcador `releaseEffectsPendingAt`, gravado no
   * MESMO statement do CAS e limpo so depois do efeito. A carencia existe para
   * nao brigar com a entrega sincrona em voo: um marcador de dez segundos e um
   * vencedor ainda emitindo, nao um vencedor morto.
   *
   * A ENTREGA CONTINUA SENDO A DE SEMPRE: o ticket volta pelo mesmo
   * `releaseAfterPayment`, que le o marcador, respeita a carencia e reexecuta
   * o aviso e o aceite. Emitir daqui criaria o segundo lugar que precisa saber
   * o que "chegar a loja" significa.
   *
   * So ticket ainda `PENDING_REVIEW` e nao vencido: o que ja foi decidido ou
   * expirou nao merece "PEDIDO NOVO", e o marcador que sobrar nesses e inerte
   * — ninguem o le fora deste recorte.
   */
  private async redeliverPendingReleaseEffects(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<{
    scopes: Array<{ tenantId: string; branchId: string }>;
    redelivered: number;
    failed: number;
  }> {
    const carencia = new Date(
      now.getTime() - PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS,
    );
    const scopes = await this.prisma.publicOrderTicket.groupBy({
      by: ['tenantId', 'branchId'],
      where: {
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        releaseEffectsPendingAt: { lt: carencia },
        expiresAt: { gt: now },
      },
      _count: { _all: true },
    });

    let redelivered = 0;
    let failed = 0;

    for (const scope of scopes) {
      execution?.signal.throwIfAborted();
      const { tenantId, branchId } = scope;
      try {
        const pendentes = await this.prisma.publicOrderTicket.findMany({
          where: {
            tenantId,
            branchId,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releaseEffectsPendingAt: { lt: carencia },
            expiresAt: { gt: now },
          },
          select: { id: true },
          orderBy: [{ releaseEffectsPendingAt: 'asc' }, { id: 'asc' }],
        });
        for (const ticket of pendentes) {
          execution?.signal.throwIfAborted();
          await this.release!.releaseAfterPayment({
            tenantId,
            branchId,
            ticketId: ticket.id,
          });
          redelivered += 1;
        }
      } catch (error) {
        // Mesma doutrina da descoberta acima: uma filial que falha nao pode
        // impedir as outras, e o marcador continua la para a proxima passagem.
        failed += 1;
        this.logger.warn(
          `Falha ao reentregar o aviso de pedido pago (tenant=${tenantId} branch=${branchId}): ${
            error instanceof Error ? error.message : 'erro desconhecido'
          }`,
        );
      }
    }

    return { scopes, redelivered, failed };
  }
}
