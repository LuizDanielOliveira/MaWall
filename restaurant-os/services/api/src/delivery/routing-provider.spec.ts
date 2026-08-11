import { Logger } from '@nestjs/common';
import { RoutingProvider } from './routing-provider';

/**
 * A QUEDA DO ROTEIRIZADOR PRECISA APARECER.
 *
 * `if (!res.ok) return null` engolia 403, 429 e 500 em silencio, e `routes()`
 * encadeia `mapbox ?? osrm ?? [straight]`: com o provedor fora do ar o sistema
 * continua respondendo, so que medindo em linha reta. O sintoma nao chega como
 * erro — chega como taxa de entrega e area de cobertura piorando sem uma linha
 * de log. O proprio cabecalho do arquivo ja descrevia esse cenario (token
 * publico usado no servidor toma 403) e ninguem tinha como saber que era isso.
 *
 * E o log NAO pode carregar a URL: a chamada do Mapbox leva `access_token` na
 * query string, entao logar a URL publicaria o segredo no agregador de logs e
 * em qualquer print colado num chamado.
 */

const ORIGEM = { lat: -23.55, lng: -46.63 };
const DESTINO = { lat: -23.52, lng: -46.62 };

describe('o roteirizador fora do ar deixa rastro', () => {
  const fetchOriginal = global.fetch;
  let avisos: string[];

  beforeEach(() => {
    avisos = [];
    jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((mensagem: unknown) => {
        avisos.push(String(mensagem));
      });
  });

  afterEach(() => {
    global.fetch = fetchOriginal;
    jest.restoreAllMocks();
  });

  it('avisa com status e host quando o provedor recusa, e conta a queda', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 403 }) as never;
    const provider = new RoutingProvider();

    const rota = await provider.route(ORIGEM, DESTINO);

    // A rota continua saindo — a loja nao para —, mas marcada como estimativa.
    expect(rota.source).toBe('straight');
    expect(avisos).toHaveLength(1);
    const aviso = JSON.parse(avisos[0]) as Record<string, unknown>;
    expect(aviso.event).toBe('routing_provider_unavailable');
    expect(aviso.detalhe).toBe('HTTP 403');
    expect(aviso.host).toBe('router.project-osrm.org');
    expect(aviso.quedas).toBe(1);
    expect(provider.routingFailures['router.project-osrm.org']).toBe(1);
  });

  it('nunca poe a URL no log — ela carrega o token na query string', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 401 }) as never;
    const provider = new RoutingProvider();

    await provider.route(ORIGEM, DESTINO);

    for (const aviso of avisos) {
      expect(aviso).not.toContain('access_token');
      expect(aviso).not.toContain('http://');
      expect(aviso).not.toContain('https://');
    }
  });

  it('rede fora fica em debug, mas a queda continua contada', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('fetch failed')) as never;
    const provider = new RoutingProvider();

    await provider.route(ORIGEM, DESTINO);

    // Timeout e rede fora acontecem em rajada: um `warn` por tentativa afogaria
    // o log exatamente quando ele importa. O contador, esse, nao perde nada.
    expect(avisos).toHaveLength(0);
    expect(provider.routingFailures['router.project-osrm.org']).toBe(1);
  });
});
