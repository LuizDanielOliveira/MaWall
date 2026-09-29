#!/usr/bin/env node
/**
 * O CLIENTE REAL DO PORTAL DO ENTREGADOR, FORA DO NAVEGADOR (Entregas V3,
 * incremento 9).
 *
 * Os e2e da API sobem o `AppModule` inteiro numa porta local; este processo
 * monta o PORTAL DE VERDADE (`apps/menu/src/courier/app.ts`, com `state.ts`,
 * `api.ts`, `render.ts` e `patch.ts` intactos) num JSDOM e fala com aquele
 * servidor por HTTP. Nada do portal e reimplementado aqui: a leitura, a regua
 * da revisao, os rascunhos, o envelope do comando, a chave e o corpo sao os
 * do codigo que vai para o celular.
 *
 * O que este arquivo FAZ no lugar do navegador, e so isso:
 *   - `fetcher`: o `fetch` do portal com a origem do servidor do teste na
 *     frente do caminho relativo (`/api/public/v1/...`) e o cabecalho
 *     `Origin` que o navegador poria sozinho. Cada pedido fica num registro
 *     (metodo, caminho SEM o token, chave, corpo e status) para o teste
 *     afirmar o que saiu do aparelho;
 *   - `drop`: a rede que cai DEPOIS de o servidor responder — o pedido chega,
 *     o servidor grava, e a resposta nunca volta ao aparelho (o desfecho
 *     incerto de V3-CMD01);
 *   - o canal de mudancas fica mudo (o teste rele quando quer, com `refresh`),
 *     e a geolocalizacao desligada.
 *
 * Protocolo: uma linha JSON por pedido no stdin (`{ id, op, ... }`), uma
 * linha JSON por resposta no stdout (`{ id, ok, result | error }`). Tudo o
 * mais vai para o stderr. O token do link nunca aparece no registro.
 *
 * Roda com o Node do repositorio (22.23.x), que le TypeScript por remocao de
 * tipos — o mesmo jeito que `pnpm --filter @restaurant-os/menu test` roda os
 * testes do portal.
 */
import { createRequire } from "node:module";
import readline from "node:readline";

const MENU = new URL("../../../../apps/menu/src/courier/", import.meta.url);
const { JSDOM } = createRequire(
  new URL("../../../../apps/web/package.json", import.meta.url),
)("jsdom");

let dom = null;
let app = null;
let root = null;
let token = null;
let base = null;
let origin = null;
let drops = [];
let requests = [];
const previous = new Map();

function install(name, value) {
  if (!previous.has(name))
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function redact(path) {
  return token ? path.split(encodeURIComponent(token)).join("<token>") : path;
}

/** O `fetch` do navegador: origem na frente, `Origin` do portal, registro. */
async function fetcher(input, init = {}) {
  const url = String(input);
  const path = url.startsWith("http") ? new URL(url).pathname : url;
  const headers = { ...(init.headers ?? {}), origin };
  const entry = {
    method: init.method ?? "GET",
    path: redact(path.split("?")[0]),
    key: headers["idempotency-key"] ?? null,
    body: typeof init.body === "string" ? JSON.parse(init.body) : null,
    status: null,
    dropped: false,
  };
  requests.push(entry);
  const response = await fetch(`${base}${path}${url.includes("?") ? `?${url.split("?")[1]}` : ""}`, {
    ...init,
    headers,
  });
  entry.status = response.status;
  const drop = drops.findIndex(
    (rule) => entry.method === "POST" && entry.path.includes(rule),
  );
  if (drop >= 0) {
    drops.splice(drop, 1);
    entry.dropped = true;
    // O servidor ja respondeu (e gravou); a resposta morre no caminho.
    await response.arrayBuffer().catch(() => undefined);
    throw new TypeError("network: resposta perdida no caminho");
  }
  return response;
}

async function mount({ serverBase, runToken, portalOrigin }) {
  base = serverBase;
  token = runToken;
  origin = portalOrigin;
  dom = new JSDOM("<!doctype html><main id='root'></main>", {
    url: `${portalOrigin}/pedir/e/${encodeURIComponent(runToken)}`,
    pretendToBeVisual: true,
  });
  const { window } = dom;
  for (const name of [
    "window",
    "document",
    "navigator",
    "location",
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLImageElement",
    "HTMLDetailsElement",
    "HTMLFormElement",
    "Event",
  ])
    install(name, window[name]);
  window.scrollTo = () => undefined;
  root = window.document.getElementById("root");
  const api = await import(new URL("api.ts", MENU));
  const { mountCourierApp } = await import(new URL("app.ts", MENU));
  const withFetcher = (deps = {}) => ({ ...deps, fetcher });
  app = mountCourierApp(root, runToken, {
    api: {
      fetchRun: (t, deps) => api.fetchRun(t, withFetcher(deps)),
      reportArrived: (t, id, deps) =>
        api.reportArrived(t, id, withFetcher(deps)),
      reportDelivered: (t, id, declaration, deps) =>
        api.reportDelivered(t, id, declaration, withFetcher(deps)),
      reportReturn: (t, id, deps) =>
        api.reportReturn(t, id, withFetcher(deps)),
      verifyDeliveryCode: (t, id, code, deps) =>
        api.verifyDeliveryCode(t, id, code, withFetcher(deps)),
      sendPosition: (t, position, deps) =>
        api.sendPosition(t, position, withFetcher(deps)),
      postCommand: (t, suffix, deps) =>
        api.postCommand(t, suffix, withFetcher(deps)),
      stampPlan: (t, kind, plan, deps) =>
        api.stampPlan(t, kind, plan, withFetcher(deps)),
      fetchJourney: (t, id, deps) =>
        api.fetchJourney(t, id, withFetcher(deps)),
      setTracking: (t, enabled, version, deps) =>
        api.setTracking(t, enabled, version, withFetcher(deps)),
      fetchReceipt: (t, runId, deps) =>
        api.fetchReceipt(t, runId, withFetcher(deps)),
      fetchRuns: (t, cursor, deps) =>
        api.fetchRuns(t, cursor, withFetcher(deps)),
      // O canal fica calado: o teste decide quando reler (`refresh`).
      fetchChanges: (_t, _after, deps) =>
        new Promise((_resolve, reject) =>
          deps?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    },
    store: null,
    geolocation: null,
    timeZone: "America/Sao_Paulo",
    mapToken: null,
    wait: () => Promise.resolve(),
  });
  await until(() => app.state().phase !== "loading", "a primeira leitura");
  return summary();
}

async function until(predicate, what, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`tempo esgotado: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

const inFlight = () =>
  app
    .state()
    .commands.some(
      (command) =>
        command.phase === "sending" || command.phase === "reconciling",
    );

function summary() {
  const state = app.state();
  const view = state.view;
  return {
    phase: state.phase,
    failure: state.failure,
    sync: {
      runId: state.sync.runId,
      revision: state.sync.revision,
    },
    view: view
      ? {
          runId: view.run.id ?? null,
          stops: view.run.stops.map((stop) => ({
            deliveryId: stop.deliveryId,
            status: stop.status,
            attempt: stop.attempt ?? null,
            requiresCode: stop.requiresCode,
            canArrive: stop.canArrive,
            canDeliver: stop.canDeliver,
            arrivedAt: stop.arrivedAt,
          })),
        }
      : null,
    codeDraft: state.codeDraft,
    declarationDraft: state.declarationDraft,
    codeFields: [...root.querySelectorAll('input[data-action="code"]')].map(
      (field) => ({ deliveryId: field.getAttribute("data-id"), value: field.value }),
    ),
    commands: state.commands.map((command) => ({
      kind: command.envelope.kind,
      phase: command.phase,
      target: command.envelope.target,
      key: command.envelope.key,
      intentId: command.envelope.intentId,
      error: command.error,
    })),
    notice: state.notice,
    cardError: state.cardError,
  };
}

async function handle(message) {
  switch (message.op) {
    case "mount":
      return mount(message);
    case "state":
      return summary();
    case "refresh":
      await app.refresh();
      return summary();
    case "input": {
      const field = root.querySelector(message.selector);
      if (!field) throw new Error(`campo ausente: ${message.selector}`);
      field.focus();
      field.value = message.value;
      field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      return summary();
    }
    case "click": {
      const control = root.querySelector(message.selector);
      if (!control) throw new Error(`controle ausente: ${message.selector}`);
      control.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await until(() => !inFlight(), "o desfecho do toque");
      // A releitura pedida por uma recusa (`readSnapshot`) tambem termina.
      await until(() => !app.state().sync.loadingSnapshot, "a releitura");
      return summary();
    }
    case "focus": {
      // A volta do aparelho a pagina (a tela ganha foco): o portal rele e
      // confere todo comando incerto, como faz no celular.
      dom.window.dispatchEvent(new dom.window.Event("focus"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await until(
        () => !app.state().sync.loadingSnapshot && !inFlight(),
        "a releitura e a conferencia do foco",
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      return summary();
    }
    case "drop":
      drops.push(message.pathIncludes);
      return { armed: drops.length };
    case "requests": {
      const out = requests;
      requests = [];
      return out;
    }
    case "destroy":
      app?.destroy();
      dom?.window.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
      previous.clear();
      return { destroyed: true };
    default:
      throw new Error(`op desconhecida: ${message.op}`);
  }
}

const lines = readline.createInterface({ input: process.stdin });
let queue = Promise.resolve();
lines.on("line", (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  queue = queue.then(async () => {
    try {
      const result = await handle(message);
      process.stdout.write(`${JSON.stringify({ id: message.id, ok: true, result })}\n`);
    } catch (error) {
      process.stdout.write(
        `${JSON.stringify({
          id: message.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })}\n`,
      );
    }
    if (message.op === "destroy") process.exit(0);
  });
});
// O pai fechou o stdin: termina o que esta na fila e sai.
lines.on("close", () => {
  void queue.then(() => process.exit(0));
});
