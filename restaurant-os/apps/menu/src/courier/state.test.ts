import assert from "node:assert/strict";
import test from "node:test";

import {
  DELIVERY_CODE_LOCKED,
  DELIVERY_CODE_REQUIRED,
  DELIVERY_CODE_RETRY,
  DELIVERY_CODE_WRONG,
  parseRunView,
  type CourierRunView,
} from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import {
  CODE_DIGITS,
  CODE_FIELD_MAXLENGTH,
  failureMessage,
  initialState,
  isTab,
  normalizarCodigoDigitado,
  reduce,
} from "./state.ts";

const view = parseRunView(fixture);

/** A parada ATIVA pedindo codigo — o unico cartao que desenha o campo. */
const pedeCodigo: CourierRunView = {
  ...view,
  run: {
    ...view.run,
    stops: view.run.stops.map((stop) =>
      stop.deliveryId === "del-1042" ? { ...stop, requiresCode: true } : stop,
    ),
  },
};
const comCodigo = (patch: Parameters<typeof reduce>[1][] = []) =>
  patch.reduce(
    (state, action) => reduce(state, action),
    reduce(initialState(), { type: "view", view: pedeCodigo, receivedAt: 1 }),
  );

test("nasce carregando, com a aba do hash e o consentimento guardado", () => {
  const state = initialState({ tab: "hoje", consent: true });
  assert.equal(state.phase, "loading");
  assert.equal(state.tab, "hoje");
  assert.equal(state.position.consent, true);
  assert.equal(state.position.status, "off");
});

test("a view do servidor e a unica coisa que poe a tela em 'ready' — e guarda a filial", () => {
  const state = reduce(initialState(), { type: "view", view, receivedAt: 42 });
  assert.equal(state.phase, "ready");
  assert.equal(state.receivedAt, 42);
  assert.deepEqual(state.goneBranch, { name: "Cantina da Vila · Pinheiros", phone: "(11) 3815-2040" });
});

test("404 vira a tela 'Vencido' e apaga a rota da memoria", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const gone = reduce(ready, { type: "gone" });
  assert.equal(gone.phase, "gone");
  assert.equal(gone.view, null);
  assert.equal(gone.position.status, "off");
  // A filial da ultima leitura valida continua la para a tela ligar.
  assert.equal(gone.goneBranch?.phone, "(11) 3815-2040");
});

test("429 na primeira leitura: tela de falha com a frase honesta de espera", () => {
  const state = reduce(initialState(), { type: "load-failed", kind: "rate", retryAfterSeconds: 60 });
  assert.equal(state.phase, "failed");
  assert.equal(state.failure, "rate");
  assert.equal(failureMessage(state.failure), "Muitas tentativas. Espere um minuto e tente de novo.");
});

test("falha de rede COM leitura anterior mantem a tela e avisa que ela envelheceu", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const state = reduce(ready, { type: "load-failed", kind: "network" });
  assert.equal(state.phase, "ready");
  assert.equal(state.view, view);
  assert.deepEqual(state.notice, { tone: "error", text: "Sem conexão agora — mostrando a última leitura." });
});

test("acao em voo: busy carrega o id; a resposta do servidor limpa o busy", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "deliver:del-1042" });
  assert.equal(busy.busy, "deliver:del-1042");
  // Nada muda na parada enquanto o POST viaja: sem estado otimista.
  assert.equal(busy.view?.run.stops[1]?.courierReportedDeliveredAt, null);
  const after = reduce(busy, { type: "view", view, receivedAt: 2 });
  assert.equal(after.busy, null);
});

test("o relato que deu certo poe a frase de sucesso; a leitura seguinte a tira", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "arrive:del-1042" });
  // A view que o POST devolveu vem com a frase do proprio relato: e a unica
  // resposta visivel de um toque que deu certo.
  const ok = reduce(busy, {
    type: "view",
    view,
    receivedAt: 2,
    success: "Chegada registrada no restaurante.",
  });
  assert.equal(ok.busy, null);
  assert.deepEqual(ok.notice, {
    tone: "info",
    text: "Chegada registrada no restaurante.",
  });
  // A recarga de rotina nao carrega frase nenhuma — e apaga a que ja foi lida.
  assert.equal(reduce(ok, { type: "view", view, receivedAt: 3 }).notice, null);
  // E um erro de rede continua apagando o sucesso a favor da verdade nova.
  const stale = reduce(ok, { type: "load-failed", kind: "network" });
  assert.equal(stale.notice?.tone, "error");
});

test("acao que falha: a tela fica como estava, com o aviso certo", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "arrive:del-1042" });
  const network = reduce(busy, { type: "action-failed", kind: "network" });
  assert.equal(network.busy, null);
  assert.equal(network.view, view);
  assert.equal(network.notice?.text, "Não foi registrado. Confira a internet e toque de novo.");
  const rate = reduce(busy, { type: "action-failed", kind: "rate" });
  assert.equal(rate.notice?.text, "Muitas tentativas. Espere um minuto e tente de novo.");
});

test("409 de parada pendente no Voltei diz o que falta; outro conflito nao inventa motivo", () => {
  const ready = reduce(initialState(), { type: "view", view, receivedAt: 1 });
  const busy = reduce(ready, { type: "busy", id: "return" });
  const pending = reduce(busy, {
    type: "action-failed",
    kind: "conflict",
    code: "COURIER_RUN_STOPS_PENDING",
  });
  assert.equal(
    pending.notice?.text,
    "Ainda falta relatar uma entrega. Confira as paradas acima.",
  );
  assert.equal(pending.busy, null);
  assert.equal(pending.view, view, "a rota continua na tela");
  const outro = reduce(busy, { type: "action-failed", kind: "conflict", code: null });
  assert.equal(outro.notice?.text, "Isso mudou no restaurante. Atualizei a tela.");
});

test("desligar a posicao zera o estado dela; ligar nao envia nada por si", () => {
  const on = reduce(initialState(), { type: "position-consent", consent: true });
  assert.equal(on.position.status, "off", "ligar so registra a escolha; quem envia e o app, e so visivel");
  const sent = reduce(on, { type: "position-status", status: "sent", at: 5000 });
  assert.equal(sent.position.lastSentAt, 5000);
  const off = reduce(sent, { type: "position-consent", consent: false });
  assert.equal(off.position.status, "off");
  assert.equal(off.position.lastSentAt, null);
});

test("abas conhecidas e periodo: transicoes idempotentes", () => {
  const state = initialState();
  assert.equal(reduce(state, { type: "tab", tab: "agora" }), state);
  assert.equal(reduce(state, { type: "period", period: "days7" }).period, "days7");
  assert.equal(isTab("posicao"), true);
  assert.equal(isTab("carrinho"), false);
});

/*
 * O CODIGO DA PORTA — o estado que segura seis digitos entre dois redesenhos.
 *
 * O rascunho mora aqui porque `app.ts` redesenha a tela inteira por string: o
 * que nao estiver no estado some no primeiro redesenho que passar, e apagar os
 * digitos debaixo do dedo de quem esta na porta e perder a entrega.
 */
test("o rascunho do codigo fica preso a parada — e nao vira aviso da pagina", () => {
  const digitado = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "4829" },
  ]);
  assert.deepEqual(digitado.codeDraft, { stopId: "del-1042", value: "4829" });
  assert.equal(digitado.notice, null, "o codigo nunca vira faixa de aviso");
  // A mesma tecla duas vezes nao produz estado novo (e nao produz redesenho).
  assert.equal(
    reduce(digitado, { type: "code-draft", stopId: "del-1042", value: "4829" }),
    digitado,
  );
});

test("codigo errado: a frase conta as tentativas que o SERVIDOR mandou, e limpa o campo", () => {
  const errado = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "111111" },
    { type: "busy", id: "code:del-1042" },
    {
      type: "code-failed",
      stopId: "del-1042",
      kind: "other",
      code: DELIVERY_CODE_WRONG,
      restantes: 3,
    },
  ]);
  assert.deepEqual(errado.codeError, {
    stopId: "del-1042",
    text: "Código errado. Restam 3 tentativas.",
    locked: false,
  });
  assert.equal(errado.busy, null);
  assert.equal(errado.codeDraft, null, "quem errou seis digitos redigita os seis");
  assert.equal(errado.view, pedeCodigo, "a rota continua exatamente como estava");
  // Uma so restante fala no singular; sem contagem, a frase curta — a tela
  // nunca inventa um numero que o servidor nao disse.
  const uma = comCodigo([
    { type: "code-failed", stopId: "del-1042", kind: "other", code: DELIVERY_CODE_WRONG, restantes: 1 },
  ]);
  assert.equal(uma.codeError?.text, "Código errado. Resta 1 tentativa.");
  const semContagem = comCodigo([
    { type: "code-failed", stopId: "del-1042", kind: "other", code: DELIVERY_CODE_WRONG },
  ]);
  assert.equal(semContagem.codeError?.text, "Código errado. Confira com o cliente.");
});

test("travado: a frase manda ligar para a loja e NAO promete outra tentativa", () => {
  const paraLoja = "As tentativas acabaram. Ligue para a loja liberar esta entrega.";
  const travado = comCodigo([
    { type: "code-failed", stopId: "del-1042", kind: "conflict", code: DELIVERY_CODE_LOCKED },
  ]);
  assert.equal(travado.codeError?.text, paraLoja);
  assert.equal(travado.codeError?.locked, true);
  assert.equal(
    /tente de novo/i.test(travado.codeError?.text ?? ""),
    false,
    "mandar tentar de novo num campo que o servidor nao aceita mais e mentira",
  );
  // O errado que ZERA a contagem e a mesma trava, e o servidor ja responde a
  // frase da loja nele: a tela nao pode continuar convidando para tentar.
  const ultimo = comCodigo([
    { type: "code-failed", stopId: "del-1042", kind: "other", code: DELIVERY_CODE_WRONG, restantes: 0 },
  ]);
  assert.equal(ultimo.codeError?.text, paraLoja);
  assert.equal(ultimo.codeError?.locked, true);
});

test("tentativa nao cobrada e falha de rede PRESERVAM o que ele digitou", () => {
  const naoCobrada = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    { type: "code-failed", stopId: "del-1042", kind: "conflict", code: DELIVERY_CODE_RETRY },
  ]);
  assert.equal(
    naoCobrada.codeError?.text,
    "Não deu para registrar a tentativa. Toque em Conferir de novo.",
  );
  assert.equal(naoCobrada.codeError?.locked, false);
  assert.deepEqual(naoCobrada.codeDraft, { stopId: "del-1042", value: "482915" });
  // A rede que nao chegou nao e erro do que ele digitou: redigitar seria
  // castigo por um erro alheio.
  const rede = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    { type: "code-failed", stopId: "del-1042", kind: "network" },
  ]);
  assert.equal(rede.codeError?.text, "Não foi registrado. Confira a internet e toque de novo.");
  assert.deepEqual(rede.codeDraft, { stopId: "del-1042", value: "482915" });
});

test("campo vazio nem chega a sair: o aviso e da tela, e nenhuma tentativa e gasta", () => {
  const vazio = comCodigo([{ type: "code-blank", stopId: "del-1042" }]);
  assert.deepEqual(vazio.codeError, {
    stopId: "del-1042",
    text: "Digite os 6 dígitos antes de conferir.",
    locked: false,
  });
});

test("o codigo como o cliente o le chega inteiro: o espaco sai, os seis ficam", () => {
  /*
   * A tela do cliente formata "482 915" e ele cola o que le. O gemeo desta
   * funcao no servidor (`normalizarCodigoDigitado`, em `delivery-door-code.ts`)
   * tira o que nao e digito de proposito, "porque recusar por causa deles
   * seria culpar a pessoa por um defeito da tela" — entao a tela aceita
   * exatamente o que o servidor aceita, e nenhuma das cinco tentativas e
   * gasta com um corte do navegador.
   */
  assert.equal(normalizarCodigoDigitado("482 915"), "482915");
  assert.equal(normalizarCodigoDigitado("482-915"), "482915");
  assert.equal(normalizarCodigoDigitado(" 482.915 "), "482915");
  assert.equal(normalizarCodigoDigitado("482915"), "482915");
  // Um setimo digito continua impossivel, como era com o teto de seis: o
  // corte no fim e que faz o teto maior do campo nao virar um POST de sete.
  assert.equal(normalizarCodigoDigitado("4829155"), "482915");
  assert.equal(normalizarCodigoDigitado("abc"), "", "sem digito nao ha o que mandar");
  assert.equal(CODE_DIGITS, 6);
  // E o teto do campo cabe o codigo formatado da tela do cliente.
  assert.ok(CODE_FIELD_MAXLENGTH >= "482 915".length);
});

test("Enter com o portal ocupado responde: o caminho ocupado nao e mudo", () => {
  /*
   * O botao "Conferir" fica apagado enquanto ha acao em voo, mas o Enter do
   * teclado numerico manda o formulario do mesmo jeito. Ate 19/09/2026 o
   * ocupado era um `return` calado: ele digitava durante o "Cheguei" (ate
   * 25 s), apertava Enter e a tela nao dizia NADA.
   */
  const ocupado = comCodigo([
    { type: "busy", id: "arrive:del-1042" },
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    { type: "code-busy", stopId: "del-1042" },
  ]);
  assert.deepEqual(ocupado.codeError, {
    stopId: "del-1042",
    text: "Ainda estou enviando o toque anterior. Espere e toque em “Conferir”.",
    locked: false,
  });
  // O aviso nao trava nada e nao come o que ele digitou: o envio anterior
  // termina sozinho e o campo continua dele.
  assert.equal(ocupado.busy, "arrive:del-1042");
  assert.deepEqual(ocupado.codeDraft, { stopId: "del-1042", value: "482915" });
  // E o valor digitado nao vai parar em aviso de pagina nenhum.
  assert.equal(ocupado.notice, null);
});

test("a view que nao pede mais codigo apaga rascunho e recusa daquela parada", () => {
  const errado = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "4829" },
    { type: "code-failed", stopId: "del-1042", kind: "other", code: DELIVERY_CODE_WRONG, restantes: 2 },
  ]);
  assert.ok(errado.codeError);
  // `requiresCode` cai sozinho quando ele acerta ou quando a loja libera — e
  // "Código errado" nao pode sobreviver debaixo de um "Entreguei" que funciona.
  const liberada = reduce(errado, { type: "view", view, receivedAt: 2 });
  assert.equal(liberada.codeError, null);
  assert.equal(liberada.codeDraft, null);
  // Enquanto a parada AINDA pede, uma recarga de rotina nao apaga o que ele
  // digitou: a leitura de 60 s nao pode custar os digitos do cliente.
  const aindaPede = reduce(errado, { type: "view", view: pedeCodigo, receivedAt: 3 });
  assert.deepEqual(aindaPede.codeDraft, null, "o errado ja tinha limpado o campo");
  const digitando = reduce(
    comCodigo([{ type: "code-draft", stopId: "del-1042", value: "4829" }]),
    { type: "view", view: pedeCodigo, receivedAt: 4 },
  );
  assert.deepEqual(digitando.codeDraft, { stopId: "del-1042", value: "4829" });
  // E o link vencido leva tudo junto: nao ha parada para provar.
  assert.equal(reduce(errado, { type: "gone" }).codeDraft, null);
  assert.equal(reduce(errado, { type: "gone" }).codeError, null);
});

/*
 * O SELETOR "COMO O CLIENTE PAGOU" (26/09/2026) — a escolha que sobrevive ao
 * redesenho e a falha do toque, e some quando a parada deixa de pedir.
 */
const pedeForma: CourierRunView = {
  ...view,
  run: {
    ...view.run,
    stops: view.run.stops.map((stop) =>
      stop.deliveryId === "del-1042"
        ? {
            ...stop,
            payment: {
              method: "UNKNOWN",
              changeForCents: null,
              totalCents: 8490,
              declared: null,
              needsDeclaration: true,
            },
          }
        : stop,
    ),
  },
};
const comForma = (patch: Parameters<typeof reduce>[1][] = []) =>
  patch.reduce(
    (state, action) => reduce(state, action),
    reduce(initialState(), { type: "view", view: pedeForma, receivedAt: 1 }),
  );

test("um toque escolhe a forma; a nota fica com a parada; a mesma tecla nao gera estado", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "CASH" },
  ]);
  assert.deepEqual(escolhido.declarationDraft, {
    stopId: "del-1042",
    method: "CASH",
    tendered: null,
  });
  assert.equal(escolhido.notice, null, "a escolha nao vira faixa de aviso");
  assert.equal(
    reduce(escolhido, { type: "declare-method", stopId: "del-1042", method: "CASH" }),
    escolhido,
  );
  const digitado = reduce(escolhido, {
    type: "declare-tendered",
    stopId: "del-1042",
    value: "100",
  });
  assert.deepEqual(digitado.declarationDraft, {
    stopId: "del-1042",
    method: "CASH",
    tendered: "100",
  });
  assert.equal(
    reduce(digitado, { type: "declare-tendered", stopId: "del-1042", value: "100" }),
    digitado,
  );
  // Trocar de forma na MESMA parada preserva a nota digitada; em OUTRA parada
  // a nota era da outra conta, e nasce vazia.
  assert.deepEqual(
    reduce(digitado, { type: "declare-method", stopId: "del-1042", method: "PIX_EXTERNAL" })
      .declarationDraft,
    { stopId: "del-1042", method: "PIX_EXTERNAL", tendered: "100" },
  );
  assert.deepEqual(
    reduce(digitado, { type: "declare-method", stopId: "del-1045", method: "CASH" })
      .declarationDraft,
    { stopId: "del-1045", method: "CASH", tendered: null },
  );
});

test("a falha do toque NAO apaga a escolha: a retentativa manda a MESMA declaracao", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "DEBIT_MACHINE" },
    { type: "busy", id: "deliver:del-1042" },
  ]);
  const rede = reduce(escolhido, { type: "action-failed", kind: "network" });
  assert.deepEqual(rede.declarationDraft, escolhido.declarationDraft);
  assert.equal(rede.busy, null);
  // Uma recarga de rotina enquanto a parada AINDA pede tambem nao apaga.
  const rotina = reduce(rede, { type: "view", view: pedeForma, receivedAt: 5 });
  assert.deepEqual(rotina.declarationDraft, escolhido.declarationDraft);
});

test("a view que nao pede mais (toque aceito, `declared` chegou) apaga escolha e recusa", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "DEBIT_MACHINE" },
    { type: "declare-invalid", stopId: "del-1042", text: "Confira a nota recebida: só números, em reais." },
  ]);
  assert.ok(escolhido.declarationError);
  // A fixture original: del-1042 e dinheiro com nota combinada, nada a pedir.
  const aceita = reduce(escolhido, { type: "view", view, receivedAt: 6 });
  assert.equal(aceita.declarationDraft, null);
  assert.equal(aceita.declarationError, null);
  // O link vencido leva tudo junto.
  assert.equal(reduce(escolhido, { type: "gone" }).declarationDraft, null);
  assert.equal(reduce(escolhido, { type: "gone" }).declarationError, null);
});

test("a nota ilegivel e recusa DA TELA, presa a parada — e sai no proximo toque no seletor", () => {
  const erro = comForma([
    { type: "declare-invalid", stopId: "del-1042", text: "Confira a nota recebida: só números, em reais." },
  ]);
  assert.deepEqual(erro.declarationError, {
    stopId: "del-1042",
    text: "Confira a nota recebida: só números, em reais.",
  });
  assert.equal(erro.notice, null, "nao e faixa de pagina: e do cartao");
  assert.equal(erro.busy, null, "nada saiu para o servidor");
  assert.equal(
    reduce(erro, { type: "declare-method", stopId: "del-1042", method: "CASH" })
      .declarationError,
    null,
  );
  // Digitar nao apaga a frase (a tela nao redesenha a cada tecla; ver `quietly`).
  assert.ok(
    reduce(erro, { type: "declare-tendered", stopId: "del-1042", value: "1" })
      .declarationError,
  );
});

test("o 409 do 'Entreguei' sem codigo diz o que falta, e nao 'isso mudou'", () => {
  /*
   * A guarda do servidor (`reportDelivered`) barra o relato sem codigo
   * conferido. Com o campo na tela isso nao deveria acontecer — mas acontece
   * numa aba aberta antes desta frente, e ai a frase tem de mandar pedir o
   * codigo ao cliente em vez de anunciar uma mudanca que nao houve.
   */
  assert.equal(
    failureMessage("conflict", { code: DELIVERY_CODE_REQUIRED }),
    "Esta entrega pede o código do cliente antes do “Entreguei”.",
  );
  const barrado = comCodigo([
    { type: "busy", id: "deliver:del-1042" },
    { type: "action-failed", kind: "conflict", code: DELIVERY_CODE_REQUIRED },
  ]);
  assert.equal(
    barrado.notice?.text,
    "Esta entrega pede o código do cliente antes do “Entreguei”.",
  );
});
