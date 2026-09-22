import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';
import { MetricsService } from '../observability/metrics.service';
import { SafeStructuredLogger } from '../observability/structured-logger';
import {
  controllerMetadata,
  handlerMetadata,
  requiredPermissions,
} from '../testing/controller-metadata';
import { AddressSearchService } from './address-search.service';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { GeocodingProvider } from './geocoding-provider';
import { RoutingProvider } from './routing-provider';

/**
 * SEC-MAPBOX-001 — O ADAPTADOR MAPBOX SOB CONTRATO.
 *
 * A Mapbox e o unico terceiro que este sistema paga por chamada E que devolve
 * numero que vira dinheiro: distancia cotada, taxa de entrega e area de
 * cobertura saem dela. Tres consequencias definem o que estas provas guardam.
 *
 * 1. SEGREDO. O token de SERVIDOR compra Directions, Isochrone e Geocoding, e
 *    viaja na QUERY STRING. Ele nao pode sair para o navegador (o payload da
 *    Central desenha o mapa com um token) nem para o log (onde ele acabaria no
 *    agregador e em qualquer print colado num chamado).
 * 2. DEGRADACAO DECLARADA. Todo caminho de falha desta integracao devolve um
 *    numero PIOR em vez de um erro: 401 cai para a reserva, 429/5xx/timeout
 *    caem para linha reta (haversine x sinuosidade). Um sistema que degrada em
 *    silencio erra a taxa de entrega sem nenhum log — por isso a fonte e
 *    sempre declarada (`source`, `liveTraffic`) e a queda e sempre contada.
 * 3. CUSTO. Cada tecla digitada no balcao pode virar uma chamada paga. Repetir
 *    a mesma pergunta tem que custar UMA chamada, nao N — e "repetir" inclui
 *    as chamadas que ainda estao EM VOO, que e a forma como a repeticao
 *    realmente acontece num campo de busca com debounce.
 *
 * O ADAPTADOR FALSO. A costura desta integracao e a `fetch` do WHATWG: os tres
 * provedores so falam com o mundo por ela. `FakeGeoHttp` ocupa essa costura,
 * REGISTRA cada chamada (host, caminho, parametros, cabecalhos, se havia prazo)
 * e responde o que o teste programou — inclusive as falhas que nao da para
 * produzir de proposito contra a Mapbox real.
 *
 * A LINHA DE LOG MEDIDA E A DE PRODUCAO. O que os provedores passam para o
 * `Logger` do Nest NAO e o que sai no agregador: o logger do processo e o
 * `SafeStructuredLogger` (api.bootstrap.ts), que reparseia o JSON e troca por
 * impressao digital sha256 todo campo de texto cujo nome esteja fora do
 * allowlist. Provar a degradacao declarada na string BRUTA provaria um aviso
 * que ninguem le; por isso o espiao aqui tambem alimenta um
 * `SafeStructuredLogger` de verdade e as provas de observabilidade leem
 * `linhasDeProducao`.
 */

/* ------------------------------------------------------ adaptador falso */

type RespostaProgramada =
  | { tipo: 'json'; corpo: unknown }
  | { tipo: 'httpErro'; status: number }
  | { tipo: 'corpoIlegivel' }
  | { tipo: 'redeFora'; mensagem: string }
  | { tipo: 'penduraAteOPrazo' }
  | { tipo: 'seguraAteLiberar'; corpo: unknown };

interface ChamadaRegistrada {
  host: string;
  caminho: string;
  parametros: Record<string, string>;
  cabecalhos: Record<string, string>;
  /** A chamada carrega prazo de aborto? Sem ele o balcao fica pendurado. */
  temPrazo: boolean;
  /** So para as provas de segredo — nunca vai para log de producao. */
  urlCompleta: string;
}

interface InitDeFetch {
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

function erroDeAborto(): Error {
  const erro = new Error('This operation was aborted');
  erro.name = 'AbortError';
  return erro;
}

function respostaJson(corpo: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(corpo),
  } as unknown as Response;
}

/**
 * O adaptador falso da costura HTTP.
 *
 * `programar` casa por SUBSTRING da URL, na ordem de registro: uma regra para
 * `api.mapbox.com/directions`, outra para `nominatim`, e assim por diante. O
 * padrao — quando nenhuma regra casa — e 404, porque um teste que esqueceu de
 * programar um degrau precisa ver a cadeia inteira degradar, e nao um sucesso
 * que ninguem pediu.
 *
 * REPROGRAMAR SUBSTITUI, E ISSO E O PONTO. A versao anterior so empilhava, e
 * `responder` resolvia com o PRIMEIRO casamento: um teste que trocava a
 * resposta de um host no meio do caminho — exatamente o que uma injecao de
 * falha depois de um acerto faz — continuava recebendo a resposta velha e
 * passava acreditando que tinha derrubado o provedor.
 */
class FakeGeoHttp {
  readonly chamadas: ChamadaRegistrada[] = [];
  private readonly regras: Array<{
    quando: string;
    responde: RespostaProgramada;
  }> = [];
  private readonly seguradas: Array<() => void> = [];

  programar(quando: string, responde: RespostaProgramada): this {
    const existente = this.regras.findIndex((regra) => regra.quando === quando);
    if (existente >= 0) this.regras[existente] = { quando, responde };
    else this.regras.push({ quando, responde });
    return this;
  }

  instalar(): void {
    globalThis.fetch = this.responder;
  }

  chamadasPara(fragmento: string): ChamadaRegistrada[] {
    return this.chamadas.filter((chamada) =>
      `${chamada.host}${chamada.caminho}`.includes(fragmento),
    );
  }

  /** Solta as respostas `seguraAteLiberar` — o gatilho das provas de voo. */
  liberar(): void {
    for (const solta of this.seguradas.splice(0)) solta();
  }

  private readonly responder = async (
    entrada: unknown,
    init?: InitDeFetch,
  ): Promise<Response> => {
    const bruta = String(entrada);
    const url = new URL(bruta);
    this.chamadas.push({
      host: url.host,
      caminho: url.pathname,
      parametros: Object.fromEntries(url.searchParams.entries()),
      cabecalhos: { ...(init?.headers ?? {}) },
      temPrazo: Boolean(init?.signal),
      urlCompleta: bruta,
    });

    const regra = this.regras.find((candidata) =>
      bruta.includes(candidata.quando),
    );
    const resposta: RespostaProgramada = regra?.responde ?? {
      tipo: 'httpErro',
      status: 404,
    };

    switch (resposta.tipo) {
      case 'json':
        return respostaJson(resposta.corpo);
      case 'httpErro':
        return {
          ok: false,
          status: resposta.status,
          json: () => Promise.resolve({}),
        } as unknown as Response;
      case 'corpoIlegivel':
        return {
          ok: true,
          status: 200,
          json: () =>
            Promise.reject(new SyntaxError('Unexpected token < in JSON')),
        } as unknown as Response;
      case 'redeFora':
        throw new TypeError(resposta.mensagem);
      case 'penduraAteOPrazo':
        return new Promise<Response>((_resolver, rejeitar) => {
          init?.signal?.addEventListener('abort', () =>
            rejeitar(erroDeAborto()),
          );
        });
      case 'seguraAteLiberar':
        return new Promise<Response>((resolver) => {
          this.seguradas.push(() => resolver(respostaJson(resposta.corpo)));
        });
    }
  };
}

/* ------------------------------------------------------------ constantes */

/** Placeholder MAIUSCULO: nenhum token real entra em teste nem em fixture. */
const TOKEN_DE_SERVIDOR = 'sk.PLACEHOLDER_TOKEN_DE_SERVIDOR';
const TOKEN_PUBLICO = 'pk.PLACEHOLDER_TOKEN_PUBLICO';

/**
 * Os dois provedores de reserva sao configuraveis por ambiente e sao lidos no
 * CONSTRUTOR. Sem fixar aqui, uma maquina (ou um job de CI) com `OSRM_URL` ou
 * `NOMINATIM_URL` proprios faz toda regra programada para estes hosts deixar
 * de casar, e as provas de degradacao passariam medindo outra coisa.
 */
const OSRM_PADRAO = 'https://router.project-osrm.org';
const NOMINATIM_PADRAO = 'https://nominatim.openstreetmap.org';

const ORIGEM = { lat: -23.5613, lng: -46.6565 };
const DESTINO = { lat: -23.52, lng: -46.62 };
const TENANT = 'tenant-dono';
const BRANCH = 'branch-1';

/** A janela do cache do geocoder e de 7 dias; isto passa dela. */
const ALEM_DA_JANELA_DO_GEOCODER = 8 * 24 * 3_600_000;

const ROTA_MAPBOX = {
  routes: [
    {
      duration: 900,
      duration_typical: 780,
      distance: 5100,
      geometry: {
        coordinates: [
          [-46.6565, -23.5613],
          [-46.62, -23.52],
        ],
      },
      legs: [{ annotation: { congestion: ['heavy', 'heavy', 'moderate'] } }],
    },
  ],
};

const ROTA_OSRM = {
  routes: [
    {
      duration: 1100,
      distance: 5400,
      geometry: {
        coordinates: [
          [-46.6565, -23.5613],
          [-46.62, -23.52],
        ],
      },
    },
  ],
};

const PAULISTA_MAPBOX = {
  features: [
    {
      geometry: { coordinates: [-46.6558, -23.5614] },
      properties: {
        mapbox_id: 'addr-1',
        feature_type: 'address',
        name: 'Avenida Paulista 1578',
        full_address: 'Avenida Paulista, 1578, Sao Paulo',
        coordinates: { accuracy: 'rooftop' },
        match_code: { street: 'matched', address_number: 'matched' },
        context: {
          place: { name: 'Sao Paulo' },
          region: { region_code: 'SP' },
        },
      },
    },
  ],
};

const PAULISTA_NOMINATIM = [
  { lat: '-23.5610', lon: '-46.6550', display_name: 'Avenida Paulista (OSM)' },
];

/* -------------------------------------------------------------- ambiente */

const fetchOriginal = globalThis.fetch;
const ambienteOriginal = {
  MAPBOX_TOKEN: process.env.MAPBOX_TOKEN,
  MAPBOX_PUBLIC_TOKEN: process.env.MAPBOX_PUBLIC_TOKEN,
  OSRM_URL: process.env.OSRM_URL,
  NOMINATIM_URL: process.env.NOMINATIM_URL,
};

let http: FakeGeoHttp;
/** O que o provedor PASSOU para o Logger — a string bruta, antes do saneador. */
let linhasDeLog: string[];
/** O que o processo ESCREVE — depois do SafeStructuredLogger de producao. */
let linhasDeProducao: string[];

/** Os avisos de queda como o operador os recebe no agregador. */
function quedasDeProducao(): Array<Record<string, unknown>> {
  return linhasDeProducao
    .map((linha) => JSON.parse(linha) as Record<string, unknown>)
    .filter((registro) => registro.event === 'routing_provider_unavailable');
}

beforeEach(() => {
  http = new FakeGeoHttp();
  http.instalar();
  linhasDeLog = [];
  linhasDeProducao = [];
  const loggerDeProducao = new SafeStructuredLogger({
    write: (linha) => {
      linhasDeProducao.push(linha);
    },
  });
  for (const nivel of ['warn', 'debug', 'error', 'log'] as const) {
    jest
      .spyOn(Logger.prototype, nivel)
      .mockImplementation((mensagem: unknown, ...resto: unknown[]) => {
        linhasDeLog.push(String(mensagem));
        loggerDeProducao[nivel](mensagem, ...resto);
      });
  }
  process.env.MAPBOX_TOKEN = TOKEN_DE_SERVIDOR;
  delete process.env.MAPBOX_PUBLIC_TOKEN;
  process.env.OSRM_URL = OSRM_PADRAO;
  process.env.NOMINATIM_URL = NOMINATIM_PADRAO;
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  globalThis.fetch = fetchOriginal;
  for (const [chave, valor] of Object.entries(ambienteOriginal)) {
    if (valor === undefined) delete process.env[chave];
    else process.env[chave] = valor;
  }
});

/** DeliveryService com so as dependencias que a rota sob prova encosta. */
function servicoDeEntrega(
  prisma: unknown,
  routing: unknown,
  addressSearch: unknown,
) {
  return new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    addressSearch as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

/* ================================================================ CONTRACT */

describe('SEC-MAPBOX-001 contrato do adaptador Mapbox', () => {
  it('CONTRACT: o token de servidor (sk.) nunca sai para o navegador', () => {
    const routing = new RoutingProvider();

    // O servidor TEM credencial — transito ao vivo esta ligado.
    expect(routing.hasLiveTraffic).toBe(true);
    // E mesmo assim o navegador nao recebe nada: sem `pk.` nao ha token de mapa.
    expect(routing.publicMapboxToken).toBeNull();
  });

  it('CONTRACT: o payload de localizacao que vai ao navegador nao carrega o segredo', async () => {
    const routing = new RoutingProvider();
    const prisma = {
      branch: {
        findFirst: () =>
          Promise.resolve({
            name: 'Filial Centro',
            latitude: ORIGEM.lat,
            longitude: ORIGEM.lng,
            addressLabel: 'Avenida Paulista, 1578',
            deliveryConfig: null,
          }),
      },
    };

    const payload = await servicoDeEntrega(prisma, routing, {}).location(
      TENANT,
      BRANCH,
    );

    expect(payload.mapboxToken).toBeNull();
    // A prova que importa e sobre o CORPO INTEIRO da resposta, nao sobre um
    // campo: o segredo nao pode viajar por nenhum caminho ate o navegador.
    expect(JSON.stringify(payload)).not.toContain('sk.');
    expect(JSON.stringify(payload)).not.toContain(TOKEN_DE_SERVIDOR);
  });

  it('CONTRACT: todo payload de mapa tira o token do mesmo getter filtrado', () => {
    const fonte = readFileSync(join(__dirname, 'delivery.service.ts'), 'utf8');
    const emissores = fonte.match(/mapboxToken:.*/g) ?? [];

    // `location()` nao e o unico emissor: `overview()` alimenta o mesmo mapa da
    // Central e e o payload que a tela realmente consome. Provar o segredo so
    // em um dos dois deixaria metade da superficie de fora — e o proximo
    // emissor entraria sem prova nenhuma.
    expect(emissores.length).toBeGreaterThanOrEqual(2);
    for (const linha of emissores) {
      expect(linha).toContain('this.routing.publicMapboxToken');
    }
    // E o atalho que quebraria tudo isto de uma vez nao existe no servico.
    expect(fonte).not.toContain('process.env.MAPBOX_TOKEN');
  });

  it('CONTRACT: o token do navegador so vale com prefixo pk.', () => {
    process.env.MAPBOX_PUBLIC_TOKEN = TOKEN_PUBLICO;
    expect(new RoutingProvider().publicMapboxToken).toBe(TOKEN_PUBLICO);

    // Um segredo colado na variavel do navegador e RECUSADO na saida, e nao
    // apenas na validacao de ambiente: as duas barreiras existem de proposito.
    process.env.MAPBOX_PUBLIC_TOKEN = TOKEN_DE_SERVIDOR;
    expect(new RoutingProvider().publicMapboxToken).toBeNull();
  });

  it('CONTRACT: nem o token nem a URL entram no log quando o provedor recusa', async () => {
    http
      .programar('api.mapbox.com', { tipo: 'httpErro', status: 401 })
      .programar('router.project-osrm.org', { tipo: 'httpErro', status: 500 })
      .programar('nominatim', { tipo: 'httpErro', status: 429 });

    await new RoutingProvider().route(ORIGEM, DESTINO);
    await new GeocodingProvider().geocode('Avenida Paulista 1578');
    await new AddressSearchService().search('Avenida Paulista 1578', ORIGEM);

    expect(linhasDeLog.length).toBeGreaterThan(0);
    expect(linhasDeProducao.length).toBeGreaterThan(0);
    // Os dois lados da costura: a string que o provedor COMPOE e a linha que o
    // processo ESCREVE. O saneador nao pode ser a unica barreira — um segredo
    // que so nao vaza porque alguem o transformou em hash ja passou por um
    // `console.log` de depuracao no caminho.
    for (const linha of [...linhasDeLog, ...linhasDeProducao]) {
      expect(linha).not.toContain(TOKEN_DE_SERVIDOR);
      expect(linha).not.toContain('access_token');
      expect(linha).not.toContain('https://');
      // Endereco do cliente e dado pessoal: tambem nao vai para o log.
      expect(linha).not.toContain('Avenida Paulista');
    }
  });

  it('CONTRACT: a saida do geocoder e tipada e respeita a ordem [lng, lat] do GeoJSON', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });

    const ponto = await new GeocodingProvider().geocode(
      'Avenida Paulista 1578',
    );

    // A inversao aqui e a origem classica de um pino no meio do oceano.
    //
    // `city`/`state` entraram em 18/09/2026: a area atendida da loja e
    // decidida por NOME DE MUNICIPIO, e adivinhar cidade a partir do rotulo
    // aceitaria a rua errada ("Rua Sorocaba, Sao Paulo") e recusaria a certa.
    // Quem diz a cidade e o provedor, no `context`, e nao o texto.
    expect(ponto).toEqual({
      lat: -23.5614,
      lng: -46.6558,
      label: 'Avenida Paulista, 1578, Sao Paulo',
      precisionMeters: 15,
      accuracy: 'rooftop',
      city: 'Sao Paulo',
      state: 'SP',
    });
    expect(Number.isFinite(ponto?.lat)).toBe(true);
    expect(Number.isFinite(ponto?.lng)).toBe(true);
  });

  it('CONTRACT: a rota declara fonte e se a duracao considera transito ao vivo', async () => {
    http.programar('api.mapbox.com/directions', {
      tipo: 'json',
      corpo: ROTA_MAPBOX,
    });

    const rota = await new RoutingProvider().route(ORIGEM, DESTINO);

    expect(rota.source).toBe('mapbox');
    expect(rota.liveTraffic).toBe(true);
    expect(rota.distanceMeters).toBe(5100);
    expect(rota.durationSec).toBe(900);
    expect(Number.isInteger(rota.distanceMeters)).toBe(true);
    expect(rota.congestion).toBe('HEAVY');
    expect(rota.trafficDelaySec).toBe(120);
    expect(rota.geometry).toHaveLength(2);
  });

  it('CONTRACT: consulta curta demais nao gasta cota paga', async () => {
    await expect(new GeocodingProvider().geocode('av')).resolves.toBeNull();
    await expect(
      new AddressSearchService().search('av', ORIGEM),
    ).resolves.toEqual([]);

    expect(http.chamadas).toHaveLength(0);
  });

  it('CONTRACT: a isocrona respeita o limite de contornos e de minutos', async () => {
    http.programar('api.mapbox.com/isochrone', {
      tipo: 'json',
      corpo: { features: [] },
    });

    await new RoutingProvider().isochrone(ORIGEM, [0, 90, 200, 5, 30, 30]);

    const [chamada] = http.chamadasPara('isochrone');
    // Fora de 1..60 e grampeado, duplicata some, e o teto e 4 contornos.
    expect(chamada.parametros.contours_minutes).toBe('1,5,30,60');
  });
});

/* ============================================================ FAKE_ADAPTER */

describe('SEC-MAPBOX-001 adaptador falso na costura HTTP', () => {
  it('FAKE_ADAPTER: o falso registra a chamada de geocodificacao com os limites do contrato', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });

    await new GeocodingProvider().geocode('Avenida Paulista 1578');

    const [chamada] = http.chamadasPara('api.mapbox.com');
    expect(chamada.host).toBe('api.mapbox.com');
    expect(chamada.caminho).toBe('/search/geocode/v6/forward');
    expect(chamada.parametros.country).toBe('br');
    expect(chamada.parametros.limit).toBe('1');
    expect(chamada.parametros.language).toBe('pt');
    expect(chamada.parametros.access_token).toBe(TOKEN_DE_SERVIDOR);
    expect(chamada.temPrazo).toBe(true);
  });

  it('FAKE_ADAPTER: a busca do balcao leva o vies de proximidade da loja', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });

    await new AddressSearchService().search('Rua das Flores 100', ORIGEM);

    const [chamada] = http.chamadasPara('api.mapbox.com');
    // `proximity` e `lng,lat` — a mesma inversao do GeoJSON.
    expect(chamada.parametros.proximity).toBe(`${ORIGEM.lng},${ORIGEM.lat}`);
    expect(chamada.parametros.limit).toBe('5');
    expect(chamada.temPrazo).toBe(true);
  });

  it('FAKE_ADAPTER: o servico so fala pela costura — a reserva se identifica no OSM', async () => {
    delete process.env.MAPBOX_TOKEN;
    http.programar('nominatim', { tipo: 'json', corpo: PAULISTA_NOMINATIM });

    const ponto = await new GeocodingProvider().geocode(
      'Avenida Paulista 1578',
    );

    expect(ponto?.label).toBe('Avenida Paulista (OSM)');
    const [chamada] = http.chamadasPara('nominatim');
    // Pedido anonimo ao OSM e bloqueado, e o bloqueio nao avisa.
    expect(chamada.cabecalhos['User-Agent']).toMatch(/RestaurantOS/);
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(0);
  });

  it('FAKE_ADAPTER: reprogramar um host SUBSTITUI a resposta, e nao vira regra morta', async () => {
    // Sem isto, uma injecao de falha registrada depois de um sucesso para o
    // mesmo host nunca era servida: o teste media um cache e acreditava estar
    // medindo uma queda.
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });
    http.programar('api.mapbox.com', { tipo: 'httpErro', status: 500 });
    http.programar('nominatim', { tipo: 'json', corpo: PAULISTA_NOMINATIM });

    const ponto = await new GeocodingProvider().geocode(
      'Avenida Paulista 1578',
    );

    expect(ponto?.label).toBe('Avenida Paulista (OSM)');
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
  });
});

/* ========================================================= FAULT_INJECTION */

describe('SEC-MAPBOX-001 injecao de falha no provedor externo', () => {
  it('FAULT_INJECTION: 401 de token revogado cai para a reserva sem quebrar o pedido', async () => {
    http
      .programar('api.mapbox.com', { tipo: 'httpErro', status: 401 })
      .programar('nominatim', { tipo: 'json', corpo: PAULISTA_NOMINATIM });

    const ponto = await new GeocodingProvider().geocode(
      'Avenida Paulista 1578',
    );

    expect(ponto).toEqual({
      lat: -23.561,
      lng: -46.655,
      label: 'Avenida Paulista (OSM)',
      precisionMeters: 800,
      accuracy: null,
      // A RESERVA DESTE FIXTURE NAO DIZ A CIDADE, e isso e um fato util: sem
      // `address` na resposta, `city` volta nula, o endereco e classificado
      // como INCERTO e a tela o mostra MARCADO — nunca escondido e nunca
      // passando por endereco confirmado da cidade da loja.
      city: null,
      state: null,
    });
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(http.chamadasPara('nominatim')).toHaveLength(1);
  });

  it('FAULT_INJECTION: 401 no roteirizador vira rota da reserva, e o aviso que o operador recebe diz qual provedor caiu', async () => {
    http
      .programar('api.mapbox.com/directions', { tipo: 'httpErro', status: 401 })
      .programar('router.project-osrm.org', { tipo: 'json', corpo: ROTA_OSRM });

    const routing = new RoutingProvider();
    const rota = await routing.route(ORIGEM, DESTINO);

    expect(rota.source).toBe('osrm');
    // A tela deixa de prometer transito ao vivo — a degradacao e declarada.
    expect(rota.liveTraffic).toBe(false);
    expect(rota.distanceMeters).toBe(5400);
    expect(routing.routingFailures['api.mapbox.com']).toBe(1);

    // A LINHA DE PRODUCAO, nao a string bruta. O SafeStructuredLogger troca por
    // sha256 todo campo de texto fora do allowlist: com os nomes errados este
    // aviso chegava ao agregador como `hostFingerprint`/`detalheFingerprint` e
    // dizia que ALGO caiu sem dizer o que nem por que — que e o unico conteudo
    // util dele.
    const [aviso] = quedasDeProducao();
    expect(aviso.provider).toBe('api.mapbox.com');
    expect(aviso.reason).toBe('HTTP 401');
    expect(aviso.quedas).toBe(1);
    expect(aviso.outcome).toBe(
      'rota cai para linha reta ate o provedor voltar',
    );
    expect(
      Object.keys(aviso).filter((campo) => campo.endsWith('Fingerprint')),
    ).toEqual([]);
  });

  it('FAULT_INJECTION: 429 de cota estourada degrada para linha reta marcada', async () => {
    http
      .programar('api.mapbox.com/directions', { tipo: 'httpErro', status: 429 })
      .programar('router.project-osrm.org', { tipo: 'httpErro', status: 429 });

    const routing = new RoutingProvider();
    const rota = await routing.route(ORIGEM, DESTINO);

    expect(rota.source).toBe('straight');
    expect(rota.liveTraffic).toBe(false);
    // A loja nao para: sai um numero pior, nunca uma excecao no balcao.
    expect(rota.distanceMeters).toBeGreaterThan(0);
    expect(routing.routingFailures['api.mapbox.com']).toBe(1);
    expect(routing.routingFailures['router.project-osrm.org']).toBe(1);
  });

  it('FAULT_INJECTION: 5xx nos dois provedores mantem a cotacao viva e conta as quedas', async () => {
    http
      .programar('api.mapbox.com/directions', { tipo: 'httpErro', status: 503 })
      .programar('router.project-osrm.org', { tipo: 'httpErro', status: 502 });

    const routing = new RoutingProvider();
    const opcoes = await routing.routes(ORIGEM, DESTINO);

    expect(opcoes).toHaveLength(1);
    expect(opcoes[0].source).toBe('straight');
    expect(opcoes[0].congestion).toBe('UNKNOWN');
    expect(opcoes[0].trafficDelaySec).toBeNull();
    const quedas = quedasDeProducao();
    expect(quedas.map((aviso) => aviso.provider)).toEqual([
      'api.mapbox.com',
      'router.project-osrm.org',
    ]);
    expect(quedas.map((aviso) => aviso.reason)).toEqual([
      'HTTP 503',
      'HTTP 502',
    ]);
  });

  /**
   * O RAMO DE REDE ERA O UNICO CEGO, E E O MAIS COMUM.
   *
   * Ate aqui rede fora e prazo estourado so faziam `logger.debug(texto
   * livre)`, que o `SafeStructuredLogger` reduz a
   * `{event:'application.message', messageFingerprint}` — nada legivel chega
   * ao agregador. A prova antiga aceitava isso porque assertava no getter
   * `routingFailures`, um contador em memoria SEM NENHUM CHAMADOR DE
   * PRODUCAO: o teste passava verde sobre uma queda que ninguem podia ver.
   *
   * As duas provas abaixo passam a medir o que PRODUCAO emite — a linha
   * estruturada e a serie do `/metrics`, que e o leitor de verdade.
   */
  it('FAULT_INJECTION: rede fora vira aviso estruturado legivel e serie no /metrics', async () => {
    http
      .programar('api.mapbox.com/directions', {
        tipo: 'redeFora',
        mensagem: 'fetch failed',
      })
      .programar('router.project-osrm.org', {
        tipo: 'redeFora',
        mensagem: 'fetch failed',
      });

    const metrics = new MetricsService();
    const rota = await new RoutingProvider(metrics).route(ORIGEM, DESTINO);

    expect(rota.source).toBe('straight');

    // 1) O QUE O AGREGADOR RECEBE. Os dois provedores nomeados, a causa em
    //    campo do allowlist e o unico hash presente sendo o do erro — que e o
    //    canal por onde a mensagem (que pode carregar a URL com token) viaja.
    const quedas = quedasDeProducao();
    expect(quedas.map((aviso) => aviso.provider)).toEqual([
      'api.mapbox.com',
      'router.project-osrm.org',
    ]);
    expect(quedas.map((aviso) => aviso.reason)).toEqual(['network', 'network']);
    expect(quedas.map((aviso) => aviso.errorType)).toEqual([
      'TypeError',
      'TypeError',
    ]);
    for (const aviso of quedas) {
      expect(aviso.outcome).toBe(
        'rota cai para linha reta ate o provedor voltar',
      );
      expect(
        Object.keys(aviso).filter((campo) => campo.endsWith('Fingerprint')),
      ).toEqual(['errorFingerprint']);
    }

    // 2) O LEITOR DE PRODUCAO DO CONTADOR. Sem esta serie a queda existia so
    //    num getter que nenhum codigo de producao chamava.
    const exposicao = metrics.renderPrometheus();
    expect(exposicao).toContain(
      'restaurant_os_routing_provider_failures_total{provider="mapbox",reason="network"} 1',
    );
    expect(exposicao).toContain(
      'restaurant_os_routing_provider_failures_total{provider="osrm",reason="network"} 1',
    );
  });

  it('FAULT_INJECTION: o prazo estoura, a rota degrada e o timeout sai separado da queda de rede', async () => {
    jest.useFakeTimers();
    http
      .programar('api.mapbox.com/directions', { tipo: 'penduraAteOPrazo' })
      .programar('router.project-osrm.org', { tipo: 'penduraAteOPrazo' });

    const metrics = new MetricsService();
    const routing = new RoutingProvider(metrics);
    const pendente = routing.route(ORIGEM, DESTINO);
    // Os dois degraus tem 6s de prazo, um depois do outro.
    await jest.advanceTimersByTimeAsync(20_000);
    const rota = await pendente;

    expect(rota.source).toBe('straight');
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(http.chamadas.every((chamada) => chamada.temPrazo)).toBe(true);

    // O aborto e de 6s: TODA janela lenta da Mapbox cai aqui. Se isto ficasse
    // sem sinal, uma degradacao de horas seria invisivel para o operador.
    const quedas = quedasDeProducao();
    expect(quedas.map((aviso) => aviso.provider)).toEqual([
      'api.mapbox.com',
      'router.project-osrm.org',
    ]);
    expect(quedas.map((aviso) => aviso.reason)).toEqual(['timeout', 'timeout']);
    expect(quedas.map((aviso) => aviso.errorType)).toEqual([
      'AbortError',
      'AbortError',
    ]);

    // `timeout` e serie propria, e nao `network`: cota estourada se resolve no
    // painel do parceiro e janela lenta nao — o rotulo e a acao do operador.
    const exposicao = metrics.renderPrometheus();
    expect(exposicao).toContain(
      'restaurant_os_routing_provider_failures_total{provider="mapbox",reason="timeout"} 1',
    );
    expect(exposicao).toContain(
      'restaurant_os_routing_provider_failures_total{provider="osrm",reason="timeout"} 1',
    );
    expect(exposicao).toContain(
      'restaurant_os_routing_provider_failures_total{provider="mapbox",reason="network"} 0',
    );
  });

  it('FAULT_INJECTION: resposta malformada nao lanca — cai um degrau e marca a fonte', async () => {
    http
      .programar('api.mapbox.com/directions', {
        tipo: 'json',
        corpo: { routes: 'isto-nao-e-uma-lista' },
      })
      .programar('router.project-osrm.org', {
        tipo: 'json',
        corpo: { routes: [{ geometry: { coordinates: [[-46.6]] } }] },
      });

    const rota = await new RoutingProvider().route(ORIGEM, DESTINO);

    expect(rota.source).toBe('straight');
    expect(rota.geometry).toHaveLength(2);
  });

  it('FAULT_INJECTION: corpo ilegivel no geocoder devolve nulo, e nao uma coordenada inventada', async () => {
    http
      .programar('api.mapbox.com', { tipo: 'corpoIlegivel' })
      .programar('nominatim', { tipo: 'corpoIlegivel' });

    await expect(
      new GeocodingProvider().geocode('Avenida Paulista 1578'),
    ).resolves.toBeNull();
  });

  it('FAULT_INJECTION: coordenada nao numerica na busca vira lista vazia, nunca um pino no oceano', async () => {
    http.programar('api.mapbox.com', {
      tipo: 'json',
      corpo: {
        features: [
          {
            geometry: { coordinates: ['abc', 'def'] },
            properties: { name: 'Rua Fantasma', feature_type: 'address' },
          },
        ],
      },
    });

    await expect(
      new AddressSearchService().search('Rua Fantasma 10', ORIGEM),
    ).resolves.toEqual([]);
  });

  it('FAULT_INJECTION: o provedor cai DEPOIS de um acerto e o balcao ainda recebe coordenada', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });
    const geocoding = new GeocodingProvider();
    let agora = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => agora);

    const antes = await geocoding.geocode('Avenida Paulista 1578');
    expect(antes?.label).toBe('Avenida Paulista, 1578, Sao Paulo');

    /**
     * A JANELA TEM QUE EXPIRAR PARA A FALHA EXISTIR. Com o cache de 7 dias
     * quente, a segunda pergunta nem chega ao provedor: injetar um 500 ali
     * mediria o cache e chamaria isso de injecao de falha. Passada a janela, a
     * chamada e real, toma o 500 e desce o degrau de verdade.
     */
    agora += ALEM_DA_JANELA_DO_GEOCODER;
    http.programar('api.mapbox.com', { tipo: 'httpErro', status: 500 });
    http.programar('nominatim', { tipo: 'json', corpo: PAULISTA_NOMINATIM });

    const depois = await geocoding.geocode('Avenida Paulista 1578');

    // O caminho REAL foi percorrido: duas chamadas ao principal, uma a reserva.
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(2);
    expect(http.chamadasPara('nominatim')).toHaveLength(1);
    // E o que o balcao recebe e uma coordenada pior, nunca nulo nem excecao.
    expect(depois).toEqual({
      lat: -23.561,
      lng: -46.655,
      label: 'Avenida Paulista (OSM)',
      precisionMeters: 800,
      accuracy: null,
      // A RESERVA DESTE FIXTURE NAO DIZ A CIDADE, e isso e um fato util: sem
      // `address` na resposta, `city` volta nula, o endereco e classificado
      // como INCERTO e a tela o mostra MARCADO — nunca escondido e nunca
      // passando por endereco confirmado da cidade da loja.
      city: null,
      state: null,
    });
    expect(Number.isFinite(depois?.lat)).toBe(true);
  });
});

/* ===================================================== REPLAY_IDEMPOTENCY */

describe('SEC-MAPBOX-001 repeticao nao duplica custo', () => {
  it('REPLAY_IDEMPOTENCY: a mesma consulta N vezes gasta exatamente uma chamada paga', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });
    const geocoding = new GeocodingProvider();

    const respostas = [
      await geocoding.geocode('Avenida Paulista 1578'),
      await geocoding.geocode('avenida paulista 1578'),
      await geocoding.geocode('  Avenida Paulista 1578  '),
    ];

    // Chave normalizada: caixa e espaco em volta sao o mesmo endereco.
    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(respostas[1]).toEqual(respostas[0]);
    expect(respostas[2]).toEqual(respostas[0]);
  });

  it('REPLAY_IDEMPOTENCY: a mesma rota repetida na janela nao chama o provedor de novo', async () => {
    http.programar('api.mapbox.com/directions', {
      tipo: 'json',
      corpo: ROTA_MAPBOX,
    });
    const routing = new RoutingProvider();

    const primeira = await routing.route(ORIGEM, DESTINO);
    const segunda = await routing.route(ORIGEM, DESTINO);
    const terceira = await routing.route(ORIGEM, DESTINO);

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(segunda).toBe(primeira);
    expect(terceira).toBe(primeira);
  });

  it('REPLAY_IDEMPOTENCY: passada a janela de transito a rota e medida de novo', async () => {
    http.programar('api.mapbox.com/directions', {
      tipo: 'json',
      corpo: ROTA_MAPBOX,
    });
    const routing = new RoutingProvider();
    let agora = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => agora);

    await routing.route(ORIGEM, DESTINO);
    // O cache existe para nao duplicar custo, NAO para congelar o transito:
    // ele tem prazo, e passado o prazo a medicao volta a ser real.
    agora += 4 * 60_000;
    await routing.route(ORIGEM, DESTINO);

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(2);
  });

  it('REPLAY_IDEMPOTENCY: a mesma busca do balcao repetida reusa o resultado', async () => {
    http.programar('api.mapbox.com', { tipo: 'json', corpo: PAULISTA_MAPBOX });
    const busca = new AddressSearchService();

    await busca.search('Avenida Paulista 1578', ORIGEM);
    await busca.search('AVENIDA PAULISTA 1578', ORIGEM);
    await busca.search('Avenida Paulista 1578', ORIGEM);

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: a mesma isocrona repetida devolve a area ja comprada', async () => {
    http.programar('api.mapbox.com/isochrone', {
      tipo: 'json',
      corpo: { features: [{ type: 'Feature' }] },
    });
    const routing = new RoutingProvider();

    const primeira = await routing.isochrone(ORIGEM, [10, 20]);
    const segunda = await routing.isochrone(ORIGEM, [10, 20]);

    expect(http.chamadasPara('isochrone')).toHaveLength(1);
    expect(segunda).toBe(primeira);
  });
});

/* ============================================================= CONCURRENCY */

/**
 * A REPETICAO REAL E SIMULTANEA.
 *
 * As provas de REPLAY acima esperam uma resposta antes de perguntar de novo, e
 * so provam o cache lido depois da escrita. No balcao ninguem espera: o campo
 * de endereco dispara por tecla, a Central desenha o mapa e recalcula a taxa no
 * mesmo clique, e todas essas chamadas identicas estao EM VOO ao mesmo tempo —
 * quando o cache ainda esta vazio, porque ele so e escrito no fim. Sem dedupe
 * de voo, a promessa "uma chamada, nao N" vale exatamente para o caso que nunca
 * acontece. Aqui a resposta fica segurada ate as tres perguntas terem saido.
 */
describe('SEC-MAPBOX-001 perguntas simultaneas nao multiplicam a conta', () => {
  it('CONCURRENCY: tres buscas identicas em voo custam UMA chamada paga', async () => {
    http.programar('api.mapbox.com', {
      tipo: 'seguraAteLiberar',
      corpo: PAULISTA_MAPBOX,
    });
    const busca = new AddressSearchService();

    const emVoo = Promise.all([
      busca.search('Avenida Paulista 1578', ORIGEM),
      busca.search('Avenida Paulista 1578', ORIGEM),
      busca.search('avenida paulista 1578', ORIGEM),
    ]);
    // Nenhuma respondeu ainda: o cache esta vazio para as tres.
    expect(http.chamadasPara('api.mapbox.com').length).toBeLessThanOrEqual(1);
    http.liberar();
    const [primeira, segunda, terceira] = await emVoo;

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(primeira).toHaveLength(1);
    expect(segunda).toEqual(primeira);
    expect(terceira).toEqual(primeira);
  });

  it('CONCURRENCY: tres geocodificacoes identicas em voo custam UMA chamada paga', async () => {
    http.programar('api.mapbox.com', {
      tipo: 'seguraAteLiberar',
      corpo: PAULISTA_MAPBOX,
    });
    const geocoding = new GeocodingProvider();

    const emVoo = Promise.all([
      geocoding.geocode('Avenida Paulista 1578'),
      geocoding.geocode('AVENIDA PAULISTA 1578'),
      geocoding.geocode('  avenida paulista 1578  '),
    ]);
    http.liberar();
    const [primeira, segunda, terceira] = await emVoo;

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(primeira?.lat).toBe(-23.5614);
    expect(segunda).toEqual(primeira);
    expect(terceira).toEqual(primeira);
  });

  it('CONCURRENCY: a mesma rota pedida tres vezes no mesmo instante e medida uma vez', async () => {
    http.programar('api.mapbox.com/directions', {
      tipo: 'seguraAteLiberar',
      corpo: ROTA_MAPBOX,
    });
    const routing = new RoutingProvider();

    const emVoo = Promise.all([
      routing.route(ORIGEM, DESTINO),
      routing.route(ORIGEM, DESTINO),
      routing.route(ORIGEM, DESTINO),
    ]);
    http.liberar();
    const [primeira, segunda, terceira] = await emVoo;

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(1);
    expect(primeira.source).toBe('mapbox');
    // Mesmo objeto: as tres receberam a MESMA medicao, nao tres cotacoes que
    // poderiam divergir entre a tela e a taxa cobrada.
    expect(segunda).toBe(primeira);
    expect(terceira).toBe(primeira);
  });

  it('CONCURRENCY: passada a resposta, a chave sai do voo e a janela seguinte volta a medir', async () => {
    http.programar('api.mapbox.com/directions', {
      tipo: 'json',
      corpo: ROTA_MAPBOX,
    });
    const routing = new RoutingProvider();
    let agora = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => agora);

    await Promise.all([
      routing.route(ORIGEM, DESTINO),
      routing.route(ORIGEM, DESTINO),
    ]);
    // O dedupe de voo nao pode virar um cache eterno por acidente: passada a
    // janela do transito, a proxima pergunta e uma medicao nova.
    agora += 4 * 60_000;
    await routing.route(ORIGEM, DESTINO);

    expect(http.chamadasPara('api.mapbox.com')).toHaveLength(2);
  });
});

/* ============================================================ NEGATIVE_AUTH */

describe('SEC-MAPBOX-001 autoridade da busca de endereco', () => {
  it('NEGATIVE_AUTH: a busca de endereco nao e rota publica e exige permissao de entrega', () => {
    expect(
      requiredPermissions(
        REQUIRED_PERMISSIONS_KEY,
        DeliveryController.prototype,
        'searchAddress',
      ),
    ).toEqual(['delivery.create']);

    const guardas = (Reflect.getMetadata(GUARDS_METADATA, DeliveryController) ??
      []) as Array<{ name?: string }>;
    expect(guardas.map((guarda) => guarda.name)).toEqual(
      expect.arrayContaining(['JwtAuthGuard', 'PermissionGuard']),
    );

    // Consulta paga a geocoder com endereco de cliente nunca pode ser aberta.
    expect(
      handlerMetadata(
        PUBLIC_ROUTE_KEY,
        DeliveryController.prototype,
        'searchAddress',
      ),
    ).toBeUndefined();
    expect(
      controllerMetadata(PUBLIC_ROUTE_KEY, DeliveryController),
    ).toBeUndefined();
  });

  it('NEGATIVE_AUTH: a busca so enxerga a filial do proprio tenant', async () => {
    const consultas: Array<Record<string, unknown>> = [];
    const prisma = {
      branch: {
        findFirst: (args: { where: Record<string, unknown> }) => {
          consultas.push(args.where);
          return Promise.resolve(
            args.where.tenantId === TENANT
              ? {
                  latitude: ORIGEM.lat,
                  longitude: ORIGEM.lng,
                  deliveryConfig: null,
                }
              : null,
          );
        },
      },
    };
    const buscas: Array<{ lat: number; lng: number } | null> = [];
    const addressSearch = {
      search: (_query: string, origin: { lat: number; lng: number } | null) => {
        buscas.push(origin);
        return Promise.resolve([]);
      },
    };
    const service = servicoDeEntrega(prisma, {}, addressSearch);

    const doDono = await service.searchAddress(
      TENANT,
      BRANCH,
      'Avenida Paulista 1578',
    );
    const doInvasor = await service.searchAddress(
      'tenant-invasor',
      BRANCH,
      'Avenida Paulista 1578',
    );

    // O tenant entra no WHERE — o id da filial sozinho nunca basta.
    expect(consultas).toEqual([
      { id: BRANCH, tenantId: TENANT },
      { id: BRANCH, tenantId: 'tenant-invasor' },
    ]);
    expect(doDono.originConfigured).toBe(true);
    // O invasor nao recebe a coordenada da loja alheia nem pelo vies da busca.
    expect(doInvasor.originConfigured).toBe(false);
    expect(buscas).toEqual([ORIGEM, null]);
  });
});
