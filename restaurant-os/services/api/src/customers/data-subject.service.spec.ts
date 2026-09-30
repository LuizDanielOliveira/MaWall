import { BadRequestException, ConflictException } from '@nestjs/common';
import type { AuditLogService } from '../audit/audit.service';
import {
  AUDIT_REDACTED,
  redactAuditPayload,
} from '../audit/audit-personal-data-redaction';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  DataSubjectService,
  ERASED_SUBJECT_NAME,
} from './data-subject.service';

/**
 * OS DIREITOS DO TITULAR, PROVADOS PELA FALHA.
 *
 * Cada bloco abaixo existe porque um estado ERRADO era possivel — e a maioria
 * deles nao produzia sintoma nenhum. O caso central e o terceiro: apagar o
 * cadastro deixava nome e telefone da pessoa em `Reservation` e `WaitlistEntry`,
 * porque as duas guardam COPIA PROPRIA e a chave estrangeira e `SetNull`. A
 * tela mostraria o cliente sumido, a API responderia 200, e o dado ficaria.
 */

const TITULAR = {
  id: 'cliente-1',
  tenantId: 'tenant-1',
  branchId: 'filial-1',
  name: 'Joana Ribeiro',
  phone: '(11) 98888-7777',
  email: 'joana@example.com',
  status: 'ACTIVE',
  birthDate: new Date('1990-03-04T00:00:00.000Z'),
  preferences: null,
  privacyConsentAt: null,
  createdAt: new Date('2024-01-10T12:00:00.000Z'),
  updatedAt: new Date('2026-08-01T12:00:00.000Z'),
};

const USUARIO = {
  sub: 'usuario-1',
  tenantId: 'tenant-1',
  branchId: 'filial-1',
} as never;

/** A conta da loja (Loja App v5) — tenant-wide, sem filial. */
const CONTA_DA_LOJA = {
  id: 'conta-1',
  phoneE164: '+5598988770142',
  name: null,
  preferredBranchId: null,
  privacyNoticeVersion: '2026-09-29',
  privacyConsentAt: new Date('2026-09-29T12:00:00.000Z'),
  marketingOptInAt: null,
  pointsBalance: 0,
  createdAt: new Date('2026-09-29T12:00:00.000Z'),
  lastLoginAt: new Date('2026-09-29T12:00:00.000Z'),
  erasedAt: null,
};

type Chamada = { model: string; op: string; args: unknown };

function montar(
  overrides: {
    holds?: Array<Record<string, unknown>>;
    openSessions?: number;
    closedBills?: number;
    reservations?: number;
    waitlist?: number;
    notes?: number;
    /** Quantas anotacoes o EXPORT encontra (o `notes` acima e o da eliminacao). */
    exportedNotes?: number;
    deliveries?: Array<Record<string, unknown>>;
    tickets?: Array<Record<string, unknown>>;
    customer?: Record<string, unknown> | null;
    /** Pedidos ligados pelo telefone que o EXPORT encontra nesta filial. */
    exportedOrders?: Array<Record<string, unknown>>;
    /** Pedidos AINDA ACONTECENDO nesta filial. Bloqueiam a eliminacao. */
    ordersInFlight?: number;
    /** Quantos `Order` a eliminacao redige por telefone. */
    orders?: number;
    /** Cadastros e registros da mesma pessoa em OUTRAS filiais do tenant. */
    elsewhere?: {
      customers?: number;
      orders?: number;
      deliveries?: number;
      tickets?: number;
    };
    /** A conta da LOJA (Loja App v5) que `eraseStoreCustomerAccount` encontra. */
    storeAccount?: Record<string, unknown> | null;
  } = {},
) {
  const chamadas: Chamada[] = [];
  const auditoria: Array<Record<string, unknown>> = [];
  let sessionCall = 0;
  let orderCount = 0;

  /*
   * A CONTAGEM DE `Order` RESPONDE DUAS PERGUNTAS DIFERENTES, na ordem em que o
   * servico as faz: primeiro "ha pedido em andamento nesta filial?" (a recusa),
   * depois "quantos existem nas OUTRAS filiais?" (o aviso de escopo). Um falso
   * unico devolvendo o mesmo numero para as duas nao provaria nenhuma.
   */
  const contagemDePedidos = () => {
    orderCount += 1;
    if (orderCount === 1) return overrides.ordersInFlight ?? 0;
    return overrides.elsewhere?.orders ?? 0;
  };

  const registrar = (model: string, op: string, args: unknown) => {
    chamadas.push({ model, op, args });
  };

  const delegates = {
    customer: {
      findFirst: (args: unknown) => {
        registrar('customer', 'findFirst', args);
        return Promise.resolve(
          overrides.customer === undefined
            ? TITULAR
            : (overrides.customer as never),
        );
      },
      deleteMany: (args: unknown) => {
        registrar('customer', 'deleteMany', args);
        return Promise.resolve({ count: 1 });
      },
      count: (args: unknown) => {
        registrar('customer', 'count', args);
        return Promise.resolve(overrides.elsewhere?.customers ?? 0);
      },
    },
    customerNote: {
      findMany: (args: unknown) => {
        registrar('customerNote', 'findMany', args);
        return Promise.resolve(
          Array.from({ length: overrides.exportedNotes ?? 0 }, (_, i) => ({
            id: `nota-${i}`,
            note: 'anotacao da equipe',
            isImportant: false,
            createdAt: new Date('2026-08-01T12:00:00.000Z'),
          })),
        );
      },
      deleteMany: (args: unknown) => {
        registrar('customerNote', 'deleteMany', args);
        return Promise.resolve({ count: overrides.notes ?? 2 });
      },
    },
    reservation: {
      findMany: (args: unknown) => {
        registrar('reservation', 'findMany', args);
        return Promise.resolve([]);
      },
      updateMany: (args: unknown) => {
        registrar('reservation', 'updateMany', args);
        return Promise.resolve({ count: overrides.reservations ?? 3 });
      },
    },
    waitlistEntry: {
      findMany: (args: unknown) => {
        registrar('waitlistEntry', 'findMany', args);
        return Promise.resolve([]);
      },
      updateMany: (args: unknown) => {
        registrar('waitlistEntry', 'updateMany', args);
        return Promise.resolve({ count: overrides.waitlist ?? 1 });
      },
    },
    tableSession: {
      findMany: (args: unknown) => {
        registrar('tableSession', 'findMany', args);
        return Promise.resolve([]);
      },
      count: (args: unknown) => {
        registrar('tableSession', 'count', args);
        // A primeira contagem e a de sessoes ABERTAS; a segunda, a de contas
        // fechadas. Distinguir aqui e o que permite provar as duas separadas.
        sessionCall += 1;
        return Promise.resolve(
          sessionCall === 1
            ? (overrides.openSessions ?? 0)
            : (overrides.closedBills ?? 0),
        );
      },
    },
    deliveryOrder: {
      findMany: (args: unknown) => {
        registrar('deliveryOrder', 'findMany', args);
        return Promise.resolve(overrides.deliveries ?? []);
      },
      count: (args: unknown) => {
        registrar('deliveryOrder', 'count', args);
        return Promise.resolve(overrides.elsewhere?.deliveries ?? 0);
      },
    },
    publicOrderTicket: {
      findMany: (args: unknown) => {
        registrar('publicOrderTicket', 'findMany', args);
        return Promise.resolve(overrides.tickets ?? []);
      },
      count: (args: unknown) => {
        registrar('publicOrderTicket', 'count', args);
        return Promise.resolve(overrides.elsewhere?.tickets ?? 0);
      },
    },
    order: {
      findMany: (args: unknown) => {
        registrar('order', 'findMany', args);
        return Promise.resolve(overrides.exportedOrders ?? []);
      },
      count: (args: unknown) => {
        registrar('order', 'count', args);
        return Promise.resolve(contagemDePedidos());
      },
      updateMany: (args: unknown) => {
        registrar('order', 'updateMany', args);
        return Promise.resolve({ count: overrides.orders ?? 4 });
      },
    },
    dataRetentionHold: {
      findMany: (args: unknown) => {
        registrar('dataRetentionHold', 'findMany', args);
        return Promise.resolve(overrides.holds ?? []);
      },
    },
    storeCustomerAccount: {
      findFirst: (args: unknown) => {
        registrar('storeCustomerAccount', 'findFirst', args);
        return Promise.resolve(overrides.storeAccount ?? null);
      },
    },
  };

  const prisma = {
    ...delegates,
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(delegates),
  } as unknown as PrismaService;

  const audit = {
    create: (input: Record<string, unknown>) => {
      // A redacao real e aplicada, e nao simulada: a prova sobre o conteudo da
      // trilha precisa ver o mesmo texto que iria para o banco.
      auditoria.push({
        ...input,
        metadata: redactAuditPayload(input.metadata),
      });
      return Promise.resolve({});
    },
    createWithin: (_tx: unknown, input: Record<string, unknown>) => {
      auditoria.push({
        ...input,
        metadata: redactAuditPayload(input.metadata),
      });
      return Promise.resolve({});
    },
  } as unknown as AuditLogService;

  const eventos: Array<{ event: string; data: unknown }> = [];
  const realtime = {
    emitToBranch: (
      _tenantId: string,
      _branchId: string,
      event: string,
      data: unknown,
    ) => {
      eventos.push({ event, data });
    },
  } as unknown as RealtimeService;

  return {
    service: new DataSubjectService(prisma, audit, realtime),
    chamadas,
    auditoria,
    eventos,
  };
}

const PEDIDO = {
  confirmation: 'Joana Ribeiro',
  reason: 'Titular solicitou eliminacao por e-mail em 29/08/2026.',
};

describe('direitos do titular sobre o cadastro de cliente', () => {
  it('apaga o cadastro e as anotacoes internas da equipe', async () => {
    const { service, chamadas } = montar();

    const relatorio = await service.erase(USUARIO, TITULAR.id, PEDIDO);

    expect(relatorio.deletedRows).toEqual({ Customer: 1, CustomerNote: 2 });
    const apagados = chamadas.filter((c) => c.op === 'deleteMany');
    expect(apagados.map((c) => c.model)).toEqual(['customerNote', 'customer']);
  });

  /*
   * O DEFEITO CENTRAL, e o unico que nao tinha sintoma.
   *
   * `Reservation.name`/`phone` e `WaitlistEntry.name`/`phone` sao colunas
   * PROPRIAS, e nao projecoes do `Customer`. Com `onDelete: SetNull`, um
   * `customer.delete()` sozinho deixaria as duas linhas intactas: o nome e o
   * telefone da pessoa continuariam no banco, agora sem vinculo com ninguem.
   *
   * A assercao le os ARGUMENTOS da escrita, e nao o contador devolvido: um
   * teste sobre o numero de linhas passaria verde no dia em que a redacao
   * escrevesse o valor errado no campo certo.
   */
  it('redige o nome e o telefone que a reserva e a fila guardam por conta propria', async () => {
    const { service, chamadas } = montar();

    await service.erase(USUARIO, TITULAR.id, PEDIDO);

    for (const model of ['reservation', 'waitlistEntry']) {
      const escrita = chamadas.find(
        (c) => c.model === model && c.op === 'updateMany',
      );
      expect(escrita).toBeDefined();
      expect(escrita?.args).toEqual({
        where: { tenantId: 'tenant-1', customerId: 'cliente-1' },
        data: { name: ERASED_SUBJECT_NAME, phone: null, notes: null },
      });
    }
  });

  it('recusa e AUDITA quando existe retencao legal ativa', async () => {
    const { service, chamadas, auditoria } = montar({
      holds: [
        {
          id: 'hold-1',
          reason: 'Processo 0001234-56.2026',
          legalReference: 'Oficio 42',
          expiresAt: null,
        },
      ],
    });

    await expect(service.erase(USUARIO, TITULAR.id, PEDIDO)).rejects.toThrow(
      ConflictException,
    );

    // Nada foi apagado...
    expect(chamadas.some((c) => c.op === 'deleteMany')).toBe(false);
    // ...e a recusa deixou rastro. Um hold que bloqueia em silencio vira, meses
    // depois, "pedimos a eliminacao e nada aconteceu" sem nenhuma linha.
    expect(auditoria.map((linha) => linha.action)).toEqual([
      'customer.erasure.blocked_by_legal_hold',
    ]);
  });

  /*
   * A CONTA DA LOJA E DA REDE, e a eliminacao dela redige `Order` de TODAS as
   * filiais (revisao adversarial 1b, M2). Um hold pessoal preso a filial B
   * tem de barrar o encarregado logado em A — a leitura dos holds e da rede
   * inteira, SEM o `OR` de filial que o cadastro de balcao usa.
   */
  it('a eliminacao da CONTA DA LOJA le a retencao legal da rede inteira: hold de OUTRA filial bloqueia com 409 e audita', async () => {
    const { service, chamadas, auditoria } = montar({
      holds: [
        {
          id: 'hold-filial-b',
          reason: 'Processo trabalhista sobre pedidos de setembro',
          legalReference: 'Oficio 77',
          expiresAt: null,
        },
      ],
      storeAccount: CONTA_DA_LOJA,
    });

    await expect(
      service.eraseStoreCustomerAccount(USUARIO, CONTA_DA_LOJA.id, {
        confirmation: '0142',
        reason: 'Titular pediu pelo WhatsApp em 29/09/2026.',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD' },
    });

    const consulta = chamadas.find((c) => c.model === 'dataRetentionHold');
    expect(consulta).toBeDefined();
    const where = JSON.stringify(consulta?.args);
    // Nem `branchId: null` nem `branchId: 'filial-1'`: qualquer filial conta.
    expect(where).not.toContain('branchId');
    expect(where).toContain('"tenantId":"tenant-1"');
    expect(where).toContain('PERSONAL_REGISTRY');
    // Nada foi redigido, e a recusa deixou rastro.
    expect(chamadas.some((c) => c.op === 'updateMany')).toBe(false);
    expect(auditoria.map((linha) => linha.action)).toEqual([
      'customer.erasure.blocked_by_legal_hold',
    ]);
    expect(auditoria[0]).toMatchObject({
      entity: 'StoreCustomerAccount',
      entityId: CONTA_DA_LOJA.id,
    });
  });

  it('o cadastro de balcao continua lendo a retencao POR FILIAL (a eliminacao dele e por filial)', async () => {
    const { service, chamadas } = montar();

    await service.erase(USUARIO, TITULAR.id, PEDIDO);

    const consulta = chamadas.find((c) => c.model === 'dataRetentionHold');
    const where = JSON.stringify(consulta?.args);
    expect(where).toContain('{"branchId":null}');
    expect(where).toContain('{"branchId":"filial-1"}');
  });

  it('nao deixa um hold de auditoria congelar o direito do titular', async () => {
    // Um hold sobre `AUDIT` preserva a TRILHA, que esta eliminacao nao toca.
    // Sem o filtro por classe, qualquer hold aberto no tenant — por qualquer
    // motivo, sobre qualquer coisa — bloquearia toda eliminacao para sempre.
    const { service, chamadas } = montar();

    await service.erase(USUARIO, TITULAR.id, PEDIDO);

    const consulta = chamadas.find((c) => c.model === 'dataRetentionHold');
    expect(JSON.stringify(consulta?.args)).toContain('PERSONAL_REGISTRY');
    expect(JSON.stringify(consulta?.args)).toContain('PERSONAL_INTAKE');
  });

  it('exige o nome exato e nao escreve nada quando a confirmacao erra', async () => {
    const { service, chamadas, auditoria } = montar();

    await expect(
      service.erase(USUARIO, TITULAR.id, { ...PEDIDO, confirmation: 'joana' }),
    ).rejects.toThrow(BadRequestException);

    expect(chamadas.some((c) => c.op.startsWith('delete'))).toBe(false);
    expect(chamadas.some((c) => c.op === 'updateMany')).toBe(false);
    expect(auditoria).toEqual([]);
  });

  it('recusa eliminar quem esta com atendimento aberto', async () => {
    const { service, chamadas } = montar({ openSessions: 1 });

    await expect(service.erase(USUARIO, TITULAR.id, PEDIDO)).rejects.toThrow(
      ConflictException,
    );
    expect(chamadas.some((c) => c.op === 'deleteMany')).toBe(false);
  });

  /*
   * A TRILHA DE UMA ELIMINACAO NAO PODE CONTER O DADO ELIMINADO.
   *
   * Seria a contradicao mais direta possivel: `AuditLog` e ARCHIVE_ONLY por
   * 1.825 dias e a purga recusa a classe inteira, entao um nome gravado aqui
   * sobreviveria cinco anos ao pedido que existia para faze-lo sumir.
   *
   * A assercao le os BYTES da linha inteira, e nao campo a campo: uma
   * verificacao campo a campo passaria verde no dia em que alguem movesse o
   * nome do titular para dentro de outro galho do metadata.
   */
  it('nao grava dado pessoal na trilha da propria eliminacao', async () => {
    const { service, auditoria } = montar();

    await service.erase(USUARIO, TITULAR.id, PEDIDO);

    const linha = auditoria.find((item) => item.action === 'customer.erased');
    expect(linha).toBeDefined();
    const bytes = JSON.stringify(linha);
    expect(bytes).not.toContain('Joana');
    expect(bytes).not.toContain('98888');
    expect(bytes).not.toContain('joana@example.com');
    // O que a trilha PRECISA guardar continua la.
    expect(bytes).toContain('cliente-1');
    expect(bytes).toContain('Titular solicitou eliminacao');
  });

  it('relata o que sobrou, por que, e ate quando', async () => {
    const { service } = montar({
      closedBills: 4,
      deliveries: [
        { id: 'entrega-1', createdAt: new Date('2026-08-01T10:00:00.000Z') },
      ],
      tickets: [
        { id: 'ticket-1', createdAt: new Date('2026-08-20T10:00:00.000Z') },
      ],
    });

    const relatorio = await service.erase(USUARIO, TITULAR.id, PEDIDO);

    const porRecurso = Object.fromEntries(
      relatorio.remainders.map((item) => [item.resource, item]),
    );
    expect(porRecurso.Bill.basis).toBe('FISCAL_OBLIGATION');
    expect(porRecurso.Bill.count).toBe(4);
    // Entrega nao tem vinculo de cadastro: sai pelo relogio, e o relatorio diz
    // a data. 730 dias a partir de 01/08/2026.
    expect(porRecurso.DeliveryOrder.basis).toBe('RETENTION_CLOCK');
    expect(porRecurso.DeliveryOrder.clearsAt).toBe('2028-07-31T10:00:00.000Z');
    // 180 dias a partir de 20/08/2026.
    expect(porRecurso.PublicOrderTicket.clearsAt).toBe(
      '2027-02-16T10:00:00.000Z',
    );
  });

  it('procura entrega pelo telefone cru E pelos digitos', async () => {
    // O balcao digita "(11) 98888-7777" e o link publico manda "11988887777".
    // Comparar so a forma crua encontraria zero entrega para um cliente que
    // pediu dez vezes — e o relatorio de acesso sairia mentindo por omissao.
    const { service, chamadas } = montar();

    await service.exportPersonalData(USUARIO, TITULAR.id);

    const consulta = chamadas.find((c) => c.model === 'deliveryOrder');
    expect(consulta?.args).toMatchObject({
      where: {
        tenantId: 'tenant-1',
        branchId: 'filial-1',
        phone: { in: ['(11) 98888-7777', '11988887777'] },
      },
    });
  });

  it('marca o que foi encontrado por telefone como vinculo incerto', async () => {
    const { service } = montar({
      deliveries: [
        {
          id: 'entrega-1',
          code: '#D-1',
          customerName: 'Joana R.',
          phone: '11988887777',
          addressLine: 'Rua das Flores 210',
          neighborhood: 'Centro',
          latitude: -23.5,
          longitude: -46.6,
          status: 'DELIVERED',
          createdAt: new Date('2026-08-01T10:00:00.000Z'),
        },
      ],
    });

    const documento = await service.exportPersonalData(USUARIO, TITULAR.id);

    expect(documento.vinculadosPorTelefone.entregas).toHaveLength(1);
    expect(documento.vinculadosPorTelefone.aviso).toContain(
      'nao por vinculo de cadastro',
    );
  });

  it('registra QUEM exportou os dados de quem', async () => {
    // Acesso a dado pessoal tambem e tratamento (art. 5, X). Sem esta linha, um
    // relatorio completo sobre uma pessoa poderia sair do sistema sem deixar
    // pegada nenhuma.
    const { service, auditoria } = montar();

    await service.exportPersonalData(USUARIO, TITULAR.id);

    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({
      action: 'customer.personal_data.exported',
      entity: 'Customer',
      entityId: 'cliente-1',
      userId: 'usuario-1',
    });
  });

  it('a CONTAGEM de anotacoes chega inteira ao recibo — `<redigido>` nao prova nada', async () => {
    /*
     * SUPER-REDACAO: o campo se chamava `notes`, que esta na lista EXATA de
     * dado pessoal, e a rede o transformava em `<redigido>` antes de gravar.
     * So que aqui `notes` nunca foi o texto das anotacoes: e `notes.length`,
     * um NUMERO — e ele mora no recibo do direito de acesso, o unico registro
     * que prova o tamanho do que saiu do sistema. Um recibo que diz
     * `<redigido>` no lugar da quantidade nao prova nada.
     *
     * O conserto e o nome: `notesCount` cai na excecao `count`, ja escrita e
     * ja medida, pela mesma razao pela qual `note` nao virou radical. Nenhuma
     * regra nova, e nenhum texto de anotacao passa a circular — o campo
     * continua sendo uma contagem.
     */
    const { service, auditoria } = montar({ exportedNotes: 2 });

    await service.exportPersonalData(USUARIO, TITULAR.id);

    const metadata = auditoria[0].metadata as Record<string, unknown>;
    expect(metadata.notesCount).toBe(2);
    // E o recibo inteiro continua sendo numero: nenhuma contagem redigida.
    expect(Object.values(metadata)).not.toContain(AUDIT_REDACTED);
  });
});
