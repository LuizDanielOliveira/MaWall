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
/** A instancia que a loja declara: sem ela, a reserva nao existe. */
const OSRM_DECLARADO = 'https://osrm.interno.example';
const OSRM_HOST = 'osrm.interno.example';

describe('o roteirizador fora do ar deixa rastro', () => {
  const fetchOriginal = global.fetch;
  let avisos: string[];

  const osrmOriginal = process.env.OSRM_URL;

  beforeEach(() => {
    avisos = [];
    /*
     * A RESERVA E DECLARADA, e e por isso que ela responde (19/09/2026).
     *
     * Antes o provedor caia sozinho no `router.project-osrm.org` publico e
     * estes casos mediam a queda DELE. O default era o vazamento — o par de
     * coordenadas do cliente indo para um terceiro — e saiu. O que esta suite
     * guarda (a queda deixa rastro, com host e motivo, e alimenta o /metrics)
     * continua valendo identico; o host medido agora e o que a loja declarou.
     */
    process.env.OSRM_URL = OSRM_DECLARADO;
    jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((mensagem: unknown) => {
        avisos.push(String(mensagem));
      });
  });

  afterEach(() => {
    global.fetch = fetchOriginal;
    if (osrmOriginal === undefined) delete process.env.OSRM_URL;
    else process.env.OSRM_URL = osrmOriginal;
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
    expect(aviso.provider).toBe(OSRM_HOST);
    expect(aviso.quedas).toBe(1);
    expect(provider.routingFailures[OSRM_HOST]).toBe(1);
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
    expect(aviso.provider).toBe(OSRM_HOST);
    expect(aviso.reason).toBe('network');
    expect(aviso.quedas).toBe(1);

    // A rajada continua sem afogar o log: a linha e uma por host por minuto.
    // O que ficou sem linha viaja em `quedasSilenciadas` e, inteiro, na serie.
    await provider.route({ lat: -23.5, lng: -46.6 }, DESTINO);
    expect(avisos).toHaveLength(1);
    expect(provider.routingFailures[OSRM_HOST]).toBe(2);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_routing_provider_failures_total{provider="osrm",reason="network"} 2',
    );
  });
});

/**
 * A CASA DO CLIENTE NAO SAI DAQUI SEM INSTANCIA DECLARADA.
 *
 * A URL do OSRM nao leva um endereco: leva `origem;destino` em coordenadas. A
 * origem e a loja, fixa; o destino e a porta de quem pediu, com precisao de
 * metros. Ate 19/09/2026, sem `OSRM_URL`, isso ia por padrao para o servidor
 * de DEMONSTRACAO publico do projeto OSRM — sem contrato, sem operador
 * definido, e registrado no log de acesso de quem hospeda.
 *
 * Como o geocoder em 29/08, a reserva passou a ser CONDICIONAL. Estes casos
 * sao o que fica vermelho se o default voltar por qualquer caminho: um `??`
 * reposto, uma constante de modulo, um valor no `.env.example` promovido a
 * padrao de codigo.
 */
describe('sem instancia declarada, a reserva de roteirizacao nao sai', () => {
  const fetchOriginal = global.fetch;
  const osrmOriginal = process.env.OSRM_URL;
  const mapboxOriginal = process.env.MAPBOX_TOKEN;

  beforeEach(() => {
    delete process.env.OSRM_URL;
    delete process.env.MAPBOX_TOKEN;
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    global.fetch = fetchOriginal;
    if (osrmOriginal === undefined) delete process.env.OSRM_URL;
    else process.env.OSRM_URL = osrmOriginal;
    if (mapboxOriginal === undefined) delete process.env.MAPBOX_TOKEN;
    else process.env.MAPBOX_TOKEN = mapboxOriginal;
    jest.restoreAllMocks();
  });

  it('nao faz chamada nenhuma — nem ao demo publico, nem a lugar algum', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    await new RoutingProvider().route(ORIGEM, DESTINO);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('degrada para linha reta, e DIZ que e linha reta', async () => {
    global.fetch = jest.fn() as never;

    const rota = await new RoutingProvider().route(ORIGEM, DESTINO);

    // O sistema nao inventa uma rua: ele marca a estimativa como estimativa.
    expect(rota.source).toBe('straight');
  });

  /*
   * A CONTRAPROVA. Sem ela, apagar a chamada de OSRM inteira passaria nos dois
   * casos acima — e o teste estaria medindo "nao chama" em vez de "so chama
   * quem foi declarado".
   */
  it('com a instancia declarada, a reserva volta a sair — para ELA', async () => {
    process.env.OSRM_URL = OSRM_DECLARADO;
    /*
     * O DUBLE E TIPADO, e nao `jest.fn()` cru: sem os parametros de tipo,
     * `mock.calls[0][0]` volta `any` e a leitura da URL entra no orcamento de
     * `no-unsafe-member-access`. Divida de lint vinda de teste se paga tipando
     * o duble, nunca subindo o teto.
     */
    const fetchMock = jest
      .fn<Promise<{ ok: boolean; status: number }>, [string]>()
      .mockResolvedValue({ ok: false, status: 500 });
    global.fetch = fetchMock as never;

    await new RoutingProvider().route(ORIGEM, DESTINO);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain(OSRM_HOST);
  });
});
