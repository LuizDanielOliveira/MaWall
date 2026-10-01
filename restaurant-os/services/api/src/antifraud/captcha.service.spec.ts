import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { validateEnv } from '../config/env.schema';
import { CAPTCHA_ENV } from './captcha.config';
import {
  CaptchaService,
  captchaAdmission,
  type CaptchaVerdict,
} from './captcha.service';

/**
 * A VERIFICAÇÃO E A POLÍTICA — separadas de propósito, testadas separadas.
 *
 * A parte que fala com a rede tem um trabalho só: traduzir a resposta do
 * provedor em um dos quatro vereditos, sem decidir nada. A parte que decide é
 * uma função pura. Essa fronteira é o que permite afirmar, sem subir servidor e
 * sem rede, a regra que mais importa deste módulo: o que acontece quando o
 * provedor do captcha não responde.
 */

const ENV_LIGADO = {
  [CAPTCHA_ENV.provider]: 'turnstile',
  [CAPTCHA_ENV.secret]: 'segredo',
  [CAPTCHA_ENV.siteKey]: 'chave-site',
  [CAPTCHA_ENV.hostnames]: 'loja.example.com',
};

function servico(values: Record<string, string | undefined>) {
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
  return new CaptchaService(config);
}

function respostaDoProvedor(body: unknown, init: { ok?: boolean } = {}) {
  return {
    ok: init.ok ?? true,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('CaptchaService', () => {
  const fetchOriginal = global.fetch;
  let fetchFalso: jest.Mock;

  beforeEach(() => {
    fetchFalso = jest.fn();
    global.fetch = fetchFalso;
  });

  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  it('inicializa pelo Nest com o timeout numerico produzido por validateEnv', async () => {
    const validated = validateEnv({
      NODE_ENV: 'test',
      JWT_ACCESS_SECRET: 'local-test-only-access-secret-32chars',
      JWT_REFRESH_SECRET: 'local-test-only-refresh-secret-32chars',
      DATABASE_URL: 'postgresql://local@127.0.0.1:1/unreachable',
      ...ENV_LIGADO,
      [CAPTCHA_ENV.secret]: 'local-reproduction-only',
      [CAPTCHA_ENV.siteKey]: 'local-site-key',
      [CAPTCHA_ENV.timeoutMs]: '3500',
      [CAPTCHA_ENV.sendRemoteIp]: 'false',
    });
    expect(validated.PUBLIC_CHECKOUT_CAPTCHA_TIMEOUT_MS).toBe(3_500);
    const config = new ConfigService(validated);
    const module = await Test.createTestingModule({
      providers: [CaptchaService, { provide: ConfigService, useValue: config }],
    }).compile();
    try {
      const captcha = module.get(CaptchaService);
      expect(captcha.enabled).toBe(true);
      expect(captcha.publicDescriptor).toEqual({
        provider: 'turnstile',
        siteKey: 'local-site-key',
      });
      await expect(captcha.verify(undefined)).resolves.toBe('failed');
      expect(fetchFalso).not.toHaveBeenCalled();
    } finally {
      await module.close();
    }
  });

  describe('desligado', () => {
    it('devolve skipped e NAO chama o provedor', async () => {
      const captcha = servico({});

      await expect(captcha.verify('qualquer-token')).resolves.toBe('skipped');
      expect(captcha.enabled).toBe(false);
      // Sem env nao existe segredo: uma chamada aqui iria para o `siteverify`
      // com `secret` vazio e voltaria como recusa para todo cliente.
      expect(fetchFalso).not.toHaveBeenCalled();
    });

    it('nao publica descritor para a loja renderizar widget nenhum', () => {
      expect(servico({}).publicDescriptor).toBeNull();
    });
  });

  describe('configurado pela metade', () => {
    it('RECUSA O BOOT em vez de cair para desligado', () => {
      /*
       * A afirmacao central desta frente. Cair para desligado deixaria o
       * checkout aberto enquanto o deploy pareceu ligar a defesa — a falha mais
       * cara possivel, porque ela e invisivel exatamente para quem a causou.
       */
      expect(() => servico({ [CAPTCHA_ENV.provider]: 'turnstile' })).toThrow(
        /pela metade/i,
      );
    });

    it('o erro nomeia as envs que faltam', () => {
      expect(() => servico({ [CAPTCHA_ENV.provider]: 'turnstile' })).toThrow(
        new RegExp(CAPTCHA_ENV.secret),
      );
    });
  });

  describe('ligado', () => {
    it.each([
      { success: true },
      { success: true, hostname: 'evil.example.com', action: 'checkout' },
      {
        success: true,
        hostname: 'loja.example.com.evil.com',
        action: 'checkout',
      },
      { success: true, hostname: 'loja.example.com', action: 'customer-login' },
      { success: true, hostname: 'loja.example.com' },
    ])(
      'recusa prova bem sucedida de outro host/acao ou sem vinculo: %j',
      async (proof) => {
        fetchFalso.mockResolvedValue(respostaDoProvedor(proof));
        await expect(servico(ENV_LIGADO).verify('token')).resolves.toBe(
          'failed',
        );
      },
    );

    it('OTP exige sua propria acao, sem aceitar prova reaproveitada do checkout', async () => {
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'checkout',
        }),
      );
      await expect(
        servico(ENV_LIGADO).verify('token', undefined, 'customer-login'),
      ).resolves.toBe('failed');
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'customer-login',
        }),
      );
      await expect(
        servico(ENV_LIGADO).verify('novo-token', undefined, 'customer-login'),
      ).resolves.toBe('passed');
    });
    it('publica provedor e chave PUBLICA para a loja, e nunca o segredo', () => {
      const descritor = servico(ENV_LIGADO).publicDescriptor;

      expect(descritor).toEqual({
        provider: 'turnstile',
        siteKey: 'chave-site',
      });
      // O segredo nao pode aparecer em nada que atravesse a fronteira publica:
      // ele so existe dentro do processo e so viaja para o `siteverify`.
      expect(JSON.stringify(descritor)).not.toContain('segredo');
    });

    it('token ausente e failed, SEM ir a rede', async () => {
      const captcha = servico(ENV_LIGADO);

      await expect(captcha.verify(undefined)).resolves.toBe('failed');
      await expect(captcha.verify('   ')).resolves.toBe('failed');
      expect(fetchFalso).not.toHaveBeenCalled();
    });

    it('token gigante e failed ANTES da rede', async () => {
      const captcha = servico(ENV_LIGADO);

      // Sem este corte a rota anonima vira amplificador: o atacante manda
      // megabytes no campo e nos repassamos ao provedor, de graca, por
      // requisicao.
      await expect(captcha.verify('a'.repeat(4_097))).resolves.toBe('failed');
      expect(fetchFalso).not.toHaveBeenCalled();
    });

    it('manda segredo e token no corpo, para a URL do provedor', async () => {
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'checkout',
        }),
      );
      const captcha = servico(ENV_LIGADO);

      await captcha.verify('token-do-cliente');

      const [url, init] = fetchFalso.mock.calls[0] as [
        string,
        { body: URLSearchParams },
      ];
      expect(url).toContain('challenges.cloudflare.com');
      expect(init.body.get('secret')).toBe('segredo');
      expect(init.body.get('response')).toBe('token-do-cliente');
    });

    it('success true vira passed; success false vira failed', async () => {
      const captcha = servico(ENV_LIGADO);

      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'checkout',
        }),
      );
      await expect(captcha.verify('t')).resolves.toBe('passed');

      fetchFalso.mockResolvedValue(
        respostaDoProvedor({ success: false, 'error-codes': ['invalid'] }),
      );
      await expect(captcha.verify('t')).resolves.toBe('failed');
    });

    it('a string "true" NAO passa: contrato desconhecido e unavailable', async () => {
      // Adivinhar o contrato do provedor num caminho de seguranca e como nao ter
      // o caminho. Se o corpo mudar de forma, queremos cair na politica de
      // indisponibilidade — que sabe que pedido pode seguir sem a prova — e nao
      // aceitar por coincidencia de tipo.
      fetchFalso.mockResolvedValue(respostaDoProvedor({ success: 'true' }));

      await expect(servico(ENV_LIGADO).verify('t')).resolves.toBe(
        'unavailable',
      );
    });

    it('erro HTTP do provedor e unavailable, e nao failed', async () => {
      // 4xx/5xx aqui e problema NOSSO (segredo errado, corpo malformado).
      // Marcar como `failed` culparia quem esta com fome por erro de
      // configuracao nossa.
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({ success: false }, { ok: false }),
      );

      await expect(servico(ENV_LIGADO).verify('t')).resolves.toBe(
        'unavailable',
      );
    });

    it('queda de rede e unavailable, e nao derruba o pedido', async () => {
      fetchFalso.mockRejectedValue(
        Object.assign(new Error('aborted'), { name: 'AbortError' }),
      );

      await expect(servico(ENV_LIGADO).verify('t')).resolves.toBe(
        'unavailable',
      );
    });
  });

  describe('IP do cliente', () => {
    it('nao viaja por padrao', async () => {
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'checkout',
        }),
      );

      await servico(ENV_LIGADO).verify('t', '203.0.113.7');

      const [, init] = fetchFalso.mock.calls[0] as [
        string,
        { body: URLSearchParams },
      ];
      expect(init.body.get('remoteip')).toBeNull();
    });

    it('viaja quando o operador declarou explicitamente', async () => {
      fetchFalso.mockResolvedValue(
        respostaDoProvedor({
          success: true,
          hostname: 'loja.example.com',
          action: 'checkout',
        }),
      );

      await servico({
        ...ENV_LIGADO,
        [CAPTCHA_ENV.sendRemoteIp]: 'true',
      }).verify('t', '203.0.113.7');

      const [, init] = fetchFalso.mock.calls[0] as [
        string,
        { body: URLSearchParams },
      ];
      expect(init.body.get('remoteip')).toBe('203.0.113.7');
    });
  });
});

describe('captchaAdmission: a politica de admissao', () => {
  const casos: Array<[CaptchaVerdict, boolean, 'allow' | 'refuse']> = [
    // Quem nao configurou captcha nao pode ser barrado por ele — nos dois modos.
    ['skipped', false, 'allow'],
    ['skipped', true, 'allow'],
    ['passed', false, 'allow'],
    ['passed', true, 'allow'],
    // "O provedor disse que nao e gente" e recusa em qualquer modo.
    ['failed', false, 'refuse'],
    ['failed', true, 'refuse'],
  ];

  it.each(casos)(
    'veredito %s com strict=%s resulta em %s',
    (verdict, strict, esperado) => {
      expect(captchaAdmission(verdict, { strict })).toBe(esperado);
    },
  );

  describe('quando o provedor nao responde', () => {
    it('pedido que paga na entrega PASSA', () => {
      /*
       * Fail-open aqui e o mal menor, e o repositorio ja tomou essa decisao
       * antes (`RedisQuoteQuotaStore` cai para memoria em vez de fechar a
       * cotacao da plataforma). O pior caso de um robo que passa e um trote:
       * comida que a loja recusa na revisao, sem cartao de terceiro no meio.
       */
      expect(captchaAdmission('unavailable', { strict: false })).toBe('allow');
    });

    it('pagamento ONLINE e recusado', () => {
      /*
       * Aqui a conta inverte. O pior caso deixa de ser um trote e passa a ser
       * robo testando cartao roubado na conta do lojista — chargeback, taxa de
       * recusa e risco de o adquirente derrubar a conta. Uma janela de
       * indisponibilidade do captcha e exatamente quando esse ataque vale a
       * pena, e a loja continua vendendo pelas formas que nao tocam cartao.
       */
      expect(captchaAdmission('unavailable', { strict: true })).toBe('refuse');
    });
  });
});
