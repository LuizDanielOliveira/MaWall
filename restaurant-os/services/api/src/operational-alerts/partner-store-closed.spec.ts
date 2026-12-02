import { ChannelMerchantService } from '../integrations/channel-merchant.service';
import { AlertsEngineService } from './alerts-engine.service';
import { PARTNER_STORE_CLOSED } from './alert.constants';
import { OperationalAlertsService } from './operational-alerts.service';
import {
  PARTNER_STORE_OPEN_GRACE_MS,
  partnerStoreReader,
  registerPartnerStoreReader,
  unregisterPartnerStoreReader,
  type PartnerStoreReader,
  type PartnerStoreReading,
  type PartnerStoreWatchScope,
} from './partner-store-watch';

/**
 * "iFood da Dom Vitorio fechou" (app do dono, S2).
 *
 * O motor roda com o servico de alertas DE VERDADE (`createOrUpdate` e
 * `resolveStale`) sobre uma tabela em memoria: a anti-duplicata, o fechamento
 * e o metadado sao os do codigo de producao, nao um dublê que devolve o que o
 * teste espera. So a cerca da filial (transacao com trava) e trocada por uma
 * chamada direta, e o leitor do parceiro e o registro de processo de verdade
 * com uma funcao de teste dentro.
 *
 * Relogio fixo: sexta-feira 20/11/2026 em Sao Paulo, com a filial aberta das
 * 11:00 as 23:00 na sexta. A leitura falsa do parceiro sai, por padrao, no
 * instante do proprio ciclo (`fetchedAt`), entao dois ciclos sao duas
 * leituras distintas.
 */

type Row = Record<string, unknown>;

/** Um instante de sexta 20/11/2026 no relogio de Sao Paulo. */
const sp = (time: string) => new Date(`2026-11-20T${time}-03:00`);
const NOON = sp('12:00:00');
/** Sabado 02:00 em Sao Paulo: fora do horario. */
const NIGHT = new Date('2026-11-21T05:00:00.000Z');
const MINUTE = 60_000;
const later = (at: Date, minutes: number) =>
  new Date(at.getTime() + minutes * MINUTE);
const ctx = { tenantId: 'tenant-1', branchId: 'branch-1' };

const DOM = { id: 'brand-dom', name: 'Dom Vitório', isActive: true };
const SABOR = { id: 'brand-sabor', name: 'Sabor que Vicia', isActive: true };

type Connection = {
  id: string;
  publicId: string;
  provider: string;
  brandId: string | null;
  status: string;
};

const DOM_IFOOD: Connection = {
  id: 'conn-dom-if',
  publicId: 'pub-dom-if',
  provider: 'ifood',
  brandId: DOM.id,
  status: 'ACTIVE',
};

/** O instante do ciclo em curso: a leitura falsa "sai do parceiro" nele. */
let cycleNow = NOON;

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date)
    ) {
      const filter = expected as { in?: unknown[]; notIn?: unknown[] };
      if (filter.in && !filter.in.includes(actual)) return false;
      if (filter.notIn && filter.notIn.includes(actual)) return false;
      return true;
    }
    return actual === expected;
  });
}

function build(
  options: {
    connections?: Connection[];
    brands?: Array<typeof DOM & { publicPausedUntil?: Date | null }>;
    management?: boolean;
    settings?: { publicStorePausedUntil?: Date | null };
  } = {},
) {
  const alerts: Row[] = [];
  let sequence = 0;
  const connections = options.connections ?? [DOM_IFOOD];
  const brands = options.brands ?? [DOM, SABOR];
  const db = {
    integrationConnection: {
      // Filtra de verdade pelo `where` do motor (escopo e status da conexao).
      findMany: jest.fn((args: { where: Row }) =>
        Promise.resolve(
          connections.filter((row) =>
            matches(
              { ...row, tenantId: ctx.tenantId, branchId: ctx.branchId },
              args.where,
            ),
          ),
        ),
      ),
    },
    brand: {
      findMany: jest.fn(() => Promise.resolve(brands)),
      findFirst: jest.fn((args: { where: { id: string } }) =>
        Promise.resolve(
          brands.find((brand) => brand.id === args.where.id) ?? null,
        ),
      ),
    },
    branch: {
      findUnique: jest.fn(() =>
        Promise.resolve({ timezone: 'America/Sao_Paulo' }),
      ),
    },
    branchSettings: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          publicStorePausedUntil:
            options.settings?.publicStorePausedUntil ?? null,
          mainStorePausedUntil: null,
        }),
      ),
    },
    branchOpeningHours: {
      findMany: jest.fn(() =>
        Promise.resolve([{ weekday: 5, opensAt: '11:00', closesAt: '23:00' }]),
      ),
    },
    branchOpeningException: { findMany: jest.fn(() => Promise.resolve([])) },
    shift: { count: jest.fn(() => Promise.resolve(0)) },
    operationalAlert: {
      findFirst: jest.fn((args: { where: Row }) =>
        Promise.resolve(alerts.find((row) => matches(row, args.where)) ?? null),
      ),
      findMany: jest.fn((args: { where: Row }) =>
        Promise.resolve(alerts.filter((row) => matches(row, args.where))),
      ),
      create: jest.fn((args: { data: Row }) => {
        sequence += 1;
        const row = { id: `alert-${sequence}`, ...args.data };
        alerts.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn((args: { where: { id: string }; data: Row }) => {
        const row = alerts.find((item) => item.id === args.where.id)!;
        Object.assign(row, args.data);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn((args: { where: Row; data: Row }) => {
        const hit = alerts.filter((row) => matches(row, args.where));
        hit.forEach((row) => Object.assign(row, args.data));
        return Promise.resolve({ count: hit.length });
      }),
    },
  };
  const delivery = { entregar: jest.fn(() => Promise.resolve({})) };
  const alertsService = new OperationalAlertsService(
    db as never,
    {} as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
    delivery as never,
  );
  const config: Record<string, string> = {
    IFOOD_MANAGEMENT_ENABLED: options.management === false ? 'false' : 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  };
  const engine = new AlertsEngineService(
    {
      get: jest.fn((key: string, fallback: unknown) => config[key] ?? fallback),
    } as never,
    db as never,
    {} as never,
    alertsService,
    {} as never,
    {} as never,
  );
  // A cerca da filial (transacao + trava + lease) e infraestrutura provada nos
  // specs do motor; aqui o efeito roda direto sobre a tabela em memoria.
  jest
    .spyOn(
      engine as unknown as {
        withBranchScanEffect: (
          claim: unknown,
          op: (tx: unknown) => Promise<unknown>,
        ) => Promise<unknown>;
      },
      'withBranchScanEffect',
    )
    .mockImplementation((_claim, op) => op(db));
  const cycle = (now: Date = NOON) => {
    cycleNow = now;
    return (
      (
        engine as unknown as {
          checkPartnerStoreClosed: (
            ctx: unknown,
            now: Date,
            claim: unknown,
          ) => Promise<void>;
        }
      )
        // A cerca carrega o escopo da filial: e dela que o fechamento le tenant e filial.
        .checkPartnerStoreClosed(ctx, now, { ...ctx })
    );
  };
  /** Dois ciclos seguidos, um minuto entre eles: duas leituras distintas. */
  const confirm = async (now: Date = NOON) => {
    await cycle(now);
    await cycle(later(now, 1));
  };
  const open = () =>
    alerts.filter(
      (row) => row.type === PARTNER_STORE_CLOSED && row.status !== 'RESOLVED',
    );
  return { cycle, confirm, alerts, open, db, delivery };
}

/** O parceiro, visto pelo vigia: uma resposta por `publicId`. */
function partner(states: Record<string, Partial<PartnerStoreReading>>) {
  const asked: PartnerStoreWatchScope[] = [];
  const reader: PartnerStoreReader = (scope) => {
    asked.push(scope);
    return Promise.resolve(
      scope.publicIds.map((publicId) => ({
        connectionPublicId: publicId,
        provider: 'ifood',
        brandId: null,
        state: 'OPEN' as const,
        reason: null,
        pausedUntil: null,
        pausedByUs: false,
        fetchedAt: cycleNow.getTime(),
        closedByPartnerHours: false,
        ...states[publicId],
      })),
    );
  };
  registerPartnerStoreReader(reader);
  return { reader, asked, states };
}

// Nenhum teste deixa leitor registrado para o vizinho.
afterEach(() => {
  const registered = partnerStoreReader();
  if (registered) unregisterPartnerStoreReader(registered);
  cycleNow = NOON;
});

describe('alerta de loja do parceiro fechada no horario de abrir', () => {
  it('fechada dentro do horario em duas leituras: abre CRITICAL com a marca no titulo, o motivo do parceiro e a conexao como entidade', async () => {
    const h = build();
    partner({
      'pub-dom-if': { state: 'CLOSED', reason: 'Fora da área de entrega' },
    });
    await h.confirm();

    expect(h.open()).toHaveLength(1);
    const alert = h.open()[0];
    expect(alert.severity).toBe('CRITICAL');
    expect(alert.title).toBe('iFood da Dom Vitório fechou');
    expect(alert.message).toContain(
      'Motivo informado: Fora da área de entrega.',
    );
    expect(alert.entity).toBe('IntegrationConnection');
    expect(alert.entityId).toBe('conn-dom-if');
    expect(alert.metadata).toEqual({
      module: 'SYSTEM',
      brandId: 'brand-dom',
      provider: 'ifood',
      publicId: 'pub-dom-if',
      state: 'CLOSED',
      reason: 'Fora da área de entrega',
      pausedUntil: null,
    });
    // Entra no caminho do push de todo alerta CRITICAL do motor.
    expect(h.delivery.entregar).toHaveBeenCalledWith(
      expect.objectContaining({
        id: alert.id,
        severity: 'CRITICAL',
        title: 'iFood da Dom Vitório fechou',
      }),
    );
  });

  it('fora do horario nao abre nem pergunta ao parceiro, e o alerta aberto de dia fecha a noite (defeito 1a)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm(NIGHT);
    expect(h.alerts).toHaveLength(0);
    // Fora do horario nao sai chamada nenhuma ao parceiro.
    expect(p.asked).toHaveLength(0);

    await h.confirm(NOON);
    expect(h.open()).toHaveLength(1);
    await h.cycle(NIGHT);
    expect(h.open()).toHaveLength(0);
    expect(h.alerts[0].status).toBe('RESOLVED');
  });

  it('na hora de abrir, a leitura CLOSED de antes da abertura ainda no cache nao abre aviso; nem a da carencia (defeito 1a/1b)', async () => {
    const h = build();
    // A leitura das 10:56 (certa: fora do horario) que o cache do vigia ainda
    // devolveria nos minutos seguintes.
    const p = partner({
      'pub-dom-if': { state: 'CLOSED', fetchedAt: sp('10:56:00').getTime() },
    });

    // 11:00:30 e 11:09:00: dentro da carencia, o parceiro nem e perguntado.
    await h.cycle(sp('11:00:30'));
    await h.cycle(sp('11:09:00'));
    expect(p.asked).toHaveLength(0);
    expect(h.alerts).toHaveLength(0);

    // 11:10:30 e 11:11:30: perguntado, mas a leitura e de 10:56, antes do fim
    // da carencia — "nao sei ainda", e nao vira aviso por mais ciclos que passem.
    await h.cycle(sp('11:10:30'));
    await h.cycle(sp('11:11:30'));
    expect(p.asked).toHaveLength(2);
    expect(h.alerts).toHaveLength(0);
    // Mas a loja fica em suspeita: o vigia e pedido para reler ja no ciclo seguinte.
    expect(p.asked[1].recheckPublicIds).toEqual(['pub-dom-if']);

    // Uma leitura de 11:09 (ainda dentro da carencia) tambem nao conta.
    p.states['pub-dom-if'] = {
      state: 'CLOSED',
      fetchedAt: sp('11:09:00').getTime(),
    };
    await h.cycle(sp('11:12:30'));
    await h.cycle(sp('11:13:30'));
    expect(h.alerts).toHaveLength(0);

    // Leituras novas, de depois da carencia: a primeira poe em suspeita, a
    // segunda (outro instante no parceiro) confirma.
    p.states['pub-dom-if'] = { state: 'CLOSED' };
    await h.cycle(sp('11:14:30'));
    expect(h.alerts).toHaveLength(0);
    await h.cycle(sp('11:15:30'));
    expect(h.open()).toHaveLength(1);
  });

  it('a carencia vale da abertura do horario: aberta ha 9 min nao e cobrada, ha 10 e (defeito 1a)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle(
      new Date(sp('11:00:00').getTime() + PARTNER_STORE_OPEN_GRACE_MS - 1),
    );
    expect(p.asked).toHaveLength(0);
    await h.cycle(
      new Date(sp('11:00:00').getTime() + PARTNER_STORE_OPEN_GRACE_MS),
    );
    expect(p.asked).toHaveLength(1);
  });

  it('uma leitura fechada so poe em suspeita: sem aviso, e o vigia e pedido para reler no ciclo seguinte (defeito 1c)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle(NOON);
    expect(h.alerts).toHaveLength(0);
    expect(h.delivery.entregar).not.toHaveBeenCalled();
    expect(p.asked[0].recheckPublicIds).toEqual([]);

    await h.cycle(later(NOON, 1));
    expect(p.asked[1].recheckPublicIds).toEqual(['pub-dom-if']);
    expect(h.open()).toHaveLength(1);

    // Com o aviso aberto, a loja nao esta mais em suspeita: volta aos 5 min.
    await h.cycle(later(NOON, 2));
    expect(p.asked[2].recheckPublicIds).toEqual([]);
    expect(h.open()).toHaveLength(1);
  });

  it('a MESMA leitura do parceiro em dois ciclos (o cache devolveu a mesma) nao confirma (defeito 1c)', async () => {
    const h = build();
    const p = partner({
      'pub-dom-if': { state: 'CLOSED', fetchedAt: NOON.getTime() },
    });
    await h.cycle(NOON);
    await h.cycle(later(NOON, 1));
    await h.cycle(later(NOON, 2));
    expect(h.alerts).toHaveLength(0);

    p.states['pub-dom-if'] = {
      state: 'CLOSED',
      fetchedAt: later(NOON, 3).getTime(),
    };
    await h.cycle(later(NOON, 3));
    expect(h.open()).toHaveLength(1);
  });

  it('fechada, aberta, fechada: a aberta no meio zera a suspeita e a fechada seguinte nao confirma sozinha (defeito 1c)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle(NOON);
    p.states['pub-dom-if'] = { state: 'OPEN' };
    await h.cycle(later(NOON, 1));
    p.states['pub-dom-if'] = { state: 'CLOSED' };
    await h.cycle(later(NOON, 2));
    expect(h.alerts).toHaveLength(0);
    await h.cycle(later(NOON, 3));
    expect(h.open()).toHaveLength(1);
  });

  it('aviso ja aberto continua aberto com uma leitura fechada so, inclusive de outro tipo (pausa de fora)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);
    p.states['pub-dom-if'] = { state: 'PAUSED', pausedByUs: false };
    await h.cycle(later(NOON, 2));
    expect(h.open()).toHaveLength(1);
    expect(h.open()[0].title).toBe('iFood da Dom Vitório está em pausa');
    expect(h.db.operationalAlert.create).toHaveBeenCalledTimes(1);
  });

  it('fechada SO pelo horario do proprio parceiro nao abre, e o aviso aberto fecha (defeito 2)', async () => {
    const h = build();
    const p = partner({
      'pub-dom-if': { state: 'CLOSED', closedByPartnerHours: true },
    });
    await h.confirm();
    await h.cycle(later(NOON, 2));
    expect(h.alerts).toHaveLength(0);

    p.states['pub-dom-if'] = { state: 'CLOSED' };
    await h.confirm(later(NOON, 3));
    expect(h.open()).toHaveLength(1);
    p.states['pub-dom-if'] = { state: 'CLOSED', closedByPartnerHours: true };
    await h.cycle(later(NOON, 5));
    expect(h.open()).toHaveLength(0);
  });

  it('pausada pelo MaWall nao abre (pausa do dono nao e problema)', async () => {
    const h = build();
    partner({
      'pub-dom-if': {
        state: 'PAUSED',
        pausedByUs: true,
        reason: 'Pausa pelo MaWall',
        pausedUntil: '2026-11-20T16:00:00.000Z',
      },
    });
    await h.confirm();
    expect(h.alerts).toHaveLength(0);
  });

  it('pausa nossa da marca na loja (ou marca desligada) tira a obrigacao de estar aberta: CLOSED no parceiro nao abre nem e perguntado', async () => {
    const paused = build({
      brands: [
        { ...DOM, publicPausedUntil: new Date('2026-11-20T16:00:00.000Z') },
      ],
    });
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await paused.confirm();
    expect(paused.alerts).toHaveLength(0);

    const off = build({ brands: [{ ...DOM, isActive: false }] });
    await off.confirm();
    expect(off.alerts).toHaveLength(0);

    const branch = build({
      settings: {
        publicStorePausedUntil: new Date('2026-11-20T16:00:00.000Z'),
      },
    });
    await branch.confirm();
    expect(branch.alerts).toHaveLength(0);
    expect(p.asked).toHaveLength(0);
  });

  it('pausada por fora (app do parceiro) abre CRITICAL com "esta em pausa" e a hora local do fim', async () => {
    const h = build();
    partner({
      'pub-dom-if': {
        state: 'PAUSED',
        pausedByUs: false,
        reason: 'Falta de entregador',
        pausedUntil: '2026-11-20T16:30:00.000Z',
      },
    });
    await h.confirm();
    const alert = h.open()[0];
    expect(alert.severity).toBe('CRITICAL');
    expect(alert.title).toBe('iFood da Dom Vitório está em pausa');
    expect(alert.message).toContain('pausada fora do MaWall até 13:30');
    expect(alert.message).toContain('Motivo informado: Falta de entregador.');
    expect((alert.metadata as Row).state).toBe('PAUSED');
    expect((alert.metadata as Row).pausedUntil).toBe(
      '2026-11-20T16:30:00.000Z',
    );
  });

  it('UNKNOWN dentro do horario nao abre e nao fecha o alerta ja aberto (nao saber nao e reabrir)', async () => {
    const h = build();
    const p = partner({
      'pub-dom-if': { state: 'UNKNOWN', reason: 'IFOOD_FORBIDDEN' },
    });
    await h.cycle(NOON);
    expect(h.alerts).toHaveLength(0);

    p.states['pub-dom-if'] = { state: 'CLOSED' };
    await h.confirm(later(NOON, 1));
    expect(h.open()).toHaveLength(1);

    p.states['pub-dom-if'] = { state: 'UNKNOWN', reason: 'WATCH_BACKOFF' };
    await h.cycle(later(NOON, 3));
    expect(h.open()).toHaveLength(1);
    expect(h.open()[0].status).toBe('OPEN');
  });

  it('UNKNOWN para sempre (grant revogado) nao prende o aviso fora do horario: a noite ele fecha (defeito 6)', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);

    p.states['pub-dom-if'] = { state: 'UNKNOWN', reason: 'IFOOD_AUTH_FAILED' };
    await h.cycle(later(NOON, 2));
    expect(h.open()).toHaveLength(1);
    await h.cycle(NIGHT);
    expect(h.open()).toHaveLength(0);
  });

  it('reaberta: o alerta fecha no ciclo seguinte', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);

    p.states['pub-dom-if'] = { state: 'OPEN' };
    await h.cycle(later(NOON, 2));
    expect(h.open()).toHaveLength(0);
    expect(h.alerts[0]).toEqual(
      expect.objectContaining({ status: 'RESOLVED', autoResolved: true }),
    );
  });

  it('duas lojas da mesma marca viram dois alertas distintos, cada um na sua conexao', async () => {
    const h = build({
      connections: [
        DOM_IFOOD,
        {
          ...DOM_IFOOD,
          id: 'conn-dom-99',
          publicId: 'pub-dom-99',
          provider: 'ninetynine-food',
        },
      ],
    });
    partner({
      'pub-dom-if': { state: 'CLOSED' },
      'pub-dom-99': { state: 'CLOSED', provider: 'ninetynine-food' },
    });
    await h.confirm();
    expect(
      h
        .open()
        .map((row) => row.entityId)
        .sort(),
    ).toEqual(['conn-dom-99', 'conn-dom-if']);
    const ninety = h.open().find((row) => row.entityId === 'conn-dom-99')!;
    expect(ninety.title).toBe('99Food da Dom Vitório fechou');
    expect(ninety.message).toContain('A 99Food fechou a loja');
  });

  it('loja principal (sem marca) e "iFood fechou"', async () => {
    const h = build({
      connections: [
        { ...DOM_IFOOD, id: 'conn-main', publicId: 'pub-main', brandId: null },
      ],
    });
    partner({ 'pub-main': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()[0].title).toBe('iFood fechou');
  });

  it('sem leitor registrado no processo nada acontece: nem consulta, nem alerta, nem fechamento', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);

    unregisterPartnerStoreReader(partnerStoreReader()!);
    h.db.integrationConnection.findMany.mockClear();
    await h.cycle(NIGHT);
    expect(h.db.integrationConnection.findMany).not.toHaveBeenCalled();
    // A noite fecharia o alerta se a checagem rodasse; sem leitor ela nao roda.
    expect(h.open()).toHaveLength(1);
  });

  it('o mesmo estado em varios ciclos nao cria segundo alerta (um push por alerta, nao por ciclo)', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'CLOSED', reason: 'Loja fechada' } });
    await h.confirm();
    await h.cycle(later(NOON, 2));
    expect(h.db.operationalAlert.create).toHaveBeenCalledTimes(1);
    expect(h.alerts).toHaveLength(1);
    expect(h.db.operationalAlert.update).not.toHaveBeenCalled();
    // A entrega e chamada pelo motor a cada ciclo, sempre com o MESMO alerta:
    // o carimbo por (alerta, usuario, gravidade) da entrega impede o 2o push.
    const ids = h.delivery.entregar.mock.calls.map(
      (call) => (call as unknown as [{ id: string }])[0].id,
    );
    expect(new Set(ids)).toEqual(new Set(['alert-1']));
  });

  it('conexao pausada ou desconectada no MaWall fica de fora, e nem e perguntada ao parceiro', async () => {
    const h = build({
      connections: [
        { ...DOM_IFOOD, status: 'PAUSED' },
        {
          ...DOM_IFOOD,
          id: 'conn-old',
          publicId: 'pub-old',
          status: 'DISCONNECTED',
        },
      ],
    });
    const p = partner({
      'pub-dom-if': { state: 'CLOSED' },
      'pub-old': { state: 'CLOSED' },
    });
    await h.confirm();
    expect(h.alerts).toHaveLength(0);
    expect(p.asked).toHaveLength(0);
  });

  it('conexao que deixa de estar viva tem o alerta fechado', async () => {
    const connections = [{ ...DOM_IFOOD }];
    const h = build({ connections });
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);
    connections[0].status = 'DISCONNECTED';
    await h.cycle(later(NOON, 2));
    expect(h.open()).toHaveLength(0);
  });

  it('gestao da loja desligada no release: o parceiro nao e perguntado e o aberto fecha', async () => {
    const on = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await on.confirm();
    expect(on.open()).toHaveLength(1);

    const off = build({ management: false });
    off.alerts.push({ ...on.alerts[0] });
    p.asked.length = 0;
    await off.cycle();
    expect(p.asked).toHaveLength(0);
    expect(off.open()).toHaveLength(0);
  });

  it('o leitor que lanca nao fecha o aviso de quem esta no horario', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.confirm();
    expect(h.open()).toHaveLength(1);
    unregisterPartnerStoreReader(p.reader);
    registerPartnerStoreReader(() => Promise.reject(new Error('quebrou')));
    await h.cycle(later(NOON, 2));
    expect(h.open()).toHaveLength(1);
  });
});

describe('vigia de verdade (ChannelMerchantService) com a loja fechada entre leituras', () => {
  it('5 ciclos de 60 s com a loja fechada: o aviso abre no 2o ciclo (2 leituras distintas) e segue aberto; 2 chamadas de status e 2 de pausas', async () => {
    let clock = NOON.getTime();
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.resolve([
          {
            operation: 'DELIVERY',
            state: 'CLOSED',
            available: false,
            validations: [
              { id: 'is-connected', state: 'ERROR', message: 'Loja fechada' },
            ],
          },
        ]),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const merchant = new ChannelMerchantService(
      {
        assertManagementScope: jest.fn(),
        findScoped: jest.fn(() => Promise.resolve(DOM_IFOOD)),
        context: jest.fn(() => ({})),
      } as never,
      { get: jest.fn(() => adapter) } as never,
      {
        create: jest.fn(),
        findMany: jest.fn(() => Promise.resolve([])),
      } as never,
      { assert: jest.fn() } as never,
    );
    merchant.onModuleInit();
    const h = build();
    const openByCycle: number[] = [];
    try {
      for (let cycle = 0; cycle < 5; cycle += 1) {
        await h.cycle(new Date(clock));
        openByCycle.push(h.open().length);
        clock += 60_000;
      }
    } finally {
      merchant.onModuleDestroy();
      jest.restoreAllMocks();
    }
    expect(openByCycle).toEqual([0, 1, 1, 1, 1]);
    expect(h.db.operationalAlert.create).toHaveBeenCalledTimes(1);
    expect(h.open()[0].status).toBe('OPEN');
    expect(h.open()[0].message).toContain('Motivo informado: Loja fechada.');
    // A 1a leitura e a releitura da suspeita; depois, o aviso aberto volta a
    // cadencia de 5 min e os 3 ciclos seguintes reaproveitam a leitura.
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(2);
  });

  it('fechada so pelo horario do iFood (opening-hours): nenhum aviso o dia inteiro (defeito 2, ponta a ponta)', async () => {
    let clock = NOON.getTime();
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.resolve([
          {
            operation: 'DELIVERY',
            state: 'CLOSED',
            available: false,
            validations: [
              { id: 'is-connected', state: 'OK', message: 'Loja conectada' },
              {
                id: 'opening-hours',
                state: 'CLOSED',
                message: 'Fora do horário de funcionamento',
              },
            ],
          },
        ]),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const merchant = new ChannelMerchantService(
      {
        assertManagementScope: jest.fn(),
        findScoped: jest.fn(() => Promise.resolve(DOM_IFOOD)),
        context: jest.fn(() => ({})),
      } as never,
      { get: jest.fn(() => adapter) } as never,
      {
        create: jest.fn(),
        findMany: jest.fn(() => Promise.resolve([])),
      } as never,
      { assert: jest.fn() } as never,
    );
    merchant.onModuleInit();
    const h = build();
    try {
      for (let cycle = 0; cycle < 10; cycle += 1) {
        await h.cycle(new Date(clock));
        clock += 60_000;
      }
    } finally {
      merchant.onModuleDestroy();
      jest.restoreAllMocks();
    }
    expect(h.alerts).toHaveLength(0);
  });
});
