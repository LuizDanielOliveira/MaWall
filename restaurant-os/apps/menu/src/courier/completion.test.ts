import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import {
  CourierRunError,
  parseRunView,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import { captureCompletion, completionCompatibility } from "./completion.ts";
import { initialState, reduce } from "./state.ts";
import fixture from "./fixtures/run.json" with { type: "json" };

/*
 * A CONCLUSAO NA PORTA (Portal v2): a porta e uma tela empurrada, em passos.
 *
 *   codigo ... `form[data-code]` + "Conferir codigo" (`code-go`): o POST /code
 *              sai SOZINHO, num gesto proprio, e so com o codigo;
 *   pagamento  "pay-ok" confere o rascunho (`payChoice`/`declarationRequest`)
 *              e marca `doorPaid` — local, nada sai;
 *   entrega .. "Entreguei" (`deliver`) e o unico gesto que manda o POST
 *              /delivered, com o pagamento do rascunho e a base congelada no
 *              instante em que o dedo encostou (`pointerdown`).
 *
 * O fluxo V4 acoplado (um gesto que conferia o codigo E concluia) nao existe
 * mais; cada garantia dele vive aqui no passo equivalente.
 */

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const STOP = "del-1042";
const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const CODE = [1, 4, 7, 2, 5, 8].join("");
const codeField = 'input[data-action="code"]';
const DOOR = `[data-action="door"][data-id="${STOP}"]`;
const CODE_GO = `[data-action="code-go"][data-id="${STOP}"]`;
const PAY_OK = `[data-action="pay-ok"][data-id="${STOP}"]`;
const DELIVER = `[data-action="deliver"][data-id="${STOP}"]`;
const CHANGED = "O valor mudou — confira.";
const STALE =
  "Esta entrega mudou (outra tentativa ou corrida). A tela foi atualizada.";

function view(): CourierRunView {
  const base = parseRunView(structuredClone(fixture));
  return {
    ...base,
    sync: { revision: 10, channel: null },
    doorV2: true,
    run: {
      ...base.run,
      id: RUN,
      dispatchedAt: base.serverNow,
      stops: base.run.stops.map((stop) => ({
        ...stop,
        attempt: { runId: RUN, no: 1 },
        ...(stop.deliveryId === STOP
          ? {
              // Ja na porta: o botao preso da rota e "Concluir entrega".
              arrivedAt: base.serverNow,
              requiresCode: true,
              payment: {
                method: "CASH_ON_DELIVERY",
                changeForCents: 10000,
                totalCents: 7000,
                declared: null,
                needsDeclaration: false,
                state: "DUE",
                basis: {
                  state: "DUE",
                  dueCents: 7000,
                  declarationRevision: null,
                },
                allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE"],
                declaration: null,
              },
            }
          : {}),
      })),
    },
  };
}

function changed(
  from: CourierRunView,
  patch: Partial<CourierStop>,
  revision = 11,
): CourierRunView {
  return {
    ...from,
    sync: from.sync ? { ...from.sync, revision } : null,
    run: {
      ...from.run,
      stops: from.run.stops.map((stop) =>
        stop.deliveryId === STOP ? { ...stop, ...patch } : stop,
      ),
    },
  };
}
const verified = (from: CourierRunView) =>
  changed(from, { requiresCode: false });
const delivered = (from: CourierRunView) =>
  changed(
    from,
    {
      requiresCode: false,
      canDeliver: false,
      canArrive: false,
      status: "DELIVERED",
      courierReportedDeliveredAt: from.serverNow,
    },
    12,
  );
/** A parada ja paga e sem codigo: a porta tem um passo so, a entrega. */
function prepaid(from: CourierRunView): CourierRunView {
  const stop = from.run.stops.find((entry) => entry.deliveryId === STOP)!;
  return changed(from, {
    requiresCode: false,
    payment: {
      ...stop.payment!,
      state: "PAID",
      method: "PREPAID",
      basis: { state: "PAID", dueCents: 0, declarationRevision: null },
    },
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Api = NonNullable<CourierAppDeps["api"]>;
type Call = { kind: "code" | "deliver"; key: string; json: string | null };
async function mount(base = view(), overrides: Partial<Api> = {}) {
  const dom = new JSDOM("<main id='root'></main>", {
    url: "https://portal.example/pedir/e/test-completion-session",
    pretendToBeVisual: true,
  });
  const win = dom.window;
  const root = win.document.getElementById("root") as HTMLElement;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const install = (name: string, value: unknown) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  };
  for (const name of [
    "window",
    "document",
    "navigator",
    "location",
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLImageElement",
  ])
    install(name, win[name]);
  install("setInterval", () => 0);
  install("clearInterval", () => undefined);
  win.scrollTo = () => undefined;
  let latest = base;
  const calls: Call[] = [];
  const app = mountCourierApp(root, "test-completion-session", {
    api: {
      fetchRun: async () => latest,
      reportArrived: async () => latest,
      reportReturn: async () => latest,
      sendPosition: async () => null,
      ...overrides,
      verifyDeliveryCode: async (...args) => {
        calls.push({
          kind: "code",
          key: args[3]?.idempotencyKey ?? "",
          json: args[3]?.body ?? null,
        });
        return overrides.verifyDeliveryCode
          ? overrides.verifyDeliveryCode(...args)
          : verified(latest);
      },
      reportDelivered: async (...args) => {
        calls.push({
          kind: "deliver",
          key: args[3]?.idempotencyKey ?? "",
          json: args[3]?.body ?? null,
        });
        return overrides.reportDelivered
          ? overrides.reportDelivered(...args)
          : delivered(latest);
      },
    },
    store: null,
    geolocation: null,
    now: () => 1000,
    timeZone: "America/Sao_Paulo",
  });
  await tick();
  const click = (selector: string) => {
    const node = root.querySelector<HTMLElement>(selector);
    assert.ok(node, `missing ${selector}`);
    node.click();
  };
  return {
    app,
    root,
    win,
    calls,
    set(next: CourierRunView) {
      latest = next;
    },
    click,
    kinds: () => calls.map((call) => call.kind),
    stop: () =>
      app.state().view?.run.stops.find((entry) => entry.deliveryId === STOP),
    /** A rota → "Concluir entrega" → a porta empurrada. */
    openDoor() {
      click(DOOR);
      assert.equal(
        root.firstElementChild?.getAttribute("data-screen"),
        "door",
        "a porta abriu",
      );
    },
    /** O passo da porta na tela (`code`, `pay`, `final`), ou nulo sem porta. */
    step(): string | null {
      const key =
        root.querySelector(".crun-door__step")?.getAttribute("data-key") ?? "";
      return key ? (key.split(":")[1] ?? null) : null;
    },
    /** O botao preso embaixo da tela. */
    cta: () => root.querySelector<HTMLElement>(".crun-dock .crun-cta"),
    type(value = CODE) {
      const field = root.querySelector<HTMLInputElement>(codeField);
      assert.ok(field, "o campo do codigo esta na porta");
      field.value = value;
      field.dispatchEvent(new win.Event("input", { bubbles: true }));
    },
    /** O Enter do teclado numerico: o submit do formulario do codigo. */
    submit() {
      const form = root.querySelector("form[data-code]");
      assert.ok(form, "o formulario do codigo esta na porta");
      assert.equal(form.hasAttribute("data-complete"), false);
      form.dispatchEvent(
        new win.Event("submit", { bubbles: true, cancelable: true }),
      );
    },
    /** O dedo encosta; o teste decide quando (e onde) ele solta. */
    press(selector: string) {
      const node = root.querySelector<HTMLElement>(selector);
      assert.ok(node, `missing ${selector}`);
      node.dispatchEvent(new win.Event("pointerdown", { bubbles: true }));
      return node;
    },
    close() {
      app.destroy();
      win.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}
type Harness = Awaited<ReturnType<typeof mount>>;

/** Codigo conferido, pagamento confirmado: a porta no "Entreguei". */
async function toFinal(h: Harness) {
  h.openDoor();
  if (h.step() === "code") {
    h.type();
    h.click(CODE_GO);
    await tick();
  }
  if (h.step() === "pay") h.click(PAY_OK);
  assert.equal(h.step(), "final");
}

test("V4-CMD02/03/12 (porta v2): o codigo sai sozinho num gesto proprio; sexto digito e Enter repetido nao mandam nada a mais; a entrega e outro gesto, sem o codigo", async () => {
  const base = view();
  const proof = deferred<CourierRunView>();
  const finish = deferred<CourierRunView>();
  const h = await mount(base, {
    verifyDeliveryCode: () => proof.promise,
    reportDelivered: () => finish.promise,
  });
  try {
    h.openDoor();
    assert.equal(h.step(), "code");
    h.type();
    assert.equal(h.calls.length, 0, "o sexto digito nao manda nada");
    assert.equal(h.cta()?.getAttribute("data-action"), "code-go");
    assert.equal(h.cta()?.hasAttribute("aria-disabled"), false);
    h.submit();
    h.submit();
    h.click(CODE_GO);
    assert.deepEqual(h.kinds(), ["code"], "um envio so, por mais Enter");
    // O POST do codigo leva a tentativa e o codigo — nada de pagamento.
    assert.deepEqual(JSON.parse(h.calls[0]!.json!), {
      runId: RUN,
      attempt: 1,
      code: CODE,
    });
    assert.match(
      h.calls[0]!.key,
      new RegExp(`^courier\\.v2\\.code\\.${RUN}\\.${STOP}\\.1\\.[0-9a-f]{32}$`),
    );
    assert.equal(h.app.state().completion, null, "o codigo nao arma entrega");
    assert.equal(h.stop()?.courierReportedDeliveredAt, null);
    proof.resolve(verified(base));
    await tick();
    assert.deepEqual(
      h.kinds(),
      ["code"],
      "o codigo aceito nao entrega sozinho",
    );
    assert.equal(h.step(), "pay");
    assert.equal(h.app.state().codeOk?.stopId, STOP);
    assert.equal(
      h.app.state().codeDraft,
      null,
      "os digitos nao ficam na memoria da aba",
    );
    assert.equal(h.app.state().announce, "Código conferido.");
    h.click(PAY_OK);
    assert.deepEqual(h.kinds(), ["code"], "confirmar o pagamento e local");
    assert.equal(h.step(), "final");
    h.click(DELIVER);
    assert.deepEqual(h.kinds(), ["code", "deliver"]);
    assert.notEqual(
      h.calls[0]!.key.split(".").at(-1),
      h.calls[1]!.key.split(".").at(-1),
      "dois gestos, duas intencoes",
    );
    const body = JSON.parse(h.calls[1]!.json!);
    assert.deepEqual(body.paymentBasis, {
      state: "DUE",
      dueCents: 7000,
      declarationRevision: null,
    });
    assert.deepEqual(body.payment.parts, [
      { method: "CASH", amountCents: 7000, tenderedCents: 10000 },
    ]);
    assert.equal(body.runId, RUN);
    assert.equal(body.attempt, 1);
    assert.equal("code" in body, false, "a entrega nunca leva o codigo");
    assert.equal(h.app.state().completion?.phase, "delivering");
    // O "Entreguei" de novo com o primeiro em voo nao e segundo envio.
    h.click(DELIVER);
    assert.equal(h.calls.length, 2);
    finish.resolve(delivered(base));
    await tick();
    assert.equal(h.calls.length, 2);
    assert.equal(h.app.state().completion, null);
    assert.ok(h.stop()?.courierReportedDeliveredAt);
    assert.equal(h.app.state().screen, null, "a porta fecha");
    assert.ok(h.app.state().celebrate);
  } finally {
    h.close();
  }
});

test("porta v2: codigo aceito vira o passo do pagamento e nenhum segundo POST de codigo e possivel", async () => {
  const h = await mount();
  try {
    h.openDoor();
    h.type();
    const form = h.root.querySelector("form[data-code]")!;
    const go = h.root.querySelector<HTMLElement>(CODE_GO)!;
    h.click(CODE_GO);
    await tick();
    assert.equal(h.step(), "pay");
    assert.equal(
      h.root.querySelector(".crun-door__step .crun-eyebrow")?.textContent,
      "Passo 2 de 3",
    );
    assert.equal(h.root.querySelector("form[data-code]"), null);
    assert.equal(h.root.querySelector(codeField), null);
    assert.equal(h.root.querySelector(CODE_GO), null);
    assert.equal(h.cta()?.getAttribute("data-action"), "pay-ok");
    // O botao e o formulario de antes (o dedo ainda em cima) nao mandam nada.
    go.click();
    form.dispatchEvent(
      new h.win.Event("submit", { bubbles: true, cancelable: true }),
    );
    await tick();
    assert.deepEqual(h.kinds(), ["code"]);
    assert.equal(h.app.state().commands.length, 0);
  } finally {
    h.close();
  }
});

test("porta v2: menos de seis digitos nunca sai — o Conferir cinza diz o que falta e o Enter tambem", async () => {
  const h = await mount();
  try {
    h.openDoor();
    assert.equal(h.cta()?.getAttribute("aria-disabled"), "true");
    h.type(CODE.slice(0, 5));
    h.click(CODE_GO);
    assert.equal(h.app.state().toast?.title, "Falta um passo");
    assert.equal(h.app.state().toast?.sub, "Digite os 6 números");
    h.submit();
    assert.equal(
      h.root.querySelector("#crun-code-erro")?.textContent,
      "Digite os 6 dígitos para concluir a entrega.",
    );
    await tick();
    assert.equal(h.calls.length, 0);
    // A colagem com espacos e digito a mais sobe normalizada: seis digitos.
    h.type("147 258 9");
    assert.equal(
      h.root.querySelector<HTMLInputElement>(codeField)?.value,
      CODE,
    );
    assert.equal(h.cta()?.hasAttribute("aria-disabled"), false);
    h.click(CODE_GO);
    await tick();
    assert.deepEqual(h.kinds(), ["code"]);
    assert.equal(JSON.parse(h.calls[0]!.json!).code, CODE);
  } finally {
    h.close();
  }
});

test("V4: retorno incerto não é confirmado pela corrida seguinte já retornada", async () => {
  const current = view();
  const base = {
    ...current,
    run: {
      ...current.run,
      canReturn: true,
      stops: current.run.stops.map((stop) => ({
        ...stop,
        requiresCode: false,
        canArrive: false,
        canDeliver: false,
        courierReportedDeliveredAt: current.serverNow,
      })),
    },
  };
  let posts = 0;
  const h = await mount(base, {
    reportReturn: async () => {
      posts++;
      throw new CourierRunError("network", 0);
    },
    fetchReceipt: async () => null,
  });
  try {
    h.click('[data-action="return"]');
    await tick();
    assert.equal(posts, 1);
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    h.set({
      ...base,
      sync: { revision: 11, channel: null },
      run: {
        ...base.run,
        id: "run-B",
        canReturn: false,
        courierReportedReturnAt: base.serverNow,
      },
    });
    await h.app.refresh();
    await tick();
    assert.equal(posts, 1, "não reenvia o retorno de A ao observar B");
    assert.equal(h.app.state().commands.length, 0);
    assert.equal(
      h.app.state().notice?.tone,
      "error",
      "descarta como obsoleto, nunca anuncia sucesso de A",
    );
    assert.match(h.app.state().announce, /outra tentativa ou corrida/);
    assert.equal(h.app.state().view?.run.id, "run-B");
  } finally {
    h.close();
  }
});

test("V4-CMD04 (porta v2): codigo errado definitivo fica na porta com as tentativas restantes; o corrigido e outra identidade", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      if (++attempts === 1)
        throw new CourierRunError(
          "conflict",
          409,
          null,
          "DELIVERY_CODE_WRONG",
          3,
        );
      return verified(base);
    },
  });
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().completion, null);
    assert.equal(h.app.state().codeDraft, null);
    // A recusa e da porta: a tela continua nela, no passo do codigo.
    assert.equal(h.step(), "code");
    assert.equal(
      h.root.querySelector("#crun-code-erro")?.textContent,
      "Código errado. Restam 3 tentativas.",
    );
    assert.equal(h.root.querySelector<HTMLInputElement>(codeField)?.value, "");
    assert.equal(h.app.state().toast?.title, "Código não confere");
    assert.equal(h.cta()?.getAttribute("aria-disabled"), "true");
    h.type();
    h.submit();
    await tick();
    assert.deepEqual(h.kinds(), ["code", "code"]);
    assert.notEqual(h.calls[0]!.key, h.calls[1]!.key);
    assert.equal(h.step(), "pay", "o codigo certo leva ao pagamento");
  } finally {
    h.close();
  }
});

test("V4-CMD04 (porta v2): DELIVERY_CODE_RETRY nao gasta tentativa — os digitos ficam e o toque seguinte e outra intencao", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      if (++attempts === 1)
        throw new CourierRunError("conflict", 409, null, "DELIVERY_CODE_RETRY");
      return verified(base);
    },
  });
  try {
    h.openDoor();
    h.type();
    h.click(CODE_GO);
    await tick();
    assert.equal(h.step(), "code");
    assert.equal(h.app.state().codeError?.locked, false);
    assert.match(
      h.root.querySelector("#crun-code-erro")?.textContent ?? "",
      /Não deu para registrar a tentativa/,
    );
    assert.equal(
      h.root.querySelector<HTMLInputElement>(codeField)?.value,
      CODE,
      "o que ele digitou fica",
    );
    assert.equal(h.cta()?.hasAttribute("aria-disabled"), false);
    h.click(CODE_GO);
    await tick();
    assert.deepEqual(h.kinds(), ["code", "code"]);
    assert.notEqual(h.calls[0]!.key, h.calls[1]!.key);
    assert.equal(h.step(), "pay");
  } finally {
    h.close();
  }
});

test("V4-CMD05 (porta v2): codigo incerto reconcilia o MESMO envelope e segue para o pagamento, sem entregar sozinho", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      if (++attempts === 1) throw new CourierRunError("network", 0);
      return verified(base);
    },
  });
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    // O campo mostra o que FOI enviado e nao aceita dedo; a porta oferece
    // conferir o envio.
    const field = h.root.querySelector<HTMLInputElement>(codeField)!;
    assert.equal(field.disabled, true);
    assert.equal(field.value, CODE);
    assert.ok(h.root.querySelector(".crun-door .crun-unsettled"));
    // O Enter de novo nao vira outra intencao de codigo.
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    h.click('[data-action="reconcile"]');
    await tick();
    assert.deepEqual(h.calls[1], h.calls[0], "a mesma chave e os mesmos bytes");
    assert.deepEqual(h.kinds(), ["code", "code"]);
    assert.equal(h.step(), "pay");
    h.click(PAY_OK);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.kinds(), ["code", "code", "deliver"]);
    assert.equal("code" in JSON.parse(h.calls[2]!.json!), false);
  } finally {
    h.close();
  }
});

test("V4-CMD05 (porta v2): o codigo aceito visto numa leitura depois da resposta perdida segue sem outro POST de codigo", async () => {
  const base = view();
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      throw new CourierRunError("network", 0);
    },
  });
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    h.set(verified(base));
    await h.app.refresh();
    await tick();
    assert.deepEqual(h.kinds(), ["code"]);
    assert.equal(h.app.state().commands.length, 0);
    assert.equal(h.app.state().codeOk?.stopId, STOP);
    assert.equal(h.step(), "pay");
    h.click(PAY_OK);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.kinds(), ["code", "deliver"]);
  } finally {
    h.close();
  }
});

test("V4-CMD06 (porta v2): entrega incerta preserva o codigo aceito e reenvia os mesmos bytes, nunca com o codigo", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    reportDelivered: async () => {
      if (++attempts === 1) throw new CourierRunError("network", 0);
      return delivered(base);
    },
  });
  try {
    await toFinal(h);
    h.click(DELIVER);
    await tick();
    assert.equal(h.app.state().codeOk?.stopId, STOP);
    assert.equal(h.app.state().commands[0]?.envelope.kind, "deliver");
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    assert.equal(h.step(), "final", "a porta fica, com o envio sem desfecho");
    assert.ok(h.root.querySelector(".crun-door .crun-unsettled"));
    const button = h.root.querySelector<HTMLButtonElement>(DELIVER)!;
    assert.equal(button.disabled, true);
    button.click();
    await tick();
    assert.equal(h.calls.length, 2, "o Entreguei apagado nao cria intencao");
    h.click('[data-action="reconcile"]');
    await tick();
    assert.deepEqual(h.kinds(), ["code", "deliver", "deliver"]);
    assert.deepEqual(h.calls[1], h.calls[2]);
    assert.equal("code" in JSON.parse(h.calls[2]!.json!), false);
    assert.equal(h.app.state().screen, null);
  } finally {
    h.close();
  }
});

for (const kind of ["code", "deliver"] as const) {
  test(`V3-RUN03 (porta v2): ${kind} incerto numa tentativa que mudou e recusado sem reenvio`, async () => {
    const base = kind === "code" ? view() : verified(view());
    const h = await mount(base, {
      verifyDeliveryCode: async () => {
        throw new CourierRunError("network", 0);
      },
      reportDelivered: async () => {
        throw new CourierRunError("network", 0);
      },
    });
    try {
      h.openDoor();
      if (kind === "code") {
        h.type();
        h.submit();
      } else {
        h.click(PAY_OK);
        h.click(DELIVER);
      }
      await tick();
      assert.equal(h.app.state().commands[0]?.phase, "uncertain");
      h.set(changed(base, { attempt: { runId: RUN, no: 2 } }, 12));
      await h.app.refresh();
      await tick();
      assert.deepEqual(h.kinds(), [kind], "nada sai de novo");
      assert.equal(h.app.state().commands.length, 0);
      assert.equal(h.root.querySelector('[data-action="reconcile"]'), null);
      if (kind === "code") {
        assert.equal(
          h.root.querySelector("#crun-code-erro")?.textContent,
          STALE,
        );
      } else {
        assert.equal(h.app.state().cardError?.text, STALE);
        assert.equal(h.app.state().doorPaid, null, "a tentativa nova confere");
        assert.equal(h.step(), "pay");
        assert.equal(
          h.root.querySelector(".crun-door .crun-stop__err")?.textContent,
          STALE,
        );
      }
    } finally {
      h.close();
    }
  });
}

for (const reason of ["back", "tab", "pagehide", "destroy"] as const) {
  test(`V4-CMD09 (porta v2): ${reason} com o codigo em voo nao cancela o que ja saiu e nunca vira entrega`, async () => {
    const base = view();
    const proof = deferred<CourierRunView>();
    const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
    try {
      h.openDoor();
      h.type();
      h.submit();
      assert.equal(h.calls.length, 1);
      if (reason === "back") {
        h.click('[data-action="back"]');
        assert.equal(h.app.state().screen, null);
      }
      if (reason === "tab") {
        h.win.location.hash = "ajustes";
        h.win.dispatchEvent(new h.win.Event("hashchange"));
        assert.equal(h.app.state().tab, "posicao");
        assert.equal(h.app.state().screen, null);
      }
      if (reason === "pagehide")
        h.win.dispatchEvent(new h.win.Event("pagehide"));
      if (reason === "destroy") h.app.destroy();
      proof.resolve(verified(base));
      await tick();
      assert.deepEqual(h.kinds(), ["code"]);
      assert.equal(h.app.state().completion, null);
      if (reason === "destroy") {
        assert.equal(h.app.state().view, null);
        return;
      }
      // O codigo que ja saiu vale: a resposta entra, e a porta reaberta
      // comeca no pagamento — sem pedir o codigo de novo.
      assert.equal(h.app.state().commands.length, 0);
      assert.equal(h.stop()?.requiresCode, false);
      if (reason === "tab") {
        h.win.location.hash = "agora";
        h.win.dispatchEvent(new h.win.Event("hashchange"));
      }
      if (h.app.state().screen === null) h.openDoor();
      assert.equal(h.step(), "pay");
      assert.equal(h.root.querySelector("form[data-code]"), null);
      await tick();
      assert.deepEqual(h.kinds(), ["code"]);
    } finally {
      h.close();
    }
  });
}

const REASONS = [
  "payment",
  "policy",
  "attempt",
  "run",
  "cancelled",
  "replan",
] as const;

/** A leitura nova que muda `reason` na parada (ou na corrida). */
function newer(
  base: CourierRunView,
  reason: (typeof REASONS)[number],
): CourierRunView {
  const payment = base.run.stops.find(
    (stop) => stop.deliveryId === STOP,
  )!.payment!;
  let next = changed(
    base,
    reason === "payment"
      ? {
          payment: {
            ...payment,
            basis: {
              state: "PAID",
              dueCents: 0,
              declarationRevision: null,
            },
          },
        }
      : reason === "policy"
        ? { payment: { ...payment, allowedMethods: ["CREDIT_MACHINE"] } }
        : reason === "attempt"
          ? { attempt: { runId: RUN, no: 2 } }
          : reason === "cancelled"
            ? { status: "CANCELLED", canDeliver: false }
            : {},
    12,
  );
  if (reason === "run")
    next = { ...next, run: { ...next.run, id: "other-run" } };
  if (reason === "replan")
    next = {
      ...next,
      planUpdate: {
        runId: RUN,
        revision: 2,
        appliedAt: base.serverNow,
        ackRequired: true,
        receivedAt: base.serverNow,
        acknowledgedAt: null,
      },
    };
  return next;
}

for (const reason of REASONS) {
  test(`V4-CMD07/08/10 (porta v2): ${reason} mudando com o codigo em voo — a resposta do codigo nunca vira entrega`, async () => {
    const base = view();
    const proof = deferred<CourierRunView>();
    const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
    try {
      h.openDoor();
      h.type();
      h.submit();
      h.set(newer(base, reason));
      await h.app.refresh();
      proof.resolve(verified(base));
      await tick();
      assert.deepEqual(h.kinds(), ["code"]);
      assert.equal(h.app.state().completion, null);
      assert.equal(h.app.state().doorPaid, null);
      assert.notEqual(h.step(), "final");
    } finally {
      h.close();
    }
  });

  test(`V4-CMD07/08/10 (porta v2): ${reason} mudando entre encostar e soltar o Entreguei — nada sai e a porta volta a conferir`, async () => {
    const base = verified(view());
    const h = await mount(base);
    try {
      await toFinal(h);
      const button = h.press(DELIVER);
      h.set(newer(base, reason));
      await h.app.refresh();
      // O dedo solta no mesmo lugar (o botao que estiver la, se ainda estiver).
      button.click();
      await tick();
      assert.equal(h.calls.length, 0, "nenhum POST");
      assert.equal(h.app.state().completion, null);
      assert.equal(
        h.app.state().doorPaid,
        null,
        "o pagamento e conferido de novo",
      );
      assert.notEqual(h.step(), "final");
      if (reason === "payment" || reason === "policy") {
        assert.equal(h.app.state().declarationError?.text, CHANGED);
        assert.equal(h.step(), "pay");
        assert.equal(
          h.root.querySelector(".crun-door .crun-declare__err")?.textContent,
          CHANGED,
        );
      }
      if (reason === "replan")
        assert.equal(h.app.state().declarationError?.text, STALE);
    } finally {
      h.close();
    }
  });
}

test("V4-CMD01/11 (porta v2): parada paga e liberada pelo servidor tem uma porta de um passo — um Entreguei, sem codigo e sem pagamento", async () => {
  const h = await mount(prepaid(view()));
  try {
    h.openDoor();
    assert.equal(h.step(), "final");
    assert.equal(
      h.root.querySelector(".crun-door__step .crun-eyebrow")?.textContent,
      "Passo 1 de 1",
    );
    assert.equal(h.root.querySelector("form[data-code]"), null);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.kinds(), ["deliver"]);
    const body = JSON.parse(h.calls[0]!.json!);
    assert.equal("payment" in body, false);
    assert.equal("code" in body, false);
    assert.deepEqual(body.paymentBasis, {
      state: "PAID",
      dueCents: 0,
      declarationRevision: null,
    });
  } finally {
    h.close();
  }
});

test("V4-CMD02 (porta v2): o passo do pagamento nao avanca enquanto falta a escolha; o codigo conferido nao e gasto de novo", async () => {
  const base = view();
  const payment = base.run.stops.find(
    (stop) => stop.deliveryId === STOP,
  )!.payment!;
  const h = await mount(
    changed(base, { payment: { ...payment, method: "CARD_ON_DELIVERY" } }, 10),
  );
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    assert.equal(h.step(), "pay");
    assert.equal(h.cta()?.getAttribute("aria-disabled"), "true");
    assert.equal(
      h.cta()?.getAttribute("data-hint"),
      "Escolha crédito ou débito",
    );
    h.click(PAY_OK);
    assert.equal(h.app.state().toast?.title, "Falta um passo");
    assert.equal(h.app.state().doorPaid, null);
    assert.equal(h.step(), "pay");
    assert.equal(h.root.querySelector(DELIVER), null, "sem Entreguei ainda");
    h.click('[data-action="pay"][data-method="method:CREDIT_MACHINE"]');
    assert.equal(h.cta()?.hasAttribute("aria-disabled"), false);
    h.click(PAY_OK);
    assert.equal(h.step(), "final");
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.kinds(), ["code", "deliver"]);
    assert.deepEqual(JSON.parse(h.calls[1]!.json!).payment.parts, [
      { method: "CREDIT_MACHINE", amountCents: 7000 },
    ]);
  } finally {
    h.close();
  }
});

test("V4-CMD04 (porta v2): codigo travado fica recusado sem nova tentativa — a porta mostra a loja e tira o Conferir", async () => {
  const h = await mount(view(), {
    verifyDeliveryCode: async () => {
      throw new CourierRunError(
        "conflict",
        409,
        null,
        "DELIVERY_CODE_LOCKED",
        0,
      );
    },
  });
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().codeError?.locked, true);
    assert.equal(
      h.root.querySelector("#crun-code-erro")?.textContent,
      "As tentativas acabaram. Ligue para a loja liberar esta entrega.",
    );
    assert.equal(
      h.root.querySelector<HTMLInputElement>(codeField)?.disabled,
      true,
    );
    assert.equal(
      h.root.querySelector("form[data-code] a.crun-btn")?.getAttribute("href"),
      "tel:+551138152040",
    );
    assert.equal(h.root.querySelector(CODE_GO), null);
  } finally {
    h.close();
  }
});

test("V4-CMD10 (porta v2): link revogado durante o codigo descarta a porta e a view privada", async () => {
  const h = await mount(view(), {
    verifyDeliveryCode: async () => {
      throw new CourierRunError("gone", 404);
    },
  });
  try {
    h.openDoor();
    h.type();
    h.submit();
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(h.app.state().view, null);
    assert.equal(h.app.state().completion, null);
    assert.equal(h.app.state().codeDraft, null);
    assert.equal(h.app.state().screen, null);
    assert.equal(h.app.state().doorPaid, null);
    assert.equal(h.root.querySelector(".crun-door"), null);
    assert.equal(h.calls.length, 1);
  } finally {
    h.close();
  }
});

test("V4-CMD02 (porta v2): a API anterior mantem o formato de fio de antes — codigo so com o codigo, entrega sem corpo", async () => {
  const base = parseRunView(structuredClone(fixture));
  const legacy = changed(base, {
    requiresCode: true,
    arrivedAt: base.serverNow,
  });
  const h = await mount(legacy);
  try {
    await toFinal(h);
    h.click(DELIVER);
    await tick();
    assert.deepEqual(h.kinds(), ["code", "deliver"]);
    assert.deepEqual(Object.keys(JSON.parse(h.calls[0]!.json!)), ["code"]);
    assert.match(h.calls[0]!.key, /^courier\.code\./);
    assert.equal(h.calls[1]!.json, null);
    assert.doesNotMatch(h.calls[1]!.key, /^courier\.v2\./);
  } finally {
    h.close();
  }
});

test("V4-UX07: composition is left intact; normalization preserves the caret and never submits", async () => {
  const h = await mount();
  try {
    h.openDoor();
    const field = h.root.querySelector<HTMLInputElement>(codeField)!;
    field.focus();
    field.dispatchEvent(new h.win.Event("compositionstart", { bubbles: true }));
    h.type("12-34");
    assert.equal(field.value, "12-34");
    h.submit();
    h.click(CODE_GO);
    assert.equal(h.calls.length, 0);
    field.setSelectionRange(3, 3);
    field.dispatchEvent(new h.win.Event("compositionend", { bubbles: true }));
    assert.equal(field.value, "1234");
    assert.equal(field.selectionStart, 2);
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-UX01: old and new tab hashes preserve the stop draft; navigation preference works without storage", async () => {
  const h = await mount();
  try {
    h.openDoor();
    h.type(CODE.slice(0, 3));
    for (const [hash, tab] of [
      ["ajustes", "posicao"],
      ["posicao", "posicao"],
      ["corridas", "hoje"],
      ["hoje", "hoje"],
      ["agora", "agora"],
    ]) {
      h.win.location.hash = hash;
      h.win.dispatchEvent(new h.win.Event("hashchange"));
      assert.equal(h.app.state().tab, tab);
      assert.equal(h.app.state().codeDraft?.value, CODE.slice(0, 3));
    }
    h.win.location.hash = "ajustes";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    h.click('[data-action="navigation-preference"][data-provider="waze"]');
    assert.equal(h.app.state().navigationApp, "waze");
    h.win.location.hash = "agora";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    assert.ok(
      h.root.querySelector('a[data-action="navigate"][data-provider="waze"]'),
    );
    // A porta reaberta mostra os digitos que ficaram.
    h.openDoor();
    assert.equal(
      h.root.querySelector<HTMLInputElement>(codeField)?.value,
      CODE.slice(0, 3),
    );
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-NAV01 (folha v2): choosing a navigator preserves the native link through activation", async () => {
  const h = await mount();
  try {
    h.click(`[data-action="nav-sheet"][data-id="${STOP}"]`);
    assert.equal(h.app.state().sheet?.type, "nav");
    const anchor = h.root.querySelector<HTMLAnchorElement>(
      '.crun-sheet a[data-action="navigate"][data-provider="google"]',
    )!;
    assert.ok(anchor);
    // Prevent an actual external navigation in this local DOM test, after
    // the app listener has handled the preference and before default action.
    h.root.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    anchor.click();
    assert.equal(anchor.isConnected, true, "o link nativo fica ate abrir");
    assert.equal(h.app.state().navigationApp, "google");
    assert.equal(anchor.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(anchor.rel, "noopener noreferrer");
    await tick();
    assert.equal(h.app.state().sheet, null, "a folha fecha depois");
    await h.app.refresh();
    assert.ok(
      h.root.querySelector(
        `a[data-action="navigate"][data-provider="google"][data-id="${STOP}"]`,
      ),
      "o Navegar vira o link direto do app escolhido",
    );
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-SEC01: a late history response cannot repaint a new session after destroy", async () => {
  const pending = deferred<unknown>();
  const h = await mount(view(), { fetchRuns: () => pending.promise });
  try {
    h.openDoor();
    h.type();
    h.win.location.hash = "hoje";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    h.click('[data-action="runs"]');
    assert.equal(h.app.state().runs?.busy, true);
    h.app.destroy();
    assert.equal(h.app.state().view, null);
    assert.equal(h.app.state().codeDraft, null);
    assert.equal(h.app.state().runs, null);
    assert.equal(h.root.childElementCount, 0);
    const replacement = h.win.document.createElement("p");
    replacement.textContent = "Another session owns this surface";
    h.root.replaceChildren(replacement);
    pending.resolve({
      items: [
        {
          runId: RUN,
          code: "old-run",
          dispatchedAt: view().serverNow,
          financialState: "PENDING",
        },
      ],
      nextCursor: null,
    });
    await tick();
    assert.equal(h.root.firstElementChild, replacement);
    assert.equal(h.app.state().runs, null);
    // Even a repeated teardown must leave the next session's DOM intact.
    h.app.destroy();
    assert.equal(h.root.firstElementChild, replacement);
  } finally {
    h.close();
  }
});

test("completion context accepts proof revision only; code is absent from guard fingerprints", () => {
  const base = view();
  const state = reduce(initialState(), {
    type: "snapshot",
    view: base,
    receivedAt: 0,
    generation: 0,
    startedEpoch: 0,
  });
  const intent = captureCompletion(
    state,
    STOP,
    { paymentBasis: base.run.stops[1]!.payment!.basis },
    CODE,
    { delivery: "delivery-intent", verification: "proof-intent" },
  );
  assert.equal(intent.identity.includes(CODE), false);
  assert.equal(intent.payment.includes(CODE), false);
  assert.equal(
    completionCompatibility({ ...state, view: verified(base) }, intent),
    "same",
  );
  assert.equal(
    completionCompatibility(
      { ...state, sync: { ...state.sync, generation: 1 } },
      intent,
    ),
    "inactive",
  );
});

for (const input of ["pointer", "keyboard"] as const) {
  test(`V4-CMD08 (porta v2): ${input} gesture cannot cross a redispatch of the same delivery ID`, async () => {
    // A porta de um passo (paga, sem codigo): o Entreguei sobrevive a leitura
    // nova, e e o gesto armado que precisa recusar.
    const base = prepaid(view());
    const h = await mount(base);
    try {
      h.openDoor();
      const button = h.root.querySelector<HTMLElement>(DELIVER)!;
      button.focus();
      button.dispatchEvent(
        input === "pointer"
          ? new h.win.Event("pointerdown", { bubbles: true })
          : new h.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      const redispatched = changed(
        base,
        { attempt: { runId: RUN, no: 2 } },
        12,
      );
      h.set(redispatched);
      await h.app.refresh();
      assert.equal(button.isConnected, true, "o mesmo Entreguei na tela");
      button.click();
      await tick();
      assert.equal(h.calls.length, 0);
      assert.equal(h.app.state().declarationError?.text, STALE);
      // O gesto seguinte, explicito, e da tentativa que esta na tela.
      h.click(DELIVER);
      await tick();
      assert.deepEqual(h.kinds(), ["deliver"]);
      assert.equal(JSON.parse(h.calls[0]!.json!).attempt, 2);
      assert.match(h.calls[0]!.key, new RegExp(`\\.${STOP}\\.2\\.`));
    } finally {
      h.close();
    }
  });
}

test("V4-UX07 (porta v2): o Entreguei aceito fecha a porta e o foco vai para o proximo destino, nunca para o body", async () => {
  const base = verified(view());
  const finish = deferred<CourierRunView>();
  const h = await mount(base, { reportDelivered: () => finish.promise });
  try {
    await toFinal(h);
    const button = h.root.querySelector<HTMLElement>(DELIVER)!;
    button.focus();
    button.click();
    finish.resolve(delivered(base));
    await tick();
    assert.equal(h.app.state().screen, null);
    const active = h.win.document.activeElement as HTMLElement | null;
    assert.ok(active?.matches('.crun-stop[data-state="active"]'));
    assert.equal(active?.getAttribute("data-stop"), "del-1045");
  } finally {
    h.close();
  }
});

test("V4-UX07 (porta v2): accepted completion does not steal focus from another interaction after leaving the door", async () => {
  const base = verified(view());
  const finish = deferred<CourierRunView>();
  const h = await mount(base, { reportDelivered: () => finish.promise });
  try {
    await toFinal(h);
    const button = h.root.querySelector<HTMLElement>(DELIVER)!;
    button.focus();
    button.click();
    // Com o Entreguei em voo ele volta para a rota e poe o foco em outro
    // controle independente (a aba Ajustes), sem ativa-lo.
    h.click('[data-action="back"]');
    const tab = h.root.querySelector<HTMLElement>('[data-tab="posicao"]')!;
    assert.ok(tab);
    tab.focus();
    finish.resolve(delivered(base));
    await tick();
    assert.equal(h.app.state().tab, "agora");
    assert.equal(h.win.document.activeElement, tab);
  } finally {
    h.close();
  }
});

test("V4-CMD12 redesign (porta v2): a suspended visual scheduler and animation cancellation never hold the authorized commands", async () => {
  const base = view();
  const proof = deferred<CourierRunView>();
  const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
  const queued: FrameRequestCallback[] = [];
  let visualRan = false;
  h.win.requestAnimationFrame = (callback: FrameRequestCallback) => {
    queued.push(callback);
    return queued.length;
  };
  try {
    h.win.requestAnimationFrame(() => {
      visualRan = true;
    });
    h.openDoor();
    h.type();
    h.submit();
    assert.equal(h.calls.length, 1, "proof starts before any animation frame");
    h.root
      .querySelector(`[data-stop="${STOP}"]`)!
      .dispatchEvent(new h.win.Event("animationcancel", { bubbles: true }));
    proof.resolve(verified(base));
    await tick();
    assert.equal(h.step(), "pay", "the step advances without a frame");
    h.click(PAY_OK);
    h.root
      .querySelector(`[data-stop="${STOP}"]`)!
      .dispatchEvent(new h.win.Event("animationcancel", { bubbles: true }));
    h.click(DELIVER);
    assert.equal(h.calls.length, 2, "delivery starts before any frame");
    await tick();
    await tick();
    assert.deepEqual(h.kinds(), ["code", "deliver"]);
    assert.equal(h.app.state().completion, null);
    assert.equal(h.stop()?.canDeliver, false);
    assert.equal(
      visualRan,
      false,
      "no animation frame was released by the harness",
    );
    assert.equal(queued.length, 1);
  } finally {
    h.close();
  }
});
