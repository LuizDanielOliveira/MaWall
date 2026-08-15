import { Logger } from '@nestjs/common';
import webpush from 'web-push';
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
    return espiao.mock.calls.map(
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
});
