import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  PRESENCE_REQUIRED,
  RUN_ACTIVE,
  carlaVoltando,
  dispatchSnapshot as snapshot,
  dispatched,
  json,
  loadCentral,
  server,
  text,
} from "./testing/central-dispatch-harness.mjs";

/*
 * A CONFIRMACAO DE PRESENCA NO DESPACHO (Entregas V3, 5.6, V2-C07).
 *
 * Desde o 5.1 o servidor recusa a nova saida de quem ainda nao voltou:
 * 409 `DELIVERY_COURIER_PRESENCE_REQUIRED` quando a corrida anterior esta
 * VOLTANDO (exige `courierPresent: true`) e 409 `DELIVERY_COURIER_RUN_ACTIVE`
 * quando ela ainda tem parada na rua. Sem esta tela, o operador nao despachava
 * mais quem estava voltando ate alguem fazer o Recolher.
 *
 * O `RoutesDeliveries.tsx` real, com o planejador de verdade, i18n pt-BR real
 * e o `api.ts` REAL: o duble e o `fetch`, e cada envio fica gravado com o
 * corpo e o `Idempotency-Key` (`central-dispatch-harness.mjs`). O que se
 * prova:
 *
 *  - a recusa vira a pergunta NO CONTROLE de despachar (o rodape do
 *    planejador), sem modal sobre o mapa, e a copia diz que nenhum dinheiro e
 *    recebido;
 *  - confirmar e UM envio novo, com `courierPresent: true` e chave NOVA — o
 *    kernel fecha a impressao digital sobre o corpo, e a mesma chave com o
 *    corpo mudado seria `CONFLICT_FINGERPRINT`;
 *  - "Agora nao" nao manda nada; duplo clique manda um envio so;
 *  - "ainda na rua" e recusa sem atalho, com o numero de paradas abertas;
 *  - o foco vai para a pergunta e volta ao "Despachar".
 */

const { React, mount } = await loadCentral();

const planner = (view) => view.$(".rd-route-planner");
/*
 * Compara NOS por identidade e so reporta booleanos: um `assert.equal` entre
 * elementos do jsdom que falhe manda o relator serializar a arvore inteira,
 * e o teste pendura em vez de reprovar.
 */
function focusIs(view, element, message) {
  assert.ok(element, `${message}: o alvo nao esta na tela`);
  assert.ok(view.document.activeElement === element, message);
}
const presence = (view) => view.$(".rd-route-planner footer.rd-presence");
const buttonNamed = (root, name) =>
  [...(root?.querySelectorAll("button") ?? [])].find(
    (button) => text(button) === name,
  );

/** Abre o planejador da entrega e toca "Despachar" (o rodape de sempre). */
async function dispatchFromPlanner(view, id) {
  await view.click(view.$(`[data-delivery-id="${id}"] .rd-btn-act`));
  await view.until(
    () => planner(view)?.querySelector("footer .is-primary:not([disabled])"),
    "o planejador com a rota pronta",
  );
  await view.click(planner(view).querySelector("footer .is-primary"));
  // O 409 chega; o chunk da recusa e a parte do catalogo chegam por import().
  await view.until(() => presence(view), "a recusa no rodape do planejador");
}

test("409 PRESENCE_REQUIRED: a pergunta aparece NO controle de despachar, sem modal, dizendo que nenhum dinheiro e recebido", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  await dispatchFromPlanner(view, "s5");

  const [first] = view.dispatches();
  assert.equal(first.path, "/delivery/s5/dispatch");
  assert.deepEqual(
    first.body,
    { routeIndex: 0 },
    "o despacho de sempre nao declara presenca",
  );
  assert.equal(first.rawBody, '{"routeIndex":0}');

  const box = presence(view);
  assert.equal(box.dataset.refusal, "presence");
  // O mesmo controle: o rodape do planejador virou a pergunta.
  assert.ok(box.parentElement === planner(view), "o rodape E o planejador");
  assert.equal(planner(view).querySelectorAll("footer").length, 1);
  assert.ok(
    !buttonNamed(planner(view), "Confirmar saída nesta rota"),
    "o 'Despachar' de sempre saiu do lugar",
  );
  // Inline, nao modal: nada cobre o mapa, e o mapa continua na tela.
  assert.ok(!view.$('[aria-modal="true"]'), "nenhum modal");
  assert.ok(
    !view.$('[role="dialog"], [role="alertdialog"]'),
    "nenhum dialogo sobre o mapa",
  );
  assert.ok(view.$(".map-test-surface"), "o mapa continua na tela");

  const question = box.querySelector(`#${CSS.escape(box.getAttribute("aria-labelledby"))}`);
  assert.equal(text(question), "Carla já voltou para a loja?");
  const note = box.querySelector(`#${CSS.escape(box.getAttribute("aria-describedby"))}`);
  assert.match(text(note), /só que a pessoa está aqui na loja/);
  assert.match(text(note), /nenhum dinheiro é recebido/);
  assert.match(text(note), /O acerto da corrida anterior continua no Recolher\./);
  assert.ok(buttonNamed(box, "Confirmar presença e despachar"));
  assert.ok(buttonNamed(box, "Agora não"));
  // A recusa virou pergunta; o toast generico nao disputa com ela.
  assert.deepEqual(view.toasts, []);
});

test("confirmar manda UM envio novo: o mesmo despacho com courierPresent e chave NOVA; o planejador fecha", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  await dispatchFromPlanner(view, "s5");
  const [refused] = view.dispatches();

  await view.click(buttonNamed(presence(view), "Confirmar presença e despachar"));
  await view.until(() => !planner(view), "o planejador fechar");

  const dispatches = view.dispatches();
  assert.equal(dispatches.length, 2, "um envio recusado e um confirmado");
  const [, confirmed] = dispatches;
  assert.equal(confirmed.path, refused.path, "a mesma entrega");
  assert.deepEqual(confirmed.body, { routeIndex: 0, courierPresent: true });
  assert.ok(refused.key && confirmed.key, "os dois levam Idempotency-Key");
  assert.notEqual(
    confirmed.key,
    refused.key,
    "corpo mudado com a mesma chave seria CONFLICT_FINGERPRINT no kernel",
  );
  assert.deepEqual(view.toasts, []);
});

test("'Agora nao' nao manda nada, devolve o rodape e o foco ao 'Despachar'; Escape desiste da pergunta, nao do planejador", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: carlaVoltando,
    permissions: PERMISSIONS,
  });
  await dispatchFromPlanner(view, "s5");
  const box = presence(view);
  // A11y: o foco vem para a pergunta, um grupo com nome e descricao.
  assert.equal(box.getAttribute("role"), "group");
  focusIs(view, box, "o foco foi para a pergunta");

  await view.click(buttonNamed(box, "Agora não"));
  await view.flush();
  assert.ok(!presence(view), "a pergunta saiu");
  const dispatch = buttonNamed(planner(view), "Confirmar saída nesta rota");
  assert.ok(dispatch, "o rodape de sempre voltou");
  focusIs(view, dispatch, "o foco voltou ao controle de onde a pergunta saiu");
  assert.equal(view.dispatches().length, 1, "'Agora nao' nao envia nada");

  // Escape com a pergunta aberta: fecha a PERGUNTA, o planejador fica.
  await view.click(dispatch);
  await view.until(() => presence(view), "a pergunta de novo");
  assert.equal(view.dispatches().length, 2, "tocar 'Despachar' e outro envio");
  focusIs(view, presence(view), "o foco foi para a pergunta de novo");
  await view.key(presence(view), "Escape");
  assert.ok(!presence(view), "Escape fechou a pergunta");
  assert.ok(planner(view), "Escape nao fechou o planejador");
  focusIs(
    view,
    buttonNamed(planner(view), "Confirmar saída nesta rota"),
    "Escape devolve o foco ao 'Despachar'",
  );
  assert.equal(view.dispatches().length, 2, "Escape nao envia nada");
  assert.ok(
    view.dispatches().every((request) => request.body.courierPresent !== true),
    "ninguem declarou presenca sem tocar em 'Confirmar'",
  );
});

test("duplo clique em confirmar manda um envio so", async (t) => {
  // Cada envio confirmado fica em voo ate o teste soltar; um envio a mais
  // (a regressao) tambem e solto no fim, para o teste falhar e nao pendurar.
  const releases = [];
  const releaseAll = () => releases.splice(0).forEach((release) => release());
  const view = await mount(t, {
    snapshot: snapshot(),
    route: server((request) =>
      request.body.courierPresent === true
        ? new Promise((resolve) => {
            releases.push(() => resolve(dispatched("s5")));
          })
        : json(PRESENCE_REQUIRED, 409),
    ),
    permissions: PERMISSIONS,
  });
  t.after(releaseAll);
  await dispatchFromPlanner(view, "s5");
  const confirm = buttonNamed(presence(view), "Confirmar presença e despachar");
  // Dois cliques no MESMO quadro, antes de qualquer render.
  await React.act(async () => {
    confirm.click();
    confirm.click();
  });
  await view.flush();
  // E um terceiro com o envio em voo.
  await React.act(async () => confirm.click());
  await view.flush();
  assert.equal(
    view.dispatches().filter((request) => request.body.courierPresent === true)
      .length,
    1,
    "um gesto, um envio",
  );
  assert.ok(presence(view).getAttribute("aria-busy") === "true");
  assert.equal(confirm.disabled, true, "em voo, o botao fica desligado");
  assert.match(text(confirm), /Despachando/);
  await React.act(async () => releaseAll());
  await view.until(() => !planner(view), "o planejador fechar");
  assert.equal(view.dispatches().length, 2);
});

test("409 RUN_ACTIVE: recusa legivel com o numero de paradas abertas, SEM botao de confirmar, e nada e reenviado", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: server(() => json(RUN_ACTIVE, 409)),
    permissions: PERMISSIONS,
  });
  await dispatchFromPlanner(view, "s6");
  const box = presence(view);
  assert.equal(box.dataset.refusal, "run-active");
  const status = box.querySelector('[role="status"]');
  assert.ok(status, "a recusa nomeada e anunciada (status)");
  assert.equal(
    text(status),
    "Bruno ainda está na rua com 2 paradas abertas. Conclua ou cancele essas paradas antes de despachar de novo.",
  );
  focusIs(view, box, "o foco foi para a recusa");
  assert.equal(
    [...box.querySelectorAll("button")].map((button) => text(button)).join("|"),
    "Entendi",
    "nenhum atalho: so dispensar a recusa",
  );
  assert.ok(!box.querySelector(".is-primary"), "nenhum botao primario");
  assert.equal(
    [...view.document.querySelectorAll("button")].filter((button) =>
      /Confirmar presença/.test(text(button)),
    ).length,
    0,
  );
  assert.deepEqual(view.toasts, []);

  await view.click(buttonNamed(box, "Entendi"));
  assert.ok(!presence(view), "'Entendi' fechou a recusa");
  focusIs(
    view,
    buttonNamed(planner(view), "Confirmar saída nesta rota"),
    "o foco voltou ao 'Despachar'",
  );
  assert.equal(view.dispatches().length, 1, "a recusa nao reenvia nada");
});

test("a confirmacao que corre com outra saida e volta 'ainda na rua' troca a pergunta pela recusa, e o foco segue nela", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: server((request) =>
      request.body.courierPresent === true
        ? json(RUN_ACTIVE, 409)
        : json(PRESENCE_REQUIRED, 409),
    ),
    permissions: PERMISSIONS,
  });
  await dispatchFromPlanner(view, "s5");
  await view.click(buttonNamed(presence(view), "Confirmar presença e despachar"));
  await view.until(
    () => presence(view)?.dataset.refusal === "run-active",
    "a recusa 'ainda na rua'",
  );
  assert.match(text(presence(view)), /Carla ainda está na rua com 2 paradas abertas/);
  focusIs(view, presence(view), "o foco segue na recusa");
  assert.equal(view.dispatches().length, 2);
  assert.ok(planner(view), "o planejador continua aberto");
});

test("outra recusa do despacho continua no toast de sempre, sem pergunta", async (t) => {
  const view = await mount(t, {
    snapshot: snapshot(),
    route: server(() =>
      json(
        {
          statusCode: 409,
          code: "DELIVERY_SCHEDULED_NOT_DUE",
          message:
            "Pedido agendado: ainda nao e hora de sair. A saida so e liberada a partir do inicio da janela de preparo combinada para este pedido.",
        },
        409,
      ),
    ),
    permissions: PERMISSIONS,
  });
  await view.click(view.$('[data-delivery-id="s5"] .rd-btn-act'));
  await view.until(
    () => planner(view)?.querySelector("footer .is-primary:not([disabled])"),
    "o planejador com a rota pronta",
  );
  await view.click(planner(view).querySelector("footer .is-primary"));
  await view.until(() => view.toasts.length > 0, "o toast");
  assert.ok(!presence(view), "nenhuma pergunta para outra recusa");
  assert.match(view.toasts[0], /Pedido agendado/);
});
