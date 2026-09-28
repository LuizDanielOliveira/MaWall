/*
 * Parte "deliveryOnDemand" do catalogo pt-BR: o texto dos dois paineis da
 * Central de Entregas que so existem SOB DEMANDA (Entregas V3, 5.6,
 * 28/09/2026).
 *
 *  - `delivery.simulation.*` (o resto dele): o painel do ensaio de rota,
 *    "daqui ate onde?" (`RouteSimulationPanel`), que so abre depois que o
 *    operador escolhe um endereco na busca da Ilha.
 *  - `delivery.dispatchPresence.*`: a recusa do despacho pela corrida
 *    anterior (`DispatchPresenceConfirm`) — "<Nome> ja voltou para a loja?" e
 *    o "ainda na rua" —, que so existe depois de um 409 do despacho.
 *
 * Os dois sao chunks proprios, e o texto chega com eles
 * (`withLocalePart("deliveryOnDemand")` nas duas fronteiras de
 * RoutesDeliveries.tsx). A rota `/app/delivery` esta a centesimos do teto de
 * 400 KiB de script (check-web-bundle-budget.mjs) e nao paga, na abertura,
 * frase de painel que so abre com um gesto ou uma recusa. UMA parte para os
 * dois, e nao uma para cada: cada parte custa um carregador no chunk de
 * entrada, que TODA rota do painel baixa; o preco e cada painel trazer ~0,3
 * KiB de texto do outro, e so quando abre.
 *
 * FICAM na parte `delivery`:
 *  - de `simulation`, as quatro chaves que a ROTA le: `measuring` e `error`
 *    (a Ilha, enquanto busca) e `courierPay`/`courierPick` (a linha do
 *    repasse, `RouteSimulationPay`, que e estatica);
 *  - as duas frases de `operatorErrors.codes` do despacho (o toast), onde o
 *    5.1 as pos: sao a reserva quando o chunk da recusa nao chega, e a pt-BR e
 *    a MESMA frase do servidor.
 * A fusao deep do i18next junta as metades na mesma arvore, como na parte
 * `ifoodDriver`.
 *
 * A HONESTIDADE DA COPIA da recusa: confirmar registra SO que a pessoa esta
 * na loja. O servidor grava a presenca na corrida anterior e nada de
 * dinheiro; o acerto daquela corrida continua no Recolher, e a tela diz isso
 * antes do toque.
 */
const ptBRDeliveryOnDemand = {
  delivery: {
    simulation: {
      badge: "Ensaio",
      title: "Daqui até onde?",
      closeAria: "Fechar o ensaio",
      from: "Da loja",
      to: "Até",
      measuredByStreet: "Medido pelas ruas",
      measuredStraight: "Medido em linha reta",
      notMeasured: "Não medido",
      eta: "Tempo de viagem",
      minutes: "{{count}} min",
      fee: "Taxa do cliente",
      radius: "Raio de {{max}} km",
      noEta:
        "Sem tempo honesto para prometer: a rota não foi medida pelas ruas.",
      noTrace: "Sem o traço da rua, o mapa marca só o destino.",
      noFee: "Sem medição não há taxa a cotar.",
      again: "Tentar de novo",
      createsNothing:
        "Isto é só um ensaio: nada foi criado, nada foi cobrado, ninguém foi despachado.",
    },
    dispatchPresence: {
      /** Quando a entrega nao traz o nome: sempre no inicio da frase. */
      someone: "O entregador",
      question: "{{name}} já voltou para a loja?",
      note: "Confirmar registra só que a pessoa está aqui na loja, e nenhum dinheiro é recebido. O acerto da corrida anterior continua no Recolher.",
      confirm: "Confirmar presença e despachar",
      notNow: "Agora não",
      runActive_one:
        "{{name}} ainda está na rua com {{count}} parada aberta. Conclua ou cancele essa parada antes de despachar de novo.",
      runActive_other:
        "{{name}} ainda está na rua com {{count}} paradas abertas. Conclua ou cancele essas paradas antes de despachar de novo.",
      gotIt: "Entendi",
    },
  },
} as const;

export default ptBRDeliveryOnDemand;
export type PtBRDeliveryOnDemandResource = typeof ptBRDeliveryOnDemand;
