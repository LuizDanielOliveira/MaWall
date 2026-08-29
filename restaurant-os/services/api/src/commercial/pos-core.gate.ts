import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { POS_CORE } from './capabilities';
import { EntitlementsService } from './entitlements.service';

/**
 * A IGNICAO DO CONTRATO — o ponto em que "assinatura" passa a segurar o produto.
 *
 * O QUE ESTAVA QUEBRADO, MEDIDO EM 25/08/2026 E RECONFIRMADO EM 29/08/2026.
 * O motor comercial inteiro ja existia: regua de inadimplencia com seis
 * degraus, portao de acesso com diagnostico (`subscription-access.ts`),
 * resolucao de capability com degradacao reversivel (`entitlements.service.ts`)
 * e specs de integracao contra Postgres real. Faltavam DUAS costuras, e sem
 * elas o motor girava desconectado da roda:
 *
 *   1. Das 20 capabilities semeadas pela migracao de Onda 3, NENHUMA cobria o
 *      produto principal. Nao havia linha de `PlanEntitlement` para `pos.core`.
 *   2. Nenhum servico de `orders/`, `bills/` ou `cash-registers/` chamava o
 *      `EntitlementsService`.
 *
 * O resultado exato: uma conta com trial vencido operava o PDV inteiro,
 * indefinidamente, de graca. O que fechava era integracao, IA e webhook — as
 * bordas — enquanto o meio, que e o que o restaurante de fato compra, seguia
 * aberto. Pior ainda para quem fosse auditar: as specs da casa ja escreviam
 * `resolve(tenantId, 'pos.core', ...)`, uma chave que a migracao nunca semeava.
 * Elas provavam o comportamento certo contra uma chave que nao existia em
 * producao, e passavam.
 *
 * ---------------------------------------------------------------------------
 * A DOUTRINA: INADIMPLENCIA NAO INTERROMPE UM TURNO.
 * ---------------------------------------------------------------------------
 *
 * A regua de 25/08/2026 ja da trinta dias de aviso e agenda a suspensao com
 * data e hora (`DUNNING_SUSPENSION_DAY = 30`). Mesmo assim, o corte nao pode
 * cair no meio do servico. Por isso o bloqueio aqui NAO e um interruptor geral:
 * ele separa COMECAR de TERMINAR.
 *
 *   BLOQUEADO impede COMECAR trabalho novo:
 *     - abrir um caixa novo      (CashRegistersService.open)
 *     - abrir um pedido novo     (OrdersService.create, DirectOrderService.create)
 *
 *   BLOQUEADO nao impede TERMINAR o que ja esta aberto:
 *     - lancar, alterar e cancelar itens de pedido ja existente
 *     - enviar para a cozinha
 *     - cobrar, dividir, dar desconto, estornar e FECHAR a conta
 *     - movimentar e FECHAR o caixa
 *     - toda leitura, todo relatorio, toda exportacao
 *
 * E por isso que `bills/` nao ganhou checagem nenhuma: NAO EXISTE rota de
 * criacao de conta em `bills.controller.ts` — as onze rotas de la sao pagar,
 * dividir, descontar, estornar, retomar e fechar, e todas sao TERMINAR. Por a
 * checagem ali seria travar a mesa que ja esta com o cliente sentado, que e
 * exatamente o que a doutrina proibe. A conta nasce em `direct-order.service`
 * e em `table-sessions`, e o pedido — que e o gatilho real — ja esta fechado.
 *
 * O CUSTO, DITO SEM MAQUIAGEM: uma mesa nova chegando durante um turno em curso
 * e recusada. Isso e degradacao, nao desligamento, e ela chega com mensagem
 * legivel em vez de erro misterioso. A alternativa — deixar passar enquanto
 * houver caixa aberto — faz o corte depender de um turno que pode nunca fechar,
 * e transforma "assinatura" de volta em decoracao.
 *
 * ---------------------------------------------------------------------------
 * OS DOIS CASOS EM QUE ESTE PORTAO FALHA ABERTO, DE PROPOSITO.
 * ---------------------------------------------------------------------------
 *
 * `resolve()` devolve `enabled: false` para uma capability desconhecida — que e
 * o lado seguro para um MODULO, e o lado catastrofico para o PRODUTO. Duas
 * situacoes chegam aqui parecendo "bloqueado" sem serem inadimplencia:
 *
 *   A. A assinatura esta VALIDA e o catalogo e que nao tem a linha de
 *      `pos.core` (`source: 'NONE'` com `subscriptionId` preenchido). Um plano
 *      criado sem a chave derrubaria o PDV de um cliente EM DIA. A falha e
 *      nossa, do catalogo; quem paga nao pode pagar por ela.
 *
 *   B. O tenant nao tem assinatura ALGUMA — nenhuma linha, nem cancelada. Isso
 *      nao e inadimplencia, e um furo de provisionamento: ninguem foi avisado
 *      de nada porque nunca houve contrato para vencer. Derrubar aqui e
 *      exatamente o corte abrupto e sem aviso que a doutrina proibe.
 *
 * Nos dois casos o portao ABRE e registra `logger.error`. A conta aparece no
 * painel da plataforma com `access.state` dizendo o que ha (`NONE`), e o
 * conserto e comercial, nao um restaurante parado no sabado a noite.
 *
 * O que NAO falha aberto: assinatura que existe e cujo portao fechou
 * (SUSPENDED, CANCELLED, trial vencido, carencia vencida) e `pos.core`
 * explicitamente desligada por override do super-admin. Ali a recusa e a
 * decisao, e ela vem depois de trinta dias de aviso.
 */

/** Codigo proprio: a tela do PDV precisa distinguir isto de um modulo ausente. */
export const POS_CORE_BLOCKED_CODE = 'COMMERCIAL_POS_CORE_BLOCKED';

/**
 * O que estava sendo COMECADO quando o portao recusou. So existe entrada aqui
 * para operacao que INICIA trabalho; terminar nunca passa por este portao.
 */
export type PosCoreOperation = 'ORDER_OPEN' | 'CASH_REGISTER_OPEN';

const OPERATION_SUBJECT: Record<PosCoreOperation, string> = {
  ORDER_OPEN: 'Nao da para abrir um pedido novo',
  CASH_REGISTER_OPEN: 'Nao da para abrir um caixa novo',
};

/**
 * A mensagem diz as tres coisas que o operador precisa: o que nao da, o que
 * CONTINUA dando (para ele nao achar que o sistema morreu) e o que destrava.
 */
function blockedMessage(operation: PosCoreOperation): string {
  return (
    `${OPERATION_SUBJECT[operation]}: a assinatura desta conta esta bloqueada. ` +
    'O atendimento em andamento continua normal — da para lancar itens, enviar ' +
    'para a cozinha, cobrar, fechar a conta, fechar o caixa e consultar ' +
    'relatorios. Regularize a assinatura para voltar a abrir.'
  );
}

type DbClient = Prisma.TransactionClient | PrismaService;

@Injectable()
export class PosCoreGate {
  private readonly logger = new Logger(PosCoreGate.name);

  constructor(
    private readonly entitlements: EntitlementsService,
    private readonly prisma: PrismaService,
  ) {}

  /** Portao fora de transacao — o caso comum dos servicos core. */
  assertCanStart(
    tenantId: string,
    operation: PosCoreOperation,
    now = new Date(),
  ): Promise<void> {
    return this.assertCanStartWithin(this.prisma, tenantId, operation, now);
  }

  /**
   * Portao dentro de uma transacao ja aberta.
   *
   * Ler o contrato com o MESMO `tx` da escrita nao e detalhe: fora dele, uma
   * suspensao gravada entre a checagem e o INSERT deixaria passar um pedido que
   * a mesma transacao ja deveria recusar.
   */
  async assertCanStartWithin(
    db: DbClient,
    tenantId: string,
    operation: PosCoreOperation,
    now = new Date(),
  ): Promise<void> {
    const entitlement = await this.entitlements.resolveWithin(
      db,
      tenantId,
      POS_CORE,
      now,
    );
    if (entitlement.enabled) return;

    // CASO A: a assinatura concede acesso, mas o catalogo nao tem a linha.
    // Falha do nosso lado; cliente em dia nao para por causa dela.
    if (entitlement.subscriptionId !== null && entitlement.source === 'NONE') {
      this.logger.error(
        `Plano sem a capability do produto: tenant=${tenantId} ` +
          `plano=${entitlement.planCode ?? 'desconhecido'} capability=${POS_CORE}. ` +
          'Portao ABERTO de proposito — semeie a linha de PlanEntitlement.',
      );
      return;
    }

    // CASO B: nenhuma assinatura, nunca. Furo de provisionamento, nao divida.
    if (entitlement.subscriptionId === null) {
      const existentes = await db.tenantSubscription.count({
        where: { tenantId },
      });
      if (existentes === 0) {
        this.logger.error(
          `Tenant sem assinatura alguma: tenant=${tenantId}. Portao ABERTO de ` +
            'proposito — nunca houve contrato para vencer, logo nao houve aviso.',
        );
        return;
      }
    }

    throw new ForbiddenException({
      code: POS_CORE_BLOCKED_CODE,
      message: blockedMessage(operation),
      capability: POS_CORE,
      operation,
    });
  }
}

/**
 * Portao PERMISSIVO, e ele existe por um motivo so: construcao MANUAL.
 *
 * Todo spec desta casa monta os servicos a mao (`new OrdersService(...)`), e um
 * parametro novo obrigatorio quebraria vinte e tantas suites que nada tem a ver
 * com assinatura. Mesmo contrato do `NOOP_DOMAIN_EVENTS`.
 *
 * ISTO NAO E UM BURACO EM PRODUCAO. O `design:paramtypes` continua declarando
 * `PosCoreGate`, entao o Nest RESOLVE o token de verdade e explode no boot se o
 * provider faltar — o default so alcanca quem chama o construtor com menos
 * argumentos. `grafo-de-injecao.spec.ts` monta o AppModule inteiro e e quem
 * prova isso.
 */
export const OPEN_POS_CORE_GATE = {
  assertCanStart: () => Promise.resolve(),
  assertCanStartWithin: () => Promise.resolve(),
} as unknown as PosCoreGate;
