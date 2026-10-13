import { Body, Controller, Header, HttpCode, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { MetricsService } from './metrics.service';
import { normalizeRumRoute, RumSampleDto } from './rum-sample.dto';

/**
 * A UNICA PORTA POR ONDE O TEMPO DO CLIENTE ENTRA NO SISTEMA.
 *
 * O DEFEITO. O plano de 02/09/2026 promete "LCP <= 2,5 s e INP <= 200 ms em
 * Android basico em 4G" e a propria tabela de estado responde, na mesma pagina:
 * "RUM / SLO de campo — NAO EXISTE; nao ha medicao de LCP/INP/erro em aparelho
 * real". Todo numero de desempenho aqui e medido do lado do servidor, e o
 * servidor nao espera nada: entre o handler de 40 ms e a tela que demora 6 s
 * para pintar no celular nao ha nenhuma relacao que ele consiga observar.
 *
 * POR QUE UMA ROTA PROPRIA, E NAO O `beacon` DA LOJA. O beacon existente vive
 * em `PublicStoreController`, sob `PublicStoreGuard`, e por isso e escopado por
 * SLUG DE LOJA. Metade do que precisa ser medido e o PAINEL — o aparelho do
 * garcom, que nao tem slug nenhum. Pendurar a medida do painel numa rota que
 * exige loja significaria inventar um destino, e foi por isso que a rota nasceu
 * ao lado do proprio `/metrics`, que e quem publica o resultado.
 *
 * O QUE A GUARDA. Nao e uma rota sem guarda: o `CsrfOriginGuard` global exige
 * que a origem esteja declarada (`PUBLIC_STORE_ORIGIN` para a loja,
 * `CORS_ORIGIN`/`FRONTEND_URL` para o painel — ver `BrowserOriginPolicy`), o
 * `ThrottlerGuard` global aplica o teto declarado abaixo e o `ValidationPipe`
 * com `forbidNonWhitelisted` recusa qualquer campo fora do DTO. O corpo nao e
 * autoridade: nem `route` atravessa como texto, ele e colapsado contra uma
 * lista fechada antes de virar rotulo.
 *
 * NAO LE NEM GRAVA NADA. Sem banco, sem Redis, sem fila: o efeito e somar 1 num
 * histograma em memoria do processo. E a mesma razao pela qual ela responde 204
 * sem corpo — nao ha o que devolver, e uma resposta com corpo so daria a quem
 * chama uma superficie a mais para medir.
 */
@PublicRoute(
  'Medida de campo do navegador do cliente e do garcom (LCP, INP, CLS) para o ' +
    'SLO de desempenho. Nao autentica ninguem, nao le nem grava dado de dominio ' +
    'e nao devolve corpo. Aceita apenas vocabulario fechado — app, classe de ' +
    'rota colapsada contra lista fixa, metrica, numero com teto, classe de rede ' +
    'e classe de aparelho —, entao nao existe campo capaz de carregar mensagem, ' +
    'endereco, telefone, nome, slug da loja, token de acompanhamento nem ' +
    'identificador de visitante. Origem exigida pelo CsrfOriginGuard global e ' +
    'teto de 60 chamadas por minuto por IP.',
)
@ApiExcludeController()
@Controller('public/v1')
export class RumController {
  constructor(
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * O TETO E POR IP e dimensionado pelo comportamento honesto: um carregamento
   * de pagina emite no maximo tres amostras (uma por metrica), entao 60 por
   * minuto cabem vinte cargas de pagina do mesmo IP — folgado para uma familia
   * no mesmo wi-fi e apertado o bastante para que uma aba em laco nao vire uma
   * enxurrada contra a propria API que ela esta medindo.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Amostra de observabilidade que nao persiste pedido nem estado de dominio: soma 1 num histograma em memoria e responde 204 sem corpo, entao um recibo HTTP congelaria uma resposta vazia e ainda gravaria journal por medida de desempenho.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @HttpCode(204)
  @Post('rum')
  observe(@Body() dto: RumSampleDto): void {
    /*
     * A CHAVE DE DESLIGAR QUE NAO EXIGE REBUILD.
     *
     * A amostragem mora no navegador (é la que ela economiza a requisicao), e
     * mudar a amostragem exige publicar a loja de novo. Se um dia esta rota
     * virar problema — custo, ruido, abuso — o dono precisa de uma forma de
     * calar a medida em minutos, sem esperar uma esteira. `RUM_ENABLED=false`
     * e ela; a resposta continua 204 de proposito, para que desligar a coleta
     * nao vire um sinal observavel de fora.
     */
    if (this.config.get<string>('RUM_ENABLED', 'true') !== 'true') return;

    this.metrics.observeRumSample({
      version: dto.version === 2 ? 2 : 1,
      app: dto.app,
      route: normalizeRumRoute(dto.route),
      metric: dto.metric,
      value: dto.value,
      connection: dto.connection ?? 'unknown',
      device: dto.device ?? 'unknown',
    });
  }
}
