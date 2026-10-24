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
import { departureKey } from "./portal-model.ts";
import { esc, focusSelectors, renderApp, renderGone } from "./render.ts";
import {
  buildEnvelope,
  canStart,
  CODE_FIELD_MAXLENGTH,
  commandTarget,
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
 *
 * PORTAL v2 (Claude Design, 30/09/2026): a aba Agora virou uma ROTA — a
 * parada da vez aberta, as outras em linhas compactas —, o toque principal
 * mora no botao preso embaixo (`.crun-dock`), um toque abre o detalhe da
 * entrega (`state.screen = {type:"stop"}`) e a porta virou passo a passo
 * (`state.screen = {type:"door"}`: codigo, pagamento, entrega). As garantias
 * de cada caso abaixo sao as mesmas; o que mudou foi o lugar em que elas
 * aparecem, e cada caso diz qual.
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

/* ── As telas do Portal v2 ─────────────────────────────────────────────── */

/** O detalhe da entrega, empurrado por cima da rota. */
const noDetalhe = (id: string): Partial<AppState> => ({
  screen: { type: "stop", id },
});
/** A porta (so abre na parada da vez com `canDeliver`/`requiresCode`). */
const naPorta = (id = "del-1042"): Partial<AppState> => ({
  screen: { type: "door", id },
});
/** O pagamento ja confirmado no passo 2: a porta cai no "Entreguei". */
const pago = (id = "del-1042"): Partial<AppState> => ({
  doorPaid: { stopId: id },
});
/** O botao preso embaixo — o proximo passo. Vazio quando nao ha nenhum. */
const botaoPreso = (html: string) =>
  html.match(/<div class="crun-dock"[^]*?<\/button>/)?.[0] ?? "";
/** A parada da vez, aberta (a unica `<article>` da rota). */
const cartaoAtivo = (html: string) =>
  html.slice(html.indexOf("<article"), html.indexOf("</article>"));
/** O formulario do codigo, no passo 1 da porta. */
const formDoCodigo = (html: string) =>
  html.slice(
    html.indexOf('<form class="crun-code"'),
    html.indexOf("</form>") + "</form>".length,
  );
/** A tela da porta inteira (a secao; o botao preso fica fora dela). */
const aPorta = (html: string) =>
  html.slice(
    html.indexOf('<section class="crun-door"'),
    html.indexOf("</section>", html.indexOf('<section class="crun-door"')),
  );

test("Agora mostra a rota na sequencia operacional, com a parada da vez aberta", () => {
  const html = nbsp(renderApp(ready(), env()));
  assert.ok(
    html.includes(
      '<h1 class="crun-hd__store">Cantina da Vila · Pinheiros</h1>',
    ),
  );
  assert.ok(html.includes('<span class="crun-hd__name">João Pedro</span>'));
  // A pilula e uma palavra; a conta do que ja foi feito mora no cabecalho da
  // rota e na barra de progresso (a relatada e "feita", ver `model.test.ts`).
  assert.ok(
    html.includes(
      '<p class="crun-pill" data-tone="accent"><i aria-hidden="true"></i>Em rota</p>',
    ),
  );
  assert.ok(html.includes("<span>1 de 3 feitas</span>"));
  assert.ok(
    html.includes('aria-valuenow="1" aria-valuemin="0" aria-valuemax="3"'),
  );
  assert.ok(
    html.includes('<nav class="crun-tabs" aria-label="Seções do portal"'),
  );
  assert.ok(
    html.includes('href="#agora" data-tab="agora" aria-current="page"'),
  );
  // A SEQUENCIA E A DO SERVIDOR: a relatada fica no lugar dela, compacta. A
  // prioridade do que falta fazer nao e mais a ordem da lista — e a parada da
  // vez ABERTA, com o botao preso agindo nela.
  assert.deepEqual(
    [...html.matchAll(/class="crun-stop[^"]*" data-state="([a-z]+)"/g)].map(
      (match) => match[1],
    ),
    ["reported", "active", "next"],
  );
  assert.equal(count(html, "<article"), 1, "so a parada da vez abre");
  assert.ok(cartaoAtivo(html).includes("Parada 2 · #D-1042"));
  assert.ok(
    botaoPreso(html).includes('data-action="arrive" data-id="del-1042"'),
  );
});

/*
 * A PARADA RELATADA AINDA E UMA PARADA.
 *
 * Ele toca "Entreguei" de luva, no sol, andando — e as vezes no cartao errado.
 * Esconder endereco e telefone ali tirava do mapa mental dele exatamente para
 * onde ele tem de ir, e o unico desfecho que a Central oferece para aquele
 * cartao e a baixa com dinheiro: nao ha como desfazer. Enquanto o operador nao
 * baixa (`settled` falso) a parada continua ACESSIVEL — o endereco fica na
 * linha da rota, e o detalhe (um toque) mantem complemento, bairro e "Ligar".
 * Botao de acao nenhum, e a marca do relato continua na cara da linha.
 */
const reportedCard = (html: string) => {
  const start = html.indexOf('data-state="reported"');
  return html.slice(start, html.indexOf("</button>", start));
};

test("relatada e nao baixada: a marca do relato fica, o endereco e o 'Ligar' tambem", () => {
  const html = renderApp(ready(), env());
  assert.ok(
    html.includes(
      'data-state="reported" data-tone="done" data-stop="del-1041" data-action="open-stop" data-id="del-1041" aria-label="Parada 1, Rua Aspicuelta, 88, Entrega registrada 19:51"',
    ),
  );
  const card = reportedCard(html);
  assert.ok(
    card.includes('<span class="crun-row__dot" aria-hidden="true">✓</span>'),
  );
  // V3-UX08 (4.7): a entrega fechou no toque; o eixo que falta e o do
  // dinheiro. "o restaurante confirma" pedia uma confirmacao de entrega que
  // nao existe mais. A marca continua na cara da linha.
  assert.ok(
    card.includes("#D-1041 · entregue 19:51 · aguardando recolhimento"),
  );
  assert.ok(
    card.includes("<b>Rua Aspicuelta, 88</b>"),
    "para onde ir continua na tela",
  );
  assert.doesNotMatch(card, /data-action="(?:arrive|door|deliver|return)"/);
  assert.equal(
    card.includes("Marmita"),
    false,
    "a conferencia da sacola ja passou",
  );
  assert.equal(card.includes("crun-payline"), false, "o pagamento tambem");
  // Um toque abre o detalhe: o endereco inteiro, o bairro e o "Ligar" ficam.
  const detalhe = renderApp(ready(view, noDetalhe("del-1041")), env());
  assert.ok(
    detalhe.includes('<h2 class="crun-detail__addr">Rua Aspicuelta, 88</h2>'),
  );
  assert.ok(
    detalhe.includes(
      '<p class="crun-detail__hood">apto 31 · Vila Madalena</p>',
    ),
  );
  assert.ok(
    detalhe.includes(
      'href="tel:+5511998761041" data-action="call" data-id="del-1041" aria-label="Ligar para Marina Lopes"',
    ),
  );
  assert.ok(detalhe.includes("<b>Entregue às 19:51</b>"));
  // Consultar a viagem continua disponivel; relatar ou concluir de novo, nao.
  assert.doesNotMatch(
    detalhe,
    /data-action="(?:arrive|door|deliver|return|code-go|pay-ok)"/,
  );
  assert.equal(botaoPreso(detalhe), "", "sem botao preso na relatada");
  assert.ok(detalhe.includes('data-action="journey" data-id="del-1041"'));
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
  assert.ok(card.includes("<b>Vila Madalena</b>"), "so o bairro fica");
  assert.ok(
    card.includes("#D-1041 · entregue 19:51 · acerto confirmado pela loja"),
  );
  assert.equal(card.includes("Rua Aspicuelta"), false);
  assert.equal(card.includes("tel:"), false);
  assert.doesNotMatch(card, /data-action="(?:arrive|door|deliver|return)"/);
  // E o detalhe, um toque adiante, tambem ja nao tem o cliente: nem nome, nem
  // endereco, nem telefone, nem o atalho de rota para o endereco que sumiu.
  const detalhe = renderApp(ready(baixada, noDetalhe("del-1041")), env());
  for (const secret of [
    "Marina Lopes",
    "Rua Aspicuelta",
    "apto 31",
    "99876-1041",
    "tel:",
  ])
    assert.equal(
      detalhe.includes(secret),
      false,
      `${secret} no detalhe baixado`,
    );
  assert.ok(
    detalhe.includes('<h2 class="crun-detail__addr">Vila Madalena</h2>'),
  );
  assert.ok(
    detalhe.includes(
      "A loja deu baixa na entrega. Dados do cliente ocultos.",
    ),
  );
  assert.equal(detalhe.includes('data-action="nav-sheet"'), false);
  assert.equal(detalhe.includes('data-action="copy-address"'), false);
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
  const html = renderApp(ready(tocada), env());
  const card = reportedCard(html);
  // V3-UX08 (4.7): a marca do relato e o eixo do dinheiro.
  assert.ok(card.includes("aguardando recolhimento"), card);
  assert.equal(html.includes("acerto confirmado pela loja"), false);
  // E o para-onde-ir continua na tela: a comida pode estar na mochila.
  assert.ok(card.includes("<b>Rua Aspicuelta, 88</b>"));
  const detalhe = renderApp(ready(tocada, noDetalhe("del-1041")), env());
  assert.equal(detalhe.includes("acerto confirmado pela loja"), false);
  assert.equal(detalhe.includes("A loja deu baixa"), false);
  assert.ok(detalhe.includes("apto 31 · Vila Madalena"));
  assert.ok(detalhe.includes('href="tel:+5511998761041"'));
  assert.ok(detalhe.includes("<span>Chegou</span><time>19:49</time>"));
});

test("Cheguei e Concluir so na parada ativa, e so quando canArrive/canDeliver", () => {
  const html = renderApp(ready(), env());
  assert.equal(count(html, 'data-action="arrive"'), 1);
  assert.ok(
    botaoPreso(html).includes('data-action="arrive" data-id="del-1042"'),
  );
  // Antes de chegar nao ha "Concluir": a porta so abre depois do "Cheguei", e
  // o "Entreguei" so existe no ultimo passo dela.
  assert.equal(count(html, 'data-action="door"'), 0);
  assert.equal(count(html, 'data-action="deliver"'), 0);
  const chegou = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  assert.ok(
    botaoPreso(renderApp(ready(chegou), env())).includes(
      'data-action="door" data-id="del-1042"',
    ),
  );
  const porta = renderApp(ready(chegou, { ...naPorta(), ...pago() }), env());
  assert.equal(count(porta, 'data-action="deliver"'), 1);
  assert.ok(
    botaoPreso(porta).includes('data-action="deliver" data-id="del-1042"'),
  );
  // A proxima (del-1045) tem canDeliver false no fixture e nao ganha botao;
  // e mesmo que o servidor liberasse, o desenho so age na ativa.
  const liberada = withStops(view, (stop) =>
    stop.deliveryId === "del-1045"
      ? { ...stop, canArrive: true, canDeliver: true }
      : stop,
  );
  const html2 = renderApp(ready(liberada), env());
  assert.equal(count(html2, 'data-action="arrive"'), 1);
  assert.equal(
    html2.includes('data-action="arrive" data-id="del-1045"'),
    false,
  );
  assert.equal(html2.includes('data-action="door" data-id="del-1045"'), false);
  // Nem a porta dela abre: pedida a porta de uma parada que nao e a da vez, a
  // tela cai no detalhe — sem botao preso.
  const outra = renderApp(
    ready(liberada, { ...naPorta("del-1045"), ...pago("del-1045") }),
    env(),
  );
  assert.ok(outra.includes('data-screen="stop"'));
  assert.doesNotMatch(
    outra,
    /data-action="(?:arrive|door|deliver|code-go|pay-ok)"/,
  );
  // canDeliver false na ativa (e sem codigo): chegou, e nenhum "Concluir"; a
  // porta pedida tambem cai no detalhe.
  const semEntrega = withStops(chegou, (stop) =>
    stop.deliveryId === "del-1042" ? { ...stop, canDeliver: false } : stop,
  );
  const semPorta = renderApp(ready(semEntrega), env());
  assert.equal(count(semPorta, 'data-action="door"'), 0);
  assert.equal(count(semPorta, 'data-action="deliver"'), 0);
  const pedida = renderApp(
    ready(semEntrega, { ...naPorta(), ...pago() }),
    env(),
  );
  assert.ok(pedida.includes('data-screen="stop"'));
  assert.equal(count(pedida, 'data-action="deliver"'), 0);
});

test("depois de 'Cheguei' o botao vira o carimbo e o proximo passo e 'Concluir entrega'", () => {
  const arrived = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  const html = renderApp(ready(arrived), env());
  assert.ok(html.includes('data-state="arrived"'));
  assert.ok(
    html.includes(
      '<span class="crun-tag" data-tone="ok">No local · 20:02</span>',
    ),
  );
  assert.equal(count(html, 'data-action="arrive"'), 0);
  assert.equal(count(html, 'data-action="door"'), 1);
  assert.ok(
    botaoPreso(html).includes(
      'data-action="door" data-id="del-1042"><span>Concluir entrega</span>',
    ),
  );
  // O "Entreguei" e o ultimo passo da porta, nao um botao da rota.
  assert.equal(count(html, 'data-action="deliver"'), 0);
  assert.ok(
    html.includes(
      "Você chegou. Toque em “Concluir entrega”: pagamento e entrega, um passo por vez.",
    ),
  );
});

test("com a acao em voo o tocado espera, os irmaos ficam desabilitados e a parada NAO muda", () => {
  // Na rota: o "Entreguei" em voo apaga o "Cheguei" da mesma parada.
  const rota = tocado(view, "deliver", "del-1042");
  const html = renderApp(rota, env());
  assert.ok(html.includes('data-action="arrive" data-id="del-1042" disabled'));
  assert.ok(
    html.includes('data-state="active"'),
    "sem estado otimista: continua 'a caminho'",
  );
  // Na porta: o proprio botao tocado diz que espera, e a porta continua no
  // ultimo passo — nada de "entregue" antes do servidor.
  const porta = renderApp(
    tocado(view, "deliver", "del-1042", { ...naPorta(), ...pago() }),
    env(),
  );
  assert.ok(
    botaoPreso(porta).includes(
      'data-action="deliver" data-id="del-1042" aria-busy="true">',
    ),
  );
  assert.ok(porta.includes('data-key="step:final:del-1042"'));
  // O botao ocupado continua focavel (o desenho v2 so usa `disabled` para o
  // comando de OUTRO botao); o segundo toque nao sai porque o estado so
  // admite um comando por alvo.
  assert.equal(
    canStart(rota, "deliver", commandTarget(rota.view, "deliver", "del-1042")),
    false,
  );
});

test("itens sem preco; o unico valor na rota e a linha de pagamento", () => {
  const html = nbsp(renderApp(ready(), env()));
  // Na rota, dinheiro aparece em dois lugares e so neles: a linha de
  // pagamento da parada da vez e a meta da proxima.
  assert.equal(count(html, "R$"), 2);
  assert.ok(
    cartaoAtivo(html).includes(
      '<p class="crun-payline" data-tone="cash"><i aria-hidden="true"></i><span>Dinheiro · R$ 84,90</span></p>',
    ),
  );
  // R$ 129,90: o valor desta parada subiu acima de R$ 100,00 na porta quando a
  // fixture passou a carregar `requiresCode` (19/09/2026) — e e exatamente
  // esse limite que faz o servidor exigir o codigo (`LIMITE_NA_PORTA_CENTS`).
  assert.ok(html.includes("<span>Pinheiros · cartão R$ 129,90</span>"));
  // A relatada (ja paga) nao mostra linha nenhuma.
  assert.equal(html.includes("Já pago"), false);
  assert.equal(html.includes("Pago online"), false);
  // No detalhe: os itens sem preco, e o valor so no bloco do pagamento.
  const detalhe = nbsp(renderApp(ready(view, noDetalhe("del-1042")), env()));
  const itens =
    detalhe.match(/<div class="crun-items">[^]*?<\/div>/)?.[0] ?? "";
  assert.ok(
    itens.includes(
      "<li><b>2×</b><span>Marmita P</span></li><li><b>1×</b><span>Guaraná 2 L</span></li><li><b>1×</b><span>Farofa</span></li>",
    ),
  );
  assert.equal(itens.includes("R$"), false);
  assert.ok(
    detalhe.includes('<b class="crun-payblock__label">Dinheiro · R$ 84,90</b>'),
  );
  assert.ok(
    detalhe.includes(
      '<p class="crun-payblock__line"><span>Cliente paga com</span><b>R$ 100,00</b></p>',
    ),
  );
  assert.ok(
    detalhe.includes(
      '<p class="crun-payblock__line"><span>Troco</span><b>R$ 15,10</b></p>',
    ),
  );
  assert.equal(
    detalhe
      .replace(/<div class="crun-payblock"[^]*?<\/div>/, "")
      .includes("R$"),
    false,
    "fora do bloco do pagamento, nenhum valor",
  );
  assert.ok(
    nbsp(renderApp(ready(view, noDetalhe("del-1045")), env())).includes(
      '<b class="crun-payblock__label">Cartão na entrega · R$ 129,90</b>',
    ),
  );
  // E na porta, no ultimo passo, a sacola a entregar tambem sai sem preco.
  const porta = nbsp(
    renderApp(ready(view, { ...naPorta(), ...pago() }), env()),
  );
  const sacola =
    porta.match(/<ul class="crun-door__items">[^]*?<\/ul>/)?.[0] ?? "";
  assert.ok(sacola.includes("<span>Marmita P</span>"));
  assert.equal(sacola.includes("R$"), false);
});

test("'Ligar' e um tel: real com o nome do cliente; sem telefone o botao some", () => {
  const html = renderApp(ready(), env());
  assert.ok(
    cartaoAtivo(html).includes(
      'href="tel:+5511987651042" data-action="call" data-id="del-1042" aria-label="Ligar para Rafael Guimarães"',
    ),
  );
  assert.ok(
    renderApp(ready(view, noDetalhe("del-1042")), env()).includes(
      '<a class="crun-contact__call" href="tel:+5511987651042" data-action="call" data-id="del-1042" aria-label="Ligar para Rafael Guimarães">Ligar</a>',
    ),
  );
  const semTelefone = withStops(view, (stop) => ({ ...stop, phone: null }));
  const noCustomerPhones = renderApp(ready(semTelefone), env());
  assert.equal(noCustomerPhones.includes('aria-label="Ligar para'), false);
  assert.ok(
    noCustomerPhones.includes('<div class="crun-acts" data-count="2">'),
    "Navegar e Copiar ficam",
  );
  assert.equal(
    renderApp(ready(semTelefone, noDetalhe("del-1042")), env()).includes(
      "crun-contact",
    ),
    false,
  );
  // O contato da loja continua disponivel: em Ajustes e na folha "Tive um
  // problema", que e onde ele procura quando a porta nao anda.
  assert.ok(
    renderApp(ready(semTelefone, { tab: "posicao" }), env()).includes(
      '<a class="crun-storecard__call" href="tel:+551138152040">Ligar</a>',
    ),
  );
  assert.ok(
    renderApp(
      ready(semTelefone, { sheet: { type: "incident", id: "del-1042" } }),
      env(),
    ).includes(
      'href="tel:+551138152040">Ligar para Cantina da Vila · Pinheiros</a>',
    ),
  );
});

test("o retorno so existe com canReturn, antes do resumo das entregas, e o 'Voltei' e o botao preso", () => {
  const rota = renderApp(ready(), env());
  assert.equal(rota.includes('class="crun-ret"'), false);
  assert.equal(rota.includes('data-action="return"'), false);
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
      '<section class="crun-ret" data-state="return" tabindex="-1" data-key="ret">',
    ),
  );
  assert.ok(html.includes("<h2>Volte para a loja</h2>"));
  assert.ok(html.includes("<span>Previsão 20:14</span><b>No horário</b>"));
  assert.ok(html.includes('<span class="crun-ret__clock">20:14</span>'));
  // V3-RUN05: a previsao diz de onde saiu — a ultima entrega de FATO.
  assert.ok(
    html.includes(
      '<p class="crun-ret__legend">9 min da última parada (Pinheiros) até a loja</p>',
    ),
  );
  assert.equal(count(html, 'data-action="return"'), 1);
  assert.ok(
    botaoPreso(html).includes(
      'data-action="return"><span>Voltei para a loja</span>',
    ),
  );
  assert.equal(
    html.includes("Relatado"),
    false,
    "sem relato, a palavra 'Relatado' nao existe",
  );
  assert.equal(
    html.includes("Você avisou que voltou"),
    false,
    "antes do toque nada diz que ele ja voltou",
  );
  assert.ok(html.includes('<i aria-hidden="true"></i>Voltando</p>'));
  assert.ok(
    html.indexOf('class="crun-main"') < html.indexOf('class="crun-ret"'),
  );
  assert.ok(
    html.indexOf('class="crun-ret"') < html.indexOf('class="crun-sum"'),
  );
  // O "Voltei" mora no rodape, fora do corpo: o polegar o acha no mesmo lugar.
  assert.ok(html.indexOf("</main>") < html.indexOf('data-action="return"'));
});

test("sem parada nenhuma nao ha Voltei para mandar — o botao some", () => {
  /*
   * A chave do "Voltei" nasce da ULTIMA parada (`idempotencyKeyFor`): sem
   * parada nao ha o que mandar. No Portal v2, sem parada tambem nao ha rota —
   * a aba Agora cai na fase "sem entregas" (`agoraPhase`), em vez do cartao
   * da volta com a hora.
   */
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
  assert.equal(html.includes('data-action="return"'), false);
  assert.ok(html.includes('data-key="main:agora:idle"'));
  assert.ok(html.includes("Pronto para a próxima"));
});

test("atrasado: tom de perigo, minutos de atraso a partir de serverNow + tempo decorrido", () => {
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
  // atraso anda a cada redesenho e o cartao era relido a cada minuto.
  assert.ok(
    html.includes(
      '<section class="crun-ret" data-state="late" tabindex="-1" data-key="ret">',
    ),
  );
  assert.ok(
    html.includes(
      '<p class="crun-pill" data-tone="warn"><i aria-hidden="true"></i>Retorno atrasado</p>',
    ),
  );
  assert.ok(html.includes('<div class="crun-ret__eta" data-late="true">'));
  assert.ok(html.includes("<span>Previsão era 20:14</span>"));
  assert.ok(html.includes("<b>12 min atrasado · a loja já sabe</b>"));
  // O relogio grande mostra a hora de AGORA pelo servidor, nao a prevista.
  assert.ok(html.includes('<span class="crun-ret__clock">20:26</span>'));
  assert.equal(html.includes("crun-ret__legend"), false);
  // Dois minutos depois sem nova leitura: o numero anda com o relogio do servidor.
  const depois = renderApp(ready(late), env(1000 + 2 * 60_000));
  assert.ok(depois.includes("<b>14 min atrasado · a loja já sabe</b>"));
  assert.ok(depois.includes('<span class="crun-ret__clock">20:28</span>'));
});

test("depois de 'Voltei' a espera diz a hora do relato; recolhida, a espera acaba", () => {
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
  assert.ok(
    html.includes(
      '<p class="crun-fine">Retorno informado às 20:12 · aguardando recolhimento</p>',
    ),
  );
  assert.ok(html.includes("<h2>Você avisou que voltou</h2>"));
  assert.ok(html.includes('<i aria-hidden="true"></i>Na loja</p>'));
  assert.equal(html.includes("Em rota"), false);
  assert.equal(html.includes('data-action="return"'), false);
  assert.ok(html.includes("<span>Entregas nesta saída</span><b>3 de 3</b>"));
  // O estado fica na caixa: e por ele que o portao confirma, de fora, que o
  // POST do retorno foi aceito.
  assert.ok(
    html.includes(
      '<section class="crun-ret crun-wait" data-state="reported" tabindex="-1" data-key="wait">',
    ),
  );
  // Recolhida pela loja, a espera sai: ele esta livre para a proxima saida (o
  // aviso "Retorno confirmado pela loja" desce pelo `toast`, em `app.ts`).
  const confirmed: CourierRunView = {
    ...reported,
    run: { ...reported.run, returnedAt: "2026-09-18T23:15:00.000Z" },
  };
  const depois = renderApp(ready(confirmed), env());
  assert.ok(depois.includes('data-key="main:agora:idle"'));
  assert.ok(depois.includes("Pronto para a próxima"));
  assert.doesNotMatch(
    depois,
    /crun-wait|Você avisou que voltou|Retorno informado|data-action="return"/,
  );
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
      '<section class="crun-ret crun-wait" data-state="reported" tabindex="-1" data-key="wait">',
    ),
  );
  // V3-UX08 (4.7): os mesmos fatos, nos eixos certos.
  assert.ok(html.includes("<h2>Você avisou que voltou</h2>"));
  assert.ok(html.includes('<i aria-hidden="true"></i>Na loja</p>'));
  assert.ok(
    html.includes("Retorno informado às 20:12 · aguardando recolhimento"),
  );
  assert.doesNotMatch(
    html,
    /data-action="return"|atrasado|Retorno atrasado|Previsão|Volte para a loja/,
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
  assert.ok(after.includes('data-key="main:agora:idle"'));
  assert.ok(after.includes('<i aria-hidden="true"></i>Disponível</p>'));
  assert.doesNotMatch(
    after,
    /data-action="return"|Você avisou que voltou|Previsão/,
  );
});

test("Corridas: sem PII nenhuma — so codigo, bairro, horarios, km e valor", () => {
  const html = nbsp(renderApp(ready(view, { tab: "hoje" }), env()));
  for (const secret of PII)
    assert.equal(html.includes(secret), false, `${secret} vazou para Corridas`);
  assert.equal(
    html.includes("Dinheiro"),
    false,
    "pagamento na porta nao entra no historico",
  );
  assert.ok(html.includes('<h3 class="crun-eyebrow">Hoje · 18 set</h3>'));
  assert.ok(
    html.includes(
      "<b>Pinheiros</b><span>#D-1038 · 19:31 → 19:52 · 4,1 km</span>",
    ),
  );
  assert.ok(html.includes('<span class="crun-hist__pay">R$ 7,38</span>'));
  assert.ok(html.includes('<div class="crun-hist" data-pay="pending">'));
  assert.ok(
    html.includes(
      '<b>Jardim Paulista</b><span>#D-1031 · 18:20 → 18:47 · — km</span></span><span class="crun-hist__pay" data-tone="warn">a calcular</span>',
    ),
  );
});

test("uma linha do historico sem hora de saida nao derruba a tela", () => {
  // `dispatchedAt` e NULAVEL no servidor (`CourierPortalHistoryItem`): uma
  // linha assim em trinta dias nao pode apagar a rota nem a aba Corridas.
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
    hoje.includes("<p><b>7</b><span>entregas</span>"),
    "os totais continuam",
  );
  // Travessao: a hora que falta e dita, nunca fingida.
  assert.ok(hoje.includes("#D-1038 · — → 19:52 · 4,1 km"));
  assert.ok(
    hoje.includes("#D-1035 · 18:58 → 19:20"),
    "as outras entregas continuam listadas",
  );
});

test("Corridas: pagamento como o servidor devolve — modelo, PARCIAL, pendentes e MOTIVO", () => {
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
      "<p><b>7</b><span>entregas</span><small>3 ainda sem acerto com a loja</small></p>",
    ),
  );
  assert.ok(html.includes("<p><b>31,4 km</b><span>de rota</span></p>"));
  assert.equal(html.includes("restaurante confirmar"), false);
  // `centsCalculados` NAO e o total do periodo, e o kicker colado no numero
  // diz isso: sem "até agora" o heroi anuncia como fechado um valor que ainda
  // tem entrega de fora.
  assert.ok(
    html.includes(
      "<span>Você recebe até agora · por km de rota prevista</span>",
    ),
  );
  assert.ok(html.includes('<div class="crun-pay" data-pay="money">'));
  assert.ok(
    html.includes(
      '<b class="crun-earncard__value" data-kind="money">R$ 56,52</b>',
    ),
  );
  assert.ok(
    html.includes(
      '<small class="crun-earncard__legend">6 entregas com valor · 1 ainda sem</small>',
    ),
  );
  assert.ok(html.includes("<b>1 entrega ainda sem valor.</b>"));
  assert.ok(
    html.includes(
      "A distância desta entrega ainda não foi medida — o valor sai quando a rota for registrada.",
    ),
  );
  // POR ULTIMO, de proposito: quem resolve (ver o caso de NADA abaixo).
  assert.ok(
    html.includes("Quem fecha esse valor é o restaurante."),
    "a nota do pendente diz de quem e a acao (`ct.today.pendingWho`)",
  );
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
test("Corridas: com NADA calculado o heroi NAO imprime moeda — diz o motivo e de quem e a acao", () => {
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
      '<b class="crun-earncard__value" data-kind="reason">Ainda sem valor</b>',
    ),
  );
  assert.ok(
    html.includes("<span>Você recebe</span>"),
    "sem modelo, o kicker nao diz 'sem modelo definido'",
  );
  assert.equal(html.includes("sem modelo"), false);
  assert.ok(html.includes("3 entregas esperando valor"));
  // A nota repete a conta e traz a frase do servidor, mais quem resolve.
  assert.ok(html.includes("<b>3 entregas ainda sem valor.</b>"));
  assert.ok(
    html.includes("Forma de pagamento não definida para este entregador."),
  );
  // As tres entregas continuam na lista, cada uma dizendo que falta o valor.
  assert.equal(
    count(
      html,
      '<span class="crun-hist__pay" data-tone="warn">a calcular</span>',
    ),
    3,
  );
  assert.equal(count(html, 'data-pay="pending"'), 3);
  // "entregas feitas" desde o 6.7 (V3-FIN07): ver o caso do PARCIAL acima.
  assert.ok(html.includes("<p><b>3</b><span>entregas</span>"));
  // POR ULTIMO, de proposito: todo o resto acima ja passou no desenho v2.
  assert.ok(
    html.includes(
      "Quem fecha esse valor é o restaurante. Não é erro seu, e não há nada para fazer por aqui.",
    ),
    "a nota do pendente diz de quem e a acao (`ct.today.pendingWho`)",
  );
});

test("Corridas: periodo fechado imprime o total; periodo sem entrega nenhuma imprime R$ 0,00", () => {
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
  assert.ok(
    fechado.includes("<span>Você recebe · por km de rota prevista</span>"),
  );
  assert.ok(fechado.includes("R$ 56,52"));
  assert.ok(
    fechado.includes(
      '<small class="crun-earncard__legend">7 entregas com valor</small>',
    ),
  );
  assert.equal(
    fechado.includes("crun-note-warn"),
    false,
    "sem pendente nao ha nota",
  );
  // Zero entrega vale zero DE VERDADE — este e o unico zero que se imprime.
  const vazio = nbsp(renderApp(ready(completo(0, 0), { tab: "hoje" }), env()));
  assert.ok(vazio.includes('data-kind="money">R$ 0,00</b>'));
  assert.ok(
    vazio.includes(
      '<small class="crun-earncard__legend">Nenhuma entrega neste período.</small>',
    ),
  );
});

test("Corridas: as horas e o dia seguem o fuso da FILIAL quando a view o traz", () => {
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
  // O grupo do dia tambem: "Hoje" e o dia da filial pelo relogio do servidor.
  assert.ok(html.includes('<h3 class="crun-eyebrow">Hoje · 18 set</h3>'));
  assert.ok(
    html.includes("#D-1029 ·"),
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

test("Corridas: 7 dias troca os numeros, a janela e o titulo", () => {
  const html = nbsp(
    renderApp(ready(view, { tab: "hoje", period: "days7" }), env()),
  );
  assert.ok(
    html.includes('data-period="days7" aria-pressed="true">7 dias</button>'),
  );
  assert.ok(html.includes('data-key="totals:days7"'));
  assert.ok(
    html.includes(
      "<p><b>41</b><span>entregas</span><small>12 a 18 de setembro</small></p>",
    ),
  );
  assert.ok(html.includes("176,9 km"));
  assert.ok(html.includes("R$ 318,42"));
  // O dia de cada entrega e o titulo do grupo dela.
  assert.ok(
    html.includes(
      '<h3 class="crun-eyebrow">16 set</h3><div class="crun-hist"><span class="crun-hist__body"><b>Vila Madalena</b>',
    ),
  );
});

test("Ajustes: interruptor opt-in, fatos do desenho e o frescor vindo do servidor", () => {
  const off = renderApp(ready(view, { tab: "posicao" }), env());
  assert.ok(off.includes('role="switch" aria-checked="false"'));
  assert.ok(off.includes("Desligado · a loja não vê onde você está."));
  assert.ok(
    off.includes(
      "Tentativas: 10 s em rota/retorno; 30 s na espera. Aparelho e rede podem demorar mais.",
    ),
  );
  assert.ok(
    off.includes(
      "Cantina da Vila · Pinheiros, no mapa, enquanto a leitura tiver menos de 3 min.",
    ),
  );
  assert.ok(
    off.includes(
      "Última posição e hora. Para guardar o trajeto, ative separadamente o registro abaixo.",
    ),
  );
  assert.ok(
    off.includes(
      "Para ao ocultar/fechar a página, desligar aqui ou vencer o link.",
    ),
  );
  assert.ok(
    off.includes(
      "A loja vê também a última abertura do link, mesmo com o GPS desligado.",
    ),
  );
  assert.ok(off.includes("Posição, precisão e hora."));
  assert.ok(off.includes("Maps/Waze ou tela bloqueada: GPS em segundo plano sem garantia."));
  assert.ok(off.includes("Se ligado, retoma ao voltar com conexão."));

  const on = renderApp(
    ready(view, {
      tab: "posicao",
      position: { consent: true, status: "sent", lastSentAt: 9000, lastObservedAt: 1000 },
    }),
    env(13_000),
  );
  assert.ok(on.includes('role="switch" aria-checked="true"'));
  assert.ok(on.includes("Última leitura aceita há 12 s"));
  assert.ok(on.includes('<i class="crun-gps__dot" aria-hidden="true"></i>'));
});

test("Posicao: cada situacao tem a frase honesta", () => {
  const at = (status: AppState["position"]["status"], consent = true) =>
    renderApp(
      ready(view, {
        tab: "posicao",
        position: { consent, status, lastSentAt: null, lastObservedAt: null },
      }),
      env(),
    );
  assert.ok(at("failed").includes("Nova tentativa com a página visível e conectada."));
  assert.ok(at("paused").includes("Pausado com a página oculta. Retoma ao voltar."));
  assert.ok(at("offline").includes("Pausado sem conexão"));
  assert.ok(at("resuming").includes("Retomando · buscando nova leitura"));
  assert.ok(at("discarded").includes("Leitura descartada"));
  assert.ok(at("sent").includes("leitura sem horário"));
  assert.ok(!at("sent").includes("data-live-seconds"), "missing timestamps cannot become fresh GPS");
  assert.ok(at("locating").includes("Localizando o aparelho…"));
  // Negada e sem suporte DESLIGAM o interruptor (app.ts): a frase que explica
  // por que ele desligou tem de aparecer com o interruptor desligado.
  const denied = at("denied", false);
  assert.ok(denied.includes('role="switch" aria-checked="false"'));
  assert.ok(denied.includes("Localização sem permissão. Libere nas configurações do navegador."));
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
      "Link vencido ou substituído pela loja. Peça outro pelo WhatsApp.",
    ),
  );
  assert.ok(html.includes('href="tel:+551138152040"'));
  assert.ok(html.includes("Ligar para Cantina da Vila · Pinheiros"));
  assert.ok(html.includes("(11) 3815-2040"));
  assert.ok(
    html.includes(
      "Telefone salvo neste aparelho na última abertura do link.",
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
   * Entregas V3 3.6: a rede caida e ESTADO DA CONEXAO e tem regiao propria
   * (`data-key="conn"`), separada do aviso da pagina — no Portal v2, colada no
   * nome dele no cabecalho. A rota continua na tela; a faixa fechavel
   * continua existindo para as outras falhas.
   */
  const stale = reduce(ready(), { type: "load-failed", kind: "network" });
  const html = renderApp(stale, env());
  assert.ok(
    html.includes(
      '<span class="crun-hd__conn" data-key="conn" data-state="offline" aria-live="polite"> · sem conexão</span>',
    ),
  );
  assert.equal(count(html, 'class="crun-banner"'), 0);
  assert.ok(html.includes("Rafael Guimarães"), "a rota continua na tela");
  const fora = renderApp(
    reduce(ready(), { type: "load-failed", kind: "unavailable" }),
    env(),
  );
  assert.ok(
    fora.includes('class="crun-banner" data-tone="error" role="alert"'),
  );
  assert.ok(fora.includes('data-action="dismiss" aria-label="Fechar aviso"'));
});

test("texto do servidor nunca vira markup", () => {
  const hostile = withStops(view, (stop) => ({
    ...stop,
    customerName: '<script>alert("x")</script>',
    address: '<img src=x onerror="y"> · <b>apto</b>',
    items: stop.items.map((item) => ({ ...item, name: "<i>Marmita</i>" })),
  }));
  // A rota, o detalhe e a porta (o nome tambem vai no "Entregue o pedido
  // para ..."): todo texto do cliente passa por `esc()`.
  for (const patch of [
    {},
    noDetalhe("del-1042"),
    { ...naPorta(), ...pago() },
  ]) {
    const html = renderApp(ready(hostile, patch), env());
    assert.equal(html.includes("<script>"), false);
    assert.equal(html.includes("<img"), false);
    assert.equal(html.includes("<i>Marmita"), false);
    assert.ok(html.includes("&lt;script&gt;") || html.includes("&lt;img"));
  }
  assert.ok(
    renderApp(ready(hostile, { ...naPorta(), ...pago() }), env()).includes(
      "Entregue o pedido para &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    ),
  );
  assert.equal(esc(`"'&<>`), "&quot;&#39;&amp;&lt;&gt;");
});

test("acessibilidade: botoes reais com type, icones escondidos, nomes nos controles", () => {
  const telas = [
    ready(view, { tab: "posicao" }),
    ready(),
    ready(view, noDetalhe("del-1042")),
    ready(view, { ...naPorta(), ...pago() }),
    ready(view, { sheet: { type: "incident", id: "del-1042" } }),
    ready(view, { sheet: { type: "nav", id: "del-1042" } }),
  ];
  for (const state of telas) {
    const html = renderApp(state, env());
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    assert.ok(buttons.length > 0);
    for (const button of buttons)
      assert.ok(button.includes('type="button"'), button);
    const icons = html.match(/<svg[^>]*>/g) ?? [];
    for (const icon of icons)
      assert.ok(icon.includes('aria-hidden="true"'), icon);
    // Toda referencia de nome ou descricao aponta para um id que existe.
    for (const [, ids] of html.matchAll(
      /aria-(?:labelledby|describedby)="([^"]+)"/g,
    ))
      for (const id of ids!.split(" "))
        assert.ok(html.includes(`id="${id}"`), `id ausente: ${id}`);
  }
  // O interruptor leva o nome no proprio texto; o grupo de apps, no rotulo.
  const ajustes = renderApp(ready(view, { tab: "posicao" }), env());
  assert.match(
    ajustes,
    /<button[^>]*role="switch"[^>]*data-action="toggle-position"><span class="crun-switch__txt"><b>Compartilhar posição<\/b>/,
  );
  assert.ok(ajustes.includes('role="radiogroup" aria-label="Abrir rotas no"'));
  // A folha e um dialogo com titulo.
  const folha = renderApp(
    ready(view, { sheet: { type: "incident", id: "del-1042" } }),
    env(),
  );
  assert.ok(
    folha.includes(
      'role="dialog" aria-modal="true" aria-labelledby="crun-sheet-title"',
    ),
  );
});

/*
 * O QUE O MOTOBOY VE DEPOIS DE CADA TOQUE — os quatro defeitos de 18/09/2026,
 * quando o dono tocou "Cheguei" em producao e disse, com razao, que "nada
 * aconteceu". O servidor gravou tudo; a tela e que nao contou nada a ele.
 */

test("o 'Entreguei' NAO apaga o carimbo do 'Cheguei': a linha do tempo conta os dois relatos", () => {
  // A parada 1 do fixture ja tem os dois carimbos: chegada 19:49, relato 19:51.
  const detalhe = renderApp(ready(view, noDetalhe("del-1041")), env());
  assert.ok(
    detalhe.includes(
      '<li data-reached="true"><i aria-hidden="true"></i><span>Chegou</span><time>19:49</time></li>' +
        '<li data-reached="true"><i aria-hidden="true"></i><span>Entregue</span><time>19:51</time></li>',
    ),
    detalhe,
  );
  // E a linha da rota diz o relato com a marca do dinheiro no fim.
  assert.ok(
    reportedCard(renderApp(ready(), env())).includes(
      "#D-1041 · entregue 19:51 · aguardando recolhimento",
    ),
  );
  // Baixada pelo operador vira historico, e a regra de PII manda encolher: a
  // linha da rota fica so com codigo, bairro e o acerto — nada da porta.
  const baixada = withStops(view, (stop) =>
    stop.deliveryId === "del-1041"
      ? {
          ...stop,
          status: "DELIVERED",
          deliveredAt: "2026-09-18T22:55:00.000Z",
          settled: true,
        }
      : stop,
  );
  const depois = reportedCard(renderApp(ready(baixada), env()));
  assert.equal(depois.includes("Cheguei"), false);
  assert.equal(depois.includes("Chegou"), false);
});

test("com a acao em voo o botao tocado diz 'Enviando…' — e so ele", () => {
  const arrive = renderApp(tocado(view, "arrive", "del-1042"), env());
  assert.ok(
    botaoPreso(arrive).includes(
      'data-action="arrive" data-id="del-1042" aria-busy="true"><i class="crun-spin" aria-hidden="true"></i><span>Enviando…</span></button>',
    ),
  );
  assert.equal(count(arrive, "Enviando…"), 1);
  const deliver = renderApp(
    tocado(view, "deliver", "del-1042", { ...naPorta(), ...pago() }),
    env(),
  );
  assert.ok(
    botaoPreso(deliver).includes(
      'data-action="deliver" data-id="del-1042" aria-busy="true"><i class="crun-spin" aria-hidden="true"></i><span>Enviando…</span></button>',
    ),
  );
  assert.equal(count(deliver, "Enviando…"), 1);
  assert.equal(deliver.includes("<span>Entreguei</span>"), false);
  // Na rota, o irmao desabilitado continua com o verbo dele.
  assert.ok(
    renderApp(tocado(view, "deliver", "del-1042"), env()).includes(
      'data-action="arrive" data-id="del-1042" disabled><span>Cheguei no local</span></button>',
    ),
  );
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
    botaoPreso(back).includes(
      'data-action="return" aria-busy="true"><i class="crun-spin" aria-hidden="true"></i><span>Enviando…</span></button>',
    ),
  );
  assert.equal(back.includes("<span>Voltei para a loja</span>"), false);
});

test("o relato que deu certo e dito pelo anunciador — sucesso nao vira faixa", () => {
  // O "Cheguei" em voo e a resposta dele: a frase nasce do comando que voltou.
  const chegando = tocado(view, "arrive", "del-1042");
  const ok = reduce(chegando, {
    type: "command-response",
    intentId: chegando.commands[0]!.envelope.intentId,
    view,
    receivedAt: 2000,
  });
  const html = renderApp(ok, env());
  // O estado ainda guarda o desfecho (`notice` info) ...
  assert.equal(ok.notice?.tone, "info");
  // ... mas a faixa do Portal v2 e so de erro: o sucesso desce no aviso de
  // cima (`toast`, montado por `app.ts`) e e dito UMA vez, pelo anunciador.
  assert.equal(html.includes("crun-banner"), false);
  assert.ok(
    html.includes(
      '<p class="crun-sr" role="status" data-key="announce">Chegada registrada no restaurante.</p>',
    ),
  );
  assert.equal(count(html, "Chegada registrada no restaurante."), 1);
  // V3-UX07 (incremento 7): o aviso visual nao repete ao leitor de tela o que
  // o anunciador ja disse.
  const comAviso = renderApp(
    {
      ...ok,
      toast: {
        id: 7,
        title: "Chegada avisada à loja",
        sub: "Rua Harmonia, 312",
        kind: "ok",
        speak: false,
      },
    },
    env(),
  );
  assert.ok(
    comAviso.includes(
      '<p class="crun-sr" role="status" data-key="toast-sr"></p>',
    ),
  );
  assert.ok(
    comAviso.includes(
      '<div class="crun-toasts" aria-hidden="true" data-key="toasts:7">',
    ),
  );
  assert.ok(
    comAviso.includes("<b>Chegada avisada à loja</b>"),
    "o cartao e para os olhos",
  );
  // O aviso que nao tem outro lugar (`speak`) fala pela regiao propria dele.
  const falado = renderApp(
    {
      ...ok,
      toast: {
        id: 8,
        title: "Falta um passo",
        sub: null,
        kind: "warn",
        speak: true,
      },
    },
    env(),
  );
  assert.ok(
    falado.includes(
      '<p class="crun-sr" role="status" data-key="toast-sr">Falta um passo</p>',
    ),
  );
  // A leitura de rotina que vem depois limpa o aviso do estado.
  const rotina = reduce(ok, {
    type: "snapshot",
    view,
    receivedAt: 3000,
    generation: ok.sync.generation,
    startedEpoch: ok.sync.commandEpoch,
  });
  assert.equal(rotina.notice, null);
  assert.equal(renderApp(rotina, env()).includes("crun-banner"), false);
});

test("'Cheguei' move a etiqueta de estado no TOPO do cartao, longe do polegar", () => {
  const arrived = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? { ...stop, arrivedAt: "2026-09-18T23:02:00.000Z", canArrive: false }
      : stop,
  );
  const html = renderApp(ready(arrived), env());
  const card = cartaoAtivo(html);
  assert.ok(
    card.includes(
      '<span class="crun-tag" data-tone="ok">No local · 20:02</span>',
    ),
  );
  assert.ok(card.includes('aria-label="Parada 2, No local · 20:02"'));
  // A etiqueta e a primeira coisa do cartao; o toque mora no botao preso.
  assert.ok(card.indexOf("crun-tag") < card.indexOf("crun-stop__addr"));
  assert.ok(html.indexOf("</main>") < html.indexOf('data-action="door"'));
  // Antes do toque a mesma etiqueta diz so "A caminho".
  assert.ok(
    renderApp(ready(), env()).includes(
      '<span class="crun-tag" data-tone="accent">A caminho</span>',
    ),
  );
});

test("a lista NAO e regiao viva, e cada parada pode receber o foco", () => {
  /*
   * V3-UX07 (incremento 7). Ate aqui a lista inteira era `aria-live`: depois
   * de "Entreguei" o leitor de tela relia as paradas, com o relogio e o
   * cartao da proxima inteiros. O desfecho e a proxima tarefa sao do
   * anunciador, numa frase so, e o foco vai para a parada da vez — que por
   * isso continua focavel. No Portal v2 a da vez e um `<article tabindex=-1>`
   * e as outras sao `<button>` (focaveis por natureza), todas com `data-stop`
   * (o plano B de `focusSelectors`).
   */
  const html = renderApp(ready(), env());
  assert.ok(html.includes('<div class="crun-stops">'));
  assert.equal(html.includes('class="crun-stops" aria-live'), false);
  assert.match(
    html,
    /<article class="crun-stop" [^>]*data-stop="del-1042" tabindex="-1"/,
  );
  const comStop = html.match(/<[a-z]+ [^>]*data-stop="[^"]+"[^>]*>/g) ?? [];
  assert.equal(comStop.length, 3, "as tres paradas, aberta ou compacta");
  for (const tag of comStop)
    assert.ok(tag.startsWith("<button ") || tag.includes('tabindex="-1"'), tag);
  // Sem parada nenhuma, o anunciador continua de pe (a regiao viva e ele).
  const vazia: CourierRunView = { ...view, run: { ...view.run, stops: [] } };
  const semParada = renderApp(ready(vazia), env());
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
 * nenhum lugar onde digitar. Enquanto a parada pedir codigo, a porta abre no
 * passo do codigo e nao ha "Entreguei"; o passo seguinte nasce quando a VIEW
 * disser que a parada nao pede mais (o servidor manda `requiresCode:false`).
 */
const pedeCodigo = withStops(view, (stop) =>
  stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
);

test("parada que pede codigo: a porta abre no passo do codigo, sem 'Entreguei' — e 'Cheguei' fica na rota", () => {
  // Chegar e entregar sao atos diferentes, e chegar nao depende de codigo.
  const rota = renderApp(ready(pedeCodigo), env());
  assert.ok(
    botaoPreso(rota).includes(
      'data-action="arrive" data-id="del-1042"><span>Cheguei no local</span>',
    ),
  );
  assert.equal(count(rota, "crun-code"), 0, "o campo mora na porta");
  const html = renderApp(ready(pedeCodigo, naPorta()), env());
  assert.equal(
    count(html, 'data-action="deliver"'),
    0,
    "o botao ali seria um convite ao 409",
  );
  // SEM `data-complete`: o codigo sai sozinho (`POST /code`), e a entrega e
  // outro passo — nunca codigo e entrega num toque so.
  assert.ok(
    html.includes(
      '<form class="crun-code" data-code data-id="del-1042" data-key="code:del-1042:" novalidate>',
    ),
  );
  assert.equal(html.includes("data-complete"), false);
  assert.ok(
    html.includes('<h2 class="crun-door__title">Peça o código de entrega</h2>'),
  );
  assert.ok(html.includes("Peça os 6 dígitos ao cliente e digite aqui."));
  const card = formDoCodigo(html);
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
  assert.ok(
    botaoPreso(html).includes(
      'data-action="code-go" data-id="del-1042" aria-disabled="true"',
    ),
  );
  // A parada que NAO pede codigo continua exatamente como era: porta sem campo.
  assert.equal(count(renderApp(ready(view, naPorta()), env()), "crun-code"), 0);
});

test("a porta e um passo a passo — codigo, pagamento, entrega — e o 'Conferir' fica cinza ate 6 digitos", () => {
  const passos = (html: string) =>
    [
      ...html.matchAll(
        /<span data-state="(done|now|next)"><i><\/i>([^<]+)<\/span>/g,
      ),
    ].map((match) => `${match[2]}:${match[1]}`);
  const codigo = renderApp(ready(pedeCodigo, naPorta()), env());
  assert.deepEqual(passos(codigo), [
    "Código:now",
    "Pagamento:next",
    "Entrega:next",
  ]);
  assert.ok(codigo.includes('<p class="crun-eyebrow">Passo 1 de 3</p>'));
  // Cinza (`aria-disabled`, tocavel, com a dica) ate os seis digitos.
  const cinza = botaoPreso(codigo);
  assert.ok(cinza.includes('data-tone="off"'));
  assert.ok(cinza.includes('data-hint="Digite os 6 números"'));
  const quatro = botaoPreso(
    renderApp(
      ready(pedeCodigo, {
        ...naPorta(),
        codeDraft: { stopId: "del-1042", value: "4829" },
      }),
      env(),
    ),
  );
  assert.ok(quatro.includes('aria-disabled="true"'));
  // Seis digitos — inclusive como o cliente os le, com o espaco — acendem.
  for (const value of ["482915", "482 915"]) {
    const seis = botaoPreso(
      renderApp(
        ready(pedeCodigo, {
          ...naPorta(),
          codeDraft: { stopId: "del-1042", value },
        }),
        env(),
      ),
    );
    assert.ok(seis.includes('data-tone="accent" data-action="code-go"'), value);
    assert.equal(seis.includes("aria-disabled"), false, value);
  }
  // Codigo aceito: o servidor manda `requiresCode:false`, o codigo vira passo
  // feito e a porta cai no pagamento.
  const conferido = renderApp(
    ready(view, { ...naPorta(), codeOk: { stopId: "del-1042" } }),
    env(),
  );
  assert.deepEqual(passos(conferido), [
    "Código:done",
    "Pagamento:now",
    "Entrega:next",
  ]);
  assert.ok(botaoPreso(conferido).includes('data-action="pay-ok"'));
  // Pagamento confirmado (local, nada sai): o ultimo passo e o "Entreguei".
  const final = renderApp(
    ready(view, { ...naPorta(), codeOk: { stopId: "del-1042" }, ...pago() }),
    env(),
  );
  assert.deepEqual(passos(final), [
    "Código:done",
    "Pagamento:done",
    "Entrega:now",
  ]);
  assert.ok(final.includes("<li>✓ Código conferido</li>"));
  assert.ok(
    botaoPreso(final).includes(
      'data-tone="ok" data-action="deliver" data-id="del-1042"><span>Entreguei</span>',
    ),
  );
  // Sem nada a receber na porta, o passo do pagamento nem existe.
  const semCobranca = withStops(view, (stop) =>
    stop.deliveryId === "del-1042"
      ? {
          ...stop,
          payment: {
            method: "PREPAID",
            changeForCents: null,
            totalCents: null,
            declared: null,
            needsDeclaration: false,
          },
        }
      : stop,
  );
  assert.deepEqual(passos(renderApp(ready(semCobranca, naPorta()), env())), [
    "Entrega:now",
  ]);
});

test("o que ele digitou volta no HTML: o redesenho por innerHTML nao apaga o campo", () => {
  const html = renderApp(
    ready(pedeCodigo, {
      ...naPorta(),
      codeDraft: { stopId: "del-1042", value: "4829" },
    }),
    env(),
  );
  assert.ok(html.includes('value="4829"'));
  // O rascunho e DAQUELA parada: numa outra, o campo nasce vazio.
  const deOutra = renderApp(
    ready(pedeCodigo, {
      ...naPorta(),
      codeDraft: { stopId: "del-1045", value: "4829" },
    }),
    env(),
  );
  assert.ok(formDoCodigo(deOutra).includes('value=""'));
  assert.equal(deOutra.includes('value="4829"'), false);
  // E aspas no valor nao escapam do atributo.
  const torto = renderApp(
    ready(pedeCodigo, {
      ...naPorta(),
      codeDraft: { stopId: "del-1042", value: '"><script>' },
    }),
    env(),
  );
  assert.equal(torto.includes("<script>"), false);
});

test("a recusa do codigo e um alerta DENTRO do bloco do codigo, com as tentativas que sobraram", () => {
  const html = renderApp(
    ready(pedeCodigo, {
      ...naPorta(),
      codeError: {
        stopId: "del-1042",
        text: "Código errado. Restam 3 tentativas.",
        locked: false,
      },
    }),
    env(),
  );
  const card = formDoCodigo(html);
  assert.ok(
    card.includes(
      '<p class="crun-code__err" id="crun-code-erro" role="alert">Código errado. Restam 3 tentativas.</p>',
    ),
  );
  assert.ok(card.includes('aria-invalid="true"'));
  // O campo aponta para a faixa, que por isso existe SEMPRE no HTML (vazia, a
  // folha a esconde) — `aria-describedby` nunca aponta para um id ausente.
  assert.ok(card.includes('aria-describedby="crun-code-dica crun-code-erro"'));
  const semErro = formDoCodigo(renderApp(ready(pedeCodigo, naPorta()), env()));
  assert.ok(semErro.includes('id="crun-code-erro" role="alert"></p>'));
  assert.ok(semErro.includes('id="crun-code-dica"'));
});

test("o codigo como o cliente o le cabe no campo: '482 915' nao e cortado", () => {
  // O motoboy cola o texto formatado da tela do cliente. O campo tem de
  // devolve-lo inteiro no HTML — cortar em "482 91" mandava cinco digitos
  // uteis e queimava uma das cinco tentativas.
  const colado = "482 915";
  const html = renderApp(
    ready(pedeCodigo, {
      ...naPorta(),
      codeDraft: { stopId: "del-1042", value: colado },
    }),
    env(),
  );
  const campo =
    formDoCodigo(html).match(/<input class="crun-code__field"[^>]*>/)?.[0] ??
    "";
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
      ...naPorta(),
      codeError: {
        stopId: "del-1042",
        text: "Tentativas esgotadas. Ligue para a loja liberar a entrega.",
        locked: true,
      },
    }),
    env(),
  );
  const bloco = formDoCodigo(html);
  assert.ok(
    bloco.includes('href="tel:+551138152040"'),
    "o telefone e o da filial",
  );
  assert.ok(bloco.includes("Ligar para Cantina da Vila · Pinheiros"));
  // O mesmo botao da tela "Vencido": `.crun-btn` ja e 56 px de altura e a
  // linha inteira — bem acima dos 44 px do dedo de luva.
  assert.ok(
    bloco.includes(
      '<a class="crun-btn crun-btn--primary crun-btn--wide" href="tel:+551138152040">',
    ),
  );
  // O numero do CLIENTE nao entra na porta travada: o unico link que ela
  // oferece e o da loja.
  assert.deepEqual(aPorta(html).match(/href="tel:[^"]*"/g), [
    'href="tel:+551138152040"',
  ]);
  assert.ok(
    cartaoAtivo(renderApp(ready(pedeCodigo), env())).includes(
      'href="tel:+5511987651042"',
    ),
    "o do cliente segue no cartao da rota",
  );
  // A ajuda sempre expoe o contato da loja; o bloco do codigo so o ganha
  // depois que o servidor trava a conferencia.
  const unlocked = formDoCodigo(renderApp(ready(pedeCodigo, naPorta()), env()));
  assert.equal(unlocked.includes("tel:+551138152040"), false);
});

test("travado sem telefone da filial: a tela DIZ que nao sabe, em vez de mandar ligar", () => {
  const semTel: CourierRunView = {
    ...pedeCodigo,
    branch: { ...pedeCodigo.branch, phone: null },
  };
  const state = ready(semTel, {
    ...naPorta(),
    codeError: {
      stopId: "del-1042",
      text: "Tentativas esgotadas. Ligue para a loja liberar a entrega.",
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
  const bloco = formDoCodigo(html);
  assert.ok(bloco.includes("Não tenho o telefone da loja aqui."));
  assert.equal(/href="tel:/.test(bloco), false);
});

test("travado: o campo e o 'Conferir' param de aceitar dedo", () => {
  const travado = {
    codeError: {
      stopId: "del-1042",
      text: "Tentativas esgotadas. Ligue para a loja liberar a entrega.",
      locked: true,
    },
  } satisfies Partial<AppState>;
  const html = renderApp(
    ready(pedeCodigo, { ...naPorta(), ...travado }),
    env(),
  );
  assert.ok(
    formDoCodigo(html).includes(
      'aria-describedby="crun-code-dica crun-code-erro" disabled/>',
    ),
  );
  // O "Conferir código" sai do rodape: a saida da trava e a loja, no bloco.
  assert.equal(count(html, 'data-action="code-go"'), 0);
  assert.equal(botaoPreso(html), "");
  // "Cheguei" continua vivo na rota: a trava e do codigo, nao da chegada.
  assert.ok(
    botaoPreso(renderApp(ready(pedeCodigo, travado), env())).includes(
      'data-action="arrive" data-id="del-1042"><span>Cheguei no local</span>',
    ),
  );
});

test("com o codigo em voo o botao diz 'Conferindo…' e o campo continua editavel", () => {
  const html = renderApp(
    tocado(pedeCodigo, "code", "del-1042", {
      ...naPorta(),
      codeDraft: { stopId: "del-1042", value: "482915" },
    }),
    env(),
  );
  assert.ok(
    botaoPreso(html).includes(
      'data-action="code-go" data-id="del-1042" aria-busy="true"><i class="crun-spin" aria-hidden="true"></i><span>Conferindo…</span>',
    ),
  );
  // Desabilitar o campo fecharia o teclado do celular no meio da espera — e o
  // que ele digitou continua la, porque o valor vem do estado.
  const campo =
    formDoCodigo(html).match(/<input class="crun-code__field"[^>]*>/)?.[0] ??
    "";
  assert.ok(campo.includes('value="482915"'));
  assert.equal(campo.includes("disabled"), false);
});

/*
 * O SELETOR "COMO O CLIENTE PAGOU" (26/09/2026), NA API ANTERIOR A PORTA v2.
 *
 * O recolhimento da corrida calcula a especie esperada somando o que cada
 * parada recebeu em dinheiro, e ha tres portas em que ele nao sabe: cartao sem
 * credito/debito, balcao sem forma, dinheiro sem nota combinada. O servidor
 * marca essas com `needsDeclaration`, e so nelas o passo do pagamento da porta
 * desenha o seletor — curto, com o que faz sentido naquela porta, e SEM travar
 * a entrega: quem nao sabe dizer ainda entregou.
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

test("cartao na porta: so Crédito e Débito, no passo do pagamento, e a entrega continua livre", () => {
  const html = renderApp(
    ready(ativaCom({ method: "CARD_ON_DELIVERY" }), naPorta()),
    env(),
  );
  const card = aPorta(html);
  assert.ok(card.includes('data-key="step:pay:del-1042"'));
  assert.ok(
    card.includes(
      '<div class="crun-chips crun-chips--wide" role="group" aria-label="Como o cliente pagou">',
    ),
  );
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
  // A pergunta NAO condiciona: sem escolha nenhuma, o botao do passo esta
  // aceso (nem `disabled`, nem cinza)...
  const passo = botaoPreso(html);
  assert.ok(
    passo.includes(
      'data-tone="accent" data-action="pay-ok" data-id="del-1042"',
    ),
  );
  assert.equal(/disabled/.test(passo), false);
  // ... e o "Entreguei" vem depois dela, livre.
  const final = renderApp(
    ready(ativaCom({ method: "CARD_ON_DELIVERY" }), {
      ...naPorta(),
      ...pago(),
    }),
    env(),
  );
  assert.ok(
    botaoPreso(final).includes(
      'data-action="deliver" data-id="del-1042"><span>Entreguei</span>',
    ),
  );
  // Cartao nao tem nota.
  assert.equal(card.includes("Nota recebida"), false);
  // E nada disto na parada "proxima" (del-1045 pede cartao na fixture) nem na
  // relatada, nem na rota: so a porta da ativa pergunta.
  assert.equal(count(renderApp(ready(), env()), 'data-action="declare"'), 0);
  assert.equal(
    count(
      renderApp(ready(view, noDetalhe("del-1045")), env()),
      'data-action="declare"',
    ),
    0,
  );
});

test("sem forma nenhuma (UNKNOWN): as cinco; escolhido Dinheiro, o campo da nota nasce com o total", () => {
  const card = aPorta(
    renderApp(ready(ativaCom({ method: "UNKNOWN" }), naPorta()), env()),
  );
  assert.deepEqual(alvosDoSeletor(card), [
    "CASH",
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
    "PIX_EXTERNAL",
    "VOUCHER",
  ]);
  assert.equal(card.includes("Nota recebida"), false, "sem escolha, sem nota");
  const escolhido = aPorta(
    renderApp(
      ready(ativaCom({ method: "UNKNOWN" }), {
        ...naPorta(),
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
  const html = renderApp(
    ready(ativaCom({ method: "CASH", changeForCents: null }), naPorta()),
    env(),
  );
  const card = aPorta(html);
  assert.equal(count(card, 'data-action="declare"'), 0);
  assert.ok(card.includes("Nota recebida"));
  assert.ok(card.includes('value="84,90"'));
  assert.ok(
    botaoPreso(html).includes(
      'data-action="pay-ok" data-id="del-1042"><span>Recebi o dinheiro</span>',
    ),
  );
  // O que ele digitou volta no HTML: o redesenho por string nao apaga o campo.
  const digitado = aPorta(
    renderApp(
      ready(ativaCom({ method: "CASH", changeForCents: null }), {
        ...naPorta(),
        declarationDraft: { stopId: "del-1042", method: null, tendered: "100" },
      }),
      env(),
    ),
  );
  assert.ok(digitado.includes('value="100"'));
  assert.equal(digitado.includes('value="84,90"'), false);
});

test("needsDeclaration falso: nenhum seletor, e a porta chega ao 'Entreguei' de sempre", () => {
  // A fixture: del-1042 e dinheiro COM nota combinada — nada a perguntar.
  assert.equal(
    count(renderApp(ready(view, naPorta()), env()), 'data-action="declare"'),
    0,
  );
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
    const passo = renderApp(ready(ativaCom(payment), naPorta()), env());
    assert.equal(count(passo, 'data-action="declare"'), 0, payment.method);
    const final = renderApp(
      ready(ativaCom(payment), { ...naPorta(), ...pago() }),
      env(),
    );
    assert.equal(count(final, 'data-action="deliver"'), 1, payment.method);
  }
});

test("V4: codigo e declaracao sao passos da MESMA porta, um de cada vez", () => {
  const cartaoComCodigo = withStops(
    ativaCom({ method: "CARD_ON_DELIVERY" }),
    (stop) =>
      stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
  );
  const html = renderApp(ready(cartaoComCodigo, naPorta()), env());
  const card = aPorta(html);
  assert.ok(card.includes("crun-code"));
  assert.ok(card.includes("<i></i>Código</span>"));
  assert.ok(card.includes("<i></i>Pagamento</span>"));
  assert.equal(count(html, 'data-action="code-go"'), 1);
  assert.equal(count(html, 'data-action="deliver"'), 0);
  assert.equal(
    count(card, 'data-action="declare"'),
    0,
    "a pergunta e o passo 2",
  );
  // O codigo passou (a view volta sem `requiresCode`): a mesma porta pergunta
  // a forma, e o "Entreguei" ainda nao existe.
  const depois = renderApp(
    ready(ativaCom({ method: "CARD_ON_DELIVERY" }), {
      ...naPorta(),
      codeOk: { stopId: "del-1042" },
    }),
    env(),
  );
  assert.deepEqual(alvosDoSeletor(aPorta(depois)), [
    "CREDIT_MACHINE",
    "DEBIT_MACHINE",
  ]);
  assert.equal(count(depois, 'data-action="code-go"'), 0);
  assert.equal(count(depois, 'data-action="deliver"'), 0);
});

test("a nota ilegivel e um alerta DENTRO do passo do pagamento; em voo os alvos apagam como os irmaos", () => {
  const texto = "Confira a nota recebida: só números, em reais.";
  const card = aPorta(
    renderApp(
      ready(ativaCom({ method: "UNKNOWN" }), {
        ...naPorta(),
        declarationError: { stopId: "del-1042", text: texto },
      }),
      env(),
    ),
  );
  assert.ok(
    card.includes(`<p class="crun-declare__err" role="alert">${texto}</p>`),
  );
  // A faixa existe SEMPRE (vazia): a regiao de alerta ja esta la quando a
  // recusa chegar.
  const semErro = aPorta(
    renderApp(ready(ativaCom({ method: "UNKNOWN" }), naPorta()), env()),
  );
  assert.ok(semErro.includes('<p class="crun-declare__err" role="alert"></p>'));
  const emVoo = renderApp(
    tocado(ativaCom({ method: "UNKNOWN" }), "deliver", "del-1042", naPorta()),
    env(),
  );
  const alvos =
    aPorta(emVoo).match(/<button[^>]*data-action="declare"[^>]*>/g) ?? [];
  assert.equal(alvos.length, 5);
  for (const alvo of alvos) assert.ok(alvo.includes("disabled"), alvo);
  assert.match(
    botaoPreso(emVoo),
    /data-action="pay-ok" data-id="del-1042" disabled/,
  );
});

test("porta v2: o passo do pagamento so avanca quando o que ele vai declarar fecha", () => {
  // A porta como o servidor 4.2 a manda (`doorV2`): estado, base e formas.
  const cartaoV2: CourierRunView = {
    ...withStops(view, (stop) =>
      stop.deliveryId === "del-1042"
        ? ({
            ...stop,
            payment: {
              method: "CARD_ON_DELIVERY",
              changeForCents: null,
              totalCents: 12990,
              declared: null,
              needsDeclaration: false,
              state: "DUE",
              dueCents: 12990,
              expected: "CARD_ON_DELIVERY",
              allowedMethods: [
                "CASH",
                "CREDIT_MACHINE",
                "DEBIT_MACHINE",
                "PIX_EXTERNAL",
              ],
              basis: {
                dueCents: 12990,
                state: "DUE",
                declarationRevision: null,
              },
              declaration: null,
              proven: { paidCents: 0, online: "NONE" },
            },
          } as CourierStop)
        : stop,
    ),
    doorV2: true,
  } as CourierRunView;
  // Sem a bandeira, o botao fica cinza e o toque diz o que falta (o mesmo
  // texto que `payChoice` usa para recusar no `app.ts`).
  const semBandeira = nbsp(renderApp(ready(cartaoV2, naPorta()), env()));
  assert.ok(
    semBandeira.includes(
      '<h2 class="crun-door__title">Cobre R$ 129,90 no cartão</h2>',
    ),
  );
  assert.deepEqual(
    [
      ...semBandeira.matchAll(
        /data-action="pay" data-id="del-1042" data-method="method:([A-Z_]+)"/g,
      ),
    ]
      .map((match) => match[1])
      .slice(0, 2),
    ["CREDIT_MACHINE", "DEBIT_MACHINE"],
  );
  assert.ok(
    botaoPreso(semBandeira).includes(
      'data-tone="off" data-action="pay-ok" data-id="del-1042" aria-disabled="true" data-hint="Escolha crédito ou débito"',
    ),
  );
  // "Recebi so uma parte" sem o valor: o motivo da espera e o rotulo do
  // `payChoice` ("Informe o valor recebido").
  const semValorParcial = renderApp(
    ready(cartaoV2, {
      ...naPorta(),
      declarationDraft: {
        stopId: "del-1042",
        method: "DEBIT_MACHINE",
        tendered: null,
        mode: "partial",
      },
    }),
    env(),
  );
  assert.ok(
    botaoPreso(semValorParcial).includes(
      'aria-disabled="true" data-hint="Informe o valor recebido"',
    ),
  );
  // Com a bandeira, acende — e diz o que a entrega vai declarar.
  const debito = nbsp(
    renderApp(
      ready(cartaoV2, {
        ...naPorta(),
        declarationDraft: {
          stopId: "del-1042",
          method: "DEBIT_MACHINE",
          tendered: null,
        },
      }),
      env(),
    ),
  );
  assert.ok(
    botaoPreso(debito).includes(
      'data-tone="accent" data-action="pay-ok" data-id="del-1042"><span>Pagamento aprovado</span>',
    ),
  );
  assert.ok(
    debito.includes(
      '<p class="crun-commit">Ao concluir, você informa: recebeu R$ 129,90 em débito.</p>',
    ),
  );
});

test("depois da ultima parada a volta traz o resumo curto — sem dinheiro e sem repetir a confirmacao por pedido", () => {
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
  const html = nbsp(renderApp(ready(due), env()));
  const inicio = html.indexOf('<section class="crun-sum"');
  const resumo = html.slice(inicio, html.indexOf("</section>", inicio));
  assert.ok(resumo.includes('<h3 class="crun-eyebrow">Resumo da saída</h3>'));
  assert.equal(count(resumo, 'class="crun-sum__row"'), 3);
  assert.ok(resumo.includes("<span>#D-1045 · entregue 20:05</span>"));
  // Contagens e marcas, e nenhum dinheiro: a especie esperada e conta da loja.
  const volta = html.slice(
    html.indexOf('data-key="main:agora:return"'),
    html.indexOf("</main>"),
  );
  assert.equal(volta.includes("R$"), false);
  // E a confirmacao por pedido fica na rota, nao no resumo da volta.
  assert.equal(resumo.includes("aguardando"), false);
  assert.equal(resumo.includes("o restaurante confirma"), false);
  assert.ok(
    botaoPreso(html).includes('data-action="return"'),
    "Voltei quando o servidor permite",
  );
  // Recolhida pela loja, o resumo sai: a volta acabou.
  const confirmed: CourierRunView = {
    ...due,
    run: {
      ...due.run,
      canReturn: false,
      returnedAt: "2026-09-18T23:15:00.000Z",
    },
  };
  assert.equal(renderApp(ready(confirmed), env()).includes("crun-sum"), false);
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
      ...naPorta(),
      codeDraft: { stopId: "del-1042", value: "482915" },
      notice: { tone: "error", text: "Código errado. Restam 3 tentativas." },
    }),
    env(),
  );
  assert.ok(html.includes('class="crun-banner"'), "o aviso esta na tela");
  assert.equal(
    count(html, "482915"),
    1,
    "o valor so pode existir no `value` do proprio campo",
  );
  for (const atributo of html.match(/aria-label="[^"]*"/g) ?? []) {
    assert.equal(atributo.includes("482915"), false);
  }
  // Nem no botao preso, nem na dica dele.
  assert.equal(botaoPreso(html).includes("482"), false);
});

/*
 * ENTREGAS V3.5 — REGIOES COM IDENTIDADE, O ERRO NO CARTAO E O ANUNCIADOR.
 */
test("o erro do toque aparece DENTRO do contexto do alvo, e o anunciador existe sempre", () => {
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
    "o erro mora no cartao que falhou",
  );
  assert.equal(count(html, "crun-stop__err"), 1, "e so nele");
  // Com a porta aberta, o mesmo erro mora na porta (e so nela).
  const porta = renderApp({ ...falha, ...naPorta(), ...pago() }, env());
  assert.ok(aPorta(porta).includes(`<p class="crun-stop__err">${texto}</p>`));
  assert.equal(count(porta, "crun-stop__err"), 1);
  // A faixa do topo continua (outro ciclo), e o anunciador diz o desfecho.
  // V3-UX07 (incremento 7): com a mesma frase do anunciador a faixa nao e
  // mais `role="alert"` — o leitor de tela a dizia duas vezes.
  assert.ok(
    html.includes(
      '<div class="crun-banner" data-tone="error" data-key="notice">',
    ),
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
  assert.match(
    html,
    /<article [^>]*data-stop="del-1042" tabindex="-1"[^>]* data-key="s:del-1042:"/,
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

test("o erro do 'Voltei' fica na tela da volta; o do codigo continua na faixa do codigo", () => {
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
  const volta = html.slice(
    html.indexOf('data-key="main:agora:return"'),
    html.indexOf("</main>"),
  );
  assert.ok(
    volta.includes(
      '<p class="crun-stop__err">Muitas tentativas. Espere um minuto e tente de novo.</p>',
    ),
  );
  assert.equal(count(html, "crun-stop__err"), 1);
  // O codigo tem a faixa propria (`codeError`): nada duplicado na porta.
  const conferindo = tocado(pedeCodigo, "code", "del-1042", naPorta());
  const errou = reduce(conferindo, {
    type: "command-failed",
    intentId: conferindo.commands[0]!.envelope.intentId,
    kind: "other",
    code: "DELIVERY_CODE_WRONG",
    restantes: 3,
  });
  const codigo = renderApp(errou, env());
  assert.equal(count(codigo, "crun-stop__err"), 0);
  assert.ok(
    formDoCodigo(codigo).includes("Código errado. Restam 3 tentativas."),
  );
  assert.equal(count(codigo, "Código errado. Restam 3 tentativas."), 1);
});

/*
 * ENTREGAS V3 3.3 — "SEM CONFIRMACAO DO ENVIO", no contexto do alvo.
 */
test("envio sem desfecho: a faixa e o 'Conferir envio' moram no contexto do alvo, o alvo trava mostrando o que foi ENVIADO", () => {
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
  const faixa = '<div class="crun-unsettled" data-phase="uncertain"><p>';
  const conferir = `<button type="button" class="crun-btn crun-btn--quiet" data-action="reconcile" data-id="${envelope.intentId}">Conferir envio</button>`;
  // Na rota: no cartao da parada da vez, e so nele.
  const html = renderApp(incerto, env());
  const card = cartaoAtivo(html);
  assert.equal(
    count(html, 'class="crun-unsettled"'),
    1,
    "so no cartao do alvo",
  );
  assert.ok(card.includes(faixa));
  assert.ok(
    card.includes(
      "<span>Envio sem confirmação: não sabemos se a loja recebeu.</span>",
    ),
  );
  assert.ok(card.includes(conferir));
  // A frase antiga, que afirmava sem saber, nao existe mais.
  assert.equal(html.includes("Não foi registrado"), false);
  assert.equal(count(html, "crun-stop__err"), 0, "incerto nao e erro");
  // Na porta, no passo da entrega: a mesma faixa, e o "Entreguei" trava.
  const final = renderApp({ ...incerto, ...naPorta(), ...pago() }, env());
  assert.equal(count(final, 'class="crun-unsettled"'), 1);
  assert.ok(aPorta(final).includes(conferir));
  assert.match(
    botaoPreso(final),
    /data-action="deliver" data-id="del-1042" disabled/,
  );
  // No passo do pagamento: o seletor trava com a forma ENVIADA marcada.
  const passo = aPorta(renderApp({ ...incerto, ...naPorta() }, env()));
  assert.match(
    passo,
    /data-method="DEBIT_MACHINE" aria-pressed="true" disabled/,
  );
  assert.match(
    passo,
    /data-method="CREDIT_MACHINE" aria-pressed="false" disabled/,
  );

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
      `data-action="reconcile" data-id="${envelope.intentId}" disabled aria-busy="true"><i class="crun-spin" aria-hidden="true"></i><span>Conferir envio</span></button>`,
    ),
  );

  // O codigo incerto: o campo trava com os digitos ENVIADOS, e so nele.
  const pede = ready(pedeCodigo, naPorta());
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
  assert.ok(aPorta(campo).includes('class="crun-unsettled"'));
  assert.match(
    botaoPreso(campo),
    /data-action="code-go" data-id="del-1042" disabled/,
  );
});

test("o 'Voltei' sem desfecho mostra a faixa na tela da volta", () => {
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
  const volta = html.slice(
    html.indexOf('data-key="main:agora:return"'),
    html.indexOf("</main>"),
  );
  assert.ok(volta.includes('class="crun-unsettled" data-phase="uncertain"'));
  assert.match(botaoPreso(html), /data-action="return" disabled/);
  assert.equal(count(html, 'class="crun-unsettled"'), 1);
});

test("a pilula do GPS e uma regiao so dela, em todos os estados", () => {
  const at = (status: AppState["position"]["status"], consent = true) =>
    renderApp(
      ready(view, {
        tab: "posicao",
        position: { consent, status, lastSentAt: 500, lastObservedAt: 100 },
      }),
      env(),
    );
  for (const status of [
    "off",
    "locating",
    "resuming",
    "paused",
    "offline",
    "discarded",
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
  assert.ok(reserva.includes("Próxima saída · retirar na loja"));
  assert.ok(reserva.includes("#D-2001"));
  assert.ok(reserva.includes("2× Pizza, 1× Suco"));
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
    comReserva.includes(
      '</div></div><section class="crun-rsv" data-key="rsv">',
    ),
    "a reserva nasce DEPOIS de a lista de paradas fechar",
  );
  assert.equal(count(comReserva, 'data-stop="del-2001"'), 0);
  // So na aba Agora.
  assert.equal(
    count(renderApp(ready(view, { tab: "hoje" }), env()), 'data-key="rsv"'),
    0,
  );
});

/*
 * A SAIDA NOVA (Portal v2): antes de sair, ele confere as sacolas. Nenhum
 * comando da rota existe nesta fase — "Cheguei" so depois que ele sai — e o
 * "Conferi tudo, vou sair" fica cinza (tocavel, com a dica) ate a ultima
 * sacola marcada. A conferencia e LOCAL: nada vai ao servidor.
 */
test("saida nova: sem comando da rota antes da conferencia, e a saida so acende com todas as sacolas", () => {
  const nova = withStops(view, (stop) => ({
    ...stop,
    arrivedAt: null,
    courierReportedDeliveredAt: null,
    canArrive: stop.deliveryId === "del-1041",
    canDeliver: stop.deliveryId === "del-1041",
  }));
  const html = nbsp(renderApp(ready(nova), env()));
  assert.ok(html.includes('data-key="main:agora:dispatch"'));
  assert.ok(html.includes('<i aria-hidden="true"></i>Saída pronta</p>'));
  assert.doesNotMatch(html, /data-action="(?:arrive|door|deliver|return)"/);
  assert.equal(count(html, 'data-action="bag"'), 3);
  // A sacola diz codigo, itens e o que cobrar — nunca preco de item.
  assert.ok(
    html.includes(
      "<b>#D-1042 · 4 itens</b><span>2× Marmita P, 1× Guaraná 2 L, 1× Farofa</span>",
    ),
  );
  assert.ok(
    botaoPreso(html).includes(
      'data-action="depart" aria-disabled="true" data-hint="Marque os 3 pedidos para iniciar"',
    ),
  );
  const marcadas = renderApp(
    ready(nova, { bags: ["del-1041", "del-1042", "del-1045"] }),
    env(),
  );
  assert.equal(count(marcadas, 'aria-pressed="true"'), 3);
  assert.ok(
    botaoPreso(marcadas).includes(
      'data-tone="accent" data-action="depart"><span>Conferi tudo, vou sair</span>',
    ),
  );
  // Saida conferida neste aparelho: a rota aparece, com o "Cheguei" da vez.
  const saiu = renderApp(
    ready(nova, { departed: [departureKey(nova)!] }),
    env(),
  );
  assert.ok(saiu.includes('data-key="main:agora:route"'));
  assert.ok(
    botaoPreso(saiu).includes('data-action="arrive" data-id="del-1041"'),
  );
});
