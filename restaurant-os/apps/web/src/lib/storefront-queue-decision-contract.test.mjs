import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { SECTION_ACCESS, sectionAllowsAction } from "./section-access.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * ONDA 2a — A FILA QUE DECIDIA COM METADE DA INFORMACAO.
 *
 * A licao que paga por este arquivo: "rota existe + spec verde" nao e entrega.
 * Metade de uma onda anterior parou no servidor, sem tela — o backend
 * calculava, respondia, e nenhum pixel mudava. Entao cada afirmacao aqui
 * termina no CHAMADOR: a peca so conta se alguem no app a consome.
 *
 * Os cinco furos que este contrato prende, todos medidos em 28/08/2026:
 *
 *  1. O AGENDADO ERA INVISIVEL. `GET /v1/storefront/orders?queue=scheduled`
 *     existe no servidor desde a Onda 1, e o cliente HTTP nem sabia passar o
 *     parametro: um pedido pago para sabado nao aparecia em lugar nenhum do
 *     admin ate a janela de preparo.
 *  2. A CAMPAINHA TRATAVA AGENDADO COMO IMEDIATO — coberto pelo irmao deste
 *     arquivo (`channel-operational-honesty-contract`), aqui so na parte do
 *     catalogo.
 *  3. `deliveryCreated: false` ERA DESCARTADO PELOS DOIS CHAMADORES. O
 *     servidor avisa no ato do aceite que nao criou corrida; sobrava so o
 *     alerta operacional, dez minutos depois.
 *  4. A PAUSA DE EMERGENCIA ERA INALCANCAVEL de dentro do turno.
 *  5. O KDS NAO DISTINGUIA ORIGEM: `order.origin` viajava na resposta e morria
 *     no view-model, entao balcao, link e iFood chegavam iguais na cozinha.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e
 * LF; um `\n` cravado transformaria isto num teste de plataforma.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const api = read("./api.ts");
// A chamada do aceite e da recusa saiu da caixa para um gancho proprio (Onda
// 2), usado tambem pela coluna da acao da fila: os dois sao o mesmo dono.
const inbox = [
  read("../features/commerce/StorefrontInbox.tsx"),
  read("../features/commerce/use-storefront-ticket-actions.ts"),
].join("\n");
const pill = read("../features/commerce/StoreStatusPill.tsx");
const inboxCss = read("../features/commerce/storefront-inbox.css");
const alert = read("../features/commerce/StorefrontAlert.tsx");
const alertCss = read("../features/commerce/storefront-alert.css");
const kdsModel = read("../kds/kds-model.ts");
const kdsCard = read("../kds/KdsTicketCard.tsx");
const kdsPass = read("../kds/KdsPassView.tsx");
const kdsCss = read("../kds/kds.css");
const dashboard = read("../pages/OperationalDashboard.tsx");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const board = read("../kds/KdsBoard.tsx");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** Compara ignorando fim de linha. */
const has = (source, needle) =>
  source.replace(/\r\n/g, "\n").includes(needle.replace(/\r\n/g, "\n"));

// ── 1. A aba de agendados ──────────────────────────────────────────────────

test("o cliente HTTP sabe pedir a fila de agendados", () => {
  assert.ok(
    has(api, 'export type PublicOrderInboxQueue = "now" | "scheduled";'),
    "sem o tipo, `queue` viraria string livre e um erro de digitacao cairia " +
      "silenciosamente na fila de agora",
  );
  assert.ok(has(api, "queue?: PublicOrderInboxQueue,"));
  assert.ok(has(api, "query: status || queue ? { status, queue } : undefined,"));
});

test("a caixa de entrada MONTA a segunda fila, e nao so sabe pedi-la", () => {
  // A consulta existe...
  assert.ok(
    has(inbox, 'queryKey: ["storefront-inbox", "scheduled"],'),
    "a chave precisa ser DERIVADA da fila de agora",
  );
  assert.ok(
    has(inbox, 'api.storefront.inbox(token as string, undefined, "scheduled")'),
  );
  // ...e a chave derivada e o que faz o aceite, a recusa e o roteador de
  // realtime atualizarem as DUAS abas sem aprender uma chave nova: o
  // invalidate por prefixo ja em uso casa `["storefront-inbox", ...]`.
  assert.ok(has(inbox, 'invalidateQueries({ queryKey: ["storefront-inbox"] })'));

  // E ela CHEGA NA TELA: abas, contagem e corpo proprio.
  assert.ok(has(inbox, 'className="sfi__tabs" role="tablist"'));
  assert.ok(has(inbox, 't("orders.storefrontInbox.queueScheduled")'));
  assert.ok(has(inbox, 'aria-selected={queue === "scheduled"}'));
  assert.ok(has(inbox, "function scheduledQueueBody()"));
  assert.ok(
    has(inbox, 'queue === "now" ? nowQueueBody() : scheduledQueueBody()'),
    "as duas abas precisam de um ponto de montagem de verdade",
  );
  // A contagem e metade do valor: uma aba sem numero continua invisivel para
  // quem nao clica nela.
  assert.ok(has(inbox, "{scheduledTickets.length}"));
});

test("a aba de agendados nao inventa 'nao ha nenhum' em cima de falha", () => {
  // Mesmo kernel de autoridade da fila de agora (P0-08), com a janela maior
  // que o proprio poll de 120s.
  assert.ok(has(inbox, "signals: [scheduledInbox],"));
  assert.ok(has(inbox, "staleAfterMs: 180_000,"));
  assert.ok(has(inbox, "if (scheduledFailedHard) {"));
  const gate = inbox.indexOf('scheduledState === "ready-empty"');
  const copy = inbox.indexOf('t("orders.storefrontInbox.scheduledEmpty")');
  assert.ok(gate > -1 && copy > -1);
  assert.ok(gate < copy, "o vazio da aba fica atras do sucesso fresco");
});

test("o agendado fora da janela nao ganha um botao que so sabe falhar", () => {
  // O servidor recusa o aceite com 409 antes da promocao. Um botao habilitado
  // ali produziria um erro por clique; um botao cinza sem frase produziria um
  // chamado de suporte.
  assert.ok(has(inbox, "function renderTicket(ticket: PublicOrderTicket, locked: boolean)"));
  assert.ok(has(inbox, "renderTicket(ticket, true)"));
  assert.ok(has(inbox, "renderTicket(ticket, false)"));
  assert.ok(has(inbox, "{locked ? ("));
  assert.ok(has(inbox, 't("orders.storefrontInbox.scheduledLocked")'));
  // A recusa CONTINUA ligada no agendado: e antes da janela que ainda da
  // tempo de avisar o cliente.
  const card = inbox.slice(
    inbox.indexOf("function renderTicket("),
    inbox.indexOf("function nowQueueBody()"),
  );
  assert.ok(card.length > 0);
  assert.ok(
    has(card, "onClick={() => setRejecting(ticket.id)}"),
    "recusar nao pode depender de `locked`",
  );
});

// ── 2. deliveryCreated: os DOIS chamadores ────────────────────────────────

test("o aviso de entrega sem corrida atravessa o cliente HTTP", () => {
  assert.ok(has(api, "deliveryCreated?: boolean;"));
});

test("os DOIS chamadores do aceite leem `deliveryCreated` e o mostram", () => {
  for (const [nome, source, alvo] of [
    ["caixa de entrada", inbox, 'setNoRun(ticket.customerName)'],
    ["campainha", alert, "setDeliveryGap(noRunFor)"],
  ]) {
    assert.ok(
      has(source, "deliveryCreated === false"),
      `${nome} continua descartando a resposta do aceite`,
    );
    assert.ok(has(source, alvo), `${nome} le e nao mostra`);
  }

  // O aviso so vale para ENTREGA: numa retirada `false` e o normal, e acender
  // ali treinaria o operador a ignorar o aviso.
  assert.ok(has(inbox, 'ticket.channel === "DELIVERY" && result.deliveryCreated === false'));
  assert.ok(has(alert, 'ticket?.channel === "DELIVERY" && aceito.deliveryCreated === false'));

  // E ele CHEGA NA TELA nas duas, em tom de perigo (nao ha nada degradado:
  // ha comida sendo preparada para uma entrega que ninguem vai fazer).
  assert.ok(has(inbox, 'className="sfi__norun" role="alert"'));
  assert.ok(has(inbox, 't("orders.storefrontInbox.noRunBody", { name: noRun })'));
  assert.ok(has(alert, 'className="sfr-degraded sfr-degraded--gap"'));
  assert.ok(has(alert, 'className="sfr__gap-note" role="alert"'));
  assert.match(inboxCss, /\.sfi__norun\s*\{[^}]*--ros-danger/s);
  assert.match(alertCss, /\.sfr-degraded--gap\s*\{[^}]*--ros-danger/s);
});

test("o aviso da campainha SOBREVIVE ao fim da chamada", () => {
  // O bilhete some no instante do aceite. Um aviso que morresse junto nao
  // seria lido por ninguem — e o `return null` de sempre o apagaria.
  const semChamada = alert.indexOf("if (!current) {");
  const gap = alert.indexOf("if (deliveryGap !== null) {");
  const some = alert.indexOf("if (degradedMessages.length === 0) return null;");
  assert.ok(semChamada > -1 && gap > -1 && some > -1);
  assert.ok(
    semChamada < gap && gap < some,
    "a faixa de corrida faltante precisa decidir ANTES do retorno nulo",
  );
});

// ── 3. A pausa de emergencia ──────────────────────────────────────────────

test("a pausa e uma acao do manifesto, com a permissao que o servidor cobra", () => {
  const acao = SECTION_ACCESS.orders.actions.find(
    ({ id }) => id === "storefront-pause",
  );
  assert.ok(acao, "a acao precisa existir na secao de pedidos");
  assert.deepEqual([...acao.allOf], ["branch.manage"]);

  // Fail-closed de verdade, e nao so por leitura do manifesto: quem opera a
  // fila sem `branch.manage` nao alcanca a pausa.
  assert.equal(
    sectionAllowsAction("orders", "storefront-pause", {
      permissions: ["order.view", "order.create"],
    }),
    false,
  );
  assert.equal(
    sectionAllowsAction("orders", "storefront-pause", {
      permissions: ["order.view", "branch.manage"],
    }),
    true,
  );
});

test("a pausa saiu de Configuracoes e chegou na tela do turno", () => {
  // Desde a Onda 1 (11/11/2026) ela mora na pilula da loja, na linha de
  // acoes de Pedidos, e nao mais na faixa dos pedidos do link.
  const inbox = pill;
  assert.ok(has(ordersCenter, "<StoreStatusPill"), "a pilula precisa de um chamador");
  assert.ok(
    has(inbox, 'sectionAllowsAction("orders", "storefront-pause", {'),
    "a autoridade vem do manifesto, nao de um `includes` redigitado",
  );
  assert.ok(has(inbox, "{canPause ? ("));
  assert.ok(has(inbox, "PAUSE_MINUTES.map((minutes) =>"));
  assert.ok(has(inbox, "onClick={() => pause.mutate(minutes)}"));
  // O callback tambem fecha o motivo expandido. O clique real e o argumento
  // zero enviados a API sao exercitados em storefront-inbox-quiet.behavior.
  assert.match(inbox, /onClick=\{\(\) => \{[^}]*pause\.mutate\(0\);[^}]*\}\}/);
  assert.ok(has(inbox, 't("orders.storefrontInbox.resume")'));

  // O estado vem do SERVIDOR, nunca de um booleano local: a tela do gerente e
  // a loja que o cliente ve precisam contar a mesma historia.
  assert.ok(has(inbox, "const pausedUntil = storeHours.data?.pause?.until ?? null;"));
  assert.ok(
    has(inbox, 'queryClient.setQueryData(["storefront-opening-hours"], fresh)'),
    "a mutacao devolve o retrato completo do GET — usa-lo evita a janela de estado velho",
  );

  // A autoridade e reconferida no instante da chamada, como no aceite.
  assert.ok(has(inbox, "if (!token || !canPauseRef.current) throw new Error(\"FORBIDDEN\");"));
  // E a consulta so monta com a permissao: sem ela responderia 403 e encheria
  // a fila de erro por causa de um controle que nem aparece.
  assert.ok(has(inbox, "enabled: Boolean(token) && canReview && canPause,"));
});

// ── 4. A origem no KDS ────────────────────────────────────────────────────

test("o KDS distingue quem VENDEU de por onde a comida sai", () => {
  // O canal continua existindo — o defeito era ele ser a UNICA leitura.
  assert.ok(has(kdsModel, "export function ticketOrigin("));
  assert.ok(has(kdsModel, "export function ticketSource("));
  assert.ok(has(kdsModel, "switch (ticket.order?.origin) {"));
  assert.ok(has(kdsModel, 'case "IFOOD":'));
  assert.ok(has(kdsModel, 'case "PUBLIC_LINK":'));
  // Origem ausente e da CASA ate prova em contrario: pintar de iFood um
  // pedido do balcao faria a cozinha esperar um sinal que nunca vem.
  assert.ok(has(kdsModel, 'return "internal";'));

  // O view-model carrega, e as duas telas do passe/cartao mostram.
  assert.ok(has(kdsModel, "source: ticketSource(ticket),"));
  assert.ok(has(kdsModel, "source: vm.source,"));
  assert.ok(has(kdsCard, 'vm.source !== "internal" &&'));
  assert.ok(has(kdsCard, "{t(SOURCE_LABEL[vm.source])}"));
  assert.ok(has(kdsPass, 'order.source !== "internal" &&'));
  assert.ok(has(kdsPass, "{t(`kds.card.source.${order.source}`)}"));
  assert.match(kdsCss, /\.kds-ticket-source\.is-ifood\s*\{[^}]*--ros-danger/s);
});

// ── 5. O CHAMADOR: cada peca e alcancavel de dentro do restaurante ────────

test("cada peca desta onda tem um chamador no app", () => {
  // A fila (com abas e pausa) monta na secao de pedidos: o dashboard entrega
  // as props e a Central de Pedidos desenha (o codigo saiu do shell de todas
  // as rotas em 04/10/2026).
  assert.ok(has(dashboard, "storefrontInbox={{"), "o dashboard entrega a fila a secao de pedidos");
  assert.ok(has(ordersCenter, "<StorefrontInbox"), "a fila precisa de um ponto de montagem");
  assert.ok(has(dashboard, "<StorefrontAlert"), "a campainha precisa de um ponto de montagem");
  // O cartao do KDS monta pelo board, que roda nos dois modos (integrado e
  // quiosque) — ver `KdsSection` e `KdsKioskPage`.
  assert.ok(has(board, "KdsTicketCard"));
  assert.ok(has(board, "KdsPassView"));
});

test("toda string nova existe nos DOIS catalogos", () => {
  const keys = [
    // Aba de agendados
    "queueNow:",
    "queueScheduled:",
    "scheduledEmpty:",
    "scheduledLead:",
    "scheduledLocked:",
    // Entrega sem corrida (as duas telas)
    "noRunTitle:",
    "noRunBody:",
    "noRunDismiss:",
    // Pausa de emergencia
    "pauseAction:",
    "pauseFor:",
    "pauseReason:",
    "paused:",
    "resume:",
    "pauseFailed:",
    // Agendado na campainha
    "scheduleAhead:",
    "scheduleLate:",
    // Origem no KDS
    "publicLink:",
    "sourceTitle:",
  ];
  for (const [nome, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of keys) {
      assert.ok(has(catalogo, key), `${nome} sem a chave ${key}`);
    }
  }
});
