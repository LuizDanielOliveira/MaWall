import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BillStatus, TableSessionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  RETENTION_POLICY_VERSION,
  RETENTION_RESOURCES,
} from '../data-retention/retention-policy';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { EraseCustomerDto } from './dto/erase-customer.dto';

/**
 * OS DIREITOS DO TITULAR, COM ROTA — 29/08/2026.
 *
 * O ESTADO ATE ONTEM. O sistema guardava 113 campos de dado pessoal e nao
 * tinha UMA rota de direito do titular. `customers.controller.ts` expunha
 * `@Get`, `@Post` e `@Patch`; um `@Delete` de cliente nao existia em lugar
 * nenhum — `customer.delete` e `deleteCustomer` davam zero ocorrencia no
 * repositorio inteiro. O direito de acesso (LGPD art. 18, II), o de portabilidade
 * (V) e o de eliminacao (VI) nao eram lentos nem incompletos: nao existiam.
 *
 * POR QUE SO AGORA DA PARA APAGAR DE VERDADE. Ate 26/08 (`be090e16`), apagar o
 * cliente NAO apagava o cliente: a auditoria copiava a linha inteira do
 * `Customer` para `AuditLog.before`/`after`, que e `ARCHIVE_ONLY` por 1.825 dias
 * e sem caminho de purga. A API teria respondido 200, a tela mostraria o cliente
 * sumido, e nome e telefone seguiriam cinco anos numa tabela que nada apaga.
 * A redacao na escrita (`audit-personal-data-redaction.ts`) fechou esse buraco,
 * e e ela que torna esta rota honesta.
 *
 * O QUE ESTE SERVICO DESCOBRIU AO SER ESCRITO — e que nenhuma leitura do
 * controller mostraria: `Reservation.name`/`phone` e `WaitlistEntry.name`/`phone`
 * NAO sao projecoes do `Customer`. Sao colunas proprias, preenchidas quando a
 * reserva foi criada. `onDelete: SetNull` nas duas significa que apagar o
 * cadastro deixa o nome e o telefone da pessoa exatamente onde estavam, com o
 * vinculo desfeito — o pior dos dois mundos: o dado fica, e ninguem mais sabe
 * de quem e. Por isso a eliminacao aqui e uma transacao com quatro escritas, e
 * nao um `delete`.
 */

/** O que substitui o nome nas copias que sobrevivem ao cadastro. */
export const ERASED_SUBJECT_NAME = '<eliminado a pedido do titular>';

/** Classes de retencao cujo legal hold bloqueia a eliminacao de uma pessoa. */
const PERSONAL_HOLD_CLASSES = ['PERSONAL_REGISTRY', 'PERSONAL_INTAKE'];

export type ErasureRemainder = {
  resource: string;
  count: number;
  basis: 'FISCAL_OBLIGATION' | 'RETENTION_CLOCK';
  /** ISO da data em que o ultimo registro desta linha vence, quando ha prazo. */
  clearsAt: string | null;
  explanation: string;
};

export type ErasureReport = {
  customerId: string;
  erasedAt: string;
  policyVersion: string;
  deletedRows: Record<string, number>;
  redactedRows: Record<string, number>;
  remainders: ErasureRemainder[];
};

@Injectable()
export class DataSubjectService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /**
   * ACESSO E PORTABILIDADE (art. 18, II e V) num documento so.
   *
   * Devolve JSON e nao PDF de proposito: a lei fala em "formato eletronico,
   * seguro e idoneo" e portabilidade util e a que outro sistema consegue ler.
   *
   * O QUE ESTE RELATORIO ADMITE. Entrega e pedido do link guardam nome,
   * telefone e endereco em COLUNAS PROPRIAS, sem `customerId` — nao existe
   * chave estrangeira ligando aquela entrega a este cadastro. O unico vinculo
   * possivel e o telefone, e um telefone e reaproveitado. Entao esses blocos
   * saem MARCADOS como vinculo por telefone, e nunca como fato: um relatorio de
   * acesso que jura ser completo quando nao e vale menos que um que diz onde
   * para de ter certeza.
   */
  async exportPersonalData(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const customer = await this.getCustomer(user, id);
    const phones = phoneVariants(customer.phone);

    const [notes, reservations, waitlist, sessions] = await Promise.all([
      this.prisma.customerNote.findMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.reservation.findMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
        orderBy: { startsAt: 'desc' },
      }),
      this.prisma.waitlistEntry.findMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.tableSession.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          customerId: customer.id,
        },
        orderBy: { openedAt: 'desc' },
        select: {
          id: true,
          openedAt: true,
          closedAt: true,
          status: true,
          partySize: true,
          bill: {
            select: { status: true, totalCents: true, paidCents: true },
          },
        },
      }),
    ]);

    const byPhone = await this.recordsLinkedByPhone(
      user.tenantId,
      branchId,
      phones,
    );

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'customer.personal_data.exported',
      entity: 'Customer',
      entityId: customer.id,
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        /*
         * `notesCount` E NAO `notes` — o nome estava dizendo a coisa errada.
         *
         * O valor sempre foi `notes.length`, um numero. Mas `notes` esta na
         * lista EXATA de dado pessoal da rede de redacao (e esta certo que
         * esteja: em `Customer` e o texto que a equipe anotou sobre a pessoa),
         * entao a contagem chegava a `AuditLog` como `<redigido>`. Super-
         * redacao dentro do RECIBO do direito de acesso: o unico registro que
         * prova o tamanho do que saiu do sistema dizia "<redigido>".
         *
         * `count` ja e excecao declarada na rede, pela mesma medicao que
         * manteve `note` fora dos radicais. Nenhuma regra nova precisou
         * existir — so o campo precisou se chamar pelo que ele e. Os vizinhos
         * (`reservations`, `waitlistEntries`, `tableSessions`) nunca casaram
         * com nada e continuam como estao.
         */
        notesCount: notes.length,
        reservations: reservations.length,
        waitlistEntries: waitlist.length,
        tableSessions: sessions.length,
        deliveryOrdersByPhone: byPhone.deliveries.length,
        publicOrderTicketsByPhone: byPhone.tickets.length,
      },
    });

    return {
      geradoEm: new Date().toISOString(),
      politicaDeRetencao: RETENTION_POLICY_VERSION,
      titular: {
        id: customer.id,
        nome: customer.name,
        telefone: customer.phone,
        email: customer.email,
        nascimento: customer.birthDate,
        situacao: customer.status,
        preferencias: customer.preferences,
        consentimentoEm: customer.privacyConsentAt,
        cadastradoEm: customer.createdAt,
        atualizadoEm: customer.updatedAt,
      },
      anotacoesDaEquipe: notes.map((note) => ({
        texto: note.note,
        importante: note.isImportant,
        criadaEm: note.createdAt,
      })),
      reservas: reservations.map((reservation) => ({
        id: reservation.id,
        nome: reservation.name,
        telefone: reservation.phone,
        pessoas: reservation.partySize,
        situacao: reservation.status,
        comecaEm: reservation.startsAt,
        observacao: reservation.notes,
      })),
      filaDeEspera: waitlist.map((entry) => ({
        id: entry.id,
        nome: entry.name,
        telefone: entry.phone,
        pessoas: entry.partySize,
        situacao: entry.status,
        entrouEm: entry.createdAt,
      })),
      visitas: sessions.map((session) => ({
        id: session.id,
        abertaEm: session.openedAt,
        fechadaEm: session.closedAt,
        situacao: session.status,
        pessoas: session.partySize,
        contaFechada: session.bill?.status === BillStatus.CLOSED,
        totalCentavos: session.bill?.totalCents ?? null,
        pagoCentavos: session.bill?.paidCents ?? null,
      })),
      /*
       * VINCULO POR TELEFONE, e nao por cadastro. Ver o comentario do metodo.
       */
      vinculadosPorTelefone: {
        aviso:
          'Registros abaixo foram encontrados pelo telefone, nao por vinculo de cadastro. Um telefone reaproveitado pode trazer registro de outra pessoa, e um telefone trocado pode deixar registro de fora.',
        telefonesConsiderados: phones,
        entregas: byPhone.deliveries.map((delivery) => ({
          id: delivery.id,
          codigo: delivery.code,
          nome: delivery.customerName,
          telefone: delivery.phone,
          endereco: delivery.addressLine,
          bairro: delivery.neighborhood,
          latitude: delivery.latitude,
          longitude: delivery.longitude,
          situacao: delivery.status,
          criadaEm: delivery.createdAt,
        })),
        pedidosDoLink: byPhone.tickets.map((ticket) => ({
          id: ticket.id,
          nome: ticket.customerName,
          telefone: ticket.customerPhone,
          endereco: [
            ticket.addressStreet,
            ticket.addressNumber,
            ticket.addressDistrict,
            ticket.addressCity,
            ticket.addressState,
          ]
            .filter(Boolean)
            .join(', '),
          complemento: ticket.addressComplement,
          cep: ticket.addressPostalCode,
          latitude: ticket.latitude,
          longitude: ticket.longitude,
          situacao: ticket.status,
          criadoEm: ticket.createdAt,
        })),
      },
    };
  }

  /**
   * ELIMINACAO (art. 18, VI), com as excecoes do art. 16 escritas e auditadas.
   *
   * A ORDEM DAS RECUSAS IMPORTA. O legal hold vem primeiro porque e a unica que
   * vem de fora do sistema — um juiz determinou a preservacao e nenhuma
   * confirmacao digitada revoga isso. A sessao aberta vem depois porque e
   * operacional: o cliente esta na mesa, e apagar o cadastro no meio do
   * atendimento nao e um direito exercido, e um erro de clique.
   */
  async erase(
    user: JwtPayload,
    id: string,
    dto: EraseCustomerDto,
  ): Promise<ErasureReport> {
    const branchId = this.getBranchId(user);
    const customer = await this.getCustomer(user, id);

    if (dto.confirmation.trim() !== customer.name.trim()) {
      throw new BadRequestException({
        code: 'CUSTOMER_ERASURE_CONFIRMATION_MISMATCH',
        message:
          'A confirmacao precisa repetir exatamente o nome do cliente que sera eliminado.',
      });
    }

    const holds = await this.activePersonalHolds(user.tenantId, branchId);
    if (holds.length > 0) {
      /*
       * A RECUSA E AUDITADA, e nao so devolvida.
       *
       * Um hold que bloqueia sem deixar rastro vira, meses depois, "pedimos a
       * eliminacao e nada aconteceu" sem nenhuma linha para mostrar ao titular
       * nem ao juizo que determinou a preservacao.
       */
      await this.auditLogService.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'customer.erasure.blocked_by_legal_hold',
        entity: 'Customer',
        entityId: customer.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          holdIds: holds.map((hold) => hold.id),
        },
      });
      throw new ConflictException({
        code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD',
        message:
          'Existe uma retencao legal ativa nesta filial. A eliminacao so pode ocorrer depois que ela for liberada.',
        holds: holds.map((hold) => ({
          id: hold.id,
          reason: hold.reason,
          legalReference: hold.legalReference,
          expiresAt: hold.expiresAt,
        })),
      });
    }

    const openSessions = await this.prisma.tableSession.count({
      where: {
        tenantId: user.tenantId,
        branchId,
        customerId: customer.id,
        status: TableSessionStatus.OPEN,
      },
    });
    if (openSessions > 0) {
      throw new ConflictException({
        code: 'CUSTOMER_ERASURE_OPEN_SESSION',
        message:
          'Este cliente tem atendimento em aberto. Feche a conta antes de eliminar o cadastro.',
      });
    }

    const phones = phoneVariants(customer.phone);
    const [closedBills, byPhone] = await Promise.all([
      this.prisma.tableSession.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          customerId: customer.id,
          bill: { status: BillStatus.CLOSED },
        },
      }),
      this.recordsLinkedByPhone(user.tenantId, branchId, phones),
    ]);

    const now = new Date();
    const erased = await this.prisma.$transaction(async (tx) => {
      const notes = await tx.customerNote.deleteMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
      });
      /*
       * AS COPIAS PROPRIAS. `Reservation` e `WaitlistEntry` guardam nome e
       * telefone em colunas suas, e `onDelete: SetNull` deixaria as duas
       * intactas — o dado da pessoa continuaria no banco, agora sem vinculo com
       * ninguem. Redigir aqui e o que faz "apagar o cliente" apagar o cliente.
       *
       * REDIGIR e nao APAGAR a linha: a reserva e a fila sao historico
       * operacional (quantas pessoas, que horas, no-show) que a filial usa para
       * planejar, e nada disso identifica alguem depois que o nome sai.
       */
      const reservations = await tx.reservation.updateMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
        data: { name: ERASED_SUBJECT_NAME, phone: null, notes: null },
      });
      const waitlist = await tx.waitlistEntry.updateMany({
        where: { tenantId: user.tenantId, customerId: customer.id },
        data: { name: ERASED_SUBJECT_NAME, phone: null, notes: null },
      });
      const removed = await tx.customer.deleteMany({
        where: { id: customer.id, tenantId: user.tenantId, branchId },
      });
      if (removed.count !== 1) {
        // Outra sessao apagou no meio do caminho: aborta tudo em vez de
        // reportar uma eliminacao que este pedido nao fez.
        throw new ConflictException({
          code: 'CUSTOMER_ERASURE_LOST_RACE',
          message: 'O cadastro mudou durante a eliminacao. Tente novamente.',
        });
      }

      /*
       * A TRILHA VAI NA MESMA TRANSACAO. Se a auditoria falhar, a eliminacao
       * desfaz — o contrario (apagar e nao registrar) e exatamente o estado que
       * nao tem como ser explicado depois.
       *
       * `metadata` NAO carrega nome nem telefone: a redacao de
       * `audit-personal-data-redaction.ts` os substituiria de qualquer forma, e
       * gravar dado pessoal na trilha de uma ELIMINACAO seria a contradicao
       * mais direta possivel.
       */
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'customer.erased',
        entity: 'Customer',
        entityId: customer.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          deletedNotes: notes.count,
          redactedReservations: reservations.count,
          redactedWaitlistEntries: waitlist.count,
          remainingClosedBills: closedBills,
          remainingDeliveriesByPhone: byPhone.deliveries.length,
          remainingTicketsByPhone: byPhone.tickets.length,
        },
      });

      return {
        notes: notes.count,
        reservations: reservations.count,
        waitlist: waitlist.count,
      };
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'customer.erased',
      { customerId: customer.id },
    );

    return {
      customerId: customer.id,
      erasedAt: now.toISOString(),
      policyVersion: RETENTION_POLICY_VERSION,
      deletedRows: { Customer: 1, CustomerNote: erased.notes },
      redactedRows: {
        Reservation: erased.reservations,
        WaitlistEntry: erased.waitlist,
      },
      remainders: this.buildRemainders(closedBills, byPhone, now),
    };
  }

  /**
   * O QUE SOBRA, e por que — a parte do relatorio que nao pode ser omitida.
   *
   * Um relatorio de eliminacao que so lista o que sumiu deixa quem atende o
   * titular sem resposta para a unica pergunta seguinte: "entao nao sobrou
   * nada?". Sobra, e cada linha aqui diz o que, por que, e ate quando.
   */
  private buildRemainders(
    closedBills: number,
    byPhone: PhoneLinkedRecords,
    now: Date,
  ): ErasureRemainder[] {
    const remainders: ErasureRemainder[] = [];

    if (closedBills > 0) {
      remainders.push({
        resource: 'Bill',
        count: closedBills,
        basis: 'FISCAL_OBLIGATION',
        clearsAt: null,
        explanation:
          'Contas fechadas continuam pela obrigacao fiscal (art. 16, I). O vinculo com a pessoa foi desfeito: a conta permanece, o titular nao.',
      });
    }

    if (byPhone.deliveries.length > 0) {
      remainders.push({
        resource: 'DeliveryOrder',
        count: byPhone.deliveries.length,
        basis: 'RETENTION_CLOCK',
        clearsAt: latestDeadline(byPhone.deliveries, 'delivery-order', now),
        explanation:
          'Entregas nao tem vinculo de cadastro, so o telefone. Apagar por telefone poderia apagar o pedido de outra pessoa, entao elas saem pelo prazo de guarda e nao por este pedido.',
      });
    }

    if (byPhone.tickets.length > 0) {
      remainders.push({
        resource: 'PublicOrderTicket',
        count: byPhone.tickets.length,
        basis: 'RETENTION_CLOCK',
        clearsAt: latestDeadline(byPhone.tickets, 'public-order-ticket', now),
        explanation:
          'Pedidos do link publico sao anonimos por natureza e so se ligam a esta pessoa pelo telefone. Saem pelo prazo de guarda; os que tem cobranca ou estorno ficam pela obrigacao fiscal.',
      });
    }

    return remainders;
  }

  private async recordsLinkedByPhone(
    tenantId: string,
    branchId: string,
    phones: string[],
  ): Promise<PhoneLinkedRecords> {
    if (phones.length === 0) return { deliveries: [], tickets: [] };
    const [deliveries, tickets] = await Promise.all([
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, phone: { in: phones } },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          code: true,
          customerName: true,
          phone: true,
          addressLine: true,
          neighborhood: true,
          latitude: true,
          longitude: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.publicOrderTicket.findMany({
        where: { tenantId, branchId, customerPhone: { in: phones } },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          customerName: true,
          customerPhone: true,
          addressStreet: true,
          addressNumber: true,
          addressComplement: true,
          addressDistrict: true,
          addressCity: true,
          addressState: true,
          addressPostalCode: true,
          latitude: true,
          longitude: true,
          status: true,
          createdAt: true,
        },
      }),
    ]);
    return { deliveries, tickets };
  }

  private async activePersonalHolds(tenantId: string, branchId: string) {
    const now = new Date();
    return this.prisma.dataRetentionHold.findMany({
      where: {
        tenantId,
        releasedAt: null,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          { OR: [{ branchId: null }, { branchId }] },
          /*
           * Um hold sobre `AUDIT` nao bloqueia a eliminacao de um cadastro: ele
           * preserva a TRILHA, que esta eliminacao nao toca. Filtrar pela
           * classe evita que qualquer hold aberto no tenant, por qualquer
           * motivo, congele o direito do titular para sempre.
           */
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

  private async getCustomer(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const customer = await this.prisma.customer.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!customer) throw new NotFoundException('Cliente nao encontrado.');
    return customer;
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}

type PhoneLinkedRecords = {
  deliveries: Array<{ id: string; createdAt: Date } & Record<string, unknown>>;
  tickets: Array<{ id: string; createdAt: Date } & Record<string, unknown>>;
};

/**
 * O telefone e a UNICA ponte entre o cadastro e o que foi entregue, e ele nao e
 * guardado do mesmo jeito nos dois lados: o balcao digita "(11) 98888-7777" e o
 * link publico manda "11988887777". Comparar so a forma crua encontraria zero
 * entrega para um cliente que pediu dez vezes.
 */
export function phoneVariants(phone: string | null): string[] {
  const raw = phone?.trim();
  if (!raw) return [];
  const digits = raw.replace(/\D+/g, '');
  return [...new Set([raw, ...(digits.length >= 8 ? [digits] : [])])];
}

function latestDeadline(
  rows: Array<{ createdAt: Date }>,
  resourceKey: string,
  now: Date,
): string | null {
  const days = RETENTION_RESOURCES.find(
    (resource) => resource.key === resourceKey,
  )?.retentionDays;
  if (!days || rows.length === 0) return null;
  const newest = rows.reduce(
    (latest, row) => (row.createdAt > latest ? row.createdAt : latest),
    rows[0].createdAt,
  );
  const deadline = new Date(newest.getTime() + days * 24 * 60 * 60 * 1_000);
  return (deadline > now ? deadline : now).toISOString();
}
