import { Logger } from '@nestjs/common';
import webpush from 'web-push';
import { createECDH, randomBytes } from 'node:crypto';
import * as publicRequests from '../security/public-https-download';
import { WebPushTransport } from './alert-push.transport';

/**
 * O CANAL DE AVISO TEM DE DIZER QUE ESTA DESLIGADO.
 *
 * Contexto que estes testes travam (15/08/2026): as tres variaveis VAPID nunca
 * existiram no servico de producao, o transporte nascia `configurado: false` e
 * NADA era escrito no arranque. Nenhum alerta operacional saiu para aparelho
 * nenhum, e nao havia um unico registro do fato — a mesma doenca do webhook do
 * Discord, so que na porta de saida do restaurante.
 *
 * Um canal de aviso quebrado que grita ainda e um problema. Quebrado e calado e
 * um problema que ninguem sabe que tem.
 */
describe('WebPushTransport', () => {
  function montar(env: Record<string, string | undefined>) {
    const config = {
      get: jest.fn((chave: string, padrao?: unknown) =>
        Object.prototype.hasOwnProperty.call(env, chave) ? env[chave] : padrao,
      ),
    };
    return new WebPushTransport(config as never);
  }

  const erro = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  const aviso = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  const info = jest.spyOn(Logger.prototype, 'log').mockImplementation();

  afterEach(() => jest.clearAllMocks());
  afterAll(() => jest.restoreAllMocks());

  function linhas(espiao: jest.SpyInstance): Record<string, unknown>[] {
    const calls = espiao.mock.calls as unknown[][];
    return calls.map(
      (chamada) => JSON.parse(String(chamada[0])) as Record<string, unknown>,
    );
  }

  it('em producao, canal sem chave grita em ERROR e nomeia as variaveis', () => {
    const transporte = montar({ NODE_ENV: 'production' });

    transporte.onModuleInit();

    expect(transporte.configurado).toBe(false);
    const [linha] = linhas(erro);
    expect(linha).toMatchObject({
      event: 'alert_push_channel_disabled',
      state: 'SEM_CHAVE',
      reason: 'VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT',
    });
    // ERROR e nao WARN: o painel de producao e lido com filtro de nivel, e um
    // alerta que nao alcanca ninguem some junto com o ruido de rotina em WARN.
    expect(aviso).not.toHaveBeenCalled();
  });

  it('fora de producao o mesmo fato sai como WARN — nunca em silencio', () => {
    const transporte = montar({ NODE_ENV: 'development' });

    transporte.onModuleInit();

    expect(erro).not.toHaveBeenCalled();
    expect(linhas(aviso)[0]).toMatchObject({
      event: 'alert_push_channel_disabled',
      state: 'SEM_CHAVE',
    });
  });

  /**
   * O log de SUCESSO existe para que a ausencia dele seja evidencia. Sem esta
   * linha, "nao achei nada no log" e indistinguivel de "nao procurei direito".
   */
  it('com o par de chaves valido, o arranque registra o canal pronto', () => {
    const chaves = webpush.generateVAPIDKeys();
    const transporte = montar({
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: chaves.publicKey,
      VAPID_PRIVATE_KEY: chaves.privateKey,
      VAPID_SUBJECT: 'mailto:dono@exemplo.com.br',
    });

    transporte.onModuleInit();

    expect(transporte.configurado).toBe(true);
    expect(transporte.diagnostico()).toEqual({
      estado: 'PRONTO',
      configurado: true,
      ausentes: [],
    });
    expect(linhas(info)[0]).toMatchObject({
      event: 'alert_push_channel_ready',
    });
    expect(erro).not.toHaveBeenCalled();
  });

  /**
   * `mailto:ops@mawall.local` e um dominio que nao existe. O canal funciona com
   * ele, mas o servico de push de cada navegador tem o direito de recusar a
   * entrega — e recusa aparelho por aparelho, meses depois. O default nao pode
   * comprar silencio.
   */
  it('assunto ausente nao desliga o canal, mas aparece no arranque', () => {
    const chaves = webpush.generateVAPIDKeys();
    const transporte = montar({
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: chaves.publicKey,
      VAPID_PRIVATE_KEY: chaves.privateKey,
    });

    transporte.onModuleInit();

    expect(transporte.configurado).toBe(true);
    expect(transporte.diagnostico().ausentes).toEqual(['VAPID_SUBJECT']);
    expect(linhas(aviso)[0]).toMatchObject({
      event: 'alert_push_channel_default_subject',
      reason: 'VAPID_SUBJECT',
    });
  });

  /**
   * Uma configuracao digitada errado nao pode fechar o restaurante.
   *
   * O caso e real e passa pelo schema: `VAPID_SUBJECT` exige apenas 5
   * caracteres, e o operador que digita `dono@exemplo.com.br` sem o `mailto:`
   * — o erro obvio de quem le "contato de quem opera o servico" — faz o
   * `web-push` recusar. Este construtor roda na injecao de dependencia: deixar
   * a excecao subir transformaria dois pontos faltando numa variavel de
   * NOTIFICACAO em "a API inteira nao sobe". O canal se declara morto, o
   * arranque grita, e o sistema continua atendendo mesa.
   */
  it('configuracao invalida derruba o canal, nunca o processo', () => {
    const chaves = webpush.generateVAPIDKeys();
    let transporte: WebPushTransport | null = null;

    expect(() => {
      transporte = montar({
        NODE_ENV: 'production',
        VAPID_PUBLIC_KEY: chaves.publicKey,
        VAPID_PRIVATE_KEY: chaves.privateKey,
        VAPID_SUBJECT: 'dono@exemplo.com.br',
      });
    }).not.toThrow();

    const vivo = transporte as unknown as WebPushTransport;
    vivo.onModuleInit();

    expect(vivo.configurado).toBe(false);
    expect(vivo.diagnostico().estado).toBe('CHAVE_INVALIDA');
    expect(linhas(erro)[0]).toMatchObject({
      event: 'alert_push_channel_invalid',
      state: 'CHAVE_INVALIDA',
      reason: 'VAPID_KEYPAIR_REJECTED',
    });
  });

  /**
   * Variavel declarada vazia e ausencia, nao configuracao. Uma linha em branco
   * colada no painel da plataforma produzia, antes, um canal "configurado" que
   * falhava a cada envio.
   */
  it('variavel em branco conta como ausente', () => {
    const transporte = montar({
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: '   ',
      VAPID_PRIVATE_KEY: '',
      VAPID_SUBJECT: 'mailto:dono@exemplo.com.br',
    });

    expect(transporte.configurado).toBe(false);
    expect(transporte.diagnostico().ausentes).toEqual([
      'VAPID_PUBLIC_KEY',
      'VAPID_PRIVATE_KEY',
    ]);
  });

  /** O diagnostico e publicado em `/health/ready`: so pode conter NOMES. */
  it('o diagnostico nunca carrega o valor de uma chave', () => {
    const chaves = webpush.generateVAPIDKeys();
    const transporte = montar({
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: chaves.publicKey,
      VAPID_PRIVATE_KEY: chaves.privateKey,
    });

    const serializado = JSON.stringify(transporte.diagnostico());

    expect(serializado).not.toContain(chaves.publicKey);
    expect(serializado).not.toContain(chaves.privateKey);
  });

  describe('delivery network boundary', () => {
    const body = {
      title: 'synthetic',
      body: 'private alert text',
      alertId: 'a',
      branchId: 'b',
      severity: 'CRITICAL',
    };
    const request = jest.spyOn(publicRequests, 'requestPublicHttps');

    function configured() {
      const keys = webpush.generateVAPIDKeys();
      return montar({
        VAPID_PUBLIC_KEY: keys.publicKey,
        VAPID_PRIVATE_KEY: keys.privateKey,
        VAPID_SUBJECT: 'mailto:test@example.com',
      });
    }

    function subscription(endpoint = 'https://push.example/subscription') {
      const clientKey = createECDH('prime256v1');
      clientKey.generateKeys();
      return {
        endpoint,
        p256dh: clientKey.getPublicKey().toString('base64url'),
        auth: randomBytes(16).toString('base64url'),
      };
    }

    it.each([
      'https://127.0.0.1/push',
      'https://[::ffff:7f00:1]/push',
      'http://169.254.169.254/push',
    ])(
      'blocks a stored private subscription %s without dispatch',
      async (endpoint) => {
        expect(await configured().enviar(subscription(endpoint), body)).toBe(
          'FALHOU',
        );
        expect(request).not.toHaveBeenCalled();
      },
    );

    it('uses real Web Push encryption and bounded public delivery', async () => {
      request.mockResolvedValue({ bytes: Buffer.alloc(0), contentType: null });
      expect(await configured().enviar(subscription(), body)).toBe('ENTREGUE');
      const [input, limits] = request.mock.calls[0];
      expect(input.method).toBe('POST');
      expect(input.url).toBe('https://push.example/subscription');
      expect(input.headers).toMatchObject({
        'Content-Encoding': 'aes128gcm',
        TTL: 900,
        Urgency: 'high',
      });
      expect(input.body).toBeInstanceOf(Buffer);
      expect(input.body?.includes(Buffer.from(body.body))).toBe(false);
      expect(limits).toEqual({ timeoutMs: 10_000, maxBytes: 64 * 1024 });
    });

    it.each([404, 410])(
      'keeps dead subscription cleanup for HTTP %i',
      async (status) => {
        request.mockRejectedValue(
          new publicRequests.PublicDownloadError('DOWNLOAD_HTTP_ERROR', status),
        );
        expect(await configured().enviar(subscription(), body)).toBe(
          'INSCRICAO_MORTA',
        );
      },
    );

    it.each([
      'DOWNLOAD_URL_BLOCKED',
      'DOWNLOAD_TIMEOUT',
      'DOWNLOAD_TOO_LARGE',
    ] as const)(
      'treats %s as delivery failure without leaking endpoint or payload',
      async (code) => {
        request.mockRejectedValue(new publicRequests.PublicDownloadError(code));
        expect(await configured().enviar(subscription(), body)).toBe('FALHOU');
        const log = JSON.stringify(linhas(aviso));
        expect(log).not.toContain('push.example');
        expect(log).not.toContain(body.body);
      },
    );
  });
});
