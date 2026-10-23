import assert from "node:assert/strict";
import test from "node:test";

import {
  DELIVERY_CODE_LOCKED,
  DELIVERY_CODE_REQUIRED,
  DELIVERY_CODE_RETRY,
  DELIVERY_CODE_WRONG,
  parseRunView,
  type CommandKind,
  type CourierRunView,
} from "./api.ts";
import fixture from "./fixtures/run.json" with { type: "json" };
import {
  buildEnvelope,
  canStart,
  CODE_DIGITS,
  CODE_FIELD_MAXLENGTH,
  commandFor,
  commandTarget,
  connectionLabel,
  failureMessage,
  initialState,
  isTab,
  normalizarCodigoDigitado,
  observeCommand,
  reduce,
  uncertainFailure,
  type Action,
  type AppState,
  type CommandBody,
} from "./state.ts";

const view = parseRunView(fixture);

test("V4: retorno observado pertence à corrida do envelope antes de considerar o fato", () => {
  const from = { ...view, run: { ...view.run, id: "run-A" } };
  const state = reduce(initialState(), {
    type: "snapshot",
    view: from,
    receivedAt: 0,
    generation: 0,
    startedEpoch: 0,
  });
  const envelope = buildEnvelope(
    state,
    { kind: "return", deliveryId: "del-1045", body: null },
    "return-intent",
  );
  for (const field of ["courierReportedReturnAt", "returnedAt"] as const) {
    const returned = { ...from, run: { ...from.run, [field]: from.serverNow } };
    assert.equal(observeCommand(returned, envelope), "applied");
    assert.equal(
      observeCommand(
        { ...returned, run: { ...returned.run, id: "run-B" } },
        envelope,
      ),
      "stale",
    );
    assert.equal(
      observeCommand(
        { ...returned, run: { ...returned.run, id: null } },
        envelope,
      ),
      "applied",
      "API legada sem ID conserva fallback",
    );
    assert.equal(
      observeCommand(returned, {
        ...envelope,
        target: { ...envelope.target, runId: null },
      }),
      "applied",
    );
  }
  assert.equal(observeCommand(from, envelope), "unknown");
  assert.equal(
    observeCommand({ ...from, run: { ...from.run, id: "run-B" } }, envelope),
    "stale",
  );
});

/**
 * UMA LEITURA (GET) que chegou — a antiga acao `view`. `startedEpoch` e a
 * regua legada do instante em que ela SAIU; o padrao (0) e "saiu antes de
 * qualquer comando respondido".
 */
const lida = (
  v: CourierRunView,
  receivedAt: number,
  startedEpoch = 0,
  generation = 0,
): Action => ({
  type: "snapshot",
  view: v,
  receivedAt,
  generation,
  startedEpoch,
});

/** O toque que poe um comando em voo — o antigo `{ type: "busy" }`. */
const toque = (
  state: AppState,
  kind: CommandKind,
  deliveryId: string,
  body: CommandBody = null,
): Action => ({
  type: "command-start",
  envelope: buildEnvelope(
    state,
    { kind, deliveryId, body },
    `intent-${kind}-${deliveryId}`,
  ),
});

const iniciar = (
  state: AppState,
  kind: CommandKind,
  deliveryId: string,
  body: CommandBody = null,
) => reduce(state, toque(state, kind, deliveryId, body));

/** O desfecho do comando em voo: a view que o POST devolveu. */
const respondeu = (
  state: AppState,
  v: CourierRunView,
  receivedAt: number,
): AppState =>
  reduce(state, {
    type: "command-response",
    intentId: state.commands[0]!.envelope.intentId,
    view: v,
    receivedAt,
  });

/** O desfecho do comando em voo: a recusa (ou a queda) do POST. */
const falhou = (
  kind: CommandKind,
  deliveryId: string,
  failure: Readonly<{
    kind:
      | "gone"
      | "rate"
      | "conflict"
      | "unusable"
      | "network"
      | "unavailable"
      | "malformed"
      | "other";
    code?: string | null;
    restantes?: number | null;
  }>,
): Action => ({
  type: "command-failed",
  intentId: `intent-${kind}-${deliveryId}`,
  ...failure,
});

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
const baseCodigo = reduce(initialState(), lida(pedeCodigo, 1));
const comCodigo = (patch: Parameters<typeof reduce>[1][] = []) =>
  patch.reduce((state, action) => reduce(state, action), baseCodigo);
/** "Conferir" em voo e a recusa dele — o antigo `code-failed`. */
const recusaDoCodigo = (
  failure: Parameters<typeof falhou>[2],
): Parameters<typeof reduce>[1][] => [
  toque(baseCodigo, "code", "del-1042", { code: "000000" }),
  falhou("code", "del-1042", failure),
];

test("nasce carregando, com a aba do hash e o consentimento guardado", () => {
  const state = initialState({ tab: "hoje", consent: true });
  assert.equal(state.phase, "loading");
  assert.equal(state.tab, "hoje");
  assert.equal(state.position.consent, true);
  assert.equal(state.position.status, "off");
});

test("a view do servidor e a unica coisa que poe a tela em 'ready' — e guarda a filial", () => {
  const state = reduce(initialState(), lida(view, 42));
  assert.equal(state.phase, "ready");
  assert.equal(state.receivedAt, 42);
  assert.deepEqual(state.goneBranch, {
    name: "Cantina da Vila · Pinheiros",
    phone: "(11) 3815-2040",
  });
});

test("404 vira a tela 'Vencido' e apaga a rota da memoria", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const gone = reduce(ready, { type: "gone" });
  assert.equal(gone.phase, "gone");
  assert.equal(gone.view, null);
  assert.equal(gone.position.status, "off");
  // A filial da ultima leitura valida continua la para a tela ligar.
  assert.equal(gone.goneBranch?.phone, "(11) 3815-2040");
});

test("429 na primeira leitura: tela de falha com a frase honesta de espera", () => {
  const state = reduce(initialState(), {
    type: "load-failed",
    kind: "rate",
    retryAfterSeconds: 60,
  });
  assert.equal(state.phase, "failed");
  assert.equal(state.failure, "rate");
  assert.equal(
    failureMessage(state.failure),
    "Muitas tentativas. Espere um minuto e tente de novo.",
  );
});

test("falha de rede COM leitura anterior mantem a tela e avisa que ela envelheceu", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const state = reduce(ready, { type: "load-failed", kind: "network" });
  assert.equal(state.phase, "ready");
  assert.equal(state.view, view);
  /*
   * Entregas V3 3.6: o aviso de que a tela envelheceu mudou de lugar — mora
   * na FAIXA DE CONEXAO, e nao mais no aviso da pagina (que e do desfecho do
   * ultimo toque). A frase e a do roteiro: "Sem conexão — mostrando a última
   * leitura".
   */
  assert.equal(state.sync.connection, "offline");
  assert.equal(state.notice, null);
  assert.equal(
    connectionLabel(state, 1000),
    "Sem conexão — mostrando a última leitura",
  );
});

test("acao em voo: busy carrega o id; a resposta do servidor limpa o busy", () => {
  // Desde Entregas V3 o "busy" e o comando em voo (`commands`), e o id dele e
  // o par tipo + alvo que `commandFor` le.
  const ready = reduce(initialState(), lida(view, 1));
  const busy = iniciar(ready, "deliver", "del-1042");
  assert.equal(commandFor(busy, "deliver", "del-1042")?.phase, "sending");
  // Nada muda na parada enquanto o POST viaja: sem estado otimista.
  assert.equal(busy.view?.run.stops[1]?.courierReportedDeliveredAt, null);
  const after = respondeu(busy, view, 2);
  assert.deepEqual(after.commands, []);
});

test("o relato que deu certo poe a frase de sucesso; a leitura seguinte a tira", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const busy = iniciar(ready, "arrive", "del-1042");
  // A view que o POST devolveu vem com a frase do proprio relato: e a unica
  // resposta visivel de um toque que deu certo.
  const ok = respondeu(busy, view, 2);
  assert.deepEqual(ok.commands, []);
  assert.deepEqual(ok.notice, {
    tone: "info",
    text: "Chegada registrada no restaurante.",
  });
  // A recarga de rotina nao carrega frase nenhuma — e apaga a que ja foi lida.
  assert.equal(reduce(ok, lida(view, 3, ok.sync.commandEpoch)).notice, null);
  /*
   * Entregas V3 3.6: a verdade nova de uma rede caida ("a tela envelheceu")
   * aparece na faixa de conexao, que e dela. O desfecho do toque continua
   * verdade e continua no aviso — antes a mesma faixa servia aos dois, e um
   * tinha de apagar o outro.
   */
  const stale = reduce(ok, { type: "load-failed", kind: "network" });
  assert.deepEqual(stale.notice, ok.notice);
  assert.equal(stale.sync.connection, "offline");
});

test("acao que falha: a tela fica como estava, com o aviso certo", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const busy = iniciar(ready, "arrive", "del-1042");
  const network = reduce(
    busy,
    falhou("arrive", "del-1042", { kind: "network" }),
  );
  /*
   * Entregas V3 3.3: a queda de rede nao e "nao foi registrado" — e
   * INCERTA. O comando fica, com o envelope intacto, e a frase diz que nao
   * se sabe ainda. A tela, essa sim, fica como estava.
   */
  assert.equal(network.commands.length, 1);
  assert.equal(network.commands[0]?.phase, "uncertain");
  assert.equal(network.commands[0]?.envelope, busy.commands[0]?.envelope);
  assert.equal(network.view, view);
  assert.equal(
    network.announce,
    "Sem confirmação do envio. Ainda não sabemos se o restaurante recebeu.",
  );
  assert.equal(network.notice, null, "nenhuma faixa afirma o que nao se sabe");
  const rate = reduce(busy, falhou("arrive", "del-1042", { kind: "rate" }));
  assert.equal(
    rate.notice?.text,
    "Muitas tentativas. Espere um minuto e tente de novo.",
  );
});

test("409 de parada pendente no Voltei diz o que falta; outro conflito nao inventa motivo", () => {
  const ready = reduce(initialState(), lida(view, 1));
  // O "Voltei" leva a ULTIMA parada da rota como alvo da chave.
  const busy = iniciar(ready, "return", "del-1045");
  const pending = reduce(
    busy,
    falhou("return", "del-1045", {
      kind: "conflict",
      code: "COURIER_RUN_STOPS_PENDING",
    }),
  );
  assert.equal(
    pending.notice?.text,
    "Ainda falta relatar uma entrega. Confira as paradas acima.",
  );
  assert.deepEqual(pending.commands, []);
  assert.equal(pending.view, view, "a rota continua na tela");
  const outro = reduce(
    busy,
    falhou("return", "del-1045", { kind: "conflict", code: null }),
  );
  assert.equal(
    outro.notice?.text,
    "Isso mudou no restaurante. Atualizei a tela.",
  );
});

test("desligar a posicao zera o estado dela; ligar nao envia nada por si", () => {
  const on = reduce(initialState(), {
    type: "position-consent",
    consent: true,
  });
  assert.equal(
    on.position.status,
    "off",
    "ligar so registra a escolha; quem envia e o app, e so visivel",
  );
  const sent = reduce(on, {
    type: "position-status",
    status: "sent",
    at: 5000,
  });
  assert.equal(sent.position.lastSentAt, 5000);
  const off = reduce(sent, { type: "position-consent", consent: false });
  assert.equal(off.position.status, "off");
  assert.equal(off.position.lastSentAt, null);
});

test("abas conhecidas e periodo: transicoes idempotentes", () => {
  const state = initialState();
  assert.equal(reduce(state, { type: "tab", tab: "agora" }), state);
  assert.equal(
    reduce(state, { type: "period", period: "days7" }).period,
    "days7",
  );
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
    ...recusaDoCodigo({
      kind: "other",
      code: DELIVERY_CODE_WRONG,
      restantes: 3,
    }),
  ]);
  assert.deepEqual(errado.codeError, {
    stopId: "del-1042",
    text: "Código errado. Restam 3 tentativas.",
    locked: false,
  });
  assert.deepEqual(errado.commands, []);
  assert.equal(
    errado.codeDraft,
    null,
    "quem errou seis digitos redigita os seis",
  );
  assert.equal(
    errado.view,
    pedeCodigo,
    "a rota continua exatamente como estava",
  );
  // Uma so restante fala no singular; sem contagem, a frase curta — a tela
  // nunca inventa um numero que o servidor nao disse.
  const uma = comCodigo(
    recusaDoCodigo({ kind: "other", code: DELIVERY_CODE_WRONG, restantes: 1 }),
  );
  assert.equal(uma.codeError?.text, "Código errado. Resta 1 tentativa.");
  const semContagem = comCodigo(
    recusaDoCodigo({ kind: "other", code: DELIVERY_CODE_WRONG }),
  );
  assert.equal(
    semContagem.codeError?.text,
    "Código errado. Confira com o cliente.",
  );
});

test("travado: a frase manda ligar para a loja e NAO promete outra tentativa", () => {
  const paraLoja =
    "As tentativas acabaram. Ligue para a loja liberar esta entrega.";
  const travado = comCodigo(
    recusaDoCodigo({ kind: "conflict", code: DELIVERY_CODE_LOCKED }),
  );
  assert.equal(travado.codeError?.text, paraLoja);
  assert.equal(travado.codeError?.locked, true);
  assert.equal(
    /tente de novo/i.test(travado.codeError?.text ?? ""),
    false,
    "mandar tentar de novo num campo que o servidor nao aceita mais e mentira",
  );
  // O errado que ZERA a contagem e a mesma trava, e o servidor ja responde a
  // frase da loja nele: a tela nao pode continuar convidando para tentar.
  const ultimo = comCodigo(
    recusaDoCodigo({ kind: "other", code: DELIVERY_CODE_WRONG, restantes: 0 }),
  );
  assert.equal(ultimo.codeError?.text, paraLoja);
  assert.equal(ultimo.codeError?.locked, true);
});

test("tentativa nao cobrada e falha de rede PRESERVAM o que ele digitou", () => {
  const naoCobrada = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    ...recusaDoCodigo({ kind: "conflict", code: DELIVERY_CODE_RETRY }),
  ]);
  assert.equal(
    naoCobrada.codeError?.text,
    "Não deu para registrar a tentativa. Toque em Conferir código de novo.",
  );
  assert.equal(naoCobrada.codeError?.locked, false);
  assert.deepEqual(naoCobrada.codeDraft, {
    stopId: "del-1042",
    value: "482915",
  });
  // A rede que nao chegou nao e erro do que ele digitou: redigitar seria
  // castigo por um erro alheio. Desde Entregas V3 3.3 ela tambem nao e
  // recusa: o "Conferir" fica INCERTO, sem frase de erro inventada.
  const rede = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    ...recusaDoCodigo({ kind: "network" }),
  ]);
  assert.equal(rede.codeError, null);
  assert.equal(rede.commands[0]?.phase, "uncertain");
  assert.deepEqual(rede.codeDraft, { stopId: "del-1042", value: "482915" });
});

test("campo vazio nem chega a sair: o aviso e da tela, e nenhuma tentativa e gasta", () => {
  const vazio = comCodigo([{ type: "code-blank", stopId: "del-1042" }]);
  assert.deepEqual(vazio.codeError, {
    stopId: "del-1042",
    text: "Digite os 6 dígitos para concluir a entrega.",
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
  assert.equal(
    normalizarCodigoDigitado("abc"),
    "",
    "sem digito nao ha o que mandar",
  );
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
    toque(baseCodigo, "arrive", "del-1042"),
    { type: "code-draft", stopId: "del-1042", value: "482915" },
    { type: "code-busy", stopId: "del-1042" },
  ]);
  assert.deepEqual(ocupado.codeError, {
    stopId: "del-1042",
    text: "Ainda estou enviando o toque anterior. Espere antes de concluir a entrega.",
    locked: false,
  });
  // O aviso nao trava nada e nao come o que ele digitou: o envio anterior
  // termina sozinho e o campo continua dele.
  assert.equal(commandFor(ocupado, "arrive", "del-1042")?.phase, "sending");
  assert.deepEqual(ocupado.codeDraft, { stopId: "del-1042", value: "482915" });
  // E o valor digitado nao vai parar em aviso de pagina nenhum.
  assert.equal(ocupado.notice, null);
});

test("a view que nao pede mais codigo apaga rascunho e recusa daquela parada", () => {
  const errado = comCodigo([
    { type: "code-draft", stopId: "del-1042", value: "4829" },
    ...recusaDoCodigo({
      kind: "other",
      code: DELIVERY_CODE_WRONG,
      restantes: 2,
    }),
  ]);
  assert.ok(errado.codeError);
  // `requiresCode` cai sozinho quando ele acerta ou quando a loja libera — e
  // "Código errado" nao pode sobreviver debaixo de um "Entreguei" que funciona.
  const liberada = reduce(errado, lida(view, 2));
  assert.equal(liberada.codeError, null);
  assert.equal(liberada.codeDraft, null);
  // Enquanto a parada AINDA pede, uma recarga de rotina nao apaga o que ele
  // digitou: a leitura de 60 s nao pode custar os digitos do cliente.
  const aindaPede = reduce(errado, lida(pedeCodigo, 3));
  assert.deepEqual(
    aindaPede.codeDraft,
    null,
    "o errado ja tinha limpado o campo",
  );
  const digitando = reduce(
    comCodigo([{ type: "code-draft", stopId: "del-1042", value: "4829" }]),
    lida(pedeCodigo, 4),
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
const baseForma = reduce(initialState(), lida(pedeForma, 1));
const comForma = (patch: Parameters<typeof reduce>[1][] = []) =>
  patch.reduce((state, action) => reduce(state, action), baseForma);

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
    reduce(escolhido, {
      type: "declare-method",
      stopId: "del-1042",
      method: "CASH",
    }),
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
    reduce(digitado, {
      type: "declare-tendered",
      stopId: "del-1042",
      value: "100",
    }),
    digitado,
  );
  // Trocar de forma na MESMA parada preserva a nota digitada; em OUTRA parada
  // a nota era da outra conta, e nasce vazia.
  assert.deepEqual(
    reduce(digitado, {
      type: "declare-method",
      stopId: "del-1042",
      method: "PIX_EXTERNAL",
    }).declarationDraft,
    { stopId: "del-1042", method: "PIX_EXTERNAL", tendered: "100" },
  );
  assert.deepEqual(
    reduce(digitado, {
      type: "declare-method",
      stopId: "del-1045",
      method: "CASH",
    }).declarationDraft,
    { stopId: "del-1045", method: "CASH", tendered: null },
  );
});

test("a falha do toque NAO apaga a escolha: a retentativa manda a MESMA declaracao", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "DEBIT_MACHINE" },
    toque(baseForma, "deliver", "del-1042", { paymentMethod: "DEBIT_MACHINE" }),
  ]);
  const rede = reduce(
    escolhido,
    falhou("deliver", "del-1042", { kind: "network" }),
  );
  assert.deepEqual(rede.declarationDraft, escolhido.declarationDraft);
  // Entregas V3 3.3: a retentativa e a conferencia do MESMO envelope — ele
  // fica, com a mesma chave e a mesma declaracao, incerto.
  assert.equal(rede.commands.length, 1);
  assert.equal(rede.commands[0]?.phase, "uncertain");
  assert.equal(rede.commands[0]?.envelope, escolhido.commands[0]?.envelope);
  assert.deepEqual(rede.commands[0]?.envelope.body, {
    paymentMethod: "DEBIT_MACHINE",
  });
  // Uma recarga de rotina enquanto a parada AINDA pede tambem nao apaga.
  const rotina = reduce(rede, lida(pedeForma, 5));
  assert.deepEqual(rotina.declarationDraft, escolhido.declarationDraft);
});

test("a view que nao pede mais (toque aceito, `declared` chegou) apaga escolha e recusa", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "DEBIT_MACHINE" },
    {
      type: "declare-invalid",
      stopId: "del-1042",
      text: "Confira a nota recebida: só números, em reais.",
    },
  ]);
  assert.ok(escolhido.declarationError);
  // A fixture original: del-1042 e dinheiro com nota combinada, nada a pedir.
  const aceita = reduce(escolhido, lida(view, 6));
  assert.equal(aceita.declarationDraft, null);
  assert.equal(aceita.declarationError, null);
  // O link vencido leva tudo junto.
  assert.equal(reduce(escolhido, { type: "gone" }).declarationDraft, null);
  assert.equal(reduce(escolhido, { type: "gone" }).declarationError, null);
});

test("a nota ilegivel e recusa DA TELA, presa a parada — e sai no proximo toque no seletor", () => {
  const erro = comForma([
    {
      type: "declare-invalid",
      stopId: "del-1042",
      text: "Confira a nota recebida: só números, em reais.",
    },
  ]);
  assert.deepEqual(erro.declarationError, {
    stopId: "del-1042",
    text: "Confira a nota recebida: só números, em reais.",
  });
  assert.equal(erro.notice, null, "nao e faixa de pagina: e do cartao");
  assert.deepEqual(erro.commands, [], "nada saiu para o servidor");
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
    "Esta entrega pede o código do cliente para concluir a entrega.",
  );
  const barrado = comCodigo([
    toque(baseCodigo, "deliver", "del-1042"),
    falhou("deliver", "del-1042", {
      kind: "conflict",
      code: DELIVERY_CODE_REQUIRED,
    }),
  ]);
  assert.equal(
    barrado.notice?.text,
    "Esta entrega pede o código do cliente para concluir a entrega.",
  );
});

/*
 * ENTREGAS V3 — A LEITURA NAO VENCE O COMANDO (27/09/2026).
 *
 * `sync` ordena as leituras; `commands` guarda o que o motoboy mandou. Os
 * casos abaixo sao a ordem adversa do roteiro V3 (secao 10), no reducer puro:
 * sem rede, sem relogio, sem DOM — so a regra.
 */

/** A view com a revisao do servidor (e a corrida) que a API V3 manda. */
const comRevisao = (
  v: CourierRunView,
  revision: number,
  runId: string | null = "run-A",
): CourierRunView => ({
  ...v,
  sync: { revision, channel: null },
  run: { ...v.run, id: runId },
});

/** A resposta do "Entreguei" da 1042: ela relatada, a 1045 ativa. */
const entregue = (v: CourierRunView): CourierRunView => ({
  ...v,
  run: {
    ...v.run,
    stops: v.run.stops.map((stop) =>
      stop.deliveryId === "del-1042"
        ? {
            ...stop,
            courierReportedDeliveredAt: v.serverNow,
            canArrive: false,
            canDeliver: false,
          }
        : stop.deliveryId === "del-1045"
          ? { ...stop, canArrive: true, canDeliver: true, requiresCode: false }
          : stop,
    ),
  },
});

test("V3-SYN01 (reducer): a leitura da revisao 10 que chega depois da resposta da 11 e descartada", () => {
  const antes = comRevisao(view, 10);
  const depois = comRevisao(entregue(view), 11);
  const r10 = reduce(initialState(), lida(antes, 1));
  const voo = iniciar(r10, "deliver", "del-1042");
  const respondido = respondeu(voo, depois, 2);
  assert.equal(respondido.view, depois);
  assert.equal(respondido.sync.revision, 11);
  // O GET A saiu ANTES do toque (regua 0) e chega agora, com a revisao 10.
  const atrasada = reduce(respondido, lida(antes, 3, 0));
  assert.equal(
    atrasada.view,
    depois,
    "a parada entregue nao volta a ser a ativa",
  );
  assert.equal(atrasada.sync.revision, 11);
  assert.equal(atrasada.receivedAt, 2, "a idade da tela e a da view que ficou");
  // Com revisao, quem manda e ela: nem uma regua legada "em dia" faz a 10
  // passar por cima da 11.
  assert.equal(
    reduce(respondido, lida(antes, 3, respondido.sync.commandEpoch)).view,
    depois,
  );
});

test("V3-SYN03: a leitura que saiu DEPOIS mas leu uma replica atrasada nao regride a tela", () => {
  const r11 = reduce(initialState(), lida(comRevisao(entregue(view), 11), 1));
  // Saiu depois (mesma geracao, regua em dia) e trouxe a revisao 10.
  const lenta = reduce(
    r11,
    lida(comRevisao(view, 10), 2, r11.sync.commandEpoch, r11.sync.generation),
  );
  assert.equal(lenta.view, r11.view);
  assert.equal(lenta.sync.revision, 11);
  // A mesma revisao, ou uma maior, entra — tambem de OUTRA corrida: o
  // contador e do entregador, e a corrida nova nao fica presa atras dele.
  const igual = reduce(r11, lida(comRevisao(entregue(view), 11), 3));
  assert.equal(igual.receivedAt, 3);
  const outraCorrida = comRevisao(view, 12, "run-B");
  assert.equal(reduce(r11, lida(outraCorrida, 4)).view, outraCorrida);
  // Uma API antiga respondendo depois de uma nova (meio de deploy): sem
  // revisao ela nao sabe dizer que e mais nova, e a tela fica com a que sabe.
  assert.equal(
    reduce(r11, lida(view, 5, r11.sync.commandEpoch)).view,
    r11.view,
  );
});

test("V3-SYN02 (reducer): a leitura que chega com o comando em voo entra, mas nao toca no comando", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const voo = iniciar(ready, "deliver", "del-1042");
  const alvo = commandTarget(voo.view, "deliver", "del-1042");
  assert.equal(canStart(voo, "deliver", alvo), false);
  const outra: CourierRunView = {
    ...view,
    courier: { ...view.courier, name: "Nome novo" },
  };
  const lido = reduce(voo, lida(outra, 2, voo.sync.commandEpoch));
  assert.equal(lido.view, outra, "a leitura nova entra na tela");
  assert.equal(
    lido.commands,
    voo.commands,
    "o comando em voo e o MESMO objeto",
  );
  assert.equal(commandFor(lido, "deliver", "del-1042")?.phase, "sending");
  assert.equal(
    canStart(lido, "deliver", alvo),
    false,
    "nao libera segundo envio",
  );
  assert.equal(
    canStart(lido, "arrive", commandTarget(lido.view, "arrive", "del-1045")),
    false,
    "nem outro comando enquanto o primeiro viaja",
  );
  // O segundo toque nao vira segundo comando.
  assert.equal(reduce(lido, toque(lido, "deliver", "del-1042")), lido);
  // E uma leitura que FALHA tambem nao apaga o que esta em voo.
  assert.equal(
    reduce(lido, { type: "load-failed", kind: "network" }).commands,
    voo.commands,
  );
});

test("V3-RUN02: outra corrida no mesmo link nao herda rascunho; a mesma corrida guarda", () => {
  // A 1042 pede codigo; a 1045 (fixture) pede a forma de pagamento.
  const corrida = (runId: string, revision: number, tentativa1042 = 1) => {
    const base = comRevisao(pedeCodigo, revision, runId);
    return {
      ...base,
      run: {
        ...base.run,
        stops: base.run.stops.map((stop) => ({
          ...stop,
          attempt: {
            runId,
            no: stop.deliveryId === "del-1042" ? tentativa1042 : 1,
          },
        })),
      },
    };
  };
  const rascunhos = (primeira: CourierRunView) =>
    (
      [
        lida(primeira, 1),
        { type: "code-draft", stopId: "del-1042", value: "4829" },
        {
          type: "declare-method",
          stopId: "del-1045",
          method: "CREDIT_MACHINE",
        },
      ] as Action[]
    ).reduce((state, action) => reduce(state, action), initialState());
  const digitado = rascunhos(corrida("run-A", 5));
  assert.deepEqual(digitado.codeDraft, { stopId: "del-1042", value: "4829" });
  assert.equal(digitado.declarationDraft?.method, "CREDIT_MACHINE");
  // A mesma corrida numa leitura nova: os dois rascunhos ficam.
  const mesma = reduce(digitado, lida(corrida("run-A", 6), 2));
  assert.equal(mesma.codeDraft, digitado.codeDraft);
  assert.equal(mesma.declarationDraft, digitado.declarationDraft);
  // Outra corrida no mesmo link: nada do que foi digitado na anterior fica.
  const outra = reduce(digitado, lida(corrida("run-B", 7), 3));
  assert.equal(outra.sync.runId, "run-B");
  assert.equal(outra.codeDraft, null);
  assert.equal(outra.declarationDraft, null);
  // Mesma corrida, OUTRA TENTATIVA da 1042: sai o rascunho dela, e so o dela.
  const tentativa = reduce(digitado, lida(corrida("run-A", 8, 2), 4));
  assert.equal(tentativa.codeDraft, null);
  assert.equal(tentativa.declarationDraft, digitado.declarationDraft);
  // Uma API antiga (sem corrida nem tentativa) nao e "outra corrida": apagar o
  // que ele digitou por falta de um campo seria castigo.
  const antiga = rascunhos(pedeCodigo);
  const chegouV3 = reduce(antiga, lida(corrida("run-B", 1), 5));
  assert.equal(chegouV3.codeDraft, antiga.codeDraft);
  assert.equal(chegouV3.declarationDraft, antiga.declarationDraft);
});

test("V3-RUN02 no fio (3.4): o `run.id` que o servidor manda — o da saida na tela — e o que troca a corrida e derruba o rascunho", () => {
  // A resposta como o servidor 3.4 a serializa: a corrida ATIVA em `run`, a
  // proxima saida em `reservation` (fora das paradas).
  const doServidor = (runId: string, revision: number, attempt: number) =>
    parseRunView(
      JSON.parse(
        JSON.stringify({
          ...fixture,
          sync: { revision, channel: null },
          run: {
            ...fixture.run,
            id: runId,
            dispatchedAt: "2026-09-18T22:30:00.000Z",
            legacy: false,
            stops: fixture.run.stops.map((stop) => ({
              ...stop,
              requiresCode: stop.deliveryId === "del-1042",
              attempt: { runId, no: attempt },
            })),
          },
          reservation: {
            stops: [
              {
                deliveryId: "del-2001",
                code: "#D-2001",
                neighborhood: "Vila Nova",
                items: [{ name: "Pizza", quantity: 1 }],
              },
            ],
          },
        }),
      ),
    );
  const primeira = doServidor("run-A", 5, 1);
  const digitado = (
    [
      lida(primeira, 1),
      { type: "code-draft", stopId: "del-1042", value: "4829" },
    ] as Action[]
  ).reduce((state, action) => reduce(state, action), initialState());
  assert.equal(digitado.sync.runId, "run-A");
  assert.deepEqual(digitado.codeDraft, { stopId: "del-1042", value: "4829" });
  // A reserva nao e parada: nada dela entra em `run.stops`.
  assert.equal(
    digitado.view?.run.stops.some((stop) => stop.deliveryId === "del-2001"),
    false,
  );
  // A mesma saida numa leitura nova guarda; a saida seguinte (outro `run.id`
  // no fio) nao herda o que foi digitado na anterior.
  assert.equal(
    reduce(digitado, lida(doServidor("run-A", 6, 1), 2)).codeDraft,
    digitado.codeDraft,
  );
  const seguinte = reduce(digitado, lida(doServidor("run-B", 7, 2), 3));
  assert.equal(seguinte.sync.runId, "run-B");
  assert.equal(seguinte.codeDraft, null);
});

test("Entregas V3 3.6: a faixa de conexao — 'Conectado' so com revisao; o canal e a leitura nao apagam o estado um do outro", () => {
  // Antes de qualquer vista, o canal de pe nao prova nada.
  assert.equal(
    reduce(initialState(), { type: "connection", connection: "live" }).sync
      .connection,
    "connecting",
  );
  const lida10 = reduce(initialState(), lida(comRevisao(view, 10), 1000));
  assert.equal(lida10.sync.connection, "polling");
  assert.equal(connectionLabel(lida10, 1000), "Atualizado agora");
  assert.equal(connectionLabel(lida10, 1000 + 125_000), "Atualizado há 2 min");
  const live = reduce(lida10, { type: "connection", connection: "live" });
  assert.equal(connectionLabel(live, 1000), "Conectado");
  // Uma leitura boa nao desliga o "ao vivo"; a rede caida vira "sem conexao"
  // e a proxima leitura boa volta para a leitura periodica.
  const relida = reduce(live, lida(comRevisao(view, 11), 2000));
  assert.equal(relida.sync.connection, "live");
  const semRede = reduce(relida, { type: "load-failed", kind: "network" });
  assert.equal(
    connectionLabel(semRede, 2000),
    "Sem conexão — mostrando a última leitura",
  );
  assert.equal(
    reduce(semRede, lida(comRevisao(view, 12), 3000)).sync.connection,
    "polling",
  );
  assert.equal(
    connectionLabel(
      reduce(live, { type: "connection", connection: "reconnecting" }),
      1000,
    ),
    "Reconectando…",
  );
  // Vencido: o canal nao mexe em nada.
  const gone = reduce(live, { type: "gone" });
  assert.equal(reduce(gone, { type: "connection", connection: "live" }), gone);
});

test("Entregas V3 3.6: com revisao, a leitura NAO apaga o desfecho do toque — a leitura que o proprio toque acorda chegaria logo depois dele", () => {
  const r10 = reduce(initialState(), lida(comRevisao(view, 10), 1));
  const ok = respondeu(
    iniciar(r10, "arrive", "del-1042"),
    comRevisao(view, 11),
    2,
  );
  assert.deepEqual(ok.notice, {
    tone: "info",
    text: "Chegada registrada no restaurante.",
  });
  // O aviso do canal (revisao 11, a do proprio toque) e depois outra mudanca
  // (12): o desfecho continua na tela ate o proximo toque ou o "fechar".
  const lida11 = reduce(
    ok,
    lida(comRevisao(view, 11), 3, ok.sync.commandEpoch),
  );
  assert.deepEqual(lida11.notice, ok.notice);
  const lida12 = reduce(
    lida11,
    lida(comRevisao(view, 12), 4, ok.sync.commandEpoch),
  );
  assert.deepEqual(lida12.notice, ok.notice);
  assert.equal(reduce(lida12, { type: "notice", notice: null }).notice, null);
});

test("V3-CMD07: a resposta fala do alvo ORIGINAL, mesmo com outra parada ativa na tela", () => {
  const r10 = reduce(initialState(), lida(comRevisao(view, 10), 1));
  const voo = reduce(iniciar(r10, "deliver", "del-1042"), {
    type: "declare-method",
    stopId: "del-1045",
    method: "DEBIT_MACHINE",
  });
  // Enquanto o POST viaja, uma leitura mais nova ja mostra a 1042 relatada e
  // a 1045 ativa — ele ja esta olhando para a proxima.
  const r12 = reduce(
    voo,
    lida(comRevisao(entregue(view), 12), 2, voo.sync.commandEpoch),
  );
  // A resposta do POST (revisao 11) e mais velha que a tela e nao entra; o
  // desfecho, sim — e ele e da 1042.
  const ok = respondeu(r12, comRevisao(entregue(view), 11), 3);
  assert.equal(ok.view, r12.view, "a tela mais nova fica");
  assert.deepEqual(ok.commands, []);
  assert.equal(
    ok.notice?.text,
    "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros",
  );
  assert.doesNotMatch(ok.notice?.text ?? "", /#D-1045 registrada/);
  // Nada foi disparado na parada nova, e o que ele ja escolheu nela fica.
  assert.equal(commandFor(ok, "deliver", "del-1045"), null);
  assert.equal(ok.declarationDraft, voo.declarationDraft);
});

test("regua legada (API sem revisao): a leitura que saiu antes da resposta do comando e descartada", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const voo = iniciar(ready, "deliver", "del-1042");
  // O GET saiu com o comando ja em voo, e antes da resposta dele.
  const reguaDoGet = voo.sync.commandEpoch;
  const ok = respondeu(voo, entregue(view), 2);
  assert.equal(ok.sync.revision, null, "a API de hoje nao manda revisao");
  assert.equal(ok.sync.commandEpoch, reguaDoGet + 1);
  assert.equal(
    reduce(ok, lida(view, 3, reguaDoGet)),
    ok,
    "a leitura velha nao entra",
  );
  // A que saiu DEPOIS da resposta entra normalmente.
  const nova: CourierRunView = {
    ...entregue(view),
    serverNow: "2026-09-18T23:10:00.000Z",
  };
  assert.equal(reduce(ok, lida(nova, 4, ok.sync.commandEpoch)).view, nova);
  // Sem comando respondido no meio, leitura nenhuma e barrada: e o
  // comportamento de antes da V3, intacto.
  assert.equal(reduce(ready, lida(nova, 5, 0)).view, nova);
  // Um comando que FALHOU nao envelhece as leituras: o servidor nao mudou.
  const falha = reduce(voo, falhou("deliver", "del-1042", { kind: "network" }));
  assert.equal(falha.sync.commandEpoch, reguaDoGet);
  assert.equal(reduce(falha, lida(nova, 6, reguaDoGet)).view, nova);
});

test("V3-SYN08 (reducer): depois do 'Vencido', nenhuma resposta atrasada reaparece", () => {
  const ready = reduce(initialState(), lida(view, 1));
  const voo = iniciar(ready, "deliver", "del-1042");
  const gone = reduce(voo, { type: "gone" });
  assert.equal(gone.sync.generation, voo.sync.generation + 1);
  assert.deepEqual(gone.commands, []);
  // A leitura que saiu antes (geracao 0) chega agora: nada muda.
  assert.equal(reduce(gone, lida(view, 2, 0, 0)), gone);
  // Nem com a geracao nova o vencido volta a "ready".
  assert.equal(reduce(gone, lida(view, 2, 0, gone.sync.generation)), gone);
  // A resposta do comando que estava em voo, o erro dele e o de uma leitura.
  assert.equal(
    reduce(gone, {
      type: "command-response",
      intentId: voo.commands[0]!.envelope.intentId,
      view,
      receivedAt: 3,
    }),
    gone,
  );
  assert.equal(
    reduce(gone, falhou("deliver", "del-1042", { kind: "network" })),
    gone,
  );
  assert.equal(reduce(gone, { type: "load-failed", kind: "network" }), gone);
  assert.equal(reduce(gone, toque(ready, "arrive", "del-1042")), gone);
  assert.equal(gone.view, null);
});

test("V3-CMD03: mexer no rascunho com o comando em voo nao muda o envelope congelado", () => {
  const escolhido = comForma([
    { type: "declare-method", stopId: "del-1042", method: "CASH" },
    { type: "declare-tendered", stopId: "del-1042", value: "100" },
  ]);
  const voo = iniciar(escolhido, "deliver", "del-1042", {
    paymentMethod: "CASH",
    tenderedCents: 10000,
  });
  const envelope = voo.commands[0]!.envelope;
  assert.ok(Object.isFrozen(envelope));
  assert.ok(Object.isFrozen(envelope.target));
  assert.ok(Object.isFrozen(envelope.body));
  const mexeu = (
    [
      { type: "declare-tendered", stopId: "del-1042", value: "50" },
      { type: "declare-method", stopId: "del-1042", method: "PIX_EXTERNAL" },
    ] as Action[]
  ).reduce((state, action) => reduce(state, action), voo);
  assert.notDeepEqual(mexeu.declarationDraft, voo.declarationDraft);
  assert.equal(mexeu.commands[0]!.envelope, envelope);
  assert.deepEqual(envelope.body, {
    paymentMethod: "CASH",
    tenderedCents: 10000,
  });
  assert.throws(() => {
    (envelope.body as { tenderedCents: number }).tenderedCents = 1;
  }, TypeError);
});

test("o envelope leva a chave e o corpo de HOJE, byte a byte (a chave v2 espera a API)", () => {
  const ready = reduce(initialState(), lida(pedeCodigo, 1));
  const intent = "0123456789abcdef0123456789abcdef";
  const env = (kind: CommandKind, id: string, body: CommandBody = null) =>
    buildEnvelope(ready, { kind, deliveryId: id, body }, intent);
  assert.equal(env("arrive", "del-1042").key, "courier.arrived.del-1042");
  assert.equal(env("deliver", "del-1042").key, "courier.delivered.del-1042");
  assert.equal(env("return", "del-1045").key, "courier.return.del-1045");
  // O codigo continua com chave sorteada — agora o sorteio do proprio gesto.
  const codigo = env("code", "del-1042", { code: "482915" });
  assert.equal(codigo.key, `courier.code.${intent}`);
  assert.deepEqual(codigo.body, { code: "482915" });
  assert.deepEqual(codigo.target, {
    deliveryId: "del-1042",
    runId: null,
    attempt: null,
    code: "#D-1042",
  });
  assert.equal(codigo.intentId, intent);
  assert.equal(codigo.baseRevision, null);
  assert.equal(codigo.generation, 0);
});

test("roteiro V3 15.1: faixa, erro no cartao e anunciador tem ciclos proprios — a leitura apaga so a faixa", () => {
  // Uma RECUSA do servidor (409 sem codigo): desde Entregas V3 3.3 a queda de
  // rede e incerta e nao produz erro — os ciclos aqui sao os da recusa.
  const texto = "Isso mudou no restaurante. Atualizei a tela.";
  const ready = reduce(initialState(), lida(view, 1));
  assert.equal(ready.announce, "");
  const falha = reduce(
    iniciar(ready, "deliver", "del-1042"),
    falhou("deliver", "del-1042", { kind: "conflict" }),
  );
  assert.deepEqual(falha.cardError, {
    kind: "deliver",
    stopId: "del-1042",
    text: texto,
  });
  assert.equal(falha.announce, texto);
  // A leitura boa apaga a faixa do topo, e so ela: a parada ainda pede o
  // toque, entao o erro fica no cartao ate o proximo toque.
  const lido = reduce(falha, lida(view, 2));
  assert.equal(lido.notice, null);
  assert.equal(lido.cardError, falha.cardError);
  assert.equal(lido.announce, texto);
  // Quando o alvo deixa de pedir o toque (a loja resolveu), o erro sai.
  assert.equal(reduce(falha, lida(entregue(view), 3)).cardError, null);
  // O toque novo e outra tentativa: erro e anuncio anteriores saem...
  const denovo = iniciar(lido, "deliver", "del-1042");
  assert.equal(denovo.cardError, null);
  assert.equal(denovo.announce, "");
  // ...e o desfecho dele e o que o anunciador diz.
  const ok = respondeu(denovo, entregue(view), 4);
  assert.equal(
    ok.announce,
    "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros",
  );
  // O codigo tem faixa propria no cartao (`codeError`): sem duplicata.
  const codigo = comCodigo(
    recusaDoCodigo({ kind: "other", code: DELIVERY_CODE_WRONG }),
  );
  assert.equal(codigo.cardError, null);
  assert.equal(codigo.announce, "");
  // O "Vencido" leva tudo.
  const gone = reduce(falha, { type: "gone" });
  assert.equal(gone.cardError, null);
  assert.equal(gone.announce, "");
});

/*
 * ENTREGAS V3 3.3 — O ENVELOPE V2, O INCERTO E A CONFERENCIA (reducer puro).
 */
const RUN_A = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const comTentativa = (
  v: CourierRunView,
  revision = 10,
  runId = RUN_A,
  no = 1,
): CourierRunView => {
  const base = comRevisao(v, revision, runId);
  return {
    ...base,
    run: {
      ...base.run,
      stops: base.run.stops.map((stop) => ({
        ...stop,
        attempt: { runId, no },
      })),
    },
  };
};
const HEX = "0123456789abcdef0123456789abcdef";

test("envelope v2 so quando a view anuncia a tentativa: chave da intencao, corpo congelado e serializado uma vez", () => {
  const v3 = reduce(initialState(), lida(comTentativa(pedeCodigo), 1));
  const env = (kind: CommandKind, id: string, body: CommandBody = null) =>
    buildEnvelope(v3, { kind, deliveryId: id, body }, HEX);
  const entregar = env("deliver", "del-1042", {
    paymentMethod: "CASH",
    tenderedCents: 10000,
  });
  assert.equal(entregar.key, `courier.v2.deliver.${RUN_A}.del-1042.1.${HEX}`);
  assert.deepEqual(entregar.body, {
    runId: RUN_A,
    attempt: 1,
    paymentMethod: "CASH",
    tenderedCents: 10000,
  });
  assert.equal(entregar.json, JSON.stringify(entregar.body));
  assert.ok(Object.isFrozen(entregar.body));
  assert.deepEqual(entregar.target, {
    deliveryId: "del-1042",
    runId: RUN_A,
    attempt: 1,
    code: "#D-1042",
  });
  const codigo = env("code", "del-1042", { code: "482915" });
  assert.equal(codigo.key, `courier.v2.code.${RUN_A}.del-1042.1.${HEX}`);
  assert.equal(codigo.json, `{"runId":"${RUN_A}","attempt":1,"code":"482915"}`);
  const volta = env("return", "del-1045");
  assert.equal(volta.key, `courier.v2.return.${RUN_A}.run.0.${HEX}`);
  assert.equal(volta.json, `{"runId":"${RUN_A}"}`);
  // A API de antes (sem `sync`/`attempt`): o envelope legado, sem corpo novo.
  const antiga = reduce(initialState(), lida(pedeCodigo, 1));
  const legado = buildEnvelope(
    antiga,
    { kind: "arrive", deliveryId: "del-1042", body: null },
    HEX,
  );
  assert.equal(legado.key, "courier.arrived.del-1042");
  assert.equal(legado.json, null);
  // A view V3 cuja parada ainda nao tem tentativa tambem fica no legado.
  const semTentativa = reduce(
    initialState(),
    lida(comRevisao(pedeCodigo, 3), 1),
  );
  assert.equal(
    buildEnvelope(
      semTentativa,
      { kind: "deliver", deliveryId: "del-1042", body: null },
      HEX,
    ).key,
    "courier.delivered.del-1042",
  );
});

test("o que e incerto e o que e recusa: so a resposta do servidor recusa", () => {
  for (const [kind, code, status] of [
    ["network", null, 0],
    ["unavailable", null, 503],
    ["malformed", null, 200],
    ["other", null, 0],
    ["conflict", "IDEMPOTENCY_COMMAND_PENDING", 409],
  ] as const)
    assert.equal(uncertainFailure(kind, code, status), true, `${kind} ${code}`);
  for (const [kind, code, status] of [
    ["rate", null, 429],
    ["conflict", null, 409],
    ["conflict", "COURIER_STOP_ATTEMPT_STALE", 409],
    ["other", "DELIVERY_CODE_WRONG", 400],
    ["other", null, 400],
    ["gone", null, 404],
  ] as const)
    assert.equal(
      uncertainFailure(kind, code, status),
      false,
      `${kind} ${code}`,
    );
  assert.equal(
    failureMessage("conflict", { code: "COURIER_STOP_ATTEMPT_STALE" }),
    "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.",
  );
  assert.equal(
    failureMessage("conflict", { code: "COURIER_CLIENT_OUTDATED" }),
    "Esta tela está desatualizada. Recarregue a página.",
  );
});

test("incerto -> conferindo -> confirmado pela resposta, ou por observacao, ou recusado por tentativa velha — o envelope nunca muda", () => {
  const r10 = reduce(initialState(), lida(comTentativa(view), 10));
  const voo = reduce(r10, {
    type: "command-start",
    envelope: buildEnvelope(
      r10,
      { kind: "deliver", deliveryId: "del-1042", body: null },
      HEX,
    ),
  });
  const envelope = voo.commands[0]!.envelope;
  const incerto = reduce(voo, {
    type: "command-failed",
    intentId: HEX,
    kind: "network",
    status: 0,
  });
  assert.equal(incerto.commands[0]?.phase, "uncertain");
  assert.equal(incerto.commands[0]?.envelope, envelope);
  // Incerto nao trava a pagina: outra parada pode receber um toque...
  assert.equal(
    canStart(
      incerto,
      "arrive",
      commandTarget(incerto.view, "arrive", "del-1045"),
    ),
    true,
  );
  // ...mas o alvo nao recebe outra intencao por cima, e o "Voltei" espera.
  assert.equal(
    canStart(
      incerto,
      "deliver",
      commandTarget(incerto.view, "deliver", "del-1042"),
    ),
    false,
  );
  assert.equal(
    canStart(
      incerto,
      "return",
      commandTarget(incerto.view, "return", "del-1045"),
    ),
    false,
  );
  // Uma leitura de rotina nao mexe no incerto (V3-SYN02 vale aqui tambem).
  const lido = reduce(
    incerto,
    lida(comTentativa(view, 10), 11, incerto.sync.commandEpoch),
  );
  assert.equal(lido.commands, incerto.commands);

  const conferindo = reduce(incerto, {
    type: "command-reconcile",
    intentId: HEX,
  });
  assert.equal(conferindo.commands[0]?.phase, "reconciling");
  assert.equal(conferindo.commands[0]?.tries, 2);
  assert.equal(conferindo.commands[0]?.envelope, envelope);
  // Conferindo, nada mais comeca.
  assert.equal(
    canStart(
      conferindo,
      "arrive",
      commandTarget(conferindo.view, "arrive", "del-1045"),
    ),
    false,
  );
  // O recibo chega: confirmado, com a frase do alvo.
  const depois = comTentativa(entregue(view), 11);
  const ok = reduce(conferindo, {
    type: "command-response",
    intentId: HEX,
    view: depois,
    receivedAt: 12,
  });
  assert.deepEqual(ok.commands, []);
  assert.equal(
    ok.announce,
    "Entrega #D-1042 registrada. Próxima: #D-1045 · Pinheiros",
  );

  // POR OBSERVACAO: a view admitida ja mostra o efeito na mesma tentativa.
  assert.equal(observeCommand(incerto.view, envelope), "unknown");
  assert.equal(observeCommand(depois, envelope), "applied");
  const visto = reduce(
    reduce(incerto, lida(depois, 12, incerto.sync.commandEpoch)),
    { type: "command-observed", intentId: HEX },
  );
  assert.deepEqual(visto.commands, []);
  assert.equal(visto.announce, ok.announce);

  // TENTATIVA VELHA: a parada saiu de novo (tentativa 2, outra corrida), foi
  // cancelada ou sumiu da vista — recusado, sem reenvio.
  assert.equal(
    observeCommand(comTentativa(view, 12, "run-B", 2), envelope),
    "stale",
  );
  assert.equal(
    observeCommand(
      {
        ...view,
        run: {
          ...view.run,
          stops: view.run.stops.filter(
            (stop) => stop.deliveryId !== "del-1042",
          ),
        },
      },
      envelope,
    ),
    "stale",
  );
  const velho = reduce(incerto, { type: "command-stale", intentId: HEX });
  assert.deepEqual(velho.commands, []);
  assert.deepEqual(velho.cardError, {
    kind: "deliver",
    stopId: "del-1042",
    text: "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.",
  });
  // O codigo velho cai na faixa do codigo, nao no cartao.
  const r = reduce(initialState(), lida(comTentativa(pedeCodigo), 1));
  const codigo = reduce(
    reduce(r, {
      type: "command-start",
      envelope: buildEnvelope(
        r,
        { kind: "code", deliveryId: "del-1042", body: { code: "111111" } },
        HEX,
      ),
    }),
    { type: "command-failed", intentId: HEX, kind: "network" },
  );
  assert.equal(
    reduce(codigo, { type: "command-stale", intentId: HEX }).codeError?.text,
    "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.",
  );
  // O codigo cuja parada nao pede mais codigo: conferido por observacao.
  assert.equal(
    observeCommand(comTentativa(view), codigo.commands[0]!.envelope),
    "applied",
  );
});

test("GPS pauses and discards cannot refresh the actual observation; revocation clears it", () => {
  let state = reduce(initialState({ consent: true }), {
    type: "position-status",
    status: "sent",
    at: 15_000,
    observedAt: 2_000,
  });
  for (const status of [
    "paused",
    "resuming",
    "offline",
    "discarded",
    "failed",
  ] as const) {
    state = reduce(state, { type: "position-status", status });
    assert.equal(state.position.lastObservedAt, 2_000);
  }
  const legacy = reduce(state, {
    type: "position-status",
    status: "sent",
    at: 20_000,
  });
  assert.equal(
    legacy.position.lastObservedAt,
    null,
    "a timestamp is never invented for a legacy fix",
  );
  state = reduce(state, { type: "position-consent", consent: false });
  assert.equal(state.position.lastObservedAt, null);
});
