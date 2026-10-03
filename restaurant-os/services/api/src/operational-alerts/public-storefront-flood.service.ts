import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { AlertSeverity } from '@prisma/client';
import { formatDateTime } from '@restaurant-os/money-core';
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
 * TIPO SEPARADO, e nao mais uma causa de `PUBLIC_STOREFRONT_FLOOD`.
 *
 * As tres causas de enxurrada compartilham o tipo porque compartilham o assunto
 * ("o link publico esta em apuros") e a decisao (mexer nos tetos, ou despublicar
 * o link). Teste de cartao nao e nem uma coisa nem outra: o volume pode estar
 * normal, os tetos podem estar folgados, e ainda assim a loja estar sendo usada
 * para descobrir quais cartoes roubados funcionam. A acao tambem e outra —
 * pausar o pagamento online e ligar para o adquirente, e nao afrouxar limite.
 *
 * Tipo proprio porque a central FILTRA e AGRUPA por tipo: enfiar isto junto da
 * enxurrada faria a linha mais cara da tela se esconder atras de um titulo que
 * fala de volume de pedido.
 */
export const PUBLIC_STOREFRONT_CARD_TESTING = 'PUBLIC_STOREFRONT_CARD_TESTING';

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

    await this.alerts.createOrUpdate({
      tenantId,
      branchId,
      ...this.narrate(pressure, reabreEm),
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
        ...(pressure.lookupCause ? { lookupCause: pressure.lookupCause } : {}),
        ...(pressure.registrationLimit !== undefined
          ? {
              registrationLimit: pressure.registrationLimit,
              registrationRefused: pressure.registrationRefused === true,
            }
          : {}),
        ...(pressure.accountRequirementCause
          ? { accountRequirementCause: pressure.accountRequirementCause }
          : {}),
        // Lido pela varredura, que roda em OUTRO processo e nao enxerga a
        // janela em memoria de quem recusou. Sem esta data o alerta ficaria
        // aberto para sempre depois que a condicao passasse.
        activeUntilMs: pressure.activeUntilMs,
      },
    });
  }

  /**
   * O TEXTO DE CADA CAUSA, num lugar so.
   *
   * Antes daqui isto era um ternario binario (`isQuote ? … : …`) espalhado por
   * quatro campos. Enquanto existiam duas causas ele funcionava; a terceira o
   * transformaria numa mentira silenciosa — `card_testing` cairia no lado
   * "senao" e o gerente leria "Enxurrada de pedidos no link público" para um
   * ataque de cartao, sem nenhum teste ficar vermelho. Um `switch` exaustivo
   * sobre `PublicStorefrontPressureKind` faz o compilador cobrar a narrativa da
   * proxima causa que alguem inventar.
   */
  private narrate(pressure: PublicStorefrontPressure, reabreEm: string) {
    switch (pressure.kind) {
      case 'delivery_quote':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          // CRITICAL porque nenhum cliente consegue pedir entrega pelo link
          // enquanto ela durar — e um canal de venda inteiro parado, na mesma
          // altura de "o marketplace parou de receber pedido".
          severity: AlertSeverity.CRITICAL,
          title: 'Link público sem cotação de entrega',
          message:
            `A loja gastou o orçamento de consultas de entrega desta hora. Até ${reabreEm}, ` +
            'todo cliente que informar endereço no link recebe recusa — a retirada continua funcionando. ' +
            'Se não houver movimento que justifique, o link está sendo varrido por robô.',
        };

      case 'order_cap':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          // WARNING porque bater o proprio teto numa noite cheia e operacao
          // normal, e alerta critico em operacao normal se ignora.
          severity: AlertSeverity.WARNING,
          title: 'Enxurrada de pedidos no link público',
          message:
            `O link recusou ${pressure.refusals} pedidos em ${Math.round(pressure.windowMs / 60_000)} min ` +
            'por causa dos tetos da filial. Cliente de verdade está recebendo a mesma recusa. ' +
            'Abra Configurações → Link público para ajustar os tetos ou despublicar o link.',
        };

      case 'address_lookup':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          // CRITICAL pelo mesmo motivo da cota de cotacao: enquanto durar,
          // nenhum cliente consegue pedir entrega pelo link.
          severity: AlertSeverity.CRITICAL,
          title: 'Link público não está localizando endereços',
          message:
            `${pressure.refusals} clientes não conseguiram calcular a entrega em ` +
            `${Math.round(pressure.windowMs / 60_000)} min: o endereço não foi localizado ` +
            (pressure.lookupCause === 'postal_code'
              ? '(as bases de CEP não responderam ao servidor). '
              : '(o CEP foi encontrado, mas o serviço de mapa não devolveu o ponto). ') +
            'A retirada continua funcionando. Avise o suporte do MaWall; ' +
            'o alerta some sozinho quando os endereços voltarem a ser localizados.',
        };

      case 'otp_budget':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          /*
           * CRITICAL pelo mesmo motivo da cota de cotacao: enquanto durar,
           * nenhum cliente da REDE consegue entrar na conta pelo link (o teto
           * e por tenant, nao por filial). E ha um segundo motivo, que a cota
           * de cotacao nao tem: cada codigo custou uma mensagem de WhatsApp
           * paga pelo restaurante — esgotar o orcamento num dia normal e
           * assinatura de robo bombardeando numeros com a marca da loja (S-02).
           */
          severity: AlertSeverity.CRITICAL,
          title: 'Login do link público sem códigos até amanhã',
          message:
            `A rede gastou os ${pressure.refusals} códigos de login de hoje. Até ${reabreEm}, ` +
            'ninguém consegue entrar na conta pelo link — pedir sem conta continua funcionando. ' +
            'Se não houver movimento que justifique, alguém está usando a loja para disparar ' +
            'mensagens; avise o suporte do MaWall antes de aumentar o orçamento.',
        };

      case 'account_registrations':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          /*
           * WARNING enquanto so avisa; CRITICAL quando o teto ja esta recusando
           * cadastro — ai cliente de verdade tambem esta sendo barrado. A venda
           * NAO para (M1, revisao de seguranca da R1+R2): com o teto fechado a
           * loja que exige conta aceita o cliente novo como visitante. O texto
           * diz isso e diz a alavanca do dono, em vez de so "avise o suporte".
           */
          severity: pressure.registrationRefused
            ? AlertSeverity.CRITICAL
            : AlertSeverity.WARNING,
          title: pressure.registrationRefused
            ? 'Cadastros bloqueados no link público'
            : 'Muitos cadastros novos no link público',
          message: pressure.registrationRefused
            ? `A loja recebeu ${pressure.refusals} cadastros de conta na última hora e chegou ao teto ` +
              `(${pressure.registrationLimit ?? '?'} por hora). Até ${reabreEm}, quem tentar criar conta recebe ` +
              '"tente de novo em alguns minutos" — os pedidos continuam entrando: se a loja exige conta, ' +
              'o cliente novo pede como visitante até lá. Se não houver uma promoção que explique, alguém está ' +
              'criando contas em série com números de outras pessoas; avise o suporte do MaWall. Se preferir, ' +
              'desligue "Exigir conta" em Configurações › Loja pública › Clientes enquanto durar.'
            : `A loja recebeu ${pressure.refusals} cadastros de conta na última hora — bem acima do normal. ` +
              'Se você divulgou uma promoção agora, é isso. Se não, alguém pode estar criando contas em série ' +
              `com números de outras pessoas. O cadastro é bloqueado ao chegar a ${pressure.registrationLimit ?? '?'} por hora.`,
        };

      case 'account_login_unavailable':
        return {
          type: PUBLIC_STOREFRONT_FLOOD,
          /*
           * WARNING, e nao CRITICAL: a loja CONTINUA vendendo (o pedido entra
           * como visitante — e essa e a decisao inteira do X8). O que o dono
           * precisa saber e que a regra "exigir conta" esta suspensa agora.
           */
          severity: AlertSeverity.WARNING,
          title: 'Exigência de conta suspensa no link público',
          message:
            pressure.accountRequirementCause === 'REGISTRATION_CAPPED'
              ? 'A loja está configurada para exigir conta antes do pedido, mas o cadastro de conta nova ' +
                'chegou ao teto desta hora. Para a loja não ficar sem pedidos de cliente novo, eles estão ' +
                'entrando sem conta (como visitante); quem já tem conta continua entrando nela. O alerta some ' +
                'sozinho quando a hora virar. Se preferir, desligue "Exigir conta" em Configurações › Loja ' +
                'pública › Clientes enquanto durar.'
              : 'A loja está configurada para exigir conta antes do pedido, mas o login de clientes está ' +
                'indisponível na plataforma agora. Para a loja não ficar sem pedidos, eles estão entrando sem ' +
                'conta (como visitante). Nada precisa ser feito na loja; avise o suporte do MaWall se durar. ' +
                'O alerta some sozinho quando o login voltar.',
        };

      case 'card_testing':
        return {
          type: PUBLIC_STOREFRONT_CARD_TESTING,
          /*
           * CRITICAL, e sem a ressalva de "operacao normal" que rebaixa o teto
           * de pedido: recusa de cartao em serie nunca e operacao normal. O
           * dinheiro em risco tambem nao e o da venda — e o chargeback do
           * cartao de terceiro, a taxa de recusa que o adquirente mede, e a
           * possibilidade de a conta do lojista ser derrubada. Nada disso da
           * sinal na cozinha, entao se este alerta nao acordar alguem, ninguem
           * descobre ate a carta do banco chegar.
           */
          severity: AlertSeverity.CRITICAL,
          title: 'Possível teste de cartão no link público',
          message:
            `O pagamento online da loja foi recusado ${pressure.refusals} vezes em ` +
            `${Math.round(pressure.windowMs / 60_000)} min. Esse padrão é a assinatura de robô ` +
            'testando cartão roubado no seu checkout, e o prejuízo cai na sua conta como estorno. ' +
            'Pause o pagamento online do link e fale com o seu provedor de pagamento; ' +
            'o cliente de verdade continua pedindo e pagando na entrega.',
        };
    }
  }

  /**
   * "Até 20:15" no fuso da FILIAL, e nao no do servidor.
   *
   * O restaurante le a hora do relogio da parede dele. Um alerta que diz "até
   * 23:15" para uma loja que fecha as 22h manda o gerente procurar problema
   * onde nao ha. A leitura e barata porque este caminho ja e travado a uma
   * escrita por minuto. Se a filial não puder ser lida, o alerta ainda sai com
   * um instante UTC explícito, sem inventar a regionalização da operação.
   */
  private async horaLocal(
    tenantId: string,
    branchId: string,
    epochMs: number,
  ): Promise<string> {
    try {
      const regionalization = await this.settings.getRegionalizationByScope(
        tenantId,
        branchId,
      );
      return formatDateTime(new Date(epochMs), regionalization, {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return `${new Date(epochMs).toISOString().slice(11, 16)} UTC`;
    }
  }
}
