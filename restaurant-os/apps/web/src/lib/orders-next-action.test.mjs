import assert from "node:assert/strict";
import test from "node:test";
import { PASS_RELEASE_CASES } from "./fixtures/pass-release-cases.mjs";
import {
  catalogValue,
  loadCatalogCore,
  loadCatalogWithParts,
} from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A TABELA UNICA DO PROXIMO PASSO, avaliada contra EXPECTATIVAS LITERAIS.
 *
 * Origem: homologacao do iFood, 11/09/2026. O pedido 6374 (iFood, entrega
 * propria) levou "Entregue ao salao" no passe, virou DELIVERED e o despacho
 * sumiu — o parceiro nunca recebeu DISPATCH_ORDER. A causa nao foi um botao:
 * foram DUAS leituras diferentes de "o que falta neste pedido", uma por tela.
 *
 * COMO ESTE ARQUIVO AFIRMA, E POR QUE MUDOU: P1 comparava
 * `orderNextAction(...).concludes` com `passReleaseConcludes(passReleaseOf(...))`
 * — que e LITERALMENTE a linha que o modulo executa. O teste media o modulo
 * contra si mesmo: qualquer regra que ele passasse a aplicar (ou deixasse de
 * aplicar) continuaria verde, porque os dois lados da igualdade mudariam
 * juntos. Agora a expectativa e uma TABELA ESCRITA A MAO, importada de
 * `fixtures/pass-release-cases.mjs` (a mesma que o passe usa), e cada caso diz
 * o valor esperado em literal.
 *
 *  P1-P6 — as regras do dono (quem conclui, quem avisa, onde cada pedido mora);
 *  R1-R8 — as regressoes SILENCIOSAS, as que nao aparecem na tela quando voltam.
 */
registerTsxHooks();

const {
  atLeastTone,
  delaySpeechOf,
  delayToneOf,
  orderConsumerCancellationOf,
  orderGroup,
  orderNextAction,
  orderRowState,
  ticketNextAction,
} = await import(
  "../components/orders/orders-next-action.ts"
);

/** Pedido cru, no formato que a LISTA entrega. */
function pedido(over = {}) {
  return {
    id: "o-1",
    origin: "INTERNAL",
    channel: "DINE_IN",
    status: "READY",
    delivery: null,
    channelLink: null,
    ...over,
  };
}

/** Os cinco estados do cancelamento de canal que a lista anota. */
const CANCELAMENTOS = [
  "REQUESTED",
  "CANCELLED_BY_PARTNER",
  "REFUSED_BY_PARTNER",
  "UNCONFIRMED_BY_PARTNER",
  "NOT_DELIVERED_TO_PARTNER",
];

/** Entrada do modulo a partir de um caso da tabela do passe. */
function entradaDoCaso(caso, over = {}) {
  return {
    order: pedido({
      origin: caso.origin,
      channel: caso.channel,
      status: "READY",
      delivery: caso.deliveryStatus ? { status: caso.deliveryStatus } : null,
    }),
    deliveredBy: caso.deliveredBy,
    ...over,
  };
}

/*
 * O PROXIMO PASSO DE CADA PEDIDO PRONTO, ESCRITO A MAO.
 *
 * A chave e o `nome` da tabela do passe; o valor e o que a LINHA tem de dizer.
 * `concludes` NAO e copiado da tabela do passe por codigo: esta escrito aqui de
 * novo, de proposito, para que uma mudanca silenciosa na politica do passe
 * quebre este arquivo em vez de passar despercebida nas duas pontas.
 */
const PROXIMO_PASSO_DO_PRONTO = {
  "iFood entrega propria (o pedido 6374)": {
    kind: "awaitUnknown",
    labelKey: "orders.nextAction.ready",
    tone: "neutral",
    concludes: false,
  },
  "iFood entrega propria declarada": {
    kind: "awaitDispatch",
    labelKey: "orders.nextAction.awaitDispatch",
    tone: "warning",
    concludes: false,
  },
  /*
   * A LINHA DIZ O ESTADO, e o mockup aprovado e quem manda: `nextStep` dele
   * devolve "Aguardando entregador" neste caso, e reserva "Avisar o iFood"
   * para a retirada. O BOTAO do aviso continua existindo onde a regra manda —
   * no cartao do passe e na barra do detalhe —, e quem cobra isso e
   * `channel-ready-signal-contract`.
   */
  "iFood com entrega do iFood": {
    kind: "awaitCourier",
    labelKey: "orders.nextAction.awaitCourier",
    tone: "info",
    concludes: false,
  },
  "iFood retirada": {
    kind: "notifyPartner",
    labelKey: "orders.nextAction.notifyPartner",
    tone: "brand",
    concludes: false,
  },
  "iFood consumo no local": {
    kind: "notifyPartner",
    labelKey: "orders.nextAction.notifyPartner",
    tone: "brand",
    concludes: false,
  },
  // D6 (Onda 2): "Falta despachar", o texto curto do prototipo `lj-despacho`.
  "loja publica entrega com corrida pendente": {
    kind: "awaitDispatch",
    labelKey: "orders.queueRow.awaitDispatch",
    tone: "warning",
    concludes: false,
  },
  // A corrida em rota tira o pedido de "Pronto para sair": ele mora em "Em
  // rota", e por isso nao tem proximo passo de pronto para afirmar.
  "loja publica entrega com corrida em rota": null,
  "loja publica entrega sem corrida": {
    kind: "handToCustomer",
    labelKey: "orders.nextAction.handedOff",
    tone: "success",
    concludes: true,
  },
  "loja publica entrega com corrida CANCELADA": {
    kind: "handToCustomer",
    labelKey: "orders.nextAction.handedOff",
    tone: "success",
    concludes: true,
  },
  "loja publica retirada": {
    kind: "pickedUp",
    labelKey: "orders.nextAction.pickedUp",
    tone: "success",
    concludes: true,
  },
  "mesa do salao": {
    kind: "serveTable",
    labelKey: "orders.nextAction.serveTable",
    tone: "success",
    concludes: true,
  },
  "balcao": {
    kind: "handToCustomer",
    labelKey: "orders.nextAction.handedOff",
    tone: "success",
    concludes: true,
  },
  "entrega interna (fora da regra do dono)": {
    kind: "handToCustomer",
    labelKey: "orders.nextAction.handedOff",
    tone: "success",
    concludes: true,
  },
  // Sem pedido na resposta o modulo nao e chamado: a linha nem existe. O caso
  // vale para o passe (que recebe ticket sem pedido) e esta na tabela por
  // causa dele.
  "ticket sem pedido na resposta": null,
};

test("P1: cada pedido PRONTO tem um proximo passo escrito a mao, e e esse", () => {
  let afirmados = 0;
  for (const { nome, input } of PASS_RELEASE_CASES) {
    const esperado = PROXIMO_PASSO_DO_PRONTO[nome];
    assert.ok(
      nome in PROXIMO_PASSO_DO_PRONTO,
      `caso novo na tabela do passe sem expectativa escrita: ${nome}`,
    );
    if (esperado === null) continue;
    afirmados += 1;
    const entrada = entradaDoCaso(input);
    assert.equal(orderGroup(entrada), "prontos", nome);
    const acao = orderNextAction(entrada);
    assert.equal(acao.kind, esperado.kind, `${nome}: kind`);
    assert.equal(acao.labelKey, esperado.labelKey, `${nome}: rotulo`);
    assert.equal(acao.tone, esperado.tone, `${nome}: tom`);
    assert.equal(acao.concludes, esperado.concludes, `${nome}: conclui`);
  }
  assert.equal(afirmados, 12, "a cobertura dos casos do passe encolheu");
});

test("P2: iFood e entrega da loja com corrida NUNCA sao concluidos pela tela", () => {
  const nuncaConclui = [
    { origin: "IFOOD", channel: "DELIVERY" },
    { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" },
    { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" },
    { origin: "IFOOD", channel: "TAKEAWAY" },
    { origin: "IFOOD", channel: "DINE_IN" },
    { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "PENDING" },
    { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "ASSIGNED" },
  ];
  for (const caso of nuncaConclui) {
    assert.equal(
      orderNextAction(entradaDoCaso(caso)).concludes,
      false,
      JSON.stringify(caso),
    );
  }
});

test("P3: 'Avisar o iFood' so onde ele e o comando, e so antes do aviso", () => {
  const avisa = (caso, over) =>
    orderNextAction(entradaDoCaso(caso, over)).kind === "notifyPartner";

  assert.equal(avisa({ origin: "IFOOD", channel: "TAKEAWAY" }), true);
  assert.equal(avisa({ origin: "IFOOD", channel: "DINE_IN" }), true);
  /*
   * ENTREGA COLETADA PELO iFOOD: a LINHA diz o estado, nao o verbo.
   *
   * O mockup aprovado — a lei visual — escreve "Aguardando entregador" aqui e
   * reserva "Avisar o iFood" para a retirada; no detalhe deste caso ele nao
   * desenha botao nenhum, so a nota da coleta. E a mesma forma de
   * `awaitDispatch`: a linha le o estado, a barra do detalhe oferece o
   * comando. O BOTAO continua existindo onde a regra compartilhada manda, e
   * quem cobra isso e `channel-ready-signal-contract`.
   */
  assert.equal(
    avisa({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }),
    false,
  );
  assert.equal(
    orderNextAction(
      entradaDoCaso({
        origin: "IFOOD",
        channel: "DELIVERY",
        deliveredBy: "IFOOD",
      }),
    ).kind,
    "awaitCourier",
  );

  // Frota PROPRIA nao ganha o aviso: la o comando e o despacho. Era esse o
  // clique errado do pedido 9547.
  assert.equal(
    avisa({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }),
    false,
  );
  // Sem o campo na resposta, ausencia de dado nao vira afirmacao nenhuma.
  assert.equal(avisa({ origin: "IFOOD", channel: "DELIVERY" }), false);

  // Nunca na casa nem na loja online: nao ha parceiro para avisar.
  for (const caso of [
    { origin: "INTERNAL", channel: "TAKEAWAY" },
    { origin: "INTERNAL", channel: "DINE_IN" },
    { origin: "PUBLIC_LINK", channel: "TAKEAWAY" },
    { origin: "PUBLIC_LINK", channel: "DELIVERY" },
  ]) {
    assert.equal(avisa(caso), false, JSON.stringify(caso));
  }
});

test("P4: quem conclui e o passe — mesa, balcao, retirada e entrega sem corrida", () => {
  const conclui = (caso) => orderNextAction(entradaDoCaso(caso)).concludes;
  assert.equal(conclui({ origin: "INTERNAL", channel: "DINE_IN" }), true);
  assert.equal(conclui({ origin: "INTERNAL", channel: "COUNTER" }), true);
  assert.equal(conclui({ origin: "INTERNAL", channel: "TAKEAWAY" }), true);
  assert.equal(conclui({ origin: "PUBLIC_LINK", channel: "TAKEAWAY" }), true);
  assert.equal(conclui({ origin: "PUBLIC_LINK", channel: "DELIVERY" }), true);
  // E a mesa diz "Servir na mesa", nao "Entregue ao cliente".
  assert.equal(
    orderNextAction(entradaDoCaso({ origin: "INTERNAL", channel: "DINE_IN" }))
      .kind,
    "serveTable",
  );
});

test("P5: cada pedido mora num grupo so, e o mais urgente vence", () => {
  /*
   * O BUG DO SPREAD, que fazia este teste medir outra coisa: era
   * `{ order: pedido(over.order ?? {}), ...over }`, e `...over` REESCREVIA
   * `order` com o objeto parcial cru (`{ status: "DELIVERED" }`, sem origem,
   * sem canal, sem vinculo). O modulo recebia um pedido que nao existe, e as
   * afirmacoes que dependem de origem/canal nunca foram exercidas.
   */
  const grupo = ({ order = {}, ...resto }) =>
    orderGroup({ order: pedido(order), ...resto });

  // Disputa vence ate o pedido ja entregue (AFTER_DELIVERY mira o concluido).
  assert.equal(
    grupo({ order: { status: "DELIVERED" }, disputeOpen: true }),
    "decidir",
  );
  assert.equal(grupo({ order: { status: "DRAFT" } }), "decidir");
  assert.equal(grupo({ order: { status: "PARTIALLY_READY" } }), "producao");
  assert.equal(grupo({ order: { status: "IN_PREPARATION" } }), "producao");
  assert.equal(grupo({ order: { status: "SENT" } }), "producao");
  assert.equal(
    grupo({
      order: { status: "SENT" },
      scheduledAheadAt: "2026-09-11T23:40:00.000Z",
    }),
    "agendados",
  );
  // Agendado que a cozinha JA produziu esta pronto de verdade: mante-lo
  // esmaecido em "Agendados" esconderia comida pronta no balcao.
  assert.equal(
    grupo({
      order: { status: "READY" },
      scheduledAheadAt: "2026-09-11T23:40:00.000Z",
    }),
    "prontos",
  );
  assert.equal(
    grupo({ order: { status: "READY", delivery: { status: "DISPATCHED" } } }),
    "rota",
  );
  assert.equal(grupo({ order: { status: "READY" } }), "prontos");
  assert.equal(grupo({ order: { status: "CANCELLED" } }), "concluidos");
  assert.equal(grupo({ order: { status: "DELIVERED" } }), "concluidos");

  // Com o spread quebrado a linha abaixo passava por acidente (o pedido cru
  // nao tinha origem): agora ela mede o que diz medir.
  assert.equal(
    grupo({
      order: { origin: "IFOOD", channel: "DELIVERY", status: "DELIVERED" },
      deliveredBy: "MERCHANT",
    }),
    "prontos",
  );
});

test("P6: a borda da linha, estado por estado, em literais", () => {
  /*
   * `orderRowState` pinta a borda ESQUERDA da linha — a unica cor que o
   * operador le de longe, e a que diz "novo / em preparo / pronto / atrasado".
   * Ela tinha UMA assercao fraca (o valor pertence ao vocabulario), que
   * continuaria verde com a tabela inteira devolvendo "plain".
   */
  const borda = ({ order = {}, ...resto }) =>
    orderRowState({ order: pedido(order), ...resto });

  assert.equal(borda({ order: { status: "DRAFT" } }), "new");
  assert.equal(borda({ order: { status: "SENT" } }), "new");
  assert.equal(borda({ order: { status: "IN_PREPARATION" } }), "prep");
  assert.equal(borda({ order: { status: "PARTIALLY_READY" } }), "prep");
  assert.equal(borda({ order: { status: "READY" } }), "ready");
  assert.equal(borda({ order: { status: "DELIVERED" } }), "done");
  assert.equal(borda({ order: { status: "CANCELLED" } }), "done");
  // Em rota nao e nem pronto nem concluido: sem cor de estado.
  assert.equal(
    borda({ order: { status: "READY", delivery: { status: "DISPATCHED" } } }),
    "plain",
  );
  assert.equal(
    borda({
      order: { status: "SENT" },
      scheduledAheadAt: "2026-09-11T23:40:00.000Z",
    }),
    "plain",
  );
  // ATRASO pinta quando a linha DIZ "Atrasado" -- e NAO pinta o que ja
  // terminou: borda vermelha num pedido entregue e alarme falso.
  assert.equal(borda({ order: { status: "IN_PREPARATION" }, late: true }), "late");
  assert.equal(borda({ order: { status: "READY" }, late: true }), "late");
  assert.equal(borda({ order: { status: "DELIVERED" }, late: true }), "done");
  assert.equal(borda({ order: { status: "CANCELLED" }, late: true }), "done");
  // A COR SEGUE O PEDIDO ATRASADO (D1 do coordenador, Onda 3): mesmo onde a
  // linha diz outra coisa ("pronto ha", "saiu ha", "Sem corrida", "Falta
  // despachar", a disputa), a borda e de atrasado -- o chip "Atrasados N" e
  // o filtro contam pela mesma regra.
  const PRONTO_HA = "2026-09-11T20:00:00.000Z";
  const ATRASADOS = [
    ["pronto ha", { order: { status: "READY" }, readyAt: PRONTO_HA }],
    ["em rota", { order: { status: "READY", delivery: { status: "DISPATCHED" } } }],
    ["sem corrida", { order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "IN_PREPARATION" } }],
    ["falta despachar", { order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "READY", delivery: { status: "PENDING" } } }],
    ["disputa", { order: { status: "IN_PREPARATION" }, disputeOpen: true }],
    ["cancelamento do cliente", { order: { status: "IN_PREPARATION" }, consumerCancellation: { pending: true, expiresAt: null } }],
  ];
  for (const [caso, entrada] of ATRASADOS) {
    assert.equal(borda({ ...entrada, late: true }), "late", caso);
  }
  // Disputa sem atraso: decisao agora, e a borda acompanha.
  assert.equal(borda({ order: { status: "READY" }, disputeOpen: true }), "new");
});

test("R1 (o 6374): iFood entregue AQUI sem despacho fica em 'Pronto para sair'", () => {
  // O passe antigo gravou DELIVERED sem despacho nenhum. Se o grupo acreditasse
  // no DELIVERED local, o pedido sumiria para o grupo recolhido enquanto a
  // barra de acao ainda pede "Saiu para entrega": grupo e acao se contradizendo
  // sobre o mesmo pedido, e o parceiro sem receber DISPATCH_ORDER.
  const entrada = {
    order: pedido({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "DELIVERED",
      channelLink: { externalStatus: "CONFIRMED" },
    }),
    deliveredBy: "MERCHANT",
  };
  assert.equal(orderGroup(entrada), "prontos");
  assert.equal(orderNextAction(entrada).kind, "awaitDispatch");
  assert.equal(orderNextAction(entrada).concludes, false);

  // Despacho nao conclui a entrega: o codigo do cliente ainda precisa chegar.
  for (const externalStatus of ["DSP", "DISPATCHED"]) {
    const dispatched = {
      ...entrada,
      order: pedido({
        origin: "IFOOD", channel: "DELIVERY", status: "DELIVERED",
        channelLink: { externalStatus },
      }),
    };
    assert.equal(orderGroup(dispatched), "rota", externalStatus);
    assert.equal(orderNextAction(dispatched).kind, "enRoute", externalStatus);
    assert.equal(orderNextAction(dispatched).concludes, false, externalStatus);
  }
  for (const externalStatus of ["CON", "CONCLUDED", "CAN", "CANCELLED"]) {
    assert.equal(
      orderGroup({
        ...entrada,
        order: pedido({
          origin: "IFOOD",
          channel: "DELIVERY",
          status: "DELIVERED",
          channelLink: { externalStatus },
        }),
      }),
      "concluidos",
      externalStatus,
    );
  }
});

test("R2: sem `deliveredBy` na lista, a linha NAO manda despachar", () => {
  /*
   * O campo nao viaja em /orders — so na comanda do KDS e na logistica por
   * pedido. `passReleaseOf` trata ausente como frota propria (certo no KDS,
   * onde o campo chega); repetir isso aqui chamaria TODO pedido de entrega do
   * iFood de "Aguardando despacho" e convidaria a despachar o que o proprio
   * iFood coleta.
   */
  const semCampo = orderNextAction(
    entradaDoCaso({ origin: "IFOOD", channel: "DELIVERY" }),
  );
  assert.equal(semCampo.kind, "awaitUnknown");
  assert.equal(semCampo.tone, "neutral");
  assert.equal(semCampo.labelKey, "orders.nextAction.ready");
  assert.notEqual(
    semCampo.kind,
    "awaitDispatch",
    "ausencia de dado virou afirmacao: a linha esta mandando despachar no escuro",
  );
  assert.equal(semCampo.concludes, false);

  // Declarado, ele volta a dizer o verbo certo — nos dois sentidos.
  assert.equal(
    orderNextAction(
      entradaDoCaso({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }),
    ).kind,
    "awaitDispatch",
  );
  // Coletado pelo iFood: a linha nomeia QUEM esta esperando, como no mockup —
  // e diz a mesma coisa antes e depois de o parceiro ser avisado, porque o
  // estado do pedido e o mesmo.
  assert.equal(
    orderNextAction(
      entradaDoCaso({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }),
    ).kind,
    "awaitCourier",
  );
  assert.equal(
    orderNextAction(
      entradaDoCaso(
        { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" },
        {
          order: pedido({
            origin: "IFOOD",
            channel: "DELIVERY",
            status: "READY",
            channelLink: { externalStatus: "RTP" },
          }),
        },
      ),
    ).kind,
    "awaitCourier",
  );
});

test("R3: corrida CANCELADA conta como SEM corrida — nao espera despacho eterno", () => {
  const acao = orderNextAction(
    entradaDoCaso({
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      deliveryStatus: "CANCELLED",
    }),
  );
  assert.equal(acao.concludes, true);
  assert.equal(acao.kind, "handToCustomer");
});

test("R4: 'ja avisado' vem do SERVIDOR, nao da memoria do monitor", () => {
  // Hoje a trava e um Set por aparelho: a Cozinha e o Bar oferecem o botao ao
  // mesmo tempo para o mesmo pedido, e o cliente e chamado duas vezes.
  const retiradaCom = (externalStatus) =>
    orderNextAction({
      order: pedido({
        origin: "IFOOD",
        channel: "TAKEAWAY",
        status: "READY",
        channelLink: { externalStatus },
      }),
    });

  /*
   * OS SEIS ESTADOS, CADA UM COM O SEU DESFECHO ESCRITO. A versao anterior
   * exibia seis e provava tres: os outros so passavam por uma negacao
   * (`notEqual notifyPartner`), que fica verde ate com a tabela devolvendo
   * qualquer besteira.
   */
  const ESPERADO = {
    // Avisado, e o cliente ainda nao veio.
    RTP: { group: "prontos", kind: "awaitCustomer" },
    READY_TO_PICKUP: { group: "prontos", kind: "awaitCustomer" },
    READY: { group: "prontos", kind: "awaitCustomer" },
    // O parceiro despachou: saiu da loja.
    DSP: { group: "rota", kind: "enRoute" },
    DISPATCHED: { group: "rota", kind: "enRoute" },
    // Encerrado pelo parceiro: concluido de verdade.
    CON: { group: "concluidos", kind: "done" },
    CONCLUDED: { group: "concluidos", kind: "done" },
    // CANCELADO com a comida FEITA aqui nao e "concluido": e decisao agora.
    CAN: { group: "decidir", kind: "cancelledByPartner" },
    CANCELLED: { group: "decidir", kind: "cancelledByPartner" },
  };
  for (const [externalStatus, esperado] of Object.entries(ESPERADO)) {
    const acao = retiradaCom(externalStatus);
    assert.equal(acao.group, esperado.group, `${externalStatus}: grupo`);
    assert.equal(acao.kind, esperado.kind, `${externalStatus}: proximo passo`);
    assert.notEqual(
      acao.kind,
      "notifyPartner",
      `${externalStatus}: o cliente seria chamado duas vezes`,
    );
  }

  // Sem aviso registrado, o botao existe.
  assert.equal(retiradaCom("CONFIRMED").kind, "notifyPartner");
  assert.equal(retiradaCom(undefined).kind, "notifyPartner");
  // Caixa alta/baixa e do parceiro, nao nossa.
  assert.equal(retiradaCom("rtp").kind, "awaitCustomer");
});

test("R5: disputa sem prazo publicado continua sendo disputa", () => {
  // Derivar "existe disputa" da presenca do `expiresAt` apagaria da tela
  // justamente a disputa sem relogio — que continua valendo dinheiro.
  const entrada = {
    order: pedido({ status: "IN_PREPARATION" }),
    disputeOpen: true,
    disputeExpiresAt: null,
  };
  assert.equal(orderGroup(entrada), "decidir");
  const acao = orderNextAction(entrada);
  assert.equal(acao.kind, "dispute");
  assert.equal(acao.tone, "danger");
  assert.equal(acao.clock, null, "relogio inventado para prazo que nao existe");

  // Com prazo, o relogio e uma CONTAGEM para aquele instante — nao outro tipo.
  const comPrazo = orderNextAction({
    ...entrada,
    disputeExpiresAt: "2026-09-11T23:40:00.000Z",
  });
  assert.deepEqual(comPrazo.clock, {
    kind: "countdown",
    at: "2026-09-11T23:40:00.000Z",
  });
});

test("R6: relogio nunca e inventado", () => {
  // Cancelamento do cliente sem `expiresAt` (o tipo avisa: "SO se o parceiro o
  // publicou") entra sem contagem.
  const semPrazo = orderNextAction({
    order: pedido({ status: "IN_PREPARATION" }),
    consumerCancellation: { pending: true, expiresAt: null },
  });
  assert.equal(semPrazo.kind, "consumerCancellation");
  assert.equal(semPrazo.clock, null);

  // E pedido PRONTO sem hora de pronto conhecida nao ganha "pronto ha".
  assert.equal(
    orderNextAction(entradaDoCaso({ origin: "INTERNAL", channel: "DINE_IN" }))
      .clock,
    null,
  );

  // Quando a hora EXISTE, o relogio e o do grupo — e cada grupo conta a sua.
  assert.deepEqual(
    orderNextAction({
      order: pedido({ status: "READY" }),
      readyAt: "2026-09-11T20:00:00.000Z",
    }).clock,
    { kind: "readySince", at: "2026-09-11T20:00:00.000Z" },
  );
  assert.deepEqual(
    orderNextAction({
      order: pedido({ status: "IN_PREPARATION" }),
      arrivedAt: "2026-09-11T19:40:00.000Z",
    }).clock,
    { kind: "since", at: "2026-09-11T19:40:00.000Z" },
  );
  assert.deepEqual(
    orderNextAction({
      order: pedido({ status: "READY", delivery: { status: "DISPATCHED" } }),
      dispatchedAt: "2026-09-11T20:10:00.000Z",
    }).clock,
    { kind: "dispatchedSince", at: "2026-09-11T20:10:00.000Z" },
  );
  assert.deepEqual(
    orderNextAction({
      order: pedido({ status: "SENT" }),
      scheduledAheadAt: "2026-09-11T23:40:00.000Z",
    }).clock,
    { kind: "opensAt", at: "2026-09-11T23:40:00.000Z" },
  );
});

test("R7: exaustivo — nenhuma combinacao lanca, inventa tom ou conclui um iFood", () => {
  const origens = ["INTERNAL", "PUBLIC_LINK", "IFOOD", undefined];
  const canais = ["DINE_IN", "COUNTER", "TAKEAWAY", "DELIVERY"];
  const status = [
    "DRAFT",
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
    "READY",
    "DELIVERED",
    "CANCELLED",
  ];
  const corridas = [null, "PENDING", "ASSIGNED", "DISPATCHED", "CANCELLED"];
  const entregadores = [undefined, "MERCHANT", "IFOOD"];

  const GRUPOS = new Set([
    "decidir",
    "prontos",
    "producao",
    "rota",
    "agendados",
    "concluidos",
  ]);
  const TONS = new Set([
    "info",
    "warning",
    "success",
    "danger",
    "brand",
    "neutral",
  ]);
  const ESTADOS = new Set(["new", "prep", "ready", "late", "done", "plain"]);

  /**
   * O QUE CADA GRUPO PODE DIZER — escrito a mao, grupo por grupo.
   *
   * E a tabela que substitui a comparacao do modulo consigo mesmo. Um proximo
   * passo fora desta lista significa que a linha esta anunciando uma acao que
   * nao existe naquele estado do pedido: o operador leria "Aguardando
   * despacho" dentro de "Concluidos hoje".
   */
  const KINDS_BY_GROUP = {
    decidir: new Set([
      "accept",
      "dispute",
      "consumerCancellation",
      "cancelledByPartner",
      // Onda 2: cancelado aqui e o iFood negou, calou ou nem soube; e o
      // pedido do link que ainda espera aceite.
      "cancellationProblem",
      "ticket",
      "draft",
    ]),
    prontos: new Set([
      "serveTable",
      "handToCustomer",
      "pickedUp",
      "awaitDispatch",
      "awaitCourier",
      "awaitCustomer",
      "notifyPartner",
      "awaitUnknown",
    ]),
    producao: new Set(["inProduction", "late", "noRun"]),
    rota: new Set(["enRoute"]),
    agendados: new Set(["scheduled"]),
    concluidos: new Set(["done", "cancelled", "cancellationPending"]),
  };
  // Guarda contra tabela vazia: um grupo sem entrada tornaria a assercao
  // abaixo um `undefined.has(...)`, e um grupo com o vocabulario INTEIRO a
  // tornaria verdadeira sempre.
  assert.deepEqual(Object.keys(KINDS_BY_GROUP).sort(), [...GRUPOS].sort());
  for (const [grupo, kinds] of Object.entries(KINDS_BY_GROUP)) {
    assert.ok(kinds.size > 0 && kinds.size < 12, `${grupo}: lista inutil`);
  }

  let combinacoes = 0;
  for (const origin of origens)
    for (const channel of canais)
      for (const s of status)
        for (const corrida of corridas)
          for (const deliveredBy of entregadores)
          for (const cancellation of [null, ...CANCELAMENTOS]) {
            combinacoes += 1;
            const entrada = {
              order: pedido({
                origin,
                channel,
                status: s,
                delivery: corrida ? { status: corrida } : null,
                channelLink: cancellation ? { cancellation } : null,
              }),
              deliveredBy,
            };
            const acao = orderNextAction(entrada);
            assert.ok(GRUPOS.has(acao.group), `grupo fora do vocabulario: ${acao.group}`);
            assert.ok(TONS.has(acao.tone), `tom fora do vocabulario: ${acao.tone}`);
            assert.ok(
              ESTADOS.has(orderRowState(entrada)),
              "estado de borda fora do vocabulario",
            );
            // `orders.queueRow` e a parte da rota (Onda 2): o texto curto do
            // prototipo mora fora do nucleo.
            assert.match(acao.labelKey, /^orders\.(nextAction|queueRow)\./);
            /*
             * O PROXIMO PASSO PERTENCE AO GRUPO EM QUE O PEDIDO APARECE.
             *
             * Esta linha ja comparou `acao.group` com `orderGroup(entrada)` —
             * e `orderNextAction` CHAMA `orderGroup` na primeira linha dele.
             * Era o modulo medido contra si mesmo: nunca falharia, nem com a
             * tabela devolvendo qualquer coisa.
             *
             * A pergunta de verdade e outra: o rotulo que a linha exibe faz
             * sentido no grupo onde o pedido esta? Se "Aguardando despacho"
             * aparecesse em "Concluidos hoje", o operador leria duas coisas
             * opostas sobre o mesmo pedido — que e exatamente o defeito que a
             * tabela unica veio matar.
             */
            assert.ok(
              KINDS_BY_GROUP[acao.group].has(acao.kind),
              `"${acao.kind}" nao pertence ao grupo "${acao.group}": ${JSON.stringify(entrada)}`,
            );
            if (origin === "IFOOD") {
              assert.equal(
                acao.concludes,
                false,
                `pedido do iFood concluido pela tela: ${JSON.stringify(entrada)}`,
              );
            }
          }
  // Guarda contra teste vazio.
  assert.equal(combinacoes, 4 * 4 * 7 * 5 * 3 * 6);
});

test("R8: todo rotulo devolvido existe, POR CAMINHO, nos DOIS catalogos", async () => {
  /*
   * A versao anterior comparava so a FOLHA da chave contra o catalogo inteiro
   * (`catalogo.includes("ready:")`) — e `ready:` existe em meia duzia de telas.
   * O contrato passava com `orders.nextAction.ready` inexistente. Agora o
   * catalogo e carregado como OBJETO e a pergunta e o caminho completo.
   */
  const chaves = new Set();
  for (const origin of ["INTERNAL", "PUBLIC_LINK", "IFOOD"])
    for (const channel of ["DINE_IN", "COUNTER", "TAKEAWAY", "DELIVERY"])
      for (const s of [
        "DRAFT",
        "SENT",
        "IN_PREPARATION",
        "READY",
        "DELIVERED",
        "CANCELLED",
      ])
        for (const deliveredBy of [undefined, "MERCHANT", "IFOOD"])
          for (const externalStatus of [null, "CONFIRMED", "RTP", "CAN", "CON"])
          for (const cancellation of [null, ...CANCELAMENTOS]) {
            const base = {
              order: pedido({
                origin,
                channel,
                status: s,
                channelLink:
                  externalStatus || cancellation
                    ? { externalStatus, cancellation }
                    : null,
              }),
              deliveredBy,
            };
            chaves.add(orderNextAction(base).labelKey);
            chaves.add(orderNextAction({ ...base, late: true }).labelKey);
            chaves.add(orderNextAction({ ...base, disputeOpen: true }).labelKey);
            chaves.add(
              orderNextAction({
                ...base,
                consumerCancellation: { pending: true, expiresAt: null },
              }).labelKey,
            );
            chaves.add(
              orderNextAction({
                ...base,
                scheduledAheadAt: "2026-09-11T23:40:00.000Z",
              }).labelKey,
            );
          }

  // O ticket do link tambem fala pela tabela.
  for (const scheduled of [false, true]) {
    chaves.add(
      ticketNextAction({
        ticket: { createdAt: "2026-09-11T20:00:00.000Z" },
        scheduled,
      }).labelKey,
    );
  }
  assert.ok(chaves.size >= 20, `colheita de rotulos vazia demais: ${chaves.size}`);
  // A ROTA ve o nucleo MAIS a parte dela (`ordersQueue`, registrada pela
  // linha): o rotulo curto do prototipo mora la, nunca no nucleo.
  for (const locale of ["pt-BR", "en-US"]) {
    const catalogo = await loadCatalogWithParts(locale, ["ordersQueue"]);
    for (const chave of chaves) {
      const texto = catalogValue(catalogo, chave);
      assert.equal(
        typeof texto,
        "string",
        `${locale} nao tem ${chave} (ou nao e texto)`,
      );
      assert.ok(texto.trim().length > 0, `${locale}: ${chave} vazia`);
    }
  }
});

test("os grupos e os chips da barra tambem existem, por caminho, nos dois catalogos", async () => {
  const CAMINHOS = [
    "orders.groups.decidir",
    "orders.groups.prontos",
    "orders.groups.producao",
    "orders.groups.rota",
    "orders.groups.agendados",
    "orders.groups.concluidos",
    "orders.groups.countOf",
    "orders.groups.show",
    "orders.groups.collapse",
    "orders.chips.readyToGo",
    "orders.chips.lateOrders",
  ];
  for (const locale of ["pt-BR", "en-US"]) {
    const catalogo = await loadCatalogCore(locale);
    for (const caminho of CAMINHOS) {
      const texto = catalogValue(catalogo, caminho);
      assert.equal(typeof texto, "string", `${locale} nao tem ${caminho}`);
    }
  }
  // "4 de 9": o corte e ANUNCIADO, e as duas variaveis tem de estar la.
  for (const locale of ["pt-BR", "en-US"]) {
    const catalogo = await loadCatalogCore(locale);
    const countOf = catalogValue(catalogo, "orders.groups.countOf");
    assert.match(countOf, /\{\{visible\}\}/, `${locale}: countOf sem visible`);
    assert.match(countOf, /\{\{total\}\}/, `${locale}: countOf sem total`);
  }
});

/*
 * ONDA 2 -- a fila completa com o que ja existe (PR A, passo 1).
 *
 *  O1. Cancelado aqui e o iFood nao fechou: "Precisa de voce", com o tom do
 *      prototipo; o pedido ao iFood sem resposta fica em Concluidos, em alerta.
 *  O2. Entrega da loja online sem corrida viva: "Sem corrida", vence o atraso.
 *  O3. O ticket do link fala pela mesma tabela.
 *  O4. A leitura unica do cancelamento do cliente.
 */
test("O1: o cancelamento que o iFood nao fechou pede voce; o pedido sem resposta espera em Concluidos", () => {
  const cancelado = (cancellation, over = {}) => ({
    order: pedido({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "CANCELLED",
      channelLink: { externalStatus: "CONFIRMED", cancellation },
      ...over,
    }),
  });
  const ESPERADO = {
    REFUSED_BY_PARTNER: {
      group: "decidir",
      kind: "cancellationProblem",
      labelKey: "orders.queueRow.cancelRefused",
      tone: "danger",
    },
    UNCONFIRMED_BY_PARTNER: {
      group: "decidir",
      kind: "cancellationProblem",
      labelKey: "orders.queueRow.cancelUnconfirmed",
      tone: "warning",
    },
    NOT_DELIVERED_TO_PARTNER: {
      group: "decidir",
      kind: "cancellationProblem",
      labelKey: "orders.queueRow.cancelNotDelivered",
      tone: "warning",
    },
    REQUESTED: {
      group: "concluidos",
      kind: "cancellationPending",
      labelKey: "orders.queueRow.cancelPending",
      tone: "warning",
    },
    // D3 aberta com o dono: fica em Concluidos, com o texto em perigo.
    CANCELLED_BY_PARTNER: {
      group: "concluidos",
      kind: "cancelled",
      labelKey: "orders.nextAction.cancelledByPartner",
      tone: "danger",
    },
  };
  for (const [state, esperado] of Object.entries(ESPERADO)) {
    const acao = orderNextAction(cancelado(state));
    assert.deepEqual(
      {
        group: acao.group,
        kind: acao.kind,
        labelKey: acao.labelKey,
        tone: acao.tone,
      },
      esperado,
      state,
    );
    assert.equal(acao.clock, null, `${state}: relogio inventado`);
    assert.equal(acao.concludes, false, state);
    assert.equal(orderGroup(cancelado(state)), esperado.group, `${state}: agrupador`);
  }

  // Cancelado sem passar pelo parceiro: o comportamento de sempre.
  const semEstado = orderNextAction(cancelado(null));
  assert.equal(semEstado.group, "concluidos");
  assert.equal(semEstado.kind, "cancelled");
  assert.equal(semEstado.labelKey, "orders.nextAction.cancelled");
  assert.equal(semEstado.tone, "neutral");

  // O estado so vale para pedido CANCELLED: anotacao velha num pedido vivo
  // nao o tira da cozinha.
  assert.equal(
    orderGroup(cancelado("REFUSED_BY_PARTNER", { status: "IN_PREPARATION" })),
    "producao",
  );

  // Disputa continua vencendo tudo, ate o cancelamento negado.
  assert.equal(
    orderNextAction({ ...cancelado("REFUSED_BY_PARTNER"), disputeOpen: true }).kind,
    "dispute",
  );
});

test("O1b: o cancelamento que o iFood nao fechou sai de 'Precisa de voce' quando o parceiro encerra o pedido", () => {
  const cancelado = (cancellation, externalStatus) => ({
    order: pedido({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "CANCELLED",
      channelLink: { externalStatus, cancellation },
    }),
  });
  const PROBLEMAS = [
    "REFUSED_BY_PARTNER",
    "UNCONFIRMED_BY_PARTNER",
    "NOT_DELIVERED_TO_PARTNER",
  ];
  for (const state of PROBLEMAS) {
    // Vivo no iFood (aceito, despachado, ou sem status): pede voce.
    for (const vivo of ["CONFIRMED", "DSP", "DISPATCHED", null]) {
      assert.equal(orderGroup(cancelado(state, vivo)), "decidir", `${state} vivo (${vivo})`);
    }
    // O iFood encerrou (concluiu ou cancelou), nos dois vocabularios: nao ha
    // mais pedido vivo la para tratar. "iFood nao avisado" nao tem "Reabrir"
    // no servidor; sem esta saida ele ficava no grupo ate o periodo virar.
    for (const encerrado of ["CONCLUDED", "CON", "CANCELLED", "CAN"]) {
      const entrada = cancelado(state, encerrado);
      assert.equal(orderGroup(entrada), "concluidos", `${state} encerrado (${encerrado})`);
      const acao = orderNextAction(entrada);
      assert.equal(acao.group, "concluidos", `${state} encerrado (${encerrado}): tabela`);
      assert.equal(acao.kind, "cancelled", `${state} encerrado (${encerrado}): passo`);
    }
  }
});

/*
 * O2b (Onda 3, A5): COMO O ATRASO FALA, UMA REGRA SO. A linha da fila e a
 * coluna do detalhe perguntam a `delaySpeechOf`; a tabela abaixo e a regra
 * inteira, em literais: grupo, relogio e atraso -> silencio, a situacao no
 * lugar, ou a palavra "Atrasado"/"Critico".
 */
test("O2b: a regra unica do atraso, caso a caso -- grupo, relogio e atraso", () => {
  const PRONTO_HA = "2026-09-11T20:00:00.000Z";
  const CHEGOU = "2026-09-11T19:30:00.000Z";
  const SAIU = "2026-09-11T20:05:00.000Z";
  const TABELA = [
    // [caso, entrada (sem `late`), grupo esperado, relogio esperado, fala atrasado]
    ["na cozinha", { order: { status: "IN_PREPARATION" }, arrivedAt: CHEGOU }, "producao", "since", "word"],
    ["na cozinha sem hora de chegada", { order: { status: "IN_PREPARATION" } }, "producao", null, "word"],
    ["pronto com 'pronto ha'", { order: { status: "READY" }, readyAt: PRONTO_HA }, "prontos", "readySince", "situation"],
    ["pronto sem hora do pronto", { order: { status: "READY" } }, "prontos", null, "word"],
    [
      "iFood de frota propria pronto, com 'pronto ha'",
      { order: { origin: "IFOOD", channel: "DELIVERY", status: "READY" }, deliveredBy: "MERCHANT", readyAt: PRONTO_HA },
      "prontos", "readySince", "situation",
    ],
    [
      "iFood de frota propria pronto, sem hora do pronto",
      { order: { origin: "IFOOD", channel: "DELIVERY", status: "READY" }, deliveredBy: "MERCHANT" },
      "prontos", null, "word",
    ],
    [
      "loja pronta sem despacho ('Falta despachar')",
      { order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "READY", delivery: { status: "PENDING" } }, readyAt: PRONTO_HA },
      "prontos", null, "situation",
    ],
    [
      "loja sem corrida ('Sem corrida')",
      { order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "IN_PREPARATION" }, arrivedAt: CHEGOU },
      "producao", null, "situation",
    ],
    [
      "em rota com 'saiu ha'",
      { order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "READY", delivery: { status: "DISPATCHED" } }, dispatchedAt: SAIU },
      "rota", "dispatchedSince", "silent",
    ],
    [
      "em rota sem hora da saida",
      { order: { status: "READY", delivery: { status: "DISPATCHED" } } },
      "rota", null, "silent",
    ],
    // A decisao do iFood na frente nao diz nada sobre a cozinha: a regra le o
    // passo sem ela (o grupo da tabela continua sendo "decidir").
    [
      "disputa num pedido na cozinha",
      { order: { status: "IN_PREPARATION" }, arrivedAt: CHEGOU, disputeOpen: true },
      "decidir", null, "word",
    ],
    [
      "disputa num pedido pronto com 'pronto ha'",
      { order: { status: "READY" }, readyAt: PRONTO_HA, disputeOpen: true, disputeExpiresAt: SAIU },
      "decidir", "countdown", "situation",
    ],
    // Quem pede decisao diz a situacao (D3 do coordenador): o cancelado no
    // iFood com a comanda daqui viva diz "Cancelado no iFood", nunca "Atrasado".
    [
      "cancelado no iFood, comanda daqui pronta",
      { order: { origin: "IFOOD", channel: "DELIVERY", status: "READY", channelLink: { externalStatus: "CAN" } }, readyAt: PRONTO_HA },
      "decidir", null, "situation",
    ],
    [
      "cancelado no iFood, comanda daqui na cozinha",
      { order: { origin: "IFOOD", channel: "DELIVERY", status: "IN_PREPARATION", channelLink: { externalStatus: "CANCELLED" } }, arrivedAt: CHEGOU },
      "decidir", null, "situation",
    ],
    [
      "cancelamento do cliente num pedido em rota",
      { order: { status: "READY", delivery: { status: "DISPATCHED" } }, consumerCancellation: { pending: true, expiresAt: null } },
      "decidir", null, "silent",
    ],
  ];
  for (const [caso, { order, ...resto }, grupo, relogio, fala] of TABELA) {
    const entrada = { order: pedido(order), ...resto };
    const acao = orderNextAction(entrada);
    // A tabela do proximo passo e o que a linha mostra: o caso e o que diz ser.
    assert.equal(acao.group, grupo, `${caso}: grupo`);
    assert.equal(acao.clock?.kind ?? null, relogio, `${caso}: relogio`);
    assert.equal(delaySpeechOf({ ...entrada, late: true }), fala, `${caso}: atrasado`);
    // Sem atraso, o atraso nunca fala -- em grupo nenhum.
    assert.equal(delaySpeechOf({ ...entrada, late: false }), "silent", `${caso}: sem atraso`);
    assert.equal(delaySpeechOf(entrada), "silent", `${caso}: sem a entrada 'late'`);
  }
});

test("O2d: o tom do atraso -- perigo com a palavra; a situacao no tom dela, pelo menos alerta; nada em silencio", () => {
  const PRONTO_HA = "2026-09-11T20:00:00.000Z";
  const tom = ({ order, ...resto }, late = true) => delayToneOf({ order: pedido(order), ...resto, late });
  // A palavra: perigo.
  assert.equal(tom({ order: { status: "IN_PREPARATION" } }), "danger", "na cozinha");
  // A situacao no lugar dela: o tom dela, nunca abaixo de alerta (D7: a
  // linha e o detalhe falam no mesmo tom).
  assert.equal(tom({ order: { status: "READY" }, readyAt: PRONTO_HA }), "warning", "pronto ha");
  assert.equal(
    tom({ order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "READY", delivery: { status: "PENDING" } } }),
    "warning",
    "falta despachar",
  );
  assert.equal(tom({ order: { origin: "PUBLIC_LINK", channel: "DELIVERY", status: "IN_PREPARATION" } }), "danger", "sem corrida");
  assert.equal(
    tom({ order: { origin: "IFOOD", channel: "DELIVERY", status: "READY", channelLink: { externalStatus: "CAN" } } }),
    "danger",
    "cancelado no iFood",
  );
  // Em rota e sem atraso: nada.
  assert.equal(tom({ order: { status: "READY", delivery: { status: "DISPATCHED" } } }), null, "em rota");
  assert.equal(tom({ order: { status: "IN_PREPARATION" } }, false), null, "sem atraso");
  // O piso so sobe o tom; nunca rebaixa o perigo do proprio relogio.
  const TABELA = [
    ["plain", "warning", "warning"],
    ["plain", "danger", "danger"],
    ["warning", "warning", "warning"],
    ["danger", "warning", "danger"],
    ["warning", "danger", "danger"],
    ["plain", null, "plain"],
    ["danger", null, "danger"],
  ];
  for (const [tom, piso, esperado] of TABELA) {
    assert.equal(atLeastTone(tom, piso), esperado, `${tom} com piso ${piso}`);
  }
});

test("O2c: a linha e o detalhe perguntam a mesma regra do atraso, e nenhum deles a reescreve", async () => {
  const { readFileSync } = await import("node:fs");
  const dir = new URL("../components/orders/", import.meta.url);
  const card = readFileSync(new URL("OrderCard.tsx", dir), "utf8");
  const detalhe = readFileSync(new URL("OrderDetailPanel.tsx", dir), "utf8");
  // A linha le a regra unica pelas duas portas dela (a palavra e o tom); o
  // detalhe, pela regra e pelo tom. O tom e UMA funcao (`leadToneOf`, que
  // sobe o relogio por `delayToneOf`), a mesma nos dois lugares.
  assert.match(card, /\browSaysLate\(nextInput\)/, "linha: largou a regra unica da palavra");
  assert.match(detalhe, /\bdelaySpeechOf\(nextActionInput\)/, "detalhe: largou a regra unica");
  assert.match(card, /leadToneOf\(next, nextInput, now\)/, "linha: largou o tom unico");
  assert.match(detalhe, /leadToneOf\(nextAction, nextActionInput, clockNow\)/, "detalhe: largou o tom unico");
  for (const [nome, fonte] of [["linha", card], ["detalhe", detalhe]]) {
    // Nenhum dos dois volta a montar o tom por fora.
    assert.doesNotMatch(fonte, /\bdelayToneOf\(|\batLeastTone\(/, `${nome}: o tom voltou a ser montado por fora`);
    // As duas regras antigas nao voltam: a da linha e a do detalhe.
    assert.doesNotMatch(fonte, /situationOutranksDelay/, `${nome}: a regra antiga da linha voltou`);
    assert.doesNotMatch(fonte, /!==\s*"rota"/, `${nome}: o detalhe reescreveu a isencao de rota`);
  }
});

test("O2: entrega da loja online sem corrida viva diz 'Sem corrida' -- e vence o atraso", () => {
  const loja = (delivery, over = {}) => ({
    order: pedido({
      origin: "PUBLIC_LINK",
      channel: "DELIVERY",
      status: "IN_PREPARATION",
      delivery,
    }),
    arrivedAt: "2026-09-11T19:40:00.000Z",
    ...over,
  });

  for (const [nome, delivery] of [
    ["sem corrida", null],
    ["corrida cancelada", { status: "CANCELLED" }],
  ]) {
    const acao = orderNextAction(loja(delivery));
    assert.equal(acao.group, "producao", nome);
    assert.equal(acao.kind, "noRun", nome);
    assert.equal(acao.labelKey, "orders.queueRow.noRun", nome);
    assert.equal(acao.tone, "danger", nome);
    // Sem relogio: a situacao fala no lugar do tempo.
    assert.equal(acao.clock, null, nome);
    // Atrasado o pedido ainda sai; sem corrida, ninguem o leva.
    assert.equal(orderNextAction(loja(delivery, { late: true })).kind, "noRun", nome);
  }

  // Com corrida viva, a cozinha de sempre.
  assert.equal(orderNextAction(loja({ status: "ASSIGNED" })).kind, "inProduction");
  assert.equal(orderNextAction(loja({ status: "PENDING" })).kind, "inProduction");
  // Retirada da loja e entrega da casa nao tem corrida a criar.
  assert.equal(
    orderNextAction({
      order: pedido({ origin: "PUBLIC_LINK", channel: "TAKEAWAY", status: "SENT" }),
    }).kind,
    "inProduction",
  );
  assert.equal(
    orderNextAction({
      order: pedido({ origin: "INTERNAL", channel: "DELIVERY", status: "SENT" }),
    }).kind,
    "inProduction",
  );
  // Rascunho nao e cozinha: o aceite vem antes.
  assert.equal(orderNextAction(loja(null, {})).group, "producao");
  assert.equal(
    orderNextAction({
      order: pedido({ origin: "PUBLIC_LINK", channel: "DELIVERY", status: "DRAFT" }),
    }).kind,
    "accept",
  );
});

test("O3: o ticket do link espera voce com o tempo do cliente; o agendado vai para Agendados", () => {
  const chegada = "2026-09-11T20:00:00.000Z";
  const agora = ticketNextAction({ ticket: { createdAt: chegada }, scheduled: false });
  assert.deepEqual(agora, {
    group: "decidir",
    kind: "ticket",
    labelKey: "orders.nextAction.accept",
    tone: "brand",
    clock: { kind: "since", at: chegada },
    concludes: false,
  });

  const agendado = ticketNextAction({
    ticket: { createdAt: chegada, scheduledFor: "2026-09-11T23:30:00.000Z" },
    scheduled: true,
  });
  assert.equal(agendado.group, "agendados");
  assert.equal(agendado.kind, "scheduled");
  assert.equal(agendado.concludes, false);
  // Sem `promotesAt` do servidor (D5), nenhum relogio inventado.
  assert.equal(agendado.clock, null);
  assert.deepEqual(
    ticketNextAction({
      ticket: { createdAt: chegada },
      scheduled: true,
      promotesAt: "2026-09-11T22:55:00.000Z",
    }).clock,
    { kind: "opensAt", at: "2026-09-11T22:55:00.000Z" },
  );

  // O agendado que o servidor ja promoveu para a fila de AGORA: decide-se
  // agora, mas sem "ha N min" contado da criacao (que pode ser de dias).
  const promovido = ticketNextAction({
    ticket: { createdAt: "2026-09-09T12:00:00.000Z", scheduledFor: "2026-09-11T23:30:00.000Z" },
    scheduled: false,
  });
  assert.equal(promovido.group, "decidir");
  assert.equal(promovido.kind, "ticket");
  assert.equal(promovido.clock, null, "o agendado promovido ganhou o relogio da criacao");
});

test("O4: o cancelamento do cliente e lido UMA vez, da linha da lista, e leva grupo e linha juntos", () => {
  // `channelLink.consumerCancellation` como `GET /orders` o manda (Onda 2, S4).
  const daLista = {
    "com-prazo": { state: "PENDING", pending: true, requestedAt: "2026-09-11T23:35:00.000Z", expiresAt: "2026-09-11T23:40:00.000Z" },
    "sem-prazo": { state: "PENDING", pending: true, requestedAt: "2026-09-11T23:35:00.000Z", expiresAt: null },
    respondido: { state: "DECISION_SENT", pending: false, requestedAt: "2026-09-11T23:35:00.000Z", expiresAt: "2026-09-11T23:40:00.000Z" },
  };
  const pedidoDe = (id) =>
    pedido({
      id,
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "IN_PREPARATION",
      channelLink: { externalStatus: "CFM", consumerCancellation: daLista[id] ?? null },
    });
  assert.deepEqual(orderConsumerCancellationOf(pedidoDe("com-prazo")), {
    consumerCancellation: { pending: true, expiresAt: "2026-09-11T23:40:00.000Z" },
  });
  // Nunca houve (`null`), API antiga (campo ausente) ou pedido sem vinculo: nada inventado.
  assert.deepEqual(orderConsumerCancellationOf(pedidoDe("fora")), { consumerCancellation: null });
  assert.deepEqual(
    orderConsumerCancellationOf(pedido({ channelLink: { externalStatus: "CFM" } })),
    { consumerCancellation: null },
  );
  assert.deepEqual(orderConsumerCancellationOf(pedido({ channelLink: null })), { consumerCancellation: null });

  const entrada = (id) => ({
    order: pedidoDe(id),
    ...orderConsumerCancellationOf(pedidoDe(id)),
  });
  assert.equal(orderGroup(entrada("com-prazo")), "decidir");
  assert.deepEqual(orderNextAction(entrada("com-prazo")).clock, {
    kind: "countdown",
    at: "2026-09-11T23:40:00.000Z",
  });
  assert.equal(orderNextAction(entrada("sem-prazo")).clock, null);
  // Ja respondido: volta para a cozinha.
  assert.equal(orderGroup(entrada("respondido")), "producao");
});

test("D6: a loja online pronta com corrida e sem despacho diz 'Falta despachar' no lugar de 'pronto ha'; o iFood de frota propria continua com o relogio", () => {
  const readyAt = "2026-09-11T20:00:00.000Z";
  const loja = orderNextAction(
    entradaDoCaso({ origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "PENDING" }, { readyAt }),
  );
  assert.equal(loja.kind, "awaitDispatch");
  assert.equal(loja.labelKey, "orders.queueRow.awaitDispatch");
  assert.equal(loja.tone, "warning");
  assert.equal(loja.clock, null, "a linha da loja continua com 'pronto ha' no lugar do rotulo");

  const ifood = orderNextAction(
    entradaDoCaso({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }, { readyAt }),
  );
  assert.equal(ifood.kind, "awaitDispatch");
  assert.equal(ifood.labelKey, "orders.nextAction.awaitDispatch");
  assert.deepEqual(ifood.clock, { kind: "readySince", at: readyAt });
});
