import { CourierPayModel } from '@prisma/client';
import {
  checkedAddCents,
  formatMoney,
  type Regionalization,
} from '@restaurant-os/money-core';
import {
  feeForDistance,
  normalizeConfig,
  type DeliveryConfig,
} from './delivery-zones';

/**
 * QUANTO O ENTREGADOR GANHA POR UMA ENTREGA.
 *
 * Módulo puro: recebe a configuração da pessoa e os números da entrega, devolve
 * centavos. Sem banco, sem relógio, sem `this` — porque isto é conta de
 * dinheiro, e conta de dinheiro precisa ser testável sem subir nada.
 *
 * A DECISÃO CENTRAL DESTE ARQUIVO é que ele NUNCA devolve um número quando não
 * sabe calcular. Devolver zero para um entregador sem modelo configurado seria
 * o mesmo defeito da loja sem coordenada que entregava de graça: parece um
 * valor, ninguém questiona, e a diferença só aparece no acerto do fim do mês —
 * quando já virou discussão com uma pessoa que trabalhou. Por isso o retorno
 * carrega `calculado: false` e um motivo em português, que a tela mostra no
 * lugar do valor.
 *
 * TUDO EM INTEIRO. Percentual vive em pontos-base (1250 = 12,5%) e a conta é
 * `centavos * bps / 10000` com arredondamento no fim. `0.125 * 890` em ponto
 * flutuante erra centavo, e centavo errado toda entrega é exatamente o tipo de
 * erro que destrói a confiança no sistema inteiro.
 */

export type CourierPayConfig = Readonly<{
  payModel: CourierPayModel;
  payFixedCents: number | null;
  payPerKmCents: number | null;
  payPercentBps: number | null;
  payZoneCents: readonly number[];
}>;

export type DeliveryPayInput = Readonly<{
  /**
   * Distância RODADA pelo entregador, ida e volta, em metros.
   *
   * É esta e não a distância cobrada do cliente. A taxa do cliente é preço; o
   * pagamento do entregador é trabalho, e o trabalho inclui a volta. Quando o
   * retorno ainda não foi confirmado, `totalTravelMeters` é nulo e cai para a
   * distância de ida — o que subestima, e subestimar é o lado seguro de errar
   * aqui: o acerto final acontece depois do retorno confirmado.
   */
  totalTravelMeters: number | null;
  outboundMeters: number | null;
  /** Taxa de entrega cobrada do cliente naquele pedido, em centavos. */
  deliveryFeeCents: number | null;
  /**
   * A taxa COTADA na criacao (`DeliveryOrder.quotedFeeCents`). Decisao do dono
   * (11/11/2026): "o motoboy ganha a taxa inteira, sai de graca so para o
   * restaurante" - com a taxa trocada no painel (Gratis, Metade, outro valor),
   * o "% da taxa" do entregador e calculado sobre a cotada. Nula (pedido antigo
   * ou de canal) = a cobrada.
   */
  quotedFeeCents?: number | null;
}>;

/**
 * POR QUE O MOTIVO VIAJA COMO CODIGO E COMO FRASE AO MESMO TEMPO.
 *
 * O painel da loja tem catalogo de traducao e monta a frase com `t()` a partir
 * do codigo — frase pronta em portugues vinda do servidor nunca entra no
 * catalogo e nunca troca de idioma. O portal do motoboy NAO tem catalogo (o
 * dicionario dele e congelado e nao conhece estes casos), entao a frase pt-BR
 * continua no mesmo objeto, ao lado do codigo.
 *
 * `faixa` existe so em `ZONE_WITHOUT_AMOUNT`: e o numero que a frase precisa
 * ("a faixa 3 nao tem valor"), e mandar o numero separado do texto e o que
 * permite a tela montar a frase no idioma dela.
 */
export type CourierPayReasonCode =
  | 'PAY_MODEL_UNSET'
  | 'MISSING_FIXED_AMOUNT'
  | 'MISSING_PER_KM_AMOUNT'
  | 'MISSING_ZONE_AMOUNTS'
  | 'MISSING_PERCENT'
  | 'DISTANCE_NOT_MEASURED'
  | 'BRANCH_ZONES_MISSING'
  | 'ZONE_WITHOUT_AMOUNT'
  | 'DELIVERY_WITHOUT_FEE';

export type CourierPayReason = Readonly<{
  codigo: CourierPayReasonCode;
  /** Frase pt-BR pronta, para quem consome sem catalogo de traducao. */
  motivo: string;
  /** Numero da faixa, base 1. So em `ZONE_WITHOUT_AMOUNT`. */
  faixa?: number;
}>;

export type CourierPayResult =
  | Readonly<{ calculado: true; cents: number; base: string }>
  | (Readonly<{ calculado: false }> & CourierPayReason);

const naoCalculado = (
  codigo: CourierPayReasonCode,
  motivo: string,
  faixa?: number,
): CourierPayResult => ({
  calculado: false,
  codigo,
  motivo,
  ...(faixa == null ? {} : { faixa }),
});

/** Metros → km com uma casa, para a conta não depender de metro isolado. */
function quilometros(metros: number): number {
  return Math.round((metros / 1000) * 10) / 10;
}

export function courierPayForDelivery(
  courier: CourierPayConfig,
  delivery: DeliveryPayInput,
  branchConfig?: DeliveryConfig | null,
  regionalization?: Pick<Regionalization, 'locale' | 'currency'>,
): CourierPayResult {
  switch (courier.payModel) {
    case CourierPayModel.UNSET:
      return naoCalculado(
        'PAY_MODEL_UNSET',
        'Forma de pagamento não definida para este entregador.',
      );

    case CourierPayModel.FIXED_PER_DELIVERY: {
      const valor = courier.payFixedCents;
      if (valor == null) {
        return naoCalculado(
          'MISSING_FIXED_AMOUNT',
          'Falta informar o valor fixo por entrega.',
        );
      }
      return { calculado: true, cents: valor, base: 'fixo por entrega' };
    }

    case CourierPayModel.PER_KM: {
      const porKm = courier.payPerKmCents;
      if (porKm == null) {
        return naoCalculado(
          'MISSING_PER_KM_AMOUNT',
          'Falta informar o valor por quilômetro.',
        );
      }
      const metros = delivery.totalTravelMeters ?? delivery.outboundMeters;
      if (metros == null) {
        return naoCalculado(
          'DISTANCE_NOT_MEASURED',
          'A distância desta entrega ainda não foi medida — o valor sai quando a rota for registrada.',
        );
      }
      const km = quilometros(metros);
      return {
        calculado: true,
        cents: Math.round(km * porKm),
        base: `${formatDecimal(km, regionalization?.locale)} km rodados`,
      };
    }

    case CourierPayModel.PER_ZONE: {
      if (courier.payZoneCents.length === 0) {
        return naoCalculado(
          'MISSING_ZONE_AMOUNTS',
          'Falta informar o valor de cada faixa.',
        );
      }
      const metros = delivery.totalTravelMeters ?? delivery.outboundMeters;
      if (metros == null) {
        return naoCalculado(
          'DISTANCE_NOT_MEASURED',
          'A distância desta entrega ainda não foi medida — o valor sai quando a rota for registrada.',
        );
      }
      if (!branchConfig) {
        return naoCalculado(
          'BRANCH_ZONES_MISSING',
          'As faixas de distância da filial não estão configuradas.',
        );
      }
      /*
       * A faixa vem da MESMA função que cobra do cliente. Reimplementar o
       * cálculo aqui criaria duas réguas que divergem na primeira mudança de
       * configuração — e a divergência apareceria como o entregador recebendo
       * pela faixa 2 numa entrega cobrada como faixa 3.
       */
      const faixa = feeForDistance(quilometros(metros), branchConfig);
      const indice =
        faixa.zoneIndex >= 0
          ? faixa.zoneIndex
          : normalizeConfig(branchConfig).zones.length - 1;
      const valor = courier.payZoneCents[indice];
      if (valor == null) {
        return naoCalculado(
          'ZONE_WITHOUT_AMOUNT',
          `A faixa ${indice + 1} não tem valor definido para este entregador.`,
          indice + 1,
        );
      }
      return {
        calculado: true,
        cents: valor,
        base: `faixa ${indice + 1}${faixa.outOfRange ? ' (fora do raio)' : ''}`,
      };
    }

    case CourierPayModel.PERCENT_OF_FEE: {
      const bps = courier.payPercentBps;
      if (bps == null) {
        return naoCalculado(
          'MISSING_PERCENT',
          'Falta informar o percentual da taxa.',
        );
      }
      // A cotada vence a cobrada: a cortesia na taxa e custo da casa.
      const taxa = delivery.quotedFeeCents ?? delivery.deliveryFeeCents;
      if (taxa == null) {
        return naoCalculado(
          'DELIVERY_WITHOUT_FEE',
          'Esta entrega não tem taxa registrada — não há percentual a aplicar.',
        );
      }
      return {
        calculado: true,
        cents: Math.round((taxa * bps) / 10000),
        base: regionalization
          ? `${formatDecimal(bps / 100, regionalization.locale)}% de ${formatMoney(taxa, regionalization)}`
          : `${bps} pontos-base de ${taxa} centavos`,
      };
    }
  }
}

/**
 * O TOTAL DE UM TURNO, DISCRIMINADO — nenhum consumidor le centavos sem antes
 * tratar o caso em que nao ha centavos para ler.
 *
 * O valor POR ENTREGA ja era discriminado (`calculado: true | false`) e por
 * isso nenhuma tela mostrou zero para uma entrega sozinha. O total do turno
 * devolvia `{ cents: number, ... }` sempre, e duas telas diferentes — o painel
 * da loja e o portal do motoboy — leram `cents` de um turno em que NADA foi
 * calculado e imprimiram "R$ 0,00" em fonte grande. Enquanto o tipo permitir
 * essa leitura, a terceira tela repete o erro.
 *
 * SAO TRES ESTADOS, e o do meio e o que mais engana:
 *
 * - `nada`: nenhuma entrega deu valor. Nao existe campo de centavos. Nao ha
 *   numero a apresentar — ha motivos a resolver.
 * - `parcial`: uma parte deu valor e outra nao. O campo se chama
 *   `centsCalculados`, e NAO `cents`, de proposito: apresentar um total parcial
 *   como total do periodo e o mesmo defeito em escala maior, e um nome
 *   diferente obriga a tela a decidir o que fazer com a parte que falta.
 * - `completo`: nada ficou pendente. So aqui existe `cents`, e so aqui ele e o
 *   total do periodo. Turno sem nenhuma entrega cai aqui com zero: zero
 *   entregas concluidas valem zero de verdade, e isso o sistema sabe.
 *
 * `calculadas`, `pendentes` e `motivos` viajam nos tres estados porque e com
 * eles que a tela diz "R$ 84,00 em 7 entregas, e 2 sem valor porque falta X".
 */
export type CourierPayTotal =
  | Readonly<{
      estado: 'nada';
      calculadas: 0;
      pendentes: number;
      motivos: readonly CourierPayReason[];
    }>
  | Readonly<{
      estado: 'parcial';
      centsCalculados: number;
      calculadas: number;
      pendentes: number;
      motivos: readonly CourierPayReason[];
    }>
  | Readonly<{
      estado: 'completo';
      cents: number;
      calculadas: number;
      pendentes: 0;
      motivos: readonly CourierPayReason[];
    }>;

export function courierPayTotal(
  resultados: readonly CourierPayResult[],
): CourierPayTotal {
  let cents = 0;
  let calculadas = 0;
  /*
   * Deduplicacao pela CHAVE do motivo (codigo + faixa), nao pela frase. Duas
   * entregas paradas pela mesma faixa sem valor sao um problema, nao dois.
   */
  const motivos = new Map<string, CourierPayReason>();

  for (const resultado of resultados) {
    if (resultado.calculado) {
      cents = checkedAddCents([cents, resultado.cents]);
      calculadas += 1;
    } else {
      const { codigo, motivo, faixa } = resultado;
      motivos.set(`${codigo}:${faixa ?? ''}`, { codigo, motivo, faixa });
    }
  }

  const pendentes = resultados.length - calculadas;
  const lista = [...motivos.values()];

  if (pendentes === 0) {
    return { estado: 'completo', cents, calculadas, pendentes: 0, motivos: [] };
  }
  if (calculadas === 0) {
    return { estado: 'nada', calculadas: 0, pendentes, motivos: lista };
  }
  return {
    estado: 'parcial',
    centsCalculados: cents,
    calculadas,
    pendentes,
    motivos: lista,
  };
}

/**
 * TEM REGUA DE PAGAMENTO? Um booleano, e so.
 *
 * A tela de despacho precisa marcar quem ainda nao tem como ser pago, e para
 * isso nao precisa — nem deve — receber o valor por km, o percentual ou a
 * tabela de faixas de ninguem. Responde a pergunta sem vazar a configuracao.
 *
 * "Ter regua" nao e so ter o modelo escolhido: modelo escolhido com o valor em
 * branco tambem nao paga entrega nenhuma, e e exatamente o estado em que o
 * cadastro fica quando alguem sai do formulario no meio.
 */
export function courierPayConfigured(courier: CourierPayConfig): boolean {
  switch (courier.payModel) {
    case CourierPayModel.UNSET:
      return false;
    case CourierPayModel.FIXED_PER_DELIVERY:
      return courier.payFixedCents != null;
    case CourierPayModel.PER_KM:
      return courier.payPerKmCents != null;
    case CourierPayModel.PER_ZONE:
      return courier.payZoneCents.length > 0;
    case CourierPayModel.PERCENT_OF_FEE:
      return courier.payPercentBps != null;
  }
}

function formatDecimal(value: number, locale?: string): string {
  return locale
    ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)
    : String(value);
}
