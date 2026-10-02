import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { validateEnv } from '../config/env.schema';
import {
  SYNTHETIC_MONITOR_ADMISSION_ENV,
  SyntheticMonitorAdmission,
  isSyntheticCanaryShape,
  resolveSyntheticMonitorAdmission,
} from './synthetic-monitor-admission';

/**
 * A ADMISSAO DO CANARIO, ISOLADA (D6, 02/10/2026).
 *
 * O que este arquivo prova sem subir controller: os tres estados da config
 * (desligada, invalida = desligada, ligada), e cada trava de `admits` falhando
 * SOZINHA enquanto as outras passam — uma trava que so falha junto com outra
 * nao esta sendo medida. O caso do controller (o captcha que deixa de ser
 * chamado, e so ele) mora em `public-order-admissao-do-canario.spec.ts`.
 */

const SECRET = 'segredo-do-canario-'.padEnd(48, 'x');
const SLUG = 'monitorsintetico';

function admission(values: Record<string, unknown>) {
  return new SyntheticMonitorAdmission({
    get: (key: string) => values[key],
  } as unknown as ConfigService);
}

const ligada = () =>
  admission({
    [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: SECRET,
    [SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug]: SLUG,
  });

const pedidoDoCanario = {
  storeSlug: SLUG,
  header: SECRET,
  canaryShape: true,
};

/** O corpo que `synthetic-monitor/src/core.mjs` monta, campo a campo. */
const corpoDoRobo = {
  fulfillment: 'PICKUP',
  paymentIntent: 'CASH_ON_DELIVERY',
};

describe('resolveSyntheticMonitorAdmission', () => {
  it('sem as duas envs a admissao nao existe', () => {
    expect(resolveSyntheticMonitorAdmission(() => undefined)).toEqual({
      status: 'off',
    });
    expect(resolveSyntheticMonitorAdmission(() => '  ')).toEqual({
      status: 'off',
    });
  });

  it('meia, curta ou com slug fora do formato e INVALIDA — e invalida nunca admite', () => {
    const read = (values: Record<string, unknown>) => (key: string) =>
      values[key];
    expect(
      resolveSyntheticMonitorAdmission(
        read({ [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: SECRET }),
      ),
    ).toEqual({
      status: 'invalid',
      problems: [SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug],
    });
    expect(
      resolveSyntheticMonitorAdmission(
        read({
          [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: 'curto',
          [SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug]: 'Slug Errado',
        }),
      ),
    ).toEqual({
      status: 'invalid',
      problems: [
        SYNTHETIC_MONITOR_ADMISSION_ENV.secret,
        SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug,
      ],
    });
    const meia = admission({
      [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: SECRET,
    });
    expect(meia.enabled).toBe(false);
    expect(meia.admits(pedidoDoCanario)).toBe(false);
  });

  it('ligada guarda so o digest, nunca o segredo cru', () => {
    const setup = resolveSyntheticMonitorAdmission((key) =>
      key === SYNTHETIC_MONITOR_ADMISSION_ENV.secret ? SECRET : SLUG,
    );
    expect(setup.status).toBe('on');
    expect(JSON.stringify(setup)).not.toContain(SECRET);
  });
});

describe('isSyntheticCanaryShape — lista POSITIVA do formato do robo (achado m3)', () => {
  it('o corpo do robo e o canario', () => {
    expect(isSyntheticCanaryShape(corpoDoRobo)).toBe(true);
  });

  it.each([
    ['cartao na entrega', { paymentIntent: 'CARD_ON_DELIVERY' }],
    ['Pix na entrega', { paymentIntent: 'PIX_ON_DELIVERY' }],
    ['vale na entrega', { paymentIntent: 'VOUCHER_ON_DELIVERY' }],
    ['Pix online', { paymentIntent: 'PIX_ONLINE' }],
    ['cartao online', { paymentIntent: 'CARD_ONLINE' }],
    ['intencao que ainda nao existe', { paymentIntent: 'WALLET_ONLINE' }],
    ['entrega', { fulfillment: 'DELIVERY' }],
    ['mesa', { fulfillment: 'TABLE' }],
    ['agendado', { scheduledFor: '2026-10-03T15:00:00.000Z' }],
    ['com cartao', { card: { token: 't' } }],
    ['com token de mesa', { tableToken: 'mesa-1' }],
    ['com contexto de mesa', { tableContextRef: 'ctx' }],
  ])('%s nao e o canario', (_label, patch) => {
    expect(isSyntheticCanaryShape({ ...corpoDoRobo, ...patch })).toBe(false);
  });
});

describe('SyntheticMonitorAdmission.admits — cada trava, sozinha', () => {
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
  });

  it('admite o canario: segredo certo, slug-sentinela, na entrega, para agora', () => {
    expect(ligada().admits(pedidoDoCanario)).toBe(true);
    // Auditavel: um evento por admissao, sem segredo, sem slug, sem IP.
    expect(log).toHaveBeenCalledTimes(1);
    const line = String((log.mock.calls as unknown[][])[0][0]);
    expect(JSON.parse(line)).toEqual({
      event: 'synthetic_monitor.admitted',
      route: 'public-order.create',
      replaces: 'captcha',
    });
    expect(line).not.toContain(SECRET);
    expect(line).not.toContain(SLUG);
  });

  it('admitido com a origem PSEUDONIMA para auditoria, nunca o IP (achado m4)', () => {
    const comChave = admission({
      [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: SECRET,
      [SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug]: SLUG,
      LOG_PSEUDONYM_KEY: 'k'.repeat(32),
    });
    expect(
      comChave.admits({ ...pedidoDoCanario, sourceIp: '187.180.162.21' }),
    ).toBe(true);
    const line = String((log.mock.calls as unknown[][])[0][0]);
    const json = JSON.parse(line) as Record<string, unknown>;
    expect(json.sourceRef).toMatch(/^[0-9a-f]{24}$/);
    expect(line).not.toContain('187.180');
  });

  it.each([
    ['cabecalho ausente', { header: undefined }],
    ['cabecalho vazio', { header: '' }],
  ])(
    '%s (todo cliente de verdade): nao admite e NAO loga nada',
    (_label, patch) => {
      expect(ligada().admits({ ...pedidoDoCanario, ...patch })).toBe(false);
      expect(log).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['segredo errado', { header: `${SECRET}-errado` }, 'secret'],
    [
      'segredo com um caractere a menos',
      { header: SECRET.slice(0, -1) },
      'secret',
    ],
    ['cabecalho que nao e texto', { header: ['a', 'b'] }, 'secret'],
    ['cabecalho gigante', { header: 'x'.repeat(513) }, 'secret'],
    [
      'outra loja com o segredo certo',
      { storeSlug: 'loja-de-verdade' },
      'slug',
    ],
    ['pedido fora do formato do robo', { canaryShape: false }, 'shape'],
  ])(
    '%s: nao admite; a resposta nao muda, e o servidor registra o motivo fechado (m4)',
    (_label, patch, reason) => {
      expect(ligada().admits({ ...pedidoDoCanario, ...patch })).toBe(false);
      expect(log).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String((warn.mock.calls as unknown[][])[0][0]);
      expect(JSON.parse(line)).toEqual({
        event: 'synthetic_monitor.admission_refused',
        route: 'public-order.create',
        reason,
      });
      expect(line).not.toContain(SECRET);
    },
  );

  it('desligada (env ausente) nao admite nem o segredo "certo" — e o log diz `disabled`', () => {
    expect(admission({}).admits(pedidoDoCanario)).toBe(false);
    expect(log).not.toHaveBeenCalled();
    expect(
      JSON.parse(String((warn.mock.calls as unknown[][])[0][0])),
    ).toMatchObject({
      event: 'synthetic_monitor.admission_refused',
      reason: 'disabled',
    });
  });

  it('a recusa tem teto por janela: uma enxurrada de cabecalhos errados nao vira enxurrada de log', () => {
    const porta = ligada();
    for (let i = 0; i < 50; i += 1) {
      expect(porta.admits({ ...pedidoDoCanario, header: `errado-${i}` })).toBe(
        false,
      );
    }
    expect(warn).toHaveBeenCalledTimes(10);
  });
});

describe('env schema: a admissao anda em par e com segredo proprio', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };

  it('aceita as duas juntas ou nenhuma (vazio = ausente)', () => {
    expect(
      validateEnv({
        ...base,
        SYNTHETIC_MONITOR_ADMISSION_SECRET: SECRET,
        SYNTHETIC_MONITOR_STORE_SLUG: SLUG,
      }),
    ).toMatchObject({
      SYNTHETIC_MONITOR_ADMISSION_SECRET: SECRET,
      SYNTHETIC_MONITOR_STORE_SLUG: SLUG,
    });
    expect(() =>
      validateEnv({
        ...base,
        SYNTHETIC_MONITOR_ADMISSION_SECRET: '',
        SYNTHETIC_MONITOR_STORE_SLUG: '',
      }),
    ).not.toThrow();
  });

  it.each([
    [{ SYNTHETIC_MONITOR_ADMISSION_SECRET: SECRET }],
    [{ SYNTHETIC_MONITOR_STORE_SLUG: SLUG }],
    [
      {
        SYNTHETIC_MONITOR_ADMISSION_SECRET: 'curto',
        SYNTHETIC_MONITOR_STORE_SLUG: SLUG,
      },
    ],
    [
      {
        SYNTHETIC_MONITOR_ADMISSION_SECRET: base.JWT_REFRESH_SECRET,
        SYNTHETIC_MONITOR_STORE_SLUG: SLUG,
      },
    ],
  ])('recusa o boot: %j', (extra) => {
    expect(() => validateEnv({ ...base, ...extra })).toThrow(
      /SYNTHETIC_MONITOR_/,
    );
  });
});
