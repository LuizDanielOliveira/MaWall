import {
  Logger,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { lastValueFrom, of } from 'rxjs';
import { parseTrustProxy, trustProxySettingFor } from '../config/trust-proxy';
import { HttpObservabilityInterceptor } from '../observability/http-observability.interceptor';
import { MetricsService } from '../observability/metrics.service';
import { RequestContextService } from '../observability/request-context.service';
import {
  BridgeNonceCache,
  CLIENT_IP_BRIDGE,
  clientIpFamilyOf,
  clientIpKindOf,
  ipBucketOf,
  ipRangeOf,
  signStorefrontClientIp,
  STOREFRONT_CLIENT_IP_HEADER,
  STOREFRONT_CLIENT_IP_MAX_SKEW_MS,
  storefrontClientIpMiddleware,
  verifyStorefrontClientIp,
} from './client-ip';

/**
 * O IP DE QUEM PEDE (achado X11, 02/10/2026).
 *
 * Producao via o no do proxy da Railway no lugar do cliente: cinco pedidos do
 * dono do mesmo lugar com cinco `sourceIpHash`, e duas redes diferentes com o
 * MESMO hash. Este arquivo prende as tres pecas da correcao:
 *
 *   1. `TRUST_PROXY=100.64.0.0/10` faz o Express ler o cliente atras do proxy
 *      SEM aceitar o que o cliente escreveu no X-Forwarded-For (prova com um
 *      Express de verdade, numa porta local);
 *   2. o cabecalho assinado da ponte da loja: valido muda `req.ip`; ausente,
 *      forjado, velho, de outra rota ou repetido nao muda nada;
 *   3. o log de acesso das rotas publicas ganha a CLASSE do IP, nunca o IP.
 */

const SEGREDO = 'segredo-da-ponte-'.padEnd(48, 'p');
const AGORA = Date.parse('2026-10-02T12:00:00.000Z');
const CAMINHO = '/api/public/v1/s/design/auth/password/register';
const NONCE = 'AAAAAAAAAAAAAAAAAAAAAA';

function cabecalho(
  patch: Partial<{
    ms: number;
    nonce: string;
    ip: string;
    method: string;
    path: string;
    secret: string;
  }> = {},
) {
  const ms = String(patch.ms ?? AGORA);
  const nonce = patch.nonce ?? NONCE;
  const ip = patch.ip ?? '187.180.162.21';
  const signature = signStorefrontClientIp(patch.secret ?? SEGREDO, {
    timestampMs: ms,
    nonce,
    ip,
    method: patch.method ?? 'POST',
    path: patch.path ?? CAMINHO,
  });
  return `v1;${ms};${nonce};${ip};${signature}`;
}

function verificar(
  header: unknown,
  patch: Partial<{
    secret: string | null;
    path: string;
    method: string;
    now: number;
    nonces: BridgeNonceCache;
  }> = {},
) {
  return verifyStorefrontClientIp({
    header,
    method: patch.method ?? 'POST',
    path: patch.path ?? CAMINHO,
    secret: patch.secret === undefined ? SEGREDO : patch.secret,
    now: patch.now ?? AGORA,
    nonces: patch.nonces ?? new BridgeNonceCache(),
  });
}

describe('TRUST_PROXY da Railway (parseTrustProxy)', () => {
  it('aceita a faixa do proxy em producao (lista de CIDR), e recusa contagem de saltos', () => {
    expect(parseTrustProxy('100.64.0.0/10', { allowHopCount: false })).toEqual([
      '100.64.0.0/10',
    ]);
    expect(() => parseTrustProxy('1', { allowHopCount: false })).toThrow(
      'TRUST_PROXY_INVALID',
    );
    expect(() => parseTrustProxy('true', { allowHopCount: false })).toThrow(
      'TRUST_PROXY_INVALID',
    );
  });

  /*
   * A prova com o Express de verdade: o MESMO algoritmo (`proxy-addr`) que
   * roda em producao, com o socket vindo do loopback no papel do proxy.
   */
  async function ipVisto(
    trust: ReturnType<typeof trustProxySettingFor>,
    headers: Record<string, string>,
  ): Promise<string> {
    const app = express();
    if (trust !== false) app.set('trust proxy', trust);
    app.get('/', (request, response) => {
      response.json({ ip: request.ip });
    });
    const server: Server = createServer(app);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    try {
      const { port } = server.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${port}/`, { headers });
      return ((await response.json()) as { ip: string }).ip;
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  /*
   * SUPOSICAO, NAO MEDIDA (achado m7 da revisao de seguranca, 02/10/2026): os
   * casos abaixo MONTAM A MAO a cadeia "a borda da Railway ANEXA o cliente ao
   * X-Forwarded-For" e provam que o Express a caminha certo. Eles ficam verdes
   * faca a Railway o que fizer — a prova de que a borda anexa e a SONDA de
   * producao do `docs/deploy-railway.md` (XFF `198.51.100.7` escrito a mao →
   * `clientIpKind=public`, nunca `documentation`), rodada depois de trocar a
   * env e antes de qualquer outra coisa.
   */
  it('SUPOSICAO (a borda anexa): fora de producao, req.ip e o salto mais a direita fora da lista', async () => {
    // O socket (127.0.0.1) faz o papel do proxy da Railway nesta maquina.
    const confiavel = trustProxySettingFor('127.0.0.0/8,100.64.0.0/10', {
      production: false,
    });
    // O proxy ANEXA o cliente: o que o cliente escreveu fica a esquerda.
    await expect(
      ipVisto(confiavel, { 'x-forwarded-for': '6.6.6.6, 187.180.162.21' }),
    ).resolves.toBe('187.180.162.21');
    // Fora de producao, um salto interno na faixa tambem e pulado.
    await expect(
      ipVisto(confiavel, {
        'x-forwarded-for': '187.180.162.21, 100.64.12.7',
      }),
    ).resolves.toBe('187.180.162.21');
    // A configuracao de 01/10 SEM o proxy na lista: req.ip e o proprio proxy.
    await expect(
      ipVisto(false, { 'x-forwarded-for': '187.180.162.21' }),
    ).resolves.toMatch(/127\.0\.0\.1$/);
  });

  it('EM PRODUCAO, um salto so (achado M1): nada do XFF e pulado por estar na faixa', async () => {
    const producao = trustProxySettingFor('127.0.0.0/8,100.64.0.0/10', {
      production: true,
    });
    expect(typeof producao).toBe('function');
    // A borda anexa: o vizinho do socket e o cliente; o forjado nao e lido.
    await expect(
      ipVisto(producao, { 'x-forwarded-for': '6.6.6.6, 187.180.162.21' }),
    ).resolves.toBe('187.180.162.21');
    // Um endereco da faixa no MEIO da cadeia nao e mais pulado: req.ip vira
    // ele (classe `private` no log), e a sonda mostra o salto a mais — em vez
    // de a API ler, como cliente, o que esta a esquerda dele.
    await expect(
      ipVisto(producao, {
        'x-forwarded-for': '187.180.162.21, 100.64.12.7',
      }),
    ).resolves.toBe('100.64.12.7');
    // Sem XFF, o proprio socket.
    await expect(ipVisto(producao, {})).resolves.toMatch(/127\.0\.0\.1$/);
  });

  it('a sonda de producao distingue as duas bordas pela classe `documentation`', async () => {
    const producao = trustProxySettingFor('127.0.0.0/8', { production: true });
    // Borda que REPASSA o XFF do cliente sem anexar: req.ip e o que o cliente
    // escreveu — e a classe denuncia, porque ninguem conecta de 198.51.100.0/24.
    const repassado = await ipVisto(producao, {
      'x-forwarded-for': '198.51.100.7',
    });
    expect(clientIpKindOf(repassado)).toBe('documentation');
    // Borda que ANEXA o cliente real: a classe e `public`.
    const anexado = await ipVisto(producao, {
      'x-forwarded-for': '198.51.100.7, 187.180.162.21',
    });
    expect(clientIpKindOf(anexado)).toBe('public');
  });
});

describe('cabecalho assinado da ponte da loja', () => {
  it('valido: aceito, com o IP do cliente', () => {
    expect(verificar(cabecalho())).toEqual({
      status: 'accepted',
      ip: '187.180.162.21',
    });
    // IPv6 tambem (e o IPv4 mapeado vira IPv4).
    expect(verificar(cabecalho({ ip: '2804:14c:1:2::7' }))).toEqual({
      status: 'accepted',
      ip: '2804:14c:1:2::7',
    });
    expect(verificar(cabecalho({ ip: '::ffff:187.180.162.21' }))).toEqual({
      status: 'accepted',
      ip: '187.180.162.21',
    });
  });

  it('ausente: nada a fazer', () => {
    expect(verificar(undefined)).toEqual({ status: 'absent' });
    expect(verificar('')).toEqual({ status: 'absent' });
  });

  it('sem segredo configurado: ignorado (a ponte nao existe para esta API)', () => {
    expect(verificar(cabecalho(), { secret: null })).toEqual({
      status: 'rejected',
      reason: 'disabled',
    });
  });

  it.each([
    [
      'assinado com outro segredo',
      cabecalho({ secret: 'outro'.padEnd(40, 'x') }),
    ],
    [
      'IP trocado depois de assinar',
      cabecalho().replace('187.180.162.21', '1.2.3.4'),
    ],
  ])('%s: recusado por assinatura', (_rotulo, header) => {
    expect(verificar(header)).toEqual({
      status: 'rejected',
      reason: 'signature',
    });
  });

  it('levado para OUTRA rota da ponte: a assinatura nao casa', () => {
    expect(
      verificar(cabecalho(), {
        path: '/api/public/v1/s/design/auth/password/login',
      }),
    ).toEqual({ status: 'rejected', reason: 'signature' });
  });

  it('as cinco rotas da ponte, com POST, sao as unicas aceitas', () => {
    for (const rota of [
      'auth/password/login',
      'auth/password/register',
      'auth/otp/verify',
      'auth/session/refresh',
      'auth/session/logout',
    ]) {
      const path = `/api/public/v1/s/design/${rota}`;
      expect(verificar(cabecalho({ path }), { path })).toMatchObject({
        status: 'accepted',
      });
    }
  });

  /*
   * Achado M2 (02/10/2026): mesmo ASSINADO CERTO para a rota, o cabecalho nao
   * muda `req.ip` fora das rotas que a ponte chama — com o segredo vazado,
   * ninguem escolhe o balde do pedido, das tentativas de cartao, do SMS ou do
   * cadastro.
   */
  it.each([
    ['o pedido', 'POST', '/api/public/v1/s/design/orders'],
    [
      'o envio de codigo (SMS)',
      'POST',
      '/api/public/v1/s/design/auth/otp/request',
    ],
    ['o cadastro da plataforma', 'POST', '/api/public/v1/signup'],
    ['a cotacao', 'POST', '/api/public/v1/s/design/quote'],
    ['a carteira', 'POST', '/api/public/v1/s/design/account/wallet/cards'],
    ['o painel', 'POST', '/api/auth/login'],
    ['rota da ponte com outro verbo', 'GET', CAMINHO],
    ['rota da ponte com sufixo', 'POST', `${CAMINHO}/x`],
    [
      'rota da ponte com slug em maiusculas',
      'POST',
      '/api/public/v1/s/DESIGN/auth/password/login',
    ],
  ])(
    'fora da ponte (%s): ignorado, mesmo assinado certo',
    (_rotulo, method, path) => {
      expect(verificar(cabecalho({ path, method }), { path, method })).toEqual({
        status: 'rejected',
        reason: 'route',
      });
    },
  );

  it.each([
    ['sem versao', cabecalho().slice(3)],
    ['versao desconhecida', cabecalho().replace(/^v1/, 'v2')],
    ['IP invalido', cabecalho({ ip: '999.1.1.1' })],
    ['nonce curto', cabecalho({ nonce: 'abc' })],
    ['lista', [cabecalho(), cabecalho()].join(',')],
    ['nao string', 42],
  ])('malformado (%s)', (_rotulo, header) => {
    expect(verificar(header)).toEqual({
      status: 'rejected',
      reason: 'malformed',
    });
  });

  it('velho ou do futuro alem da janela: recusado', () => {
    const passou = STOREFRONT_CLIENT_IP_MAX_SKEW_MS + 1;
    expect(verificar(cabecalho({ ms: AGORA - passou }))).toEqual({
      status: 'rejected',
      reason: 'stale',
    });
    expect(verificar(cabecalho({ ms: AGORA + passou }))).toEqual({
      status: 'rejected',
      reason: 'stale',
    });
    // Dentro da janela, dos dois lados, passa.
    expect(verificar(cabecalho({ ms: AGORA - 29_000 }))).toMatchObject({
      status: 'accepted',
    });
  });

  it('repetido (mesmo nonce) dentro da janela: recusado — e lixo sem assinatura nao ocupa o cache', () => {
    const nonces = new BridgeNonceCache();
    const header = cabecalho();
    expect(verificar(header, { nonces })).toMatchObject({ status: 'accepted' });
    expect(verificar(header, { nonces, now: AGORA + 1_000 })).toEqual({
      status: 'rejected',
      reason: 'replayed',
    });
    // Um forjado com o MESMO nonce de um que ainda nao chegou nao o queima.
    const limpo = new BridgeNonceCache();
    const outroNonce = 'BBBBBBBBBBBBBBBBBBBBBB';
    expect(
      verificar(cabecalho({ nonce: outroNonce, secret: 'z'.repeat(40) }), {
        nonces: limpo,
      }),
    ).toMatchObject({ reason: 'signature' });
    expect(
      verificar(cabecalho({ nonce: outroNonce }), { nonces: limpo }),
    ).toMatchObject({ status: 'accepted' });
  });
});

describe('middleware: so o cabecalho aceito muda req.ip', () => {
  function requisicao(header?: string, url = CAMINHO) {
    // O getter no PROTOTIPO, como o Express: o "IP" que o trust proxy daria
    // (aqui, a saida da ponte vista pela API).
    const prototipo = {};
    Object.defineProperty(prototipo, 'ip', {
      configurable: true,
      get: () => '34.0.0.9',
    });
    const request = Object.create(prototipo) as Record<
      string | symbol,
      unknown
    > & { headers: Record<string, string | undefined> };
    Object.assign(request, {
      method: 'POST',
      originalUrl: url,
      headers: header ? { [STOREFRONT_CLIENT_IP_HEADER]: header } : {},
    });
    return request;
  }
  const middleware = () =>
    storefrontClientIpMiddleware({ secret: SEGREDO, now: () => AGORA });

  it('aceito: req.ip vira o cliente, marca `accepted` e o cabecalho cru some', () => {
    const request = requisicao(cabecalho());
    const next = jest.fn();
    middleware()(request, undefined, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(request.ip).toBe('187.180.162.21');
    expect(request[CLIENT_IP_BRIDGE]).toBe('accepted');
    expect(request.headers).not.toHaveProperty(STOREFRONT_CLIENT_IP_HEADER);
  });

  it('forjado: req.ip continua o de antes, e o motivo fica marcado (sem recusar a requisicao)', () => {
    const request = requisicao(cabecalho({ secret: 'q'.repeat(40) }));
    const next = jest.fn();
    middleware()(request, undefined, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(request.ip).toBe('34.0.0.9');
    expect(request[CLIENT_IP_BRIDGE]).toBe('signature');
  });

  it('sem cabecalho: nada muda, nada e marcado', () => {
    const request = requisicao();
    middleware()(request, undefined, jest.fn());
    expect(request.ip).toBe('34.0.0.9');
    expect(request[CLIENT_IP_BRIDGE]).toBeUndefined();
  });

  it('sem segredo: o cabecalho perfeito e ignorado', () => {
    const request = requisicao(cabecalho());
    storefrontClientIpMiddleware({ secret: '  ', now: () => AGORA })(
      request,
      undefined,
      jest.fn(),
    );
    expect(request.ip).toBe('34.0.0.9');
    expect(request[CLIENT_IP_BRIDGE]).toBe('disabled');
  });

  it('segredo com espacos que apara para menos de 32 bytes: ponte DESLIGADA, com aviso e sem o valor (achado m1)', () => {
    const curto = `${' '.repeat(30)}ab`;
    expect(curto).toHaveLength(32); // o `min(32)` cru do schema antigo aceitava
    // Assinado com a chave que o middleware antigo usaria (`ab`).
    const forjado = cabecalho({ secret: 'ab' });
    const avisos: string[] = [];
    const request = requisicao(forjado);
    storefrontClientIpMiddleware({
      secret: curto,
      now: () => AGORA,
      warn: (message) => avisos.push(message),
    })(request, undefined, jest.fn());
    expect(request.ip).toBe('34.0.0.9');
    expect(request[CLIENT_IP_BRIDGE]).toBe('disabled');
    expect(avisos).toHaveLength(1);
    expect(JSON.parse(avisos[0])).toEqual({
      event: 'client_ip_bridge.disabled',
      reason: 'secret_too_short',
      env: 'STOREFRONT_CLIENT_IP_SECRET',
    });
    expect(avisos[0]).not.toContain('ab"');
    // Segredo bom com espacos em volta: o aparado e o usado, sem aviso.
    const avisos2: string[] = [];
    const ok = requisicao(cabecalho());
    storefrontClientIpMiddleware({
      secret: `  ${SEGREDO}\n`,
      now: () => AGORA,
      warn: (message) => avisos2.push(message),
    })(ok, undefined, jest.fn());
    expect(ok.ip).toBe('187.180.162.21');
    expect(avisos2).toEqual([]);
  });
});

describe('a classe do IP (o que o log publica)', () => {
  it.each([
    ['187.180.162.21', 'public', 'public'],
    ['2804:14c:1:2::7', 'public', 'public'],
    ['100.64.12.7', 'cgnat', 'private'],
    ['::ffff:100.100.1.1', 'cgnat', 'private'],
    ['10.1.2.3', 'rfc1918', 'private'],
    ['172.20.0.1', 'rfc1918', 'private'],
    ['192.168.0.10', 'rfc1918', 'private'],
    ['fd12:3456::1', 'ula', 'private'],
    ['fe80::1', 'link-local', 'private'],
    ['127.0.0.1', 'loopback', 'loopback'],
    ['::1', 'loopback', 'loopback'],
    // As faixas de EXEMPLO (RFC 5737/3849): a sonda de producao (achado M1).
    ['192.0.2.10', 'documentation', 'documentation'],
    ['198.51.100.7', 'documentation', 'documentation'],
    ['203.0.113.9', 'documentation', 'documentation'],
    ['::ffff:198.51.100.7', 'documentation', 'documentation'],
    ['2001:db8::7', 'documentation', 'documentation'],
    ['', 'unknown', 'unknown'],
    [undefined, 'unknown', 'unknown'],
    ['nao-e-ip', 'unknown', 'unknown'],
  ])('%s → faixa %s, classe %s', (ip, range, kind) => {
    expect(ipRangeOf(ip)).toBe(range);
    expect(clientIpKindOf(ip)).toBe(kind);
  });

  // 100.0.0.0/10 e espaco PUBLICO de operadora: nao pode cair em `cgnat`.
  it('a faixa vizinha (100.63.x) e publica', () => {
    expect(ipRangeOf('100.63.255.255')).toBe('public');
    expect(ipRangeOf('100.128.0.1')).toBe('public');
  });
});

/*
 * O BALDE DOS TETOS POR IP (seg m10, onda R3). Com `TRUST_PROXY` certo desde
 * 02/10 08:15 o IP e o do cliente, e na rede movel o IPv6 traz enderecos
 * TEMPORARIOS que giram dentro do mesmo /64: contado por /128, quem gira
 * escapa de todo teto por IP e da regra de IP do 1o pedido.
 */
describe('ipBucketOf: IPv4 igual, IPv6 por /64', () => {
  it.each([
    // IPv4: o proprio texto (hash antigo continua batendo).
    ['187.180.162.21', '187.180.162.21', 'v4'],
    ['203.0.113.7', '203.0.113.7', 'v4'],
    // IPv4 mapeado em IPv6, nas duas grafias: e o IPv4.
    ['::ffff:187.180.162.21', '187.180.162.21', 'v4'],
    ['::FFFF:187.180.162.21', '187.180.162.21', 'v4'],
    ['::ffff:bbb4:a215', '187.180.162.21', 'v4'],
    // IPv6 completo, comprimido, com zeros a esquerda e em maiusculas.
    ['2804:01b3:000a:000b:1111:2222:3333:4444', '2804:1b3:a:b::/64', 'v6'],
    ['2804:1b3:a:b::1', '2804:1b3:a:b::/64', 'v6'],
    ['2804:1B3:A:B:FFFF::', '2804:1b3:a:b::/64', 'v6'],
    ['2804:1b3::1', '2804:1b3:0:0::/64', 'v6'],
    ['::1', '0:0:0:0::/64', 'v6'],
    ['::', '0:0:0:0::/64', 'v6'],
    // Com zona (link-local de interface) e com IPv4 embutido (NAT64).
    ['fe80::1%eth0', 'fe80:0:0:0::/64', 'v6'],
    ['64:ff9b::1.2.3.4', '64:ff9b:0:0::/64', 'v6'],
    ['2804:1b3:a:b:1:2:1.2.3.4', '2804:1b3:a:b::/64', 'v6'],
    // O que nao se le cai no balde de sempre.
    ['nao-e-ip', 'unknown', 'unknown'],
    ['', 'unknown', 'unknown'],
    [undefined, 'unknown', 'unknown'],
    ['2804:1b3::a::b', 'unknown', 'unknown'],
    ['999.1.1.1', 'unknown', 'unknown'],
  ])('%s → %s (%s)', (ip, bucket, family) => {
    expect(ipBucketOf(ip)).toBe(bucket);
    expect(clientIpFamilyOf(ip)).toBe(family);
  });

  it('dois enderecos temporarios da MESMA linha caem no mesmo balde; o /64 vizinho nao', () => {
    expect(ipBucketOf('2804:1b3:a:b:1111:2222:3333:4444')).toBe(
      ipBucketOf('2804:1b3:a:b:aaaa:bbbb:cccc:dddd'),
    );
    expect(ipBucketOf('2804:1b3:a:b::1')).not.toBe(
      ipBucketOf('2804:1b3:a:c::1'),
    );
  });
});

describe('log de acesso: clientIpKind nas rotas publicas, nunca o IP', () => {
  async function logDe(request: Record<string | symbol, unknown>) {
    let logged = '';
    const spy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation((message: unknown) => {
        logged = String(message);
      });
    try {
      const interceptor = new HttpObservabilityInterceptor(
        new RequestContextService(),
        new MetricsService(),
        { get: (_key: string, fallback?: string) => fallback } as ConfigService,
      );
      const context = {
        getType: () => 'http',
        getClass: () => class PublicStoreController {},
        getHandler: () => function create() {},
        switchToHttp: () => ({
          getRequest: () => request,
          getResponse: () => ({ statusCode: 202, setHeader: jest.fn() }),
        }),
      } as unknown as ExecutionContext;
      const next: CallHandler = { handle: () => of({ ok: true }) };
      await lastValueFrom(interceptor.intercept(context, next));
    } finally {
      spy.mockRestore();
    }
    return {
      text: logged,
      json: JSON.parse(logged) as Record<string, unknown>,
    };
  }

  it('rota publica atras do proxy: classe do cliente, faixa do proxy, saltos e a ponte — sem endereco nenhum', async () => {
    const { text, json } = await logDe({
      method: 'POST',
      route: { path: '/api/public/v1/s/:storeSlug/orders' },
      originalUrl: '/api/public/v1/s/design/orders',
      ip: '187.180.162.21',
      socket: { remoteAddress: '::ffff:100.64.3.9' },
      headers: { 'x-forwarded-for': '187.180.162.21' },
      [CLIENT_IP_BRIDGE]: 'accepted',
      header: () => undefined,
    });
    expect(json).toMatchObject({
      event: 'http.request.completed',
      clientIpKind: 'public',
      clientIpFamily: 'v4',
      peerIpRange: 'cgnat',
      forwardedHops: 1,
      clientIpBridge: 'accepted',
    });
    expect(text).not.toContain('187.180');
    expect(text).not.toContain('100.64');
  });

  it('o estado quebrado de 01/10 fica visivel: req.ip e o proprio proxy', async () => {
    const { json } = await logDe({
      method: 'POST',
      originalUrl: '/api/public/v1/s/design/quote',
      ip: '100.64.3.9',
      socket: { remoteAddress: '100.64.3.9' },
      headers: {},
      header: () => undefined,
    });
    expect(json).toMatchObject({
      clientIpKind: 'private',
      peerIpRange: 'cgnat',
      forwardedHops: 0,
    });
    expect(json).not.toHaveProperty('clientIpBridge');
  });

  it('rota do painel: nenhum campo de IP (o diagnostico e so do cliente final)', async () => {
    const { json } = await logDe({
      method: 'GET',
      originalUrl: '/api/orders',
      ip: '187.180.162.21',
      socket: { remoteAddress: '100.64.3.9' },
      headers: {},
      header: () => undefined,
    });
    expect(json).not.toHaveProperty('clientIpKind');
    expect(json).not.toHaveProperty('clientIpFamily');
    expect(json).not.toHaveProperty('peerIpRange');
  });

  it('cliente em IPv6: a familia v6 vai ao log, o endereco e o /64 nao', async () => {
    const { text, json } = await logDe({
      method: 'POST',
      originalUrl: '/api/public/v1/s/design/orders',
      ip: '2804:1b3:a:b:1111:2222:3333:4444',
      socket: { remoteAddress: '100.64.3.9' },
      headers: { 'x-forwarded-for': '2804:1b3:a:b:1111:2222:3333:4444' },
      header: () => undefined,
    });
    expect(json).toMatchObject({
      clientIpKind: 'public',
      clientIpFamily: 'v6',
    });
    expect(text).not.toContain('2804');
  });
});
