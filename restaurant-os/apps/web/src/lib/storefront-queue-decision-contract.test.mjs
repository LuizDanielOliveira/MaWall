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
/*
 * A CAIXA "PEDIDOS DO LINK" SAIU DA TELA (Onda 2). O pedido do link que espera
 * aceite e uma linha da fila de Pedidos, e a decisao mora na coluna da acao do
 * ticket. Os donos novos do que esta caixa prendia:
 *  - a leitura das duas filas (agora e agendados): `use-storefront-tickets.ts`;
 *  - a chamada de aceitar e recusar: `use-storefront-ticket-actions.ts`;
 *  - a coluna da acao do ticket: `StorefrontTicketSheet.tsx`;
 *  - o agendado na aba Agendados: `orders-queue-tickets.ts` e a Central.
 */
const tickets = read("../components/orders/use-storefront-tickets.ts");
const actions = read("../features/commerce/use-storefront-ticket-actions.ts");
const sheet = read("../components/orders/StorefrontTicketSheet.tsx");
const queueTickets = read("../components/orders/orders-queue-tickets.ts");
const detail = read("../components/orders/OrderDetailPanel.tsx");
const pill = read("../features/commerce/StoreStatusPill.tsx");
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

test("a fila de Pedidos MONTA a fila de agendados do link, e nao so sabe pedi-la", () => {
  // A consulta existe...
  assert.ok(
    has(tickets, 'queryKey: ["storefront-inbox", "scheduled"],'),
    "a chave precisa ser DERIVADA da fila de agora",
  );
  assert.ok(
    has(tickets, 'api.storefront.inbox(token as string, undefined, "scheduled")'),
  );
  // ...e a chave derivada e o que faz o aceite, a recusa e o roteador de
  // realtime atualizarem as DUAS filas sem aprender uma chave nova: o
  // invalidate por prefixo ja em uso casa `["storefront-inbox", ...]`.
  assert.ok(has(actions, 'invalidateQueries({ queryKey: ["storefront-inbox"] })'));

  // E ela CHEGA NA TELA: o agendado vai para a aba Agendados da Central, com
  // numero (o comportamento esta provado em orders-ticket-fila.behavior).
  assert.ok(has(queueTickets, 'const group = ensure("agendados");'));
  assert.ok(has(ordersCenter, "scheduled: ticketsRead.scheduled,"));
  assert.ok(has(ordersCenter, "{ now: nowTicketCount, scheduled: scheduledTicketCount },"));
});

test("os agendados do link nao inventam 'nao ha nenhum' em cima de falha", () => {
  // Mesmo kernel de autoridade da fila de agora (P0-08), com a janela maior
  // que o proprio poll de 120s.
  assert.ok(has(tickets, "signals: [scheduledQuery],"));
  assert.ok(has(tickets, "staleAfterMs: SCHEDULED_STALE_AFTER_MS,"));
  assert.ok(has(tickets, "const SCHEDULED_STALE_AFTER_MS = 150_000;"));
  // Sem leitura com autoridade, o ticket nao soma numero: a aba fica sem ele.
  assert.ok(has(queueTickets, "if (!input.authorityKnown) return null;"));
  assert.ok(
    has(ordersCenter, "authorityKnown: isRemoteAuthorityKnown(ticketsRead.scheduledState),"),
  );
});

test("o agendado fora da janela nao ganha um botao que so sabe falhar", () => {
  // O servidor recusa o aceite com 409 antes da promocao. Um botao habilitado
  // ali produziria um erro por clique; um botao cinza sem frase produziria um
  // chamado de suporte.
  assert.ok(has(sheet, "{scheduled ? null : ("));
  assert.ok(has(sheet, 't("orders.storefrontInbox.scheduledLocked")'));
  // A recusa CONTINUA ligada no agendado (e antes da janela que ainda da
  // tempo de avisar o cliente): provado montado em
  // storefront-ticket-sheet.behavior ("agendado: nenhum principal...").
  assert.ok(has(sheet, "setRejecting(true);"));
});

// ── 2. deliveryCreated: os DOIS chamadores ────────────────────────────────

test("o aviso de entrega sem corrida atravessa o cliente HTTP", () => {
  assert.ok(has(api, "deliveryCreated?: boolean;"));
});

test("os DOIS caminhos do aceite mostram a entrega sem corrida", () => {
  // A campainha le `deliveryCreated` na resposta do aceite.
  assert.ok(
    has(alert, "deliveryCreated === false"),
    "a campainha continua descartando a resposta do aceite",
  );
  assert.ok(has(alert, "setDeliveryGap(noRunFor)"), "a campainha le e nao mostra");
  // O aviso so vale para ENTREGA: numa retirada `false` e o normal, e acender
  // ali treinaria o operador a ignorar o aviso.
  assert.ok(has(alert, 'ticket?.channel === "DELIVERY" && aceito.deliveryCreated === false'));

  // A fila (Onda 2): aceito pela coluna do ticket, a Central abre o PEDIDO
  // novo, e o detalhe dele diz "SEM corrida" pelo DADO (a corrida ausente ou
  // cancelada, `noRun` na tabela) -- nao por um estado de quem clicou, que
  // sumia ao trocar de pedido e nao chegava a quem nao clicou.
  assert.ok(has(ordersCenter, "setSelectedOrderId(result.orderId);"));
  assert.ok(has(detail, 'nextAction.kind === "noRun"'));
  assert.ok(has(detail, 't("orders.storefrontInbox.noRunTitle")'));
  assert.ok(has(detail, 'className="order-detail-landed" data-tone="danger" role="status"'));

  // E ele CHEGA NA TELA da campainha em tom de perigo.
  assert.ok(has(alert, 'className="sfr-degraded sfr-degraded--gap"'));
  assert.ok(has(alert, 'className="sfr__gap-note" role="alert"'));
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
  // zero enviados a API sao exercitados em store-status-pill.behavior.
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
  // Os pedidos do link montam na propria fila (Onda 2): a leitura, a linha e
  // a coluna da acao do ticket, que chega sob demanda.
  assert.ok(has(ordersCenter, "useStorefrontTickets({"), "a fila nao le os pedidos do link");
  assert.ok(has(ordersCenter, "<StorefrontTicketSheet"), "o ticket precisa de uma coluna de acao");
  assert.ok(!has(ordersCenter, "<StorefrontInbox"), "a caixa antiga voltou para a tela");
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
