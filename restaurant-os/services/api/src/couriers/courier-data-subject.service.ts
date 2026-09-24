import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CourierStatus, DeliveryStatus, Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { ERASED_SUBJECT_NAME } from '../customers/data-subject.service';
import {
  PERSONAL_DATA_MODELS,
  RETENTION_POLICY_VERSION,
} from '../data-retention/retention-policy';
import { TENANT_OFFBOARDING_PLAN } from '../data-retention/tenant-offboarding-plan';
import { PrismaService } from '../database/prisma.service';
import { lockCourierJourney } from '../delivery/courier-journey-lock';
import { RealtimeService } from '../realtime/realtime.service';
import type { AnonymizeCourierDto } from './dto/anonymize-courier.dto';

/**
 * OS DIREITOS DO TITULAR ENTREGADOR — 30/08/2026.
 *
 * ================================================================
 * A MEDICAO QUE DECIDIU O DESENHO DESTA PORTA
 * ================================================================
 *
 * A pergunta era: como o entregador se autentica hoje? A resposta, medida e
 * nao suposta, e QUE ELE NAO SE AUTENTICA.
 *
 *   - `Courier` nao tem e-mail, senha, `authVersion` nem qualquer coluna de
 *     credencial. Ele nao e um `User`: e uma FICHA que o restaurante mantem.
 *   - A unica credencial que o schema desenha para ele e `CourierRunToken` — o
 *     link que ele abre no proprio celular. Ate 18/09/2026 esse link nao tinha
 *     escritor em `src`; desde entao `CourierLinkService` o emite e o portal
 *     (`/public/v1/run/:token`) o consome. Ele identifica o entregador, mas e
 *     uma credencial de RELATO DA ROTA — circula em conversa de WhatsApp, vive
 *     30 dias e pode estar na mao de quem achou o celular — e nao de exercicio
 *     de direitos do titular.
 *
 * ENTAO CONTINUA NAO EXISTINDO CAMINHO AUTENTICADO PARA O ENTREGADOR PEDIR ESTE
 * RELATORIO, e a decisao e deliberada: um documento com tudo o que o sistema
 * sabe da pessoa nao pode sair por um link que circula em grupo. O que este
 * arquivo entrega e o CAMINHO OPERADO PELO RESTAURANTE: o entregador pede por
 * telefone, WhatsApp ou pessoalmente, e alguem com `delivery.courier.manage`
 * executa por ele. A auditoria registra quem executou (`AuditLog.userId`) e o
 * motivo escrito do pedido — e e por isso que `reason` e obrigatorio tambem
 * aqui, onde do outro lado da linha nao ha ninguem autenticado para provar
 * que pediu.
 *
 * Uma rota `me` para o titular exigiria uma credencial propria (senha ou
 * segundo fator), nao o token da corrida. Ate la, esta e a resposta honesta.
 *
 * ================================================================
 * O QUE JA EXISTIA E NAO FOI REESCRITO
 * ================================================================
 *
 *   - CORRECAO (art. 18, III): `PATCH /delivery/couriers/:id`, sob
 *     `delivery.courier.manage`, ja escreve `name`, `phone`, `plate`,
 *     `document` e `notes` — as quatro colunas que o inventario declara como
 *     pessoais, mais as anotacoes. O direito de correcao do entregador esta
 *     atendido por essa rota, e uma segunda porta para o mesmo campo so
 *     produziria duas validacoes divergentes.
 *   - ANONIMIZACAO: a fronteira coluna a coluna mora em
 *     `data-retention/tenant-offboarding-plan.ts` e ja e executada pelo
 *     encerramento de conta. Este servico a IMPORTA e confere no boot
 *     (`validateCourierAnonymizationBoundary`) que o que ele escreve continua
 *     sendo o que aquele plano declara.
 */

/**
 * A COLUNA QUE O INVENTARIO NAO DECLARA, e que esta anonimizacao apaga assim
 * mesmo.
 *
 * `Courier.notes` e texto livre que a equipe escreve SOBRE o entregador — a
 * mesma forma de `CustomerNote.note`, que o inventario declara como pessoal e
 * que o plano de conta manda APAGAR por ser "o dado mais sensivel do cadastro".
 * A coluna do entregador nao esta no inventario (`PERSONAL_DATA_MODELS` lista
 * so `name`, `phone`, `document`, `plate` para `Courier`).
 *
 * LACUNA REPORTADA, NAO CORRIGIDA AQUI: `retention-policy.ts` pertence a outra
 * frente e nao foi editado. O que este servico faz e a unica coisa que lhe
 * cabe: apagar a coluna mesmo assim, e dizer em voz alta por que. Uma
 * anonimizacao que devolvesse a ficha sem nome mas com "chegou bebado na
 * sexta" escrito ao lado nao anonimizou ninguem.
 */
export const COURIER_EXTRA_CLEARED_FIELDS = ['notes'] as const;

/**
 * As colunas escritas, como constante tipada e nao inline dentro da transacao —
 * mesma disciplina de `tenant-lifecycle.service.ts`, e pelas mesmas duas
 * razoes: `satisfies` faz o COMPILADOR conferir que a coluna existe e aceita o
 * valor (coluna renomeada quebra a build, e nao a anonimizacao em producao), e
 * `Object.keys` e comparado, no boot e no teste, contra o plano declarado.
 */
export const REDACT_COURIER_IDENTITY = {
  name: ERASED_SUBJECT_NAME,
  phone: null,
  document: null,
  plate: null,
  notes: null,
} satisfies Prisma.CourierUpdateManyMutationInput;

export function validateCourierAnonymizationBoundary(): void {
  const declared = PERSONAL_DATA_MODELS.find(
    (entry) => entry.model === 'Courier',
  );
  if (!declared) {
    throw new Error(
      'Inventario de dado pessoal nao declara `Courier`: a anonimizacao de entregador perdeu a referencia.',
    );
  }
  if (declared.subject !== 'COURIER') {
    throw new Error(
      `Inventario declara \`Courier\` como ${declared.subject}; esta rota atende o titular ENTREGADOR.`,
    );
  }
  const planned = TENANT_OFFBOARDING_PLAN.find(
    (entry) => entry.model === 'Courier',
  );
  if (!planned || planned.disposition !== 'REDACT') {
    throw new Error(
      'Plano de anonimizacao nao declara REDACT para `Courier`: a fronteira reaproveitada mudou de significado.',
    );
  }
  const executed = Object.keys(REDACT_COURIER_IDENTITY)
    .filter(
      (field) =>
        !(COURIER_EXTRA_CLEARED_FIELDS as readonly string[]).includes(field),
    )
    .sort();
  const expected = [...planned.fields].sort();
  if (executed.join(',') !== expected.join(',')) {
    throw new Error(
      `Anonimizacao de \`Courier\` escreve [${executed.join(', ')}] e o plano declara [${expected.join(', ')}]: declaracao e execucao divergiram.`,
    );
  }
  const inventoried = [...declared.fields].sort();
  if (expected.join(',') !== inventoried.join(',')) {
    throw new Error(
      `Plano trata [${expected.join(', ')}] e o inventario declara [${inventoried.join(', ')}] para \`Courier\`.`,
    );
  }
}

validateCourierAnonymizationBoundary();

/** Classes de retencao cujo bloqueio legal congela um pedido de titular. */
const PERSONAL_HOLD_CLASSES = ['PERSONAL_REGISTRY', 'PERSONAL_INTAKE'];

/** Estados em que a entrega ainda esta com o entregador. */
const IN_FLIGHT_STATUSES = [DeliveryStatus.ASSIGNED, DeliveryStatus.DISPATCHED];

export type CourierAnonymizationRemainder = {
  resource: string;
  count: number;
  basis: 'SERVICE_EVIDENCE' | 'FISCAL_OBLIGATION';
  explanation: string;
};

export type CourierAnonymizationReport = {
  courierId: string;
  anonymizedAt: string;
  policyVersion: string;
  redactedRows: Record<string, number>;
  deletedRows: Record<string, number>;
  remainders: CourierAnonymizationRemainder[];
};

@Injectable()
export class CourierDataSubjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /**
   * ACESSO E PORTABILIDADE (art. 18, II e V) do entregador.
   *
   * A LEITURA E AUDITADA, como a do cliente e a do funcionario: o registro diz
   * QUEM executou (o operador, em `AuditLog.userId`) e QUANTO saiu. Num pedido
   * operado pelo restaurante isso nao e formalidade — e a unica prova de que o
   * documento existiu e de quem o gerou.
   */
  async exportPersonalData(actor: JwtPayload, courierId: string) {
    const branchId = this.getBranchId(actor);
    const courier = await this.getCourier(actor, courierId);

    const [runs, deliveries, deliveryTally, traces] = await Promise.all([
      this.prisma.courierRunToken.findMany({
        where: {
          tenantId: actor.tenantId,
          branchId,
          courierId: courier.id,
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          createdAt: true,
          expiresAt: true,
          revokedAt: true,
          lastLatitude: true,
          lastLongitude: true,
          lastPositionAt: true,
          lastSeenAt: true,
          // O envio do link (18/09/2026): quando e por onde ele recebeu, e
          // quantas vezes. E dado sobre o titular; `tokenHash` continua fora.
          sentAt: true,
          sentVia: true,
          sentCount: true,
          trackingEnabled: true,
          trackingConsentVersion: true,
          trackingConsentAt: true,
          trackingRevokedAt: true,
        },
      }),
      this.prisma.deliveryOrder.findMany({
        where: {
          tenantId: actor.tenantId,
          branchId,
          courierId: courier.id,
        },
        orderBy: { placedAt: 'desc' },
        take: 500,
        /*
         * O `select` E A FRONTEIRA, e ela e o ponto mais delicado deste
         * relatorio. Uma entrega guarda o nome, o telefone, o endereco e a
         * coordenada do CLIENTE — dado pessoal de OUTRA pessoa, que nao pediu
         * nada. Devolver a linha inteira atenderia o direito de acesso de um
         * titular entregando a base de centenas de outros, num arquivo que sai
         * do sistema.
         *
         * `arrivedLatitude`/`arrivedLongitude` ficam de fora pela mesma regra,
         * apesar de serem literalmente onde o ENTREGADOR estava: o ponto de
         * chegada e a porta da casa do cliente, e um par de coordenadas
         * reidentifica o endereco sem precisar do texto dele.
         *
         * O que sobra e o trabalho dele: quando, quanto rodou, quanto rendeu,
         * se ja acertou e se ja voltou.
         */
        select: {
          id: true,
          code: true,
          status: true,
          placedAt: true,
          assignedAt: true,
          dispatchedAt: true,
          deliveredAt: true,
          arrivedAt: true,
          returnedAt: true,
          settledAt: true,
          // O que ELE relatou pelo link (18/09/2026) e o retorno previsto
          // que o relato gerou. Sao carimbos do trabalho dele, nao do cliente.
          courierReportedDeliveredAt: true,
          courierReportedReturnAt: true,
          returnDueAt: true,
          distanceMeters: true,
          plannedLegMeters: true,
          returnDistanceMeters: true,
          deliveryFeeCents: true,
        },
      }),
      this.prisma.deliveryOrder.groupBy({
        by: ['status'],
        where: {
          tenantId: actor.tenantId,
          branchId,
          courierId: courier.id,
        },
        _count: { _all: true },
      }),
      this.prisma.courierDeliveryTrace.findMany({
        where: {
          tenantId: actor.tenantId,
          branchId,
          courierId: courier.id,
          createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          deliveryId: true,
          createdAt: true,
          outbound: true,
          returning: true,
        },
      }),
    ]);

    await this.auditLogService.create({
      tenantId: actor.tenantId,
      branchId,
      userId: actor.sub,
      action: 'courier.personal_data.exported',
      entity: 'Courier',
      entityId: courier.id,
      /*
       * SO CONTAGENS. O sufixo `Count` e excecao declarada na rede de redacao
       * ("contagem nao identifica pessoa"); sem ele, `runs` e `deliveries`
       * atravessariam como nomes neutros mas o recibo perderia a unica coisa
       * que ele precisa provar — o TAMANHO do que saiu.
       */
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        operatedByBranch: true,
        runsCount: runs.length,
        deliveriesCount: deliveries.length,
      },
    });

    return {
      geradoEm: new Date().toISOString(),
      politicaDeRetencao: RETENTION_POLICY_VERSION,
      /*
       * O AVISO DE PROCEDENCIA vai no documento, e nao so no comentario: quem
       * receber este arquivo precisa saber que ele foi gerado por um operador
       * do restaurante, porque hoje nao existe caminho autenticado pelo qual o
       * proprio entregador pudesse pedi-lo.
       */
      pedidoOperadoPeloRestaurante: {
        aviso:
          'Este relatorio foi gerado por um operador do restaurante a pedido do entregador. O sistema nao tem caminho autenticado para o entregador pedir por conta propria: a ficha dele nao tem credencial, e o link do portal (CourierRunToken) e uma credencial de relato da rota, que circula em WhatsApp e nao serve para exercer direitos do titular. Quem executou e o motivo do pedido ficam na trilha de auditoria.',
      },
      titular: {
        id: courier.id,
        nome: courier.name,
        telefone: courier.phone,
        documento: courier.document,
        placa: courier.plate,
        veiculo: courier.vehicle,
        anotacoesDaEquipe: courier.notes,
        ativo: courier.isActive,
        situacao: courier.status,
        cadastradoEm: courier.createdAt,
        atualizadoEm: courier.updatedAt,
      },
      remuneracao: {
        modelo: courier.payModel,
        fixoPorEntregaCentavos: courier.payFixedCents,
        porQuilometroCentavos: courier.payPerKmCents,
        percentualDaTaxaBps: courier.payPercentBps,
        porZonaCentavos: courier.payZoneCents,
      },
      corridas: runs.map((run) => ({
        id: run.id,
        abertaEm: run.createdAt,
        expiraEm: run.expiresAt,
        revogadaEm: run.revokedAt,
        ultimaPosicao:
          run.lastLatitude === null || run.lastLongitude === null
            ? null
            : {
                latitude: run.lastLatitude,
                longitude: run.lastLongitude,
                em: run.lastPositionAt,
              },
        ultimoAcessoEm: run.lastSeenAt,
        enviadoEm: run.sentAt,
        enviadoPor: run.sentVia,
        envios: run.sentCount,
        trajetoConsentido: run.trackingEnabled,
        versaoConsentimentoTrajeto: run.trackingConsentVersion,
        consentimentoTrajetoEm: run.trackingConsentAt,
        revogacaoTrajetoEm: run.trackingRevokedAt,
      })),
      trajetosGps: {
        aviso:
          'Amostras consentidas dos ultimos 30 dias, ate 200 entregas. Podem conter lacunas; nao alteram remuneracao.',
        registros: traces,
      },
      entregas: {
        aviso:
          'Cada entrega guarda tambem o nome, o telefone e o endereco do CLIENTE. Esses campos NAO saem aqui: eles sao dado pessoal de outra pessoa, que nao fez este pedido. O que segue e o trabalho do entregador — quando, quanto rodou, quanto rendeu, se acertou e se voltou.',
        porSituacao: Object.fromEntries(
          deliveryTally.map((row) => [row.status, row._count._all]),
        ),
        registros: deliveries.map((delivery) => ({
          id: delivery.id,
          codigo: delivery.code,
          situacao: delivery.status,
          criadaEm: delivery.placedAt,
          atribuidaEm: delivery.assignedAt,
          despachadaEm: delivery.dispatchedAt,
          chegouEm: delivery.arrivedAt,
          entregueEm: delivery.deliveredAt,
          retornoEm: delivery.returnedAt,
          acertadaEm: delivery.settledAt,
          relatouEntregaEm: delivery.courierReportedDeliveredAt,
          relatouRetornoEm: delivery.courierReportedReturnAt,
          retornoPrevistoEm: delivery.returnDueAt,
          distanciaCobradaMetros: delivery.distanceMeters,
          distanciaPlanejadaMetros: delivery.plannedLegMeters,
          distanciaDeRetornoMetros: delivery.returnDistanceMeters,
          taxaDeEntregaCentavos: delivery.deliveryFeeCents,
        })),
      },
    };
  }

  /**
   * ELIMINACAO (art. 18, VI) — que aqui tambem e ANONIMIZACAO.
   *
   * POR QUE NAO E `DELETE`. `DeliveryOrder.courierId` aponta para esta linha e
   * a entrega feita e evidencia de servico prestado — de quem trabalhou e de
   * quanto tem a receber. `onDelete: SetNull` na relacao significa que apagar a
   * ficha deixaria todas as entregas orfas: o dado de servico continuaria la e
   * ninguem mais saberia de quem era. O plano de anonimizacao ja tinha essa
   * decisao escrita, com o aviso juridico ao lado (vinculo empregaticio tem
   * prazo trabalhista proprio, que NAO e o de guarda fiscal).
   *
   * A ORDEM DAS RECUSAS, e por que:
   *  1. CONFIRMACAO — validacao da entrada, antes de tocar em estado.
   *  2. BLOQUEIO LEGAL — a unica que vem de FORA do sistema, e AUDITADA.
   *  3. ENTREGA EM VOO — o entregador esta na rua com a comida e, muitas vezes,
   *     com o dinheiro do cliente. Anonimizar no meio da corrida apagaria o
   *     nome de quem esta com o pedido enquanto o pedido esta com ele.
   *  4. RETORNO PENDENTE — entregou e ainda nao voltou para acertar. O acerto
   *     de contas de um turno precisa saber com quem foi.
   */
  async anonymize(
    actor: JwtPayload,
    courierId: string,
    dto: AnonymizeCourierDto,
  ): Promise<CourierAnonymizationReport> {
    const branchId = this.getBranchId(actor);
    const courier = await this.getCourier(actor, courierId);

    if (dto.confirmation.trim() !== courier.name.trim()) {
      throw new BadRequestException({
        code: 'COURIER_ANONYMIZATION_CONFIRMATION_MISMATCH',
        message:
          'A confirmacao precisa repetir exatamente o nome do entregador que sera anonimizado.',
      });
    }

    const holds = await this.activePersonalHolds(actor, branchId);
    if (holds.length > 0) {
      await this.auditLogService.create({
        tenantId: actor.tenantId,
        branchId,
        userId: actor.sub,
        action: 'courier.personal_data.anonymization_blocked_by_legal_hold',
        entity: 'Courier',
        entityId: courier.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          holdIds: holds.map((hold) => hold.id),
        },
      });
      throw new ConflictException({
        code: 'COURIER_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD',
        message:
          'Existe uma retencao legal ativa nesta filial. A anonimizacao so pode ocorrer depois que ela for liberada.',
        holds,
      });
    }

    const [inFlight, awaitingReturn, totalDeliveries, settledPending] =
      await Promise.all([
        this.prisma.deliveryOrder.count({
          where: {
            tenantId: actor.tenantId,
            branchId,
            courierId: courier.id,
            status: { in: IN_FLIGHT_STATUSES },
          },
        }),
        this.prisma.deliveryOrder.count({
          where: {
            tenantId: actor.tenantId,
            branchId,
            courierId: courier.id,
            status: DeliveryStatus.DELIVERED,
            returnedAt: null,
          },
        }),
        this.prisma.deliveryOrder.count({
          where: {
            tenantId: actor.tenantId,
            branchId,
            courierId: courier.id,
          },
        }),
        this.prisma.deliveryOrder.count({
          where: {
            tenantId: actor.tenantId,
            branchId,
            courierId: courier.id,
            status: DeliveryStatus.DELIVERED,
            settledAt: null,
          },
        }),
      ]);

    if (inFlight > 0) {
      throw new ConflictException({
        code: 'COURIER_ANONYMIZATION_DELIVERY_IN_FLIGHT',
        message:
          'Este entregador tem entrega em rota. Conclua ou cancele a corrida antes de anonimizar: quem esta com o pedido do cliente precisa continuar tendo nome ate ele chegar.',
        inFlight,
      });
    }
    if (awaitingReturn > 0) {
      throw new ConflictException({
        code: 'COURIER_ANONYMIZATION_AWAITING_RETURN',
        message:
          'Este entregador entregou e ainda nao confirmou retorno. Feche o acerto do turno antes de anonimizar.',
        awaitingReturn,
      });
    }

    const now = new Date();
    const written = await this.prisma.$transaction(async (tx) => {
      await lockCourierJourney(tx, {
        tenantId: actor.tenantId,
        branchId,
        courierId: courier.id,
      });
      /*
       * A TRILHA VAI NA MESMA TRANSACAO: se a auditoria falhar, a anonimizacao
       * desfaz. `metadata` NAO carrega nome, telefone nem documento — a rede de
       * redacao os substituiria de qualquer forma, e gravar dado pessoal na
       * trilha de uma anonimizacao seria a contradicao mais direta possivel.
       */
      await this.auditLogService.createWithin(tx, {
        tenantId: actor.tenantId,
        branchId,
        userId: actor.sub,
        action: 'courier.personal_data.anonymized',
        entity: 'Courier',
        entityId: courier.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          operatedByBranch: true,
          redactedFields: Object.keys(REDACT_COURIER_IDENTITY),
          remainingDeliveriesCount: totalDeliveries,
          unsettledDeliveriesCount: settledPending,
        },
      });

      const redacted = await tx.courier.updateMany({
        where: { id: courier.id, tenantId: actor.tenantId, branchId },
        data: {
          ...REDACT_COURIER_IDENTITY,
          /*
           * A FICHA SAI DE OPERACAO junto com a identidade. Uma ficha
           * anonimizada que continuasse `AVAILABLE` apareceria na lista de
           * atribuicao do salao como "<eliminado a pedido do titular>", e
           * alguem lhe atribuiria uma entrega.
           */
          isActive: false,
          status: CourierStatus.OFFLINE,
        },
      });
      if (redacted.count !== 1) {
        throw new ConflictException({
          code: 'COURIER_ANONYMIZATION_LOST_RACE',
          message: 'A ficha mudou durante a anonimizacao. Tente novamente.',
        });
      }

      /*
       * O LINK DA CORRIDA SAI INTEIRO — `DELETE` e nao redacao, exatamente como
       * o plano de conta declara. Ele guarda a ultima posicao conhecida do
       * trabalhador (rastro de localizacao) e o segredo do link; e um link vivo
       * sobre uma ficha anonimizada continuaria dando acesso ao endereco dos
       * clientes do dia.
       */
      const runs = await tx.courierRunToken.deleteMany({
        where: {
          tenantId: actor.tenantId,
          branchId,
          courierId: courier.id,
        },
      });
      const traces = await tx.courierDeliveryTrace.deleteMany({
        where: { tenantId: actor.tenantId, branchId, courierId: courier.id },
      });

      return {
        CourierRunToken: runs.count,
        CourierDeliveryTrace: traces.count,
      };
    });

    this.realtimeService.emitToBranch(
      actor.tenantId,
      branchId,
      'courier.updated',
      { courierId: courier.id },
    );

    return {
      courierId: courier.id,
      anonymizedAt: now.toISOString(),
      policyVersion: RETENTION_POLICY_VERSION,
      redactedRows: { Courier: 1 },
      deletedRows: written,
      remainders: buildRemainders(totalDeliveries, settledPending),
    };
  }

  private async activePersonalHolds(actor: JwtPayload, branchId: string) {
    const now = new Date();
    return this.prisma.dataRetentionHold.findMany({
      where: {
        tenantId: actor.tenantId,
        releasedAt: null,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ branchId: null }, { branchId }] },
          {
            OR: [
              { dataClass: null },
              { dataClass: { in: PERSONAL_HOLD_CLASSES } },
            ],
          },
        ],
      },
      select: {
        id: true,
        reason: true,
        legalReference: true,
        expiresAt: true,
      },
    });
  }

  private async getCourier(actor: JwtPayload, id: string) {
    const branchId = this.getBranchId(actor);
    const courier = await this.prisma.courier.findFirst({
      where: { id, tenantId: actor.tenantId, branchId },
    });
    if (!courier) throw new NotFoundException('Entregador nao encontrado.');
    return courier;
  }

  private getBranchId(actor: JwtPayload) {
    if (!actor.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return actor.branchId;
  }
}

/** O que sobra depois da anonimizacao, com a razao. */
function buildRemainders(
  deliveries: number,
  unsettled: number,
): CourierAnonymizationRemainder[] {
  const remainders: CourierAnonymizationRemainder[] = [];
  if (deliveries > 0) {
    remainders.push({
      resource: 'DeliveryOrder',
      count: deliveries,
      basis: 'SERVICE_EVIDENCE',
      explanation:
        'As entregas continuam apontando para o identificador desta ficha, que e a razao de ela nao ter sido apagada: a entrega feita e evidencia de servico prestado e de quanto foi pago por ele. O vinculo permanece, a pessoa nao.',
    });
  }
  if (unsettled > 0) {
    remainders.push({
      resource: 'DeliveryOrder',
      count: unsettled,
      basis: 'FISCAL_OBLIGATION',
      explanation:
        'Entregas concluidas e ainda nao acertadas. O acerto e movimento de dinheiro e sobrevive ao pedido do titular (art. 16, I); o numero aparece aqui para que ninguem descubra depois que anonimizou a ficha de quem ainda tinha valor a receber.',
    });
  }
  return remainders;
}
