import { Injectable, Logger } from '@nestjs/common';
import { AlertSeverity, Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  decidirEntrega,
  minutosDoDiaNoFuso,
  type PoliticaDeEntrega,
} from './alert-delivery.policy';
import { WebPushTransport } from './alert-push.transport';

/**
 * O DESTINO DO ALERTA — quem e avisado, e por onde.
 *
 * O QUE FALTAVA. Ate 09/08/2026 o motor de alertas detectava o problema,
 * gravava no banco e mostrava na Central Operacional. Nao havia saida externa
 * nenhuma: se o estoque zerasse as 21h de sabado e ninguem estivesse com a tela
 * aberta, o alerta ficava sozinho ate alguem abrir o sistema na segunda. Um
 * detector sem sirene.
 *
 * QUEM RECEBE, e por que assim. O destinatario nao e um e-mail fixo em variavel
 * de ambiente: sao os usuarios DAQUELA FILIAL que tem a permissao
 * `alert.manage` — na pratica o dono e o gerente. Isso resolve tres coisas de
 * uma vez: rede com varias unidades avisa o responsavel certo em vez de
 * inundar todo mundo; trocar de gerente e mexer no papel dele, nao em deploy; e
 * quem perde o acesso perde o aviso junto, sem sobrar um endereco orfao
 * recebendo dado operacional depois do desligamento.
 *
 * NUNCA DERRUBA QUEM CHAMOU. Entrega e efeito de borda: se o servico de push
 * estiver fora, o alerta ainda tem de ser criado e aparecer na tela. Toda falha
 * daqui vira log, nunca excecao para cima.
 */

export type ResumoDaEntrega = {
  entregue: number;
  destinatarios: number;
  aparelhos: number;
  /** Preenchido quando ninguem foi avisado — o motivo importa mais que o zero. */
  motivo?:
    | 'TRANSPORTE_NAO_CONFIGURADO'
    | 'SEM_DESTINATARIO'
    | 'SEM_APARELHO'
    | 'POLITICA';
};

const PERMISSAO_DE_ALERTA = 'alert.manage';

@Injectable()
export class AlertDeliveryService {
  private readonly logger = new Logger(AlertDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transporte: WebPushTransport,
  ) {}

  /**
   * Interrompe quem precisa saber, se for o caso.
   *
   * Roda FORA de qualquer transacao, de proposito: manda pacote pela rede para
   * um servico de terceiro, e segurar uma transacao de banco aberta durante isso
   * prenderia linha de alerta enquanto se espera a internet.
   */
  async entregar(alerta: {
    id: string;
    tenantId: string;
    branchId: string;
    severity: AlertSeverity;
    title: string;
    message: string;
  }): Promise<ResumoDaEntrega> {
    try {
      return await this.entregarInterno(alerta);
    } catch (erro) {
      this.logger.error(
        JSON.stringify({
          event: 'alert_delivery_failed',
          alertRef: alerta.id.slice(0, 8),
          errorType: (erro as Error)?.name ?? 'Error',
        }),
      );
      return { entregue: 0, destinatarios: 0, aparelhos: 0 };
    }
  }

  private async entregarInterno(alerta: {
    id: string;
    tenantId: string;
    branchId: string;
    severity: AlertSeverity;
    title: string;
    message: string;
  }): Promise<ResumoDaEntrega> {
    if (!this.transporte.configurado) {
      // Fato registrado, e nao silencio. Sem VAPID o canal simplesmente nao
      // existe, e quem le o log precisa saber que o alerta foi "entregue" a
      // ninguem POR CONFIGURACAO — nao por falha nem por politica.
      //
      // ERROR, e nao WARN, desde 15/08/2026: um alerta operacional que nao
      // alcanca ninguem E uma falha, e num painel que filtra por nivel — que e
      // como todo mundo le log de producao — WARN some junto com o ruido de
      // rotina. O `reason` nomeia as variaveis que faltam para que a linha
      // carregue a correcao, e nao so o diagnostico.
      const diagnostico = this.transporte.diagnostico();
      this.logger.error(
        JSON.stringify({
          event: 'alert_delivery_transport_unconfigured',
          alertRef: alerta.id.slice(0, 8),
          severity: alerta.severity,
          state: diagnostico.estado,
          reason: diagnostico.ausentes.join(' ') || 'VAPID_KEYPAIR_REJECTED',
        }),
      );
      return {
        entregue: 0,
        destinatarios: 0,
        aparelhos: 0,
        motivo: 'TRANSPORTE_NAO_CONFIGURADO',
      };
    }

    const [ajustes, filial] = await Promise.all([
      this.prisma.branchSettings.findUnique({
        where: {
          tenantId_branchId: {
            tenantId: alerta.tenantId,
            branchId: alerta.branchId,
          },
        },
        select: {
          alertDeliveryMinSeverity: true,
          alertQuietHoursStart: true,
          alertQuietHoursEnd: true,
        },
      }),
      this.prisma.branch.findUnique({
        where: {
          tenantId_id: { tenantId: alerta.tenantId, id: alerta.branchId },
        },
        select: { timezone: true },
      }),
    ]);
    if (!filial) {
      throw new Error('Alert branch regionalization not found.');
    }

    const politica: PoliticaDeEntrega = {
      minSeverity: ajustes?.alertDeliveryMinSeverity ?? AlertSeverity.CRITICAL,
      quietHoursStart: ajustes?.alertQuietHoursStart ?? null,
      quietHoursEnd: ajustes?.alertQuietHoursEnd ?? null,
    };
    const minutosDoDia = minutosDoDiaNoFuso(new Date(), filial.timezone);

    const destinatarios = await this.destinatarios(
      alerta.tenantId,
      alerta.branchId,
    );
    if (destinatarios.length === 0) {
      return {
        entregue: 0,
        destinatarios: 0,
        aparelhos: 0,
        motivo: 'SEM_DESTINATARIO',
      };
    }

    let entregue = 0;
    let aparelhosAlcancados = 0;
    let algumPassouNaPolitica = false;

    for (const userId of destinatarios) {
      const jaEntregue = await this.severidadeJaEntregue(
        alerta.tenantId,
        alerta.branchId,
        alerta.id,
        userId,
      );
      const veredicto = decidirEntrega({
        severidade: alerta.severity,
        politica,
        minutosDoDia,
        severidadeJaEntregue: jaEntregue,
      });
      if (!veredicto.entregar) continue;
      algumPassouNaPolitica = true;

      const aparelhos = await this.prisma.pushSubscription.findMany({
        where: {
          tenantId: alerta.tenantId,
          branchId: alerta.branchId,
          userId,
        },
        select: { id: true, endpoint: true, p256dh: true, auth: true },
      });
      if (aparelhos.length === 0) continue;

      let aceitos = 0;
      for (const aparelho of aparelhos) {
        const resultado = await this.transporte.enviar(aparelho, {
          title: alerta.title,
          body: alerta.message,
          alertId: alerta.id,
          branchId: alerta.branchId,
          severity: alerta.severity,
        });
        if (resultado === 'ENTREGUE') {
          aceitos += 1;
          await this.prisma.pushSubscription.updateMany({
            where: {
              id: aparelho.id,
              tenantId: alerta.tenantId,
              branchId: alerta.branchId,
            },
            data: { lastSuccessAt: new Date(), failureCount: 0 },
          });
          continue;
        }
        if (resultado === 'INSCRICAO_MORTA') {
          // Apagar na hora, e nao contar falha: inscricao morta nao volta.
          // Deixa-la viva faria o proximo alerta gastar uma chamada de rede
          // para um aparelho que nao existe mais, para sempre.
          await this.prisma.pushSubscription
            .deleteMany({
              where: {
                id: aparelho.id,
                tenantId: alerta.tenantId,
                branchId: alerta.branchId,
              },
            })
            .catch(() => undefined);
          continue;
        }
        await this.prisma.pushSubscription.updateMany({
          where: {
            id: aparelho.id,
            tenantId: alerta.tenantId,
            branchId: alerta.branchId,
          },
          data: { failureCount: { increment: 1 }, lastFailureAt: new Date() },
        });
      }

      aparelhosAlcancados += aceitos;
      if (aceitos > 0) entregue += 1;

      // O carimbo e gravado MESMO com zero aparelhos aceitos, e isso e
      // deliberado: ele registra que a POLITICA autorizou interromper este
      // usuario com esta gravidade. Sem ele, a proxima varredura — segundos
      // depois — tentaria de novo, e de novo, transformando um problema de
      // entrega numa tempestade de tentativas.
      await this.carimbar(alerta, userId, aceitos);
    }

    if (entregue === 0) {
      return {
        entregue: 0,
        destinatarios: destinatarios.length,
        aparelhos: 0,
        motivo: algumPassouNaPolitica ? 'SEM_APARELHO' : 'POLITICA',
      };
    }

    return {
      entregue,
      destinatarios: destinatarios.length,
      aparelhos: aparelhosAlcancados,
    };
  }

  /**
   * Quem responde por esta filial: usuarios ativos com `alert.manage`.
   *
   * A consulta e escopada por tenant E filial nas duas pontas — o vinculo do
   * papel e o proprio usuario — porque um papel de outro tenant com o mesmo nome
   * nao pode arrastar destinatario para ca.
   */
  private async destinatarios(
    tenantId: string,
    branchId: string,
  ): Promise<string[]> {
    const usuarios = await this.prisma.user.findMany({
      where: {
        tenantId,
        // Usuario suspenso ou desligado nao recebe dado operacional. E o mesmo
        // motivo de nao usar e-mail fixo: o aviso segue o acesso.
        status: UserStatus.ACTIVE,
        // `branchId: null` e o dono de rede, que nao esta lotado numa unidade e
        // precisa saber de todas.
        OR: [{ branchId }, { branchId: null }],
        roles: {
          some: {
            tenantId,
            role: {
              tenantId,
              permissions: {
                some: { permission: { key: PERMISSAO_DE_ALERTA } },
              },
            },
          },
        },
      },
      select: { id: true },
    });
    return usuarios.map((usuario) => usuario.id);
  }

  private async severidadeJaEntregue(
    tenantId: string,
    branchId: string,
    alertId: string,
    userId: string,
  ): Promise<AlertSeverity | null> {
    const entregas = await this.prisma.alertNotification.findMany({
      where: { tenantId, branchId, alertId, userId },
      select: { severity: true },
    });
    if (entregas.length === 0) return null;
    // A MAIS GRAVE ja entregue e a que importa: se a pessoa ja foi acordada com
    // CRITICAL, um WARNING posterior do mesmo alerta nao a acorda de novo.
    const ordem: Record<AlertSeverity, number> = {
      [AlertSeverity.CRITICAL]: 0,
      [AlertSeverity.WARNING]: 1,
      [AlertSeverity.INFO]: 2,
    };
    return entregas.reduce(
      (maisGrave, atual) =>
        ordem[atual.severity] < ordem[maisGrave] ? atual.severity : maisGrave,
      entregas[0].severity,
    );
  }

  private async carimbar(
    alerta: {
      id: string;
      tenantId: string;
      branchId: string;
      severity: AlertSeverity;
    },
    userId: string,
    deviceCount: number,
  ): Promise<void> {
    try {
      await this.prisma.alertNotification.create({
        data: {
          tenantId: alerta.tenantId,
          branchId: alerta.branchId,
          alertId: alerta.id,
          userId,
          severity: alerta.severity,
          channel: this.transporte.nome,
          deviceCount,
        },
      });
    } catch (erro) {
      // P2002 = duas replicas entregaram o mesmo alerta ao mesmo usuario na
      // mesma gravidade. O unico [alertId, userId, severity] e justamente o que
      // impede a segunda de virar um aviso novo; perder a corrida aqui e o
      // comportamento correto, nao um erro.
      if (
        !(erro instanceof Prisma.PrismaClientKnownRequestError) ||
        erro.code !== 'P2002'
      ) {
        throw erro;
      }
    }
  }
}
