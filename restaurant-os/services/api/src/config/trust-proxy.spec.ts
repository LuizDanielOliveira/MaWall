import express from 'express';
import request from 'supertest';

import { parseTrustProxy } from '../api.bootstrap';

/**
 * Prova de COMPORTAMENTO, nao de configuracao.
 *
 * O preflight passou a exigir TRUST_PROXY em producao. Este spec existe para
 * demonstrar POR QUE: sem `trust proxy`, o Express reporta o IP do proxy em
 * `req.ip` para toda requisicao. Como `redis-throttler.storage.ts` usa `req.ip`
 * como tracker do rate limit, e `@Ip()` alimenta a trilha de auditoria de login,
 * o efeito e um unico bucket global e uma auditoria que aponta o balanceador.
 */

const CLIENT_IP = '203.0.113.7';
/** Um proxy na frente (a forma da Railway): o XFF traz so o cliente. */
const SINGLE_HOP = CLIENT_IP;
/** Dois proxies encadeados: o cliente fica a DOIS saltos do servidor. */
const TWO_HOPS = `${CLIENT_IP}, 70.41.3.18`;

type ProbeBody = {
  ip: string;
  ips: string[];
};

function probeBody(response: { body: unknown }): ProbeBody {
  const body = response.body;
  if (!body || typeof body !== 'object') {
    throw new TypeError('Probe response must be an object.');
  }
  const record = body as Record<string, unknown>;
  const ips: unknown[] | null = Array.isArray(record.ips)
    ? (record.ips as unknown[])
    : null;
  if (
    typeof record.ip !== 'string' ||
    !ips ||
    !ips.every((ip) => typeof ip === 'string')
  ) {
    throw new TypeError('Probe response must contain a valid ip and ips.');
  }
  return { ip: record.ip, ips };
}

function appWith(trustProxy: string | null) {
  const app = express();
  if (trustProxy !== null) {
    app.set('trust proxy', parseTrustProxy(trustProxy));
  }
  app.get('/probe', (req, response) => {
    response.json({ ip: req.ip, ips: req.ips });
  });
  return app;
}

describe('trust proxy', () => {
  it('reports the real client with one proxy in front', async () => {
    const response = await request(appWith('1'))
      .get('/probe')
      .set('X-Forwarded-For', SINGLE_HOP);

    expect(probeBody(response).ip).toBe(CLIENT_IP);
  });

  it('proves a direct client can forge req.ip when a numeric hop is trusted', async () => {
    const forged = '198.51.100.77';
    const response = await request(appWith('1'))
      .get('/probe')
      .set('X-Forwarded-For', forged);

    expect(probeBody(response).ip).toBe(forged);
  });

  it('needs the hop count to match the chain length', async () => {
    // Hop count permanece util somente em dev/test. Com dois proxies, `1`
    // ainda entrega o proxy intermediario; producao recusa essa forma porque
    // caminhos publicos de comprimentos diferentes tornam o cliente forjavel.
    const short = await request(appWith('1'))
      .get('/probe')
      .set('X-Forwarded-For', TWO_HOPS);
    expect(probeBody(short).ip).toBe('70.41.3.18');

    const exact = await request(appWith('2'))
      .get('/probe')
      .set('X-Forwarded-For', TWO_HOPS);
    expect(probeBody(exact).ip).toBe(CLIENT_IP);
  });

  it('reports the proxy — not the client — when TRUST_PROXY is absent', async () => {
    const response = await request(appWith(null))
      .get('/probe')
      .set('X-Forwarded-For', SINGLE_HOP);

    // Este e o estado que o preflight agora impede. O IP do cliente esta no
    // cabecalho e e ignorado; todos os clientes colapsam num tracker so.
    expect(probeBody(response).ip).not.toBe(CLIENT_IP);
    expect(probeBody(response).ips).toEqual([]);
  });

  it('treats an explicit false the same as absent', async () => {
    const response = await request(appWith('false'))
      .get('/probe')
      .set('X-Forwarded-For', SINGLE_HOP);

    expect(probeBody(response).ip).not.toBe(CLIENT_IP);
  });

  it('ignores a forged X-Forwarded-For chain from an untrusted peer', async () => {
    const response = await request(appWith('10.0.0.0/8'))
      .get('/probe')
      .set('X-Forwarded-For', `${CLIENT_IP}, 10.10.10.10`);

    // O socket do supertest e loopback, fora do CIDR permitido. O Express nao
    // pode atravessar o primeiro peer nao confiavel e escolher o valor forjado.
    expect(probeBody(response).ip).not.toBe(CLIENT_IP);
    expect(probeBody(response).ips).toEqual([]);
  });

  describe('parseTrustProxy', () => {
    it('maps the documented forms', () => {
      expect(parseTrustProxy('')).toBe(false);
      expect(parseTrustProxy('false')).toBe(false);
      expect(parseTrustProxy('1')).toBe(1);
      expect(parseTrustProxy('2')).toBe(2);
      expect(parseTrustProxy('10.0.0.0/8')).toEqual(['10.0.0.0/8']);
    });

    it('rejects numeric hop counts at the production parser boundary', () => {
      expect(() => parseTrustProxy('1', { allowHopCount: false })).toThrow(
        'TRUST_PROXY_INVALID',
      );
    });

    it('fails closed on broad or invalid values', () => {
      for (const value of ['true', '0', '-1', 'loopback', '*']) {
        expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY_INVALID');
      }
    });
  });
});
