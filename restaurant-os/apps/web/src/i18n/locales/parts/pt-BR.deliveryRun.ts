/*
 * Parte "deliveryRun" do catalogo pt-BR: o texto do REPLANEJAMENTO DA CORRIDA
 * na Central de Entregas (Entregas V3, 5.6, 28/09/2026).
 *
 *  - `review.*` e `plan.*`: o chip "Rota a revisar", o "Revisar a corrida" e a
 *    linha "Rota publicada · recebida no celular · ciencia" do cartao de
 *    corrida e do inspetor;
 *  - `panel.*`: o painel da previa e da publicacao (`RunReplanPanel`).
 *
 * Chega com os chunks que a desenham — o cartao de corrida e o inspetor
 * (`withLocalePart` em RoutesDeliveries.tsx) —, nunca na abertura da rota:
 * `/app/delivery` encosta no teto de script da rota
 * (check-web-bundle-budget.mjs).
 *
 * A HONESTIDADE DA COPIA: publicar a rota nao muda preco nem repasse, e nao
 * atualiza o Maps/Waze do motoboy — o painel e o cartao dizem as duas coisas
 * antes e depois do toque. "Recebida no celular" e o carimbo que o portal
 * manda (5.7); sem ele, a tela diz que ainda nao chegou.
 */
const ptBRDeliveryRun = {
  deliveryRun: {
    review: {
      chip: "Rota a revisar",
      cta: "Revisar a corrida",
      divergence: {
        STOP_REMOVED: "Uma parada saiu da corrida",
        ORDER_DIFFERS: "A ordem da rua mudou",
        ADDRESS_CHANGED: "Um endereço mudou depois da saída",
        LEG_ORIGIN_UNKNOWN: "Uma perna perdeu a origem",
        RETURN_ORIGIN_CHANGED: "A volta mudou de ponto de partida",
      },
    },
    plan: {
      published: "Rota publicada {{time}}",
      received: "recebida no celular {{time}}",
      notReceived: "ainda não recebida no celular",
      acknowledged: "ciência {{time}}",
      ackPending: "ciência pendente",
      mapsNote: "O Maps/Waze do motoboy não é atualizado automaticamente.",
    },
    panel: {
      title: "Revisar a corrida",
      aria: "Revisão da corrida de {{courier}}",
      loading: "Montando a prévia…",
      error: "Não foi possível montar a prévia.",
      retry: "Tentar de novo",
      reason: {
        STOP_CANCELLED: "Parada cancelada",
        ADDRESS_CORRECTED: "Endereço corrigido",
        FAILED_ATTEMPT: "Tentativa sem entrega",
        GOODS_RETURN: "Mercadoria voltando",
        ORDER_DIFFERS: "Ordem da rua diferente",
        OPERATOR: "Revisão pedida pela loja",
      },
      startStore: "Parte da loja · {{time}}",
      startStop: "Parte de {{code}} · {{time}}",
      startPoint: "Parte do GPS do entregador · {{time}}",
      uncertain: "Posição incerta: a moto não anda no mapa até o próximo fato.",
      sequenceTitle: "Próximas paradas",
      eta: "chega ~{{time}}",
      etaUnknown: "sem previsão",
      late_one: "atrasa {{count}} min",
      late_other: "atrasa {{count}} min",
      removedTitle: "Saem da rota",
      removedCancelled: "{{code}} foi cancelada — não vá até lá.",
      removedUnassigned: "{{code}} saiu desta corrida.",
      returnGoods: "Traga o pedido de volta.",
      noStops: "Nenhuma parada fica: só a volta à loja.",
      returnEta: "Volta à loja ~{{time}}",
      returnUnknown: "Volta à loja sem previsão",
      money: "Preço e repasse não mudam.",
      limitation: {
        ROUTER_UNAVAILABLE:
          "Sem roteador agora: a revisão aplica só a ordem; o mapa não desenha rua; entregas continuam registráveis.",
        STRAIGHT_LINE_ESTIMATE: "Tempos estimados em linha reta.",
        GPS_UNAVAILABLE: "Sem GPS recente: a rota parte do último fato.",
        STORE_LOCATION_MISSING:
          "A loja está sem localização: a volta fica sem previsão.",
      },
      validUntil: "Prévia válida até {{time}}",
      apply: "Publicar a rota",
      applying: "Publicando…",
      cancel: "Cancelar",
      stale: "A corrida mudou desde a prévia:",
      staleAgain: "Montamos uma prévia nova. Confira e publique de novo.",
      conflict:
        "Outro plano foi publicado para esta corrida. Montamos uma prévia a partir dele.",
      expired: "A prévia venceu. Montamos outra.",
      notActive: "Esta corrida não está mais na rua: não há o que revisar.",
      legacy: "Corrida antiga: não dá para revisar por aqui.",
      uncertainApply:
        "Não deu para confirmar se a rota foi publicada. Confirme de novo: ela não é publicada duas vezes.",
      confirmAgain: "Confirmar publicação",
      refused: "Não foi possível publicar a rota.",
      applied: "Rota publicada às {{time}}.",
    },
  },
} as const;

export default ptBRDeliveryRun;
export type PtBRDeliveryRunResource = typeof ptBRDeliveryRun;
