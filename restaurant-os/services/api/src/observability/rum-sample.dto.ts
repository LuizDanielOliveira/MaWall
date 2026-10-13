import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

/**
 * O QUE UM NAVEGADOR TEM PERMISSAO DE CONTAR SOBRE A PROPRIA LENTIDAO.
 *
 * O DEFEITO QUE ISTO FECHA. "Rapido e sem travamento" nunca foi uma afirmacao
 * MEDIDA para quem esta com fome: o histograma
 * `restaurant_os_http_request_duration_seconds` mede o tempo do SERVIDOR, e o
 * cliente nao espera o servidor — ele espera a foto do prato pintar na tela de
 * um Android basico em 4G. Entre um p95 de API de 40 ms e um LCP de 6 s no
 * aparelho nao existe nenhuma relacao que o servidor consiga observar sozinho.
 *
 * A POSTURA E A MESMA DO `StorefrontBeaconDto` AO LADO, e pelo mesmo motivo: o
 * corpo NAO E AUTORIDADE. Ele e escrito por um navegador que qualquer pessoa
 * controla, entao cada campo e preso a uma forma fechada — enum ou faixa
 * numerica — e nao existe um unico campo de texto livre. Nem `route` e livre:
 * ele e comparado contra a lista fechada abaixo e o que nao casa vira `other`.
 *
 * POR QUE ISSO IMPORTA MAIS AQUI DO QUE NO BEACON. O destino deste corpo e um
 * ROTULO de metrica Prometheus, e rotulo aceito de fora e cardinalidade aceita
 * de fora: bastaria mandar um `route` diferente por requisicao para criar uma
 * serie nova a cada chamada e derrubar o coletor. A lista fechada e a defesa —
 * nenhuma string vinda do fio vira rotulo sem passar por ela.
 *
 * `whitelist` + `forbidNonWhitelisted` do `ValidationPipe` global fecham o
 * resto: campo que nao esta declarado aqui derruba a requisicao inteira em 400
 * em vez de entrar em silencio.
 */

/** Qual das duas caras do produto mediu. Uma terceira exige revisar esta lista. */
export const RUM_APPS = ['menu', 'web'] as const;
export type RumApp = (typeof RUM_APPS)[number];

/**
 * As tres medidas de campo do Core Web Vitals, e so elas.
 *
 *   `lcp`  quando a maior peca de conteudo terminou de pintar — o "abriu?";
 *   `inp`  quanto o toque demorou a virar resposta na tela — o "travou?";
 *   `cls`  quanto o layout pulou embaixo do dedo — o "cliquei no que nao quis".
 *
 * Sao as tres que o plano transforma em SLO de campo (LCP <= 2,5 s, INP <=
 * 200 ms, CLS <= 0,1). Nao ha `ttfb` nem `fcp` porque nenhuma das duas muda
 * uma decisao que as tres acima ja nao mudem.
 */
export const RUM_METRICS = ['lcp', 'inp', 'cls'] as const;
export type RumMetric = (typeof RUM_METRICS)[number];

/**
 * A CLASSE DE REDE, nunca o operador nem a velocidade medida.
 *
 * Espelha `effectiveType` da Network Information API, que ja e um vocabulario
 * de quatro palavras. `unknown` existe porque o Safari nao implementa a API e
 * ausencia nao pode virar `4g` — chamar de rapido o aparelho que nao contou
 * inflaria exatamente o numero que este medidor existe para vigiar.
 */
export const RUM_CONNECTIONS = [
  'slow-2g',
  '2g',
  '3g',
  '4g',
  'unknown',
] as const;
export type RumConnection = (typeof RUM_CONNECTIONS)[number];

/**
 * A CLASSE DO APARELHO em tres degraus, derivada no navegador.
 *
 * Nao e o modelo, nao e o user agent e nao e nada que identifique o aparelho:
 * e um degrau calculado de `hardwareConcurrency` e `deviceMemory`, que os dois
 * clientes computam da mesma forma. Serve a uma pergunta so, e ela e o
 * proposito do SLO: o cliente que reclama esta num celular fraco ou o produto
 * esta lento para todo mundo?
 */
export const RUM_DEVICE_CLASSES = ['low', 'mid', 'high', 'unknown'] as const;
export type RumDeviceClass = (typeof RUM_DEVICE_CLASSES)[number];

/**
 * AS ROTAS QUE VIRAM ROTULO — lista fechada, e curta de proposito.
 *
 * A loja publica aparece com as tres classes que `routeClassOf` produz nela
 * (`apps/menu/src/client-error-telemetry.ts`), porque e ali que mora o dinheiro
 * do cliente final e a diferenca entre a vitrine e o acompanhamento importa.
 *
 * O painel entra COLAPSADO no primeiro segmento. Ele tem mais de vinte secoes
 * (`/app/orders`, `/app/reports`, ...) e admitir todas multiplicaria por vinte
 * a cardinalidade de tres histogramas para responder uma pergunta que ninguem
 * esta fazendo ainda — a primeira pergunta do SLO de campo e "o garcom e o
 * cliente estao esperando?", nao "qual das vinte telas administrativas". Abrir
 * a resolucao de `/app` e uma decisao consciente, com leitor definido, e nao
 * um efeito colateral de alguem acrescentar uma tela.
 *
 * `other` existe para que uma rota nova nunca nasca invisivel: ela continua
 * contando, so que sem nome — o que e melhor que nao contar.
 */
export const RUM_ROUTES = [
  '/',
  '/app',
  '/auth',
  '/kds',
  '/login',
  '/pedir/:slug',
  '/pedir/:slug/p/:token',
  '/platform',
  '/waiter',
  'other',
] as const;
export type RumRoute = (typeof RUM_ROUTES)[number];

/**
 * A UNICA porta pela qual uma string do fio vira rotulo de metrica.
 *
 * Casa exato primeiro (a loja manda `/pedir/:slug` literal), depois tenta o
 * primeiro segmento (o painel manda `/app/orders`), e no resto devolve `other`.
 * Nao existe ramo que devolva a string recebida.
 */
export function normalizeRumRoute(raw: string | undefined): RumRoute {
  const value = (raw ?? '').trim();
  const known = RUM_ROUTES as readonly string[];
  // Ausencia nunca vira `/`. Colapsar corpo vazio na raiz misturaria "nao
  // informou" com "mediu a pagina inicial", e a primeira e a mais provavel num
  // corpo forjado — o lado conservador e a gaveta anonima.
  if (!value) return 'other';
  if (known.includes(value)) return value as RumRoute;
  const firstSegment = value.split('/')[1] ?? '';
  const collapsed = `/${firstSegment}`;
  return firstSegment && known.includes(collapsed)
    ? (collapsed as RumRoute)
    : 'other';
}

/**
 * TETO DO VALOR BRUTO. `lcp`/`inp` chegam em MILISSEGUNDOS e `cls` como escore
 * adimensional — o significado e dado por `metric`, e e o servidor que converte.
 *
 * 600000 (dez minutos) nao e uma medida plausivel de LCP; e o limite acima do
 * qual o numero deixa de ser dado e vira tentativa de estourar a soma do
 * histograma. O corte por metrica, mais apertado, acontece no `MetricsService`.
 */
export const RUM_MAX_VALUE = 600_000;

/**
 * A FORMA aceita no fio, antes do colapso.
 *
 * Fecha o tamanho e o alfabeto do que chega — no maximo quatro segmentos de 32
 * caracteres, sem espaco, sem acento, sem ponto, sem query. E o bastante para
 * `/pedir/:slug/p/:token` (a maior classe que os clientes produzem) e curto
 * demais para carregar o token de acompanhamento real, que tem 43 ou mais.
 *
 * Ela NAO autoriza o conteudo: quem decide o rotulo e `normalizeRumRoute`.
 * A forma existe para recusar corpo grande antes de qualquer trabalho.
 */
export const RUM_ROUTE_FORM =
  /^\/(?:[A-Za-z0-9:_-]{1,32}(?:\/[A-Za-z0-9:_-]{1,32}){0,3})?$/;

export class RumSampleDto {
  /**
   * A versao do formato, pelo mesmo motivo escrito em `StorefrontBeaconDto`: a
   * loja publicada pode ser mais velha que a API (deploy pela metade, aba
   * aberta desde ontem, rollback), e sem ela mudar um campo um dia significaria
   * descartar sinal de quem esta com a versao anterior sem nem saber.
   */
  @IsInt()
  @IsIn([1, 2])
  version!: number;

  @IsIn(RUM_APPS)
  app!: RumApp;

  /**
   * A classe de rota que o proprio cliente ja calcula para o log de erro
   * (`routeClassOf`, nos dois apps). A forma so limita tamanho e alfabeto:
   * quem decide o rotulo publicado e `normalizeRumRoute`, contra a lista
   * fechada acima. Recusar aqui o que o painel manda (`/app/orders`) perderia
   * a amostra em vez de colapsa-la.
   */
  @Matches(RUM_ROUTE_FORM)
  route!: string;

  @IsIn(RUM_METRICS)
  metric!: RumMetric;

  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 4 })
  @Min(0)
  @Max(RUM_MAX_VALUE)
  value!: number;

  @IsOptional()
  @IsIn(RUM_CONNECTIONS)
  connection?: RumConnection;

  @IsOptional()
  @IsIn(RUM_DEVICE_CLASSES)
  device?: RumDeviceClass;
}
