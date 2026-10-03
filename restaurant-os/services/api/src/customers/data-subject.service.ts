import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  OrderStatus,
  Prisma,
  TableSessionStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  RETENTION_POLICY_VERSION,
  RETENTION_RESOURCES,
} from '../data-retention/retention-policy';
import { PrismaService } from '../database/prisma.service';
import {
  maskPhoneE164,
  normalizeBrazilianMobile,
} from '../public-store/customer/store-customer-phone';
import { RealtimeService } from '../realtime/realtime.service';
import { ownsLegacyContact } from '../public-store/customer/store-customer-crm';
import {
  marketingConsentOf,
  phoneVerifiedOf,
} from '../public-store/customer/store-customer-marketing';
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

/**
 * PEDIDOS QUE AINDA ESTAO ACONTECENDO — a mesma razao da sessao aberta.
 *
 * `Order.fulfillmentNote` carrega o ENDERECO da entrega (o aceite do link
 * publico grava `ticket.addressLabel` ali, e o canal de marketplace grava a
 * rua, o complemento e o ponto de referencia). Redigir isso num pedido que a
 * cozinha esta preparando nao e um direito exercido: e o entregador saindo sem
 * endereco. Terminado o pedido, a nota nao serve mais para nada operacional e
 * continua sendo o endereco de alguem.
 */
const ORDERS_IN_FLIGHT = [
  OrderStatus.DRAFT,
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
];

export type ErasureRemainder = {
  resource: string;
  count: number;
  basis: 'FISCAL_OBLIGATION' | 'RETENTION_CLOCK';
  /** ISO da data em que o ultimo registro desta linha vence, quando ha prazo. */
  clearsAt: string | null;
  explanation: string;
};

/**
 * O QUE ESTA ELIMINACAO NAO ALCANCA POR ESCOPO — 02/09/2026 (achado LGPD-09).
 *
 * `Customer` e por FILIAL (`@@index([tenantId, branchId])`), e as duas rotas do
 * titular sao escopadas a filial ativa do operador. A mesma pessoa que compra
 * em duas unidades da mesma rede tem duas linhas independentes, e nada aqui
 * alcanca a outra — nem alcancava, nem DIZIA que existia. Quem atendia o
 * titular respondia "pronto, apagamos" sem saber que nao tinha apagado.
 *
 * SO A CONTAGEM, e nunca o conteudo. O operador precisa saber que ha mais para
 * pedir o mesmo na outra unidade; ele nao precisa (e nao deve) ver o que a
 * outra filial guarda sobre esta pessoa. Nem o nome da filial: "existe" ja
 * responde a pergunta operacional, e "onde" ja e um dado a mais sobre a rotina
 * de alguem.
 */
export type ErasureElsewhere = {
  /** Cadastros da mesma pessoa em OUTRAS filiais deste mesmo tenant. */
  customers: number;
  /** Registros ligados pelo telefone fora desta filial (pedido, entrega, link). */
  recordsByPhone: number;
  instruction: string;
};

export type ErasureReport = {
  customerId: string;
  erasedAt: string;
  policyVersion: string;
  deletedRows: Record<string, number>;
  redactedRows: Record<string, number>;
  remainders: ErasureRemainder[];
  elsewhere: ErasureElsewhere;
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

    const [byPhone, orders, elsewhere] = await Promise.all([
      this.recordsLinkedByPhone(user.tenantId, branchId, phones),
      /*
       * O PEDIDO ENTRA NO DOCUMENTO DE ACESSO — 02/09/2026 (LGPD-03).
       *
       * `Order.customerName`, `customerPhone` e `fulfillmentNote` sao dado
       * pessoal do titular (a ultima carrega o ENDERECO da entrega vinda do
       * link publico e do marketplace) e nao saiam em lugar nenhum: nem no
       * documento de acesso, nem no relatorio de eliminacao. Um relatorio de
       * portabilidade que omite a tabela mais escrita do sistema nao e
       * incompleto por acaso — ele responde a pergunta errada.
       *
       * SAI SO O QUE E DA PESSOA. Nada de valor, item ou conta: dinheiro do
       * restaurante nao e dado pessoal do cliente, e o teto de 500 e o mesmo
       * dos outros blocos por telefone.
       */
      phones.length === 0
        ? Promise.resolve([])
        : this.prisma.order.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              customerPhone: { in: phones },
            },
            orderBy: { createdAt: 'desc' },
            take: 500,
            select: {
              id: true,
              code: true,
              customerName: true,
              customerPhone: true,
              fulfillmentNote: true,
              channel: true,
              origin: true,
              status: true,
              createdAt: true,
            },
          }),
      this.recordsInOtherBranches(user.tenantId, branchId, phones),
    ]);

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
        ordersByPhone: orders.length,
        customersInOtherBranches: elsewhere.customers,
        recordsInOtherBranchesByPhone: elsewhere.recordsByPhone,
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
        pedidos: orders.map((order) => ({
          id: order.id,
          codigo: order.code,
          nome: order.customerName,
          telefone: order.customerPhone,
          // O ENDERECO mora aqui em texto livre: e `ticket.addressLabel` no
          // aceite do link publico e a rua/complemento/referencia no canal de
          // marketplace. Omiti-lo do documento de acesso escondia do titular o
          // lugar onde o endereco dele mais aparece.
          observacaoDeEntrega: order.fulfillmentNote,
          canal: order.channel,
          origem: order.origin,
          situacao: order.status,
          criadoEm: order.createdAt,
        })),
        pedidosDoLink: byPhone.tickets.map((ticket) => ({
          id: ticket.id,
          nome: ticket.customerName,
          telefone: ticket.customerPhone,
          // O ACEITE DO AVISO que esta pessoa deu naquele pedido, com a versao
          // do texto. Ate 02/09/2026 o documento so tinha
          // `Customer.privacyConsentAt`, que nenhum servico escrevia — o campo
          // de consentimento saia no relatorio e era sempre nulo.
          avisoDePrivacidade: ticket.privacyNoticeVersion
            ? {
                versao: ticket.privacyNoticeVersion,
                aceitoEm: ticket.privacyConsentAt,
              }
            : null,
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
      /*
       * O QUE ESTE DOCUMENTO NAO ALCANCA (LGPD-09). A mesma honestidade do
       * bloco `vinculadosPorTelefone`, agora sobre o ESCOPO: este relatorio le
       * uma filial so, e a mesma pessoa pode ter cadastro na unidade ao lado.
       * Contagem, e nunca conteudo — ver `recordsInOtherBranches`.
       */
      outrasFiliais: {
        aviso: elsewhere.instruction,
        cadastros: elsewhere.customers,
        registrosPorTelefone: elsewhere.recordsByPhone,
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

    const holds = await this.activePersonalHolds(user.tenantId, { branchId });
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

    /*
     * PEDIDO EM ANDAMENTO RECUSA, pelo mesmo motivo da sessao aberta.
     *
     * A eliminacao passou a redigir `Order.customerName`, `customerPhone` e
     * `fulfillmentNote` (ver a transacao abaixo). A ultima coluna e o ENDERECO
     * da entrega no pedido vindo do link publico e do marketplace: apaga-la no
     * meio do preparo manda o entregador para a rua sem saber onde e a porta.
     *
     * A recusa e por TELEFONE, e nao por cadastro, porque e assim que o pedido
     * se liga a esta pessoa — `Order` nao tem `customerId`. Sob o mesmo
     * telefone reaproveitado isso pode segurar a eliminacao por causa do pedido
     * de outra pessoa, e essa e a troca escolhida: adiar um direito por algumas
     * horas e reversivel; entregar comida sem endereco, nao.
     */
    const ordersInFlight =
      phones.length === 0
        ? 0
        : await this.prisma.order.count({
            where: {
              tenantId: user.tenantId,
              branchId,
              customerPhone: { in: phones },
              status: { in: ORDERS_IN_FLIGHT },
            },
          });
    if (ordersInFlight > 0) {
      throw new ConflictException({
        code: 'CUSTOMER_ERASURE_ORDER_IN_FLIGHT',
        message:
          'Existe pedido em andamento com este telefone. Conclua ou cancele o pedido antes de eliminar o cadastro.',
        orders: ordersInFlight,
      });
    }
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

    const elsewhere = await this.recordsInOtherBranches(
      user.tenantId,
      branchId,
      phones,
    );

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
      /*
       * O PEDIDO — 02/09/2026, achado LGPD-03/LGPD-04.
       *
       * O inventario executavel afirmava, sobre `Order.customerName` e
       * `customerPhone`, que "as duas colunas ja tem as DUAS saidas que
       * existem — a eliminacao por pedido do titular e o REDACT da
       * anonimizacao de conta". A primeira nao existia: esta transacao tinha
       * QUATRO escritas e nenhuma delas tocava `order`. E `fulfillmentNote`,
       * que recebe o `addressLabel` do ticket no aceite do link publico
       * (`public-order-inbox.service.ts`) e a rua/complemento/referencia no
       * canal de marketplace (`integration-sync.service.ts`), nao estava
       * declarada em lugar nenhum: nem no inventario, nem no plano de
       * anonimizacao, nem aqui, nem no documento de acesso.
       *
       * REDIGIR E NAO APAGAR, e isto nao e preferencia. `OrderItem`,
       * `KitchenTicket` e `Bill` apontam para o pedido com Cascade: apagar a
       * linha levaria itens, comanda e conta — e com elas a base da nota
       * fiscal e do fechamento de caixa. As tres colunas redigidas nao fazem
       * parte de documento fiscal nenhum; sao conveniencia de balcao e
       * endereco de entrega. O dinheiro fica inteiro; a pessoa sai.
       *
       * O VINCULO E O TELEFONE, porque `Order` nao tem `customerId` — nao
       * existe outra ponte. Sob telefone reaproveitado isto pode redigir o
       * pedido de outra pessoa, e a troca e deliberada: redigir demais apaga um
       * nome de um historico operacional; redigir de menos deixa o nome, o
       * telefone e o ENDERECO de quem pediu eliminacao dentro do sistema. Entre
       * as duas, a que nunca expoe a mais.
       */
      const orders =
        phones.length === 0
          ? { count: 0 }
          : await tx.order.updateMany({
              where: {
                tenantId: user.tenantId,
                branchId,
                customerPhone: { in: phones },
              },
              data: {
                customerName: ERASED_SUBJECT_NAME,
                customerPhone: null,
                fulfillmentNote: null,
              },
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
          redactedOrdersByPhone: orders.count,
          remainingClosedBills: closedBills,
          remainingDeliveriesByPhone: byPhone.deliveries.length,
          remainingTicketsByPhone: byPhone.tickets.length,
          // O escopo por filial vira LINHA DE TRILHA, e nao so frase de tela:
          // meses depois, "pedimos a eliminacao e continuou aparecendo na
          // outra unidade" precisa de um registro que mostre que o sistema
          // sabia e disse.
          customersInOtherBranches: elsewhere.customers,
          recordsInOtherBranchesByPhone: elsewhere.recordsByPhone,
        },
      });

      return {
        notes: notes.count,
        reservations: reservations.count,
        waitlist: waitlist.count,
        orders: orders.count,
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
        Order: erased.orders,
      },
      remainders: this.buildRemainders(closedBills, byPhone, now),
      elsewhere,
    };
  }

  /*
   * ======================================================================
   * A CONTA DO CLIENTE DA LOJA (Loja App v5, B2 — plano §2.10/§3.3, S-11).
   *
   * `StoreCustomerAccount` e TENANT-WIDE (uma pessoa, um telefone, varias
   * filiais), entao as quatro rotas abaixo nao tem `branchId`: o `tenantId`
   * vem do JWT e e o unico escopo (S-29). Este arquivo e o unico fora de
   * `public-store/**` autorizado a tocar as tabelas da conta, e a rotina de
   * anonimizacao (`anonymizeStoreCustomerAccount`, no fim do arquivo) e a
   * MESMA que o relogio de inatividade chama — uma escrita para as duas saidas.
   * ======================================================================
   */

  /**
   * Busca EXATA por E.164 (S-11, item 4). Sem prefixo, sem LIKE: a rota
   * existe para atender o titular que ligou, e nao para listar clientes. Todo
   * acerto e auditado; a metadata nao carrega o telefone.
   */
  async searchStoreCustomerAccounts(user: JwtPayload, search: string) {
    const phoneE164 = normalizeBrazilianMobile(search);
    if (!phoneE164) {
      throw new BadRequestException({
        code: 'CUSTOMER_ACCOUNT_SEARCH_INVALID',
        message:
          'Informe o telefone celular completo, com DDD (busca exata, sem prefixo).',
      });
    }
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: user.tenantId, phoneE164 },
      select: {
        id: true,
        phoneE164: true,
        name: true,
        createdAt: true,
        lastLoginAt: true,
        erasedAt: true,
        /*
         * ONDA R1 (02/10/2026): o que o painel precisa para escolher a acao
         * certa sem adivinhar — se ha senha (so entao "redefinir acesso" faz
         * sentido), se ha e-mail confirmado (entao a propria pessoa recupera
         * pelo "esqueci a senha") e o opt-in com a trava D5. Nunca o hash nem
         * o e-mail em si: so booleanos.
         */
        passwordHash: true,
        passwordChangedAt: true,
        recoveryEmailVerifiedAt: true,
        marketingOptInAt: true,
      },
    });
    if (!account) return { accounts: [] };

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      action: 'customer.account.searched',
      entity: 'StoreCustomerAccount',
      entityId: account.id,
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        route: 'GET /v1/storefront/accounts',
      },
    });

    return {
      accounts: [
        {
          id: account.id,
          phoneMasked: maskPhoneE164(account.phoneE164),
          name: account.name,
          since: account.createdAt.toISOString(),
          lastLoginAt: account.lastLoginAt?.toISOString() ?? null,
          erased: account.erasedAt !== null,
          hasPassword: account.passwordHash !== null,
          recoveryEmailVerified: account.recoveryEmailVerifiedAt !== null,
          ...marketingConsentOf(account),
        },
      ],
    };
  }

  /**
   * Acesso e portabilidade (art. 18, II e V) da conta da loja, em JSON.
   *
   * Aqui o telefone sai INTEIRO: e o documento do proprio titular. Os pedidos
   * vem pelo VINCULO da conta (`storeCustomerAccountId`), nunca pelo telefone
   * (S-09) — o que foi pedido com o numero e sem entrar na conta nao e da
   * conta, e o relatorio diz isso.
   */
  async exportStoreCustomerAccountPersonalData(user: JwtPayload, id: string) {
    const account = await this.getStoreCustomerAccount(user.tenantId, id);
    const [
      addresses,
      sessions,
      tickets,
      ledger,
      reviews,
      coupons,
      branchContacts,
    ] = await Promise.all([
      this.prisma.storeCustomerAddress.findMany({
        where: { tenantId: user.tenantId, accountId: id },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          label: true,
          postalCode: true,
          street: true,
          number: true,
          complement: true,
          district: true,
          city: true,
          state: true,
          reference: true,
          latitude: true,
          longitude: true,
          precision: true,
          createdAt: true,
        },
      }),
      this.prisma.storeCustomerSession.findMany({
        where: { tenantId: user.tenantId, accountId: id },
        orderBy: { createdAt: 'desc' },
        take: 100,
        // Nunca o hash: nao e dado do titular, e um segredo do sistema.
        select: {
          id: true,
          createdAt: true,
          lastSeenAt: true,
          expiresAt: true,
          revokedAt: true,
        },
      }),
      this.prisma.publicOrderTicket.findMany({
        where: { tenantId: user.tenantId, storeCustomerAccountId: id },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          branchId: true,
          status: true,
          channel: true,
          createdAt: true,
          totalCents: true,
          customerName: true,
          customerPhone: true,
          addressStreet: true,
          addressNumber: true,
          addressComplement: true,
          addressDistrict: true,
          addressCity: true,
          addressState: true,
          addressPostalCode: true,
          addressReference: true,
          latitude: true,
          longitude: true,
          privacyNoticeVersion: true,
          privacyConsentAt: true,
          privacyNoticePresentedVersion: true,
          privacyNoticePresentedAt: true,
        },
      }),
      this.prisma.loyaltyLedgerEntry.findMany({
        where: { tenantId: user.tenantId, accountId: id },
        orderBy: { createdAt: 'desc' },
        take: 1_000,
        select: {
          id: true,
          branchId: true,
          deltaPoints: true,
          kind: true,
          availableAt: true,
          ticketId: true,
          createdAt: true,
        },
      }),
      this.prisma.storeOrderReview.findMany({
        where: { tenantId: user.tenantId, accountId: id },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          id: true,
          branchId: true,
          ticketId: true,
          rating: true,
          tags: true,
          comment: true,
          commentRedactedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.coupon.findMany({
        where: { tenantId: user.tenantId, storeCustomerAccountId: id },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          code: true,
          active: true,
          createdAt: true,
          endsAt: true,
        },
      }),
      this.prisma.storeCustomerBranchContact.findMany({
        where: { tenantId: user.tenantId, accountId: id },
        orderBy: [{ branchId: 'asc' }, { createdAt: 'asc' }],
        select: {
          branchId: true,
          customerId: true,
          createdAt: true,
        },
      }),
    ]);

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      action: 'customer.personal_data.exported',
      entity: 'StoreCustomerAccount',
      entityId: account.id,
      metadata: {
        policyVersion: RETENTION_POLICY_VERSION,
        addresses: addresses.length,
        sessions: sessions.length,
        tickets: tickets.length,
        ledgerEntries: ledger.length,
        reviews: reviews.length,
        coupons: coupons.length,
        branchContactsCount: branchContacts.length,
      },
    });

    return {
      generatedAt: new Date().toISOString(),
      policyVersion: RETENTION_POLICY_VERSION,
      subject: 'StoreCustomerAccount',
      account: {
        id: account.id,
        phone: account.phoneE164,
        name: account.name,
        preferredBranchId: account.preferredBranchId,
        privacyNoticeVersion: account.privacyNoticeVersion,
        recoveryEmail: account.recoveryEmail,
        recoveryEmailVerifiedAt: account.recoveryEmailVerifiedAt,
        privacyConsentAt: account.privacyConsentAt,
        privacyNoticePresentedVersion: account.privacyNoticePresentedVersion,
        privacyNoticePresentedAt: account.privacyNoticePresentedAt,
        marketingOptInAt: account.marketingOptInAt,
        // D5: o opt-in so e utilizavel com o telefone provado — o titular le
        // no proprio documento por que a loja nao o usa.
        marketingOptInUsable: marketingConsentOf(account).marketingOptInUsable,
        phoneVerified: marketingConsentOf(account).phoneVerified,
        pointsBalance: account.pointsBalance,
        createdAt: account.createdAt,
        lastLoginAt: account.lastLoginAt,
        erasedAt: account.erasedAt,
      },
      addresses,
      sessions,
      branchContacts,
      orders: {
        basis:
          'Pedidos ligados a esta conta pelo vinculo gravado no envio sob sessao valida. Pedidos feitos com o mesmo telefone SEM entrar na conta nao pertencem a ela e nao aparecem aqui.',
        tickets,
      },
      loyalty: { pointsBalance: account.pointsBalance, ledger },
      reviews,
      coupons,
    };
  }

  /**
   * ELIMINACAO (art. 18, VI) da conta da loja.
   *
   * A conta NUNCA e apagada (ticket, cupom e razao a prendem por RESTRICT): ela
   * vira LAPIDE pela mesma rotina do relogio de inatividade
   * (`anonymizeStoreCustomerAccount`): telefone → `#` + 15 hex, nome e opt-in
   * nulos, enderecos apagados, sessoes revogadas, vinculo dos tickets
   * desfeito, comentarios de avaliacao redigidos, saldo zerado por `ADJUST`.
   *
   * E, como no `Customer`, reusa a redacao por TELEFONE de `Order` — tenant
   * inteiro, porque a conta e da rede. Os tickets do link continuam ate o
   * relogio de 180 dias (obrigacao fiscal do que tem cobranca), e o relatorio
   * diz quantos sobraram.
   */
  async eraseStoreCustomerAccount(
    user: JwtPayload,
    id: string,
    dto: { confirmation: string; reason: string },
  ) {
    const account = await this.getStoreCustomerAccount(user.tenantId, id);
    if (account.erasedAt !== null) {
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_ALREADY_ERASED',
        message: 'Esta conta ja foi eliminada.',
      });
    }

    const typed = dto.confirmation.replace(/\D+/g, '');
    const phoneDigits = account.phoneE164.replace(/\D+/g, '');
    if (
      normalizeBrazilianMobile(dto.confirmation) !== account.phoneE164 &&
      !(typed.length === 4 && phoneDigits.endsWith(typed))
    ) {
      throw new BadRequestException({
        code: 'CUSTOMER_ERASURE_CONFIRMATION_MISMATCH',
        message:
          'A confirmacao precisa repetir o telefone da conta (ou os 4 ultimos digitos).',
      });
    }

    return this.eraseStoreCustomerAccountCore(account, {
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      reason: dto.reason.trim(),
      requestedBy: 'STAFF',
    });
  }

  /**
   * "EXCLUIR MINHA CONTA" — o titular pela propria loja (onda R1, 02/10/2026;
   * aviso de privacidade 2026-10-02 e achado m7).
   *
   * A MESMA eliminacao do encarregado (o nucleo abaixo: retencao legal lida na
   * rede, pedido em andamento recusa, lapide, redacao de `Order` por
   * telefone, carteira bloqueada), com tres diferencas que sao o motivo de
   * existir um segundo invólucro:
   *
   *   - a prova e a SESSAO da propria conta (Bearer, resolvido pelo guard da
   *     loja) mais a confirmacao DIGITADA "EXCLUIR" — nao o telefone, que a
   *     pessoa logada ja provou ter;
   *   - a trilha nao tem usuario do sistema (`userId: null`) e diz
   *     `requestedBy: CUSTOMER_SELF_SERVICE`;
   *   - a recusa por retencao legal NAO lista os holds: motivo e referencia
   *     juridica sao assunto do encarregado, nao de uma rota publica.
   *
   * Os pontos do Clube somem com a conta, e o aviso de privacidade diz isso.
   */
  async eraseOwnStoreCustomerAccount(input: {
    tenantId: string;
    branchId: string;
    accountId: string;
    confirmation: string;
    /**
     * A SENHA ATUAL, para a conta que tem senha (m1, revisao de seguranca da
     * R1+R2). A sessao sozinha nao basta para um ato sem volta: a senha pode
     * ter 5 caracteres e o login e um telefone publico — quem adivinhou a
     * senha, ou pegou o aparelho destravado, nao pode apagar a conta e os
     * pontos com uma palavra. A conta do CODIGO (sem senha) segue so com ela.
     */
    password?: string;
  }): Promise<{ erasedAt: string }> {
    if (
      input.confirmation.normalize('NFKC').trim().toUpperCase() !== 'EXCLUIR'
    ) {
      throw new BadRequestException({
        code: 'CUSTOMER_ERASURE_CONFIRMATION_MISMATCH',
        message: 'Para excluir a conta, digite EXCLUIR.',
      });
    }
    const account = await this.getStoreCustomerAccount(
      input.tenantId,
      input.accountId,
    );
    if (account.erasedAt !== null) {
      throw new ConflictException({
        code: 'CUSTOMER_ACCOUNT_ALREADY_ERASED',
        message: 'Esta conta ja foi excluida.',
      });
    }
    const secret = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: input.tenantId, id: account.id, erasedAt: null },
      select: { passwordHash: true },
    });
    if (secret?.passwordHash) {
      let valid = false;
      try {
        valid = await argon2.verify(secret.passwordHash, input.password ?? '');
      } catch {
        /* recusa uniforme; a senha nunca vai para log */
      }
      if (!valid)
        throw new BadRequestException({
          code: 'CUSTOMER_ERASURE_PASSWORD_MISMATCH',
          message: 'A senha nao confere. Digite a senha atual da conta.',
        });
    }
    const result = await this.eraseStoreCustomerAccountCore(account, {
      tenantId: input.tenantId,
      branchId: input.branchId,
      userId: null,
      reason: 'Pedido do titular pela loja (Excluir minha conta)',
      requestedBy: 'CUSTOMER_SELF_SERVICE',
    });
    return { erasedAt: result.erasedAt };
  }

  /**
   * O NUCLEO DA ELIMINACAO da conta da loja, comum ao encarregado e ao
   * titular. Recebe a conta ja lida e conferida (viva, confirmacao certa).
   */
  private async eraseStoreCustomerAccountCore(
    account: Awaited<ReturnType<DataSubjectService['getStoreCustomerAccount']>>,
    actor: {
      tenantId: string;
      branchId: string | null;
      userId: string | null;
      reason: string;
      requestedBy: 'STAFF' | 'CUSTOMER_SELF_SERVICE';
    },
  ) {
    const user = {
      tenantId: actor.tenantId,
      branchId: actor.branchId,
      sub: actor.userId,
    };
    const dto = { reason: actor.reason };
    const selfService = actor.requestedBy === 'CUSTOMER_SELF_SERVICE';

    /*
     * A RETENCAO LEGAL E LIDA NA REDE INTEIRA (revisao adversarial 1b, M2),
     * porque a escrita abaixo e da rede inteira: a conta e do tenant, e a
     * redacao de `Order` por telefone e o desvinculo dos tickets atravessam
     * todas as filiais. Um hold pessoal preso a filial B (processo sobre os
     * pedidos de setembro) tem de barrar o encarregado logado na filial A —
     * e o super-admin sem filial — senao os pedidos de B perdem nome,
     * telefone e endereco na mesma transacao que o juiz mandou preservar.
     * O cadastro de balcao (`erase`) continua lendo por filial porque a
     * eliminacao dele E por filial.
     */
    const holds = await this.activePersonalHolds(user.tenantId, 'tenant-wide');
    if (holds.length > 0) {
      await this.auditLogService.create({
        tenantId: user.tenantId,
        branchId: user.branchId ?? null,
        userId: user.sub,
        action: 'customer.erasure.blocked_by_legal_hold',
        entity: 'StoreCustomerAccount',
        entityId: account.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          holdIds: holds.map((hold) => hold.id),
        },
      });
      if (selfService) {
        throw new ConflictException({
          code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD',
          message:
            'Nao foi possivel excluir a conta agora. Fale com a loja para concluir o pedido.',
        });
      }
      throw new ConflictException({
        code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD',
        message:
          'Existe uma retencao legal ativa. A eliminacao so pode ocorrer depois que ela for liberada.',
        holds: holds.map((hold) => ({
          id: hold.id,
          reason: hold.reason,
          legalReference: hold.legalReference,
          expiresAt: hold.expiresAt,
        })),
      });
    }

    const phones = storeCustomerPhoneVariants(account.phoneE164);
    /*
     * QUAIS PEDIDOS SAO "DESTA PESSOA" (B1, revisao de seguranca da R1+R2).
     *
     * O encarregado conferiu a pessoa (4 digitos e motivo) e a conta do CODIGO
     * provou o aparelho: para os dois, o telefone E a pessoa, e a redacao por
     * telefone alcanca o balcao, o iFood e a entrega dela — o que a LGPD pede.
     *
     * A conta de SENHA, pela propria loja, so DECLAROU o numero (decisao de
     * 30/09; `phoneVerifiedOf`). Qualquer um que resolve um captcha cadastra o
     * numero de outra pessoa; redigir por telefone ali apagaria nome, telefone e
     * observacao de entrega dos pedidos DELA na rede inteira, sem volta — e o
     * 409 de "pedido em andamento" contaria a um anonimo que ela esta pedindo
     * comida agora. O cadastro ja se recusa a ADOTAR pedidos por esse telefone
     * (`store-customer-password.service.ts`); a exclusao nao pode APAGA-LOS por
     * ele. Entao, nesse caso, "os pedidos da conta" sao so os LIGADOS a ela
     * (`PublicOrderTicket.storeCustomerAccountId`), para contar e para redigir.
     * Os outros pedidos com o mesmo numero ficam para o encarregado, depois de
     * conferir a pessoa — e a trilha diz isso, sem nada voltar ao chamador.
     */
    const byAccountLink = selfService && !phoneVerifiedOf(account);
    const linkedOrderIds = async (
      client: Pick<Prisma.TransactionClient, 'publicOrderTicket'>,
    ): Promise<string[]> =>
      (
        await client.publicOrderTicket.findMany({
          where: {
            tenantId: user.tenantId,
            storeCustomerAccountId: account.id,
            orderId: { not: null },
          },
          select: { orderId: true },
        })
      ).flatMap((ticket) => (ticket.orderId ? [ticket.orderId] : []));
    // O recorte SEM o tenant: cada where abaixo escreve `tenantId` literal
    // (a catraca de escopo de tenant le o objeto, nao o retorno da funcao).
    const orderScope = (ids: string[] | null): Prisma.OrderWhereInput =>
      ids === null ? { customerPhone: { in: phones } } : { id: { in: ids } };

    const ordersInFlight = await this.prisma.order.count({
      where: {
        tenantId: user.tenantId,
        ...orderScope(byAccountLink ? await linkedOrderIds(this.prisma) : null),
        status: { in: ORDERS_IN_FLIGHT },
      },
    });
    if (ordersInFlight > 0) {
      throw new ConflictException({
        code: 'CUSTOMER_ERASURE_ORDER_IN_FLIGHT',
        message: selfService
          ? 'Voce tem um pedido em andamento. Espere ele terminar e tente de novo.'
          : 'Existe pedido em andamento com este telefone. Conclua ou cancele o pedido antes de eliminar a conta.',
        ...(selfService ? {} : { orders: ordersInFlight }),
      });
    }

    const remainingTickets = await this.prisma.publicOrderTicket.count({
      where: byAccountLink
        ? { tenantId: user.tenantId, storeCustomerAccountId: account.id }
        : { tenantId: user.tenantId, customerPhone: { in: phones } },
    });

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      // Lidos ANTES da lapide: ela desfaz o vinculo dos tickets com a conta.
      const linked = byAccountLink ? await linkedOrderIds(tx) : null;
      const anonymized = await anonymizeStoreCustomerAccount(tx, {
        tenantId: user.tenantId,
        accountId: account.id,
        now,
        ledgerKind: 'ADJUST',
      });
      if (anonymized.skipped) {
        throw new ConflictException({
          code: 'CUSTOMER_ERASURE_LOST_RACE',
          message: 'A conta mudou durante a eliminacao. Tente novamente.',
        });
      }
      const orders =
        linked !== null && linked.length === 0
          ? { count: 0 }
          : await tx.order.updateMany({
              where: { tenantId: user.tenantId, ...orderScope(linked) },
              data: {
                customerName: ERASED_SUBJECT_NAME,
                customerPhone: null,
                fulfillmentNote: null,
              },
            });
      // So para a trilha (nunca para o chamador publico): quantos pedidos com
      // este numero ficaram para o encarregado conferir a pessoa.
      const ordersByPhoneLeftForStaff = byAccountLink
        ? await tx.order.count({
            where: { tenantId: user.tenantId, customerPhone: { in: phones } },
          })
        : 0;
      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId: user.branchId ?? null,
        userId: user.sub,
        action: 'customer.erased',
        entity: 'StoreCustomerAccount',
        entityId: account.id,
        metadata: {
          policyVersion: RETENTION_POLICY_VERSION,
          reason: dto.reason.trim(),
          requestedBy: actor.requestedBy,
          revokedSessions: anonymized.revokedSessions,
          deletedAddresses: anonymized.deletedAddresses,
          unlinkedTickets: anonymized.unlinkedTickets,
          redactedReviewComments: anonymized.redactedReviews,
          pointsZeroed: anonymized.pointsZeroed,
          // B1: por qual chave os pedidos foram redigidos. `ACCOUNT_LINK` e a
          // conta de senha pela loja (telefone nao provado); `PHONE` o resto.
          orderScope: byAccountLink ? 'ACCOUNT_LINK' : 'PHONE',
          redactedOrdersByPhone: byAccountLink ? 0 : orders.count,
          redactedOrdersByAccountLink: byAccountLink ? orders.count : 0,
          remainingTicketsByPhone: remainingTickets,
          ...(byAccountLink ? { ordersByPhoneLeftForStaff } : {}),
        },
      });
      return {
        ...anonymized,
        redactedOrders: orders.count,
        ordersByPhoneLeftForStaff,
      };
    });

    const pendingWalletProfiles =
      await this.prisma.storeCustomerPaymentProfile.count({
        where: { tenantId: user.tenantId, accountId: account.id },
      });
    return {
      accountId: account.id,
      erasedAt: now.toISOString(),
      policyVersion: RETENTION_POLICY_VERSION,
      deletedRows: { StoreCustomerAddress: result.deletedAddresses },
      redactedRows: {
        StoreCustomerAccount: 1,
        StoreCustomerSession: result.revokedSessions,
        PublicOrderTicket: result.unlinkedTickets,
        StoreOrderReview: result.redactedReviews,
        Order: result.redactedOrders,
      },
      loyalty: { pointsZeroed: result.pointsZeroed },
      remainders: [
        ...(remainingTickets > 0
          ? [
              {
                resource: 'PublicOrderTicket',
                count: remainingTickets,
                basis: 'RETENTION_CLOCK' as const,
                clearsAt: null,
                explanation:
                  'Pedidos do link com este telefone seguem ate o prazo de guarda (public-order-ticket, 180 dias); o vinculo com a conta foi desfeito agora.',
              },
            ]
          : []),
        // B1: so existe no caminho do titular com telefone nao provado, cujo
        // relatorio nunca volta ao chamador publico (a rota devolve `erasedAt`).
        ...(result.ordersByPhoneLeftForStaff > 0
          ? [
              {
                resource: 'Order',
                count: result.ordersByPhoneLeftForStaff,
                basis: 'RETENTION_CLOCK' as const,
                clearsAt: null,
                explanation:
                  'Pedidos com este telefone que nao sao desta conta (balcao, iFood, entrega): o telefone da conta de senha nao foi provado, entao so o encarregado elimina, depois de conferir a pessoa.',
              },
            ]
          : []),
        ...(pendingWalletProfiles > 0
          ? [
              {
                resource: 'StoreCustomerPaymentProfile',
                count: pendingWalletProfiles,
                basis: 'RETENTION_CLOCK' as const,
                clearsAt: null,
                explanation:
                  'A carteira foi bloqueada. A exclusão das referências no provedor de pagamento está pendente de confirmação; o monitor repete a tentativa e conserva somente o vínculo necessário para concluí-la.',
              },
            ]
          : []),
      ],
    };
  }

  /** "Encerrar sessoes" (S-07): todo Bearer vivo da conta morre agora. Auditado. */
  async revokeStoreCustomerAccountSessions(user: JwtPayload, id: string) {
    const account = await this.getStoreCustomerAccount(user.tenantId, id);
    const now = new Date();
    const revoked = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId" = ${user.tenantId} AND "id" = ${account.id} FOR UPDATE`;
      await tx.storeCustomerDeviceSession.updateMany({
        where: {
          tenantId: user.tenantId,
          accountId: account.id,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
          rotationSecretRef: null,
          rotationValidUntil: null,
        },
      });
      return tx.storeCustomerSession.updateMany({
        where: {
          tenantId: user.tenantId,
          accountId: account.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      action: 'customer.account.sessions_revoked',
      entity: 'StoreCustomerAccount',
      entityId: account.id,
      metadata: { revoked: revoked.count },
    });
    return {
      accountId: account.id,
      revoked: revoked.count,
      at: now.toISOString(),
    };
  }

  private async getStoreCustomerAccount(tenantId: string, id: string) {
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId, id },
      select: {
        id: true,
        phoneE164: true,
        recoveryEmail: true,
        recoveryEmailVerifiedAt: true,
        name: true,
        preferredBranchId: true,
        privacyNoticeVersion: true,
        privacyConsentAt: true,
        privacyNoticePresentedVersion: true,
        privacyNoticePresentedAt: true,
        marketingOptInAt: true,
        // So como sinal de prova do telefone (D5); a data nao sai do servico.
        passwordChangedAt: true,
        pointsBalance: true,
        createdAt: true,
        lastLoginAt: true,
        erasedAt: true,
      },
    });
    if (!account) throw new NotFoundException('Conta nao encontrada.');
    return account;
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

  /**
   * O QUE EXISTE FORA DESTA FILIAL — contagem, e so contagem (LGPD-09).
   *
   * `Customer` e por filial, e as duas rotas do titular sao escopadas a filial
   * ativa do operador. Sem esta consulta o relatorio de eliminacao e o
   * documento de acesso terminavam afirmando implicitamente que nao havia mais
   * nada — e havia, na unidade ao lado, sem nenhum aviso.
   *
   * DEVOLVE NUMERO, e nunca linha nem nome de filial. O operador precisa saber
   * que ha mais para repetir o pedido na outra unidade; ele nao precisa ver o
   * que a outra guarda sobre esta pessoa, e "em qual filial" ja e um dado a
   * mais sobre a rotina de alguem. Uma contagem responde a pergunta
   * operacional sem abrir uma porta lateral de leitura.
   */
  private async recordsInOtherBranches(
    tenantId: string,
    branchId: string,
    phones: string[],
  ): Promise<ErasureElsewhere> {
    const instruction =
      'O cadastro e por filial. Registros contados aqui pertencem a outras unidades desta mesma rede e nao foram alcancados por este pedido: repita a solicitacao na filial correspondente.';
    if (phones.length === 0) {
      return { customers: 0, recordsByPhone: 0, instruction };
    }
    /*
     * O `tenantId` fica LITERAL em cada uma das quatro contagens, e nao
     * escondido num spread. O escopo estava correto quando morava em
     * `foraDaFilial`, mas escopo que so existe dentro de um spread e escopo
     * que a analise estatica nao ve — e o portao de escopo de tenant
     * reprovou por isso, com razao: bastaria alguem editar o objeto
     * compartilhado para as quatro consultas vazarem entre redes de uma vez,
     * sem nenhum teste ficando vermelho.
     */
    const outraFilial = { branchId: { not: branchId } } as const;
    const [customers, orders, deliveries, tickets] = await Promise.all([
      this.prisma.customer.count({
        where: { tenantId, ...outraFilial, phone: { in: phones } },
      }),
      this.prisma.order.count({
        where: { tenantId, ...outraFilial, customerPhone: { in: phones } },
      }),
      this.prisma.deliveryOrder.count({
        where: { tenantId, ...outraFilial, phone: { in: phones } },
      }),
      this.prisma.publicOrderTicket.count({
        where: { tenantId, ...outraFilial, customerPhone: { in: phones } },
      }),
    ]);
    return {
      customers,
      recordsByPhone: orders + deliveries + tickets,
      instruction,
    };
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
          privacyNoticeVersion: true,
          privacyConsentAt: true,
        },
      }),
    ]);
    return { deliveries, tickets };
  }

  /**
   * Os holds pessoais que bloqueiam uma eliminacao. O ALCANCE acompanha a
   * escrita que ele protege: `{ branchId }` (string ou `null`) le os holds do
   * tenant inteiro mais os DAQUELA filial — para a eliminacao por filial do
   * cadastro de balcao; `'tenant-wide'` le os de qualquer filial — para a
   * conta da loja, cuja eliminacao redige a rede inteira. O objeto (e nao a
   * string crua) existe para que um id de filial nunca seja confundido com o
   * modo.
   */
  private async activePersonalHolds(
    tenantId: string,
    scope: { branchId: string | null } | 'tenant-wide',
  ) {
    const now = new Date();
    return this.prisma.dataRetentionHold.findMany({
      where: {
        tenantId,
        releasedAt: null,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ...(scope === 'tenant-wide'
            ? []
            : [{ OR: [{ branchId: null }, { branchId: scope.branchId }] }]),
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

/**
 * As grafias do telefone da CONTA como os pedidos as guardam: E.164 cru,
 * so digitos com o 55, e so digitos sem o 55 (o storefront grava o que o
 * cliente digitou, sanitizado). Irma de `phoneVariants`, que parte do
 * telefone do `Customer` de balcao.
 */
export function storeCustomerPhoneVariants(phoneE164: string): string[] {
  const digits = phoneE164.replace(/\D+/g, '');
  const national =
    digits.length === 13 && digits.startsWith('55') ? digits.slice(2) : null;
  return [...new Set([phoneE164, digits, ...(national ? [national] : [])])];
}

export type StoreCustomerAnonymizationResult = {
  /** A conta ja era lapide (ou nao existe): nada foi escrito. */
  skipped: boolean;
  revokedSessions: number;
  deletedAddresses: number;
  unlinkedTickets: number;
  redactedReviews: number;
  pointsZeroed: number;
};

/**
 * A ANONIMIZACAO DA CONTA DA LOJA — uma rotina para as duas saidas.
 *
 * Chamada pelo relogio de inatividade (`StoreCustomerAccountService.anonymizeInactiveAccounts`,
 * 730 d sem login, saldo sai por `EXPIRE`) e pela eliminacao a pedido do
 * titular (`eraseStoreCustomerAccount`, saldo sai por `ADJUST`). Roda DENTRO da
 * transacao de quem chama, e o primeiro passo e um CAS em `erasedAt: null`:
 * dois relogios em processos diferentes, ou o relogio e o encarregado no
 * mesmo minuto, produzem UMA anonimizacao — o segundo devolve `skipped`.
 *
 * A LAPIDE: `phoneE164` vira `'#' + 15 hex de md5(id)` — a unica forma fora
 * do E.164 que o CHECK do banco aceita, e so com `erasedAt` preenchido. Um
 * marcador constante colidiria no segundo cliente (`@@unique([tenantId,
 * phoneE164])`); a conta nunca e apagada porque ticket, cupom e razao a
 * prendem por RESTRICT, e o `accountId` sobrevive como id-lapide na razao
 * (COMMERCIAL_LEDGER).
 *
 * Toda escrita leva `tenantId` literal. Este arquivo e, com `public-store/**`,
 * o unico autorizado a tocar estas tabelas.
 */
export async function anonymizeStoreCustomerAccount(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    accountId: string;
    now: Date;
    /** `EXPIRE` no relogio de inatividade; `ADJUST` a pedido do titular. */
    ledgerKind: 'EXPIRE' | 'ADJUST';
    /** Only the legacy OTP inactivity sweep supplies this; explicit erasure does not. */
    inactivityCutoff?: Date;
    /**
     * CONTA COM SENHA PARADA HA 24 MESES (aviso de privacidade 2026-10-02,
     * onda R1). So o relogio de inatividade da conta de senha passa isto. Sob
     * a MESMA trava da conta, a condicao e conferida de novo: senha presente,
     * ultimo acesso antes do corte, nenhum pedido ligado a conta e nenhuma
     * sessao usada desde o corte, e nenhuma retencao legal pessoal aberta na
     * rede. Um login no mesmo segundo da varredura vence a varredura.
     */
    passwordInactivityCutoff?: Date;
  },
): Promise<StoreCustomerAnonymizationResult> {
  const nada: StoreCustomerAnonymizationResult = {
    skipped: true,
    revokedSessions: 0,
    deletedAddresses: 0,
    unlinkedTickets: 0,
    redactedReviews: 0,
    pointsZeroed: 0,
  };
  // Same order as loyalty credit/redemption: account advisory lock, then row.
  // Read the balance only after any in-flight credit commits. Otherwise the
  // erasure can zero a newer balance while journaling an older, smaller debit.
  const loyaltyLock = `loyalty-account:${input.tenantId}:${input.accountId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${loyaltyLock}, 0)) IS NULL AS "locked"`;
  await tx.$queryRaw`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId" = ${input.tenantId} AND "id" = ${input.accountId} FOR UPDATE`;
  const account = await tx.storeCustomerAccount.findFirst({
    where: { tenantId: input.tenantId, id: input.accountId },
    select: {
      pointsBalance: true,
      erasedAt: true,
      passwordHash: true,
      lastLoginAt: true,
      crmCustomerId: true,
      crmCustomer: { select: { branchId: true } },
    },
  });
  if (!account || account.erasedAt !== null) return nada;
  if (
    input.inactivityCutoff &&
    (account.passwordHash !== null ||
      account.lastLoginAt === null ||
      account.lastLoginAt >= input.inactivityCutoff)
  )
    return nada;
  if (input.passwordInactivityCutoff) {
    const cutoff = input.passwordInactivityCutoff;
    if (
      account.passwordHash === null ||
      account.lastLoginAt === null ||
      account.lastLoginAt >= cutoff
    )
      return nada;
    // Sequenciais, e nao em paralelo: e o mesmo cliente de transacao.
    const recentTickets = await tx.publicOrderTicket.count({
      where: {
        tenantId: input.tenantId,
        storeCustomerAccountId: input.accountId,
        createdAt: { gte: cutoff },
      },
    });
    if (recentTickets > 0) return nada;
    const recentSessions = await tx.storeCustomerSession.count({
      where: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        lastSeenAt: { gte: cutoff },
      },
    });
    if (recentSessions > 0) return nada;
    // A retencao legal e lida na REDE, como na eliminacao a pedido: a conta e
    // do tenant e a lapide atravessa as filiais.
    const holds = await tx.dataRetentionHold.count({
      where: {
        tenantId: input.tenantId,
        releasedAt: null,
        startsAt: { lte: input.now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: input.now } }] },
          {
            OR: [
              { dataClass: null },
              { dataClass: { in: PERSONAL_HOLD_CLASSES } },
            ],
          },
        ],
      },
    });
    if (holds > 0) return nada;
  }

  const tombstone = `#${createHash('md5')
    .update(input.accountId)
    .digest('hex')
    .slice(0, 15)}`;
  const claimed = await tx.storeCustomerAccount.updateMany({
    where: { tenantId: input.tenantId, id: input.accountId, erasedAt: null },
    data: {
      phoneE164: tombstone,
      name: null,
      passwordHash: null,
      recoveryEmail: null,
      recoveryEmailVerifiedAt: null,
      privacyNoticePresentedVersion: null,
      privacyNoticePresentedAt: null,
      passwordChangedAt: null,
      crmCustomerId: null,
      marketingOptInAt: null,
      preferredBranchId: null,
      pointsBalance: 0,
      erasedAt: input.now,
    },
  });
  if (claimed.count !== 1) return nada;

  if (
    account.crmCustomerId &&
    account.crmCustomer &&
    (await ownsLegacyContact(
      tx,
      input.tenantId,
      input.accountId,
      account.crmCustomerId,
    ))
  ) {
    await tx.customer.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: account.crmCustomer.branchId,
        id: account.crmCustomerId,
      },
      data: {
        name: 'Cliente anonimizado',
        phone: null,
        email: null,
        birthDate: null,
        privacyConsentAt: null,
        preferences: Prisma.JsonNull,
      },
    });
  }

  await tx.storeCustomerAuthToken.deleteMany({
    where: { tenantId: input.tenantId, accountId: input.accountId },
  });

  await tx.storeCustomerDeviceSession.updateMany({
    where: { tenantId: input.tenantId, accountId: input.accountId },
    data: {
      revokedAt: input.now,
      rotationSecretRef: null,
      rotationValidUntil: null,
    },
  });
  const branchContacts = await tx.storeCustomerBranchContact.findMany({
    where: { tenantId: input.tenantId, accountId: input.accountId },
    select: { branchId: true, customerId: true },
  });
  for (const contact of branchContacts) {
    await tx.customer.updateMany({
      where: {
        tenantId: input.tenantId,
        branchId: contact.branchId,
        id: contact.customerId,
      },
      data: {
        name: 'Cliente anonimizado',
        phone: null,
        email: null,
        birthDate: null,
        privacyConsentAt: null,
        preferences: Prisma.JsonNull,
      },
    });
  }

  const sessions = await tx.storeCustomerSession.updateMany({
    where: {
      tenantId: input.tenantId,
      accountId: input.accountId,
      revokedAt: null,
    },
    data: { revokedAt: input.now },
  });
  const addresses = await tx.storeCustomerAddress.deleteMany({
    where: { tenantId: input.tenantId, accountId: input.accountId },
  });
  // O vinculo sai; o ticket fica ate o prazo de guarda dele (obrigacao fiscal
  // do que tem cobranca), sem apontar para ninguem.
  const tickets = await tx.publicOrderTicket.updateMany({
    where: {
      tenantId: input.tenantId,
      storeCustomerAccountId: input.accountId,
    },
    data: { storeCustomerAccountId: null },
  });
  // So o comentario livre e pessoal; nota e tags ficam para a media da loja
  // (que e materializada em BranchSettings e nao depende da linha).
  const reviews = await tx.storeOrderReview.updateMany({
    where: {
      tenantId: input.tenantId,
      accountId: input.accountId,
      comment: { not: null },
    },
    data: { comment: null, commentRedactedAt: input.now },
  });
  let pointsZeroed = 0;
  if (account.pointsBalance > 0) {
    // `deltaPoints <> 0` e o sinal por tipo sao CHECKs do banco: EXPIRE e
    // ADJUST negativos aqui, nunca uma linha zerada.
    await tx.loyaltyLedgerEntry.create({
      data: {
        tenantId: input.tenantId,
        accountId: input.accountId,
        branchId: null,
        deltaPoints: -account.pointsBalance,
        kind: input.ledgerKind,
        availableAt: input.now,
      },
      select: { id: true },
    });
    pointsZeroed = account.pointsBalance;
  }

  return {
    skipped: false,
    revokedSessions: sessions.count,
    deletedAddresses: addresses.count,
    unlinkedTickets: tickets.count,
    redactedReviews: reviews.count,
    pointsZeroed,
  };
}
