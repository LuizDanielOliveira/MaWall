import { Injectable } from '@nestjs/common';
import { BillStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  baselineWindow,
  lastClosedMonth,
  tenantScale,
  type TenantScale,
} from './tenant-scale';

/**
 * A UNICA LEITURA DO DINHEIRO DO RESTAURANTE QUE ATRAVESSA A FRONTEIRA DO
 * CLIENTE — e ela atravessa MENOS do que leu. A doutrina inteira, e o argumento
 * contra a decisao original de nao ler nada, moram em `tenant-scale.ts`.
 *
 * ================================================================
 * POR QUE ESTE SERVICO EXISTE EM VEZ DE REUSAR `ReportsService`
 * ================================================================
 *
 * A varredura mediu: `ReportsService` ja soma exatamente este numero
 * (`overview()`, `Bill._sum.totalCents` sobre `CLOSED` cortado por `closedAt`),
 * ja e exportado do modulo dele e ja e injetado de fora
 * (`documents.service.ts`). Reusar era o caminho obvio e ele NAO SERVE, por uma
 * razao de forma e nao de gosto: todo metodo daquele service comeca em
 * `getBranchId(user)`, que le `user.branchId` do JWT e LANCA sem ele
 * (`reports.service.ts:2264`). Nao existe, em lugar nenhum de `src/`, caminho
 * de "todas as filiais de uma conta" — e o super-admin nao pertence a filial
 * nenhuma. Chamar de la exigiria forjar um JWT por filial e somar os pedacos
 * fora do banco.
 *
 * O que foi reusado e o que importa reusar: a DEFINICAO. Ver
 * `TENANT_SCALE_REVENUE_SOURCE`.
 *
 * ================================================================
 * ESCOPO DE SISTEMA: JA ABERTO, E DE PROPOSITO NAO REABERTO AQUI
 * ================================================================
 *
 * `Bill` e `branchRequired` no contrato de isolamento
 * (`prisma/tenant-isolation.contract.json`): fora de um escopo de sistema, uma
 * consulta sem `branchId` e recusada pela extensao do Prisma. Este servico nao
 * abre escopo proprio porque quem o abre e o `SuperAdminGuard`, uma vez por
 * requisicao, com a rota carimbada na auditoria de escopo
 * (`elevateToPlatform`). Abrir um segundo escopo aqui produziria uma segunda
 * linha de auditoria para o MESMO acesso, dizendo um dono diferente — trilha
 * que conta a mesma coisa duas vezes com dois nomes.
 *
 * A consequencia e uma amarra e esta afirmada em `tenant-scale.spec.ts`: este
 * servico so pode ser chamado de dentro de `/platform`. Chamado de uma rota de
 * tenant, o guard do Prisma recusa — que e o lado seguro.
 *
 * ================================================================
 * O QUE A CONSULTA NAO TOCA
 * ================================================================
 *
 * `where` carrega `tenantId`, `status` e `closedAt`. `_sum` carrega
 * `totalCents`. Nao ha `include`, nao ha `select` de relacao, e portanto nao ha
 * caminho ate `TableSession.customerId`, ate `Order`, ate `DeliveryOrder` nem
 * ate qualquer coisa que saiba o nome de um consumidor. Nenhuma linha de conta
 * e materializada: o Postgres devolve DOIS numeros por janela.
 *
 * Isso nao e uma promessa de comentario — `tenant-scale.spec.ts` le os
 * argumentos que chegam ao Prisma e reprova qualquer campo alem destes quatro.
 */
@Injectable()
export class TenantScaleService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Porte e direcao de UMA conta. O relogio entra por parametro para que a
   * prova da janela fixa possa consultar dois instantes do mesmo mes.
   */
  async forTenant(tenantId: string, now = new Date()): Promise<TenantScale> {
    const window = lastClosedMonth(now);
    const baseline = baselineWindow(window);

    const [measured, previous] = await Promise.all([
      this.aggregateClosedBills(tenantId, window.start, window.end),
      this.aggregateClosedBills(tenantId, baseline.start, baseline.end),
    ]);

    /*
     * OS CENTAVOS MORREM NESTA CHAMADA. `tenantScale` e puro e o tipo que ele
     * devolve nao tem onde guardar um valor; daqui para cima so trafega faixa,
     * contagem e direcao.
     */
    return tenantScale({
      window,
      measuredCents: measured.totalCents,
      measuredBills: measured.bills,
      baselineCents: previous.totalCents,
      baselineBills: previous.bills,
    });
  }

  /**
   * `gte`/`lt` — o mesmo corte semiaberto de `reports.service.ts`. Uma conta
   * fechada exatamente a meia-noite pertence a um mes so.
   */
  private async aggregateClosedBills(
    tenantId: string,
    start: Date,
    end: Date,
  ): Promise<{ totalCents: number; bills: number }> {
    const aggregate = await this.prisma.bill.aggregate({
      where: {
        tenantId,
        status: BillStatus.CLOSED,
        closedAt: { gte: start, lt: end },
      },
      _sum: { totalCents: true },
      _count: { _all: true },
    });
    return {
      totalCents: aggregate._sum.totalCents ?? 0,
      bills: aggregate._count._all,
    };
  }
}
