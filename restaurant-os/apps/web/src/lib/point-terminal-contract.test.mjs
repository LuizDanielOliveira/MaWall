import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  POINT_UNAVAILABLE_ACTION,
  canOfferTerminalCharge,
  isTerminalDisabledError,
  POINT_UNAVAILABLE_REASONS,
  TERMINAL_PANEL_SITUATIONS,
  pointUnavailableReason,
  pointUnavailableTextKey,
  terminalCancelPlan,
  terminalChargeIsDead,
  terminalChargeIsLive,
  terminalChargeMethod,
  terminalChargeNeedsPoll,
  terminalPanelSituation,
} from "./point-terminal.js";
/*
 * O catalogo de `settings` e o de `waiter` sao PARTES LAZY (ver LOCALE_PARTS em
 * i18n/index.ts): em runtime o i18next junta as metades por deep-merge, mas
 * aqui, que le os MODULOS, e preciso juntar na mao. Importar so o nucleo
 * deixaria este contrato verde sobre um objeto vazio.
 */
import ptBRWaiter from "../i18n/locales/parts/pt-BR.waiter.ts";
import enUSWaiter from "../i18n/locales/parts/en-US.waiter.ts";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import enUSSettings from "../i18n/locales/parts/en-US.settings.ts";
import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";

/**
 * A MAQUININHA COMO PERIFERICO — as afirmacoes que precisam ser verdade.
 *
 * Este trilho tem duas propriedades que nenhum outro meio de pagamento do
 * sistema tem, e as duas produzem defeitos que ninguem ve acontecer:
 *
 *  1. A RECUSA E CLASSIFICADA. Sao seis motivos com seis saidas diferentes —
 *     tres o dono resolve, um passa sozinho, um e decisao da filial. Um texto
 *     generico no lugar deles manda o garcom chamar suporte por coisas que se
 *     resolvem em um clique, e nao aparece em teste nenhum porque a tela
 *     "funciona".
 *
 *  2. CANCELAR E UMA CORRIDA. `ALREADY_PAID` chega pelo botao de CANCELAR e
 *     significa que o cliente JA PAGOU. Pintar de erro tudo o que volta dali —
 *     que e o reflexo — faz o garcom cobrar o mesmo cartao duas vezes.
 */

const catalogos = [
  ["pt-BR", { ...ptBRCore, ...ptBRWaiter, ...ptBRSettings }],
  ["en-US", { ...enUSCore, ...enUSWaiter, ...enUSSettings }],
];

const busca = (catalogo, caminho) =>
  caminho.split(".").reduce((no, parte) => no?.[parte], catalogo);

const read = (caminho) =>
  readFileSync(new URL(caminho, import.meta.url), "utf8").replace(/\r\n/g, "\n");

/**
 * Codigo sem comentario: mencionar uma funcao em prosa NAO e chama-la.
 *
 * Sem isto, o proprio comentario que explica por que o painel evita
 * `toLocaleString()` reprovava a assercao que exige que ele nao o chame — o
 * contrato brigava com a documentacao da regra que ele guarda.
 */
const semComentarios = (fonte) =>
  fonte.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/\/\/[^\n]*/g, "");

test("os sete motivos de recusa tem frase PROPRIA nos dois catalogos", () => {
  // Seis desde o inicio; o setimo (PROVIDER_UNREACHABLE) entrou em 03/09/2026,
  // quando a recusa do aparelho deixou de escapar como 500 em ingles.
  assert.equal(
    POINT_UNAVAILABLE_REASONS.length,
    7,
    "a lista de motivos deixou de espelhar `PointUnavailableReason` do servidor",
  );

  for (const superficie of ["waiter", "settings"]) {
    for (const [idioma, catalogo] of catalogos) {
      const vistas = new Map();
      for (const reason of POINT_UNAVAILABLE_REASONS) {
        const chave = pointUnavailableTextKey(superficie, reason);
        assert.ok(chave, `${reason} nao produz chave em ${superficie}`);

        const frase = busca(catalogo, chave);
        assert.equal(
          typeof frase,
          "string",
          `${idioma} nao tem "${chave}" — o i18next roda sem fallback textual, entao a tela imprimiria a chave crua no lugar da explicacao`,
        );
        assert.ok(
          frase.length > 40,
          `${idioma} "${chave}" e curta demais para dizer o que fazer: "${frase}"`,
        );

        /*
         * NENHUM MOTIVO CAI NO TEXTO DE OUTRO. Duas frases iguais significam
         * que alguem colapsou duas causas com saidas diferentes — que e
         * exatamente o texto generico que este contrato existe para impedir.
         */
        const anterior = vistas.get(frase);
        assert.equal(
          anterior,
          undefined,
          `${idioma}/${superficie}: ${reason} e ${anterior} compartilham a MESMA frase; sao saidas diferentes e precisam de textos diferentes`,
        );
        vistas.set(frase, reason);
      }
    }
  }
});

test("cada motivo aponta para uma acao, e so o transitorio oferece retentativa", () => {
  for (const reason of POINT_UNAVAILABLE_REASONS) {
    assert.ok(
      POINT_UNAVAILABLE_ACTION[reason],
      `${reason} nasceu sem acao: a tela nao saberia o que oferecer depois da frase`,
    );
  }
  assert.deepEqual(
    Object.keys(POINT_UNAVAILABLE_ACTION).sort(),
    [...POINT_UNAVAILABLE_REASONS].sort(),
    "o mapa de acoes e a lista de motivos divergiram",
  );

  /*
   * SO `CREDENTIAL_UNREADABLE` PASSA SOZINHO. Oferecer "tentar de novo" nos
   * outros cinco convida o garcom ao mesmo toque inutil com o cliente
   * esperando, ate ele desistir do app — e nenhum deles muda por insistir.
   */
  // ...e o provedor que nao respondeu AGORA (setimo motivo, 03/09/2026 —
  // antes escapava como 500 em ingles): transitorio como a credencial.
  const retentaveis = POINT_UNAVAILABLE_REASONS.filter(
    (reason) => POINT_UNAVAILABLE_ACTION[reason] === "RETRY",
  );
  assert.deepEqual(retentaveis, ["CREDENTIAL_UNREADABLE", "PROVIDER_UNREACHABLE"]);

  /*
   * "Pareie uma maquininha" e "a maquininha esta em modo autonomo" levam a
   * lugares distintos: procurar aparelho novo nao conserta o modo do aparelho
   * que ja esta la, e ligar o modo integrado nao existe para quem nao pareou.
   */
  assert.notEqual(
    POINT_UNAVAILABLE_ACTION.NO_TERMINAL_PAIRED,
    POINT_UNAVAILABLE_ACTION.TERMINAL_NOT_ACCEPTING,
  );
});

test("motivo desconhecido nao vira frase, e 503 sem codigo nao vira motivo", () => {
  const recusa = (payload) => ({ status: 503, payload });

  assert.equal(
    pointUnavailableReason(recusa({ code: "POINT_TERMINAL_UNAVAILABLE", reason: "NO_TERMINAL_PAIRED" })),
    "NO_TERMINAL_PAIRED",
  );

  /*
   * 503 do balanceador — provedor fora do ar, deploy em andamento — chega com
   * o MESMO status e sem motivo nenhum. Confiar no status vestiria uma queda
   * de rede de "nenhuma maquininha pareada" e mandaria o lojista parear um
   * aparelho que ja esta pareado.
   */
  assert.equal(pointUnavailableReason({ status: 503, payload: null }), null);
  assert.equal(pointUnavailableReason({ status: 503 }), null);
  assert.equal(pointUnavailableReason(new Error("boom")), null);
  assert.equal(pointUnavailableReason(null), null);

  /*
   * Um motivo que o servidor passou a devolver e este cliente ainda nao conhece
   * NAO pode virar chave: sem frase no catalogo, a tela imprimiria
   * "waiter.checkout.terminal.unavailable.MOTIVO_NOVO" para o garcom.
   */
  assert.equal(
    pointUnavailableReason(recusa({ code: "POINT_TERMINAL_UNAVAILABLE", reason: "MOTIVO_NOVO" })),
    null,
  );
  assert.equal(pointUnavailableTextKey("waiter", null), null);
  assert.equal(pointUnavailableTextKey("waiter", "MOTIVO_NOVO"), null);
});

test("ALREADY_PAID leva ao caminho de SUCESSO e nunca ao de erro", () => {
  const plano = terminalCancelPlan("ALREADY_PAID");

  assert.equal(
    plano.tone,
    "success",
    "o veredito chega pelo botao de CANCELAR, e o reflexo e pinta-lo de erro. Ele significa que o cartao JA foi debitado: dito como falha, o garcom cobra o mesmo cliente duas vezes",
  );
  assert.notEqual(plano.tone, "warning");
  assert.equal(
    plano.keepCharge,
    true,
    "o dinheiro existe e a comanda ainda vai receber o pagamento: soltar a cobranca aqui liberaria o registro manual do mesmo valor",
  );
  assert.equal(
    plano.messageKey,
    "waiter.checkout.terminal.cancelVerdict.alreadyPaid",
  );

  for (const [idioma, catalogo] of catalogos) {
    const frase = busca(catalogo, plano.messageKey);
    assert.equal(typeof frase, "string", `${idioma} sem a frase de ALREADY_PAID`);
  }
});

test("CANCELED volta ao inicio e UNKNOWN nao afirma nada sobre o dinheiro", () => {
  const cancelado = terminalCancelPlan("CANCELED");
  assert.equal(cancelado.keepCharge, false, "nao ha mais nada para esperar");
  assert.equal(cancelado.tone, "neutral");

  const incerto = terminalCancelPlan("UNKNOWN");
  assert.equal(incerto.tone, "warning");
  assert.equal(
    incerto.keepCharge,
    true,
    "fechar aqui seria escolher entre duas mentiras: a cobranca fica aberta e a consulta autoritativa resolve",
  );

  /*
   * As tres frases sao DIFERENTES entre si. "Cancelado", "o cliente ja pagou" e
   * "nao deu para confirmar" descrevem tres estados do dinheiro, e colapsar
   * dois deles e o defeito mais caro desta tela.
   */
  const chaves = ["CANCELED", "ALREADY_PAID", "UNKNOWN"].map(
    (v) => terminalCancelPlan(v).messageKey,
  );
  assert.equal(new Set(chaves).size, 3);
  for (const [idioma, catalogo] of catalogos) {
    const frases = chaves.map((chave) => busca(catalogo, chave));
    for (const [indice, frase] of frases.entries()) {
      assert.equal(
        typeof frase,
        "string",
        `${idioma} sem a frase de ${chaves[indice]}`,
      );
    }
    assert.equal(new Set(frases).size, 3, `${idioma} repetiu frase entre vereditos`);
  }

  /*
   * Um veredito que este cliente nao conhece cai no INCERTO, nunca no
   * cancelado: seria afirmar que a maquininha parou a partir de uma palavra
   * que nao entendemos, com um cartao possivelmente ja debitado.
   */
  const desconhecido = terminalCancelPlan("SOMETHING_NEW");
  assert.equal(desconhecido.verdict, "UNKNOWN");
  assert.equal(desconhecido.tone, "warning");
  assert.equal(desconhecido.keepCharge, true);
});

test("cobranca viva bloqueia o registro manual ate liquidar", () => {
  const cobranca = (state, settled = false) => ({ state, settled });

  for (const state of ["OPEN", "ON_TERMINAL", "PROCESSING"]) {
    assert.equal(terminalChargeIsLive(cobranca(state)), true, state);
    assert.equal(terminalChargeNeedsPoll(cobranca(state)), true, state);
  }

  /*
   * `FINISHED` ainda nao liquidado continua VIVO. Entre o aparelho aprovar e a
   * comanda receber o pagamento existe uma gravacao no servidor; soltar a
   * cobranca ali abriria a janela de um segundo em que o garcom anota a mao o
   * mesmo valor que ja entrou.
   */
  assert.equal(terminalChargeIsLive(cobranca("FINISHED")), true);
  assert.equal(terminalChargeNeedsPoll(cobranca("FINISHED")), true);
  assert.equal(terminalChargeNeedsPoll(cobranca("FINISHED", true)), false);

  /*
   * Morta ela nao prende mais nada — senao a mesa ficaria presa numa espera
   * que nunca termina, com o garcom sem NENHUMA forma de fechar a conta.
   */
  for (const state of ["CANCELED", "ERROR"]) {
    assert.equal(terminalChargeIsDead(cobranca(state)), true, state);
    assert.equal(terminalChargeIsLive(cobranca(state)), false, state);
    assert.equal(terminalChargeNeedsPoll(cobranca(state)), false, state);
  }

  assert.equal(terminalChargeIsLive(null), false);
  assert.equal(terminalChargeIsDead(null), false);
  assert.equal(terminalChargeNeedsPoll(null), false);
});

test("o painel distingue os quatro estados que enganam de formas diferentes", () => {
  const aparelho = (extra) => ({
    publicId: "t1",
    label: "Salao",
    deviceId: "PAX-1",
    acceptsRemoteOrders: true,
    active: true,
    lastSeenAt: null,
    ...extra,
  });

  assert.equal(
    terminalPanelSituation({ accountLinked: false, terminals: [aparelho()] }),
    "SEM_CONTA",
    "sem conta vinculada nao ha como falar com aparelho nenhum, mesmo com linha pareada no banco",
  );
  assert.equal(
    terminalPanelSituation({ accountLinked: true, terminals: [] }),
    "SEM_MAQUININHA",
  );
  assert.equal(
    terminalPanelSituation({
      accountLinked: true,
      terminals: [aparelho({ active: false })],
    }),
    "INATIVA",
    "existe linha pareada e alguem a desligou: mandar procurar aparelho novo faria o lojista procurar o que ja esta ali",
  );
  assert.equal(
    terminalPanelSituation({
      accountLinked: true,
      terminals: [aparelho({ acceptsRemoteOrders: false })],
    }),
    "MODO_AUTONOMO",
    "pareada, ativa e cega para o que o sistema manda — o estado que mais engana",
  );
  assert.equal(
    terminalPanelSituation({ accountLinked: true, terminals: [aparelho()] }),
    "PRONTA",
  );

  /*
   * Com dois aparelhos, basta UM ativo aceitando ordens: o outro em modo
   * autonomo nao impede a cobranca de sair. Dizer "modo autonomo" aqui faria o
   * lojista mexer numa maquininha que esta funcionando.
   */
  assert.equal(
    terminalPanelSituation({
      accountLinked: true,
      terminals: [aparelho({ acceptsRemoteOrders: false }), aparelho({ publicId: "t2" })],
    }),
    "PRONTA",
  );

  assert.equal(terminalPanelSituation(null), "SEM_CONTA");
});

test("cada situacao do painel tem cracha e explicacao nos dois catalogos", () => {
  assert.equal(TERMINAL_PANEL_SITUATIONS.length, 5);
  for (const [idioma, catalogo] of catalogos) {
    for (const situacao of TERMINAL_PANEL_SITUATIONS) {
      for (const grupo of ["state", "explain"]) {
        const chave = `settings.pointTerminal.${grupo}.${situacao}`;
        assert.equal(
          typeof busca(catalogo, chave),
          "string",
          `${idioma} nao tem "${chave}" — o painel imprimiria a chave crua`,
        );
      }
    }
  }
});

test("a cobranca da maquininha entra no razao como CARD_TERMINAL, nao como maquininha da casa", () => {
  /*
   * `*_MACHINE` descreve o aparelho de OUTRA adquirente, digitado a mao e
   * conferido no extrato dela. Esta cobranca saiu do sistema e caiu na conta
   * Mercado Pago da filial. Trocar os dois joga a venda na conferencia errada
   * e so aparece como falta no fechamento, semanas depois.
   */
  assert.equal(terminalChargeMethod("debit"), "CARD_TERMINAL_DEBIT");
  assert.equal(terminalChargeMethod("credit"), "CARD_TERMINAL_CREDIT");
  assert.notEqual(terminalChargeMethod("debit"), terminalChargeMethod("credit"));
});

test("o garcom nao registra a mao enquanto a maquininha cobra", () => {
  const checkout = read("../waiter/routes/WaiterCheckout.tsx");

  /*
   * A MESMA REGRA DO PIX, e pelo mesmo defeito: anotar "debito na maquininha" a
   * mao enquanto o sistema tambem cobra poe DOIS pagamentos na mesma conta.
   */
  assert.match(checkout, /pixVivo \|\|\n\s*terminalVivo \|\|/);
  assert.match(checkout, /waiter\.checkout\.blocked\.terminalLive/);
  for (const [idioma, catalogo] of catalogos) {
    assert.equal(
      typeof busca(catalogo, "waiter.checkout.blocked.terminalLive"),
      "string",
      `${idioma} sem o motivo do bloqueio: a CTA ficaria cinza e muda`,
    );
  }

  /*
   * `CARD_TERMINAL_*` NAO pode entrar na barra de metodos que o garcom marca a
   * mao. Ela lista dinheiro que ja aconteceu FORA; um cracha que as vezes
   * anota e as vezes cobra e a forma mais direta de cobrar duas vezes.
   */
  const barra = /const METHODS: PaymentMethod\[\] = \[([\s\S]*?)\];/.exec(checkout);
  assert.ok(barra, "a lista de metodos manuais sumiu do checkout do garcom");
  assert.doesNotMatch(barra[1], /CARD_TERMINAL/);
  assert.doesNotMatch(barra[1], /PIX_ONLINE|CARD_ONLINE/);
});

test("a tela do garcom nao decide pago, e o cancelamento passa pela regra compartilhada", () => {
  const checkout = read("../waiter/routes/WaiterCheckout.tsx");

  /*
   * Quem carimba pago e `settled` do servidor. Parar no estado `FINISHED`
   * liberaria a mesa com a conta ainda aberta.
   */
  assert.match(checkout, /if \(!atualizada\.settled\) \{/);
  assert.match(checkout, /terminalChargeNeedsPoll\(terminalCharge\)/);

  /*
   * O veredito NAO pode virar um `if` escrito dentro do componente: a regra e a
   * mesma em qualquer tela que venha a cancelar, e so isolada ela e testavel.
   */
  assert.match(checkout, /const plano = terminalCancelPlan\(resposta\.verdict\)/);

  /*
   * O RECADO DO CANCELAMENTO PRECISA VIVER FORA DO RAMO DA COBRANCA VIVA.
   *
   * No veredito `CANCELED` a cobranca e SOLTA (`keepCharge: false`): dentro
   * daquele ramo a explicacao desapareceria no mesmo render em que o botao
   * sumisse, e o garcom veria a secao se resetar sozinha sem uma palavra sobre
   * o que aconteceu com o cartao do cliente.
   */
  const secao = checkout.slice(
    checkout.indexOf('<section className="wt-panel wt-terminal">'),
  );
  const nota = secao.indexOf("{terminalNote && (");
  const ramoVivo = secao.indexOf("{terminalCharge && (");
  assert.notEqual(nota, -1, "a nota do cancelamento sumiu da tela");
  assert.notEqual(ramoVivo, -1, "o ramo da cobranca viva sumiu da tela");
  assert.ok(
    nota < ramoVivo,
    "a nota do cancelamento voltou para dentro do ramo da cobranca viva, onde o veredito CANCELED nunca a mostra",
  );
  assert.doesNotMatch(
    semComentarios(checkout),
    /verdict === "ALREADY_PAID"/,
    "a decisao sobre ALREADY_PAID voltou para dentro da tela, onde nenhum teste a alcanca",
  );
});

test("a maquininha so aparece com autoridade EXPLICITA do servidor", () => {
  /*
   * `TERMINAL_PAYMENTS` nasce `false` e atras da certificacao de TEF
   * (`BLK_TEF_001_NOT_CERTIFIED`). Sem esta guarda a secao inteira apareceria
   * em toda instalacao com um botao que so sabe responder 409.
   */
  assert.equal(
    canOfferTerminalCharge({
      releaseCapabilitiesKnown: true,
      releaseCapabilities: { TERMINAL_PAYMENTS: true },
    }),
    true,
  );
  for (const estado of [
    { releaseCapabilitiesKnown: true, releaseCapabilities: { TERMINAL_PAYMENTS: false } },
    // Resposta antiga NAO e "o servidor disse que esta off": e ausencia de
    // autoridade, e dinheiro nao usa default otimista.
    { releaseCapabilitiesKnown: false, releaseCapabilities: { TERMINAL_PAYMENTS: true } },
    { releaseCapabilitiesKnown: false, releaseCapabilities: {} },
    undefined,
  ]) {
    assert.equal(canOfferTerminalCharge(estado), false);
  }

  const checkout = read("../waiter/routes/WaiterCheckout.tsx");
  assert.match(checkout, /const terminalEnabled = canOfferTerminalCharge\(/);
  /*
   * A secao SOME, e nao fica cinza: botao morto sem explicacao e a mesma
   * promessa vazia, so que mais lenta de descobrir.
   */
  assert.match(
    checkout,
    /\{terminalEnabled && \(\s*<section className="wt-panel wt-terminal">/,
  );
});

test("o painel de pareamento tambem espera a autoridade do servidor", () => {
  /*
   * A GUARDA DO GARCOM NAO COBRIA A DE CONFIGURACOES, e o teste acima passava
   * verde enquanto o buraco existia.
   *
   * `WaiterCheckout` some quando `TERMINAL_PAYMENTS` esta off. `SettingsCenter`
   * montava `PointTerminalPanel` sem perguntar nada: titulo "Maquininha da
   * filial", subtitulo prometendo que "o garcom passa a cobrar debito e credito
   * pela tela", e um botao "Procurar aparelhos" que so podia responder 404 —
   * porque a parede de release do servidor recusa `discover`, `pair` e
   * `activate` por desenho. A tela prometia o que o servidor esconde, e a unica
   * forma de descobrir era clicando.
   *
   * As tres afirmacoes abaixo sao o que impede isso de voltar: o painel LE a
   * capacidade, a consulta so monta com ela ligada, e existe frase propria
   * para o estado desligado — porque cair no "loadFailed" generico diria
   * "tente de novo" sobre algo que nao adianta tentar.
   */
  const painel = read("../components/settings/PointTerminalPanel.tsx");
  assert.match(
    painel,
    /releaseCapabilityQueryPolicy\(\s*useEffectiveFeatureFlags\(\),\s*"TERMINAL_PAYMENTS",\s*\)/,
  );
  /*
   * A consulta do retrato monta com a parede FECHADA tambem (03/09/2026): o
   * servidor deixa `panel` e `unpair` fora da parede de proposito, para quem
   * pareou antes conseguir ver e desfazer — e o painel escondia tudo. So
   * `hold` (mapa de flags ainda nao chegou) segura a consulta.
   */
  assert.match(painel, /enabled: Boolean\(token\) && releasePolicy !== "hold"/);
  assert.match(painel, /const paredeFechada = releasePolicy === "unavailable";/);
  assert.match(painel, /\{paredeFechada \? \(\s*<div className="ptp__notice" role="status">/);
  /*
   * `hold` junto do carregamento, e nao junto do desligado: enquanto o mapa de
   * flags nao chegou, o painel nao pode AFIRMAR que a maquininha esta fora.
   */
  assert.match(painel, /if \(releasePolicy === "hold" \|\| consulta\.isLoading\)/);

  for (const [idioma, catalogo] of catalogos) {
    const secao = catalogo.settings?.pointTerminal;
    assert.equal(
      typeof secao?.releaseOff,
      "string",
      `${idioma}: falta settings.pointTerminal.releaseOff`,
    );
    assert.equal(
      typeof secao?.releaseOffBody,
      "string",
      `${idioma}: falta settings.pointTerminal.releaseOffBody`,
    );
  }
});

test("a capability existe no tipo E na normalizacao — nao so numa das duas", () => {
  /*
   * O runtime ja normalizava `TERMINAL_PAYMENTS` e o TIPO nao a declarava.
   * Quem quisesse consulta-la levava erro do compilador sobre uma capacidade
   * que o servidor de fato envia, e a saida facil seria um cast — que apaga a
   * checagem justamente onde ela protege dinheiro.
   */
  assert.match(read("./effective-feature-flags.js"), /"TERMINAL_PAYMENTS",/);
  assert.match(read("./effective-feature-flags.js"), /TERMINAL_PAYMENTS: false,/);
  assert.match(read("./effective-feature-flags.d.ts"), /TERMINAL_PAYMENTS: boolean;/);
});

test("o 409 do stop-ship nao se confunde com um conflito financeiro real", () => {
  const desligado = "Cartao na maquininha indisponivel neste momento";

  assert.equal(isTerminalDisabledError({ status: 409, message: desligado }), true);
  assert.equal(
    isTerminalDisabledError({ status: 409, payload: { message: desligado } }),
    true,
  );

  /*
   * Outra cobranca ativa na mesma conta tambem responde 409, e vesti-la de
   * "produto desligado" faria o garcom parar de tentar sobre um estado que se
   * resolve sozinho em segundos.
   */
  assert.equal(
    isTerminalDisabledError({
      status: 409,
      message: "Ja existe uma cobranca ativa para este saldo.",
    }),
    false,
  );
  // O 503 da filial tem seis motivos proprios e nao passa por aqui.
  assert.equal(isTerminalDisabledError({ status: 503, message: desligado }), false);
  assert.equal(isTerminalDisabledError(null), false);

  for (const [idioma, catalogo] of catalogos) {
    assert.equal(
      typeof busca(catalogo, "waiter.checkout.terminal.disabled"),
      "string",
      `${idioma} sem a frase do stop-ship`,
    );
  }
});

test("o painel de pareamento grita o modo autonomo em vez de sussurrar", () => {
  const painel = read("../components/settings/PointTerminalPanel.tsx");

  assert.match(painel, /terminalPanelSituation/);
  /*
   * `role="alert"` e nao um paragrafo cinza: e o unico estado desta tela em que
   * TUDO parece certo e nada funciona, e quem paga a diferenca e o garcom.
   */
  assert.match(
    painel,
    /situacao === "MODO_AUTONOMO"[\s\S]{0,600}?role="alert"/,
  );
  assert.match(painel, /settings\.pointTerminal\.autonomousWarning/);

  // O painel usa o formatador canonico: `toLocaleString()` leria o fuso DO
  // APARELHO, e "vista pela ultima vez" com uma hora de diferenca e a unica
  // pista de que a maquininha esta muda.
  assert.match(painel, /formatDateTime\(terminal\.lastSeenAt\)/);
  assert.doesNotMatch(semComentarios(painel), /toLocaleString\(/);

  // Sem conta vinculada nao ha botao de procurar: seria um toque que so pode
  // terminar em recusa, sobre um problema que se resolve no painel de cima.
  assert.match(painel, /canManage && !paredeFechada && situacao !== "SEM_CONTA"/);
});
