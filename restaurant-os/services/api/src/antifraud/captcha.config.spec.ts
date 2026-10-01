import { CAPTCHA_ENV, resolveCaptchaSetup } from './captcha.config';

/**
 * A CONFIGURAÇÃO DO CAPTCHA — os três estados, e por que "meio configurado"
 * não pode virar "desligado".
 *
 * O defeito que este arquivo prende é o mais barato de escrever e o mais caro
 * de descobrir: uma leitura de env que usa `??` e cai para desligado quando
 * qualquer peça falta. Com ele, o operador declara o provedor, erra o nome da
 * env do segredo, o deploy sobe verde, o painel diz que o captcha está no ar e
 * o checkout continua aberto para robô. Ninguém descobre até o chargeback.
 */
function read(values: Record<string, unknown>) {
  return (key: string) => values[key];
}

const COMPLETO = {
  [CAPTCHA_ENV.provider]: 'turnstile',
  [CAPTCHA_ENV.secret]: 'segredo-de-verdade',
  [CAPTCHA_ENV.siteKey]: 'chave-publica-do-site',
  [CAPTCHA_ENV.hostnames]: 'loja.example.com',
};

describe('captcha do checkout publico: configuracao', () => {
  it.each([
    CAPTCHA_ENV.provider,
    CAPTCHA_ENV.secret,
    CAPTCHA_ENV.siteKey,
    CAPTCHA_ENV.hostnames,
  ])('recusa tipos nao textuais em %s sem coerção nem fallback off', (key) => {
    for (const value of [true, 123, null, {}, ['loja.example.com']]) {
      expect(resolveCaptchaSetup(read({ ...COMPLETO, [key]: value }))).toEqual({
        status: 'misconfigured',
        missing: [key],
      });
    }
    expect(resolveCaptchaSetup(read({ [key]: 123 }))).toEqual({
      status: 'misconfigured',
      missing: [key],
    });
  });
  it.each([
    '',
    '*.example.com',
    'https://loja.example.com',
    'loja.example.com:443',
    'loja.example.com/path',
  ])('recusa host ausente ou nao exato: %s', (hostnames) => {
    expect(
      resolveCaptchaSetup(
        read({ ...COMPLETO, [CAPTCHA_ENV.hostnames]: hostnames }),
      ),
    ).toEqual({ status: 'misconfigured', missing: [CAPTCHA_ENV.hostnames] });
  });
  it('normaliza apenas os hosts explicitamente configurados', () => {
    const setup = resolveCaptchaSetup(
      read({
        ...COMPLETO,
        [CAPTCHA_ENV.hostnames]:
          ' Loja.Example.com, localhost,loja.example.com ',
      }),
    );
    expect(setup.status === 'on' && setup.config.allowedHostnames).toEqual([
      'loja.example.com',
      'localhost',
    ]);
  });
  it('sem nenhuma env, o captcha fica desligado', () => {
    // O caminho de quem sobe o repositorio hoje. Ele precisa continuar
    // funcionando, ou a defesa nova quebra todo mundo que nao a pediu.
    expect(resolveCaptchaSetup(read({}))).toEqual({ status: 'off' });
  });

  it('espaco em branco conta como ausente, e nao como declarado', () => {
    const setup = resolveCaptchaSetup(
      read({
        [CAPTCHA_ENV.provider]: '   ',
        [CAPTCHA_ENV.secret]: '',
      }),
    );
    // Um `.env` com `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER=` (valor vazio) e a forma
    // mais comum de "deixei preparado para depois". Tratar isso como declarado
    // derrubaria o boot de quem so deixou a linha comentada pela metade.
    expect(setup).toEqual({ status: 'off' });
  });

  it('com as tres envs, resolve o provedor e a URL de verificacao', () => {
    const setup = resolveCaptchaSetup(read(COMPLETO));

    expect(setup.status).toBe('on');
    if (setup.status !== 'on') throw new Error('esperava configurado');

    expect(setup.config.provider).toBe('turnstile');
    expect(setup.config.secret).toBe('segredo-de-verdade');
    expect(setup.config.siteKey).toBe('chave-publica-do-site');
    // A URL vem da TABELA do provedor declarado, nunca de uma env: um endereco
    // de verificacao configuravel seria um jeito de apontar a prova do captcha
    // para um servidor que responde "sim" para tudo.
    expect(setup.config.verifyUrl).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    );
  });

  it('cada provedor tem a sua propria URL', () => {
    const setup = resolveCaptchaSetup(
      read({ ...COMPLETO, [CAPTCHA_ENV.provider]: 'recaptcha' }),
    );
    if (setup.status !== 'on') throw new Error('esperava configurado');
    expect(setup.config.verifyUrl).toContain('google.com/recaptcha');
  });

  it.each([
    [CAPTCHA_ENV.secret, { ...COMPLETO, [CAPTCHA_ENV.secret]: undefined }],
    [CAPTCHA_ENV.siteKey, { ...COMPLETO, [CAPTCHA_ENV.siteKey]: undefined }],
    [CAPTCHA_ENV.provider, { ...COMPLETO, [CAPTCHA_ENV.provider]: undefined }],
  ])('faltando %s, o estado e misconfigured e nomeia a env', (falta, envs) => {
    const setup = resolveCaptchaSetup(read(envs));

    expect(setup.status).toBe('misconfigured');
    if (setup.status !== 'misconfigured') throw new Error('esperava erro');
    // A env que falta e NOMEADA: um erro de boot que diz "captcha invalido" sem
    // dizer qual peca falta manda o operador procurar no escuro.
    expect(setup.missing).toContain(falta);
  });

  it('provedor escrito errado e misconfigured, e NUNCA desligado', () => {
    // Este e o caso que mais se parece com um acidente inofensivo — um typo — e
    // e o que teria o pior desfecho se caisse para desligado, porque as tres
    // envs estao la e tudo indica que a defesa esta no ar.
    const setup = resolveCaptchaSetup(
      read({ ...COMPLETO, [CAPTCHA_ENV.provider]: 'hcaptcha' }),
    );

    expect(setup.status).toBe('misconfigured');
  });

  it.each(['public.key', 'a'.repeat(201), 'chave com espaco'])(
    'recusa chave publica que o descriptor do cliente nao aceita: %s',
    (siteKey) => {
      expect(
        resolveCaptchaSetup(
          read({ ...COMPLETO, [CAPTCHA_ENV.siteKey]: siteKey }),
        ),
      ).toEqual({
        status: 'misconfigured',
        missing: [CAPTCHA_ENV.siteKey],
      });
    },
  );

  it('nao adivinha chave a partir de outra env', () => {
    // Nenhum fallback: uma instalacao com credencial de OUTRO produto no
    // ambiente nao pode ligar o captcha sozinha. Chave adivinhada errado
    // produz o pior estado — o provedor recusa todo token e a loja para de
    // vender sem que ninguem entenda por que.
    const setup = resolveCaptchaSetup(
      read({
        [CAPTCHA_ENV.provider]: 'turnstile',
        TURNSTILE_SECRET: 'segredo-de-outro-lugar',
        RECAPTCHA_SECRET_KEY: 'outro-ainda',
        [CAPTCHA_ENV.siteKey]: 'chave-publica-do-site',
      }),
    );

    expect(setup.status).toBe('misconfigured');
    if (setup.status !== 'misconfigured') throw new Error('esperava erro');
    expect(setup.missing).toEqual([CAPTCHA_ENV.secret]);
  });

  describe('tempo de espera pelo provedor', () => {
    function timeout(raw: unknown) {
      const setup = resolveCaptchaSetup(
        read({ ...COMPLETO, [CAPTCHA_ENV.timeoutMs]: raw }),
      );
      if (setup.status !== 'on') throw new Error('esperava configurado');
      return setup.config.timeoutMs;
    }

    it('ausente cai no padrao de tres segundos', () => {
      expect(timeout(undefined)).toBe(3_000);
    });

    it('aceita o numero normalizado pelo schema sem coagir outros tipos', () => {
      expect(timeout(3_500)).toBe(3_500);
      expect(timeout(1)).toBe(500);
      expect(timeout(600_000)).toBe(10_000);
      for (const invalid of [true, false, {}, [], Number.NaN, Infinity, -5])
        expect(timeout(invalid)).toBe(3_000);
    });

    it('valor ilegivel cai no padrao em vez de derrubar o boot', () => {
      // Errar o tempo de espera e imprecisao; errar a chave e buraco de
      // seguranca. So o segundo merece parar o deploy.
      expect(timeout('depressa')).toBe(3_000);
      expect(timeout('-5')).toBe(3_000);
    });

    it('valor absurdo e limitado nas duas pontas', () => {
      // O piso impede que toda verificacao vire `unavailable` e a politica de
      // indisponibilidade decida tudo — o captcha viraria decoracao.
      expect(timeout('1')).toBe(500);
      // O teto existe porque o cliente esta parado na tela de pagamento.
      expect(timeout('600000')).toBe(10_000);
    });
  });

  describe('IP do cliente para o provedor', () => {
    function sendIp(raw: unknown) {
      const setup = resolveCaptchaSetup(
        read({ ...COMPLETO, [CAPTCHA_ENV.sendRemoteIp]: raw }),
      );
      if (setup.status !== 'on') throw new Error('esperava configurado');
      return setup.config.sendRemoteIp;
    }

    it('nao envia por padrao', () => {
      // IP e dado pessoal sob a LGPD e o repositorio ja trata assim (o ticket
      // guarda hash com sal por filial, nunca o endereco). Mandar o IP a um
      // terceiro e decisao explicita, nao efeito colateral de ligar o captcha.
      expect(sendIp(undefined)).toBe(false);
    });

    it('so envia com a declaracao textual "true"', () => {
      expect(sendIp('true')).toBe(true);
      expect(sendIp('1')).toBe(false);
      expect(sendIp('yes')).toBe(false);
    });

    it('aceita boolean normalizado sem habilitar valores apenas truthy', () => {
      expect(sendIp(true)).toBe(true);
      for (const value of [false, 1, {}, [], 'false', 'TRUE'])
        expect(sendIp(value)).toBe(false);
    });
  });
});
