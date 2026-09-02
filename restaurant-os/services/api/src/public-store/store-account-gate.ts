import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { TenantLifecycleStatus } from '@prisma/client';
import {
  POS_CORE_BLOCKED_CODE,
  PosCoreGate,
} from '../commercial/pos-core.gate';
import { PrismaService } from '../database/prisma.service';
import {
  tenantAccountState,
  type TenantAccountState,
} from '../tenants/tenant-account-state';

/**
 * O BURACO QUE ESTE ARQUIVO FECHA — e ele estava DECLARADO POR ESCRITO.
 *
 * `orders.controller.ts` fechou a venda de balcao com o `PosCoreGate` e deixou
 * a propria confissao no comentario: "FICA UM BURACO CONHECIDO (...) link
 * publico, delivery e canais (iFood) continuam abrindo pedido com a assinatura
 * bloqueada. O lugar certo de fecha-los e onde o cliente FAZ o pedido —
 * `public-store/` e `integrations/`". O `schema.prisma` diz a mesma coisa sobre
 * o eixo administrativo, na doc do enum `TenantLifecycleStatus`: "o link
 * publico continuava recebendo pedido. Um 'suspenso' que entra no sistema nao
 * esta suspenso."
 *
 * O DEFEITO EM UMA FRASE. A escada de encerramento tranca USUARIO — `User.status`
 * cai, `authVersion` sobe, toda sessao morre — e nao tranca a LOJA. O dono
 * suspende um cliente, o cliente nao entra mais no sistema, e o link continua
 * recebendo pedido de consumidor final que ninguem vai atender. Isso e pior do
 * que nao suspender: gera pedido orfao e lesa quem nao tem culpa nenhuma.
 *
 * ---------------------------------------------------------------------------
 * DOIS EIXOS, UMA DECISAO, ZERO REGRA NOVA.
 * ---------------------------------------------------------------------------
 *
 * Este portao NAO inventa nenhum criterio de bloqueio. Ele pergunta duas vezes,
 * a quem ja sabia responder:
 *
 *   ADMINISTRATIVO  `tenantAccountState` (`tenants/tenant-account-state.ts`), a
 *                   fonte unica que declara a precedencia do degrau humano
 *                   sobre a fatura. Reproduzir aqui o mapa de quais degraus
 *                   fecham a conta criaria a segunda verdade que aquele arquivo
 *                   existe para impedir — e a loja divergiria da tela de
 *                   administracao no dia em que o enum crescesse.
 *
 *   COMERCIAL       O proprio `PosCoreGate`, chamado de verdade. E o mesmo
 *                   portao que recusa abrir pedido no balcao, com as MESMAS
 *                   duas falhas-abertas deliberadas (plano sem a linha de
 *                   `pos.core`, tenant sem assinatura alguma) e a mesma
 *                   doutrina de trinta dias de aviso. Copiar a decisao dele
 *                   para ca significaria que um dia a loja online recusaria
 *                   quem o balcao aceita.
 *
 * ---------------------------------------------------------------------------
 * O QUE ELE FECHA, E O QUE ELE DELIBERADAMENTE NAO FECHA.
 * ---------------------------------------------------------------------------
 *
 * FECHA COMECAR: enviar pedido novo (`POST /orders`) e cotar entrega
 * (`POST /quote`, que gasta geocoder e roteador PAGOS por chamada — a loja
 * cortada nao pode continuar consumindo o orcamento da plataforma).
 *
 * NAO FECHA O QUE JA ESTA EM CURSO, e a razao e dinheiro de consumidor. No link
 * publico o ticket pode estar PAGO por Pix ou cartao ANTES de a loja olhar
 * (`publicOrderPaymentFirst`, `publicOrderPrepayAboveCents`). Derrubar esses
 * tickets deixaria o dinheiro dentro e a comida fora. A mesma frase esta
 * escrita em `orders.controller.ts`: "recusar a materializacao ali ficaria com
 * o dinheiro sem nunca produzir o pedido. Isso nao e cobrar assinatura, e
 * prejudicar quem nao deve nada."
 *
 * Por isso o portao NAO mora no `PublicStoreResolverService` nem no
 * `PublicStoreGuard`: os dois valem para as SETE rotas do storefront, e um 404
 * la derrubaria junto o acompanhamento (`GET /s/:slug/t/:token`) e o
 * cancelamento do cliente (`POST .../cancel`) — a unica janela que quem pagou
 * tem para o proprio pedido e para o estorno. Ele mora nas duas rotas que
 * COMECAM trabalho, e so nelas.
 *
 * Quem termina o que ficou em curso ja existe e nao depende de sessao humana
 * nenhuma: `PublicOrderExpiryService.releaseStrandedPaid` entrega a loja o
 * ticket pago que ficou preso, e `expireDue` transiciona para `EXPIRED` no
 * prazo do ticket abrindo a devolucao por `RefundIntentService`. Os dois rodam
 * no worker, sob escopo de sistema — a suspensao, que derruba usuario e sessao,
 * nao os alcanca.
 *
 * ---------------------------------------------------------------------------
 * A RECUSA E ESCRITA PARA O CONSUMIDOR FINAL, QUE NAO TEM CULPA DE NADA.
 * ---------------------------------------------------------------------------
 *
 * 409, e nunca 5xx: um `ServiceUnavailableException` diria "estamos quebrados"
 * para quem monitora a API — a loja de um cliente cortado acenderia como
 * incidente de producao — e o cliente da loja o leria como "tente de novo", que
 * e falso. O corpo carrega SO `code` e `message`; o estado da conta viaja no
 * log do servidor e no campo `axis` desta excecao, que nao e serializado.
 *
 * O TEXTO NAO DIZ O MOTIVO, e nao e delicadeza: a divida do restaurante com a
 * plataforma nao e assunto de quem so queria jantar, e publicar "esta conta foi
 * suspensa" transformaria uma rota anonima num boletim de inadimplencia de
 * clientes nossos, legivel pela internet inteira e pela concorrencia deles.
 */

/** Codigo proprio. NUNCA reaproveita o vocabulario de "loja fechada agora". */
export const PUBLIC_STORE_UNAVAILABLE_CODE = 'PUBLIC_STORE_UNAVAILABLE';

/**
 * QUAL DOS DOIS EIXOS RECUSOU. So existe para diagnostico — log e teste.
 *
 * Separado no codigo de proposito: `CLOSED_BY_SCHEDULE`/`CLOSED_BY_PAUSE`/
 * `NO_SHIFT` respondem "quando volta a abrir" e tem `nextOpenAt`; isto aqui nao
 * tem hora de volta nenhuma. Quem for depurar as duas sem essa separacao leria
 * "loja fechada" e iria procurar horario de funcionamento numa filial que na
 * verdade perdeu a conta.
 */
export type StoreAccountBlockAxis = 'PLATFORM' | 'SUBSCRIPTION';

/**
 * A UNICA frase que o consumidor le, igual para os tres degraus
 * administrativos e para o bloqueio comercial.
 *
 * Uma frase por motivo daria ao visitante anonimo um oraculo: bastaria comparar
 * os textos de duas lojas para saber qual foi cortada e por que.
 *
 * A segunda oracao nao e enfeite. Quem chega aqui pode ter um pedido PAGO em
 * andamento, e a tela precisa dizer que o link de acompanhamento continua de pe
 * — porque continua, por decisao deste arquivo.
 */
export const PUBLIC_STORE_UNAVAILABLE_MESSAGE =
  'Esta loja não está disponível para pedidos no momento. Se você já fez um ' +
  'pedido por aqui, o link de acompanhamento continua funcionando.';

export class PublicStoreUnavailableException extends ConflictException {
  constructor(
    /** Diagnostico. Fora do corpo HTTP de proposito — ver o cabecalho. */
    readonly axis: StoreAccountBlockAxis,
    /** `null` quando o eixo comercial recusou, ou quando nao ha linha de tenant. */
    readonly accountState: TenantAccountState | null,
  ) {
    super({
      code: PUBLIC_STORE_UNAVAILABLE_CODE,
      message: PUBLIC_STORE_UNAVAILABLE_MESSAGE,
    });
  }
}

/**
 * O eixo administrativo, derivado — nunca copiado — de `tenantAccountState`.
 *
 * `subscription: null` e a entrada HONESTA e nao um atalho: aqui a pergunta e
 * exclusivamente "a plataforma quer este cliente operando?", e o ramo
 * `PLATFORM` daquela funcao e decidido ANTES de ela olhar a assinatura. Quem
 * responde pela fatura e o `PosCoreGate`, logo adiante, com as falhas-abertas
 * que so ele conhece — por isso `canOperate` NAO pode ser lido aqui: com
 * `subscription: null` ele diria `false` para toda conta saudavel do sistema.
 *
 * `lifecycleStatus === null` significa "nao existe linha de `Tenant`", e fecha.
 * O slug so resolve depois de uma `Branch` com FK para o tenant, entao esse
 * caso e impossivel sem banco corrompido — e a doutrina do storefront para o
 * impossivel e a mesma de `resolveOnlinePixMode`: falha fechada.
 */
export function storeAccountBlock(
  lifecycleStatus: TenantLifecycleStatus | null,
): {
  axis: StoreAccountBlockAxis;
  accountState: TenantAccountState | null;
} | null {
  if (lifecycleStatus === null) {
    return { axis: 'PLATFORM', accountState: null };
  }
  const summary = tenantAccountState({ lifecycleStatus, subscription: null });
  if (summary.decidedBy !== 'PLATFORM') return null;
  return { axis: 'PLATFORM', accountState: summary.state };
}

/** `PosCoreGate` recusou por contrato, e nao por outra falha qualquer? */
function bloqueioComercial(error: unknown): boolean {
  if (!(error instanceof ForbiddenException)) return false;
  const body: string | object = error.getResponse();
  if (typeof body !== 'object') return false;
  const code: unknown = (body as Record<string, unknown>).code;
  return code === POS_CORE_BLOCKED_CODE;
}

@Injectable()
export class StoreAccountGate {
  private readonly logger = new Logger(StoreAccountGate.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly posCoreGate: PosCoreGate,
  ) {}

  /**
   * A loja pode COMECAR trabalho novo para este visitante?
   *
   * `operation` nao muda a resposta — ela so aparece no log, para que a linha
   * diga se a plataforma recusou uma cotacao paga ou um pedido inteiro.
   */
  async assertAcceptsNewOrders(
    tenantId: string,
    operation: 'ORDER' | 'QUOTE',
    now = new Date(),
  ): Promise<void> {
    /*
     * `Tenant` e modelo GLOBAL no contrato de isolamento (nao tem `tenantId`
     * proprio), entao esta leitura nao passa pela regra de escopo do gate do
     * storefront; o `id` vem do tenant que o `PublicStoreGuard` ja vinculou ao
     * contexto, e o `select` traz UMA coluna escalar — nenhuma relacao, nada
     * que o guard de runtime precise varrer.
     */
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { lifecycleStatus: true },
    });

    const administrativo = storeAccountBlock(tenant?.lifecycleStatus ?? null);
    if (administrativo) {
      this.logger.warn(
        `Loja publica recusada pelo degrau administrativo: tenant=${tenantId} ` +
          `estado=${administrativo.accountState ?? 'SEM_LINHA_DE_TENANT'} ` +
          `operacao=${operation}.`,
      );
      throw new PublicStoreUnavailableException(
        administrativo.axis,
        administrativo.accountState,
      );
    }

    /*
     * O EIXO COMERCIAL E UMA CHAMADA, NAO UMA COPIA.
     *
     * A traducao acontece aqui e so aqui: a mensagem do `PosCoreGate` fala com
     * o OPERADOR ("regularize a assinatura para voltar a abrir") e nao pode
     * chegar ao celular de quem so queria jantar. Qualquer outra falha
     * atravessa intacta — engolir um erro de banco como "loja indisponivel"
     * esconderia uma queda real atras de um 409 tranquilo.
     */
    try {
      await this.posCoreGate.assertCanStart(tenantId, 'ORDER_OPEN', now);
    } catch (error) {
      if (!bloqueioComercial(error)) throw error;
      this.logger.warn(
        `Loja publica recusada pelo portao comercial: tenant=${tenantId} ` +
          `operacao=${operation}.`,
      );
      throw new PublicStoreUnavailableException('SUBSCRIPTION', null);
    }
  }
}

/**
 * Portao PERMISSIVO, e ele existe pelo mesmo motivo — palavra por palavra — do
 * `OPEN_POS_CORE_GATE`: os specs deste modulo constroem o controller por
 * POSICAO, e um parametro novo obrigatorio quebraria suites que nada tem a ver
 * com encerramento de conta.
 *
 * ISTO NAO E UM BURACO EM PRODUCAO. O parametro continua declarado por tipo,
 * entao o Nest resolve o token de verdade e explode no boot se o provider
 * faltar; o default so alcanca quem chama o construtor com menos argumentos.
 * `grafo-de-injecao.spec.ts` monta o AppModule inteiro e e quem prova isso.
 */
export const OPEN_STORE_ACCOUNT_GATE = {
  assertAcceptsNewOrders: () => Promise.resolve(),
} as unknown as StoreAccountGate;
