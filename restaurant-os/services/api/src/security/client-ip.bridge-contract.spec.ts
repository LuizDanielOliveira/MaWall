import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BridgeNonceCache, verifyStorefrontClientIp } from './client-ip';

/**
 * A PONTE DA LOJA × A API, COM AS DUAS PECAS DE VERDADE (achado m6 da revisao
 * de seguranca da onda R0, 02/10/2026).
 *
 * Ate aqui cada lado reimplementava o contrato do cabecalho a mao
 * (`contractSignature` no teste da ponte, `signStorefrontClientIp` no spec da
 * API) e nenhum importava o outro: os dois podiam divergir com os dois testes
 * verdes. Este spec assina com a funcao REAL da ponte
 * (`apps/menu/customer-session-proxy.mjs`, `signedClientIp`) e confere com a
 * funcao REAL da API (`verifyStorefrontClientIp`).
 *
 * A ponte e um modulo ESM (`.mjs`) e o Jest daqui roda CommonJS: por isso ela
 * e executada num processo Node a parte, com relogio e nonce fixos, e devolve
 * so os cabecalhos em JSON. Nenhuma rede, nenhum segredo de verdade.
 */

const BRIDGE = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'apps',
  'menu',
  'customer-session-proxy.mjs',
);
const SECRET = 'segredo-cruzado-ponte-api-'.padEnd(48, 'c');
const NOW = Date.parse('2026-10-02T12:00:00.000Z');
const ROUTE = (path: string) => `/api/public/v1/s/design/${path}`;

type BridgeCase = { ip: string; path: string; nonce: string };

/** Assina cada caso com a ponte de verdade, num processo a parte. */
function signWithRealBridge(cases: BridgeCase[]): Array<string | null> {
  const script = `
    const { signedClientIp } = await import(${JSON.stringify(pathToFileURL(BRIDGE).href)});
    const cases = JSON.parse(process.argv[1]);
    const out = cases.map((c) => signedClientIp({
      secret: ${JSON.stringify(SECRET)},
      ip: c.ip,
      method: 'POST',
      path: c.path,
      now: ${NOW},
      nonce: c.nonce,
    }));
    process.stdout.write(JSON.stringify(out));
  `;
  const stdout = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', script, JSON.stringify(cases)],
    { encoding: 'utf8', timeout: 20_000 },
  );
  return JSON.parse(stdout) as Array<string | null>;
}

describe('ponte da loja × API: o cabecalho assinado pela ponte REAL e aceito pela API REAL', () => {
  const nonce = (n: number) => String(n).padStart(22, 'N');
  const cases: BridgeCase[] = [
    {
      ip: '187.180.162.21',
      path: ROUTE('auth/password/login'),
      nonce: nonce(1),
    },
    {
      ip: '2804:14c:5b80:8000::1',
      path: ROUTE('auth/password/register'),
      nonce: nonce(2),
    },
    {
      ip: '::ffff:187.180.162.21',
      path: ROUTE('auth/otp/verify'),
      nonce: nonce(3),
    },
    {
      ip: '187.180.162.21',
      path: ROUTE('auth/session/refresh'),
      nonce: nonce(4),
    },
    // Assinado pela ponte para uma rota que ela NAO chama: a API recusa.
    { ip: '187.180.162.21', path: ROUTE('orders'), nonce: nonce(5) },
  ];
  let headers: Array<string | null>;
  beforeAll(() => {
    headers = signWithRealBridge(cases);
  });

  const verify = (
    header: string | null,
    path: string,
    nonces = new BridgeNonceCache(),
  ) =>
    verifyStorefrontClientIp({
      header,
      method: 'POST',
      path,
      secret: SECRET,
      now: NOW + 1_000,
      nonces,
    });

  it('IPv4, IPv6 e IPv4 mapeado: aceitos, com o IP do cliente', () => {
    expect(verify(headers[0], cases[0].path)).toEqual({
      status: 'accepted',
      ip: '187.180.162.21',
    });
    expect(verify(headers[1], cases[1].path)).toEqual({
      status: 'accepted',
      ip: '2804:14c:5b80:8000::1',
    });
    expect(verify(headers[2], cases[2].path)).toEqual({
      status: 'accepted',
      ip: '187.180.162.21',
    });
  });

  it('o mesmo cabecalho uma segunda vez: replay recusado', () => {
    const nonces = new BridgeNonceCache();
    expect(verify(headers[3], cases[3].path, nonces)).toMatchObject({
      status: 'accepted',
    });
    expect(verify(headers[3], cases[3].path, nonces)).toEqual({
      status: 'rejected',
      reason: 'replayed',
    });
  });

  it('levado para outra rota da ponte: a assinatura nao casa', () => {
    expect(verify(headers[0], ROUTE('auth/password/register'))).toEqual({
      status: 'rejected',
      reason: 'signature',
    });
  });

  it('assinado para uma rota fora da ponte (POST /orders): a API ignora (achado M2)', () => {
    expect(headers[4]).toEqual(expect.any(String));
    expect(verify(headers[4], cases[4].path)).toEqual({
      status: 'rejected',
      reason: 'route',
    });
  });
});
