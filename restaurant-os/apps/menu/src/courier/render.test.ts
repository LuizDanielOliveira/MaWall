import assert from "node:assert/strict";
import test from "node:test";

import {
  parseRunView,
  type CommandKind,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import semValor from "./fixtures/run-sem-valor.json" with { type: "json" };
import fixture from "./fixtures/run.json" with { type: "json" };
import { esc, focusSelectors, renderApp, renderGone } from "./render.ts";
import {
  buildEnvelope,
  CODE_FIELD_MAXLENGTH,
  initialState,
  reduce,
  type AppState,
} from "./state.ts";

/*
 * O CONTRATO DA VIEW, lido no HTML como texto — a mesma estrategia dos testes
 * de comportamento da loja. O que se prende aqui e o que o dono pediu por
 * escrito: sem preco de item, historico sem nome/telefone/endereco, botoes so
 * na parada ativa e so quando o servidor os libera, e a tela "Vencido" com o
 * telefone do cache local.
 */

const SP = "America/Sao_Paulo";
const view: CourierRunView = parseRunView(fixture);
const env = (nowPerf = 1000) => ({ nowPerf, timeZone: SP });
const nbsp = (text: string) => text.replace(/ /g, " ");

function ready(
  base: CourierRunView = view,
  patch: Partial<AppState> = {},
): AppState {
  return {
    ...reduce(initialState(), {
      type: "snapshot",
      view: base,
      receivedAt: 1000,
      generation: 0,
      startedEpoch: 0,
    }),
    ...patch,
  };
}

/**
 * O MESMO "ready", com um comando EM VOO — o antigo `busy: "<acao>:<id>"`.
 * Desde Entregas V3 o ocupado nao e campo: e derivado do comando que o toque
 * pos em `commands`, e e isso que o teste monta.
 */
function tocado(
  base: CourierRunView,
  kind: CommandKind,
  deliveryId: string,
  patch: Partial<AppState> = {},
): AppState {
  const state = ready(base);
  return {
    ...reduce(state, {
      type: "command-start",
      envelope: buildEnvelope(
        state,
        { kind, deliveryId, body: null },
        "intent-render",
      ),
    }),
    ...patch,
  };
}

function withStops(
  base: CourierRunView,
  mutate: (stop: CourierStop, index: number) => CourierStop,
): CourierRunView {
  return { ...base, run: { ...base.run, stops: base.run.stops.map(mutate) } };
}

const allReported = withStops(view, (stop, index) => ({
  ...stop,
  courierReportedDeliveredAt:
    [
      "2026-09-18T22:51:00.000Z",
      "2026-09-18T23:01:00.000Z",
      "2026-09-18T23:05:00.000Z",
    ][index] ?? null,
  canArrive: false,
  canDeliver: false,
}));

const count = (html: string, needle: string | RegExp) =>
  typeof needle === "string"
    ? html.split(needle).length - 1
    : (html.match(needle) ?? []).length;

const PII = [
  "Marina Lopes",
  "Rafael Guimarães",
  "Dona Cleusa",
  "Rua Harmonia",
  "Rua dos Pinheiros",
  "Rua Aspicuelta",
  "99876-1041",
  "98765-1042",
  "97654-1045",
];

test("Agora prioriza paradas a fazer sem mudar a sequência operacional", () => {
  const html = nbsp(renderApp(ready(), env()));
  assert.ok(html.includes("Cantina da Vila · Pinheiros"));
  assert.ok(html.includes('<p class="crun-hd__name">João Pedro</p>'));
  // V3-UX08 (4.7): a relatada e "entregue" (ver `model.test.ts`).
  assert.ok(html.includes("Em rota · 2 a entregar · 1 entregue"));
  assert.ok(
    html.includes('<nav class="crun-nav" aria-label="Seções do portal">'),
  );
  assert.ok(
    html.includes('href="#agora" data-tab="agora" aria-current="page"'),
  );
  assert.deepEqual(
    [...html.matchAll(/class="crun-stop[^"]*" data-state="([a-z]+)"/g)].map(
      (match) => match[1],
    ),
    ["active", "next", "reported"],
  );
  assert.ok(html.includes("<b>2 de 3</b><span>·</span><b>#D-1042</b>"));
});

/*
 * A PARADA RELATADA AINDA E UMA PARADA.
 *
 * Ele toca "Entreguei" de luva, no sol, andando — e as vezes no cartao errado.
 * Esconder endereco e telefone ali tirava do mapa mental dele exatamente para
 * onde ele tem de ir, e o unico desfecho que a Central oferece para aquele
 * cartao e a baixa com dinheiro: nao ha como desfazer. Enquanto o operador nao
 * baixa (`deliveredAt === null`) a parada continua ATIVA — endereco, bairro e
 * "Ligar" ficam. Botao nenhum, e a marca do relato continua na cara do cartao.
 */
const reportedCard = (html: string) =>
  html.slice(
    html.indexOf('data-state="reported"'),
    html.indexOf("</article>", html.indexOf('data-state="reported"')),
  );

test("relatada e nao baixada: a marca do relato fica, o endereco e o 'Ligar' tambem", () => {
  const html = renderApp(ready(), env());
  assert.ok(
    html.includes(
      'data-state="reported" aria-label="Parada 1, relatada como entregue"',
    ),
  );
  const card = reportedCard(html);
  assert.ok(card.includes("Entrega registrada 19:51"));
  // V3-UX08 (4.7): a entrega fechou no toque; o eixo que falta e o do
  // dinheiro. "o restaurante confirma" pedia uma confirmacao de entrega que
  // nao existe mais. A marca continua na cara do cartao.
  assert.ok(card.includes("aguardando recolhimento"));
  assert.ok(
    card.includes("Rua Aspicuelta, 88 · apto 31"),
    "para onde ir continua na tela",
  );
  assert.ok(card.includes("Vila Madalena"));
  assert.ok(
    card.includes(
      'href="tel:+5511998761041" aria-label="Ligar para Marina Lopes"',
    ),
  );
  // Consultar a viagem continua disponível; relatar ou dar baixa novamente não.
  assert.doesNotMatch(card, /data-action="(?:arrive|deliver|return)"/);
  assert.equal(
    card.includes("crun-stop__items"),
    false,
    "a conferencia da sacola ja passou",
  );
  assert.equal(card.includes("crun-stop__pay"), false, "o pagamento tambem");
});

test("baixada pelo operador, a parada vira historico: sem endereco e sem telefone", () => {
  const baixada = withStops(view, (stop) =>
    stop.deliveryId === "del-1041"
      ? {
          ...stop,
          status: "DELIVERED",
          deliveredAt: "2026-09-18T22:55:00.000Z",
          // `settled` E O QUE DIZ "O RESTAURANTE CONFERIU", desde 19/09/2026.
          // Antes o par status+deliveredAt bastava, porque so a baixa do
          // operador os produzia; agora o toque do motoboy tambem produz os
          // dois, e so este campo separa os dois fatos. A asserção nao mudou:
          // mudou o que e preciso montar para que ela seja verdade.
          settled: true,
        }
      : stop,
  );
  const card = reportedCard(renderApp(ready(baixada), env()));
  assert.ok(card.includes("Entregue 19:51"));
  assert.ok(card.includes("Vila Madalena · acerto confirmado pela loja"));
  assert.equal(card.includes("Rua Aspicuelta"), false);
  assert.equal(card.includes("tel:"), false);
  assert.doesNotMatch(card, /data-action="(?:arrive|deliver|return)"/);
});

/*
 * A PROVA DA ETAPA "O BOLSO TEM NOME" (19/09/2026).
 *
 * Desde que o toque do motoboy marca a entrega, a parada relatada chega na
 * tela dele com `status: "DELIVERED"` e `deliveredAt` preenchidos — o estado
 * que, ate ontem, SO a baixa do operador produzia. Se a tela continuasse
 * deduzindo "o restaurante conferiu" desses dois campos, ela colapsaria o
 * cartao no segundo do toque e escreveria "acerto confirmado pela loja" sobre
 * dinheiro que ainda esta no bolso de quem esta lendo. Este caso roda VERMELHO
 * contra a deducao antiga e e o unico que o fixture nao cobre, porque o
 * fixture nasceu num mundo onde esse estado nao existia.
 */
test("o toque do motoboy marca a entrega e NAO diz que o restaurante conferiu", () => {
  const tocada = withStops(view, (stop) =>
    stop.deliveryId === "del-1041"
      ? {
          ...stop,
          status: "DELIVERED",
          deliveredAt: "2026-09-18T22:51:00.000Z",
          settled: false,
        }
      : stop,
  );
  const card = reportedCard(renderApp(ready(tocada), env()));
  // V3-UX08 (4.7): a marca do relato e o eixo do dinheiro.
  assert.ok(card.includes("aguardando recolhimento"), card);
  assert.equal(card.includes("acerto confirmado pela loja"), false);
  // E o para-onde-ir continua na tela: a comida pode estar na mochila.
  assert.ok(card.includes("Rua Aspicuelta, 88 · apto 31"));
  assert.ok(card.includes('href="tel:+5511998761041"'));
  assert.ok(card.includes("Cheguei 19:49"));
});

test("Cheguei e Entreguei so na parada ativa, e so quando canArrive/canDeliver", () => {
  const html = renderApp(ready(), env());
  assert.equal(count(html, 'data-action="arrive"'), 1);
  assert.equal(count(html, 'data-action="deliver"'), 1);
  assert.ok(html.includes('data-action="deliver" data-id="del-1042"'));
  // A proxima (del-1045) tem canDeliver false no fixture e nao ganha botao;
  // e mesmo que o servidor liberasse, o desenho so age na ativa.
  const liberada = withStops(view, (stop) =>
    stop.deliveryId === "del-1045"
      ? { ...stop, canArrive: true, canDeliver: true }
      : stop,
  );
  const html2 = renderApp(ready(liberada), env());
  assert.equal(count(html2, 'data-action="deliver"'), 1);
  assert.equal(
    html2.includes('data-action="deliver" data-id="del-1045"'),
    false,
  );
  assert.equal(
    html2.includes('data-action="arrive" data-id="del-1045"'),
    false,
  );
  // canDeliver false na ativa: sem Entreguei.
  const semEntrega = withStops(view, (stop) =>
    stop.deliveryId === "del-1042" ? { ...stop, canDeliver: false } : stop,
  );
  assert.equal(
    count(renderApp(ready(semEntrega), env()), 'data-action="deliver"'),
    0,
  );
});

test("depois de 'Cheguei' o botao vira o carimbo e sobra so 'Entreguei'", () => {
  const arrived = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  const html = renderApp(ready(arrived), env());
  assert.ok(html.includes('data-state="arrived"'));
  assert.ok(html.includes("Na porta"));
  assert.ok(html.includes("Cheguei às 20:02"));
  assert.equal(count(html, 'data-action="arrive"'), 0);
  assert.equal(count(html, 'data-action="deliver"'), 1);
});

test("com a acao em voo os botoes ficam desabilitados e a parada NAO muda", () => {
  const html = renderApp(tocado(view, "deliver", "del-1042"), env());
  assert.ok(
    html.includes(
      'data-action="deliver" data-id="del-1042" disabled aria-busy="true"',
    ),
  );
  assert.ok(html.includes('data-action="arrive" data-id="del-1042" disabled'));
  assert.ok(
    html.includes('data-state="active"'),
    "sem estado otimista: continua 'a caminho'",
  );
});

test("itens sem preco; o unico valor no cartao e a linha de pagamento na porta", () => {
  const html = nbsp(renderApp(ready(), env()));
  const items =
    html.match(/<ul class="crun-stop__items"[^>]*>.*?<\/ul>/g) ?? [];
  assert.equal(items.length, 2, "duas paradas abertas com itens");
  for (const list of items) assert.equal(list.includes("R$"), false);
  assert.ok(
    html.includes("<li>2x Marmita P</li><li>Guaraná 2 L</li><li>Farofa</li>"),
  );
  assert.ok(
    html.includes(
      '<b>Dinheiro</b> <strong class="crun-payment-value">R$ 84,90</strong></p><p>troco para R$ 100,00',
    ),
  );
  // R$ 129,90: o valor desta parada subiu acima de R$ 100,00 na porta quando a
  // fixture passou a carregar `requiresCode` (19/09/2026) — e e exatamente
  // esse limite que faz o servidor exigir o codigo (`LIMITE_NA_PORTA_CENTS`).
  assert.ok(
    html.includes(
      '<b>Cartão na entrega</b> <strong class="crun-payment-value">R$ 129,90</strong>',
    ),
  );
  // A relatada (ja pago) nao mostra linha nenhuma.
  assert.equal(html.includes("Já pago"), false);
});

test("'Ligar' e um tel: real com o nome do cliente; sem telefone o botao some", () => {
  const html = renderApp(ready(), env());
  assert.ok(
    html.includes(
      'href="tel:+5511987651042" aria-label="Ligar para Rafael Guimarães"',
    ),
  );
  const semTelefone = withStops(view, (stop) => ({ ...stop, phone: null }));
  const noCustomerPhones = renderApp(ready(semTelefone), env());
  assert.equal(noCustomerPhones.includes('aria-label="Ligar para'), false);
  assert.ok(
    noCustomerPhones.includes('href="tel:+551138152040"'),
    "o contato da loja continua disponível",
  );
});

test("o retorno so existe com canReturn, no fluxo antes das entregas finalizadas", () => {
  assert.equal(renderApp(ready(), env()).includes('class="crun-ret"'), false);
  const due: CourierRunView = {
    ...allReported,
    serverNow: "2026-09-18T23:09:00.000Z",
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
    },
  };
  const html = renderApp(ready(due), env());
  assert.ok(
    html.includes(
      '<section class="crun-ret" data-state="return" tabindex="-1">',
    ),
  );
  assert.ok(html.includes("Volta prevista"));
  assert.ok(html.includes('<span class="crun-hero">20:14</span>'));
  assert.ok(html.includes("9 min da última parada (Pinheiros) até a loja"));
  assert.ok(html.includes('data-action="return"'));
  assert.ok(html.includes("Toque quando chegar na loja"));
  assert.equal(
    html.includes("Relatado"),
    false,
    "sem relato, a palavra 'Relatado' nao existe",
  );
  assert.ok(html.includes("Voltando"));
  assert.ok(
    html.indexOf('class="crun-main"') < html.indexOf('class="crun-ret"'),
  );
  assert.ok(
    html.indexOf('class="crun-ret"') < html.indexOf('class="crun-stops"'),
  );
  assert.equal(html.includes("crun-foot"), false);
});

test("sem parada nenhuma nao ha Voltei para mandar — o botao some", () => {
  const vazia: CourierRunView = {
    ...view,
    run: {
      ...view.run,
      stops: [],
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
    },
  };
  const html = renderApp(ready(vazia), env());
  assert.ok(
    html.includes("crun-ret"),
    "o cartao do retorno continua dizendo a hora",
  );
  assert.equal(html.includes('data-action="return"'), false);
});

test("atrasado: tom de perigo, 'Passou N min' a partir de serverNow + tempo decorrido", () => {
  const late: CourierRunView = {
    ...allReported,
    serverNow: "2026-09-18T23:26:00.000Z",
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
      returnLate: true,
    },
  };
  const html = renderApp(ready(late), env(1000));
  // V3-UX07 (incremento 7): o cartao atrasado deixou de ser regiao viva — o
  // "Passou N min" anda a cada redesenho e o cartao era relido a cada minuto.
  assert.ok(
    html.includes('<section class="crun-ret" data-state="late" tabindex="-1">'),
  );
  assert.ok(html.includes("Retorno atrasado"));
  assert.ok(html.includes("Volta prevista 20:14"));
  assert.ok(html.includes("Passou 12 min do previsto"));
  assert.ok(html.includes("O restaurante está esperando sua confirmação."));
  // Dois minutos depois sem nova leitura: o numero anda com o relogio do servidor.
  assert.ok(
    renderApp(ready(late), env(1000 + 2 * 60_000)).includes(
      "Passou 14 min do previsto",
    ),
  );
});

test("depois de 'Voltei' a nota diz a hora do relato; confirmado, a do retorno", () => {
  const reported: CourierRunView = {
    ...allReported,
    run: {
      ...allReported.run,
      canReturn: false,
      courierReportedReturnAt: "2026-09-18T23:12:00.000Z",
    },
  };
  const html = renderApp(ready(reported), env());
  // V3-UX08 (4.7): "retorno informado" (presenca relatada) e "aguardando
  // recolhimento" (o gesto da loja), e nao "o restaurante confirma".
  assert.ok(html.includes("Retorno informado · aguardando recolhimento"));
  assert.equal(html.includes("Em rota ·"), false);
  assert.ok(
    html.includes("Retorno informado às 20:12 · aguardando recolhimento"),
  );
  assert.equal(html.includes('data-action="return"'), false);
  // O estado fica na caixa: e por ele que o portao confirma, de fora, que o
  // POST do retorno foi aceito.
  assert.ok(
    html.includes(
      '<section class="crun-ret" data-state="reported" tabindex="-1">',
    ),
  );
  const confirmed: CourierRunView = {
    ...reported,
    run: { ...reported.run, returnedAt: "2026-09-18T23:15:00.000Z" },
  };
  const depois = renderApp(ready(confirmed), env());
  assert.ok(depois.includes("Corrida recolhida às 20:15"));
  assert.ok(depois.includes('data-state="confirmed"'));
});

test("o relato de retorno encerra o atraso e impede repetir Voltei enquanto a loja confirma", () => {
  const reported: CourierRunView = {
    ...allReported,
    serverNow: "2026-09-18T23:26:00.000Z",
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
      returnLate: true,
      courierReportedReturnAt: "2026-09-18T23:12:00.000Z",
    },
  };
  const html = renderApp(ready(reported), env(1000 + 10 * 60000));
  assert.ok(
    html.includes(
      '<section class="crun-ret" data-state="reported" tabindex="-1">',
    ),
  );
  // V3-UX08 (4.7): os mesmos fatos, nos eixos certos.
  assert.ok(html.includes("Aguardando recolhimento"));
  assert.ok(html.includes("Seu retorno foi informado"));
  assert.equal(html.includes("Hora de voltar à loja"), false);
  assert.ok(
    html.includes("Retorno informado às 20:12 · aguardando recolhimento"),
  );
  assert.doesNotMatch(
    html,
    /data-action="return"|Passou \d+ min|Retorno atrasado|Volta prevista|O restaurante está esperando sua confirmação/,
    "a espera da loja não prolonga nem repete uma ação já relatada",
  );
  const confirmed: CourierRunView = {
    ...reported,
    courier: { ...reported.courier, status: "AVAILABLE" },
    run: {
      ...reported.run,
      canReturn: false,
      returnLate: false,
      returnedAt: "2026-09-18T23:15:00.000Z",
    },
  };
  const after = renderApp(ready(confirmed), env());
  assert.ok(
    after.includes(
      '<section class="crun-ret" data-state="confirmed" tabindex="-1">',
    ),
  );
  assert.ok(after.includes("Corrida recolhida às 20:15"));
  assert.doesNotMatch(
    after,
    /data-action="return"|Aguardando confirmação da loja|Volta prevista/,
  );
});

test("Hoje: sem PII nenhuma — so codigo, bairro, horarios, km e valor", () => {
  const html = nbsp(renderApp(ready(view, { tab: "hoje" }), env()));
  for (const secret of PII)
    assert.equal(html.includes(secret), false, `${secret} vazou para Hoje`);
  assert.equal(
    html.includes("Dinheiro"),
    false,
    "pagamento na porta nao entra no historico",
  );
  assert.ok(html.includes("<b>#D-1038</b><span>Pinheiros</span>"));
  assert.ok(html.includes("19:31 → 19:52"));
  assert.ok(html.includes("<b>R$ 7,38</b><span>4,1 km</span>"));
  assert.ok(html.includes('<li data-pay="pending">'));
  assert.ok(html.includes("<b>sem valor</b><span>— km</span>"));
  assert.ok(html.includes("Entregas de hoje<span>saiu → entregue</span>"));
});

test("uma linha do historico sem hora de saida nao derruba a tela", () => {
  // `dispatchedAt` e NULAVEL no servidor (`CourierPortalHistoryItem`): uma
  // linha assim em trinta dias nao pode apagar a rota nem a aba "Hoje".
  const semSaida: CourierRunView = {
    ...view,
    history: [
      { ...view.history[0]!, dispatchedAt: null },
      ...view.history.slice(1),
    ],
  };
  const agora = renderApp(ready(semSaida), env());
  assert.ok(agora.includes('data-phase="ready"'));
  assert.ok(agora.includes("Rafael Guimarães"), "as paradas continuam na tela");
  const hoje = nbsp(renderApp(ready(semSaida, { tab: "hoje" }), env()));
  assert.ok(
    hoje.includes('<span class="crun-big">7</span>'),
    "os totais continuam",
  );
  assert.ok(
    hoje.includes("<b>#D-1035</b>"),
    "as outras entregas continuam listadas",
  );
});

test("Hoje: pagamento como o servidor devolve — modelo, PARCIAL, pendentes e MOTIVO", () => {
  const html = nbsp(renderApp(ready(view, { tab: "hoje" }), env()));
  /*
   * COPIA TROCADA NO 6.7 (V3-FIN07), com o servidor: `delivered` passou a
   * contar a entrega FEITA (o toque ou a baixa), nao a acertada — "entregas
   * confirmadas" dizia uma conferencia que o numero nao exige mais. E a
   * relatada ja esta no total e no ganho: "+3 ... entram quando o
   * restaurante confirmar" prometia um acrescimo que nao vem. O que ela ainda
   * espera e o acerto do dinheiro com a loja, e e isso que a linha diz agora.
   * A prova do comportamento novo esta em `recibo.test.ts` (V3-FIN07).
   */
  assert.ok(
    html.includes(
      '<span class="crun-big">7</span><span class="crun-lbl">entregas feitas</span>',
    ),
  );
  assert.ok(
    html.includes(
      '<span class="crun-big">31,4 km</span><span class="crun-lbl">de rota prevista</span>',
    ),
  );
  assert.ok(html.includes("3 ainda sem acerto com a loja"));
  assert.equal(html.includes("restaurante confirmar"), false);
  // `centsCalculados` NAO e o total do periodo, e o kicker colado no numero
  // diz isso: sem "até agora" o heroi anuncia como fechado um valor que ainda
  // tem entrega de fora.
  assert.ok(html.includes("Seu pagamento até agora · por km de rota prevista"));
  assert.ok(html.includes('data-pay="money"'));
  assert.ok(html.includes("R$ 56,52"));
  assert.ok(html.includes("6 entregas com valor · 1 ainda sem"));
  assert.ok(html.includes("1 entrega ainda sem valor"));
  assert.ok(
    html.includes(
      "A distância desta entrega ainda não foi medida — o valor sai quando a rota for registrada.",
    ),
  );
  assert.ok(html.includes("Quem fecha esse valor é o restaurante."));
});

/*
 * O TESTE DE FIACAO DO HEROI — e o defeito que o dono fotografou.
 *
 * Entregador recem-cadastrado, tres entregas concluidas, modelo de pagamento
 * nao definido: o servidor devolve `estado: 'nada'`, sem campo de centavos
 * nenhum, e com o motivo por extenso. O heroi imprimia `formatMoney(pay.cents)`
 * sem condicional e a tela abria em "R$ 0,00" — o primeiro numero que a pessoa
 * ve, e um numero que o servidor nunca disse.
 *
 * Este teste le o HTML RENDERIZADO, nao a funcao pura: se o render voltar a
 * chamar o formatador de moeda neste estado — ou deixar de chamar `payBlock` —
 * o "R$" reaparece aqui e o teste cai. Funcao pura testada e nunca chamada e
 * exatamente o modo de falhar que este arquivo existe para pegar.
 */
test("Hoje: com NADA calculado o heroi NAO imprime moeda — diz o motivo e de quem e a acao", () => {
  const nada = parseRunView(semValor);
  const html = nbsp(renderApp(ready(nada, { tab: "hoje" }), env()));
  assert.equal(
    html.includes("R$"),
    false,
    "nenhuma moeda pode sair nesta tela: o servidor nao mandou centavos",
  );
  assert.ok(html.includes('<div class="crun-pay" data-pay="reason">'));
  assert.ok(
    html.includes(
      '<span class="crun-hero crun-hero--txt">Ainda sem valor</span>',
    ),
  );
  assert.ok(
    html.includes("Seu pagamento</span>"),
    "sem modelo, o kicker nao diz 'sem modelo definido'",
  );
  assert.ok(html.includes("3 entregas esperando valor"));
  // A nota repete a conta e traz a frase do servidor, mais quem resolve.
  assert.ok(html.includes("3 entregas ainda sem valor"));
  assert.ok(
    html.includes("Forma de pagamento não definida para este entregador."),
  );
  assert.ok(
    html.includes(
      "Quem fecha esse valor é o restaurante. Não é erro seu, e não há nada para fazer por aqui.",
    ),
  );
  // As tres entregas continuam na lista, cada uma dizendo "sem valor".
  assert.equal(count(html, "<b>sem valor</b>"), 3);
  // "entregas feitas" desde o 6.7 (V3-FIN07): ver o caso do PARCIAL acima.
  assert.ok(
    html.includes(
      '<span class="crun-big">3</span><span class="crun-lbl">entregas feitas</span>',
    ),
  );
});

test("Hoje: periodo fechado imprime o total; periodo sem entrega nenhuma imprime R$ 0,00", () => {
  const completo = (cents: number, calculadas: number): CourierRunView => ({
    ...view,
    today: {
      ...view.today,
      pay: {
        model: "PER_KM",
        estado: "completo",
        cents,
        calculadas,
        pendentes: 0,
        motivos: [],
      },
    },
  });
  const fechado = nbsp(
    renderApp(ready(completo(5652, 7), { tab: "hoje" }), env()),
  );
  assert.ok(fechado.includes("Seu pagamento · por km de rota prevista"));
  assert.ok(fechado.includes("R$ 56,52"));
  assert.ok(fechado.includes("7 entregas com valor"));
  assert.equal(
    fechado.includes("crun-note"),
    false,
    "sem pendente nao ha nota",
  );
  // Zero entrega vale zero DE VERDADE — este e o unico zero que se imprime.
  const vazio = nbsp(renderApp(ready(completo(0, 0), { tab: "hoje" }), env()));
  assert.ok(vazio.includes("R$ 0,00"));
  assert.ok(vazio.includes("Nenhuma entrega neste período."));
});

test("Hoje: as horas e o dia seguem o fuso da FILIAL quando a view o traz", () => {
  // Filial em Sao Paulo, aparelho em Toquio. Sem o fuso da filial a lista sairia
  // pelo relogio do celular — e a entrega das 19:52 de SP viraria "amanha".
  const comFuso: CourierRunView = {
    ...view,
    branch: { ...view.branch, timezone: "America/Sao_Paulo" },
  };
  const html = nbsp(
    renderApp(ready(comFuso, { tab: "hoje" }), {
      nowPerf: 1000,
      timeZone: "Asia/Tokyo",
    }),
  );
  assert.ok(html.includes("19:31 → 19:52"));
  assert.ok(
    html.includes("<b>#D-1029</b>"),
    "as quatro entregas de hoje continuam na lista",
  );
  // Fuso que o navegador nao conhece nao derruba a tela: vale o do aparelho.
  const torto: CourierRunView = {
    ...view,
    branch: { ...view.branch, timezone: "Nao/Existe" },
  };
  const plano = nbsp(renderApp(ready(torto, { tab: "hoje" }), env()));
  assert.ok(plano.includes('data-phase="ready"'));
  assert.ok(plano.includes("19:31 → 19:52"));
});

test("Hoje: 7 dias troca os numeros, a janela e o titulo", () => {
  const html = nbsp(
    renderApp(ready(view, { tab: "hoje", period: "days7" }), env()),
  );
  assert.ok(html.includes('data-period="days7" aria-pressed="true"'));
  assert.ok(html.includes('<span class="crun-big">41</span>'));
  assert.ok(html.includes("176,9 km"));
  assert.ok(html.includes("12 a 18 de setembro"));
  assert.ok(html.includes("R$ 318,42"));
  assert.ok(html.includes("Últimos 7 dias"));
  assert.ok(html.includes("Vila Madalena · qua 16"));
});

test("Posicao: interruptor opt-in, fatos do desenho e o frescor vindo do servidor", () => {
  const off = renderApp(ready(view, { tab: "posicao" }), env());
  assert.ok(off.includes('role="switch" aria-checked="false"'));
  assert.ok(off.includes("Desligado · o restaurante não vê onde você está."));
  assert.ok(
    off.includes(
      "Localização, precisão e hora da leitura do aparelho, a cada 30 s.",
    ),
  );
  assert.ok(
    off.includes(
      "Cantina da Vila · Pinheiros, no mapa de entregas — e só enquanto a posição tiver menos de 3 min.",
    ),
  );
  assert.ok(
    off.includes(
      "A última posição e a hora dela. Para guardar o trajeto, ative separadamente o registro abaixo.",
    ),
  );
  assert.ok(
    off.includes(
      "Ao ocultar ou fechar esta página, ao desligar aqui ou quando o link vencer.",
    ),
  );
  assert.ok(
    off.includes(
      "O restaurante também vê a hora em que você abriu este link pela última vez",
    ),
  );

  const on = renderApp(
    ready(view, {
      tab: "posicao",
      position: { consent: true, status: "sent", lastSentAt: 1000 },
    }),
    env(13_000),
  );
  assert.ok(on.includes('role="switch" aria-checked="true"'));
  assert.ok(on.includes("Enviando · última posição há 12 s"));
  assert.ok(on.includes('class="crun-dot crun-dot--live"'));
});

test("Posicao: cada situacao tem a frase honesta", () => {
  const at = (status: AppState["position"]["status"], consent = true) =>
    renderApp(
      ready(view, {
        tab: "posicao",
        position: { consent, status, lastSentAt: null },
      }),
      env(),
    );
  assert.ok(at("failed").includes("Tentando de novo em 30 s."));
  assert.ok(at("locating").includes("Localizando o aparelho…"));
  // Negada e sem suporte DESLIGAM o interruptor (app.ts): a frase que explica
  // por que ele desligou tem de aparecer com o interruptor desligado.
  const denied = at("denied", false);
  assert.ok(denied.includes('role="switch" aria-checked="false"'));
  assert.ok(denied.includes("não deu permissão de localização"));
  assert.ok(
    at("unsupported", false).includes(
      "Este navegador não compartilha localização.",
    ),
  );
});

test("Vencido: pede outro link e liga para a filial do cache local — sem cache, sem telefone", () => {
  const gone = reduce(ready(), { type: "gone" });
  const html = renderApp(gone, env());
  assert.ok(html.includes('data-phase="gone"'));
  assert.ok(html.includes("Este link não vale mais"));
  assert.ok(
    html.includes(
      "Ele venceu ou o restaurante gerou outro. Peça um link novo — ele chega pelo WhatsApp, como este.",
    ),
  );
  assert.ok(html.includes('href="tel:+551138152040"'));
  assert.ok(html.includes("Ligar para Cantina da Vila · Pinheiros"));
  assert.ok(html.includes("(11) 3815-2040"));
  assert.ok(
    html.includes(
      "Telefone guardado neste aparelho da última vez que o link abriu.",
    ),
  );
  for (const secret of PII) assert.equal(html.includes(secret), false);

  const semCache = renderGone(initialState());
  assert.equal(semCache.includes("tel:"), false);
  assert.ok(
    semCache.includes("Peça outro link pelo WhatsApp que mandou este."),
  );
});

test("falha na primeira leitura: frase por tipo e botao de tentar de novo", () => {
  const rate = reduce(initialState(), { type: "load-failed", kind: "rate" });
  const html = renderApp(rate, env());
  assert.ok(
    html.includes("Muitas tentativas. Espere um minuto e tente de novo."),
  );
  assert.ok(html.includes('data-action="retry"'));
  const loading = renderApp(initialState(), env());
  assert.ok(
    loading.includes('role="status" aria-live="polite">Carregando sua rota…'),
  );
});

test("aviso de rede sobre a tela viva, com botao para fechar", () => {
  /*
   * Entregas V3 3.6: a rede caida e ESTADO DA CONEXAO e tem faixa propria
   * (`data-key="conn"`), separada do aviso da pagina. A rota continua na
   * tela; o aviso fechavel continua existindo para as outras falhas.
   */
  const stale = reduce(ready(), { type: "load-failed", kind: "network" });
  const html = renderApp(stale, env());
  assert.ok(
    html.includes(
      '<p class="crun-conn" data-key="conn" data-state="offline" aria-live="polite">Sem conexão — mostrando a última leitura</p>',
    ),
  );
  assert.equal(count(html, 'class="crun-notice"'), 0);
  assert.ok(html.includes("Rafael Guimarães"), "a rota continua na tela");
  const fora = renderApp(
    reduce(ready(), { type: "load-failed", kind: "unavailable" }),
    env(),
  );
  assert.ok(
    fora.includes('class="crun-notice" data-tone="error" role="alert"'),
  );
  assert.ok(fora.includes('data-action="dismiss" aria-label="Fechar aviso"'));
});

test("texto do servidor nunca vira markup", () => {
  const hostile = withStops(view, (stop) => ({
    ...stop,
    customerName: '<script>alert("x")</script>',
  }));
  const html = renderApp(ready(hostile), env());
  assert.equal(html.includes("<script>"), false);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.equal(esc(`"'&<>`), "&quot;&#39;&amp;&lt;&gt;");
});

test("acessibilidade: botoes reais com type, icones escondidos, nomes nos controles", () => {
  const html = renderApp(ready(view, { tab: "posicao" }), env());
  const buttons = html.match(/<button[^>]*>/g) ?? [];
  assert.ok(buttons.length > 0);
  for (const button of buttons)
    assert.ok(button.includes('type="button"'), button);
  const icons = html.match(/<svg[^>]*>/g) ?? [];
  for (const icon of icons)
    assert.ok(icon.includes('aria-hidden="true"'), icon);
  assert.ok(html.includes('aria-labelledby="crun-pos-title"'));
});

/*
 * O QUE O MOTOBOY VE DEPOIS DE CADA TOQUE — os quatro defeitos de 18/09/2026,
 * quando o dono tocou "Cheguei" em producao e disse, com razao, que "nada
 * aconteceu". O servidor gravou tudo; a tela e que nao contou nada a ele.
 */

test("o 'Entreguei' NAO apaga o carimbo do 'Cheguei': a nota conta os dois relatos", () => {
  // A parada 1 do fixture ja tem os dois carimbos: chegada 19:49, relato 19:51.
  const card = reportedCard(renderApp(ready(), env()));
  // V3-UX08 (4.7): a mesma linha do tempo, com o eixo do dinheiro no fim.
  assert.ok(
    card.includes(
      "Cheguei 19:49 · Entrega registrada 19:51 · aguardando recolhimento",
    ),
    card,
  );
  // Baixada pelo operador vira historico, e a regra de PII manda encolher: a
  // linha do tempo do motoboy sai junto com o endereco.
  const baixada = withStops(view, (stop) =>
    stop.deliveryId === "del-1041"
      ? {
          ...stop,
          status: "DELIVERED",
          deliveredAt: "2026-09-18T22:55:00.000Z",
          // `settled` E O QUE DIZ "O RESTAURANTE CONFERIU", desde 19/09/2026.
          // Antes o par status+deliveredAt bastava, porque so a baixa do
          // operador os produzia; agora o toque do motoboy tambem produz os
          // dois, e so este campo separa os dois fatos. A asserção nao mudou:
          // mudou o que e preciso montar para que ela seja verdade.
          settled: true,
        }
      : stop,
  );
  const depois = reportedCard(renderApp(ready(baixada), env()));
  assert.equal(depois.includes("Cheguei"), false);
});

test("com a acao em voo o botao tocado diz 'Enviando…' — e so ele", () => {
  const arrive = renderApp(tocado(view, "arrive", "del-1042"), env());
  assert.ok(
    arrive.includes(
      'data-action="arrive" data-id="del-1042" disabled aria-busy="true">Enviando…</button>',
    ),
  );
  assert.ok(
    arrive.includes("Concluir entrega"),
    "o irmao desabilitado continua com o verbo dele",
  );
  const deliver = renderApp(tocado(view, "deliver", "del-1042"), env());
  assert.ok(
    deliver.includes(
      'data-action="deliver" data-id="del-1042" disabled aria-busy="true">Enviando…</button>',
    ),
  );
  assert.ok(deliver.includes(">Cheguei</button>"));
  const voltando: CourierRunView = {
    ...allReported,
    run: {
      ...allReported.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
    },
  };
  const back = renderApp(tocado(voltando, "return", "del-1045"), env());
  assert.ok(
    back.includes(
      'data-action="return" disabled aria-busy="true">Enviando…</button>',
    ),
  );
  assert.equal(back.includes(">Voltei</button>"), false);
});

test("o relato que deu certo ganha faixa de sucesso, e quem o anuncia e o anunciador", () => {
  // O "Cheguei" em voo e a resposta dele: a frase nasce do comando que voltou.
  const chegando = tocado(view, "arrive", "del-1042");
  const ok = reduce(chegando, {
    type: "command-response",
    intentId: chegando.commands[0]!.envelope.intentId,
    view,
    receivedAt: 2000,
  });
  const html = renderApp(ok, env());
  // V3-UX07 (incremento 7): a faixa era `role="status"` com a MESMA frase do
  // anunciador, e o leitor de tela dizia o desfecho duas vezes. Agora a faixa
  // e so para quem ve; o anunciador fala uma vez.
  assert.ok(
    html.includes('class="crun-notice" data-tone="info" data-key="notice"'),
  );
  assert.ok(
    html.includes(
      '<p class="crun-sr" role="status" data-key="announce">Chegada registrada no restaurante.</p>',
    ),
  );
  assert.ok(html.includes("Chegada registrada no restaurante."));
  // A leitura de rotina que vem depois nao deixa a faixa presa na tela.
  const rotina = reduce(ok, {
    type: "snapshot",
    view,
    receivedAt: 3000,
    generation: ok.sync.generation,
    startedEpoch: ok.sync.commandEpoch,
  });
  assert.equal(renderApp(rotina, env()).includes("crun-notice"), false);
});

test("'Cheguei' move a linha de estado no TOPO do cartao, longe do polegar", () => {
  const arrived = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  const html = renderApp(ready(arrived), env());
  assert.ok(
    html.includes('<span class="crun-stop__state">Na porta desde 20:02</span>'),
  );
  assert.ok(html.includes('aria-label="Parada 2, Na porta desde 20:02"'));
  // Antes do toque a mesma linha diz so "A caminho".
  assert.ok(
    renderApp(ready(), env()).includes(
      '<span class="crun-stop__state">A caminho</span>',
    ),
  );
});

test("a lista NAO e regiao viva, e cada cartao pode receber o foco", () => {
  /*
   * V3-UX07 (incremento 7). Ate aqui a lista inteira era `aria-live`: depois
   * de "Entreguei" o leitor de tela relia as paradas, com o relogio e o
   * cartao da proxima inteiros. O desfecho e a proxima tarefa sao do
   * anunciador, numa frase so, e o foco vai para o cartao da parada da vez —
   * que por isso continua focavel.
   */
  const html = renderApp(ready(), env());
  assert.ok(html.includes('<div class="crun-stops">'));
  assert.equal(html.includes('class="crun-stops" aria-live'), false);
  assert.equal(
    count(html, 'tabindex="-1"'),
    3,
    "os tres cartoes, aberto ou relatado",
  );
  assert.ok(html.includes('data-stop="del-1042" tabindex="-1"'));
  // Sem parada nenhuma, o anunciador continua de pe (a regiao viva e ele).
  const vazia: CourierRunView = { ...view, run: { ...view.run, stops: [] } };
  const semParada = renderApp(ready(vazia), env());
  assert.ok(semParada.includes('<div class="crun-stops">'));
  assert.ok(
    semParada.includes('<p class="crun-sr" role="status" data-key="announce">'),
  );
});

test("o foco tem plano B: sumindo o controle tocado, ele vai para o cartao", () => {
  assert.deepEqual(focusSelectors("arrive", "del-1042"), [
    '[data-action="arrive"]',
    '[data-tab="arrive"]',
    '[data-period="arrive"]',
    '[data-stop="del-1042"]',
  ]);
  assert.deepEqual(focusSelectors(null, "del-1042"), [
    '[data-stop="del-1042"]',
  ]);
  assert.deepEqual(focusSelectors(null, null), []);
  // Id do SERVIDOR que nao serve de seletor fica de fora em vez de quebrar a
  // busca inteira.
  assert.deepEqual(focusSelectors("arrive", 'del"1042'), [
    '[data-action="arrive"]',
    '[data-tab="arrive"]',
    '[data-period="arrive"]',
  ]);
});

/*
 * O CAMPO DO CODIGO DA PORTA.
 *
 * O defeito que ele fecha tem data e cara: a parada acima de R$ 100,00 descia
 * com `requiresCode`, o cartao desenhava "Entreguei" como sempre, e o toque
 * voltava `DELIVERY_CODE_REQUIRED` do servidor — entrega travada na rua, sem
 * nenhum lugar onde digitar. Enquanto a parada pedir codigo, aquele lugar e do
 * campo; o botao volta quando a VIEW disser que a parada nao pede mais.
 */
const pedeCodigo = withStops(view, (stop) =>
  stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
);
const cartaoAtivo = (html: string) =>
  html.slice(
    html.indexOf('data-state="active"'),
    html.indexOf('data-state="next"'),
  );

test("parada que pede codigo: o campo ocupa o lugar do 'Entreguei' — e 'Cheguei' fica", () => {
  const html = renderApp(ready(pedeCodigo), env());
  assert.equal(
    count(html, 'data-action="deliver"'),
    0,
    "o botao ali seria um convite ao 409",
  );
  const card = cartaoAtivo(html);
  assert.ok(
    card.includes(
      '<form class="crun-code crun-completion" data-code data-complete data-id="del-1042">',
    ),
  );
  assert.ok(card.includes("Código da entrega"));
  assert.ok(card.includes("Peça os 6 dígitos ao cliente e digite aqui."));
  // Chegar e entregar sao atos diferentes, e chegar nao depende de codigo.
  assert.ok(card.includes('data-action="arrive" data-id="del-1042"'));
  assert.ok(card.includes("Cheguei"));
  // O campo do motoboy: teclado numerico, seis digitos, sem autocompletar.
  assert.ok(card.includes('inputmode="numeric"'));
  /*
   * O TETO DO CAMPO DEIXOU DE SER SEIS em 19/09/2026, e a assercao mudou de
   * verdade junto com ele. A tela do cliente mostra "482 915" (dois blocos de
   * tres, que e como se dita na porta) e o motoboy cola o que le: com
   * `maxlength="6"` o navegador cortava em SEIS CARACTERES, o campo virava
   * "482 91", o POST subia com cinco digitos uteis e o servidor cobrava uma
   * das cinco tentativas dele por um defeito desta tela. O teto agora so freia
   * texto colado por engano; quem garante os seis digitos e
   * `normalizarCodigoDigitado`, o gemeo da funcao do servidor.
   */
  assert.equal(
    card.includes('maxlength="6"'),
    false,
    "o corte em 6 caracteres comia o espaco do codigo como o cliente o le",
  );
  assert.ok(card.includes(`maxlength="${CODE_FIELD_MAXLENGTH}"`));
  assert.ok(
    CODE_FIELD_MAXLENGTH >= "482 915".length,
    "o codigo formatado da tela do cliente cabe inteiro no campo",
  );
  assert.ok(card.includes('autocomplete="off"'));
  assert.ok(card.includes('aria-label="Código de entrega, 6 dígitos"'));
  assert.ok(card.includes("Concluir entrega"));
  // A parada que NAO pede codigo continua exatamente como era.
  assert.equal(count(renderApp(ready(), env()), "crun-code"), 0);
});

test("o que ele digitou volta no HTML: o redesenho por innerHTML nao apaga o campo", () => {
  const html = renderApp(
    ready(pedeCodigo, { codeDraft: { stopId: "del-1042", value: "4829" } }),
    env(),
  );
  assert.ok(html.includes('value="4829"'));
  // O rascunho e DAQUELA parada: numa outra, o campo nasce vazio.
  const deOutra = renderApp(
    ready(pedeCodigo, { codeDraft: { stopId: "del-1045", value: "4829" } }),
    env(),
  );
  assert.ok(deOutra.includes('value=""'));
  assert.equal(deOutra.includes('value="4829"'), false);
  // E aspas no valor nao escapam do atributo.
  const torto = renderApp(
    ready(pedeCodigo, {
      codeDraft: { stopId: "del-1042", value: '"><script>' },
    }),
    env(),
  );
  assert.equal(torto.includes("<script>"), false);
});

test("a recusa do codigo e um alerta DENTRO do cartao, com as tentativas que sobraram", () => {
  const html = renderApp(
    ready(pedeCodigo, {
      codeError: {
        stopId: "del-1042",
        text: "Código errado. Restam 3 tentativas.",
        locked: false,
      },
    }),
    env(),
  );
  const card = cartaoAtivo(html);
  assert.ok(
    card.includes(
      '<p class="crun-code__err" id="crun-code-erro" role="alert">Código errado. Restam 3 tentativas.</p>',
    ),
  );
  // O campo aponta para a faixa, que por isso existe SEMPRE no HTML (vazia, a
  // folha a esconde) — `aria-describedby` nunca aponta para um id ausente.
  assert.ok(card.includes('aria-describedby="crun-code-dica crun-code-erro"'));
  const semErro = cartaoAtivo(renderApp(ready(pedeCodigo), env()));
  assert.ok(semErro.includes('id="crun-code-erro" role="alert"></p>'));
});

test("o codigo como o cliente o le cabe no campo: '482 915' nao e cortado", () => {
  // O motoboy cola o texto formatado da tela do cliente. O campo tem de
  // devolve-lo inteiro no HTML — cortar em "482 91" mandava cinco digitos
  // uteis e queimava uma das cinco tentativas.
  const colado = "482 915";
  const html = renderApp(
    ready(pedeCodigo, { codeDraft: { stopId: "del-1042", value: colado } }),
    env(),
  );
  const campo =
    cartaoAtivo(html).match(/<input class="crun-code__field"[^>]*>/)?.[0] ?? "";
  assert.ok(campo.includes(`value="${colado}"`));
  const teto = Number(campo.match(/maxlength="(\d+)"/)?.[1] ?? 0);
  assert.ok(teto >= colado.length, "o teto do campo nao pode comer o espaco");
});

test("travado: o botao de ligar para a LOJA nasce dentro do bloco do codigo", () => {
  /*
   * A frase manda ligar para a loja; ate 19/09/2026 o unico numero clicavel da
   * tela era o do CLIENTE — quem nao pode liberar a entrega.
   */
  const html = renderApp(
    ready(pedeCodigo, {
      codeError: {
        stopId: "del-1042",
        text: "As tentativas acabaram. Ligue para a loja liberar esta entrega.",
        locked: true,
      },
    }),
    env(),
  );
  const card = cartaoAtivo(html);
  const bloco = card.slice(
    card.indexOf('<form class="crun-code crun-completion"'),
    card.indexOf("</form>"),
  );
  assert.ok(
    bloco.includes('href="tel:+551138152040"'),
    "o telefone e o da filial",
  );
  assert.ok(bloco.includes("Ligar para Cantina da Vila · Pinheiros"));
  // O mesmo botao da tela "Vencido": `.crun-btn` ja e 56 px de altura e a
  // linha inteira — bem acima dos 44 px do dedo de luva.
  assert.ok(
    bloco.includes(
      '<a class="crun-btn crun-btn--primary" href="tel:+551138152040">',
    ),
  );
  // O numero do CLIENTE (o mesmo cartao o desenha logo acima) nao entra aqui:
  // e o unico link que o bloco oferece, e ele e da loja.
  assert.deepEqual(bloco.match(/href="tel:[^"]*"/g), [
    'href="tel:+551138152040"',
  ]);
  assert.ok(
    card.includes('href="tel:+5511987651042"'),
    "o do cliente segue no cartao",
  );
  // Help always exposes store contact; code recovery adds it inside the form
  // only after the server locks verification.
  const unlocked = cartaoAtivo(renderApp(ready(pedeCodigo), env()));
  const codeForm = unlocked.slice(
    unlocked.indexOf("<form "),
    unlocked.indexOf("</form>"),
  );
  assert.equal(codeForm.includes("tel:+551138152040"), false);
});

test("travado sem telefone da filial: a tela DIZ que nao sabe, em vez de mandar ligar", () => {
  const semTel: CourierRunView = {
    ...pedeCodigo,
    branch: { ...pedeCodigo.branch, phone: null },
  };
  const state = ready(semTel, {
    codeError: {
      stopId: "del-1042",
      text: "As tentativas acabaram. Ligue para a loja liberar esta entrega.",
      locked: true,
    },
  });
  // O cache da tela "Vencido" tambem nao tem numero: nao ha telefone nenhum a
  // oferecer, e inventar um seria pior que a frase curta.
  const html = renderApp(
    {
      ...state,
      goneBranch: { name: "Cantina da Vila · Pinheiros", phone: null },
    },
    env(),
  );
  const card = cartaoAtivo(html);
  const bloco = card.slice(
    card.indexOf('<form class="crun-code crun-completion"'),
    card.indexOf("</form>"),
  );
  assert.ok(bloco.includes("Não tenho o telefone da loja aqui."));
  assert.equal(/href="tel:/.test(bloco), false);
});

test("travado: o campo e o 'Conferir' param de aceitar dedo", () => {
  const html = renderApp(
    ready(pedeCodigo, {
      codeError: {
        stopId: "del-1042",
        text: "As tentativas acabaram. Ligue para a loja liberar esta entrega.",
        locked: true,
      },
    }),
    env(),
  );
  const card = cartaoAtivo(html);
  assert.ok(
    card.includes(
      'aria-describedby="crun-code-dica crun-code-erro" disabled/>',
    ),
  );
  assert.ok(
    card.includes('data-action="code-go" data-id="del-1042" disabled>'),
  );
  // "Cheguei" continua vivo: a trava e do codigo, nao da chegada.
  assert.ok(card.includes('data-action="arrive" data-id="del-1042">'));
});

test("com o codigo em voo o botao diz 'Conferindo…' e o campo continua editavel", () => {
  const html = renderApp(
    tocado(pedeCodigo, "code", "del-1042", {
      codeDraft: { stopId: "del-1042", value: "482915" },
    }),
    env(),
  );
  const card = cartaoAtivo(html);
  assert.ok(card.includes('aria-busy="true"'));
  assert.ok(card.includes("Conferindo…"));
  // Desabilitar o campo fecharia o teclado do celular no meio da espera — e o
  // que ele digitou continua la, porque o valor vem do estado.
  const campo = card.match(/<input class="crun-code__field"[^>]*>/)?.[0] ?? "";
  assert.ok(campo.includes('value="482915"'));
  assert.equal(campo.includes("disabled"), false);
});

/*
 * O SELETOR "COMO O CLIENTE PAGOU" (26/09/2026).
 *
 * O recolhimento da corrida calcula a especie esperada somando o que cada
 * parada recebeu em dinheiro, e ha tres portas em que ele nao sabe: cartao sem
 * credito/debito, balcao sem forma, dinheiro sem nota combinada. O servidor
 * marca essas com `needsDeclaration`, e so nelas o cartao ativo desenha o
 * seletor — curto, com o que faz sentido naquela porta, e SEM travar o
 * "Entreguei": quem nao sabe dizer ainda entregou.
 */
const ativaCom = (
  payment: Partial<NonNullable<CourierStop["payment"]>> & { method: string },
) =>
  withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? {
          ...stop,
          payment: {
            changeForCents: null,
            totalCents: 8490,
            declared: null,
            needsDeclaration: true,
            ...payment,
          },
        }
      : stop,
  );
const alvosDoSeletor = (card: string) =>
  (card.match(/<button[^>]*data-action="declare"[^>]*>/g) ?? []).map(
    (button) => button.match(/data-method="([A-Z_]+)"/)?.[1],
  );

test("cartao na porta: so Crédito e Débito, no MESMO cartao, e o 'Entreguei' continua livre", () => {
  const html = renderApp(
    ready(ativaCom({ method: "CARD_ON_DELIVERY" })),
    env(),
  );
  const card = cartaoAtivo(html);
  assert.ok(
    card.includes('<div class="crun-declare" data-declare data-id="del-1042">'),
  );
  assert.ok(card.includes("Como o cliente pagou"));
  assert.deepEqual(alvosDoSeletor(card), ["CREDIT_MACHINE", "DEBIT_MACHINE"]);
  assert.ok(card.includes(">Crédito</button>"));
  assert.ok(card.includes(">Débito</button>"));
  assert.equal(
    card.includes("Dinheiro</button>"),
    false,
    "cartao nao vira dinheiro",
  );
  for (const button of card.match(/<button[^>]*data-action="declare"[^>]*>/g) ??
    [])
    assert.ok(button.includes('aria-pressed="false"'), button);
  // O "Entreguei" esta la, SEM `disabled`, e depois do seletor: a pergunta vem
  // antes do verbo, e nao o condiciona.
  assert.ok(card.includes('data-action="deliver" data-id="del-1042">'));
  assert.ok(
    card.indexOf("data-declare") < card.indexOf('data-action="deliver"'),
  );
  // Cartao nao tem nota.
  assert.equal(card.includes("Nota recebida"), false);
  // E nada disto na parada "proxima" (del-1045 pede cartao na fixture) nem na
  // relatada: so a ativa pergunta.
  assert.equal(count(renderApp(ready(), env()), 'data-action="declare"'), 0);
});

test("sem forma nenhuma (UNKNOWN): as cinco; escolhido Dinheiro, o campo da nota nasce com o total", () => {
  const card = cartaoAtivo(
    renderApp(ready(ativaCom({ method: "UNKNOWN" })), env()),
  );
  assert.deepEqual(alvosDoSeletor(card), [
    "CASH",
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
    "PIX_EXTERNAL",
    "VOUCHER",
  ]);
  assert.equal(card.includes("Nota recebida"), false, "sem escolha, sem nota");
  const escolhido = cartaoAtivo(
    renderApp(
      ready(ativaCom({ method: "UNKNOWN" }), {
        declarationDraft: {
          stopId: "del-1042",
          method: "CASH",
          tendered: null,
        },
      }),
      env(),
    ),
  );
  assert.ok(escolhido.includes('data-method="CASH" aria-pressed="true"'));
  assert.ok(
    escolhido.includes('data-method="CREDIT_MACHINE" aria-pressed="false"'),
  );
  assert.ok(
    escolhido.includes(
      'data-action="declare-tendered" data-id="del-1042" value="84,90"',
    ),
  );
  assert.ok(escolhido.includes('inputmode="decimal"'));
  assert.ok(escolhido.includes("Nota recebida"));
});

test("dinheiro sem nota combinada: so o campo 'Nota recebida', ja com o total — sem botoes", () => {
  const card = cartaoAtivo(
    renderApp(ready(ativaCom({ method: "CASH", changeForCents: null })), env()),
  );
  assert.equal(count(card, 'data-action="declare"'), 0);
  assert.ok(card.includes("Nota recebida"));
  assert.ok(card.includes('value="84,90"'));
  assert.ok(card.includes('data-action="deliver" data-id="del-1042">'));
  // O que ele digitou volta no HTML: o redesenho por string nao apaga o campo.
  const digitado = cartaoAtivo(
    renderApp(
      ready(ativaCom({ method: "CASH", changeForCents: null }), {
        declarationDraft: { stopId: "del-1042", method: null, tendered: "100" },
      }),
      env(),
    ),
  );
  assert.ok(digitado.includes('value="100"'));
  assert.equal(digitado.includes('value="84,90"'), false);
});

test("needsDeclaration falso: nenhum seletor, e o cartao e exatamente o de sempre", () => {
  // A fixture: del-1042 e dinheiro COM nota combinada — nada a perguntar.
  assert.equal(count(renderApp(ready(), env()), "crun-declare"), 0);
  const semPergunta = [
    { method: "PREPAID", totalCents: null, needsDeclaration: false },
    {
      method: "CARD_ON_DELIVERY",
      needsDeclaration: false,
      declared: {
        method: "DEBIT_MACHINE",
        tenderedCents: null,
        at: "2026-09-26T20:00:00.000Z",
      },
    },
    { method: "PIX_ON_DELIVERY", needsDeclaration: false },
  ];
  for (const payment of semPergunta) {
    const html = renderApp(ready(ativaCom(payment)), env());
    assert.equal(count(html, "crun-declare"), 0, payment.method);
    assert.equal(count(html, 'data-action="deliver"'), 1, payment.method);
  }
});

test("V4: codigo e declaracao compartilham o contexto da mesma conclusao", () => {
  const html = renderApp(
    ready(
      withStops(ativaCom({ method: "CARD_ON_DELIVERY" }), (stop) =>
        stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
      ),
    ),
    env(),
  );
  const card = cartaoAtivo(html);
  assert.ok(card.includes("crun-code"));
  assert.equal(card.includes("crun-declare"), true);
  assert.equal(count(card, 'data-action="code-go"'), 1);
  assert.equal(count(card, 'data-action="deliver"'), 0);
});

test("a nota ilegivel e um alerta DENTRO do bloco; em voo os alvos apagam como os irmaos", () => {
  const texto = "Confira a nota recebida: só números, em reais.";
  const card = cartaoAtivo(
    renderApp(
      ready(ativaCom({ method: "UNKNOWN" }), {
        declarationError: { stopId: "del-1042", text: texto },
      }),
      env(),
    ),
  );
  assert.ok(
    card.includes(
      `<p class="crun-declare__err" id="crun-declare-erro" role="alert">${texto}</p>`,
    ),
  );
  // A faixa existe SEMPRE (vazia): o `aria-describedby` do campo nunca aponta
  // para um id ausente.
  const semErro = cartaoAtivo(
    renderApp(ready(ativaCom({ method: "UNKNOWN" })), env()),
  );
  assert.ok(semErro.includes('id="crun-declare-erro" role="alert"></p>'));
  const emVoo = cartaoAtivo(
    renderApp(
      tocado(ativaCom({ method: "UNKNOWN" }), "deliver", "del-1042"),
      env(),
    ),
  );
  const alvos = emVoo.match(/<button[^>]*data-action="declare"[^>]*>/g) ?? [];
  assert.equal(alvos.length, 5);
  for (const alvo of alvos) assert.ok(alvo.includes("disabled"), alvo);
});

test("depois da ultima parada o cartao da volta traz o resumo curto — sem repetir a confirmacao por pedido", () => {
  const declarada = withStops(allReported, (stop) =>
    stop.deliveryId === "del-1045"
      ? {
          ...stop,
          payment: {
            ...stop.payment!,
            declared: {
              method: "DEBIT_MACHINE",
              tenderedCents: null,
              at: "2026-09-18T23:05:00.000Z",
            },
            needsDeclaration: false,
          },
        }
      : stop,
  );
  const due: CourierRunView = {
    ...declarada,
    serverNow: "2026-09-18T23:09:00.000Z",
    run: {
      ...declarada.run,
      canReturn: true,
      returnDueAt: "2026-09-18T23:14:00.000Z",
    },
  };
  const html = renderApp(ready(due), env());
  // O recorte e do CARTAO DA VOLTA ate o fechamento DELE: a visao geral da
  // rota tambem e uma `<section>`, e vem antes.
  const inicio = html.indexOf('class="crun-ret"');
  const ret = html.slice(inicio, html.indexOf("</section>", inicio));
  assert.ok(
    ret.includes(
      '<p class="crun-ret__summary">3 entregas relatadas nesta rota · 1 com pagamento informado</p>',
    ),
  );
  // Contagens, e nenhum dinheiro: a especie esperada e conta da loja.
  assert.equal(ret.includes("R$"), false);
  // E a confirmacao por pedido fica na lista, nao no cartao da volta.
  assert.equal(ret.includes("o restaurante confirma"), false);
  assert.ok(
    ret.includes('data-action="return"'),
    "Voltei quando o servidor permite",
  );
  // Confirmado pela loja, o resumo sai: a volta acabou.
  const confirmed: CourierRunView = {
    ...due,
    run: {
      ...due.run,
      canReturn: false,
      returnedAt: "2026-09-18T23:15:00.000Z",
    },
  };
  assert.equal(
    renderApp(ready(confirmed), env()).includes("crun-ret__summary"),
    false,
  );
});

test("o foco reencontra o alvo do seletor pela forma, nao so pela acao", () => {
  assert.deepEqual(
    focusSelectors("declare", "del-1042", "del-1042", "DEBIT_MACHINE"),
    [
      '[data-action="declare"][data-id="del-1042"][data-method="DEBIT_MACHINE"]',
      '[data-action="declare"][data-id="del-1042"]',
      '[data-action="declare"]',
      '[data-tab="declare"]',
      '[data-period="declare"]',
      '[data-stop="del-1042"]',
    ],
  );
  // Forma que nao serve de seletor fica de fora, como o id do servidor.
  assert.equal(
    focusSelectors("declare", "del-1042", "del-1042", 'x"y')[0],
    '[data-action="declare"][data-id="del-1042"]',
  );
});

test("o codigo NUNCA aparece em rotulo, aviso ou aria — so no campo que ele digita", () => {
  const html = renderApp(
    ready(pedeCodigo, {
      codeDraft: { stopId: "del-1042", value: "482915" },
      notice: { tone: "error", text: "Código errado. Restam 3 tentativas." },
    }),
    env(),
  );
  assert.equal(
    count(html, "482915"),
    1,
    "o valor so pode existir no `value` do proprio campo",
  );
  for (const atributo of html.match(/aria-label="[^"]*"/g) ?? []) {
    assert.equal(atributo.includes("482915"), false);
  }
});

/*
 * ENTREGAS V3.5 — REGIOES COM IDENTIDADE, O ERRO NO CARTAO E O ANUNCIADOR.
 */
test("o erro do toque aparece DENTRO do cartao do alvo, e o anunciador existe sempre", () => {
  const emVoo = tocado(view, "deliver", "del-1042");
  // Uma RECUSA do servidor (409 sem codigo). Desde Entregas V3 3.3 a queda de
  // rede nao e erro, e incerteza — ver o teste do "Sem confirmacao" abaixo.
  const falha = reduce(emVoo, {
    type: "command-failed",
    intentId: emVoo.commands[0]!.envelope.intentId,
    kind: "conflict",
    status: 409,
  });
  const html = renderApp(falha, env());
  const texto = "Isso mudou no restaurante. Atualizei a tela.";
  assert.ok(
    cartaoAtivo(html).includes(`<p class="crun-stop__err">${texto}</p>`),
    "o erro mora no cartao que falhou, debaixo do botao",
  );
  assert.equal(count(html, "crun-stop__err"), 1, "e so nele");
  // A faixa do topo continua (outro ciclo), e o anunciador diz o desfecho.
  // V3-UX07 (incremento 7): com a mesma frase do anunciador a faixa nao e
  // mais `role="alert"` — o leitor de tela a dizia duas vezes.
  assert.ok(
    html.includes('class="crun-notice" data-tone="error" data-key="notice"'),
  );
  assert.ok(
    html.includes(
      `<p class="crun-sr" role="status" data-key="announce">${texto}</p>`,
    ),
  );
  // Sem nada a dizer, o anunciador existe vazio: a regiao viva ja esta la
  // quando o proximo desfecho chegar.
  assert.ok(
    renderApp(ready(), env()).includes(
      '<p class="crun-sr" role="status" data-key="announce"></p>',
    ),
  );
  // Cada cartao leva a identidade entrega + tentativa; a API de hoje nao
  // manda tentativa, e a chave fica so com a entrega.
  assert.ok(
    html.includes('data-stop="del-1042" tabindex="-1" data-key="s:del-1042:"'),
  );
  const comTentativa = withStops(view, (stop) => ({
    ...stop,
    attempt: { runId: "run-A", no: 2 },
  }));
  assert.ok(
    renderApp(ready(comTentativa), env()).includes('data-key="s:del-1042:2"'),
  );
  // Id que nao cabe no alfabeto fica sem chave (nunca vira seletor).
  const torto = withStops(view, (stop) =>
    stop.deliveryId === "del-1042" ? { ...stop, deliveryId: 'del"1042' } : stop,
  );
  assert.equal(
    renderApp(ready(torto), env()).includes('data-key="s:del&quot;1042'),
    false,
  );
});

test("o erro do 'Voltei' fica no cartao da volta; o do codigo continua na faixa do codigo", () => {
  const voltando: CourierRunView = {
    ...allReported,
    run: { ...allReported.run, canReturn: true },
  };
  const emVoo = tocado(voltando, "return", "del-1045");
  const falha = reduce(emVoo, {
    type: "command-failed",
    intentId: emVoo.commands[0]!.envelope.intentId,
    kind: "rate",
  });
  const html = renderApp(falha, env());
  const ret = html.slice(
    html.indexOf('class="crun-ret"'),
    html.indexOf("</section>", html.indexOf('class="crun-ret"')),
  );
  assert.ok(
    ret.includes(
      '<p class="crun-stop__err">Muitas tentativas. Espere um minuto e tente de novo.</p>',
    ),
  );
  assert.equal(count(html, "crun-stop__err"), 1);
  // O codigo tem a faixa propria (`codeError`): nada duplicado no cartao.
  const conferindo = tocado(pedeCodigo, "code", "del-1042");
  const errou = reduce(conferindo, {
    type: "command-failed",
    intentId: conferindo.commands[0]!.envelope.intentId,
    kind: "other",
    code: "DELIVERY_CODE_WRONG",
    restantes: 3,
  });
  const codigo = renderApp(errou, env());
  assert.equal(count(codigo, "crun-stop__err"), 0);
  assert.ok(codigo.includes("Código errado. Restam 3 tentativas."));
});

/*
 * ENTREGAS V3 3.3 — "SEM CONFIRMACAO DO ENVIO", no cartao do alvo.
 */
test("envio sem desfecho: a faixa e o 'Conferir envio' moram no cartao do alvo, o alvo trava mostrando o que foi ENVIADO", () => {
  const base = ready(ativaCom({ method: "UNKNOWN" }));
  const envelope = buildEnvelope(
    base,
    {
      kind: "deliver",
      deliveryId: "del-1042",
      body: { paymentMethod: "DEBIT_MACHINE" },
    },
    "0123456789abcdef0123456789abcdef",
  );
  const emVoo = reduce(base, { type: "command-start", envelope });
  // O rascunho muda depois do toque; a tela mostra o que FOI enviado.
  const mexeu = reduce(emVoo, {
    type: "declare-method",
    stopId: "del-1042",
    method: "CREDIT_MACHINE",
  });
  const incerto = reduce(mexeu, {
    type: "command-failed",
    intentId: envelope.intentId,
    kind: "network",
  });
  const html = renderApp(incerto, env());
  const card = cartaoAtivo(html);
  const faixa = '<div class="crun-unsettled" data-phase="uncertain"><p>';
  assert.equal(count(html, "crun-unsettled"), 1, "so no cartao do alvo");
  assert.ok(card.includes(faixa));
  assert.ok(
    card.includes(
      "<span>Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.</span>",
    ),
  );
  assert.ok(
    card.includes(
      `<button type="button" class="crun-btn" data-action="reconcile" data-id="${envelope.intentId}">Conferir envio</button>`,
    ),
  );
  // O alvo trava: "Entreguei" e o seletor, com a forma ENVIADA marcada.
  assert.match(card, /<button[^>]*data-action="deliver"[^>]* disabled/);
  assert.match(
    card,
    /data-method="DEBIT_MACHINE" aria-pressed="true" disabled/,
  );
  assert.match(
    card,
    /data-method="CREDIT_MACHINE" aria-pressed="false" disabled/,
  );
  // A frase antiga, que afirmava sem saber, nao existe mais.
  assert.equal(html.includes("Não foi registrado"), false);
  assert.equal(count(html, "crun-stop__err"), 0, "incerto nao e erro");

  // Conferindo: a frase muda e o botao espera, sem sair do lugar.
  const conferindo = reduce(incerto, {
    type: "command-reconcile",
    intentId: envelope.intentId,
  });
  const agora = cartaoAtivo(renderApp(conferindo, env()));
  assert.ok(agora.includes('data-phase="reconciling"'));
  assert.ok(agora.includes("<span>Conferindo com o restaurante…</span>"));
  assert.ok(
    agora.includes(
      `data-action="reconcile" data-id="${envelope.intentId}" disabled aria-busy="true">Conferir envio</button>`,
    ),
  );

  // O codigo incerto: o campo trava com os digitos ENVIADOS, e so nele.
  const pede = ready(pedeCodigo);
  const codigo = buildEnvelope(
    pede,
    { kind: "code", deliveryId: "del-1042", body: { code: "482915" } },
    "fedcba9876543210fedcba9876543210",
  );
  const semResposta = reduce(
    reduce(reduce(pede, { type: "command-start", envelope: codigo }), {
      type: "code-draft",
      stopId: "del-1042",
      value: "4",
    }),
    { type: "command-failed", intentId: codigo.intentId, kind: "unavailable" },
  );
  const campo = renderApp(semResposta, env());
  assert.match(
    campo,
    /data-action="code" data-id="del-1042" value="482915"[^>]* disabled\/>/,
  );
  assert.equal(count(campo, "482915"), 1, "o codigo so no proprio campo");
  assert.ok(cartaoAtivo(campo).includes('class="crun-unsettled"'));
});

test("o 'Voltei' sem desfecho mostra a faixa no cartao da volta", () => {
  const voltando = ready({
    ...allReported,
    run: { ...allReported.run, canReturn: true },
  });
  const envelope = buildEnvelope(
    voltando,
    { kind: "return", deliveryId: "del-1045", body: null },
    "00112233445566778899aabbccddeeff",
  );
  const incerto = reduce(
    reduce(voltando, { type: "command-start", envelope }),
    {
      type: "command-failed",
      intentId: envelope.intentId,
      kind: "conflict",
      code: "IDEMPOTENCY_COMMAND_PENDING",
      status: 409,
    },
  );
  const html = renderApp(incerto, env());
  const ret = html.slice(
    html.indexOf('class="crun-ret"'),
    html.indexOf("</section>", html.indexOf('class="crun-ret"')),
  );
  assert.ok(ret.includes('class="crun-unsettled" data-phase="uncertain"'));
  assert.match(ret, /<button[^>]*data-action="return" disabled/);
  assert.equal(count(html, "crun-unsettled"), 1);
});

test("a pilula do GPS e uma regiao so dela, em todos os estados", () => {
  const at = (status: AppState["position"]["status"], consent = true) =>
    renderApp(
      ready(view, {
        tab: "posicao",
        position: { consent, status, lastSentAt: 500 },
      }),
      env(),
    );
  for (const status of [
    "off",
    "locating",
    "waiting",
    "sent",
    "denied",
    "unsupported",
    "failed",
  ] as const)
    assert.equal(count(at(status), 'data-key="gps"'), 1, status);
  assert.equal(count(at("off", false), 'data-key="gps"'), 1);
});

test("Entregas V3 3.4: a reserva da proxima saida e uma regiao so dela, FORA da lista de paradas e sem botao", () => {
  const semReserva = renderApp(ready(view), env());
  assert.equal(count(semReserva, 'data-key="rsv"'), 0);
  const comReserva = renderApp(
    ready({
      ...view,
      reservation: {
        stops: [
          {
            deliveryId: "del-2001",
            code: "#D-2001",
            neighborhood: "Vila <b>Nova</b>",
            items: [
              { name: "Pizza", quantity: 2 },
              { name: "Suco", quantity: 1 },
            ],
          },
          {
            deliveryId: "id com espaco",
            code: "#D-2002",
            neighborhood: null,
            items: [],
          },
        ],
      },
    }),
    env(),
  );
  assert.equal(count(comReserva, 'data-key="rsv"'), 1);
  const regiao = comReserva.slice(comReserva.indexOf('data-key="rsv"'));
  const reserva = regiao.slice(0, regiao.indexOf("</section>"));
  assert.ok(reserva.includes("Próxima saída — retirar na loja"));
  assert.ok(reserva.includes("#D-2001"));
  assert.ok(reserva.includes("2x Pizza, Suco"));
  // Texto do servidor nunca vira markup, e id fora do alfabeto fica sem chave.
  assert.ok(reserva.includes("Vila &lt;b&gt;Nova&lt;/b&gt;"));
  assert.equal(count(reserva, 'data-key="r:del-2001"'), 1);
  assert.equal(count(reserva, "id com espaco"), 0);
  // Nenhum controle: reserva nao e parada desta corrida.
  assert.equal(count(reserva, "<button"), 0);
  assert.equal(count(reserva, "data-action"), 0);
  // Fora da lista viva de paradas: depois dela, nunca dentro.
  const lista = comReserva.indexOf('class="crun-stops"');
  assert.ok(lista >= 0 && comReserva.indexOf('data-key="rsv"') > lista);
  assert.ok(
    comReserva.includes('</div><section class="crun-card crun-rsv"'),
    "a reserva nasce DEPOIS de a lista de paradas fechar",
  );
  assert.equal(count(comReserva, 'data-stop="del-2001"'), 0);
  // So na aba Agora.
  assert.equal(
    count(renderApp(ready(view, { tab: "hoje" }), env()), 'data-key="rsv"'),
    0,
  );
});
