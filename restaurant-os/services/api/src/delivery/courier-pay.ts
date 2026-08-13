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
}>;

export type CourierPayResult =
  | Readonly<{ calculado: true; cents: number; base: string }>
  | Readonly<{ calculado: false; motivo: string }>;

const naoCalculado = (motivo: string): CourierPayResult => ({
  calculado: false,
  motivo,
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
        'Forma de pagamento não definida para este entregador.',
      );

    case CourierPayModel.FIXED_PER_DELIVERY: {
      const valor = courier.payFixedCents;
      if (valor == null) {
        return naoCalculado('Falta informar o valor fixo por entrega.');
      }
      return { calculado: true, cents: valor, base: 'fixo por entrega' };
    }

    case CourierPayModel.PER_KM: {
      const porKm = courier.payPerKmCents;
      if (porKm == null) {
        return naoCalculado('Falta informar o valor por quilômetro.');
      }
      const metros = delivery.totalTravelMeters ?? delivery.outboundMeters;
      if (metros == null) {
        return naoCalculado(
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
        return naoCalculado('Falta informar o valor de cada faixa.');
      }
      const metros = delivery.totalTravelMeters ?? delivery.outboundMeters;
      if (metros == null) {
        return naoCalculado(
          'A distância desta entrega ainda não foi medida — o valor sai quando a rota for registrada.',
        );
      }
      if (!branchConfig) {
        return naoCalculado(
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
          `A faixa ${indice + 1} não tem valor definido para este entregador.`,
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
        return naoCalculado('Falta informar o percentual da taxa.');
      }
      const taxa = delivery.deliveryFeeCents;
      if (taxa == null) {
        return naoCalculado(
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
 * Soma de um turno inteiro. Separa o que foi calculado do que não foi, em vez
 * de somar só o possível e apresentar um total que parece completo.
 *
 * Quem olha o acerto precisa ver as duas coisas juntas: "R$ 84,00 em 7
 * entregas, e 2 entregas sem valor porque falta X". Um total sozinho esconde
 * exatamente a parte que precisa de decisão humana.
 */
export function courierPayTotal(
  resultados: readonly CourierPayResult[],
): Readonly<{
  cents: number;
  calculadas: number;
  pendentes: number;
  motivos: readonly string[];
}> {
  let cents = 0;
  let calculadas = 0;
  const motivos = new Set<string>();

  for (const resultado of resultados) {
    if (resultado.calculado) {
      cents = checkedAddCents([cents, resultado.cents]);
      calculadas += 1;
    } else {
      motivos.add(resultado.motivo);
    }
  }

  return {
    cents,
    calculadas,
    pendentes: resultados.length - calculadas,
    motivos: [...motivos],
  };
}

function formatDecimal(value: number, locale?: string): string {
  return locale
    ? new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)
    : String(value);
}
