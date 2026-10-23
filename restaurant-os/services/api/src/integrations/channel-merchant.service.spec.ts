import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { IntegrationAdapterError } from './contracts/integration-adapter';
import type { IntegrationKillSwitchService } from './integration-kill-switch.service';
import {
  assertWeekConsistent,
  ChannelMerchantService,
  STATUS_REFRESH_MIN_INTERVAL_MS,
} from './channel-merchant.service';

type AnyRecord = Record<string, any>;

/**
 * Leitura do parceiro que responde na hora (29/08/2026).
 *
 * `jest.fn(async () => valor)` e o idioma antigo deste arquivo, mas `async`
 * sem `await` e divida no orcamento de lint do servico — e o que este helper
 * poupa nao e estilo: e a catraca de lint parar de subir a cada teste novo.
 */
const respondeCom = <T>(valor: T) => jest.fn(() => Promise.resolve(valor));

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const CONNECTION = {
  id: 'conn-1',
  publicId: 'public-1',
  provider: 'ifood',
  adapterVersion: 1,
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  secretRef: null,
  config: { merchantId: 'merchant-1' },
};

/** Shape que a sonda de 31/07 viu no GET /status da loja de teste. */
const RAW_STATUS = [
  {
    operation: 'delivery',
    salesChannel: 'ifood-app',
    state: 'OK',
    reopenable: { reopenable: false, identifier: '', type: '' },
    validations: [
      { id: 'is-connected', state: 'OK', message: 'Loja conectada' },
      { id: 'opening-hours', state: 'OK' },
    ],
  },
];

function buildHarness(
  adapter: AnyRecord | null = {},
  options: { killSwitchBlocked?: boolean } = {},
) {
  const audits: AnyRecord[] = [];
  const connections: AnyRecord = {
    assertManagementScope: jest.fn(),
    findScoped: jest.fn(async () => CONNECTION),
    context: jest.fn(() => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      secretRef: null,
      config: { merchantId: 'merchant-1' },
    })),
  };
  const registry: AnyRecord = {
    get: jest.fn(() => {
      // Registry sem o adapter (versao divergente etc.) lanca — o servico
      // degrada para "indisponivel".
      if (adapter === null) throw new Error('adapter indisponivel');
      return adapter;
    }),
  };
  const audit: AnyRecord = {
    create: jest.fn(async (input: AnyRecord) => {
      audits.push(input);
      return input;
    }),
  };
  // Kill switch do kernel: liberado por padrao; `killSwitchBlocked` simula a
  // conexao pausada / matriz em modo espelho com o MESMO 409 do servico real.
  const killSwitch: AnyRecord = {
    assert: jest.fn(async () => {
      if (options.killSwitchBlocked) {
        throw new ConflictException({
          code: 'INTEGRATION_EFFECT_BLOCKED',
          capability: 'COMMAND_PROVIDER',
          reason: 'kill_switch_connection_paused',
        });
      }
      return { allowed: true };
    }),
  };
  const service = new ChannelMerchantService(
    connections as any,
    registry as any,
    audit as any,
    killSwitch as unknown as IntegrationKillSwitchService,
  );
  return { service, connections, registry, audits, killSwitch };
}

describe('ChannelMerchantService', () => {
  it('rejects a provider outside the release scope before resolving its adapter', async () => {
    const h = buildHarness({});
    const connections = h.connections as {
      assertManagementScope: jest.Mock;
      context: jest.Mock;
    };
    const registry = h.registry as { get: jest.Mock };
    connections.assertManagementScope.mockImplementation(() => {
      throw new ForbiddenException('Gestao deste provider indisponivel');
    });
    await expect(h.service.status(USER, 'public-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(registry.get).not.toHaveBeenCalled();
    expect(connections.context).not.toHaveBeenCalled();
  });
  // Os testes de cache congelam o relogio; um `mockRestore` perdido numa
  // falha contaminaria os testes seguintes com um Date.now() de mentira.
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('status', () => {
    it('delega ao adapter e normaliza operacoes/validations', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });

      const result = await h.service.status(USER, 'public-1');

      // SUCESSO e a LISTA crua: a tela discrimina indisponibilidade por
      // `Array.isArray`, e um envelope `{operations}` a faria chamar `.map`
      // num objeto — a aba inteira da conexao cairia.
      expect(result).toEqual([
        {
          operation: 'delivery',
          salesChannel: 'ifood-app',
          state: 'OK',
          // `available` AUSENTE no payload nao vira `false`: vira `null`, que
          // a tela le como "o iFood nao informou". Afirmar "nao aceita
          // pedidos" por omissao inventaria uma loja fechada.
          available: null,
          reopenable: { reopenable: false, identifier: '', type: '' },
          validations: [
            { id: 'is-connected', state: 'OK', message: 'Loja conectada' },
            { id: 'opening-hours', state: 'OK', message: null },
          ],
        },
      ]);
    });

    /**
     * `available` — criterio LITERAL do checklist Merchant (29/08/2026):
     * "GET /merchants/{merchantId}/status com loja ABERTA -> state OK ou
     * WARNING com available:true" e "com loja FECHADA -> state CLOSED com
     * available:false". O adapter ja lia o campo; ate 29/08 o servico o
     * DESCARTAVA em `normalizeOperations`, entao a resposta da nossa rota nao
     * tinha como demonstrar o criterio nem a tela como mostrar "aceitando
     * pedido agora".
     */
    describe('available (checklist Merchant: a loja aceita pedido agora?)', () => {
      it('loja ABERTA: available:true atravessa ate a resposta da rota', async () => {
        const h = buildHarness({
          fetchMerchantStatus: respondeCom([
            {
              operation: 'DELIVERY',
              salesChannel: 'IFOOD',
              state: 'OK',
              available: true,
              validations: [{ id: 'is-connected', state: 'OK' }],
            },
          ]),
        });

        await expect(h.service.status(USER, 'public-1')).resolves.toEqual([
          expect.objectContaining({ operation: 'DELIVERY', available: true }),
        ]);
      });

      it('loja FECHADA: available:false atravessa junto do state CLOSED', async () => {
        const h = buildHarness({
          fetchMerchantStatus: respondeCom([
            {
              operation: 'DELIVERY',
              state: 'CLOSED',
              available: false,
              validations: [{ id: 'opening-hours', state: 'CLOSED' }],
            },
          ]),
        });

        await expect(h.service.status(USER, 'public-1')).resolves.toEqual([
          expect.objectContaining({ state: 'CLOSED', available: false }),
        ]);
      });

      it('cada OPERACAO carrega o seu: o iFood responde por operacao', async () => {
        const h = buildHarness({
          fetchMerchantStatus: respondeCom([
            { operation: 'DELIVERY', state: 'OK', available: true },
            { operation: 'TAKEOUT', state: 'CLOSED', available: false },
          ]),
        });

        const result = (await h.service.status(USER, 'public-1')) as Array<{
          operation: string;
          available: boolean | null;
        }>;

        expect(result.map((row) => [row.operation, row.available])).toEqual([
          ['DELIVERY', true],
          ['TAKEOUT', false],
        ]);
      });

      it.each([
        ['ausente', {}],
        ['null', { available: null }],
        ['string "false"', { available: 'false' }],
      ])(
        'AUSENCIA nao vira false (%s): fica null, e a tela diz "nao informado"',
        async (_caso, patch) => {
          const h = buildHarness({
            fetchMerchantStatus: respondeCom([
              { operation: 'DELIVERY', state: 'OK', ...patch },
            ]),
          });

          const result = (await h.service.status(USER, 'public-1')) as Array<{
            available: boolean | null;
          }>;

          expect(result[0].available).toBeNull();
          expect(result[0].available).not.toBe(false);
        },
      );
    });

    it('cacheia por 30s: a segunda chamada nao volta ao parceiro', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });

      await h.service.status(USER, 'public-1');
      await h.service.status(USER, 'public-1');

      // O parceiro poe is-connected numa janela de 30s; refetch mais rapido
      // so gastaria rate limit para ouvir a mesma resposta.
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(1);
    });

    it('adapter sem o metodo degrada para indisponivel tipado, nunca 500', async () => {
      const h = buildHarness({});
      await expect(h.service.status(USER, 'public-1')).resolves.toEqual({
        unavailable: true,
        reason: 'ADAPTER_UNSUPPORTED',
      });
    });

    it('erro do parceiro vira {unavailable, reason} com o codigo dele', async () => {
      const h = buildHarness({
        fetchMerchantStatus: jest.fn(async () => {
          throw Object.assign(new Error('boom'), { code: 'IFOOD_HTTP_503' });
        }),
      });
      await expect(h.service.status(USER, 'public-1')).resolves.toEqual({
        unavailable: true,
        reason: 'IFOOD_HTTP_503',
      });
    });

    it('registry sem adapter (versao divergente) tambem degrada', async () => {
      const h = buildHarness(null);
      await expect(h.service.status(USER, 'public-1')).resolves.toEqual({
        unavailable: true,
        reason: 'ADAPTER_UNSUPPORTED',
      });
    });

    it('o cache e por TENANT e por conexao: uma loja nunca le o status da outra', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });

      await h.service.status(USER, 'public-1');
      // Mesmo publicId, outro tenant: o cache em memoria e do processo
      // inteiro, e uma chave sem tenantId vazaria o estado da loja alheia.
      await h.service.status({ ...USER, tenantId: 'tenant-2' }, 'public-1');
      // Mesmo tenant, outra conexao (outra loja no iFood).
      h.connections.findScoped.mockResolvedValueOnce({
        ...CONNECTION,
        id: 'conn-2',
        publicId: 'public-2',
      });
      await h.service.status(USER, 'public-2');

      expect(fetchMerchantStatus).toHaveBeenCalledTimes(3);
    });

    it('falha do parceiro sai do cache em 5s: o "Tentar novamente" chega la', async () => {
      const fetchMerchantStatus = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('blip'), {
            code: 'IFOOD_MERCHANT_STATUS_FAILED',
          }),
        )
        .mockResolvedValue(RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(1_000_000);
      await expect(h.service.status(USER, 'public-1')).resolves.toEqual({
        unavailable: true,
        reason: 'IFOOD_MERCHANT_STATUS_FAILED',
      });

      // Dentro dos 5s o negativo ainda responde: um blip nao pode virar
      // rajada de requisicoes contra um parceiro que ja esta sofrendo.
      clock.mockReturnValue(1_003_000);
      await expect(h.service.status(USER, 'public-1')).resolves.toMatchObject({
        unavailable: true,
      });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(1);

      // Passados 5s a releitura chega ao parceiro e ve que o blip acabou —
      // com o TTL de 30s do positivo, o dono clicava tres vezes e recebia o
      // mesmo erro instantaneo por meio minuto, concluindo que caiu.
      clock.mockReturnValue(1_006_000);
      await expect(h.service.status(USER, 'public-1')).resolves.toEqual([
        expect.objectContaining({ operation: 'delivery', state: 'OK' }),
      ]);
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);
      clock.mockRestore();
    });

    it('refresh atravessa o cache POSITIVO, com piso de 30s entre forcadas', async () => {
      // A-15 (22/08/2026): o piso e 30s, a mesma janela em que o proprio
      // parceiro reavalia o status. O numero vem da constante exportada — o
      // spec prende o VALOR e o comportamento, nunca um numero copiado.
      expect(STATUS_REFRESH_MIN_INTERVAL_MS).toBe(30_000);
      const fetchMerchantStatus = jest.fn().mockResolvedValue(RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(2_000_000);
      await h.service.status(USER, 'public-1');
      // Cache em memoria e DO PROCESSO: sem esta porta, o GET logo depois de
      // pausar a loja podia cair em outra replica e responder "loja aberta"
      // de 20s atras. O piso conta desde a ultima FORCADA — 1s depois do GET
      // periodico a forcada tem que passar.
      clock.mockReturnValue(2_001_000);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);

      // Clique nervoso nao vira martelo no rate limit do parceiro: 6s depois
      // (o antigo piso de 5s ja teria passado) continua servindo do cache.
      clock.mockReturnValue(2_007_000);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);
      clock.mockReturnValue(2_030_500);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);

      // Passado o piso, a proxima forcada volta ao parceiro.
      clock.mockReturnValue(2_031_500);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(3);
    });

    it('logo depois de PAUSAR, a forcada passa mesmo dentro do piso de 30s', async () => {
      // A excecao do piso: a escrita apaga a entrada do cache, e sem entrada
      // nao ha `forcedAt` contra o qual medir — o operador ve a loja fechada
      // na hora, nao 30s depois.
      const fetchMerchantStatus = jest.fn().mockResolvedValue(RAW_STATUS);
      const h = buildHarness({
        fetchMerchantStatus,
        createInterruption: jest.fn().mockResolvedValue({ id: 'i-1' }),
      });
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(3_000_000);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(3_002_000);
      await h.service.createInterruption(USER, 'public-1', {
        description: 'Pausa de teste',
        minutes: 30,
      });
      clock.mockReturnValue(3_003_000);
      await h.service.status(USER, 'public-1', { refresh: true });
      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);
    });

    it('le a conexao escopada por tenant e filial', async () => {
      const h = buildHarness({ fetchMerchantStatus: jest.fn(async () => []) });
      await h.service.status(USER, 'public-1');
      expect(h.connections.findScoped).toHaveBeenCalledWith(
        'tenant-1',
        'branch-1',
        'public-1',
      );
    });

    it('usuario sem filial ativa nem chega ao parceiro', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness({ fetchMerchantStatus });
      await expect(
        h.service.status({ ...USER, branchId: null }, 'public-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMerchantStatus).not.toHaveBeenCalled();
      expect(h.connections.findScoped).not.toHaveBeenCalled();
    });
  });

  describe('merchantProfile (cadastro no iFood — checklist Merchant item 1)', () => {
    /** Shape da DOC PUBLICA, ja saneado pelo adapter (nao confirmado por sonda). */
    const RAW_DETAILS = {
      id: 'merchant-1',
      name: 'Loja Teste',
      corporateName: 'Loja Teste LTDA',
      description: null,
      type: 'RESTAURANT',
      status: 'AVAILABLE',
      operations: [
        { name: 'DELIVERY', salesChannels: ['IFOOD'] },
        { name: 'TAKEOUT', salesChannels: [] },
      ],
      address: {
        street: 'Rua das Flores',
        number: '123',
        complement: null,
        neighborhood: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01000-000',
        country: 'BR',
        latitude: -23.55,
        longitude: -46.63,
      },
    };
    const RAW_LIST = [
      {
        id: 'merchant-1',
        name: 'Loja Teste',
        corporateName: 'Loja Teste LTDA',
      },
      { id: 'merchant-2', name: null, corporateName: null },
    ];

    it('junta detalhe + lista (pagina 1, ate 50) e carimba fetchedAt', async () => {
      const fetchMerchantDetails = jest.fn(async () => RAW_DETAILS);
      const listMerchants = jest.fn(async () => RAW_LIST);
      const h = buildHarness({ fetchMerchantDetails, listMerchants });

      const result = await h.service.merchantProfile(USER, 'public-1');

      expect(result).toEqual({
        merchant: RAW_DETAILS,
        merchantReason: null,
        listedMerchants: RAW_LIST,
        listedMerchantsReason: null,
        listedPage: { page: 1, size: 50 },
        fetchedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      });
      expect(listMerchants).toHaveBeenCalledWith(expect.anything(), {
        page: 1,
        size: 50,
      });
      // Leitura pura: nenhuma linha de auditoria.
      expect(h.audits).toHaveLength(0);
    });

    it('preserva extras e disponibilidade dos canais recebidos do adapter', async () => {
      const h = buildHarness({
        fetchMerchantDetails: respondeCom({
          ...RAW_DETAILS,
          averageTicketCents: 8550,
          exclusive: false,
          createdAt: '2026-10-21T10:00:00Z',
          operations: [
            {
              name: 'DELIVERY',
              salesChannels: ['MARKETPLACE'],
              salesChannelAvailability: [
                { name: 'MARKETPLACE', enabled: false },
              ],
            },
          ],
        }),
        listMerchants: respondeCom(RAW_LIST),
      });
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toMatchObject({
        merchant: {
          averageTicketCents: 8550,
          exclusive: false,
          createdAt: '2026-10-21T10:00:00Z',
          operations: [
            {
              name: 'DELIVERY',
              salesChannels: ['MARKETPLACE'],
              salesChannelAvailability: [
                { name: 'MARKETPLACE', enabled: false },
              ],
            },
          ],
        },
      });
    });

    /**
     * Cenario LITERAL do checklist Merchant (29/08/2026): "GET
     * /merchants?page=1&size=10 -> maximo 10". Ate 29/08 o servico fixava
     * page=1/size=50 e nao havia como demonstrar o criterio: o parametro nao
     * existia na nossa rota.
     */
    describe('paginacao demonstravel (?page & ?size)', () => {
      const listaDe = (quantidade: number) =>
        Array.from({ length: quantidade }, (_, indice) => ({
          id: `merchant-${indice + 1}`,
          name: null,
          corporateName: null,
        }));

      it('size=10 vai ao parceiro E limita a resposta a 10', async () => {
        const listMerchants = respondeCom(listaDe(12));
        const h = buildHarness({
          fetchMerchantDetails: respondeCom(RAW_DETAILS),
          listMerchants,
        });

        const result = (await h.service.merchantProfile(USER, 'public-1', {
          size: 10,
        })) as AnyRecord;

        expect(listMerchants).toHaveBeenCalledWith(expect.anything(), {
          page: 1,
          size: 10,
        });
        // O teto e NOSSO tambem: parceiro que ignora o `size` e cortado aqui,
        // senao a tela mostraria 12 com "ate 10 por pagina" escrito ao lado.
        expect(result.listedMerchants).toHaveLength(10);
        expect(result.listedPage).toEqual({ page: 1, size: 10 });
      });

      it('page=2 e repassada e ecoada — o analista ve qual pagina leu', async () => {
        const listMerchants = respondeCom(listaDe(1));
        const h = buildHarness({
          fetchMerchantDetails: respondeCom(RAW_DETAILS),
          listMerchants,
        });

        const result = (await h.service.merchantProfile(USER, 'public-1', {
          page: 2,
          size: 10,
        })) as AnyRecord;

        expect(listMerchants).toHaveBeenCalledWith(expect.anything(), {
          page: 2,
          size: 10,
        });
        expect(result.listedPage).toEqual({ page: 2, size: 10 });
      });

      it('teto de 50 e piso de 1: pedido fora da faixa e CORRIGIDO, nunca obedecido', async () => {
        const listMerchants = respondeCom(listaDe(1));
        const h = buildHarness({
          fetchMerchantDetails: respondeCom(RAW_DETAILS),
          listMerchants,
        });

        // O rate limit do parceiro em GET /merchants e 100 req/min: uma pagina
        // gigante pedida pela URL nao pode virar carga nossa contra ele.
        await h.service.merchantProfile(USER, 'public-1', { size: 500 });
        expect(listMerchants).toHaveBeenCalledWith(expect.anything(), {
          page: 1,
          size: 50,
        });

        await h.service.merchantProfile(USER, 'public-1', { size: 0, page: 0 });
        expect(listMerchants).toHaveBeenLastCalledWith(expect.anything(), {
          page: 1,
          size: 1,
        });
      });

      it('o cache e POR pagina/tamanho: trocar o size relê o parceiro', async () => {
        const listMerchants = respondeCom(listaDe(3));
        const h = buildHarness({
          fetchMerchantDetails: respondeCom(RAW_DETAILS),
          listMerchants,
        });

        // Sem o tamanho na chave, pedir 10 depois de 50 devolveria a resposta
        // guardada e a tela afirmaria um teto que ninguem aplicou.
        await h.service.merchantProfile(USER, 'public-1', { size: 50 });
        await h.service.merchantProfile(USER, 'public-1', { size: 10 });
        expect(listMerchants).toHaveBeenCalledTimes(2);
        await h.service.merchantProfile(USER, 'public-1', { size: 10 });
        expect(listMerchants).toHaveBeenCalledTimes(2);
      });

      it('sem parametro nenhum, nada muda: pagina 1, ate 50', async () => {
        const listMerchants = respondeCom(listaDe(2));
        const h = buildHarness({
          fetchMerchantDetails: respondeCom(RAW_DETAILS),
          listMerchants,
        });

        const result = (await h.service.merchantProfile(
          USER,
          'public-1',
        )) as AnyRecord;

        expect(listMerchants).toHaveBeenCalledWith(expect.anything(), {
          page: 1,
          size: 50,
        });
        expect(result.listedPage).toEqual({ page: 1, size: 50 });
      });
    });

    it('cacheia por 60s por tenant:conexao; refresh atravessa com piso de 30s', async () => {
      const fetchMerchantDetails = jest.fn(async () => RAW_DETAILS);
      const listMerchants = jest.fn(async () => RAW_LIST);
      const h = buildHarness({ fetchMerchantDetails, listMerchants });
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(5_000_000);
      await h.service.merchantProfile(USER, 'public-1');
      clock.mockReturnValue(5_050_000);
      await h.service.merchantProfile(USER, 'public-1');
      // 50s depois ainda e cache: cadastro muda por semanas, nao por segundos.
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(1);

      // 61s: expirou.
      clock.mockReturnValue(5_061_000);
      await h.service.merchantProfile(USER, 'public-1');
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(2);

      // "Atualizar" atravessa o cache na hora...
      clock.mockReturnValue(5_062_000);
      await h.service.merchantProfile(USER, 'public-1', { refresh: true });
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(3);
      // ...mas o clique nervoso respeita o piso de 30s entre forcadas.
      clock.mockReturnValue(5_063_000);
      await h.service.merchantProfile(USER, 'public-1', { refresh: true });
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(3);
      clock.mockReturnValue(5_068_000);
      await h.service.merchantProfile(USER, 'public-1', { refresh: true });
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(3);
      clock.mockReturnValue(5_093_000);
      await h.service.merchantProfile(USER, 'public-1', { refresh: true });
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(4);
    });

    it('o cache e por TENANT e por conexao: uma loja nunca le o cadastro da outra', async () => {
      const fetchMerchantDetails = jest.fn(async () => RAW_DETAILS);
      const listMerchants = jest.fn(async () => RAW_LIST);
      const h = buildHarness({ fetchMerchantDetails, listMerchants });

      await h.service.merchantProfile(USER, 'public-1');
      await h.service.merchantProfile(
        { ...USER, tenantId: 'tenant-2' },
        'public-1',
      );
      h.connections.findScoped.mockResolvedValueOnce({
        ...CONNECTION,
        id: 'conn-2',
        publicId: 'public-2',
      });
      await h.service.merchantProfile(USER, 'public-2');

      expect(fetchMerchantDetails).toHaveBeenCalledTimes(3);
      // E a conexao e sempre lida escopada por tenant E filial.
      expect(h.connections.findScoped).toHaveBeenCalledWith(
        'tenant-1',
        'branch-1',
        'public-1',
      );
      expect(h.connections.findScoped).toHaveBeenCalledWith(
        'tenant-2',
        'branch-1',
        'public-1',
      );
    });

    it('detalhe 404 com lista viva: merchant null + motivo, lista preservada', async () => {
      const h = buildHarness({
        fetchMerchantDetails: jest.fn(async () => {
          throw new IntegrationAdapterError(
            'IFOOD_MERCHANT_NOT_FOUND',
            'nao achou',
          );
        }),
        listMerchants: jest.fn(async () => RAW_LIST),
      });
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toMatchObject({
        merchant: null,
        merchantReason: 'IFOOD_MERCHANT_NOT_FOUND',
        listedMerchants: RAW_LIST,
        listedMerchantsReason: null,
      });
    });

    it('lista falhando com detalhe vivo: cadastro inteiro + motivo da lista', async () => {
      const h = buildHarness({
        fetchMerchantDetails: jest.fn(async () => RAW_DETAILS),
        listMerchants: jest.fn(async () => {
          throw Object.assign(new Error('503'), {
            code: 'IFOOD_MERCHANTS_LIST_FAILED',
          });
        }),
      });
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toMatchObject({
        merchant: RAW_DETAILS,
        merchantReason: null,
        listedMerchants: [],
        listedMerchantsReason: 'IFOOD_MERCHANTS_LIST_FAILED',
      });
    });

    it('as duas falhando degrada para {unavailable, reason}, nunca 500', async () => {
      const h = buildHarness({
        fetchMerchantDetails: jest.fn(async () => {
          throw Object.assign(new Error('x'), { code: 'IFOOD_HTTP_503' });
        }),
        listMerchants: jest.fn(async () => {
          throw new Error('sem codigo');
        }),
      });
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toEqual({ unavailable: true, reason: 'IFOOD_HTTP_503' });
    });

    it('falha NAO fica 60s no cache: o "Atualizar" chega ao parceiro em 5s', async () => {
      const fetchMerchantDetails = jest
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('blip'), { code: 'IFOOD_HTTP_503' }),
        )
        .mockResolvedValue(RAW_DETAILS);
      const h = buildHarness({
        fetchMerchantDetails,
        listMerchants: jest.fn(async () => RAW_LIST),
      });
      const clock = jest.spyOn(Date, 'now');

      clock.mockReturnValue(7_000_000);
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toMatchObject({ merchant: null });
      clock.mockReturnValue(7_006_000);
      await expect(
        h.service.merchantProfile(USER, 'public-1'),
      ).resolves.toMatchObject({ merchant: RAW_DETAILS });
      expect(fetchMerchantDetails).toHaveBeenCalledTimes(2);
    });

    it('adapter sem os metodos (ou registry sem adapter) degrada tipado', async () => {
      await expect(
        buildHarness({}).service.merchantProfile(USER, 'public-1'),
      ).resolves.toEqual({ unavailable: true, reason: 'ADAPTER_UNSUPPORTED' });
      await expect(
        buildHarness(null).service.merchantProfile(USER, 'public-1'),
      ).resolves.toEqual({ unavailable: true, reason: 'ADAPTER_UNSUPPORTED' });
    });

    it('re-saneia o que o adapter devolve: lista corta em 50 e entrada sem id cai', async () => {
      const h = buildHarness({
        fetchMerchantDetails: jest.fn(async () => ({
          id: 'merchant-1',
          operations: [{ name: 'DELIVERY' }, { salesChannels: ['x'] }],
          address: { street: '', city: 'Rio' },
          extra: 'ignorado',
        })),
        listMerchants: jest.fn(async () => [
          { name: 'sem id' },
          ...Array.from({ length: 60 }, (_, index) => ({ id: `m-${index}` })),
        ]),
      });
      const result = (await h.service.merchantProfile(
        USER,
        'public-1',
      )) as AnyRecord;
      expect(result.merchant).toEqual({
        id: 'merchant-1',
        name: null,
        corporateName: null,
        description: null,
        type: null,
        status: null,
        operations: [{ name: 'DELIVERY', salesChannels: [] }],
        address: expect.objectContaining({ street: null, city: 'Rio' }),
      });
      expect(result.listedMerchants).toHaveLength(50);
      expect(result.listedMerchants[0]).toEqual({
        id: 'm-0',
        name: null,
        corporateName: null,
      });
    });

    it('usuario sem filial ativa nem chega ao parceiro', async () => {
      const fetchMerchantDetails = jest.fn(async () => RAW_DETAILS);
      const h = buildHarness({ fetchMerchantDetails });
      await expect(
        h.service.merchantProfile({ ...USER, branchId: null }, 'public-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMerchantDetails).not.toHaveBeenCalled();
    });
  });

  describe('interruptions (pausas)', () => {
    it('lista normalizada do adapter (array cru, como a tela le)', async () => {
      const h = buildHarness({
        listInterruptions: jest.fn(async () => [
          { id: 'i-1', description: 'Sem gas', start: 'a', end: 'b' },
          { semId: true },
        ]),
      });
      await expect(
        h.service.listInterruptions(USER, 'public-1'),
      ).resolves.toEqual([
        { id: 'i-1', description: 'Sem gas', start: 'a', end: 'b' },
      ]);
    });

    it('`reopenable` do parceiro chega a tela nos dois dialetos', async () => {
      const h = buildHarness({
        listInterruptions: jest.fn(async () => [
          // Plano (pausa aplicada pelo parceiro: penalidade automatica).
          {
            id: 'i-1',
            description: 'Penalidade',
            start: 'a',
            end: 'b',
            reopenable: false,
          },
          // Aninhado, como o objeto que a sonda viu no /status.
          {
            id: 'i-2',
            description: 'Nossa pausa',
            start: 'a',
            end: 'b',
            reopenable: { reopenable: true, identifier: '', type: '' },
          },
          // Ausente: NUNCA vira false — chutar esconderia o botao "Reabrir
          // agora", o unico jeito de a loja voltar a vender.
          { id: 'i-3', description: 'Sem info', start: 'a', end: 'b' },
        ]),
      });
      const list = (await h.service.listInterruptions(
        USER,
        'public-1',
      )) as any[];
      expect(list.map((pause) => pause.reopenable)).toEqual([
        false,
        true,
        undefined,
      ]);
      expect('reopenable' in list[2]).toBe(false);
    });

    it('pausa JA ENCERRADA some da lista (a do parceiro nao e "pausas ativas")', async () => {
      const agora = Date.now();
      const h = buildHarness({
        listInterruptions: jest.fn(async () => [
          {
            id: 'expirada',
            description: 'Cozinha lotada',
            start: new Date(agora - 3 * 3_600_000).toISOString(),
            end: new Date(agora - 2 * 3_600_000).toISOString(),
          },
          {
            id: 'viva',
            description: 'Sem gas',
            start: new Date(agora - 60_000).toISOString(),
            end: new Date(agora + 29 * 60_000).toISOString(),
          },
        ]),
      });

      // A sonda mediu pausas encerradas as 20:42 e 20:52 UTC ainda na lista
      // as 22:27 UTC. Sem o filtro, o painel afirmava "loja pausada" (com
      // botao "Reabrir agora") enquanto a loja vendia normalmente.
      const list = (await h.service.listInterruptions(
        USER,
        'public-1',
      )) as any[];
      expect(list.map((pause) => pause.id)).toEqual(['viva']);
    });

    it('fim ilegivel NAO some: nao da para provar que expirou', async () => {
      const h = buildHarness({
        listInterruptions: jest.fn(async () => [
          { id: 'sem-fim', description: 'Penalidade', start: null, end: null },
        ]),
      });
      // E `null` continua null: virar string vazia fazia a tela chamar
      // Intl.DateTimeFormat em `new Date('')` — RangeError no meio do render,
      // e o painel inteiro (com o botao de pausar) sumia.
      await expect(
        h.service.listInterruptions(USER, 'public-1'),
      ).resolves.toEqual([
        { id: 'sem-fim', description: 'Penalidade', start: null, end: null },
      ]);
    });

    it('parceiro fora do ar na LISTA degrada para indisponivel tipado', async () => {
      const h = buildHarness({
        listInterruptions: jest.fn(async () => {
          throw Object.assign(new Error('boom'), { code: 'IFOOD_HTTP_502' });
        }),
      });
      // A tela mostra "indisponivel agora" com o motivo; um 500 cru faria o
      // painel inteiro da conexao parecer quebrado.
      await expect(
        h.service.listInterruptions(USER, 'public-1'),
      ).resolves.toEqual({ unavailable: true, reason: 'IFOOD_HTTP_502' });
    });

    it('cria a pausa com start=agora e end=agora+minutos, audita e devolve o id', async () => {
      const createInterruption = jest.fn(async () => ({ id: 'i-9' }));
      const h = buildHarness({ createInterruption });

      const result = await h.service.createInterruption(USER, 'public-1', {
        description: 'Cozinha lotada',
        minutes: 60,
      });

      expect(result).toEqual({ id: 'i-9' });
      const [, body] = createInterruption.mock.calls[0] as AnyRecord[];
      // O SERVIDOR monta as datas: a UI manda so duracao + motivo — relogio
      // de navegador errado nao pode criar pausa no passado.
      const start = new Date(body.start).getTime();
      const end = new Date(body.end).getTime();
      expect(end - start).toBe(60 * 60_000);
      expect(Math.abs(start - Date.now())).toBeLessThan(5_000);
      expect(h.audits[0]).toMatchObject({
        action: 'channel_merchant.interruption_created',
        userId: 'user-1',
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
        after: expect.objectContaining({
          interruptionId: 'i-9',
          minutes: 60,
        }),
      });
    });

    it('pausar invalida o cache do status: o proximo GET ve a loja fechada', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness({
        fetchMerchantStatus,
        createInterruption: jest.fn(async () => ({ id: 'i-1' })),
      });

      await h.service.status(USER, 'public-1');
      await h.service.createInterruption(USER, 'public-1', {
        description: 'Pausa de teste',
        minutes: 30,
      });
      await h.service.status(USER, 'public-1');

      expect(fetchMerchantStatus).toHaveBeenCalledTimes(2);
    });

    it('motivo curto e recusado ANTES de tocar o parceiro', async () => {
      const createInterruption = jest.fn();
      const h = buildHarness({ createInterruption });
      await expect(
        h.service.createInterruption(USER, 'public-1', {
          description: 'ab',
          minutes: 30,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createInterruption).not.toHaveBeenCalled();
    });

    it('duracao fora de 1..10080 e recusada (limites do parceiro)', async () => {
      const h = buildHarness({ createInterruption: jest.fn() });
      for (const minutes of [0, -5, 10_081, 2.5, Number.NaN]) {
        await expect(
          h.service.createInterruption(USER, 'public-1', {
            description: 'Pausa valida',
            minutes,
          }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
    });

    it('sobreposicao (409 do parceiro) vira ConflictException tipada', async () => {
      const h = buildHarness({
        createInterruption: jest.fn(async () => {
          throw Object.assign(new Error('overlap'), {
            code: 'IFOOD_INTERRUPTION_OVERLAP',
          });
        }),
      });
      const caught = await h.service
        .createInterruption(USER, 'public-1', {
          description: 'Pausa sobreposta',
          minutes: 30,
        })
        .then(
          () => null,
          (error) => error,
        );
      expect(caught).toBeInstanceOf(ConflictException);
      expect(caught.getResponse()).toMatchObject({
        code: 'IFOOD_INTERRUPTION_OVERLAP',
      });
      expect(h.audits).toHaveLength(0);
    });

    /**
     * PAUSAR E A UNICA ESCRITA NAO IDEMPOTENTE DESTA TELA.
     *
     * O parceiro absorve reenvio de janela IDENTICA, mas a janela nasce de
     * `new Date()`: o segundo clique manda uma janela deslocada, que para o
     * iFood e uma pausa NOVA. Por isso, num desfecho que nao confirma nada, a
     * resposta nao pode mandar tentar de novo.
     */
    it('resposta nao confirmada manda CONFERIR em vez de convidar a pausa dupla', async () => {
      for (const thrown of [
        // Timeout: a pausa pode ter sido criada sem a resposta voltar.
        new Error('socket hang up'),
        // 2xx SEM id: o proprio adapter avisa que a pausa provavelmente existe
        // e nao temos como exibi-la nem remove-la.
        new IntegrationAdapterError(
          'IFOOD_INTERRUPTION_ID_ABSENT',
          'O parceiro aceitou a pausa sem devolver o id; re-listar antes de repetir.',
        ),
      ]) {
        const h = buildHarness({
          createInterruption: jest.fn(async () => {
            throw thrown;
          }),
        });
        const caught = await h.service
          .createInterruption(USER, 'public-1', {
            description: 'Pausa do almoco',
            minutes: 30,
          })
          .then(
            () => null,
            (error: unknown) => error,
          );

        expect(caught).toBeInstanceOf(ConflictException);
        const body = (caught as ConflictException).getResponse() as {
          code: string;
          message: string;
        };
        expect(body.code).toBe('CHANNEL_MERCHANT_PAUSE_UNCONFIRMED');
        // A regressao que este teste existe para pegar e textual: o generico
        // dizia "tente novamente em instantes" para um caso em que tentar de
        // novo cria a segunda pausa.
        expect(body.message).not.toMatch(/tente novamente/i);
        expect(body.message).toMatch(/confira/i);
        // Nada foi confirmado: nao ha o que auditar como pausa criada.
        expect(h.audits).toHaveLength(0);
      }
    });

    /**
     * A contrapartida: recusa PROVADA do parceiro nao vira "confira" — ali
     * ninguem ficou com pausa pendurada, e mandar conferir faria o operador
     * procurar por uma pausa que nunca existiu.
     */
    it('recusa provada do parceiro continua sendo recusa, nao duvida', async () => {
      const h = buildHarness({
        createInterruption: jest.fn(async () => {
          throw new IntegrationAdapterError(
            'IFOOD_INTERRUPTION_INVALID',
            'Pausa sem motivo: description e obrigatoria.',
          );
        }),
      });
      const caught = await h.service
        .createInterruption(USER, 'public-1', {
          description: 'Pausa do almoco',
          minutes: 30,
        })
        .then(
          () => null,
          (error: unknown) => error,
        );

      expect(caught).toBeInstanceOf(BadRequestException);
      expect((caught as BadRequestException).getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_WRITE_FAILED',
      });
    });

    it('reabrir agora: DELETE no adapter + auditoria + cache invalidado', async () => {
      const deleteInterruption = jest.fn(async () => ({ removed: true }));
      const h = buildHarness({ deleteInterruption });

      await expect(
        h.service.deleteInterruption(USER, 'public-1', 'i-1'),
      ).resolves.toEqual({ removed: true });
      expect(deleteInterruption).toHaveBeenCalledWith(expect.anything(), 'i-1');
      expect(h.audits[0]).toMatchObject({
        action: 'channel_merchant.interruption_removed',
        after: { interruptionId: 'i-1', removed: true },
      });
    });

    it('pausa inexistente (404 do parceiro) NAO vira "reabriu" na auditoria', async () => {
      const h = buildHarness({
        // O adapter trata 404 InterruptionNotFound como sucesso, mas devolve
        // `removed:false`: a loja nao estava pausada e ninguem a reabriu.
        deleteInterruption: jest.fn(async () => ({ removed: false })),
      });

      await expect(
        h.service.deleteInterruption(USER, 'public-1', 'i-1'),
      ).resolves.toEqual({ removed: false });
      // A auditoria existe para reconstruir quem fechou/abriu a loja; dizer
      // "gerente reabriu as 12:07" para um clique sem efeito e afirmar um
      // fato falso justamente na hora em que alguem investiga o incidente.
      expect(h.audits[0]).toMatchObject({
        action: 'channel_merchant.interruption_absent',
        after: { interruptionId: 'i-1', removed: false },
      });
    });

    it('adapter antigo (retorno void) continua valendo como remocao', async () => {
      const h = buildHarness({
        deleteInterruption: jest.fn(async () => undefined),
      });
      await expect(
        h.service.deleteInterruption(USER, 'public-1', 'i-1'),
      ).resolves.toEqual({ removed: true });
    });

    it('escrita com adapter indisponivel e erro tipado, nunca 500', async () => {
      const h = buildHarness({});
      const caught = await h.service
        .createInterruption(USER, 'public-1', {
          description: 'Pausa valida',
          minutes: 30,
        })
        .then(
          () => null,
          (error) => error,
        );
      expect(caught).toBeInstanceOf(BadRequestException);
      expect(caught.getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_UNAVAILABLE',
      });
    });
  });

  describe('kill switch do kernel (INT-KERNEL-001)', () => {
    it('escrita bloqueada (pause/matriz) recebe 409 SEM tocar o parceiro', async () => {
      const createInterruption = jest.fn(async () => ({ id: 'i-1' }));
      const h = buildHarness(
        { createInterruption },
        { killSwitchBlocked: true },
      );

      await expect(
        h.service.createInterruption(USER, 'public-1', {
          description: 'Pausa valida',
          minutes: 30,
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      // Nada saiu, nada foi auditado: um "pausei a loja" que o parceiro nunca
      // viu seria pior que a recusa.
      expect(createInterruption).not.toHaveBeenCalled();
      expect(h.audits).toHaveLength(0);
      expect(h.killSwitch.assert).toHaveBeenCalledWith(
        { tenantId: 'tenant-1', connectionId: 'conn-1' },
        'COMMAND_PROVIDER',
      );
    });

    it('reabrir e salvar horarios passam pelo MESMO guard', async () => {
      const deleteInterruption = jest.fn(async () => undefined);
      const putOpeningHours = jest.fn(async () => undefined);
      const h = buildHarness(
        { deleteInterruption, putOpeningHours },
        { killSwitchBlocked: true },
      );

      await expect(
        h.service.deleteInterruption(USER, 'public-1', 'i-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        h.service.saveOpeningHours(USER, 'public-1', {
          shifts: [{ dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(deleteInterruption).not.toHaveBeenCalled();
      expect(putOpeningHours).not.toHaveBeenCalled();
    });

    it('LEITURA nao passa pelo guard: painel aberto durante um pause continua vendo', async () => {
      const fetchMerchantStatus = jest.fn(async () => RAW_STATUS);
      const h = buildHarness(
        { fetchMerchantStatus },
        { killSwitchBlocked: true },
      );

      const result = await h.service.status(USER, 'public-1');
      expect(Array.isArray(result)).toBe(true);
      expect(h.killSwitch.assert).not.toHaveBeenCalled();
    });
  });

  describe('opening-hours', () => {
    const WEEK = [
      { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 },
      { dayOfWeek: 'TUESDAY', start: '08:00:00', duration: 600 },
    ];

    it('GET passa o shape do adapter sem cache', async () => {
      const fetchOpeningHours = jest.fn(async () => ({
        storeId: 'merchant-1',
        shifts: [
          {
            id: 'shift-1',
            dayOfWeek: 'MONDAY',
            start: '00:00:00',
            duration: 1439,
          },
        ],
      }));
      const h = buildHarness({ fetchOpeningHours });

      await h.service.openingHours(USER, 'public-1');
      const second = await h.service.openingHours(USER, 'public-1');

      // Horarios sao o OBJETO da edicao: cada GET volta ao parceiro.
      expect(fetchOpeningHours).toHaveBeenCalledTimes(2);
      expect(second).toEqual({
        storeId: 'merchant-1',
        shifts: [{ dayOfWeek: 'MONDAY', start: '00:00:00', duration: 1439 }],
      });
    });

    it('PUT manda a semana validada com o storeId lido do proprio parceiro', async () => {
      const putOpeningHours = jest.fn(async () => undefined);
      const h = buildHarness({
        fetchOpeningHours: jest.fn(async () => ({
          storeId: 'merchant-1',
          shifts: [{ dayOfWeek: 'SUNDAY', start: '10:00:00', duration: 120 }],
        })),
        putOpeningHours,
      });

      await expect(
        h.service.saveOpeningHours(USER, 'public-1', { shifts: WEEK }),
      ).resolves.toEqual({ saved: true });
      expect(putOpeningHours).toHaveBeenCalledWith(expect.anything(), {
        storeId: 'merchant-1',
        shifts: WEEK,
      });
      // Auditoria com antes/depois E os dias que ficaram FECHADOS — a
      // consequencia mais cara do PUT (dia omitido = fechado) fica nomeada.
      expect(h.audits[0]).toMatchObject({
        action: 'channel_merchant.opening_hours_replaced',
        before: {
          shifts: [{ dayOfWeek: 'SUNDAY', start: '10:00:00', duration: 120 }],
        },
        after: { shifts: WEEK },
        metadata: expect.objectContaining({
          closedDays: ['WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
        }),
      });
    });

    it('turnos sobrepostos no MESMO dia sao recusados antes do parceiro', async () => {
      const putOpeningHours = jest.fn();
      const h = buildHarness({ putOpeningHours });
      const caught = await h.service
        .saveOpeningHours(USER, 'public-1', {
          shifts: [
            { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 300 },
            { dayOfWeek: 'MONDAY', start: '10:00:00', duration: 60 },
          ],
        })
        .then(
          () => null,
          (error) => error,
        );
      expect(caught).toBeInstanceOf(BadRequestException);
      expect(caught.getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_SHIFT_OVERLAP',
      });
      expect(putOpeningHours).not.toHaveBeenCalled();
    });

    it('semana SEM nenhum turno e recusada com instrucao, sem tocar o parceiro', async () => {
      const putOpeningHours = jest.fn();
      const h = buildHarness({ putOpeningHours });
      const caught = await h.service
        .saveOpeningHours(USER, 'public-1', { shifts: [] })
        .then(
          () => null,
          (error) => error,
        );
      // O parceiro tambem recusaria, mas de la a mensagem seria "tente
      // novamente" — conselho que nunca funciona. Fechar AGORA e pausa.
      expect(caught).toBeInstanceOf(BadRequestException);
      expect(caught.getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_HOURS_EMPTY',
      });
      expect(putOpeningHours).not.toHaveBeenCalled();
      expect(h.audits).toHaveLength(0);
    });

    it('baseline diferente do que esta no parceiro RECUSA a gravacao (409)', async () => {
      const putOpeningHours = jest.fn(async () => undefined);
      const h = buildHarness({
        // O parceiro tem DOMINGO (criado no Portal do Parceiro depois que a
        // tela leu); o rascunho da aba aberta desde de manha nao tem.
        fetchOpeningHours: jest.fn(async () => ({
          storeId: 'merchant-1',
          shifts: [
            { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 },
            { dayOfWeek: 'SUNDAY', start: '18:00:00', duration: 300 },
          ],
        })),
        putOpeningHours,
      });

      const caught = await h.service
        .saveOpeningHours(USER, 'public-1', {
          shifts: WEEK,
          baseline: [{ dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 }],
        })
        .then(
          () => null,
          (error) => error,
        );

      // Sem esta trava o PUT sairia sem domingo — e dia omitido = loja
      // FECHADA no iFood, sem erro nenhum na tela.
      expect(caught).toBeInstanceOf(ConflictException);
      expect(caught.getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_HOURS_STALE',
      });
      expect(putOpeningHours).not.toHaveBeenCalled();
      expect(h.audits).toHaveLength(0);
    });

    it('baseline igual (so a ordem muda) grava normalmente', async () => {
      const putOpeningHours = jest.fn(async () => undefined);
      const h = buildHarness({
        fetchOpeningHours: jest.fn(async () => ({
          storeId: 'merchant-1',
          shifts: [
            { dayOfWeek: 'SUNDAY', start: '18:00:00', duration: 300 },
            { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 },
          ],
        })),
        putOpeningHours,
      });

      await expect(
        h.service.saveOpeningHours(USER, 'public-1', {
          shifts: WEEK,
          baseline: [
            { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 },
            { dayOfWeek: 'SUNDAY', start: '18:00:00', duration: 300 },
          ],
        }),
      ).resolves.toEqual({ saved: true });
      expect(putOpeningHours).toHaveBeenCalledTimes(1);
    });

    it('erro do parceiro no PUT vira 400 tipado com o codigo em detail', async () => {
      const h = buildHarness({
        fetchOpeningHours: jest.fn(async () => ({ storeId: 'm', shifts: [] })),
        putOpeningHours: jest.fn(async () => {
          throw Object.assign(new Error('nope'), { code: 'IFOOD_HTTP_400' });
        }),
      });
      const caught = await h.service
        .saveOpeningHours(USER, 'public-1', { shifts: WEEK })
        .then(
          () => null,
          (error) => error,
        );
      expect(caught).toBeInstanceOf(BadRequestException);
      expect(caught.getResponse()).toMatchObject({
        code: 'CHANNEL_MERCHANT_WRITE_FAILED',
        detail: 'IFOOD_HTTP_400',
      });
      expect(h.audits).toHaveLength(0);
    });
  });
});

describe('assertWeekConsistent (validacao da semana inteira)', () => {
  it('aceita multiplos turnos no mesmo dia que nao se tocam', () => {
    const shifts = assertWeekConsistent([
      { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 240 },
      { dayOfWeek: 'MONDAY', start: '14:00:00', duration: 480 },
    ]);
    expect(shifts).toHaveLength(2);
  });

  it('turnos encostados (fim == inicio do proximo) NAO sobrepoem', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'FRIDAY', start: '08:00:00', duration: 240 },
        { dayOfWeek: 'FRIDAY', start: '12:00:00', duration: 240 },
      ]),
    ).not.toThrow();
  });

  it('sobreposicao de 1 minuto e recusada', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'FRIDAY', start: '08:00:00', duration: 241 },
        { dayOfWeek: 'FRIDAY', start: '12:00:00', duration: 240 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('dias diferentes nunca conflitam entre si', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 600 },
        { dayOfWeek: 'TUESDAY', start: '08:00:00', duration: 600 },
      ]),
    ).not.toThrow();
  });

  it('turno que ATRAVESSA a meia-noite conflita com o do dia seguinte', () => {
    // Bar 24h: SEXTA 22:00 por 600min termina SABADO as 08:00 e engole o
    // turno de sabado as 07:00. Comparando so turnos do MESMO dia, isto
    // passava daqui e voltava do parceiro como HTTP 400 — que a traducao de
    // erro entrega como "tente novamente em instantes", conselho que nunca
    // funciona porque repetir da o mesmo 400 para sempre.
    const caught = (() => {
      try {
        assertWeekConsistent([
          { dayOfWeek: 'FRIDAY', start: '22:00:00', duration: 600 },
          { dayOfWeek: 'SATURDAY', start: '07:00:00', duration: 300 },
        ]);
        return null;
      } catch (error) {
        return error as BadRequestException;
      }
    })();
    expect(caught).toBeInstanceOf(BadRequestException);
    expect(caught!.getResponse()).toMatchObject({
      code: 'CHANNEL_MERCHANT_SHIFT_OVERLAP',
    });
    // A mensagem nomeia os DOIS dias: sem isso o operador apaga turnos ate
    // "passar" — e cada turno apagado fecha a loja naquele dia.
    expect(String((caught!.getResponse() as any).message)).toContain('FRIDAY');
    expect(String((caught!.getResponse() as any).message)).toContain(
      'SATURDAY',
    );
  });

  it('turno que atravessa a meia-noite e ACEITO quando o dia seguinte comeca depois', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'FRIDAY', start: '22:00:00', duration: 600 },
        { dayOfWeek: 'SATURDAY', start: '09:00:00', duration: 300 },
      ]),
    ).not.toThrow();
  });

  it('DOMINGO tambem transborda: a semana e um ciclo, nao uma fila', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'SUNDAY', start: '22:00:00', duration: 600 },
        { dayOfWeek: 'MONDAY', start: '07:00:00', duration: 300 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('turno de 24h (1440) e valido — loja 24 horas existe', () => {
    // O teto do parceiro (e do DTO) e 1440; a tela recusava 1439 para cima e
    // deixava a loja 24h sem conseguir editar horario nenhum.
    expect(
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '00:00:00', duration: 1440 },
        { dayOfWeek: 'TUESDAY', start: '00:00:00', duration: 1440 },
      ]),
    ).toHaveLength(2);
  });

  it('recusa dia invalido, formato de hora errado e duracao fora de 1..1440', () => {
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'SEGUNDA', start: '08:00:00', duration: 60 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '8:00', duration: 60 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '25:00:00', duration: 60 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 0 },
      ]),
    ).toThrow(BadRequestException);
    expect(() =>
      assertWeekConsistent([
        { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 1441 },
      ]),
    ).toThrow(BadRequestException);
  });

  it('semana vazia passa na CONSISTENCIA (quem a recusa e o servico)', () => {
    // Aqui so se prova coerencia entre turnos; "semana sem turno nenhum" e
    // decisao de negocio e morre em saveOpeningHours, com instrucao.
    expect(assertWeekConsistent([])).toEqual([]);
  });

  it('saneia os turnos para o shape exato do parceiro (sem chave extra)', () => {
    const shifts = assertWeekConsistent([
      {
        dayOfWeek: 'MONDAY',
        start: '08:00:00',
        duration: 60,
        id: 'nao-vai',
      } as any,
    ]);
    expect(shifts).toEqual([
      { dayOfWeek: 'MONDAY', start: '08:00:00', duration: 60 },
    ]);
  });
});
