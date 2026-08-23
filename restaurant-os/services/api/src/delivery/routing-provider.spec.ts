import { Logger } from '@nestjs/common';
import { MetricsService } from '../observability/metrics.service';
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
    // Nomes do allowlist do `SafeStructuredLogger`: com `host`/`detalhe` o
    // aviso chegava ao agregador so como impressao digital sha256.
    expect(aviso.reason).toBe('HTTP 403');
    expect(aviso.provider).toBe('router.project-osrm.org');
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

  it('rede fora avisa com os mesmos campos do 4xx e alimenta o /metrics', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('fetch failed')) as never;
    const metrics = new MetricsService();
    const provider = new RoutingProvider(metrics);

    await provider.route(ORIGEM, DESTINO);

    // ANTES este ramo so fazia `logger.debug(texto livre)` — que o
    // `SafeStructuredLogger` reduz a `messageFingerprint` — e a prova aceitava
    // ZERO aviso porque o contador "alimentava o alerta". Nao alimentava:
    // `routingFailures` nao tinha nenhum leitor de producao.
    expect(avisos).toHaveLength(1);
    const aviso = JSON.parse(avisos[0]) as Record<string, unknown>;
    expect(aviso.event).toBe('routing_provider_unavailable');
    expect(aviso.provider).toBe('router.project-osrm.org');
    expect(aviso.reason).toBe('network');
    expect(aviso.quedas).toBe(1);

    // A rajada continua sem afogar o log: a linha e uma por host por minuto.
    // O que ficou sem linha viaja em `quedasSilenciadas` e, inteiro, na serie.
    await provider.route({ lat: -23.5, lng: -46.6 }, DESTINO);
    expect(avisos).toHaveLength(1);
    expect(provider.routingFailures['router.project-osrm.org']).toBe(2);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_routing_provider_failures_total{provider="osrm",reason="network"} 2',
    );
  });
});
