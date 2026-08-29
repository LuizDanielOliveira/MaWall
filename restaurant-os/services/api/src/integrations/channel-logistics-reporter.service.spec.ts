import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderCommandType } from '@prisma/client';
import { ProviderCommandStatus } from '@prisma/client';
import {
  assignReportBlockReason,
  ChannelLogisticsReporterService,
  courierPhoneForPartner,
  dueTransitions,
  REPORT_WINDOW_MS,
  vehicleTypeForPartner,
} from './channel-logistics-reporter.service';

/**
 * Logistica reversa: entrega PROPRIA reportada ao parceiro via diario de
 * comandos. O que os testes protegem: uma transicao = um comando (idempotente
 * pela chave derivada), payload do ASSIGN com o motoboy LOCAL, janela de 15
 * minutos e o upsert que nunca reabre comando existente.
 */

describe('vehicleTypeForPartner', () => {
  it('traduz o vocabulario local e usa MOTORCYCLE como default do contrato', () => {
    expect(vehicleTypeForPartner('MOTO')).toBe('MOTORCYCLE');
    expect(vehicleTypeForPartner('BIKE')).toBe('BICYCLE');
    expect(vehicleTypeForPartner('CAR')).toBe('CAR');
    expect(vehicleTypeForPartner(null)).toBe('MOTORCYCLE');
    expect(vehicleTypeForPartner('naves')).toBe('MOTORCYCLE');
  });
});

describe('dueTransitions', () => {
  const since = new Date('2026-07-31T12:00:00Z');
  const recent = new Date('2026-07-31T12:05:00Z');
  const old = new Date('2026-07-31T11:00:00Z');

  it('reporta cada transicao recente na ORDEM da escada do parceiro', () => {
    // A escada da homologacao do modulo Logistics e
    // assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
    // arrivedAtDestination. O `arrivedAtOrigin` sai DEPOIS do assign do mesmo
    // instante, nunca antes — o parceiro le a sequencia, nao o carimbo.
    expect(
      dueTransitions(
        { assignedAt: recent, dispatchedAt: recent, arrivedAt: recent },
        since,
      ),
    ).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]);
  });

  it('o entregador na loja e reportado a partir do assignedAt', () => {
    // FATO, nao invencao: `DeliveryStatus.ASSIGNED` e "atribuido a um
    // entregador, AINDA NA LOJA" e `CourierStatus.AVAILABLE` e "disponivel NA
    // LOJA" (schema.prisma). No instante do assign o entregador ESTA na origem.
    expect(
      dueTransitions(
        { assignedAt: recent, dispatchedAt: null, arrivedAt: null },
        since,
      ),
    ).toContain(ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN);
  });

  it('NUNCA reporta goingToOrigin: a frota propria nao tem essa perna', () => {
    // A ausencia e a decisao, e por isso ela e cravada. A casa nao viaja ate a
    // propria loja para coletar, e nenhuma coluna de `DeliveryOrder` registra
    // essa viagem — deriva-la do assign mandaria ao cliente do iFood um
    // trajeto que nunca aconteceu. O degrau existe no enum e no adapter para a
    // emissao deliberada da sessao (ver docs/homologacao-ifood.md).
    const todas = dueTransitions(
      { assignedAt: recent, dispatchedAt: recent, arrivedAt: recent },
      since,
    );
    expect(todas).not.toContain(ProviderCommandType.REPORT_GOING_TO_ORIGIN);
  });

  it('transicao antiga ou ausente fica fora da janela', () => {
    expect(
      dueTransitions(
        { assignedAt: old, dispatchedAt: recent, arrivedAt: null },
        since,
      ),
    ).toEqual([ProviderCommandType.REPORT_DISPATCHED]);
    expect(
      dueTransitions(
        { assignedAt: null, dispatchedAt: null, arrivedAt: null },
        since,
      ),
    ).toEqual([]);
  });
});

/**
 * O TELEFONE DO ENTREGADOR, que o parceiro exige com 9 a 13 digitos.
 *
 * Ate 29/08/2026 o reporte montava `workerPhone: null` e mandava assim mesmo;
 * `assignDriverBody` derrubava o campo fora da faixa (correcao de 22/08) e o
 * corpo saia SEM o campo obrigatorio. O desfecho era um REJECTED no diario com
 * uma reclamacao de campo que ninguem lia — falha muda.
 */
describe('courierPhoneForPartner / assignReportBlockReason', () => {
  it('aceita a faixa do parceiro e devolve digitos puros', () => {
    expect(courierPhoneForPartner('+55 (11) 99999-0000')).toBe('5511999990000');
    expect(courierPhoneForPartner('11912345678')).toBe('11912345678');
  });

  it('recusa fora da faixa de 9 a 13 digitos', () => {
    expect(courierPhoneForPartner('123')).toBeNull();
    expect(courierPhoneForPartner('12345678')).toBeNull();
    expect(courierPhoneForPartner('12345678901234')).toBeNull();
    expect(courierPhoneForPartner(null)).toBeNull();
  });

  it('telefone valido nao bloqueia o report', () => {
    expect(
      assignReportBlockReason({ name: 'Joana', phone: '11999990000' }),
    ).toBeNull();
  });

  it('motivo nomeia o entregador, o que ha no cadastro e o conserto', () => {
    const motivo = assignReportBlockReason({ name: 'Joana', phone: null });
    expect(motivo).toContain('Joana');
    expect(motivo).toContain('vazio no cadastro');
    expect(motivo).toContain('9 a 13 digitos');
    expect(motivo).toContain('Cadastre o telefone');
    // O caminho de reemissao esta escrito: sem ele o operador conserta o
    // cadastro e nunca entende por que o report nao saiu sozinho.
    expect(motivo).toContain('attemptEpoch');
  });

  it('motivo conta QUANTOS digitos vieram quando o cadastro tem lixo', () => {
    const motivo = assignReportBlockReason({ name: null, phone: '123' });
    expect(motivo).toContain('3 digito(s)');
    expect(motivo).toContain('sem nome no cadastro');
  });
});

type AnyRecord = Record<string, any>;

/**
 * A LINHA que o diario recebe. Tipada de proposito, e nao lida como `any`
 * campo a campo: e ela que carrega a diferenca entre um comando que vai sair e
 * um comando que nasceu terminal, e um erro de nome de campo aqui (`status` vs
 * `state`) produziria um `undefined` que passa em qualquer `expect`.
 */
type JournalCreate = {
  tenantId: string;
  branchId: string;
  type: ProviderCommandType;
  idempotencyKey: string;
  requestedBy: string;
  payload?: Record<string, unknown>;
  status?: ProviderCommandStatus;
  abandonReason?: string;
};

/** A linha criada por um upsert do harness, sem `any` no caminho. */
function created(upsert: AnyRecord): JournalCreate {
  return upsert.create as JournalCreate;
}

function buildHarness(rows: AnyRecord[], existingCommand = false) {
  const upserts: AnyRecord[] = [];
  const prisma: AnyRecord = {
    $queryRaw: jest.fn(async () => rows),
    providerCommandJournal: {
      findUnique: jest.fn(async () =>
        existingCommand ? { id: 'cmd-existente' } : null,
      ),
      upsert: jest.fn(async (args: AnyRecord) => {
        upserts.push(args);
        return args.create;
      }),
    },
  };
  const service = new ChannelLogisticsReporterService(prisma as any);
  return { service, prisma, upserts };
}

const NOW = new Date('2026-07-31T12:10:00Z');

function deliveryRow(overrides: AnyRecord = {}): AnyRecord {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    assignedAt: new Date('2026-07-31T12:05:00Z'),
    dispatchedAt: null,
    arrivedAt: null,
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'pedido-1',
    courierName: 'Joana',
    courierPhone: '+55 11 99999-0000',
    courierVehicle: 'BIKE',
    ...overrides,
  };
}

describe('ChannelLogisticsReporterService', () => {
  it('varre tambem deliveredBy NULL — a mesma regra de entrega propria do aceite', async () => {
    // O aceite cria a rota quando `deliveredBy` esta AUSENTE (payload nem
    // sempre traz o campo) e o sync so grava o campo quando ele vem. Filtrar
    // apenas 'MERCHANT' deixaria essas entregas invisiveis ao reporte: o
    // cliente veria "preparando" ate a conclusao — a cegueira que este job
    // existe para curar.
    const h = buildHarness([]);
    await h.service.reportRecentTransitions(NOW);
    const query = h.prisma.$queryRaw.mock.calls[0][0];
    const sqlText = Array.isArray(query?.strings)
      ? query.strings.join(' ')
      : String(query?.sql ?? query);
    expect(sqlText).toContain(
      `(link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)`,
    );
  });

  it('enfileira REPORT_DRIVER_ASSIGNED com o motoboy LOCAL no payload', async () => {
    const h = buildHarness([deliveryRow()]);
    const result = await h.service.reportRecentTransitions(NOW);
    // Dois degraus saem do MESMO assignedAt: quem assumiu e onde ele esta.
    expect(result).toEqual({ scanned: 1, enqueued: 2, skipped: 0 });
    expect(h.upserts).toHaveLength(2);
    const create = created(h.upserts[0]);
    expect(create.type).toBe(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.requestedBy).toBe('logistica-reversa');
    expect(create.payload).toEqual({
      workerName: 'Joana',
      // Digitos puros ja aqui: o corpo que sai do diario e o corpo que o
      // parceiro aceita, sem depender de o adapter salvar a mascara.
      workerPhone: '5511999990000',
      workerVehicleType: 'BICYCLE',
    });
    // Reaberto nunca: o update do upsert e vazio por contrato do diario.
    expect(h.upserts[0].update).toEqual({});
  });

  it('o degrau da ORIGEM sai logo depois do assign, sem payload e sem chave repetida', async () => {
    const h = buildHarness([deliveryRow()]);
    await h.service.reportRecentTransitions(NOW);
    expect(h.upserts.map((u) => created(u).type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ]);
    expect(created(h.upserts[1]).payload).toBeUndefined();
    // O TIPO entra na chave: dois degraus do mesmo instante nao se engolem.
    expect(created(h.upserts[0]).idempotencyKey).not.toBe(
      created(h.upserts[1]).idempotencyKey,
    );
  });

  it('uma linha com duas transicoes recentes gera os comandos da escada', async () => {
    const h = buildHarness([
      deliveryRow({
        dispatchedAt: new Date('2026-07-31T12:07:00Z'),
      }),
    ]);
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result.enqueued).toBe(3);
    expect(h.upserts.map((u) => created(u).type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    // Transicoes distintas derivam chaves distintas — sem isso a segunda
    // engoliria a primeira no diario.
    expect(new Set(h.upserts.map((u) => created(u).idempotencyKey)).size).toBe(
      3,
    );
  });

  it('comando ja no diario nao e reenfileirado (varredura idempotente)', async () => {
    const h = buildHarness([deliveryRow()], true);
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0, skipped: 0 });
    expect(h.upserts).toHaveLength(0);
  });

  it('entregador sem telefone: o assign NASCE ABANDONED com motivo legivel', async () => {
    // O caso que era mudo. Antes: payload com `workerPhone: null`, o adapter
    // derrubava o campo, o parceiro recusava por campo obrigatorio e o REJECTED
    // ficava no diario sem ninguem saber que a causa era o CADASTRO.
    const h = buildHarness([
      deliveryRow({
        courierName: 'Joana',
        courierPhone: null,
        courierVehicle: null,
      }),
    ]);
    const result = await h.service.reportRecentTransitions(NOW);

    const assign = created(h.upserts[0]);
    expect(assign.type).toBe(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    expect(assign.status).toBe(ProviderCommandStatus.ABANDONED);
    expect(assign.abandonReason).toContain('Joana');
    expect(assign.abandonReason).toContain('Cadastre o telefone');
    // Sem payload: nada de `workerPhone: null` viajando para o parceiro.
    expect(assign.payload).toBeUndefined();
    // Contado como PULADO, nao como enfileirado: "0 enfileirados" tem duas
    // causas opostas e o numero e o que separa as duas.
    expect(result).toEqual({ scanned: 1, enqueued: 1, skipped: 1 });
  });

  it('a falta do telefone NAO cala os outros degraus da escada', async () => {
    // Calar "saiu para entrega" e "chegou" por causa do cadastro deixaria o
    // cliente sem rastreio nenhum — o telefone so e exigido no assignDriver.
    const h = buildHarness([
      deliveryRow({
        courierPhone: '123',
        dispatchedAt: new Date('2026-07-31T12:07:00Z'),
        arrivedAt: new Date('2026-07-31T12:09:00Z'),
      }),
    ]);
    const result = await h.service.reportRecentTransitions(NOW);
    const porTipo = new Map(
      h.upserts.map((u) => [created(u).type, created(u).status]),
    );
    expect(porTipo.get(ProviderCommandType.REPORT_DRIVER_ASSIGNED)).toBe(
      ProviderCommandStatus.ABANDONED,
    );
    for (const type of [
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]) {
      expect(porTipo.has(type)).toBe(true);
      expect(porTipo.get(type)).toBeUndefined();
    }
    expect(result).toEqual({ scanned: 1, enqueued: 3, skipped: 1 });
  });

  it('so REPORT_DISPATCHED/ARRIVED nao carregam payload', async () => {
    const h = buildHarness([
      deliveryRow({
        assignedAt: new Date(NOW.getTime() - REPORT_WINDOW_MS - 1_000),
        arrivedAt: new Date('2026-07-31T12:09:00Z'),
      }),
    ]);
    await h.service.reportRecentTransitions(NOW);
    expect(h.upserts).toHaveLength(1);
    expect(created(h.upserts[0]).type).toBe(
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    );
    expect(created(h.upserts[0]).payload).toBeUndefined();
  });
});

/**
 * O CABECALHO do servico e documentacao operacional: e o primeiro lugar que
 * alguem le ao investigar por que o cliente do iFood recebeu "entregador a
 * caminho" de uma entrega da frota propria.
 *
 * Ele afirmava que o caminho REST nao estava confirmado e que o adapter
 * respondia PERMANENT com um codigo IFOOD_LOGISTICS_PATH_UNCONFIRMED — um
 * estado inofensivo ("so registra a intencao") que o codigo ha muito deixou
 * de ter: o adapter faz POST real em /logistics/v1.0/orders/{id}/... com 202
 * provado por sonda, e o identificador nunca existiu em lugar nenhum do
 * repositorio. Quem lesse o cabecalho descartaria este servico como origem
 * do evento indevido — que e exatamente onde ele nasce.
 */
describe('cabecalho honesto do servico', () => {
  const source = readFileSync(
    join(__dirname, 'channel-logistics-reporter.service.ts'),
    'utf8',
  );

  it('nao promete um identificador que nao existe no repositorio', () => {
    expect(source).not.toContain('IFOOD_LOGISTICS_PATH_UNCONFIRMED');
  });

  it('diz que ESTE servico escreve no pedido do parceiro', () => {
    expect(source).toContain('ESTE SERVICO ESCREVE NO PEDIDO DO PARCEIRO');
    expect(source).toContain('/logistics/v1.0/orders/');
  });

  it('nomeia o degrau que a casa NAO reporta e para onde ir', () => {
    // Quem investigar "por que a homologacao do Logistics reprovou no
    // goingToOrigin" tem de achar a resposta aqui, na primeira leitura, e nao
    // descobrir por ausencia depois de ler a funcao inteira.
    expect(source).toContain('REPORT_GOING_TO_ORIGIN');
    expect(source).toContain('docs/homologacao-ifood.md');
  });
});
