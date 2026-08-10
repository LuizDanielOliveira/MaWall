import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AlertSeverity } from '@prisma/client';
import {
  PublicStorefrontSignalsService,
  type PublicStorefrontPressure,
  type PublicStorefrontPressureKind,
} from '../observability/public-storefront-signals.service';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import { SettingsService } from '../settings/settings.service';
import { OperationalAlertsService } from './operational-alerts.service';

/** Um tipo so para as tres condicoes — ver `publicStorefrontFloodEntityId`. */
export const PUBLIC_STOREFRONT_FLOOD = 'PUBLIC_STOREFRONT_FLOOD';

/**
 * A condicao que a varredura tambem sabe medir sozinha, lendo o banco: quantos
 * dos pedidos que ENTRARAM o operador esta descartando. As outras duas so
 * existem no instante da recusa e por isso chegam empurradas.
 */
export type PublicStorefrontFloodCause =
  PublicStorefrontPressureKind | 'operator_rejection';

/**
 * As tres causas compartilham o TIPO e se separam pelo `entityId`.
 *
 * Mesmo tipo porque e o mesmo assunto para quem le a central ("o link publico
 * esta em apuros") e porque `moduleOfType` mapeia por tipo. `entityId`
 * diferente porque as acoes divergem: teto estourado pede decisao sobre os
 * limites, cota de cotacao esgotada nao tem o que apertar, e taxa de recusa
 * alta pede olhar a fila. Um `entityId` unico faria as tres brigarem pela mesma
 * linha e a mensagem ficaria alternando entre elas a cada varredura.
 *
 * O `entityId` e ESTAVEL por (filial, causa) — sem isso `createOrUpdate`
 * criaria um alerta novo a cada recusa e a central viraria um carrossel.
 */
export function publicStorefrontFloodEntityId(
  branchId: string,
  cause: PublicStorefrontFloodCause,
) {
  return `${branchId}:${cause}`;
}

/**
 * Uma escrita por minuto, por filial e por causa.
 *
 * `createOrUpdate` ja e idempotente (reaproveita o alerta ativo), mas cada
 * chamada e uma ida ao banco — e este caminho e disparado justamente quando o
 * volume de recusas esta alto. Sem a trava, uma enxurrada de 500 pedidos viraria
 * 500 transacoes cujo resultado e sempre a mesma linha.
 */
const MIN_WRITE_INTERVAL_MS = 60_000;

/**
 * AF7/AF9 — o ataque acende alguma coisa ANTES de a cozinha descobrir.
 *
 * Ate aqui o unico registro de que a loja estava recusando era um `logger.warn`
 * dentro de `QuoteQuotaService`, que ninguem le, e o 503 do teto de pedido nao
 * deixava rastro nenhum. Este servico transforma os dois em alerta operacional
 * — a mesma central onde o gerente ja olha mesa atrasada e estoque zerado.
 *
 * ELE ASSINA, NAO E CHAMADO. A pressao nasce em `public-store/`, cujo modulo
 * nao importa este; o encontro acontece atraves do provider global de sinais.
 * A inversao tambem paga outro custo: quem recusa nao precisa saber que existe
 * banco, alerta ou transacao no meio do caminho.
 *
 * FIRE-AND-FORGET, SEMPRE. A escrita do alerta acontece dentro da requisicao
 * que esta devolvendo 503 ao cliente. Esperar por ela colocaria o banco na
 * frente da defesa: um Postgres lento atrasaria a propria recusa que existe
 * para proteger a loja. O `catch` existe porque promessa solta que rejeita
 * derruba o processo no Node — mesma razao ja escrita em
 * `OperationalAlertsService.interromperQuemPrecisaSaber`.
 */
@Injectable()
export class PublicStorefrontFloodService implements OnModuleInit {
  private readonly logger = new Logger(PublicStorefrontFloodService.name);
  private readonly lastWriteAtMs = new Map<string, number>();

  constructor(
    private readonly signals: PublicStorefrontSignalsService,
    private readonly alerts: OperationalAlertsService,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    this.signals.onPressure((pressure) => this.onPressure(pressure));
  }

  private onPressure(pressure: PublicStorefrontPressure) {
    const entityId = publicStorefrontFloodEntityId(
      pressure.scope.branchId,
      pressure.kind,
    );
    if (!this.claimWrite(entityId)) return;
    void this.raise(pressure, entityId).catch((error: unknown) => {
      this.logger.error(
        JSON.stringify({
          event: 'public_storefront_flood_alert_failed',
          kind: pressure.kind,
          // Hasheada: correlacionar duas linhas do mesmo restaurante e o que o
          // plantao precisa; saber qual restaurante e, nao — a coleta de logs
          // ainda nao tem redacao provada por gate.
          branchRef: opaqueOperationalRef(
            `${pressure.scope.tenantId}:${pressure.scope.branchId}`,
          ),
          ...safeErrorDescriptor(error),
        }),
      );
    });
  }

  private claimWrite(entityId: string) {
    const now = Date.now();
    const last = this.lastWriteAtMs.get(entityId) ?? 0;
    if (now - last < MIN_WRITE_INTERVAL_MS) return false;
    this.lastWriteAtMs.set(entityId, now);
    return true;
  }

  private async raise(pressure: PublicStorefrontPressure, entityId: string) {
    const { tenantId, branchId } = pressure.scope;
    const reabreEm = await this.horaLocal(
      tenantId,
      branchId,
      pressure.activeUntilMs,
    );

    const isQuote = pressure.kind === 'delivery_quote';
    await this.alerts.createOrUpdate({
      tenantId,
      branchId,
      type: PUBLIC_STOREFRONT_FLOOD,
      // A cota de cotacao e CRITICAL porque nenhum cliente consegue pedir
      // entrega pelo link enquanto ela durar — e um canal de venda inteiro
      // parado, na mesma altura de "o marketplace parou de receber pedido". O
      // teto de pedido e WARNING porque bater o proprio teto numa noite cheia e
      // operacao normal, e alerta critico em operacao normal se ignora.
      severity: isQuote ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
      title: isQuote
        ? 'Link público sem cotação de entrega'
        : 'Enxurrada de pedidos no link público',
      message: isQuote
        ? `A loja gastou o orçamento de consultas de entrega desta hora. Até ${reabreEm}, ` +
          'todo cliente que informar endereço no link recebe recusa — a retirada continua funcionando. ' +
          'Se não houver movimento que justifique, o link está sendo varrido por robô.'
        : `O link recusou ${pressure.refusals} pedidos em ${Math.round(pressure.windowMs / 60_000)} min ` +
          'por causa dos tetos da filial. Cliente de verdade está recebendo a mesma recusa. ' +
          'Abra Configurações → Link público para ajustar os tetos ou despublicar o link.',
      // `entity` generico de proposito: nao existe linha de banco por tras da
      // recusa por teto — recusar nao grava nada, de proposito. O alvo do
      // alerta e a filial.
      entity: 'Branch',
      entityId,
      metadata: {
        cause: pressure.kind,
        refusals: pressure.refusals,
        windowMs: pressure.windowMs,
        ...(pressure.reason ? { refusalReason: pressure.reason } : {}),
        // Lido pela varredura, que roda em OUTRO processo e nao enxerga a
        // janela em memoria de quem recusou. Sem esta data o alerta ficaria
        // aberto para sempre depois que a condicao passasse.
        activeUntilMs: pressure.activeUntilMs,
      },
    });
  }

  /**
   * "Até 20:15" no fuso da FILIAL, e nao no do servidor.
   *
   * O restaurante le a hora do relogio da parede dele. Um alerta que diz "até
   * 23:15" para uma loja que fecha as 22h manda o gerente procurar problema
   * onde nao ha. A leitura e barata porque este caminho ja e travado a uma
   * escrita por minuto; se ela falhar, o alerta ainda precisa sair — um fuso
   * errado e infinitamente melhor que aviso nenhum.
   */
  private async horaLocal(
    tenantId: string,
    branchId: string,
    epochMs: number,
  ): Promise<string> {
    let timeZone = 'America/Sao_Paulo';
    try {
      const settings = await this.settings.ensureBranchSettings(
        tenantId,
        branchId,
      );
      if (settings.timezone) timeZone = settings.timezone;
    } catch {
      // Fuso padrao. Ver o comentario acima.
    }
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(epochMs));
    } catch {
      // Fuso invalido gravado na filial nao pode derrubar o alerta.
      return new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(epochMs));
    }
  }
}
