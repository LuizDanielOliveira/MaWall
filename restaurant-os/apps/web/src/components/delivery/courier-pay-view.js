/**
 * O QUE A TELA IMPRIME NO LUGAR DE "A PAGAR" — e quando ela NAO imprime
 * dinheiro nenhum.
 *
 * O servidor NUNCA disse zero. Com o entregador sem regua de pagamento,
 * `courierPayTotal` devolve `{ estado: 'nada', ... }`, um estado que nem sequer
 * TEM campo de centavos. Quem transformou "nao sei" em "R$ 0,00" foram as
 * telas, no ultimo centimetro: elas liam `pay.cents` de um objeto em que essa
 * chave nao existia, recebiam `undefined`, e o formatador de moeda imprimia
 * zero. Na mesma linha da tabela, "R$ 0,00 diferenca" quer dizer "tudo bateu" e
 * "R$ 0,00 a pagar" queria dizer "ninguem sabe": dois zeros identicos com
 * sentidos opostos.
 *
 * Este modulo e a UNICA porta pela qual a tela olha para esse objeto. Ele
 * devolve `cents: null` quando nao ha numero a imprimir, e o componente que o
 * consome nao tem como chamar o formatador de moeda sem antes tratar esse
 * caso. Puro de proposito: sem React e sem rede, para `node --test` conseguir
 * provar cada decisao.
 *
 * DUAS ESCOLHAS QUE PARECEM DETALHE E NAO SAO:
 *
 *  1. FORMA DESCONHECIDA CAI EM `nada`. Se o servidor voltar a mandar o objeto
 *     velho (`{ cents, calculadas, pendentes }`, sem `estado`), esta funcao nao
 *     le os centavos: ela devolve `cents: null` e a tela mostra os motivos. O
 *     lado seguro de errar aqui e deixar de mostrar um numero, nunca mostrar um
 *     numero que ninguem conferiu.
 *  2. `parcial` VIRA `cents` COM `estado: 'parcial'`. O campo do servidor se
 *     chama `centsCalculados` para obrigar quem le a decidir o que fazer com a
 *     parte que falta; aqui o `estado` continua viajando junto do numero, e e
 *     ele que faz a tela marcar o valor como PARCIAL em vez de total fechado.
 */

/** Chave de catalogo por codigo de motivo. O painel monta a frase com `t()`. */
export const COURIER_PAY_REASON_KEYS = Object.freeze({
  PAY_MODEL_UNSET: "delivery.couriers.pay.reasons.PAY_MODEL_UNSET",
  MISSING_FIXED_AMOUNT: "delivery.couriers.pay.reasons.MISSING_FIXED_AMOUNT",
  MISSING_PER_KM_AMOUNT: "delivery.couriers.pay.reasons.MISSING_PER_KM_AMOUNT",
  MISSING_ZONE_AMOUNTS: "delivery.couriers.pay.reasons.MISSING_ZONE_AMOUNTS",
  MISSING_PERCENT: "delivery.couriers.pay.reasons.MISSING_PERCENT",
  DISTANCE_NOT_MEASURED: "delivery.couriers.pay.reasons.DISTANCE_NOT_MEASURED",
  BRANCH_ZONES_MISSING: "delivery.couriers.pay.reasons.BRANCH_ZONES_MISSING",
  ZONE_WITHOUT_AMOUNT: "delivery.couriers.pay.reasons.ZONE_WITHOUT_AMOUNT",
  DELIVERY_WITHOUT_FEE: "delivery.couriers.pay.reasons.DELIVERY_WITHOUT_FEE",
});

/*
 * OS MOTIVOS QUE O DONO CONSEGUE RESOLVER AGORA, na ficha do entregador. Os
 * outros tres (`DISTANCE_NOT_MEASURED`, `BRANCH_ZONES_MISSING` e
 * `DELIVERY_WITHOUT_FEE`) tambem param o calculo, mas a acao deles nao e a
 * ficha da pessoa — oferecer o mesmo botao levaria o dono a um formulario que
 * nao muda nada, e um botao que nao resolve e pior que nenhum.
 */
const CODIGOS_DA_FICHA = new Set([
  "PAY_MODEL_UNSET",
  "MISSING_FIXED_AMOUNT",
  "MISSING_PER_KM_AMOUNT",
  "MISSING_ZONE_AMOUNTS",
  "MISSING_PERCENT",
  "ZONE_WITHOUT_AMOUNT",
]);

/** A chave pt-BR/en-US deste motivo, ou `null` para codigo que o painel nao conhece. */
export function courierPayReasonKey(codigo) {
  return COURIER_PAY_REASON_KEYS[codigo] ?? null;
}

/** Ha motivo que se resolve na ficha do entregador? Entao o aviso ganha acao. */
export function courierPayFixable(motivos) {
  if (!Array.isArray(motivos)) return false;
  return motivos.some(
    (motivo) =>
      motivo != null &&
      typeof motivo === "object" &&
      CODIGOS_DA_FICHA.has(motivo.codigo),
  );
}

const inteiro = (valor) => (Number.isFinite(valor) ? valor : 0);

/**
 * O total do periodo como a TELA precisa dele: com `cents: null` sempre que
 * nao existe numero a imprimir.
 */
export function courierPayView(pay) {
  if (pay == null || typeof pay !== "object") return null;
  const motivos = Array.isArray(pay.motivos) ? pay.motivos : [];
  const calculadas = inteiro(pay.calculadas);
  const pendentes = inteiro(pay.pendentes);

  if (pay.estado === "completo" && typeof pay.cents === "number") {
    /*
     * O UNICO estado em que o numero e o total do periodo. Turno sem nenhuma
     * entrega cai aqui com zero — e esse zero e verdade: zero entrega vale
     * zero, e isso o sistema sabe.
     */
    return {
      estado: "completo",
      cents: pay.cents,
      calculadas,
      pendentes: 0,
      motivos: [],
    };
  }
  if (pay.estado === "parcial" && typeof pay.centsCalculados === "number") {
    return {
      estado: "parcial",
      cents: pay.centsCalculados,
      calculadas,
      pendentes,
      motivos,
    };
  }
  return { estado: "nada", cents: null, calculadas, pendentes, motivos };
}

/**
 * DA PARA PAGAR ESTA PESSOA? `true`, `false`, ou `null` quando ninguem disse.
 *
 * `payConfigured` vem do servidor em `/delivery/overview` e em
 * `/delivery/map-snapshot` (contrato C5) e e a resposta preferida. A lista crua
 * de `/delivery/couriers` NAO carrega esse booleano, mas carrega a
 * configuracao inteira — e e dela que o cartao da equipe precisa. Por isso a
 * regra abaixo ESPELHA `courierPayConfigured`
 * (services/api/src/delivery/courier-pay.ts): mesmos cinco casos, mesma
 * resposta. `apps/web/src/lib/dinheiro-do-entregador-nao-vira-zero.contract.test.mjs`
 * le o arquivo do servidor e reprova se as duas reguas divergirem.
 *
 * Sem `payModel` a resposta e `null`, e nao `false`: um cadastro cujo campo a
 * resposta nem trouxe nao e um cadastro sem regua, e marcar a pessoa como
 * pendente por ausencia de campo seria inventar dado que o servidor nao deu.
 */
export function courierPayReady(courier) {
  if (courier == null || typeof courier !== "object") return null;
  if (typeof courier.payConfigured === "boolean") return courier.payConfigured;
  switch (courier.payModel) {
    case "UNSET":
      return false;
    case "FIXED_PER_DELIVERY":
      return courier.payFixedCents != null;
    case "PER_KM":
      return courier.payPerKmCents != null;
    case "PER_ZONE":
      return (courier.payZoneCents?.length ?? 0) > 0;
    case "PERCENT_OF_FEE":
      return courier.payPercentBps != null;
    default:
      return null;
  }
}
