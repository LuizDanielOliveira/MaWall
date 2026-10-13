import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

/**
 * O FUNIL DA LOJA PUBLICA.
 *
 * O dono nao tinha COMO saber se o link vende. Existiam contadores Prometheus a
 * partir do ticket criado, mas nada antes disso: quantos abriram a loja e
 * fecharam a aba era invisivel, e sem a metade de cima nao ha conversao.
 *
 * DUAS FONTES, DE PROPOSITO DIFERENTES:
 *
 *   visitas  contadas aqui, porque a visita nao deixa registro nenhum;
 *   pedidos  CONTADOS DA TABELA de tickets, porque eles ja sao linhas.
 *
 * Um contador proprio de pedidos seria uma segunda verdade sobre o mesmo numero
 * — e a que estivesse errada apareceria no dia em que o dono comparasse o funil
 * com a caixa de entrada.
 *
 * POR QUE ISTO NAO E UMA SERIE PROMETHEUS. O `/metrics` deste sistema nao carrega
 * identificador de cliente: uma serie rotulada por filial cresceria com o numero
 * de clientes da plataforma e colocaria o nome deles na telemetria. O consumo por
 * filial ja aparece por este caminho — endpoint autenticado, escopado ao tenant
 * de quem chama, exigindo `branch.manage` — que e o mesmo padrao do
 * `quoteQuota`.
 */
@Injectable()
export class StorefrontFunnelService {
  private readonly logger = new Logger(StorefrontFunnelService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** O balde de uma hora, em UTC. Ver a migracao sobre por que nao no fuso local. */
  private bucketOf(instant: Date): Date {
    const bucket = new Date(instant);
    bucket.setUTCMinutes(0, 0, 0);
    return bucket;
  }

  /**
   * Registra uma abertura da loja.
   *
   * FALHA EM SILENCIO, e isto e deliberado: contar visita e observabilidade, e
   * observabilidade nunca pode derrubar a coisa observada. Se o banco recusar
   * esta escrita, o cliente ainda tem de conseguir ver o cardapio — perder um
   * ponto do grafico e barato, perder a venda nao.
   *
   * Nao recebe nem guarda nada do visitante. So (filial, hora).
   */
  async observeVisit(scope: {
    tenantId: string;
    branchId: string;
    at: Date;
  }): Promise<void> {
    const hourStartsAt = this.bucketOf(scope.at);
    try {
      await this.prisma.storefrontHourlyVisit.upsert({
        where: {
          tenantId_branchId_hourStartsAt: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            hourStartsAt,
          },
        },
        // `increment` e nao `visits + 1` lido antes: duas requisicoes
        // simultaneas leriam o mesmo valor e uma das visitas sumiria.
        update: { visits: { increment: 1 } },
        create: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          hourStartsAt,
          visits: 1,
        },
      });
    } catch (error) {
      this.logger.warn({
        event: 'storefront_visit_not_counted',
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  /**
   * O funil da janela pedida, para a tela do dono.
   *
   * `conversionPercent` e `null` — nao zero — quando nao houve visita nenhuma.
   * Zero por cento afirma que ninguem que entrou comprou; sem visitas nao houve
   * quem entrasse, e o grafico mentiria para baixo em toda loja recem-publicada.
   */
  async summary(
    scope: { tenantId: string; branchId: string },
    windowHours = 24,
    now = new Date(),
  ): Promise<{
    windowHours: number;
    visits: number;
    orders: number;
    conversionPercent: number | null;
    startsAt: string;
    endsAt: string;
    summarizedAt: string;
    resolution: 'closed_hour';
    coverage: 'unknown';
    visitsMeaning: 'page_openings';
    ordersMeaning: 'created_tickets';
  }> {
    if (
      !Number.isInteger(windowHours) ||
      windowHours < 1 ||
      windowHours > 24 * 90 ||
      !Number.isFinite(now.getTime())
    ) {
      throw new RangeError('Invalid funnel window');
    }
    // Complete hour buckets, with the same [start, end) interval for both sources.
    const endsAt = this.bucketOf(now);
    const since = new Date(endsAt.getTime() - windowHours * 3_600_000);

    const [visitas, orders] = await Promise.all([
      this.prisma.storefrontHourlyVisit.aggregate({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          hourStartsAt: { gte: since, lt: endsAt },
        },
        _sum: { visits: true },
      }),
      this.prisma.publicOrderTicket.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          createdAt: { gte: since, lt: endsAt },
        },
      }),
    ]);

    const visits = visitas._sum.visits ?? 0;
    return {
      windowHours,
      visits,
      orders,
      startsAt: since.toISOString(),
      endsAt: endsAt.toISOString(),
      summarizedAt: now.toISOString(),
      resolution: 'closed_hour',
      coverage: 'unknown',
      visitsMeaning: 'page_openings',
      ordersMeaning: 'created_tickets',
      conversionPercent:
        visits > 0 ? Math.round((orders / visits) * 1000) / 10 : null,
    };
  }
}
