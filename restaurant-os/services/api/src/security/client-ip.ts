import { createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

/**
 * =====================================================================
 * O IP DE QUEM PEDE — o que a API ve, e como a ponte da loja o atravessa.
 * =====================================================================
 *
 * O DEFEITO MEDIDO (achado X11, confirmado por dado em 02/10/2026). Producao
 * roda com `TRUST_PROXY=127.0.0.1/32`, mas o proxy da Railway NAO conecta pelo
 * loopback: `req.ip` era o endereco do no do proxy, nao o do cliente. A prova
 * esta no `PublicOrderTicket.sourceIpHash`: cinco pedidos do dono, do mesmo
 * lugar, entre 02:27 e 08:47, com CINCO hashes diferentes — e um PC de casa
 * (12:37) e um iPhone em outra rede (18:24) com o MESMO hash. Consequencias:
 * o "1o pedido por IP" recusava cliente novo porque um estranho tinha passado
 * pelo mesmo no; e todo teto por IP (pedido 5/10 min, cotacao, login,
 * cadastro, codigo, tentativas de cartao) era dividido por desconhecidos.
 *
 * A CORRECAO TEM DUAS METADES, e nenhuma abre falsificacao:
 *
 *   1. `TRUST_PROXY` com a FAIXA do proxy da Railway (segundo a Railway, 100.x;
 *      a parte nao roteavel disso e 100.64.0.0/10, o espaco compartilhado da
 *      RFC 6598: nenhum cliente de fora conecta de la — e a faixa NAO foi
 *      medida por nos, dai o diagnostico abaixo). Em producao a API confia
 *      num salto SO (`compileSingleHopTrust`, em `config/trust-proxy.ts`): se
 *      quem conectou esta na faixa, o endereco imediatamente a esquerda dele
 *      no X-Forwarded-For e o cliente, e nada mais a esquerda e lido. Isso so
 *      e seguro se a borda ANEXA o cliente real ao XFF — a suposicao que a
 *      sonda de producao (`deploy-railway.md`, `X-Forwarded-For: 198.51.100.7`
 *      escrito a mao) decide pela classe `documentation`. Este arquivo mede
 *      (`clientIpKindOf`/`ipRangeOf`, no log de acesso) para a producao
 *      PROVAR que a faixa esta certa sem nunca registrar um IP.
 *
 *   2. A PONTE DA LOJA (`apps/menu/customer-session-proxy.mjs`). Login,
 *      cadastro e renovacao de sessao do cliente passam por ela, e ela chama a
 *      API pela URL publica: para a API, o "cliente" dessas rotas e a SAIDA da
 *      ponte — um balde unico para todas as lojas. A ponte sabe o IP real (ela
 *      o le do proprio proxy da Railway) e passa a envia-lo ASSINADO, no
 *      cabecalho `x-storefront-client-ip`, com um segredo que so ela e a API
 *      conhecem (`STOREFRONT_CLIENT_IP_SECRET`). Sem o segredo, o cabecalho e
 *      ignorado — e quem o forjar continua no balde do proprio endereco.
 *
 * O CONTRATO DO CABECALHO (a ponte o monta igual, byte a byte):
 *
 *   x-storefront-client-ip: v1;<ms>;<nonce>;<ip>;<assinatura>
 *
 *   - `<ms>`: relogio da ponte em milissegundos (13 digitos); a API aceita
 *     ate 30 s de diferenca para os dois lados;
 *   - `<nonce>`: 16 bytes aleatorios em base64url (22 caracteres), de uso
 *     unico — a API recusa o mesmo nonce outra vez dentro da janela;
 *   - `<ip>`: o IP do cliente (IPv4 ou IPv6 sem zona), como a ponte o viu;
 *   - `<assinatura>`: HMAC-SHA256 em base64url (43 caracteres) sobre
 *     `mawall-storefront-client-ip:v1\n<ms>\n<nonce>\n<ip>\n<METODO>\n<caminho>`,
 *     onde METODO e o verbo em maiusculas e caminho e o `pathname` da URL que
 *     a ponte chama na API (ex.: `/api/public/v1/s/loja/auth/password/login`).
 *
 * POR QUE ASSIM: o cabecalho so vale nas cinco rotas de sessao que a ponte
 * chama (`BRIDGED_ROUTE`, sempre `POST`); o caminho e o verbo dentro da
 * assinatura impedem levar um cabecalho capturado de uma delas para outra; o relogio e o nonce impedem reusa-lo
 * depois; o segredo proprio (nunca igual a outro da API) faz o vazamento de
 * qualquer outra credencial nao virar a escolha livre de IP. O pior caso de
 * um segredo vazado e alguem escolher em qual balde de teto cair — nunca
 * pular captcha, pagamento ou sessao.
 *
 * NADA AQUI RECUSA REQUISICAO. Cabecalho ruim, velho, repetido ou sem segredo
 * configurado e IGNORADO: o pedido segue com o `req.ip` de sempre (o da saida
 * da ponte, no pior caso — exatamente o comportamento de antes). O motivo vai
 * so para o log de acesso, numa lista fechada.
 */

export const STOREFRONT_CLIENT_IP_HEADER = 'x-storefront-client-ip';
export const STOREFRONT_CLIENT_IP_SECRET_ENV = 'STOREFRONT_CLIENT_IP_SECRET';
/** Ate quanto o relogio da ponte e o da API podem discordar. */
export const STOREFRONT_CLIENT_IP_MAX_SKEW_MS = 30_000;

const SIGNATURE_CONTEXT = 'mawall-storefront-client-ip:v1';
const HEADER_SHAPE =
  /^v1;(\d{13});([A-Za-z0-9_-]{22});([0-9A-Fa-f:.]{2,45});([A-Za-z0-9_-]{43})$/;
/**
 * AS UNICAS ROTAS EM QUE A PONTE FALA PELO CLIENTE — o espelho EXATO da `ROUTE`
 * de `apps/menu/customer-session-proxy.mjs`, e so com `POST` (revisao de
 * seguranca da onda R0, achado M2, 02/10/2026). Antes valia qualquer caminho
 * sob `/api/public/`: com o segredo vazado (ele mora tambem no servico `menu`),
 * quem o tivesse escolheria o balde de `POST /orders`, das tentativas de cartao
 * (a defesa contra teste de cartao), do envio de codigo por SMS e do cadastro —
 * rotas pelas quais a ponte NUNCA passa. Agora o cabecalho so muda `req.ip` onde
 * a ponte de fato chama; em qualquer outra rota ele e ignorado (`route`).
 * Mudou a lista da ponte? Mude esta junto: o spec cruzado
 * (`client-ip.bridge-contract.spec.ts`) assina com a ponte REAL e reprova.
 */
const BRIDGED_ROUTE =
  /^\/api\/public\/v1\/s\/[a-z0-9][a-z0-9-]{1,48}[a-z0-9]\/auth\/(?:password\/(?:login|register)|otp\/verify|session\/(?:refresh|logout))$/;
const BRIDGED_METHOD = 'POST';
/**
 * O piso do segredo, em BYTES depois do `trim` — o mesmo da ponte. O schema de
 * env tambem apara antes de contar; este piso existe para um processo montado
 * sem o schema nunca virar uma chave HMAC de 2 bytes (achado m1).
 */
export const STOREFRONT_CLIENT_IP_SECRET_MIN_BYTES = 32;

/** Marca, na requisicao, o que aconteceu com o cabecalho da ponte. */
export const CLIENT_IP_BRIDGE = Symbol('client-ip-bridge');

export type BridgeRejection =
  'disabled' | 'route' | 'malformed' | 'stale' | 'signature' | 'replayed';

export type BridgeVerdict =
  | { status: 'absent' }
  | { status: 'accepted'; ip: string }
  | { status: 'rejected'; reason: BridgeRejection };

/** O texto assinado. Exportado para a ponte e o spec montarem o MESMO. */
export function storefrontClientIpPayload(parts: {
  timestampMs: string;
  nonce: string;
  ip: string;
  method: string;
  path: string;
}): string {
  return [
    SIGNATURE_CONTEXT,
    parts.timestampMs,
    parts.nonce,
    parts.ip,
    parts.method.toUpperCase(),
    parts.path,
  ].join('\n');
}

/** A assinatura em base64url — o mesmo calculo dos dois lados. */
export function signStorefrontClientIp(
  secret: string,
  parts: Parameters<typeof storefrontClientIpPayload>[0],
): string {
  return createHmac('sha256', secret)
    .update(storefrontClientIpPayload(parts), 'utf8')
    .digest('base64url');
}

/**
 * Os nonces ja vistos dentro da janela. Em memoria e POR PROCESSO: com mais de
 * uma replica, o mesmo cabecalho poderia valer uma vez em cada uma dentro de
 * 30 s — o que so permitiria a quem ja capturou um cabecalho (trafego TLS
 * entre dois servicos nossos) cair no balde de teto daquele cliente, nunca
 * outra coisa. Limitado em tamanho: sob enxurrada, os mais velhos saem antes.
 */
export class BridgeNonceCache {
  private readonly seen = new Map<string, number>();

  constructor(private readonly maxEntries = 50_000) {}

  /** `true` se o nonce era novo (e agora fica registrado ate `expiresAt`). */
  remember(nonce: string, now: number, expiresAt: number): boolean {
    for (const [key, expiry] of this.seen) {
      if (expiry > now) break;
      this.seen.delete(key);
    }
    if (this.seen.has(nonce)) return false;
    if (this.seen.size >= this.maxEntries) {
      // O primeiro da ordem de insercao e o mais velho.
      for (const oldest of this.seen.keys()) {
        this.seen.delete(oldest);
        break;
      }
    }
    this.seen.set(nonce, expiresAt);
    return true;
  }
}

/**
 * A decisao inteira sobre UM cabecalho. Pura exceto pelo cache de nonces, que
 * vem de fora para o spec controlar.
 */
export function verifyStorefrontClientIp(input: {
  header: unknown;
  method: string | undefined;
  path: string;
  secret: string | null;
  now: number;
  nonces: BridgeNonceCache;
}): BridgeVerdict {
  // Cabecalho repetido chega como lista (ou unido por virgula): os dois caem
  // em `malformed` abaixo — a ponte manda exatamente UM.
  const header: unknown = input.header;
  if (header === undefined || header === null || header === '') {
    return { status: 'absent' };
  }
  // Sem segredo a ponte nao existe para esta API: o cabecalho e ruido.
  if (!input.secret) return { status: 'rejected', reason: 'disabled' };
  if (
    (input.method ?? '').toUpperCase() !== BRIDGED_METHOD ||
    !BRIDGED_ROUTE.test(input.path)
  ) {
    return { status: 'rejected', reason: 'route' };
  }
  if (typeof header !== 'string' || header.length > 200) {
    return { status: 'rejected', reason: 'malformed' };
  }
  const match = HEADER_SHAPE.exec(header);
  if (!match || !isIP(match[3])) {
    return { status: 'rejected', reason: 'malformed' };
  }
  const [, timestampMs, nonce, ip, signature] = match;
  const sentAt = Number(timestampMs);
  if (Math.abs(input.now - sentAt) > STOREFRONT_CLIENT_IP_MAX_SKEW_MS) {
    return { status: 'rejected', reason: 'stale' };
  }
  const expected = Buffer.from(
    signStorefrontClientIp(input.secret, {
      timestampMs,
      nonce,
      ip,
      method: input.method ?? '',
      path: input.path,
    }),
    'utf8',
  );
  const received = Buffer.from(signature, 'utf8');
  // Os dois tem 43 bytes pelo formato; a conferencia de tamanho e so para
  // `timingSafeEqual` nunca lancar.
  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {
    return { status: 'rejected', reason: 'signature' };
  }
  // So depois da assinatura: lixo sem assinatura nao ocupa o cache.
  if (
    !input.nonces.remember(
      nonce,
      input.now,
      sentAt + STOREFRONT_CLIENT_IP_MAX_SKEW_MS * 2,
    )
  ) {
    return { status: 'rejected', reason: 'replayed' };
  }
  return { status: 'accepted', ip: ip.replace(/^::ffff:(?=\d)/i, '') };
}

type BridgeRequest = {
  headers: Record<string, string | string[] | undefined>;
  method?: string;
  originalUrl?: string;
  url?: string;
  [CLIENT_IP_BRIDGE]?: 'accepted' | BridgeRejection;
};

/**
 * O middleware do Express, montado no boot ANTES das rotas (e portanto antes
 * dos guards de teto e do `@Ip()`): com o cabecalho aceito, `req.ip` desta
 * requisicao passa a ser o do cliente da ponte — para o throttler, o
 * `@Ip()` dos controllers, o hash do ticket e a auditoria, tudo de uma vez.
 */
export function storefrontClientIpMiddleware(options: {
  secret: string | null | undefined;
  now?: () => number;
  nonces?: BridgeNonceCache;
  /** Aviso unico no boot quando o segredo existe mas e curto demais. */
  warn?: (message: string) => void;
}) {
  // O valor USADO e o aparado, e o piso e contado nele (achado m1): trinta
  // espacos e dois caracteres passavam no `min(32)` cru e viravam uma chave de
  // 2 bytes — a ponte, que conta depois do `trim`, nem assinava, e qualquer
  // forjador com a chave `ab` escolhia o IP. Curto demais = ponte DESLIGADA.
  const trimmed = options.secret?.trim() ?? '';
  const secret =
    Buffer.byteLength(trimmed, 'utf8') >= STOREFRONT_CLIENT_IP_SECRET_MIN_BYTES
      ? trimmed
      : null;
  if (trimmed && !secret) {
    // Nunca o valor: so que a ponte ficou desligada, e por que.
    options.warn?.(
      JSON.stringify({
        event: 'client_ip_bridge.disabled',
        reason: 'secret_too_short',
        env: STOREFRONT_CLIENT_IP_SECRET_ENV,
      }),
    );
  }
  const now = options.now ?? Date.now;
  const nonces = options.nonces ?? new BridgeNonceCache();
  return (request: BridgeRequest, _response: unknown, next: () => void) => {
    const header = request.headers[STOREFRONT_CLIENT_IP_HEADER];
    if (header !== undefined) {
      const path = (request.originalUrl ?? request.url ?? '').split('?')[0];
      const verdict = verifyStorefrontClientIp({
        header,
        method: request.method,
        path,
        secret,
        now: now(),
        nonces,
      });
      if (verdict.status === 'accepted') {
        // Propriedade da INSTANCIA, que sombreia o getter do prototipo do
        // Express (`trust proxy` + X-Forwarded-For) so nesta requisicao.
        Object.defineProperty(request, 'ip', {
          value: verdict.ip,
          configurable: true,
          enumerable: true,
          writable: false,
        });
        request[CLIENT_IP_BRIDGE] = 'accepted';
      } else if (verdict.status === 'rejected') {
        request[CLIENT_IP_BRIDGE] = verdict.reason;
      }
      // O cabecalho nunca segue adiante: nada depois daqui deve le-lo cru.
      delete request.headers[STOREFRONT_CLIENT_IP_HEADER];
    }
    next();
  };
}

/* ---------------------------------------------------------------------
 * A CLASSE DE UM ENDERECO, sem o endereco. E o que o log de acesso registra
 * para provar, em producao, que `req.ip` virou o cliente — sem gravar IP.
 * ------------------------------------------------------------------- */

/*
 * `documentation` (achado M1 da revisao de seguranca, 02/10/2026): as faixas
 * reservadas para EXEMPLO (RFC 5737 e RFC 3849) nunca sao a origem de um cliente
 * de verdade. Elas existem aqui para a SONDA de producao ser decisiva: depois de
 * trocar `TRUST_PROXY`, uma requisicao com `X-Forwarded-For: 198.51.100.7`
 * escrito a mao precisa sair no log com `clientIpKind=public` (a borda ANEXOU o
 * cliente real) — se sair `documentation`, a borda REPASSA o XFF do cliente, o
 * `req.ip` vira escolha de quem chama, e a env volta na hora para o valor antigo.
 * Sem esta classe os dois casos davam `public` e o log nao distinguia nada.
 */
export type ClientIpKind =
  'public' | 'private' | 'loopback' | 'documentation' | 'unknown';
export type IpRange =
  | 'loopback'
  | 'cgnat'
  | 'rfc1918'
  | 'ula'
  | 'link-local'
  | 'documentation'
  | 'public'
  | 'unknown';

const RANGES: ReadonlyArray<
  [Exclude<IpRange, 'public' | 'unknown'>, BlockList]
> = (() => {
  const loopback = new BlockList();
  loopback.addSubnet('127.0.0.0', 8, 'ipv4');
  loopback.addAddress('::1', 'ipv6');
  const cgnat = new BlockList();
  cgnat.addSubnet('100.64.0.0', 10, 'ipv4');
  const rfc1918 = new BlockList();
  rfc1918.addSubnet('10.0.0.0', 8, 'ipv4');
  rfc1918.addSubnet('172.16.0.0', 12, 'ipv4');
  rfc1918.addSubnet('192.168.0.0', 16, 'ipv4');
  const ula = new BlockList();
  ula.addSubnet('fc00::', 7, 'ipv6');
  const linkLocal = new BlockList();
  linkLocal.addSubnet('169.254.0.0', 16, 'ipv4');
  linkLocal.addSubnet('fe80::', 10, 'ipv6');
  const documentation = new BlockList();
  documentation.addSubnet('192.0.2.0', 24, 'ipv4');
  documentation.addSubnet('198.51.100.0', 24, 'ipv4');
  documentation.addSubnet('203.0.113.0', 24, 'ipv4');
  documentation.addSubnet('2001:db8::', 32, 'ipv6');
  return [
    ['loopback', loopback],
    ['cgnat', cgnat],
    ['rfc1918', rfc1918],
    ['ula', ula],
    ['link-local', linkLocal],
    ['documentation', documentation],
  ];
})();

/** A faixa de um endereco (o proxy que conecta, por exemplo). */
export function ipRangeOf(value: unknown): IpRange {
  if (typeof value !== 'string' || value.length === 0) return 'unknown';
  // IPv4 mapeado em IPv6 (`::ffff:100.64.1.2`) e o IPv4 de sempre.
  const address = value.replace(/^::ffff:(?=\d)/i, '');
  const family = isIP(address);
  if (!family) return 'unknown';
  const type = family === 4 ? 'ipv4' : 'ipv6';
  for (const [name, list] of RANGES) {
    if (list.check(address, type)) return name;
  }
  return 'public';
}

/* ---------------------------------------------------------------------
 * O BALDE DE TETO DE UM ENDERECO — o IPv6 conta por /64 (seg m10, onda R3).
 * ------------------------------------------------------------------- */

/**
 * Os oito grupos de 16 bits de um IPv6 ja validado por `isIP`, ou `null`.
 * Aceita `::` (no maximo um) e IPv4 embutido no fim (`64:ff9b::1.2.3.4`).
 */
function ipv6Groups(address: string): number[] | null {
  let text = address;
  let tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  const last = text.slice(lastColon + 1);
  if (last.includes('.')) {
    if (isIP(last) !== 4) return null;
    const [a, b, c, d] = last.split('.').map(Number);
    tail = [(a << 8) | b, (c << 8) | d];
    text = text.slice(0, lastColon + 1);
    // `1:2:3:4:5:6:` perde o `:` solto; `::` e `64:ff9b::` ficam inteiros.
    if (!text.endsWith('::')) text = text.slice(0, -1);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) =>
    part === ''
      ? []
      : part
          .split(':')
          .map((group) =>
            /^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN,
          );
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - tail.length - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [
    ...head,
    ...new Array<number>(halves.length === 2 ? missing : 0).fill(0),
    ...rest,
    ...tail,
  ];
  return groups.some((group) => Number.isNaN(group)) ? null : groups;
}

/**
 * EM QUE BALDE DE TETO ESTE ENDERECO CAI — a chave dos tetos por IP, nunca
 * gravada em claro (quem a usa hasheia com sal).
 *
 * POR QUE O IPv6 CONTA POR /64. Antes de 02/10 08:15 isto nao importava: a API
 * via o IP do proxy da Railway para todo mundo. Com `TRUST_PROXY` certo, o IP
 * e o do cliente — e as operadoras moveis no Brasil entregam IPv6 com
 * enderecos TEMPORARIOS (RFC 8981) dentro do mesmo /64 do aparelho: girar o
 * endereco e de graca e automatico. Contando por /128, quem gira escapa de
 * todo teto por IP (pedido, cotacao, login, codigo, tentativas de cartao) e da
 * regra de IP do 1o pedido. O /64 e a menor fatia que a operadora entrega a
 * UMA linha; contar mais largo (/56, /48) juntaria vizinhos de rede.
 *
 * O /64 E O PISO, NAO O TETO — risco residual ACEITO nesta onda (revisao de
 * engenharia da R3, E3): quem tem um bloco maior ainda gira o endereco entre
 * baldes — uma delegacao domestica /56 da 256 baldes, um /48 de tunel
 * gratuito da 65.536. Um segundo nivel mais largo (/48 com teto 8 a 16 vezes
 * maior) so nos tetos que protegem dinheiro (tentativas de cartao, `admit` da
 * senha, pedido) fica para depois de medir a fatia de IPv6 real: o campo
 * `clientIpFamily` do log `http.request.completed` existe para isso.
 *
 *   - IPv4: o PROPRIO texto, sem mudanca. Os hashes de IPv4 ja gravados
 *     (`sourceIpHash`, chaves do Redis) continuam batendo — compatibilidade
 *     total para a maior parte do trafego.
 *   - IPv4 mapeado (`::ffff:1.2.3.4`, tambem na forma hexadecimal): PASSA a
 *     contar como o IPv4 — essa chave muda junto com a do IPv6 (antes era o
 *     texto mapeado). Inofensivo atras do proxy confiavel: a borda escreve o
 *     IPv4 puro no XFF.
 *   - IPv6 (com ou sem `%zona`): o prefixo /64 normalizado, por exemplo
 *     `2804:1b3:a:b::/64`. O historico por /128 deixa de casar; ele cobre o
 *     periodo de 02/10/2026 08:15 (quando `TRUST_PROXY` passou a entregar o
 *     IP do cliente; antes era o IP do proxy para todos) ate o deploy desta
 *     mudanca.
 *   - NAT64 (`64:ff9b::/96`), Teredo, IPv4-compativel e loopback colapsam num
 *     balde /64 so cada. Nao sao alcancaveis como `req.ip` vindo da internet
 *     publica: a borda escreve o IP do par TCP e a ponte valida com `isIP`.
 *   - Qualquer outra coisa: `unknown` (um balde so para o que nao se le, como
 *     o `getTracker` ja fazia).
 */
export function ipBucketOf(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) return 'unknown';
  const zoneless = value.split('%')[0];
  const mapped = zoneless.replace(/^::ffff:(?=\d+\.)/i, '');
  const family = isIP(mapped);
  if (family === 4) return mapped;
  if (family !== 6) return 'unknown';
  const groups = ipv6Groups(mapped.toLowerCase());
  if (!groups) return 'unknown';
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    // Mapeado na forma hexadecimal (`::ffff:102:304`): e o IPv4 1.2.3.4.
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]
      .map(String)
      .join('.');
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/**
 * A FAMILIA de `req.ip`, para o log de acesso medir a fatia de IPv6 (e,
 * portanto, o alcance do balde /64) sem gravar endereco nenhum.
 */
export function clientIpFamilyOf(value: unknown): 'v4' | 'v6' | 'unknown' {
  const bucket = ipBucketOf(value);
  if (bucket === 'unknown') return 'unknown';
  return bucket.endsWith('::/64') ? 'v6' : 'v4';
}

/** A classe que o log publica para `req.ip`. */
export function clientIpKindOf(value: unknown): ClientIpKind {
  const range = ipRangeOf(value);
  if (
    range === 'public' ||
    range === 'loopback' ||
    range === 'documentation' ||
    range === 'unknown'
  ) {
    return range;
  }
  return 'private';
}
