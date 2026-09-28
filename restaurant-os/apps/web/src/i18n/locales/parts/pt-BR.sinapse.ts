/*
 * Parte "sinapse" do catalogo pt-BR: o texto do cartao "A Sinapse sugere" da
 * doca (Entregas V3 8.2).
 *
 * So `SinapseDepartureCard` (e a projecao pura dele) le estes ramos, e o
 * cartao ja e um chunk proprio que a doca so monta quando o instantaneo diz
 * que a filial esta em ASSIST. Ate 28/09/2026 o texto viajava na parte
 * `delivery`, isto e, com toda abertura de `/app/delivery` — inclusive nas
 * filiais em OBSERVE, que nunca veem o cartao. Agora chega com o chunk
 * (`withLocalePart("sinapse")` em RoutesDeliveries.tsx), e o React so monta o
 * cartao quando os dois chegaram. As chaves nao mudaram: a fusao deep do
 * i18next poe o ramo de volta em `delivery.sinapse`.
 */
const ptBRSinapse = {
  delivery: {
    /*
     * A SINAPSE NA DOCA (26/09/2026): a sugestão de saída calculada no
     * servidor. Nenhuma frase aqui afirma o que a conta não trouxe: a fonte
     * da matriz e o que faltou aparecem sempre; qualidade desconhecida é
     * "sem dado", nunca "ok"; "Despachar esta corrida" só aparece quando o servidor diz que dá.
     */
    sinapse: {
      aria: "Sugestão de saída da Sinapse",
      eyebrow: "A Sinapse sugere",
      departNow_one: "Sair agora com {{courier}} · {{count}} pedido",
      departNow_other: "Sair agora com {{courier}} · {{count}} pedidos",
      departAt_one: "Sair às {{time}} com {{courier}} · {{count}} pedido",
      departAt_other: "Sair às {{time}} com {{courier}} · {{count}} pedidos",
      departWhenReady_one:
        "Sair com {{courier}} quando ficar pronto · {{count}} pedido",
      departWhenReady_other:
        "Sair com {{courier}} quando ficar pronto · {{count}} pedidos",
      noCourier: "Sem entregador disponível",
      courierFallback: "entregador",
      stopFallback: "pedido fora do instantâneo",
      customerFallback: "cliente não informado",
      waitingTitle: "aguardando:",
      waitingItem: "{{code}} · pronto ~{{time}}",
      waitingItemNoTime: "{{code}} · sem previsão de prontidão",
      // 8.2: previsão vencida não é "pronto ~HH:MM" — a comanda segue em preparo.
      waitingItemExpired: "{{code}} · previsão vencida, ainda em preparo",
      // 8.4: a carga contra o limite, com a unidade (soma das quantidades).
      capacityLine:
        "{{load}} de {{limit}} itens (aprox.) · {{stops}} de {{maxStops}} paradas",
      matrix: {
        provider: "matriz: roteirizador",
        estimate: "matriz: estimada",
        mixed: "matriz: mista",
      },
      withoutReadyAt_one: "{{count}} parada sem prontidão",
      withoutReadyAt_other: "{{count}} paradas sem prontidão",
      withoutPromise_one: "{{count}} parada sem promessa",
      withoutPromise_other: "{{count}} paradas sem promessa",
      missingArcs_one: "{{count}} trecho sem medida",
      missingArcs_other: "{{count}} trechos sem medida",
      noPlanData: "sem plano do servidor",
      planStatus: {
        FEASIBLE: "plano viável",
        PARTIAL: "plano parcial",
        INFEASIBLE: "plano inviável",
      },
      missing: "Sem dado: {{list}}",
      viewPlan: "Ver plano",
      planStop: "{{index}}. {{code}} · {{customer}}",
      planArrive: "chegada ~{{time}}",
      planArriveUnknown: "chegada sem previsão",
      planLate: "atraso previsto {{minutes}} min",
      planLateUnknown: "atraso sem previsão",
      planOnTime: "sem atraso previsto",
      // 8.5: o nível é RISCO na chegada, não confiança da previsão — "baixa
      // confiança" invertia o sentido de um risco baixo.
      quality: {
        low: "baixo",
        attention: "atenção",
        high: "alto",
        unknown: "sem dado",
      },
      qualityLabel: "risco na chegada: {{quality}}",
      // O limite é regra declarada pela loja, não medição.
      qualityLimit:
        "limite da loja: {{limit}} min depois de pronto · chegaria ~{{minutes}} min depois",
      qualityLimitNoTime:
        "limite da loja: {{limit}} min depois de pronto · sem previsão de chegada",
      // 8.7 (PD1): o gesto que aplica a corrida aprovada; sem ele, a fila.
      dispatchRun: "Despachar esta corrida",
      viewInQueue: "Ver na fila",
      dispatchLoadError: "Não deu para abrir a confirmação. Tente de novo.",
      notNow: "Agora não",
      reasonTitle: "Por que não agora?",
      reason: {
        KITCHEN_LATE: "cozinha atrasada",
        COURIER_BUSY: "entregador ocupado",
        CUSTOMER_TIME: "cliente pediu horário",
        OTHER: "outro",
      },
      closeReasons: "Fechar sem motivo",
      expired: "plano expirado, atualizando",
      loadError: "Não foi possível carregar a sugestão de saída.",
      retry: "tentar de novo",
      actionError: "Não foi possível registrar a decisão.",
      // R2-B6: os motivos como codigo, traduzidos aqui; a hora vem formatada
      // no fuso da filial e os ids viram codigo do pedido/nome do motoboy.
      reasonCode: {
        WAIT_READY: "aguardando {{code}} (pronto ~{{time}})",
        WAIT_COURIER: "{{courier}} livre às {{time}}",
        COURIER_RETURN_OVERDUE:
          "{{courier}} devia voltar às {{time}} e segue em rota",
        COURIER_AVAILABILITY_UNKNOWN: "{{courier}} sem hora para ficar livre",
        READY_UNKNOWN: "{{code}} sem previsão de prontidão",
        ARC_ESTIMATED_one: "{{count}} trecho estimado",
        ARC_ESTIMATED_other: "{{count}} trechos estimados",
        ARC_MISSING:
          "sem tempo de viagem {{from}} → {{code}}: horários dali em diante não são estimativa",
        store: "loja",
        PREFIX_LOCKED_one: "{{count}} parada já feita mantida",
        PREFIX_LOCKED_other: "{{count}} paradas já feitas mantidas",
        TIME_BUDGET: "cálculo parou no limite de tempo",
        NO_COURIER: "nenhum entregador disponível",
        DEPART_NOW_one: "{{count}} pedido pronto e {{courier}} na loja",
        DEPART_NOW_other: "{{count}} pedidos prontos e {{courier}} na loja",
        STOP_UNPLACED: {
          CAPACITY: "{{code}} fora do plano: não cabe na carga",
          MAX_STOPS: "{{code}} fora do plano: limite de paradas por corrida",
          CAPACITY_ITEMS:
            "{{code}} fora do plano: {{units}} itens (aprox.), e o maior entregador leva {{limit}}",
          MAX_STOPS_LIMIT:
            "{{code}} fora do plano: nenhuma corrida tem mais de {{maxStops}} paradas",
          NOT_READY: "{{code}} fora do plano: não fica pronto a tempo",
          MISSING_ARC: "{{code}} fora do plano: sem tempo de viagem",
          QUALITY_LIMIT:
            "{{code}} fora do plano: chegaria depois do limite da loja",
          QUALITY_LIMIT_MINUTES:
            "{{code}} fora do plano: chegaria depois do limite da loja ({{limitMinutes}} min depois de pronto)",
          LOAD_INCOMPATIBLE:
            "{{code}} fora do plano: carga incompatível com outra parada da corrida",
        },
        // 8.5: avisos (política WARN da filial); o plano não muda.
        QUALITY_LIMIT_WARN:
          "{{code}} chegaria ~{{minutes}} min depois de pronto; a loja definiu até {{limitMinutes}} min",
        LOAD_INCOMPATIBLE_WARN:
          "{{code}} e {{other}} na mesma corrida: carga incompatível ({{tags}})",
        // 8.7: a fila dele tem parada fora desta corrida; aplicar não é possível.
        QUEUE_OUTSIDE_RUN:
          "{{courier}} tem {{code}} atribuída fora desta corrida",
      },
      // 8.6: o roteirizador (tempos de carro) e o que faltou dele.
      matrixProfile: "perfil carro; para a moto é estimativa",
      matrixPending: "roteirizador buscando os tempos",
      missingMatrix: {
        unavailable: "roteirizador fora: tempos estimados em linha reta",
        quota_exhausted:
          "cota do roteirizador esgotada: tempos estimados em linha reta",
        circuit_open:
          "roteirizador em pausa depois de falhas: tempos estimados em linha reta",
      },
      missingQualityTarget:
        "regra de qualidade com a categoria ou o produto removido (ignorada)",
      missingStops: {
        truncated_one: "{{count}} parada acima do teto do cálculo",
        truncated_other: "{{count}} paradas acima do teto do cálculo",
        scheduled_one: "{{count}} agendada antes do preparo",
        scheduled_other: "{{count}} agendadas antes do preparo",
        partnerLogistics_one: "{{count}} com entregador do parceiro",
        partnerLogistics_other: "{{count}} com entregador do parceiro",
      },
    },
  },
} as const;

export default ptBRSinapse;
export type PtBRSinapseResource = typeof ptBRSinapse;
