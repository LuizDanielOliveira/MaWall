import type { CourierPayModel, DeliveryStatus } from '@prisma/client';
import type { Regionalization } from '@restaurant-os/money-core';
import {
  courierPayForDelivery,
  courierPayTotal,
  type CourierPayConfig,
  type CourierPayReasonCode,
} from './courier-pay';
import type { DeliveryConfig } from './delivery-zones';

/**
 * A REMUNERACAO DO ENTREGADOR NO RECIBO DA CORRIDA — modulo PURO (Entregas V3
 * 6.2, P6/FIN07).
 *
 * UM SO DONO DA CONTA. Este arquivo nao calcula pagamento: ele chama
 * `courierPayForDelivery` e `courierPayTotal`, as MESMAS funcoes que o
 * relatorio da equipe (`DeliveryService.courierSummary`) e o portal do
 * motoboy usam, com a mesma entrada (ida cobrada, ou planejada; total rodado;
 * taxa). Duas contas divergiriam na primeira mudanca de regra.
 *
 * NUNCA SE ENCONTRA COM A CUSTODIA. O que o entregador ganha e o que ele devolve
 * a loja sao blocos IRMAOS na projecao: nenhum campo daqui soma, subtrai ou
 * compensa a diferenca da contagem. Uma falta de R$ 10 e um ganho de R$ 12
 * aparecem lado a lado, e nenhum numero "R$ 2" existe em lugar nenhum. Este
 * arquivo nao importa o modulo da custodia, e o da custodia nao importa este
 * (contrato em `delivery-run-receipt-projection.spec.ts`).
 *
 * "PAGO" NAO EXISTE. Nao ha livro de repasse ao entregador: `paid` e sempre
 * `NOT_TRACKED`, e nenhum estado daqui quer dizer "transferido".
 */

/**
 * - `ESTIMATED`: tudo calculado, mas a corrida ainda nao voltou — a volta pode
 *   mudar o km rodado.
 * - `CALCULATED`: tudo calculado, com a volta registrada. Independe do acerto
 *   do dinheiro (P6): corrida com acerto pendente tambem chega aqui.
 * - `PARTIAL`: parte das paradas sem valor (falta configuracao ou medida).
 * - `UNAVAILABLE`: nenhuma parada com valor (ex.: modelo `UNSET`).
 * - `NOT_APPLICABLE`: nenhuma parada entregue (todas canceladas).
 */
export type RemunerationState =
  'ESTIMATED' | 'CALCULATED' | 'PARTIAL' | 'UNAVAILABLE' | 'NOT_APPLICABLE';

/** Por que uma parada nao tem valor: o motivo do calculo, ou nao foi entregue. */
export type RemunerationStopReason = CourierPayReasonCode | 'NOT_DELIVERED';

export type RunRemuneration = {
  state: RemunerationState;
  /** O total, so quando TODA parada entregue tem valor. */
  cents: number | null;
  /** A parte calculada de um total `PARTIAL` — nunca apresentada como total. */
  calculatedCents: number | null;
  model: CourierPayModel;
  perStop: Array<{
    deliveryId: string;
    stopCode: string;
    cents: number | null;
    reasonCode: RemunerationStopReason | null;
  }>;
  reasons: Array<{ code: CourierPayReasonCode; zone: number | null }>;
  paid: 'NOT_TRACKED';
};

/** A parada como o calculo precisa dela: distancia, taxa e estado. Sem PII. */
export type RemunerationStopInput = {
  deliveryId: string;
  code: string;
  status: DeliveryStatus;
  totalTravelMeters: number | null;
  distanceMeters: number | null;
  plannedLegMeters: number | null;
  deliveryFeeCents: number | null;
  quotedFeeCents?: number | null;
};

export function remunerationOf(input: {
  stops: readonly RemunerationStopInput[];
  payConfig: CourierPayConfig;
  deliveryConfig: DeliveryConfig | null;
  regionalization?: Pick<Regionalization, 'locale' | 'currency'>;
  /** A corrida voltou (`returnedAt` da corrida). */
  returned: boolean;
}): RunRemuneration {
  const perStop: RunRemuneration['perStop'] = [];
  const results: ReturnType<typeof courierPayForDelivery>[] = [];
  for (const stop of input.stops) {
    if (stop.status !== 'DELIVERED') {
      perStop.push({
        deliveryId: stop.deliveryId,
        stopCode: stop.code,
        cents: null,
        reasonCode: 'NOT_DELIVERED',
      });
      continue;
    }
    const result = courierPayForDelivery(
      input.payConfig,
      {
        totalTravelMeters: stop.totalTravelMeters,
        // A mesma regra do relatorio e do portal: a ida cobrada quando existe,
        // a planejada quando nao.
        outboundMeters: stop.distanceMeters ?? stop.plannedLegMeters,
        deliveryFeeCents: stop.deliveryFeeCents,
        quotedFeeCents: stop.quotedFeeCents ?? null,
      },
      input.deliveryConfig,
      input.regionalization,
    );
    results.push(result);
    perStop.push({
      deliveryId: stop.deliveryId,
      stopCode: stop.code,
      cents: result.calculado ? result.cents : null,
      reasonCode: result.calculado ? null : result.codigo,
    });
  }
  const base = {
    model: input.payConfig.payModel,
    perStop,
    paid: 'NOT_TRACKED' as const,
  };
  if (results.length === 0) {
    return {
      ...base,
      state: 'NOT_APPLICABLE',
      cents: null,
      calculatedCents: null,
      reasons: [],
    };
  }
  const total = courierPayTotal(results);
  const reasons = total.motivos.map((motivo) => ({
    code: motivo.codigo,
    zone: motivo.faixa ?? null,
  }));
  switch (total.estado) {
    case 'nada':
      return {
        ...base,
        state: 'UNAVAILABLE',
        cents: null,
        calculatedCents: null,
        reasons,
      };
    case 'parcial':
      return {
        ...base,
        state: 'PARTIAL',
        cents: null,
        calculatedCents: total.centsCalculados,
        reasons,
      };
    case 'completo':
      return {
        ...base,
        state: input.returned ? 'CALCULATED' : 'ESTIMATED',
        cents: total.cents,
        calculatedCents: null,
        reasons,
      };
  }
}
