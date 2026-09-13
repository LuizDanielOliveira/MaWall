import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { decideFlip, planFlip } from "../ui/flip.ts";
import {
  KDS_TOUCH_WINDOW_MS,
  kdsMotionEventKey,
  kdsMoveCurve,
  kdsOrderFlipId,
  kdsTicketFlipId,
  planKdsEventMotion,
  planPassTravel,
} from "../kds/kds-motion.ts";

/**
 * O MOVIMENTO DA COZINHA (12/09/2026). O dono: "no fluxo nao tem animacao!".
 * O cartao sumia de uma coluna e brotava na outra; no Foco o proximo subia
 * com uma animacao de MONTAGEM, que tocava tambem ao abrir a tela e a cada
 * troca de vista. Aqui as regras puras: o que e evento, qual curva, quem viaja
 * para o passe e o teto de 8 elementos por evento.
 */

const box = (left, top, width = 300, height = 150) => ({ left, top, width, height });
const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("a chave de evento muda com fila, ordem, estado e janela de desfazer; nao com o relogio", () => {
  const tickets = [
    { id: "a", status: "IN_PREPARATION", orderId: "o1", deadlineMs: 1 },
    { id: "b", status: "OPEN", orderId: "o2", deadlineMs: 2 },
  ];
  const base = kdsMotionEventKey(tickets, new Map());
  assert.equal(
    kdsMotionEventKey(tickets.map((vm) => ({ ...vm, deadlineMs: 99 })), new Map()),
    base,
    "o relogio nao e evento",
  );
  assert.notEqual(kdsMotionEventKey([tickets[1], tickets[0]], new Map()), base, "reordenar e evento");
  assert.notEqual(
    kdsMotionEventKey([{ ...tickets[0], status: "READY" }, tickets[1]], new Map()),
    base,
  );
  assert.notEqual(kdsMotionEventKey(tickets, new Map([["a", { action: "ready" }]])), base);
});

test("montar, trocar de vista, filtro ou pagina NUNCA anima; so o evento no mesmo layout", () => {
  const settled = { settled: true, flying: false };
  assert.equal(decideFlip({ ...settled, previous: null, eventKey: "e1", layoutKey: "focus" }), "rebase");
  assert.equal(
    decideFlip({ ...settled, previous: { eventKey: "e1", layoutKey: "focus" }, eventKey: "e2", layoutKey: "flow" }),
    "rebase",
    "a troca de vista mede de novo sem animar, mesmo com evento junto",
  );
  assert.equal(
    decideFlip({ ...settled, previous: { eventKey: "e1", layoutKey: "flow|0" }, eventKey: "e1", layoutKey: "flow|3" }),
    "rebase",
    "virar a pagina da coluna nao anima",
  );
  assert.equal(
    decideFlip({ ...settled, previous: { eventKey: "e1", layoutKey: "focus" }, eventKey: "e2", layoutKey: "focus" }),
    "animate",
  );
  assert.equal(
    decideFlip({ settled: false, flying: false, previous: { eventKey: "e1", layoutKey: "focus" }, eventKey: "e2", layoutKey: "focus" }),
    "wait",
    "o encaixe ainda vai cortar: o FLIP espera",
  );
});

test("curva: 'Marcar pronto' tocado aqui e mola; iniciar e mudanca remota sao padrao", () => {
  const now = 1_000_000;
  const previous = new Map([
    ["a", "IN_PREPARATION"],
    ["b", "OPEN"],
  ]);
  const ready = [{ id: "a", status: "READY", orderId: "o1" }, { id: "b", status: "OPEN", orderId: "o2" }];
  assert.equal(kdsMoveCurve(previous, ready, new Map([["a", now - 5_000]]), now), "spring");
  assert.equal(kdsMoveCurve(previous, ready, new Map(), now), "standard", "pronto vindo de outra tela");
  assert.equal(
    kdsMoveCurve(previous, ready, new Map([["a", now - KDS_TOUCH_WINDOW_MS - 1]]), now),
    "standard",
    "toque antigo nao conta",
  );
  const started = [{ id: "a", status: "IN_PREPARATION", orderId: "o1" }, { id: "b", status: "IN_PREPARATION", orderId: "o2" }];
  assert.equal(kdsMoveCurve(previous, started, new Map([["b", now]]), now), "standard");
  assert.equal(kdsMoveCurve(null, ready, new Map([["a", now]]), now), "standard", "primeira medida");
});

test("o ticket que ficou pronto viaja ate o cartao do seu pedido no passe", () => {
  const before = new Map([
    [kdsTicketFlipId("a"), box(0, 0, 600, 400)],
    [kdsTicketFlipId("b"), box(700, 0)],
  ]);
  const after = new Map([
    [kdsTicketFlipId("b"), box(0, 0, 600, 400)],
    [kdsOrderFlipId("o1"), box(10, 500, 240, 100)],
  ]);
  const travels = planPassTravel(before, after, [{ id: "a", orderId: "o1" }], 8);
  assert.deepEqual(travels, [
    { id: "o:o1", source: "t:a", dx: -10, dy: -500, sx: 2.5, sy: 4 },
  ]);
  // Ainda na tela como ticket (outra vista, coluna Prontos): nao ha viagem.
  assert.deepEqual(
    planPassTravel(before, new Map([...after, [kdsTicketFlipId("a"), box(0, 0)]]), [{ id: "a", orderId: "o1" }], 8),
    [],
  );
});

test("um evento move no maximo 8 elementos: FLIP, viagem, saida e chegada dividem o teto", () => {
  const before = new Map();
  const after = new Map();
  for (let index = 0; index < 7; index += 1) {
    before.set(`t:m${index}`, box(0, index * 60));
    after.set(`t:m${index}`, box(0, index * 60 + 30));
  }
  before.set("t:gone1", box(900, 0));
  before.set("t:gone2", box(900, 60));
  before.set("t:ready", box(400, 0));
  after.set("o:o9", box(0, 700));
  const flipMoves = planFlip(before, after);
  assert.equal(flipMoves.length, 7);
  const motion = planKdsEventMotion({
    before,
    after,
    flipMoves,
    readyTickets: [{ id: "ready", orderId: "o9" }],
    cap: 8,
  });
  assert.equal(motion.travels.length, 1, "a viagem do toque vem primeiro");
  assert.deepEqual(motion.exits, [], "sem vaga para saida");
  assert.equal(motion.arrivalSlots, 0);

  const calm = planKdsEventMotion({ before, after, flipMoves: [], readyTickets: null, cap: 8 });
  assert.deepEqual(calm.travels, []);
  assert.deepEqual(calm.exits, ["t:gone1", "t:gone2", "t:ready"], "sem viagem, quem saiu some com saida");
  assert.equal(calm.arrivalSlots, 5);
});

test("folha e componentes: sem animacao de montagem, chegada de linha guardada, FLIP depois da classe", () => {
  const css = read("../kds/kds.css");
  const rule = (selector) => css.match(new RegExp(`^${selector.replace(/[.]/g, "\\.")} \\{[\\s\\S]*?^\\}`, "m"))?.[0] ?? "";
  assert.doesNotMatch(rule(".kds-ticket.zone-now"), /animation:/, "o AGORA nao anima ao montar");
  assert.doesNotMatch(rule(".kds-focus-pass-order"), /animation:/, "o trilho nao anima ao trocar de vista");
  assert.doesNotMatch(css, /kds-focus-rise/);
  assert.match(rule(".kds-focus-row.is-recent"), /animation: kds-row-arrive var\(--ros-duration-context, 360ms\)/);
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [".kds-ticket.zone-now,", ".kds-focus-pass-order,", ".kds-focus-row.is-recent,"]) {
    assert.ok(reduced.includes(selector), `movimento reduzido cobre ${selector}`);
  }
  // Nada rola nem flutua no Foco e no Fluxo.
  assert.doesNotMatch(rule(".kds-focus-rail"), /overflow-x: auto/);
  assert.doesNotMatch(css, /\.mode-kiosk \.kds-focus-zones \{[^}]*overflow-y: auto/);
  assert.match(rule(".kds-board .kds-stage.view-flow .kds-column-scroll"), /overflow: clip;/);
  assert.doesNotMatch(rule(".kds-message"), /position: fixed/);
  assert.doesNotMatch(rule(".kds-fs-hint"), /position: fixed/);

  const card = read("../kds/KdsTicketCard.tsx");
  assert.match(card, /className=\{\[[\s\S]*?\]\s*\.filter\(Boolean\)\s*\.join\(" "\)\}\s*data-kds-flip=\{kdsTicketFlipId\(vm\.id\)\}/);
  assert.match(card, /const lateSeen = new Map</, "o pulso de atraso e por ticket, nao por montagem");
  const focus = read("../kds/KdsFocusView.tsx");
  assert.match(focus, /data-kds-flip=\{kdsOrderFlipId\(order\.orderId\)\}/);
  assert.match(focus, /useKdsMotion\(rootRef/);
  const flow = read("../kds/KdsFlowView.tsx");
  assert.match(flow, /useKdsMotion\(rootRef/);
  assert.doesNotMatch(flow, /kds\.column\.limit/);
  const board = read("../kds/KdsBoard.tsx");
  assert.doesNotMatch(board, /behavior: "smooth"/, "rolagem suave so fora do movimento reduzido");
  assert.match(board, /className="kds-messages" role="alert"/);
});

test("fonte: a chegada e protegida, o Fluxo nunca mostra 0 cartoes, o trilho nao esvazia por casca e o quiosque sem quadro guarda a ajuda", () => {
  // Verificacao 1 (12/09/2026): a chegada caia atras da porta no quiosque de
  // 1280x640; um pedido de 9 itens deixava "Em preparo" em "0 de 2" com uma
  // porta que nao andava; "Marcar pronto" esvaziava o trilho em 1280x640; a
  // ajuda do quiosque sumia quando a leitura falhava.
  const focus = read("../kds/KdsFocusView.tsx");
  assert.match(focus, /arrivalKeep\(queue\.queue, \(vm\) => vm\.id, keep, recentIds\)/, "Foco: a chegada e protegida na FILA");
  assert.match(focus, /arrivalKeep\(railOrders,/, "Foco: e no trilho");
  const flow = read("../kds/KdsFlowView.tsx");
  assert.match(flow, /arrivalKeep\(group\.tickets, ticketId, keep, recentIds\)/, "Fluxo: a chegada e protegida em toda pagina");
  // Protecao que nao cabe nem em zero cede (rajada da demonstracao a 1280x640:
  // a linha protegida e a porta saiam cortadas pela borda, sem aviso), mas por
  // PRIORIDADE (verificacao 2: cair inteira tirava da tela tres linhas na
  // janela de desfazer e o pedido do trilho sendo desfeito).
  assert.match(focus, /fit\.capped\("queue"\)/);
  assert.match(focus, /fit\.capped\("pass"\)/);
  assert.match(flow, /fit\.capped\(name\)/);
  for (const [name, source] of [["Foco", focus], ["Fluxo", flow]]) {
    assert.doesNotMatch(source, /overfull|new Set<string>\(\)\s*:\s*arrivalKeep/, `${name}: a protecao nunca cai inteira`);
    assert.match(
      source,
      /new Set<string>\(pending\.keys\(\)\);\s*if \(busyTicketId\) \w+\.add\(busyTicketId\);\s*if \(selectedTicketId\) \w+\.add\(selectedTicketId\);/,
      `${name}: desfazer e ocupado antes do selecionado (a chegada vem por ultimo, em arrivalKeep)`,
    );
  }
  assert.match(focus, /yieldTo: \["next", "pass"\]/, "a FILA protegida pede altura a A SEGUIR e ao trilho livre");
  assert.match(focus, /held: railHeld/, "o trilho com pedido tocado e o ultimo a ceder");
  assert.match(focus, /compact: true/, "o AGORA aperta em uma linha antes de tirar o desfazer do trilho");
  assert.match(focus, /fit\.compact\("now"\) \? " is-compact"/);
  assert.match(flow, /fill=\{page\.fill === vm\}/, "o cartao que nao cabe inteiro cede a lista em vez de sumir");
  const fit = read("../kds/use-kds-fit.ts");
  assert.match(fit, /limits: \{ \[donor\]: 0 \}/, "quem cede o trilho mede de novo todo o resto");
  assert.match(fit, /zeroOverflowStep\(/, "a ordem de quem cede altura e a funcao pura testada em kds-fit.test.mjs");
  assert.match(fit, /function roomForHoisted\(/, "a fatia com protegido nao desperdica a vaga medida pelo primeiro cartao");
  assert.doesNotMatch(fit, /overfull/);
  assert.match(fit, /function recountWithDoor\(/, "o corte e refeito com a porta real ('+N itens' nao e um botao de 44px)");
  const css = read("../kds/kds.css");
  assert.match(css, /\.kds-ticket-print:empty \{\s*display: none;/, "impressao sem permissao nao custa um vao do cartao");
  const shortest = css.slice(css.indexOf("@container kds-now (max-height: 180px)"));
  assert.doesNotMatch(shortest.slice(0, shortest.indexOf("\n}")), /kds-ticket-items/, "a lista (e o '+N itens') nunca some do AGORA");
  const compact = css.slice(css.indexOf("AGORA EM UMA LINHA"), css.indexOf("/* Estado em palavra"));
  // Verificacao 3: a faixa de desfazer inteira na coluna da acao partia o
  // codigo em duas linhas. A linha de cima quebra inteira (a acao desce), o
  // codigo e a mesa nunca quebram, e o desfazer apertado e o botao com a
  // contagem, como na linha da FILA.
  assert.match(compact, /\.kds-focus-zone\.is-now\.is-compact \.kds-ticket\.zone-now \{\s*display: flex;\s*flex-flow: row wrap;/);
  // Verificacao 4: so com "Balcao" na bancada; "Entrega - Cliente iFood" corria
  // por baixo do relogio. O codigo nunca quebra (em todo cartao); o rotulo do
  // AGORA quebra entre palavras em vez de reticencias; nenhuma trilha da cabeca
  // fica menor que o proprio texto; no apertado o relogio desce inteiro.
  assert.match(css, /^\.kds-ticket-code \{[^}]*flex: none;[^}]*white-space: nowrap;/m, "o codigo nunca parte em duas linhas");
  assert.match(css, /\.kds-ticket\.zone-now \.kds-ticket-table \{\s*overflow: visible;\s*text-overflow: clip;\s*white-space: normal;\s*overflow-wrap: break-word;/, "o rotulo do AGORA quebra entre palavras, sem reticencias");
  assert.match(css, /\.kds-ticket\.zone-now \.kds-ticket-idline \{\s*min-width: auto;/, "quem nunca fica menor que o proprio texto");
  assert.doesNotMatch(compact, /kds-ticket-table[^{]*\{[^}]*white-space: nowrap/, "o apertado nao volta a prender o rotulo numa linha");
  assert.match(compact, /\.kds-focus-zone\.is-now\.is-compact \.kds-ticket\.zone-now > \.kds-ticket-head \{[^}]*display: flex;\s*flex-wrap: wrap;/, "no apertado o relogio desce inteiro quando nao cabe ao lado");
  const lowNow = css.slice(css.indexOf("@container kds-now (max-height: 340px)"), css.indexOf("@container kds-now (max-height: 180px)"));
  assert.match(lowNow, /grid-template-columns: auto minmax\(min-content, 1fr\) auto;/, "a origem tem piso do proprio texto");
  assert.doesNotMatch(lowNow, /kds-ticket-(?:head|meta|idline)[^{]*\{[^}]*min(?:max\(0|-width: 0)/, "nenhuma trilha da cabeca baixa aceita ficar menor que o texto");
  assert.doesNotMatch(compact, /:last-child/, "a acao e escolhida pela classe, nao pela posicao");
  let hiding = compact.indexOf("display: none");
  assert.ok(hiding > 0);
  while (hiding > 0) {
    assert.doesNotMatch(compact.slice(compact.lastIndexOf("}", hiding) + 1, hiding), /kds-ticket-items|kds-ticket-action|kds-timer|is-allergy|kds-ticket-undo-button/, "em uma linha: a lista, a acao, o relogio, a alergia e o botao de desfazer ficam");
    hiding = compact.indexOf("display: none", hiding + 1);
  }
  // Verificacao 3: com 7 pedidos no passe a coluna implicita tomava o
  // min-content do trilho e o quadro ia a 1912px numa tela de 1320.
  const rule = (selector) => css.match(new RegExp(`^${selector.replace(/[.]/g, "\\.")} \\{[\\s\\S]*?^\\}`, "m"))?.[0] ?? "";
  assert.match(rule(".kds-focus"), /grid-template-columns: minmax\(0, 1fr\);/, "o Foco tem trilha de piso zero");
  assert.match(rule(".kds-focus-pass"), /grid-template-columns: minmax\(0, 1fr\);[\s\S]*min-width: 0;/, "o passe nao cresce com os cartoes");
  assert.match(rule(".kds-focus-rail"), /min-width: 0;/, "o trilho corta e anuncia");
  // Verificacao 3: no Fluxo o cartao que enche a coluna cortava o proprio
  // botao de desfazer; o desfazer dele tem a altura do botao de avanco.
  assert.match(css, /\.kds-stage\.view-flow \.kds-ticket\.is-fit-fill \.kds-ticket-undo-text,\s*\.kds-stage\.view-flow \.kds-ticket\.is-fit-fill \.kds-ticket-undo-bar \{\s*display: none;/);
  assert.doesNotMatch(css, /is-fit-fill[^{]*kds-ticket-undo-button[^{]*\{\s*display: none/, "o botao de desfazer nunca some");
  // Verificacao 4: uma chegada iniciada ao lado de um cartao na janela de
  // desfazer virava um toco com o botao cortado pela propria borda. A casca do
  // cartao que enche a coluna e a do AGORA apertado (quem e a acao numa linha,
  // a lista embaixo) e, quando nem ela cabe, a coluna limita a protecao.
  assert.match(css, /\.kds-column-scroll > \.kds-ticket\.is-fit-fill \{\s*flex: 0 1 auto;\s*flex-flow: row wrap;/);
  assert.match(css, /\.kds-ticket\.is-fit-fill > \.kds-ticket-head \{\s*flex: 1 1 0%;\s*min-width: min-content;\s*order: -2;/);
  assert.match(css, /\.kds-ticket\.is-fit-fill > \.kds-ticket-blocked \{\s*flex: 0 0 auto;\s*order: -1;/);
  assert.match(css, /\.kds-ticket\.is-fit-fill > \.kds-ticket-items \{\s*order: 1;/, "so a lista, por ultimo, e cortada pela borda");
  for (const hidden of css.matchAll(/([^{}]*is-fit-fill[^{}]*)\{\s*display: none;/g)) {
    assert.doesNotMatch(hidden[1], /kds-ticket-(?:items|action|undo-button|head|band)\b|kds-timer/, "o cartao que enche a coluna nunca esconde lista, acao, desfazer, cabeca ou alerta");
  }
  // Verificacao 4 (v3b, Fluxo 1366x768): a copia que sai entra como ultimo
  // filho do palco; com ":last-child" a reserva do botao da Sinapse sumia por
  // 200ms, o encaixe media Prontos sem ela e a porta ficava por baixo do botao.
  assert.match(css, /\.kds-stage\.view-flow \.kds-column:last-of-type \.kds-column-scroll \{\s*padding-bottom: var\(--kds-fab-reserve\);/);
  assert.doesNotMatch(css, /\.kds-column:last-child/, "a reserva nao depende de a copia que sai estar no palco");
  const flowSource = read("../kds/KdsFlowView.tsx");
  assert.match(flowSource, /after: name,\s*host: name,/, "a lista do cartao que enche a coluna responde a propria coluna");
  assert.match(fit, /step\.kind === "cap-host"/, "a coluna limita a protecao quando nem a casca cabe");
  const board = read("../kds/KdsBoard.tsx");
  // Verificacao 3: o Espaco marcou pronto um ticket atras da porta.
  assert.match(board, /if \(board && !ticketOnScreen\(board, vm\.id\)\) \{\s*focusTicket\(vm\.id\);\s*return;\s*\}/, "o Espaco nao age sobre o que nao esta inteiro na tela");
  assert.match(board, /selectionSkip\.current = \{ id: next\.id, steps: 0 \};/, "o 'n' pula o que nao cabe");
  assert.equal((board.match(/onSettled=\{reconcileSelection\}/g) ?? []).length, 2, "Foco e Fluxo conferem a selecao depois do encaixe");
  assert.match(focus, /data-kds-pass-tickets=/, "o pedido do trilho responde pelos seus tickets");
  assert.match(focus, /selected \? "is-selected" : ""/, "e leva a marca da selecao");
  const motion = read("../kds/use-kds-motion.ts");
  assert.match(motion, /GHOST_STRIPPED = \[[^\]]*"data-kds-pass-tickets"/, "a copia que sai nao responde pelo pedido");
  assert.match(board, /kioskAside && !isRemoteDataRenderable\(boundaryState\)/, "sem quadro, a ajuda e a dica ficam acima do painel");
  assert.match(motion, /GHOST_STRIPPED = \[[^\]]*"data-kds-ticket-id"/, "a copia que sai nao responde por id de ticket");
});
