import { ValidationPipe } from '@nestjs/common';
import { MetricsService } from './metrics.service';
import {
  normalizeRumRoute,
  RUM_APPS,
  RUM_CONNECTIONS,
  RUM_DEVICE_CLASSES,
  RUM_MAX_VALUE,
  RUM_METRICS,
  RUM_ROUTES,
  RumSampleDto,
} from './rum-sample.dto';
import { RumController } from './rum.controller';

/**
 * O CONTRATO DA UNICA ROTA QUE ACEITA MEDIDA DE UM NAVEGADOR QUALQUER.
 *
 * As perguntas sao tres, e nesta ordem: (1) o que chega vira rotulo de metrica
 * sem passar por lista fechada? (2) o dono consegue desligar sem rebuild? (3)
 * existe teto por IP? Um "nao" em qualquer uma transforma observabilidade em
 * superficie de ataque — cardinalidade infinita no coletor, medida que nao se
 * desliga, ou uma rota anonima sem freio.
 */
describe('RumController', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const metadata = {
    type: 'body' as const,
    metatype: RumSampleDto,
    data: '',
  };

  function build(configValues: Record<string, string> = {}) {
    const metrics = new MetricsService();
    const config = {
      get: <T>(key: string, fallback?: T) =>
        (configValues[key] as unknown as T) ?? fallback,
    };
    return { metrics, controller: new RumController(metrics, config as never) };
  }

  function body(overrides: Record<string, unknown> = {}) {
    return {
      version: 1,
      app: 'menu',
      route: '/pedir/:slug',
      metric: 'lcp',
      value: 2400,
      connection: '4g',
      device: 'low',
      ...overrides,
    };
  }

  it('publica o histograma em segundos a partir do valor em milissegundos', async () => {
    const { controller, metrics } = build();

    controller.observe(
      (await pipe.transform(body(), metadata)) as RumSampleDto,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_rum_web_vital_seconds_bucket{app="menu",route="/pedir/:slug",metric="lcp",le="2.5"} 1',
    );
    expect(output).toContain(
      'restaurant_os_rum_web_vital_seconds_count{app="menu",route="/pedir/:slug",metric="lcp"} 1',
    );
    expect(output).toContain(
      'restaurant_os_rum_samples_total{app="menu",metric="lcp",connection="4g",device_class="low"} 1',
    );
  });

  it('manda CLS para a serie adimensional, e nao para a de segundos', async () => {
    const { controller, metrics } = build();

    controller.observe(
      (await pipe.transform(
        body({ metric: 'cls', value: 0.12 }),
        metadata,
      )) as RumSampleDto,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_rum_layout_shift_score_bucket{app="menu",route="/pedir/:slug",le="0.15"} 1',
    );
    expect(output).not.toContain('restaurant_os_rum_web_vital_seconds_bucket');
  });

  it('separa checkpoints canonicos v2 das aproximacoes legadas', async () => {
    const { controller, metrics } = build();
    for (const version of [1, 2]) {
      controller.observe(
        (await pipe.transform(
          body({ version, metric: 'inp', value: 90 }),
          metadata,
        )) as RumSampleDto,
      );
    }
    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_rum_web_vital_seconds_count{app="menu",route="/pedir/:slug",metric="inp"} 1',
    );
    expect(output).toContain(
      'restaurant_os_rum_web_vital_seconds_count{app="menu",route="/pedir/:slug",metric="inp",definition="web_vitals_checkpoint"} 1',
    );
    expect(output).toContain(
      'restaurant_os_rum_samples_total{app="menu",metric="inp",connection="4g",device_class="low",definition="web_vitals_checkpoint"} 1',
    );
    await expect(
      pipe.transform(body({ version: 3 }), metadata),
    ).rejects.toThrow();
  });

  /*
   * O DEFEITO QUE ESTE TESTE IMPEDE. O destino do campo `route` e um ROTULO de
   * metrica. Sem a lista fechada, bastaria mandar um caminho diferente por
   * requisicao para criar uma serie nova a cada chamada — e o coletor cai por
   * cardinalidade sem que uma unica linha de erro apareca.
   */
  it('nunca deixa uma string do fio virar rotulo de rota', async () => {
    const { controller, metrics } = build();

    controller.observe(
      (await pipe.transform(
        body({ app: 'web', route: '/nao-existe-esta-rota' }),
        metadata,
      )) as RumSampleDto,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain('route="other"');
    expect(output).not.toContain('nao-existe-esta-rota');
  });

  it('colapsa a secao do painel no primeiro segmento', async () => {
    const { controller, metrics } = build();

    controller.observe(
      (await pipe.transform(
        body({ app: 'web', route: '/app/orders' }),
        metadata,
      )) as RumSampleDto,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_rum_web_vital_seconds_count{app="web",route="/app",metric="lcp"} 1',
    );
    expect(output).not.toContain('/app/orders');
  });

  it('recusa corpo com campo nao declarado, valor fora de faixa ou rota fora de forma', async () => {
    await expect(
      pipe.transform(body({ tenantId: 'tenant-1' }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ value: RUM_MAX_VALUE + 1 }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ value: -1 }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ metric: 'ttfb' }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ app: 'painel' }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ route: '/pedir/loja?cpf=00000000000' }), metadata),
    ).rejects.toThrow();
    await expect(
      pipe.transform(body({ route: 'a'.repeat(200) }), metadata),
    ).rejects.toThrow();
  });

  /*
   * O caminho REAL da loja (`/pedir/restaurante-do-ze/p/<token>`) passa pela
   * forma — ele so tem segmentos curtos —, e e exatamente por isso que a forma
   * NAO e a defesa. Quem impede o slug e o token de virarem rotulo e a lista
   * fechada: nenhum deles casa, e a amostra cai em `other`.
   */
  it('nao publica slug de loja nem token de acompanhamento vindos no caminho real', async () => {
    const { controller, metrics } = build();

    controller.observe(
      (await pipe.transform(
        body({ route: '/pedir/restaurante-do-ze/p/token-de-acompanhamento' }),
        metadata,
      )) as RumSampleDto,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain('route="other"');
    expect(output).not.toContain('restaurante-do-ze');
    expect(output).not.toContain('token-de-acompanhamento');
  });

  it('aceita amostra sem rede nem aparelho declarados, contando como desconhecido', async () => {
    const { controller, metrics } = build();
    const semContexto = body();
    delete (semContexto as Record<string, unknown>).connection;
    delete (semContexto as Record<string, unknown>).device;

    controller.observe(
      (await pipe.transform(semContexto, metadata)) as RumSampleDto,
    );

    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_rum_samples_total{app="menu",metric="lcp",connection="unknown",device_class="unknown"} 1',
    );
  });

  /*
   * A amostragem que economiza requisicao mora no navegador, e mudar navegador
   * exige publicar de novo. Esta chave e a que cala a medida em minutos.
   */
  it('para de medir com RUM_ENABLED=false, sem mudar a resposta', async () => {
    const { controller, metrics } = build({ RUM_ENABLED: 'false' });

    controller.observe(
      (await pipe.transform(body(), metadata)) as RumSampleDto,
    );

    expect(metrics.renderPrometheus()).not.toContain('restaurant_os_rum_');
  });

  it('declara teto por IP na propria rota', () => {
    // Sem `@Throttle` a rota cairia no teto global (`app.module.ts`), e uma aba
    // em laco gastaria o balde compartilhado com TODAS as rotas daquele IP —
    // inclusive a do pedido. As chaves sao as do `@nestjs/throttler`
    // (`THROTTLER:LIMIT` + nome do balde); a lib nao as reexporta na raiz.
    const handler = Object.getOwnPropertyDescriptor(
      RumController.prototype,
      'observe',
    )?.value as unknown as object;
    expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(60);
    expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000);
  });

  /*
   * O TESTE QUE VALE POR TODOS OS OUTROS DE PRIVACIDADE.
   *
   * Os testes acima provam casos: este slug nao vaza, aquele token nao vaza.
   * Caso a caso envelhece mal — quem acrescentar um rotulo amanha nao vai
   * pensar em escrever o caso dele. Este aqui vai pelo outro lado: renderiza o
   * `/metrics` inteiro depois de alimentar corpos hostis, quebra CADA linha
   * `restaurant_os_rum_*` em pares rotulo=valor e exige que todo valor
   * pertenca a um vocabulario FECHADO declarado aqui. Rotulo novo, ou valor
   * novo num rotulo velho, reprova sem que ninguem precise ter previsto o
   * formato exato do vazamento.
   *
   * Os corpos abaixo passam pela FORMA do DTO de proposito — sao caminhos
   * curtos e sem acento, como um telefone ou um nome colados na URL. A forma
   * nunca foi a defesa; a lista fechada e.
   */
  it('nenhuma linha de RUM no /metrics carrega valor fora do vocabulario fechado', async () => {
    const { controller, metrics } = build();
    const hostis = [
      { route: '/joao-silva-11999998888' },
      { route: '/pedir/restaurante-do-ze/p/AbCdEfGhIj', app: 'menu' },
      { route: '/app/tenant_9f3a2b', app: 'web' },
      { route: '/waiter/mesa-12/garcom-maria', app: 'web' },
      { route: '/', metric: 'inp', value: 320 },
      { route: '/kds', metric: 'cls', value: 0.42, app: 'web' },
      { route: '/login', connection: 'slow-2g', device: 'high' },
      { version: 2, route: '/kds', metric: 'cls', value: 0.21, app: 'web' },
    ];

    for (const hostil of hostis) {
      controller.observe(
        (await pipe.transform(body(hostil), metadata)) as RumSampleDto,
      );
    }

    const permitido: Record<string, readonly string[]> = {
      app: RUM_APPS,
      route: RUM_ROUTES,
      metric: RUM_METRICS,
      connection: RUM_CONNECTIONS,
      device_class: RUM_DEVICE_CLASSES,
      definition: ['web_vitals_checkpoint'],
      // `le` e o rotulo de bucket do proprio Prometheus: numero ou `+Inf`,
      // nunca texto vindo do fio.
      le: [] as readonly string[],
    };

    const linhas = metrics
      .renderPrometheus()
      .split('\n')
      .filter((linha) => linha.startsWith('restaurant_os_rum_'));
    expect(linhas.length).toBeGreaterThan(0);

    for (const linha of linhas) {
      const rotulos = /\{([^}]*)\}/.exec(linha)?.[1] ?? '';
      if (!rotulos) continue;
      for (const par of rotulos.split(',')) {
        const [nome, cru] = par.split('=');
        const valor = cru.replace(/^"|"$/g, '');
        expect(Object.keys(permitido)).toContain(nome);
        if (nome === 'le') {
          expect(valor === '+Inf' || Number.isFinite(Number(valor))).toBe(true);
          continue;
        }
        expect(permitido[nome]).toContain(valor);
      }
    }
  });

  it('colapsa rota desconhecida sem devolver a string recebida', () => {
    expect(normalizeRumRoute('/pedir/:slug')).toBe('/pedir/:slug');
    expect(normalizeRumRoute('/app/reports')).toBe('/app');
    expect(normalizeRumRoute('/waiter/tables/12')).toBe('/waiter');
    expect(normalizeRumRoute('/')).toBe('/');
    expect(normalizeRumRoute('/pedir/loja-real')).toBe('other');
    expect(normalizeRumRoute(undefined)).toBe('other');
  });
});
