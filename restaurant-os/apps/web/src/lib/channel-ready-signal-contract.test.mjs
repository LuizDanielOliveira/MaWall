import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * "AVISAR O iFOOD" — UMA regra, TRES telas, medida nas tres.
 *
 * A regra do dono: `readyToPickup` so em RETIRADA, CONSUMO NO LOCAL, ou
 * ENTREGA QUE O PROPRIO iFOOD COLETA (`deliveredBy === 'IFOOD'`). Em entrega
 * de frota propria o comando certo e o despacho — foi o clique errado do
 * pedido 9547 na homologacao de 11/09/2026.
 *
 * O QUE ESTE CONTRATO PEGA, que nenhum outro pegava:
 *  1. a linha da Central chamava de espera passiva (`awaitCourier`) justamente
 *     o pedido em que o aviso E o comando — a regra INVERTIDA;
 *  2. o cartao do KDS acendia o sinal em CONSUMO NO LOCAL enquanto a barra do
 *     detalhe nao oferecia o botao, porque cada tela escrevia a sua condicao.
 *
 * As tres sao avaliadas de verdade (nao lidas como texto) e comparadas ENTRE
 * SI sobre a MESMA matriz: divergir e a falha.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { channelReadySignalApplies } = await import(
  "../kds/kds-pass-release.ts"
);
const { needsChannelReadySignal } = await import("../kds/kds-model.ts");
const { orderNextAction } = await import(
  "../components/orders/orders-next-action.ts"
);

const detailPanel = readFileSync(
  fileURLToPath(
    new URL("../components/orders/OrderDetailPanel.tsx", import.meta.url),
  ),
  "utf8",
);

/*
 * A REGRA, CASO A CASO, EM LITERAIS ESCRITOS A MAO. Nenhuma expectativa e
 * calculada pelo modulo sob teste: e a tabela do dono, transcrita.
 */
const REGRA = [
  ["iFood retirada", { origin: "IFOOD", channel: "TAKEAWAY" }, true],
  ["iFood consumo no local", { origin: "IFOOD", channel: "DINE_IN" }, true],
  [
    "iFood entrega COLETADA pelo iFood",
    { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" },
    true,
  ],
  [
    "iFood entrega de frota propria (o comando e o despacho)",
    { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" },
    false,
  ],
  [
    "iFood entrega sem `deliveredBy` na resposta",
    { origin: "IFOOD", channel: "DELIVERY" },
    false,
  ],
  [
    "iFood retirada ainda em rascunho",
    { origin: "IFOOD", channel: "TAKEAWAY", status: "DRAFT" },
    false,
  ],
  [
    "iFood retirada cancelada",
    { origin: "IFOOD", channel: "TAKEAWAY", status: "CANCELLED" },
    false,
  ],
  ["loja publica retirada", { origin: "PUBLIC_LINK", channel: "TAKEAWAY" }, false],
  [
    "loja publica entrega",
    { origin: "PUBLIC_LINK", channel: "DELIVERY", deliveredBy: "IFOOD" },
    false,
  ],
  ["mesa da casa", { origin: "INTERNAL", channel: "DINE_IN" }, false],
  ["balcao da casa", { origin: "INTERNAL", channel: "COUNTER" }, false],
  ["pedido sem origem na resposta", { channel: "TAKEAWAY" }, false],
];

test("a regra do dono, linha a linha, em literais", () => {
  for (const [nome, caso, esperado] of REGRA) {
    assert.equal(
      channelReadySignalApplies({ status: "READY", ...caso }),
      esperado,
      nome,
    );
  }
});

/** Toda combinacao que as telas podem receber. */
function* matriz() {
  for (const origin of ["INTERNAL", "PUBLIC_LINK", "IFOOD", undefined])
    for (const channel of ["DINE_IN", "COUNTER", "TAKEAWAY", "DELIVERY"])
      for (const status of [
        "DRAFT",
        "SENT",
        "IN_PREPARATION",
        "PARTIALLY_READY",
        "READY",
        "DELIVERED",
        "CANCELLED",
      ])
        for (const deliveredBy of [undefined, "MERCHANT", "IFOOD"])
          yield { origin, channel, status, deliveredBy };
}

test("o cartao do KDS le a MESMA regra, em toda a matriz", () => {
  let n = 0;
  for (const caso of matriz()) {
    n += 1;
    const ticket = {
      id: "t-1",
      orderId: "o-1",
      status: "READY",
      order: {
        origin: caso.origin,
        channel: caso.channel,
        status: caso.status,
        channelLink: caso.deliveredBy ? { deliveredBy: caso.deliveredBy } : null,
      },
    };
    assert.equal(
      needsChannelReadySignal(ticket),
      channelReadySignalApplies(caso),
      `o KDS diverge da regra em ${JSON.stringify(caso)}`,
    );
  }
  assert.equal(n, 4 * 4 * 7 * 3, "matriz encolheu sem ninguem decidir");

  // Sem pedido na resposta o ticket e da casa: nada a avisar.
  assert.equal(needsChannelReadySignal({ id: "t", orderId: "o" }), false);
});

test("a LINHA da Central oferece o aviso exatamente onde a regra manda", () => {
  /*
   * A LINHA E LEITURA DE ESTADO; O COMANDO MORA ONDE O OPERADOR AGE.
   *
   * `channelReadySignalApplies` responde "qual comando falta neste pedido" e
   * governa o BOTAO — no cartao do passe e na barra do detalhe. A linha da
   * Central nem sempre repete esse verbo: em `awaitDispatch` ela ja diz
   * "Aguardando despacho" enquanto o detalhe oferece "Saiu para entrega".
   *
   * Em ENTREGA COLETADA PELO iFOOD o mockup aprovado — a lei visual — escolhe
   * a mesma forma: faixa "Pronto · aguardando entregador do iFood", linha
   * "Aguardando entregador", e no detalhe deste caso nenhum botao, so a nota
   * da coleta. "Avisar o iFood" ele reserva para a RETIRADA. Uma rodada
   * anterior inverteu isso e pos o verbo na linha; o mockup vence.
   */
  const linha = (caso, externalStatus = "CONFIRMED") =>
    orderNextAction({
      order: {
        origin: caso.origin,
        channel: caso.channel,
        status: "READY",
        delivery: null,
        channelLink: { externalStatus },
      },
      deliveredBy: caso.deliveredBy,
    });

  // RETIRADA e CONSUMO NO LOCAL: o mockup escreve o verbo na propria linha.
  assert.equal(linha({ origin: "IFOOD", channel: "TAKEAWAY" }).kind, "notifyPartner");
  assert.equal(linha({ origin: "IFOOD", channel: "DINE_IN" }).kind, "notifyPartner");
  assert.equal(
    linha({ origin: "IFOOD", channel: "TAKEAWAY" }).tone,
    "brand",
  );

  // ENTREGA COLETADA PELO iFOOD: estado, como no mockup — e nunca o verbo.
  const coleta = linha({
    origin: "IFOOD",
    channel: "DELIVERY",
    deliveredBy: "IFOOD",
  });
  assert.equal(
    coleta.kind,
    "awaitCourier",
    'a linha contradiz o mockup: la ela diz "Aguardando entregador"',
  );
  assert.equal(coleta.tone, "info");
  // E nem antes nem depois do aviso ela muda de ideia: o estado e o mesmo.
  assert.equal(
    linha({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }, null)
      .kind,
    "awaitCourier",
  );

  // Fora dela, NUNCA — em frota propria o comando e o despacho.
  assert.equal(
    linha({ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }).kind,
    "awaitDispatch",
  );
  assert.equal(
    linha({ origin: "IFOOD", channel: "DELIVERY" }).kind,
    "awaitUnknown",
  );
  assert.equal(
    linha({ origin: "PUBLIC_LINK", channel: "TAKEAWAY" }).kind,
    "pickedUp",
  );
  assert.equal(linha({ origin: "INTERNAL", channel: "DINE_IN" }).kind, "serveTable");

  // Ja avisado, lido do SERVIDOR: o aviso nao e oferecido duas vezes, e a
  // linha passa a dizer QUEM esta esperando.
  assert.equal(
    linha({ origin: "IFOOD", channel: "TAKEAWAY" }, "READY_TO_PICKUP").kind,
    "awaitCustomer",
  );
});

test("o BOTAO do aviso continua existindo onde a regra manda, inclusive na coleta", () => {
  /*
   * A guarda contra a cura virar doenca. A linha deixou de dizer o verbo em
   * `awaitCourier` — mas isso e sobre a LINHA, e nao pode virar "o comando
   * sumiu": a regra compartilhada, que governa o cartao do passe e a barra do
   * detalhe, continua mandando avisar quando o iFood coleta. Se um dia ela
   * mudar, quem muda decide de proposito, e nao de carona.
   */
  assert.equal(
    channelReadySignalApplies({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "READY",
      deliveredBy: "IFOOD",
    }),
    true,
    "o aviso saiu da entrega coletada pelo iFood sem ninguem decidir",
  );
});

test("a linha nunca oferece o aviso onde a regra o proibe, em toda a matriz", () => {
  for (const caso of matriz()) {
    const acao = orderNextAction({
      order: {
        origin: caso.origin,
        channel: caso.channel,
        status: caso.status,
        delivery: null,
        channelLink: { externalStatus: "CONFIRMED" },
      },
      deliveredBy: caso.deliveredBy,
    });
    if (acao.kind !== "notifyPartner") continue;
    assert.equal(
      channelReadySignalApplies(caso),
      true,
      `a linha oferece "Avisar o iFood" fora da regra: ${JSON.stringify(caso)}`,
    );
  }
});

test("a barra do detalhe decide pela regra compartilhada, nao por condicao propria", () => {
  // O import e a chamada: renomear variavel local nao quebra este contrato,
  // reescrever a regra na mao quebra.
  assert.match(
    detailPanel,
    /import\s*\{[^}]*\bchannelReadySignalApplies\b[^}]*\}\s*from\s*"[^"]*kds-pass-release"/,
    "o detalhe parou de importar a regra compartilhada",
  );
  assert.match(detailPanel, /channelReadySignalApplies\(\{/);

  // E NAO pode ter voltado a escrever a condicao por conta propria.
  const gate = detailPanel.slice(
    detailPanel.indexOf("const canNotifyReady ="),
    detailPanel.indexOf("const canDispatchOrder ="),
  );
  assert.ok(gate.length > 0, "o gate do aviso sumiu do detalhe");
  assert.doesNotMatch(
    gate,
    /order\.channel === "TAKEAWAY"/,
    "a condicao voltou a ser escrita a mao no detalhe",
  );
  assert.doesNotMatch(gate, /deliveredBy === "IFOOD"/);
  // O gate de agendado continua fora da regra compartilhada, e de proposito:
  // ele e do relogio, nao do canal.
  assert.match(gate, /!preparationNotDue/);
});
