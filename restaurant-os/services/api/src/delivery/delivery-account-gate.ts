import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PosCoreGate } from '../commercial/pos-core.gate';
import { PrismaService } from '../database/prisma.service';
import { storeAccountBlock } from '../public-store/store-account-gate';
import type { TenantAccountState } from '../tenants/tenant-account-state';

/**
 * O TERCEIRO E ULTIMO CAMINHO DO BURACO QUE O REPOSITORIO CONFESSOU POR ESCRITO.
 *
 * `orders.controller.ts` fechou a venda de balcao com o `PosCoreGate` e deixou a
 * confissao no comentario: "FICA UM BURACO CONHECIDO (...) link publico,
 * delivery e canais (iFood) continuam abrindo pedido com a assinatura
 * bloqueada". Sao TRES caminhos. O do link publico virou
 * `public-store/store-account-gate.ts`; o dos canais virou
 * `integrations/channel-account-gate.ts`. Este e o que faltava: a entrega
 * PROPRIA, aquela que o operador do restaurante abre pelo telefone.
 *
 * O DEFEITO, MEDIDO E NAO SUPOSTO. Em 30/08/2026 a varredura
 * `grep -rn "lifecycleStatus|tenantAccountState|PosCoreGate|assertCanStart"
 * services/api/src/delivery` devolvia ZERO linhas: o modulo inteiro — 34
 * arquivos, 13.831 linhas — nao tinha uma unica referencia a estado de conta.
 * `DeliveryService.create` chamava `directOrders.create` direto, e
 * `DirectOrderService` de proposito NAO carrega o portao (a razao esta escrita
 * em `orders.controller.ts`: dois dos tres chamadores dele MATERIALIZAM pedido
 * que o consumidor ja fez e ja pagou). Resultado exato: uma conta com a
 * assinatura bloqueada nao conseguia abrir uma venda de balcao e conseguia
 * abrir a MESMA venda pelo delivery — a assimetria que a doutrina proibe, com
 * a agravante de que a rota do delivery ainda gasta geocoder e roteador PAGOS
 * por chamada antes de gravar o pedido.
 *
 * ---------------------------------------------------------------------------
 * DOIS EIXOS, ZERO REGRA NOVA — o mesmo desenho dos dois irmaos.
 * ---------------------------------------------------------------------------
 *
 *   ADMINISTRATIVO  `storeAccountBlock`, IMPORTADO de
 *                   `public-store/store-account-gate.ts`, exatamente como o
 *                   portao dos canais o importa. Ele deriva a resposta de
 *                   `tenantAccountState` filtrando por `decidedBy ===
 *                   'PLATFORM'` e de proposito NAO reproduz o mapa de degraus
 *                   bloqueantes: um degrau novo no enum fecha este caminho
 *                   sozinho. Nao houve motivo para move-lo para um lugar
 *                   compartilhado — a funcao e pura, nao arrasta Nest, Prisma
 *                   nem HTTP, e mover exigiria reescrever as TRES chamadoras na
 *                   mesma mudanca por um ganho de arrumacao. Copia-la aqui,
 *                   essa sim, seria a terceira verdade que
 *                   `tenant-account-state.ts` existe para impedir.
 *
 *   COMERCIAL       O proprio `PosCoreGate`, CHAMADO. As duas falhas-abertas
 *                   deliberadas dele (plano sem a linha de `pos.core`; tenant
 *                   sem assinatura alguma) sao herdadas de graca, e e por elas
 *                   que a entrega nunca recusara quem o balcao aceita.
 *
 * O EIXO ADMINISTRATIVO AQUI E CINTO SOBRE SUSPENSORIO, E ISSO ESTA MEDIDO.
 * Diferente do link publico (anonimo) e do canal (maquina), esta rota exige
 * JWT: `TenantLifecycleService.lockOutTenant` poe todo usuario da conta em
 * `INACTIVE` e incrementa `authVersion` nos tres degraus, e o `JwtAuthGuard`
 * relê o banco e compara `authVersion` a CADA requisicao — logo, hoje, um
 * operador de conta suspensa nem chega ate aqui. A linha fica assim mesmo por
 * um motivo que nao depende disso: `storeAccountBlock` deriva do MAPA
 * `PLATFORM_BLOCKING`, entao um degrau administrativo futuro que NAO derrube
 * sessao (um "somente leitura", por exemplo) fecha esta rota no dia em que
 * entrar no enum, sem ninguem lembrar de vir aqui. Ela custa um `findUnique`
 * por chave primaria numa rota que ja faz varias consultas e uma chamada de
 * rede paga.
 *
 * ---------------------------------------------------------------------------
 * QUEM LE A RECUSA E O OPERADOR DO RESTAURANTE — e isso muda o texto.
 * ---------------------------------------------------------------------------
 *
 * Esta e a diferenca que separa este portao dos dois irmaos, e ela foi MEDIDA e
 * nao suposta: as tres rotas que este portao fecha estao no inventario de
 * autoridade (`auth/route-authority-inventory.spec.ts`) como
 * `POST /delivery | delivery.create`, `POST /delivery/quote | delivery.create`
 * e `POST /delivery/address/search | delivery.create` — todas atras de
 * `JwtAuthGuard` + `PermissionGuard`. NAO EXISTE superficie de consumidor nesta
 * rota: o cliente que pede por telefone nunca fala com esta API, quem digita e
 * um funcionario logado da propria conta.
 *
 * Por isso, e so por isso, as tres proibicoes que valem la nao valem aqui:
 *
 *   - O eixo comercial ATRAVESSA INTACTO. `StoreAccountGate` traduz a excecao
 *     do `PosCoreGate` porque a frase dele ("Regularize a assinatura para
 *     voltar a abrir") nao pode chegar ao celular de quem so queria jantar.
 *     Aqui ela chega a EXATAMENTE o publico para quem foi escrita, e ela diz as
 *     tres coisas que esse publico precisa: o que nao da, o que CONTINUA dando
 *     e o que destrava. Traduzi-la seria inventar uma segunda prosa para a
 *     mesma decisao, e no dia em que a doutrina do PDV mudasse, a entrega
 *     continuaria dizendo a frase velha.
 *   - O eixo administrativo tambem fala claro, pelo mesmo motivo. Dizer "esta
 *     loja nao esta disponivel" a um funcionario da conta cortada seria mentir
 *     para quem tem o direito de saber e o dever de agir.
 *
 * ---------------------------------------------------------------------------
 * RECUSA O NOVO, NUNCA ABANDONA O QUE JA EXISTE COM DINHEIRO DENTRO.
 * ---------------------------------------------------------------------------
 *
 * ONDE O PORTAO MORA FOI ESCOLHIDO POR ISSO, e a evidencia esta escrita no
 * proprio repositorio. `TenantLifecycleService.liveWorkWarnings` avisa quem vai
 * cortar a conta: "Existe entrega ja PAGA que ainda nao chegou na porta (...)
 * aqui NAO ha rede automatica: nenhum processo conclui, cancela ou estorna
 * entrega sozinho." Ou seja: ao contrario do link publico — que tem
 * `PublicOrderExpiryService` rodando no worker — a UNICA coisa entre uma
 * entrega paga e o dinheiro congelado para sempre e um operador humano usando
 * `POST /delivery/:id/deliver`, `/cancel`, `/return`, `/assign` e `/dispatch`.
 *
 * Um portao no controller inteiro, ou dentro de `DeliveryService`, levaria
 * essas rotas junto — e a conta em `BILLING_BLOCKED` (que, ao contrario da
 * suspensa, mantem toda sessao viva) perderia a unica forma de terminar o que
 * ja tem dinheiro de consumidor dentro. Por isso ele mora nas TRES rotas que
 * COMECAM trabalho, e so nelas.
 *
 * O SINAL DE "HA DINHEIRO DENTRO" TAMBEM FOI MEDIDO, e o campo obvio e o
 * errado: `DeliveryOrder.paymentStatus` fica em `PENDING` durante a corrida
 * inteira porque seus unicos escritores sao os caminhos de liquidacao. Quem
 * responde e `Bill.paidCents > 0` — e e por isso que a fronteira deste portao
 * nao pode ser "entrega nao paga", que seria sempre verdadeira: ela e
 * "trabalho que ainda nao comecou", que e o que `create` faz.
 *
 * SOBRE A CHAVE DE IDEMPOTENCIA. `POST /delivery` herda
 * `@RequireIdempotency({ execution: 'http' })` do
 * `@RequireTransactionalMutations('delivery')` da classe, entao — diferente do
 * balcao, onde o portao consegue ficar ANTES do journal — a recusa acontece
 * dentro do envelope aberto pelo `HttpIdempotencyInterceptor`. Isso foi medido
 * e nao custa nada: `KERNEL_RETRYABLE_STATUS = IdempotencyKeyStatus.FAILED` em
 * `idempotency.service.ts` deixa a MESMA chave ser reapresentada, entao a mesma
 * venda pode ser refeita assim que a assinatura for regularizada. As outras
 * duas rotas sao `@SkipHttpIdempotency({ reason: 'READ_ONLY_POST' })` e nem
 * chegam a abrir envelope.
 */

/**
 * Codigo proprio, e nao `PUBLIC_STORE_UNAVAILABLE_CODE` nem
 * `CHANNEL_ACCOUNT_BLOCKED`: quem for depurar precisa distinguir a loja online
 * de um cliente cortado, o canal de um cliente cortado e a Central de entregas
 * de um cliente cortado. As tres tem a mesma causa e superficies diferentes.
 */
export const DELIVERY_ACCOUNT_BLOCKED_CODE = 'DELIVERY_ACCOUNT_BLOCKED';

/**
 * O que estava sendo COMECADO. So existe para o log — a resposta e a mesma nas
 * tres, porque a decisao e a mesma nas tres.
 */
export type DeliveryStartOperation = 'ORDER' | 'QUOTE' | 'ADDRESS_SEARCH';

/**
 * A frase do eixo administrativo, escrita para o FUNCIONARIO logado.
 *
 * Ela diz as mesmas tres coisas que a frase do `PosCoreGate`: o que nao da, o
 * que continua dando e o que destrava. A segunda oracao nao e enfeite — sem ela
 * o operador com uma entrega paga na rua acharia que o sistema morreu e pararia
 * de baixar entregas que ele PODE e PRECISA baixar.
 */
export const DELIVERY_ACCOUNT_BLOCKED_MESSAGE =
  'Nao da para abrir uma entrega nova: a plataforma trancou esta conta. As ' +
  'entregas que ja existem continuam normais — da para atribuir, despachar, ' +
  'dar baixa, cancelar e confirmar retorno. Fale com o suporte da plataforma ' +
  'para reativar a conta.';

/**
 * 403, e o mesmo status do `PosCoreGate`.
 *
 * Nao e 409 como no storefront: la o 409 existe para nao acender a loja de um
 * cliente cortado como incidente de producao numa rota anonima e monitorada.
 * Aqui a rota ja e autenticada e a recusa irma — a do proprio `PosCoreGate`,
 * que chega pela mesma rota no outro eixo — e 403. Dois status para a mesma
 * decisao obrigariam a tela do operador a tratar dois casos identicos.
 */
export class DeliveryAccountBlockedException extends ForbiddenException {
  constructor(
    /** Diagnostico. Fora do corpo HTTP: a tela ja tem a frase inteira. */
    readonly accountState: TenantAccountState | null,
    readonly operation: DeliveryStartOperation,
  ) {
    super({
      code: DELIVERY_ACCOUNT_BLOCKED_CODE,
      message: DELIVERY_ACCOUNT_BLOCKED_MESSAGE,
    });
  }
}

@Injectable()
export class DeliveryAccountGate {
  private readonly logger = new Logger(DeliveryAccountGate.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly posCoreGate: PosCoreGate,
  ) {}

  /**
   * Esta conta pode COMECAR uma entrega nova?
   *
   * `operation` nao muda a resposta — ela so aparece no log, para que a linha
   * diga se a plataforma recusou uma busca de endereco, uma cotacao paga ou a
   * gravacao do pedido.
   */
  async assertCanStartDelivery(
    tenantId: string,
    operation: DeliveryStartOperation,
    now = new Date(),
  ): Promise<void> {
    /*
     * `Tenant` e modelo GLOBAL no contrato de isolamento (nao tem `tenantId`
     * proprio), entao esta leitura nao entra na catraca de escopo de query; o
     * `id` vem do JWT que o `JwtAuthGuard` ja conferiu contra o banco, e o
     * `select` traz UMA coluna escalar.
     */
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { lifecycleStatus: true },
    });

    const administrativo = storeAccountBlock(tenant?.lifecycleStatus ?? null);
    if (administrativo) {
      this.logger.warn(
        `Entrega recusada pelo degrau administrativo: tenant=${tenantId} ` +
          `estado=${administrativo.accountState ?? 'SEM_LINHA_DE_TENANT'} ` +
          `operacao=${operation}.`,
      );
      throw new DeliveryAccountBlockedException(
        administrativo.accountState,
        operation,
      );
    }

    /*
     * SEM `try/catch`, e essa ausencia e a decisao.
     *
     * Os dois irmaos embrulham esta chamada porque precisam trocar a frase do
     * `PosCoreGate` por outra — o consumidor final nao pode ler sobre a
     * assinatura do restaurante, e o marketplace nao pode receber excecao
     * nenhuma. Aqui o destinatario e exatamente o operador para quem
     * `blockedMessage('ORDER_OPEN')` foi escrita, entao a excecao dele sobe
     * inteira: mesmo `code`, mesma prosa e mesma doutrina do balcao, sem uma
     * segunda traducao para divergir depois.
     */
    await this.posCoreGate.assertCanStart(tenantId, 'ORDER_OPEN', now);
  }
}

/**
 * Portao PERMISSIVO, pelo mesmo motivo — palavra por palavra — do
 * `OPEN_POS_CORE_GATE` e do `OPEN_STORE_ACCOUNT_GATE`: os specs desta casa
 * constroem controller e servicos por POSICAO, e um parametro novo obrigatorio
 * quebraria suites que nada tem a ver com encerramento de conta.
 *
 * ISTO NAO E UM BURACO EM PRODUCAO. O parametro continua declarado por tipo,
 * entao o Nest resolve o token de verdade e explode no boot se o provider
 * faltar; o default so alcanca quem chama o construtor com menos argumentos.
 * `grafo-de-injecao.spec.ts` monta o AppModule inteiro e e quem prova isso.
 */
export const OPEN_DELIVERY_ACCOUNT_GATE = {
  assertCanStartDelivery: () => Promise.resolve(),
} as unknown as DeliveryAccountGate;
