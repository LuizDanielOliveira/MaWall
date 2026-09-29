import type {
  DeliveryRunCollectBlocker,
  DeliveryRunCollectBody,
  DeliveryRunCollectSummary,
  DeliveryRunDto,
  DeliveryRunResolutionMethod,
  PaymentMethod,
} from "../../lib/api";

/*
 * AS DECISOES DO CARTAO DE RECOLHER (Entregas V3 4.8a, 28/09/2026): o que o
 * botao oferece, a resolucao inline, a projecao do esperado, o corpo do POST,
 * o codigo e a fase da corrida e o rotulo da forma de pagamento. Sairam de
 * `run-collect.ts`, que viaja no fecho estatico de `/app/delivery`: aqui elas
 * chegam so com o cartao e com o inspetor (os dois por `import()`). O gate de
 * peso cobra este modulo fora do fecho da rota (`LAZY_ONLY_BY_SECTION`,
 * `run-collect-view-`), e `lib/central-ocorrencias.contract.test.mjs` cobra o
 * mesmo na fonte.
 */

/**
 * O rotulo da forma de pagamento pelo catalogo NUCLEAR de entregas
 * (`delivery.payment.*`), e nao pelo de Caixa: a parte `cash` do catalogo so
 * chega com a secao do caixa, e um rotulo dela aqui viraria chave crua.
 */
const PAYMENT_KEY: Partial<Record<PaymentMethod, string>> = {
  CASH: "delivery.payment.cash",
  CREDIT_MACHINE: "delivery.payment.credit",
  DEBIT_MACHINE: "delivery.payment.debit",
  PIX_EXTERNAL: "delivery.payment.pix",
  PIX_ONLINE: "delivery.payment.pix",
  VOUCHER: "delivery.payment.voucher",
};

export function paymentMethodText(
  t: (key: string) => string,
  method: PaymentMethod | string,
): string {
  const key = PAYMENT_KEY[method as PaymentMethod];
  return key ? t(key) : method;
}

/**
 * RECOLHER A CORRIDA — as decisoes, sem React e sem rede (26/09/2026).
 *
 * A DECISAO DE PRODUTO: no caminho normal o operador da central DESPACHA a
 * corrida e RECOLHE o entregador quando ele volta — um clique cada. Nao
 * confirma cada entrega no cliente, nao da baixa por parada, nao redigita
 * valores que o servidor ja sabe. O motoboy informa a execucao no portal
 * ("Entreguei" grava DELIVERED + deliveredAt; nunca settledAt) e o sistema
 * propaga. As excecoes (metodo desconhecido, diferenca de dinheiro, caixa
 * fechado, parada pendente, conflito de versao) sao tratadas INLINE no mesmo
 * cartao — e e este modulo que diz, para cada resumo e para cada resposta do
 * servidor, o que o cartao pode oferecer e o que ele tem de dizer.
 *
 * Tres regras nao negociaveis moram aqui:
 *
 *  1. NENHUM DINHEIRO E SOMADO NA TELA. `expectedCashCents` e a composicao
 *     (vendas em dinheiro + fundo de troco) vem do servidor no `collect` da
 *     corrida. A unica aritmetica daqui e a PROJECAO do que o operador acabou
 *     de escolher ao resolver um metodo desconhecido — e ela viaja no corpo
 *     como o valor MOSTRADO, para o servidor recusar se discordar
 *     (`DELIVERY_RUN_SUMMARY_CHANGED`).
 *  2. NULO E NULO. Sem resumo (servidor anterior a esta frente, corrida
 *     legada sem `collect`) nao ha botao com valor: ha um cartao que diz que o
 *     resumo nao esta disponivel. Zero e "sem dinheiro em especie"; `null` e
 *     "nao sei", e os dois tem botoes diferentes.
 *  3. UM GESTO, UMA CHAVE. A chave de idempotencia e da TENTATIVA do operador
 *     (o mesmo molde de `courier-link-attempt.js`): o duplo clique e a
 *     retentativa depois de um timeout carregam a MESMA chave, e o servidor
 *     grava UM recolhimento. A chave so troca quando o gesto FECHA — sucesso ou
 *     recusa definitiva (409/400 nomeados). Timeout e rede nao fecham nada;
 *     mas a releitura que volta com OUTRA base (versao ou resumo diferentes
 *     do que o gesto mostrou) fecha — `collectBaseChanged` — porque a mesma
 *     chave sobre outra base e o que o kernel recusa como fingerprint.
 */

/** O que o botao principal do cartao pode oferecer AGORA. */
export type CollectCta =
  /** Especie esperada conhecida e positiva: "Recolher R$ 100,00". */
  | { kind: "amount"; cents: number }
  /** Especie esperada conhecida e ZERO: "Recolher · sem dinheiro em especie". */
  | { kind: "noCash" }
  /**
   * Alguma parada com metodo DESCONHECIDO ("Resolver pagamento e recolher")
   * ou presa na rua por ocorrencia aberta ("Mercadoria voltou", 4.8).
   */
  | { kind: "resolve"; deliveryIds: string[] }
  /** Bloqueada por fato do servidor (parada na rua, codigo pendente, ja recolhida). */
  | { kind: "blocked"; blockers: DeliveryRunCollectBlocker[] }
  /** Sem resumo: o servidor desta arvore ainda nao manda `collect`. */
  | { kind: "unavailable" };

/**
 * Bloqueios que a resolucao inline NAO resolve: so o fato do servidor mudar
 * (a parada ser entregue, o codigo ser conferido/liberado) destrava. O metodo
 * desconhecido fica de fora porque e exatamente o que o operador resolve no
 * cartao — e a parada presa por ocorrencia (`INCIDENT_OPEN`, Entregas V3
 * 4.5/4.8) tambem: o proprio Recolher diz "Mercadoria voltou".
 */
const HARD_BLOCKERS = new Set<DeliveryRunCollectBlocker["code"]>([
  "STOP_PENDING",
  "CODE_PENDING",
  "ALREADY_COLLECTED",
]);

export function collectCta(
  summary: DeliveryRunCollectSummary | null | undefined,
): CollectCta {
  if (!summary) return { kind: "unavailable" };
  const hard = summary.blockers.filter((blocker) =>
    HARD_BLOCKERS.has(blocker.code),
  );
  if (hard.length > 0) return { kind: "blocked", blockers: hard };
  const goods = goodsPendingIds(summary);
  if (
    summary.expectedCashCents === null ||
    summary.unknown.length > 0 ||
    goods.length > 0
  ) {
    const ids = summary.unknown.map((entry) => entry.deliveryId);
    for (const blocker of summary.blockers) {
      if (
        blocker.code === "PAYMENT_UNKNOWN" &&
        blocker.deliveryId &&
        !ids.includes(blocker.deliveryId)
      )
        ids.push(blocker.deliveryId);
    }
    for (const id of goods) if (!ids.includes(id)) ids.push(id);
    return { kind: "resolve", deliveryIds: ids };
  }
  if (summary.expectedCashCents > 0)
    return { kind: "amount", cents: summary.expectedCashCents };
  return { kind: "noCash" };
}

/**
 * O que o operador escolheu para UMA parada: a forma de uma parada de metodo
 * desconhecido, ou "Mercadoria voltou" (`GOODS_RETURNED`, Entregas V3 4.8)
 * para a parada presa na rua por ocorrencia — que entao nao pede forma.
 */
export type StopResolution = {
  outcome?: "GOODS_RETURNED";
  paymentMethod?: DeliveryRunResolutionMethod;
  /** So em dinheiro: quanto o cliente entregou (centavos). */
  tenderedCents?: number;
};

/**
 * AS PARADAS PRESAS NA RUA POR OCORRENCIA (bloqueio `INCIDENT_OPEN`): as
 * linhas `incidentOpen` do servidor e, de um servidor que manda o bloqueio
 * sem a linha, o id do bloqueio — sem a linha nao ha como projetar, e a
 * projecao fica nula.
 */
export function goodsPendingIds(summary: DeliveryRunCollectSummary): string[] {
  const ids = (summary.incidentOpen ?? []).map((line) => line.deliveryId);
  for (const blocker of summary.blockers) {
    if (
      blocker.code === "INCIDENT_OPEN" &&
      blocker.deliveryId &&
      !ids.includes(blocker.deliveryId)
    )
      ids.push(blocker.deliveryId);
  }
  return ids;
}

const goodsReturned = (
  resolutions: Readonly<Record<string, StopResolution | undefined>>,
  deliveryId: string,
) => resolutions[deliveryId]?.outcome === "GOODS_RETURNED";

/**
 * Toda parada desconhecida tem forma escolhida? Em dinheiro, o valor entregue
 * precisa cobrir o restante — o mesmo piso do acerto por parada
 * (`DeliverySettlementModal`): mandar menos so empurraria a recusa para
 * depois do toque. E toda parada presa por ocorrencia esta marcada como
 * "Mercadoria voltou" (4.8): sem isso o servidor recusa (`STOPS_PENDING`) —
 * a comida pode estar mesmo na rua, e so o operador sabe.
 */
export function resolutionsReady(
  summary: DeliveryRunCollectSummary,
  resolutions: Readonly<Record<string, StopResolution | undefined>>,
): boolean {
  if (!goodsPendingIds(summary).every((id) => goodsReturned(resolutions, id)))
    return false;
  return summary.unknown.every((entry) => {
    if (goodsReturned(resolutions, entry.deliveryId)) return true;
    const chosen = resolutions[entry.deliveryId];
    if (!chosen?.paymentMethod) return false;
    if (chosen.paymentMethod !== "CASH") return true;
    return (
      typeof chosen.tenderedCents === "number" &&
      Number.isFinite(chosen.tenderedCents) &&
      chosen.tenderedCents >= entry.remainingCents
    );
  });
}

/**
 * A ESPECIE ESPERADA DEPOIS DAS RESOLUCOES: a soma que o servidor ja mandou
 * (vendas em dinheiro + fundo de troco + custodia, Entregas V3 4.4) mais o
 * RESTANTE de cada parada que o operador resolveu como dinheiro, MENOS o
 * dinheiro de cada parada que voltou com a mercadoria (4.8: a parada ainda
 * na rua soma o dela no resumo, e o servidor diz quanto em
 * `incidentOpen[].cashCents`). `null` enquanto faltar resolver alguma — um
 * numero aqui seria um palpite com cara de fato.
 *
 * Nao e a tela inventando dinheiro: e o mesmo numero que o servidor vai
 * calcular ao aplicar as mesmas resolucoes, mandado de volta no corpo como o
 * valor MOSTRADO, para ele recusar se discordar.
 */
export function projectedExpectedCashCents(
  summary: DeliveryRunCollectSummary,
  resolutions: Readonly<Record<string, StopResolution | undefined>>,
): number | null {
  const goods = goodsPendingIds(summary);
  if (summary.unknown.length === 0 && goods.length === 0)
    return summary.expectedCashCents;
  if (!resolutionsReady(summary, resolutions)) return null;
  const lines = summary.incidentOpen ?? [];
  // Bloqueio sem a linha (servidor anterior ao 4.8): nao ha o que tirar.
  if (goods.some((id) => !lines.some((line) => line.deliveryId === id)))
    return null;
  let cents =
    summary.cashSalesCents + summary.changeFundCents + (summary.custodyCents ?? 0);
  for (const line of lines) {
    if (goodsReturned(resolutions, line.deliveryId)) cents -= line.cashCents;
  }
  for (const entry of summary.unknown) {
    if (goodsReturned(resolutions, entry.deliveryId)) continue;
    if (resolutions[entry.deliveryId]?.paymentMethod === "CASH")
      cents += entry.remainingCents;
  }
  return cents;
}

/** O corpo do POST, montado do resumo MOSTRADO e do que o operador escolheu. */
export function buildCollectBody(input: {
  summary: DeliveryRunCollectSummary;
  resolutions: Readonly<Record<string, StopResolution | undefined>>;
  /** "Registrar diferenca": o valor contado e o motivo (obrigatorio). */
  difference: { receivedCashCents: number; note: string } | null;
}): DeliveryRunCollectBody {
  const { summary, resolutions, difference } = input;
  const body: DeliveryRunCollectBody = {
    summaryVersion: summary.summaryVersion,
    expectedCashCents: projectedExpectedCashCents(summary, resolutions),
  };
  const entries: NonNullable<DeliveryRunCollectBody["resolutions"]> = [];
  for (const entry of summary.unknown) {
    const chosen = resolutions[entry.deliveryId];
    if (goodsReturned(resolutions, entry.deliveryId) || !chosen?.paymentMethod)
      continue;
    entries.push(
      chosen.paymentMethod === "CASH"
        ? {
            deliveryId: entry.deliveryId,
            paymentMethod: chosen.paymentMethod,
            tenderedCents: chosen.tenderedCents,
          }
        : { deliveryId: entry.deliveryId, paymentMethod: chosen.paymentMethod },
    );
  }
  // "Mercadoria voltou" (4.8): o desfecho explicito, sem forma de pagamento.
  for (const id of goodsPendingIds(summary)) {
    if (goodsReturned(resolutions, id))
      entries.push({ deliveryId: id, outcome: "GOODS_RETURNED" });
  }
  if (entries.length > 0) body.resolutions = entries;
  if (difference) {
    body.receivedCashCents = difference.receivedCashCents;
    body.note = difference.note;
  }
  return body;
}

/**
 * O CODIGO CURTO DA CORRIDA para o cabecalho: os seis ultimos caracteres do
 * id persistido. A corrida legada nao tem codigo — ela e nomeada pelo par
 * entregador/saida, e o cartao diz "legado" em vez de fabricar um numero.
 */
export function runCodeOf(run: Pick<DeliveryRunDto, "id" | "legacy">): string | null {
  if (run.legacy) return null;
  const compact = run.id.replace(/[^A-Za-z0-9]/g, "");
  if (compact.length === 0) return null;
  return compact.slice(-6).toUpperCase();
}

/** A fase que o cartao mostra: a do servidor, com o acerto pendente por cima. */
export type RunPhaseLabel =
  | "onRoute"
  | "returning"
  | "atStore"
  | "pendingSettlement"
  | "closed";

export function runPhaseLabel(
  run: Pick<DeliveryRunDto, "phase" | "settlementPendingReason">,
): RunPhaseLabel {
  if (run.settlementPendingReason) return "pendingSettlement";
  if (run.phase === "CLOSED") return "closed";
  if (run.phase === "AT_STORE") return "atStore";
  if (run.phase === "RETURNING") return "returning";
  return "onRoute";
}
