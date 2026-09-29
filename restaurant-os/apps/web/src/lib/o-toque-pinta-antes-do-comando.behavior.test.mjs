import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  RUN_C,
  dispatchSnapshot,
  dispatched,
  json,
  loadCentral,
  server,
  text,
} from "./testing/central-dispatch-harness.mjs";

/*
 * O TOQUE PINTA ANTES DO COMANDO (V3-PER01, V2-P04 — 29/09/2026).
 *
 * A medicao final (bench-final/depois, cenario `comandos`) deu feedback p95
 * acima de 100 ms em quatro toques. O Event Timing mostrou o porque: o
 * tratador do toque leva menos de 5 ms, e o quadro espera o re-render da
 * Central INTEIRA que o comando dispara — o `isPending` do `useMutation`, ou o
 * estado da pagina que abre o planejador.
 *
 * A regra provada aqui: o elemento tocado mostra o proprio estado ocupado
 * (rotulo, `aria-busy`, desabilitado contra toque duplo) no MESMO render do
 * toque, e o comando sai DEPOIS, fora do tratador (`afterPaint`,
 * ui/press-ember.ts) — o mesmo comando: mesma rota, mesmo corpo, uma chave.
 * Para ver as duas metades separadas, o teste segura as tarefas do
 * `MessageChannel` e so as solta depois de conferir a tela.
 *
 * A Central e a de verdade, com o `api.ts` real e o `fetch` dublado
 * (`central-dispatch-harness.mjs`): o que viaja fica gravado.
 */

const { React, mount } = await loadCentral();

/**
 * Segura as tarefas de `MessageChannel` ate `release()`. O agendador do React
 * no Node usa `setImmediate`, entao o que fica retido e so o que a tela adiou
 * de proposito.
 */
function holdTasks(t, view) {
  const RealChannel = globalThis.MessageChannel;
  const messages = [];
  let closed = 0;
  globalThis.MessageChannel = class HeldChannel {
    constructor() {
      const port1 = {
        onmessage: null,
        close() {
          closed += 1;
        },
      };
      this.port1 = port1;
      this.port2 = {
        close() {
          closed += 1;
        },
        postMessage: () =>
          messages.push(() => port1.onmessage?.({ data: null })),
      };
    }
  };
  const restore = () => {
    globalThis.MessageChannel = RealChannel;
  };
  t.after(restore);
  return {
    pending: () => messages.length,
    closed: () => closed,
    async release() {
      await React.act(async () => {
        // Uma tarefa pode postar a proxima: solta ate a fila esvaziar.
        while (messages.length > 0) {
          for (const run of messages.splice(0)) run();
        }
      });
      restore();
      await view.flush();
    },
  };
}

const planner = (view) => view.$(".rd-route-planner");
const confirmButton = (view) =>
  planner(view)?.querySelector("footer .is-primary");

async function openPlanner(view, id) {
  await view.click(view.$(`[data-delivery-id="${id}"] .rd-btn-act`));
  await view.until(
    () => planner(view)?.querySelector("footer .is-primary:not([disabled])"),
    "o planejador com a rota pronta",
  );
}

const requestsTo = (view, method, path) =>
  view.requests.filter(
    (request) => request.method === method && request.path === path,
  );

test("confirmar: 'Despachando…' e o botao travado ja no render do toque; o despacho sai na tarefa seguinte, um so, com o corpo de sempre", async (t) => {
  const releases = [];
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: server(
      () =>
        new Promise((resolve) => {
          releases.push(() => resolve(dispatched("s6")));
        }),
    ),
    permissions: PERMISSIONS,
  });
  t.after(() => releases.splice(0).forEach((release) => release()));
  await openPlanner(view, "s6");
  const tasks = holdTasks(t, view);

  await React.act(async () => confirmButton(view).click());
  const confirm = confirmButton(view);
  assert.equal(
    confirm.disabled,
    true,
    "o toque trava o botao no proprio render",
  );
  assert.match(text(confirm), /Despachando/);
  assert.equal(planner(view).getAttribute("aria-busy"), "true");
  assert.equal(
    view.dispatches().length,
    0,
    "nada saiu antes da tela mostrar o toque",
  );
  const waiting = tasks.pending();
  assert.ok(waiting > 0, "o comando espera o quadro");

  // Toque duplo no mesmo quadro: o botao ja esta travado.
  await React.act(async () => confirm.click());
  assert.equal(
    tasks.pending(),
    waiting,
    "o segundo toque nao agenda outro envio",
  );

  await tasks.release();
  assert.equal(
    tasks.closed(),
    waiting * 2,
    "as duas portas saem depois do envio",
  );
  const sent = view.dispatches();
  assert.equal(sent.length, 1, "um toque, um envio");
  assert.equal(sent[0].path, "/delivery/s6/dispatch");
  assert.equal(sent[0].rawBody, '{"routeIndex":0}', "o corpo de sempre");
  assert.ok(sent[0].key, "o envio leva a chave de idempotencia");
  // Em voo, o estado do servidor segura o botao do mesmo jeito.
  assert.equal(confirmButton(view).disabled, true);
  assert.match(text(confirmButton(view)), /Despachando/);

  await React.act(async () =>
    releases.splice(0).forEach((release) => release()),
  );
  await view.until(() => !planner(view), "o planejador fechar no sucesso");
  assert.equal(view.dispatches().length, 1);
});

test("confirmar com falha: o ocupado local some quando a mutacao falha, e o toast e o de sempre", async (t) => {
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: server(() =>
      json({ statusCode: 500, code: "INTERNAL", message: "falhou" }, 500),
    ),
    permissions: PERMISSIONS,
  });
  await openPlanner(view, "s6");
  const tasks = holdTasks(t, view);
  await React.act(async () => confirmButton(view).click());
  assert.equal(confirmButton(view).disabled, true);
  assert.equal(view.dispatches().length, 0);

  await tasks.release();
  await view.until(() => view.toasts.length > 0, "o toast da falha");
  await view.until(
    () => confirmButton(view) && !confirmButton(view).disabled,
    "o botao volta a valer",
  );
  assert.equal(view.dispatches().length, 1);
  assert.equal(text(confirmButton(view)), "Confirmar saída nesta rota");
  assert.notEqual(planner(view).getAttribute("aria-busy"), "true");
  assert.ok(planner(view), "o planejador continua aberto para outra tentativa");
});

test("abrir o planejador: a linha fica ocupada no render do toque; o painel monta na tarefa seguinte e o foco volta ao botao tocado", async (t) => {
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: server(() => dispatched("s6")),
    permissions: PERMISSIONS,
  });
  const trigger = view.$('[data-delivery-id="s6"] .rd-btn-act');
  trigger.focus();
  const tasks = holdTasks(t, view);

  await React.act(async () => trigger.click());
  assert.equal(
    trigger.getAttribute("aria-busy"),
    "true",
    "o botao tocado fica ocupado no proprio render",
  );
  // `aria-busy`, nao `disabled`: desabilitar o botao com foco recalcula a
  // pagina dentro do toque (ver o comentario de `ActiveRow`).
  assert.equal(trigger.disabled, false);
  assert.equal(
    planner(view),
    null,
    "o painel (e o re-render da pagina) vem depois",
  );
  assert.equal(
    view.requests.filter((request) => /route-options$/.test(request.path))
      .length,
    0,
  );
  // Toque duplo antes da tarefa: nada de segundo pedido.
  const waiting = tasks.pending();
  assert.ok(waiting > 0, "a abertura espera o quadro");
  await React.act(async () => trigger.click());
  assert.equal(
    tasks.pending(),
    waiting,
    "o toque duplo nao agenda outra abertura",
  );
  // Ate a tarefa rodar o foco pode sair do botao; o gatilho do planejador
  // nao pode depender de onde o foco esta quando ela roda.
  trigger.blur();

  await tasks.release();
  assert.ok(planner(view), "o planejador abriu");
  assert.equal(view.$(".rd-page").dataset.planning, "true");
  assert.equal(
    trigger.getAttribute("aria-busy"),
    null,
    "a linha solta o ocupado junto com o painel",
  );
  assert.ok(
    view.document.activeElement === planner(view),
    "o foco foi para o planejador",
  );

  await React.act(async () =>
    planner(view).dispatchEvent(
      new view.window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
      }),
    ),
  );
  await view.flush();
  assert.equal(planner(view), null);
  assert.ok(
    view.document.activeElement === trigger,
    "o foco voltou ao botao tocado",
  );
  assert.equal(view.dispatches().length, 0, "abrir nao despacha");
});

test("recolher: 'Recolhendo…' e aria-busy no render do toque; o POST sai na tarefa seguinte, um so, com o corpo e a chave do gesto", async (t) => {
  const collectPath = `/delivery/runs/${RUN_C}/collect`;
  let release;
  const view = await mount(t, {
    snapshot: dispatchSnapshot(),
    route: (request) =>
      request.method === "POST" && request.path === collectPath
        ? new Promise((resolve) => {
            release = () =>
              resolve(
                json(
                  {
                    ok: true,
                    receiptId: "rcpt-toque",
                    runId: RUN_C,
                    collectedAt: new Date().toISOString(),
                    returnedAt: new Date().toISOString(),
                    settlement: "SETTLED",
                    settlementPendingReason: null,
                    cashCollectedCents: 0,
                    changeFundReturnedCents: 0,
                    differenceCents: 0,
                    closed: true,
                    stops: [],
                  },
                  201,
                ),
              );
          })
        : null,
    permissions: PERMISSIONS,
  });
  t.after(() => release?.());
  await view.click(view.$('.rd-tab[data-tone="collect"]'));
  const card = () => view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  const cta = () => card()?.querySelector(".rd-collect-cta");
  await view.until(() => cta() && !cta().disabled, "o botao de recolher");
  assert.equal(text(cta()), "Recolher · sem dinheiro em espécie");
  const tasks = holdTasks(t, view);

  await React.act(async () => cta().click());
  assert.equal(
    cta().getAttribute("aria-busy"),
    "true",
    "o toque acende o ocupado",
  );
  assert.equal(text(cta()), "Recolhendo…");
  // `disabled` so chega com o "collecting" da pagina, fora do toque.
  assert.equal(cta().disabled, false);
  assert.equal(
    requestsTo(view, "POST", collectPath).length,
    0,
    "nada saiu antes da tela",
  );

  const waiting = tasks.pending();
  assert.ok(waiting > 0, "o recolhimento espera a tarefa seguinte");
  await React.act(async () => cta().click());
  assert.equal(
    tasks.pending(),
    waiting,
    "o toque duplo nao agenda outro envio",
  );

  await tasks.release();
  const sent = requestsTo(view, "POST", collectPath);
  assert.equal(sent.length, 1, "um toque, um POST");
  assert.deepEqual(sent[0].body, {
    summaryVersion: "sv-cccccccc",
    expectedCashCents: 0,
  });
  assert.match(sent[0].key, /^delivery\.run\.collect\./, "a chave do gesto");
  assert.equal(
    card().dataset.collect,
    "collecting",
    "em voo, o estado da pagina assume",
  );
  assert.equal(cta().getAttribute("aria-busy"), "true");
  assert.equal(cta().disabled, true, "em voo, o botao desabilitado de sempre");
  assert.equal(text(cta()), "Recolhendo…");

  await React.act(async () => release());
  await view.until(
    () => card()?.querySelector(".rd-collect-done") || !card(),
    "o recolhimento concluir",
  );
  assert.equal(requestsTo(view, "POST", collectPath).length, 1);
});
