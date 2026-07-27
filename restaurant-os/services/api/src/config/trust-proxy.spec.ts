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

    expect(response.body.ip).toBe(CLIENT_IP);
  });

  it('needs the hop count to match the chain length', async () => {
    // O valor de TRUST_PROXY e o numero de saltos CONFIAVEIS a partir do
    // servidor. Com dois proxies, `1` ainda entrega o proxy intermediario —
    // por isso o .env.example manda casar o numero com a topologia real.
    const short = await request(appWith('1'))
      .get('/probe')
      .set('X-Forwarded-For', TWO_HOPS);
    expect(short.body.ip).toBe('70.41.3.18');

    const exact = await request(appWith('2'))
      .get('/probe')
      .set('X-Forwarded-For', TWO_HOPS);
    expect(exact.body.ip).toBe(CLIENT_IP);
  });

  it('reports the proxy — not the client — when TRUST_PROXY is absent', async () => {
    const response = await request(appWith(null))
      .get('/probe')
      .set('X-Forwarded-For', SINGLE_HOP);

    // Este e o estado que o preflight agora impede. O IP do cliente esta no
    // cabecalho e e ignorado; todos os clientes colapsam num tracker so.
    expect(response.body.ip).not.toBe(CLIENT_IP);
    expect(response.body.ips).toEqual([]);
  });

  it('treats an explicit false the same as absent', async () => {
    const response = await request(appWith('false'))
      .get('/probe')
      .set('X-Forwarded-For', SINGLE_HOP);

    expect(response.body.ip).not.toBe(CLIENT_IP);
  });

  describe('parseTrustProxy', () => {
    it('maps the documented forms', () => {
      expect(parseTrustProxy('')).toBe(false);
      expect(parseTrustProxy('false')).toBe(false);
      expect(parseTrustProxy('true')).toBe(1);
      expect(parseTrustProxy('1')).toBe(1);
      expect(parseTrustProxy('2')).toBe(2);
      // Formas de allowlist seguem como string para o Express interpretar.
      expect(parseTrustProxy('loopback')).toBe('loopback');
      expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
    });

    it('never yields a negative hop count', () => {
      expect(parseTrustProxy('-1')).toBe('-1');
    });
  });
});
