import assert from "node:assert/strict";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A TABELA UNICA DO PROXIMO PASSO, avaliada de verdade.
 *
 * Origem: homologacao do iFood, 11/09/2026. O pedido 6374 (iFood, entrega
 * propria) levou "Entregue ao salao" no passe, virou DELIVERED e o despacho
 * sumiu — o parceiro nunca recebeu DISPATCH_ORDER. A causa nao foi um botao:
 * foram DUAS leituras diferentes de "o que falta neste pedido", uma por tela.
 *
 * Este contrato prende a leitura unica:
 *  P1-P5 — as regras do dono (quem conclui, quem avisa, onde cada pedido mora);
 *  R1-R8 — as regressoes SILENCIOSAS, as que nao aparecem na tela quando voltam.
 */
registerTsxHooks();

const { orderGroup, orderNextAction, orderRowState } = await import(
  "../components/orders/orders-next-action.ts"
);
const { passReleaseConcludes, passReleaseOf } = await import(
  "../kds/kds-pass-release.ts"
);

/** Pedido cru, no formato que a LISTA entrega. */
function pedido(over = {}) {
  return {
    origin: "INTERNAL",
    channel: "DINE_IN",
    status: "READY",
    delivery: null,
    channelLink: null,
    ...over,
  };
}

/** Entrada do modulo a partir de um caso de `kds-pass-release.test.mjs`. */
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
 * A MESMA lista de 14 casos de `kds-pass-release.test.mjs`. Ela e reusada como
 * FONTE da expectativa, nunca recopiada como valor: quem mudar a tabela do
 * passe quebra este teste, em vez de descobrir a divergencia numa tela.
 */
const CASOS_DO_PASSE = [
  ["iFood entrega propria (o pedido 6374)", { origin: "IFOOD", channel: "DELIVERY" }],
  ["iFood entrega propria declarada", { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }],
  ["iFood com entrega do iFood", { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }],
  ["iFood retirada", { origin: "IFOOD", channel: "TAKEAWAY" }],
  ["iFood consumo no local", { origin: "IFOOD", channel: "DINE_IN" }],
  ["loja publica entrega com corrida pendente", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "PENDING" }],
  ["loja publica entrega com corrida em rota", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "DISPATCHED" }],
  ["loja publica entrega sem corrida", { origin: "PUBLIC_LINK", channel: "DELIVERY" }],
  ["loja publica entrega com corrida CANCELADA", { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveryStatus: "CANCELLED" }],
  ["loja publica retirada", { origin: "PUBLIC_LINK", channel: "TAKEAWAY" }],
  ["mesa do salao", { origin: "INTERNAL", channel: "DINE_IN" }],
  ["balcao", { origin: "INTERNAL", channel: "COUNTER" }],
  ["entrega interna (fora da regra do dono)", { origin: "INTERNAL", channel: "DELIVERY", deliveryStatus: "PENDING" }],
];

test("P1: a linha e o passe nunca divergem sobre quem conclui", () => {
  for (const [nome, caso] of CASOS_DO_PASSE) {
    const entrada = entradaDoCaso(caso);
    // A corrida DISPATCHED tira o pedido de "Pronto para sair" e o manda para
    // "Em rota": ali nao ha conclusao a comparar.
    if (orderGroup(entrada) !== "prontos") continue;
    const esperado = passReleaseConcludes(
      passReleaseOf({
        origin: caso.origin,
        channel: caso.channel,
        deliveryStatus: caso.deliveryStatus,
        deliveredBy: caso.deliveredBy,
      }),
    );
    assert.equal(
      orderNextAction(entrada).concludes,
      esperado,
      `${nome}: a linha discorda do passe sobre concluir`,
    );
  }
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
  // ENTREGA COLETADA PELO iFOOD: o aviso chama o entregador DELE — a mesma
  // regra que `kds-model.ts` e a barra do detalhe ja aplicavam em main. Esta
  // linha ja afirmou `false`, e era a regra do dono INVERTIDA: a Central
  // escondia o unico comando que faltava naquele pedido.
  assert.equal(
    avisa({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }),
    true,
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
  const grupo = (over) => orderGroup({ order: pedido(over.order ?? {}), ...over });

  // Disputa vence ate o pedido ja entregue (AFTER_DELIVERY mira o concluido).
  assert.equal(
    grupo({ order: { status: "DELIVERED" }, disputeOpen: true }),
    "decidir",
  );
  assert.equal(grupo({ order: { status: "DRAFT" } }), "decidir");
  assert.equal(grupo({ order: { status: "PARTIALLY_READY" } }), "producao");
  assert.equal(grupo({ order: { status: "IN_PREPARATION" } }), "producao");
  assert.equal(
    grupo({ order: { status: "SENT" }, scheduledAheadAt: "2026-09-11T23:40:00.000Z" }),
    "agendados",
  );
  assert.equal(
    grupo({ order: { status: "READY", delivery: { status: "DISPATCHED" } } }),
    "rota",
  );
  assert.equal(grupo({ order: { status: "READY" } }), "prontos");
  assert.equal(grupo({ order: { status: "CANCELLED" } }), "concluidos");
  assert.equal(grupo({ order: { status: "DELIVERED" } }), "concluidos");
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

  // Mas se o parceiro JA despachou ou ja encerrou, ele esta concluido mesmo.
  for (const externalStatus of ["DSP", "DISPATCHED", "CON", "CONCLUDED", "CAN"]) {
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
  // Coletado pelo iFood: o comando que falta e o AVISO (a mesma regra do
  // cartao do KDS e da barra do detalhe), e so depois dele vem a espera.
  assert.equal(
    orderNextAction(
      entradaDoCaso({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }),
    ).kind,
    "notifyPartner",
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
    orderNextAction(
      entradaDoCaso(
        { origin: "IFOOD", channel: "TAKEAWAY" },
        {
          order: pedido({
            origin: "IFOOD",
            channel: "TAKEAWAY",
            status: "READY",
            channelLink: { externalStatus },
          }),
        },
      ),
    );

  // Avisado e ainda esperando o cliente.
  for (const externalStatus of ["RTP", "READY_TO_PICKUP", "READY"]) {
    assert.equal(retiradaCom(externalStatus).kind, "awaitCustomer", externalStatus);
  }

  // Com o parceiro JA ENCERRADO o pedido sai da espera em vez de ficar preso
  // numa faixa que ninguem retira. CONCLUIU e CANCELOU nao terminam no mesmo
  // lugar: o pedido que o parceiro cancelou com a comida FEITA aqui nao esta
  // concluido — ele precisa de decisao, e no grupo recolhido ninguem o ve.
  assert.equal(retiradaCom("CON").group, "concluidos");
  assert.equal(retiradaCom("CAN").group, "decidir");
  assert.equal(retiradaCom("CAN").kind, "cancelledByPartner");
  assert.equal(retiradaCom("CAN").tone, "danger");

  // A regra que importa, valendo para TODOS eles: o aviso nunca e oferecido
  // duas vezes, em nenhum estado que o servidor ja registrou.
  for (const externalStatus of [
    "RTP",
    "READY_TO_PICKUP",
    "READY",
    "DSP",
    "CON",
    "CAN",
  ]) {
    assert.notEqual(
      retiradaCom(externalStatus).kind,
      "notifyPartner",
      `${externalStatus}: o cliente seria chamado duas vezes`,
    );
  }
  // Sem aviso registrado, o botao existe.
  assert.equal(
    orderNextAction(
      entradaDoCaso(
        { origin: "IFOOD", channel: "TAKEAWAY" },
        {
          order: pedido({
            origin: "IFOOD",
            channel: "TAKEAWAY",
            status: "READY",
            channelLink: { externalStatus: "CONFIRMED" },
          }),
        },
      ),
    ).kind,
    "notifyPartner",
  );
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
  assert.equal(acao.clock, null, "relogio inventado para prazo que nao existe");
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

  let combinacoes = 0;
  for (const origin of origens)
    for (const channel of canais)
      for (const s of status)
        for (const corrida of corridas)
          for (const deliveredBy of entregadores) {
            combinacoes += 1;
            const entrada = {
              order: pedido({
                origin,
                channel,
                status: s,
                delivery: corrida ? { status: corrida } : null,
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
            assert.match(acao.labelKey, /^orders\.nextAction\./);
            if (origin === "IFOOD") {
              assert.equal(
                acao.concludes,
                false,
                `pedido do iFood concluido pela tela: ${JSON.stringify(entrada)}`,
              );
            }
          }
  // Guarda contra teste vazio.
  assert.equal(combinacoes, 4 * 4 * 7 * 5 * 3);
});

test("R8: todo rotulo devolvido existe nos DOIS catalogos", () => {
  const ptBR = readCatalogSource("pt-BR");
  const enUS = readCatalogSource("en-US");

  // Colhe as chaves que o modulo REALMENTE devolve, em vez de uma lista escrita
  // a mao que envelhece sozinha.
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
        for (const deliveredBy of [undefined, "MERCHANT", "IFOOD"]) {
          const base = { order: pedido({ origin, channel, status: s }), deliveredBy };
          chaves.add(orderNextAction(base).labelKey);
          chaves.add(orderNextAction({ ...base, late: true }).labelKey);
          chaves.add(
            orderNextAction({ ...base, disputeOpen: true }).labelKey,
          );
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

  assert.ok(chaves.size >= 10, "colheita de rotulos vazia demais");
  for (const [nome, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.ok(catalogo.includes("nextAction: {"), `${nome} sem orders.nextAction`);
    for (const chave of chaves) {
      const folha = chave.split(".").pop();
      assert.ok(
        catalogo.includes(`${folha}:`),
        `${nome} sem a chave ${chave}`,
      );
    }
  }
});

test("os grupos e os chips da barra tambem existem nos dois catalogos", () => {
  for (const [nome, catalogo] of [
    ["pt-BR", readCatalogSource("pt-BR")],
    ["en-US", readCatalogSource("en-US")],
  ]) {
    assert.ok(catalogo.includes("groups: {"), `${nome} sem orders.groups`);
    for (const chave of [
      "decidir:",
      "prontos:",
      "producao:",
      "rota:",
      "agendados:",
      "concluidos:",
      "countOf:",
      "show:",
      "collapse:",
    ]) {
      assert.ok(catalogo.includes(chave), `${nome} sem orders.groups.${chave}`);
    }
    for (const chave of ["readyToGo:", "lateOrders:"]) {
      assert.ok(catalogo.includes(chave), `${nome} sem orders.chips.${chave}`);
    }
  }
});
