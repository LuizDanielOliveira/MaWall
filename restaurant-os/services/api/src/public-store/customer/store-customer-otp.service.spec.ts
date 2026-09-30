import type { ConfigService } from '@nestjs/config';
import type { CaptchaService } from '../../antifraud/captcha.service';
import {
  MemoryQuoteQuotaStore,
  type QuoteQuotaStore,
} from '../../common/quota-window.store';
import type { PrismaService } from '../../database/prisma.service';
import { FakeMessenger } from '../../messaging/fake.messenger';
import type { PublicStorefrontSignalsService } from '../../observability/public-storefront-signals.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import type { StoreCustomerAccountService } from './store-customer-account.service';
import {
  hashOtpCode,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_AFTER_SECONDS,
  StoreCustomerOtpService,
} from './store-customer-otp.service';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';
import type { StoreCustomerSessionResolver } from './store-customer.guard';

const SECRET = 'segredo-do-token-da-loja';
const STORE: ResolvedStore = {
  tenantId: 'tenant-a',
  branchId: 'branch-1',
  name: 'Loja A',
  slug: 'loja-a',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};
const NOW = new Date('2026-09-29T12:00:00.000Z');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function configService(overrides: Record<string, unknown> = {}): ConfigService {
  const values: Record<string, unknown> = {
    NODE_ENV: 'test',
    PUBLIC_STORE_TOKEN_SECRET: SECRET,
    PUBLIC_STORE_IP_HASH_SALT: 's'.repeat(32),
    CUSTOMER_OTP_CHANNEL: 'fake',
    CUSTOMER_OTP_DAILY_BUDGET: 500,
    ...overrides,
  };
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

type Harness = ReturnType<typeof harness>;

function harness(
  options: {
    captcha?: 'passed' | 'failed' | 'unavailable' | 'skipped' | 'none';
    store?: QuoteQuotaStore;
    config?: ConfigService;
    messenger?: FakeMessenger | null;
    challenge?: Record<string, unknown> | null;
  } = {},
) {
  const created: Array<Record<string, unknown>> = [];
  /*
   * O DUBLE DO DESAFIO TEM ESTADO, e honra a catraca: `findFirst` devolve
   * uma COPIA da linha (a leitura velha que o servico carrega antes de
   * comparar), e o `updateMany` de incremento so concede `count: 1` enquanto
   * a linha viva tem `attempts < where.attempts.lt` e nao foi consumida nem
   * substituida. Sem `attempts: { lt }` no `where`, nada e concedido — e por
   * isso o teste da catraca reprova no dia em que alguem tirar a condicao.
   */
  const state: { row: Record<string, unknown> | null } = {
    row: options.challenge ? { ...options.challenge } : null,
  };
  type UpdateManyArgs = {
    where: Record<string, unknown> & { attempts?: { lt?: unknown } };
    data: Record<string, unknown> & { attempts?: { increment?: number } };
  };
  // A decisao do CAS roda SINCRONA no instante da chamada (como antes, num
  // `async` sem `await`): e isso que torna o teste de corrida deterministico.
  const concede = (args: UpdateManyArgs): { count: number } => {
    const row = state.row as {
      id: string;
      attempts: number;
      consumedAt: unknown;
      supersededAt: unknown;
    } | null;
    const increment = args.data.attempts?.increment;
    if (typeof increment !== 'number') return { count: 0 };
    if (!row || args.where.id !== row.id) return { count: 0 };
    if (row.consumedAt !== null || row.supersededAt !== null)
      return { count: 0 };
    const lt = args.where.attempts?.lt;
    if (typeof lt !== 'number' || row.attempts >= lt) return { count: 0 };
    row.attempts += increment;
    return { count: 1 };
  };
  const otp = {
    updateMany: jest.fn((args: UpdateManyArgs) =>
      Promise.resolve(concede(args)),
    ),
    create: jest.fn((args: { data: Record<string, unknown> }) => {
      created.push(args.data);
      return Promise.resolve({ id: args.data.id });
    }),
    findFirst: jest.fn(() =>
      Promise.resolve(state.row ? { ...state.row } : null),
    ),
  };
  const prisma = {
    storeCustomerOtp: otp,
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({ publicOtpHourlyCap: 30 }),
    },
    tenant: {
      findUnique: jest.fn().mockResolvedValue({
        publicNetworkName: 'Rede Sabor',
        name: 'Sabor LTDA',
      }),
    },
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({ storeCustomerOtp: otp, $queryRaw: jest.fn().mockResolvedValue([]) }),
    ),
  } as unknown as PrismaService;
  // Os `jest.fn` ficam em variaveis proprias: as assercoes olham para ELES,
  // nao para metodos do servico real (que perderiam o `this`).
  const customerOtpBudgetExhausted = jest.fn();
  const loginVerified = jest.fn();
  const resolveSession = jest.fn().mockResolvedValue(null);
  const signals = {
    customerOtpBudgetExhausted,
  } as unknown as PublicStorefrontSignalsService;
  const accounts = {
    loginVerified,
  } as unknown as StoreCustomerAccountService;
  const sessions = {
    resolve: resolveSession,
  } as unknown as StoreCustomerSessionResolver;
  const captcha =
    options.captcha === 'none'
      ? undefined
      : ({
          verify: jest.fn().mockResolvedValue(options.captcha ?? 'passed'),
        } as unknown as CaptchaService);
  const messenger =
    options.messenger === null
      ? undefined
      : (options.messenger ?? new FakeMessenger());
  const service = new StoreCustomerOtpService(
    prisma,
    options.config ?? configService(),
    options.store ?? new MemoryQuoteQuotaStore(),
    signals,
    accounts,
    sessions,
    captcha,
    messenger,
  );
  return {
    service,
    otp,
    state,
    created,
    customerOtpBudgetExhausted,
    loginVerified,
    resolveSession,
    messenger,
    captcha,
  };
}

async function request(h: Harness, phone: string, ip = '203.0.113.7') {
  return h.service.request(STORE, { phone, captchaToken: 'tok', ip, now: NOW });
}

describe('StoreCustomerOtpService.request — 202 uniforme', () => {
  it('sem captcha (capability em falso / servico ausente) responde 202 e NAO envia nem grava', async () => {
    const h = harness({ captcha: 'none' });
    const out = await request(h, '(98) 98877-0142');
    expect(out).toEqual({
      challengeId: expect.stringMatching(UUID) as unknown,
      resendAfterSeconds: OTP_RESEND_AFTER_SECONDS,
    });
    expect(h.created).toHaveLength(0);
    expect(h.messenger?.sentMessages).toHaveLength(0);
  });

  it('captcha `skipped`, `failed` e `unavailable` recebem o MESMO 202 sem envio — estrito e mais que estrito', async () => {
    for (const verdict of ['skipped', 'failed', 'unavailable'] as const) {
      const h = harness({ captcha: verdict });
      const out = await request(h, '(98) 98877-0142');
      expect(out.challengeId).toMatch(UUID);
      expect(h.created).toHaveLength(0);
      expect(h.messenger?.sentMessages).toHaveLength(0);
    }
  });

  it('captcha `passed` grava o desafio (HMAC, canal, hash do IP) e envia codigo + nome da rede', async () => {
    const h = harness();
    const out = await request(h, '(98) 98877-0142');
    expect(h.created).toHaveLength(1);
    const row = h.created[0];
    expect(row).toMatchObject({
      id: out.challengeId,
      tenantId: 'tenant-a',
      branchId: 'branch-1',
      phoneE164: '+5598988770142',
      channel: 'FAKE',
      expiresAt: new Date(NOW.getTime() + 5 * 60_000),
    });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.sourceIpHash).toMatch(/^[0-9a-f]{64}$/);
    const sent = h.messenger!.sentMessages[0];
    expect(sent).toMatchObject({
      toE164: '+5598988770142',
      networkName: 'Rede Sabor',
      idempotencyKey: out.challengeId,
      expiresInMinutes: 5,
    });
    expect(sent.code).toMatch(/^\d{6}$/);
    // O hash gravado e HMAC(segredo, challengeId:code) — e o codigo NAO esta no banco.
    expect(row.codeHash).toBe(hashOtpCode(SECRET, out.challengeId, sent.code));
    expect(JSON.stringify(row)).not.toContain(sent.code);
  });

  it('telefone invalido (fixo, estrangeiro, lixo) recebe 202 com challengeId aleatorio e nada acontece', async () => {
    const h = harness();
    for (const phone of ['(11) 3333-4444', '+1 415 555 0142', 'abc']) {
      const out = await request(h, phone);
      expect(out.challengeId).toMatch(UUID);
    }
    expect(h.created).toHaveLength(0);
    expect(h.captcha).toBeDefined();
    expect(h.messenger?.sentMessages).toHaveLength(0);
  });

  it('tres grafias do mesmo telefone sao UMA chave: 3 codigos saem, o quarto (outra grafia) e recusado em silencio', async () => {
    const h = harness();
    await request(h, '(98) 98877-0142', '203.0.113.1');
    await request(h, '5598988770142', '203.0.113.2');
    await request(h, '+55 98 98877 0142', '203.0.113.3');
    expect(h.messenger?.sentMessages).toHaveLength(3);
    const out = await request(h, '98988770142', '203.0.113.4');
    expect(out.challengeId).toMatch(UUID);
    expect(h.messenger?.sentMessages).toHaveLength(3);
    expect(h.created).toHaveLength(3);
    // E todas gravadas com a MESMA forma canonica.
    expect(new Set(h.created.map((row) => row.phoneE164))).toEqual(
      new Set(['+5598988770142']),
    );
  });

  it('reemissao SUPERSEDE todo desafio vivo do mesmo telefone na REDE (sem branchId: o desafio e da pessoa, nao da filial)', async () => {
    const h = harness();
    await request(h, '(98) 98877-0142');
    await request(h, '(98) 98877-0142', '203.0.113.9');
    expect(h.otp.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        phoneE164: '+5598988770142',
        consumedAt: null,
        supersededAt: null,
      },
      data: { supersededAt: NOW },
    });
    // Um `branchId` aqui deixaria N codigos vivos por telefone numa rede com
    // N filiais publicando (revisao adversarial 1b, M4).
    const supersedes = h.otp.updateMany.mock.calls.filter(
      ([args]) =>
        'supersededAt' in (args as { data: Record<string, unknown> }).data,
    );
    expect(supersedes).toHaveLength(2);
    for (const [args] of supersedes) {
      expect(
        (args as { where: Record<string, unknown> }).where,
      ).not.toHaveProperty('branchId');
    }
  });

  it('teto por IP: 20 em 10 min, o 21o nao envia (202 igual)', async () => {
    const h = harness();
    for (let i = 0; i < 20; i += 1) {
      // Telefones diferentes para nao bater no teto por telefone.
      await request(
        h,
        `+5598988${String(770100 + i).padStart(6, '0')}`,
        '203.0.113.7',
      );
    }
    expect(h.messenger?.sentMessages).toHaveLength(20);
    await request(h, '+5598988779999', '203.0.113.7');
    expect(h.messenger?.sentMessages).toHaveLength(20);
  });

  it('o teto GLOBAL acompanha o numero canonico entre tenants sem PII na chave', async () => {
    const quota = new MemoryQuoteQuotaStore();
    const reserve = jest.spyOn(quota, 'reserve');
    const h = harness({ store: quota });
    for (const [i, phone] of [
      '(98) 98877-0142',
      '5598988770142',
      '+55 98 98877 0142',
      '98988770142',
    ].entries()) {
      const out = await h.service.request(
        { ...STORE, tenantId: `tenant-${i}`, branchId: `branch-${i}` },
        { phone, captchaToken: 'tok', ip: '203.0.113.7', now: NOW },
      );
      expect(out.challengeId).toMatch(UUID);
    }
    expect(h.created).toHaveLength(3);
    expect(h.messenger?.sentMessages).toHaveLength(3);
    const global = reserve.mock.calls.filter(([key]) =>
      key.includes('global-phone:'),
    );
    expect(new Set(global.map(([key]) => key)).size).toBe(2);
    for (const [key] of global) {
      expect(key).toMatch(
        /^closed:otp:global-phone:(10m|24h):v1:[a-f0-9]{64}$/,
      );
      expect(key).not.toContain('98988770142');
      expect(key).not.toContain('tenant-');
    }
  });

  it('o teto GLOBAL de 24 h continua valendo depois que as janelas curtas reabrem', async () => {
    jest.useFakeTimers({ now: NOW });
    try {
      const h = harness();
      for (let i = 0; i < 11; i += 1) {
        if (i > 0 && i % 3 === 0) jest.advanceTimersByTime(600_001);
        await h.service.request(
          { ...STORE, tenantId: `tenant-${i}`, branchId: `branch-${i}` },
          {
            phone: '+5598988770142',
            captchaToken: 'tok',
            ip: '203.0.113.7',
            now: NOW,
          },
        );
      }
      expect(h.created).toHaveLength(10);
      expect(h.messenger?.sentMessages).toHaveLength(10);
    } finally {
      jest.useRealTimers();
    }
  });

  it('Redis degradado especificamente na reserva GLOBAL nao cria nem envia codigo', async () => {
    const quota = new MemoryQuoteQuotaStore();
    const reserve = quota.reserve.bind(quota);
    jest.spyOn(quota, 'reserve').mockImplementation((key, limit, windowMs) =>
      key.includes('global-phone:')
        ? Promise.resolve({
            allowed: true,
            used: 1,
            limit,
            resetInMs: windowMs,
            degraded: true,
          })
        : reserve(key, limit, windowMs),
    );
    const h = harness({ store: quota });
    expect((await request(h, '+5598988770142')).challengeId).toMatch(UUID);
    expect(h.created).toHaveLength(0);
    expect(h.messenger?.sentMessages).toHaveLength(0);
  });

  it('teto por filial (publicOtpHourlyCap) e orcamento do tenant: esgotar o tenant acende o sinal e ainda responde 202', async () => {
    const h = harness({
      config: configService({ CUSTOMER_OTP_DAILY_BUDGET: 2 }),
    });
    await request(h, '+5598988770001', '203.0.113.1');
    await request(h, '+5598988770002', '203.0.113.2');
    expect(h.messenger?.sentMessages).toHaveLength(2);
    const out = await request(h, '+5598988770003', '203.0.113.3');
    expect(out.challengeId).toMatch(UUID);
    expect(h.messenger?.sentMessages).toHaveLength(2);
    expect(h.customerOtpBudgetExhausted).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', branchId: 'branch-1' },
      { budget: 2, resetInMs: expect.any(Number) as unknown },
    );
  });

  it('Redis degradado (contador por processo) recusa em silencio: nada e enviado', async () => {
    const degraded = {
      reserve: jest.fn().mockResolvedValue({
        allowed: true,
        used: 1,
        limit: 20,
        resetInMs: 1,
        degraded: true,
      }),
      peek: jest
        .fn()
        .mockResolvedValue({ used: 0, resetInMs: 0, degraded: true }),
      close: jest.fn(),
    } as QuoteQuotaStore;
    const h = harness({ store: degraded });
    const out = await request(h, '(98) 98877-0142');
    expect(out.challengeId).toMatch(UUID);
    expect(h.created).toHaveLength(0);
  });

  it('sem provedor (noop/ausente) responde 202 sem gravar; provedor que cai grava e responde 202', async () => {
    const semProvedor = harness({ messenger: null });
    await request(semProvedor, '(98) 98877-0142');
    expect(semProvedor.created).toHaveLength(0);

    const caiu = new FakeMessenger();
    caiu.failNextWith(new Error('provedor caiu'));
    const h = harness({ messenger: caiu });
    const out = await request(h, '(98) 98877-0142');
    expect(out.challengeId).toMatch(UUID);
    expect(h.created).toHaveLength(1);
  });
});

describe('StoreCustomerOtpService.verify — 400 uniforme', () => {
  const challengeId = '11111111-2222-4333-8444-555555555555';
  const code = '048213';
  function challenge(overrides: Record<string, unknown> = {}) {
    return {
      id: challengeId,
      phoneE164: '+5598988770142',
      codeHash: hashOtpCode(SECRET, challengeId, code),
      expiresAt: new Date(NOW.getTime() + 60_000),
      attempts: 0,
      consumedAt: null,
      supersededAt: null,
      ...overrides,
    };
  }
  const invalid = {
    status: 400,
    response: { code: STORE_CUSTOMER_CODES.OTP_INVALID },
  };

  it('desafio desconhecido, vencido, consumido, substituido ou esgotado: o MESMO 400', async () => {
    const cases = [
      null,
      challenge({ expiresAt: NOW }),
      challenge({ consumedAt: new Date(NOW.getTime() - 1) }),
      challenge({ supersededAt: new Date(NOW.getTime() - 1) }),
      challenge({ attempts: OTP_MAX_ATTEMPTS }),
    ];
    for (const row of cases) {
      const h = harness({ challenge: row });
      await expect(
        h.service.verify(STORE, { challengeId, code, now: NOW }),
      ).rejects.toMatchObject(invalid);
      expect(h.loginVerified).not.toHaveBeenCalled();
    }
  });

  it('codigo errado gasta uma vaga por CAS — `attempts < 5` DENTRO do where, ANTES de comparar — e responde o mesmo 400', async () => {
    const h = harness({ challenge: challenge() });
    await expect(
      h.service.verify(STORE, { challengeId, code: '000000', now: NOW }),
    ).rejects.toMatchObject(invalid);
    expect(h.otp.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-1',
        id: challengeId,
        consumedAt: null,
        supersededAt: null,
        expiresAt: { gt: NOW },
        attempts: { lt: OTP_MAX_ATTEMPTS },
      },
      data: { attempts: { increment: 1 } },
    });
    expect(h.state.row?.attempts).toBe(1);
    // Cinco erros humanos, um atras do outro: a sexta tentativa nem compara.
    for (let i = 0; i < 4; i += 1) {
      await expect(
        h.service.verify(STORE, { challengeId, code: '000000', now: NOW }),
      ).rejects.toMatchObject(invalid);
    }
    expect(h.state.row?.attempts).toBe(OTP_MAX_ATTEMPTS);
    await expect(
      h.service.verify(STORE, { challengeId, code, now: NOW }),
    ).rejects.toMatchObject(invalid);
    expect(h.loginVerified).not.toHaveBeenCalled();
  });

  /*
   * A CATRACA E ATOMICA (revisao adversarial 1b, M1). Antes, o servico lia
   * `attempts`, comparava o hash e SO DEPOIS incrementava: duzentas
   * requisicoes paralelas (cada uma de um IP, porque o @Throttle e por IP)
   * liam todas `attempts = 0` e comparavam todas — duzentos palpites num
   * desafio cuja promessa e cinco. Aqui as seis leem a MESMA linha velha
   * (`findFirst` devolve copia com `attempts: 0`), entao a pre-checagem
   * deixa as seis passarem; quem limita e o CAS. O numero de hashes
   * comparados e, por construcao do servico, o numero de CAS concedidos.
   */
  it('CATRACA ATOMICA: seis verify em paralelo no mesmo desafio comparam no maximo cinco codigos; o sexto perde o CAS e recebe o mesmo 400', async () => {
    const h = harness({ challenge: challenge() });
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, (_, i) =>
        h.service.verify(STORE, {
          challengeId,
          code: String(100_000 + i),
          now: NOW,
        }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual(Array(6).fill('rejected'));
    for (const r of results) {
      expect((r as PromiseRejectedResult).reason).toMatchObject(invalid);
    }
    const grants = await Promise.all(
      h.otp.updateMany.mock.results.map(
        (r) => r.value as Promise<{ count: number }>,
      ),
    );
    expect(grants.filter((g) => g.count === 1)).toHaveLength(OTP_MAX_ATTEMPTS);
    expect(grants.filter((g) => g.count === 0)).toHaveLength(1);
    expect(h.state.row?.attempts).toBe(OTP_MAX_ATTEMPTS);
    // Todas as seis leram a linha velha: a pre-checagem NAO foi o que barrou.
    expect(h.otp.findFirst).toHaveBeenCalledTimes(
      6 + grants.filter((g) => g.count === 1).length,
    );
    expect(h.loginVerified).not.toHaveBeenCalled();
  });

  it('a trava do telefone decide pela RELEITURA de attempts, nao pela linha velha: cinco erros paralelos travam o numero', async () => {
    const store = new MemoryQuoteQuotaStore();
    // Tres desafios, cada um esgotado por cinco erros SIMULTANEOS a partir de
    // attempts = 0 — com a decisao pela linha velha (`0 + 1 >= 5`) nenhum
    // deles registraria esgotamento e o telefone nunca travaria.
    for (let i = 0; i < 3; i += 1) {
      const h = harness({ store, challenge: challenge() });
      await Promise.allSettled(
        Array.from({ length: 5 }, (_, j) =>
          h.service.verify(STORE, {
            challengeId,
            code: String(200_000 + j),
            now: NOW,
          }),
        ),
      );
      expect(h.state.row?.attempts).toBe(OTP_MAX_ATTEMPTS);
    }
    const h = harness({ store });
    await request(h, '(98) 98877-0142');
    expect(h.created).toHaveLength(0);
    expect(h.messenger?.sentMessages).toHaveLength(0);
  });

  it('LOCKOUT: 3 desafios esgotados na hora travam o telefone por 24 h — o request seguinte nao envia', async () => {
    const store = new MemoryQuoteQuotaStore();
    // Tres desafios no 5o erro (attempts 4 → 5).
    for (let i = 0; i < 3; i += 1) {
      const h = harness({
        store,
        challenge: challenge({ attempts: OTP_MAX_ATTEMPTS - 1 }),
      });
      await expect(
        h.service.verify(STORE, { challengeId, code: '000000', now: NOW }),
      ).rejects.toMatchObject(invalid);
    }
    const h = harness({ store });
    const out = await request(h, '(98) 98877-0142');
    expect(out.challengeId).toMatch(UUID);
    expect(h.created).toHaveLength(0);
    expect(h.messenger?.sentMessages).toHaveLength(0);
    // Outro telefone continua entrando: a trava e do numero, nao da filial.
    await request(h, '+5598988770001', '203.0.113.2');
    expect(h.messenger?.sentMessages).toHaveLength(1);
  });

  it('codigo certo consome o desafio por CAS DENTRO da transacao da conta e devolve a sessao', async () => {
    const h = harness({ challenge: challenge() });
    const tx = {
      storeCustomerOtp: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    h.loginVerified.mockImplementation(
      async (input: { beforeIssue: (tx: unknown) => Promise<void> }) => {
        await input.beforeIssue(tx);
        return {
          sessionToken: 'token',
          account: {
            name: null,
            phoneMasked: '+55 98 •••••-0142',
            since: 'x',
            isNew: true,
          },
          reactivated: false,
        };
      },
    );
    const out = await h.service.verify(STORE, {
      challengeId,
      code,
      privacyNoticeVersion: '2026-09-29',
      now: NOW,
    });
    expect(out.sessionToken).toBe('token');
    expect(h.loginVerified).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        branchId: 'branch-1',
        phoneE164: '+5598988770142',
        privacyNoticeVersion: '2026-09-29',
        rotateSessionId: null,
      }),
    );
    expect(tx.storeCustomerOtp.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-1',
        id: challengeId,
        consumedAt: null,
        supersededAt: null,
        expiresAt: { gt: NOW },
      },
      data: { consumedAt: NOW },
    });
  });

  it('dois verify simultaneos com o mesmo codigo: o segundo perde o CAS e recebe o 400 uniforme', async () => {
    const h = harness({ challenge: challenge() });
    const tx = {
      storeCustomerOtp: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    h.loginVerified.mockImplementation(
      async (input: { beforeIssue: (tx: unknown) => Promise<void> }) => {
        await input.beforeIssue(tx);
        throw new Error('nao deveria emitir sessao');
      },
    );
    await expect(
      h.service.verify(STORE, { challengeId, code, now: NOW }),
    ).rejects.toMatchObject(invalid);
  });

  it('aceita o codigo assinado pela chave ANTERIOR durante a rotacao do keyring', async () => {
    const h = harness({
      challenge: challenge({
        codeHash: hashOtpCode('chave-antiga', challengeId, code),
      }),
      config: configService({
        PUBLIC_STORE_TOKEN_SECRET: SECRET,
        PUBLIC_STORE_TOKEN_SECRET_PREVIOUS: 'chave-antiga',
      }),
    });
    h.loginVerified.mockResolvedValue({
      sessionToken: 't',
      account: { name: null, phoneMasked: 'm', since: 's', isNew: false },
      reactivated: false,
    });
    await expect(
      h.service.verify(STORE, { challengeId, code, now: NOW }),
    ).resolves.toMatchObject({ sessionToken: 't' });
  });

  it('passa a sessao do Bearer apresentado para a rotacao', async () => {
    const h = harness({ challenge: challenge() });
    h.resolveSession.mockResolvedValue({
      accountId: 'conta',
      sessionId: 'sessao-velha',
    });
    h.loginVerified.mockResolvedValue({
      sessionToken: 't',
      account: { name: null, phoneMasked: 'm', since: 's', isNew: false },
      reactivated: false,
    });
    await h.service.verify(STORE, {
      challengeId,
      code,
      authorization: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789',
      now: NOW,
    });
    expect(h.loginVerified).toHaveBeenCalledWith(
      expect.objectContaining({ rotateSessionId: 'sessao-velha' }),
    );
  });
});
