import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

/*
 * PARA ONDE O TOQUE NA NOTIFICACAO LEVA.
 *
 * O mesmo service worker serve o painel e o app do dono. Quem ligou o aviso
 * pelo app do dono espera cair NELE, no aviso; quem usa o painel continua
 * caindo na central de avisos do painel. O arquivo e carregado numa `vm` com
 * `self`, `clients` e `caches` falsos: e o proprio `push-sw.js` que roda.
 */

const source = readFileSync(fileURLToPath(new URL("../../public/push-sw.js", import.meta.url)), "utf8");

function harness({ windows = [], preference = null } = {}) {
  const listeners = {};
  const opened = [];
  const clientsList = windows.map((url) => ({
    url,
    focused: false,
    navigatedTo: null,
    async focus() {
      this.focused = true;
      return this;
    },
    async navigate(target) {
      this.navigatedTo = target;
      return this;
    },
  }));
  const self = {
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
    registration: { showNotification: async () => undefined },
    clients: {
      matchAll: async () => clientsList,
      openWindow: async (target) => {
        opened.push(target);
      },
    },
    caches: {
      open: async () => ({
        match: async (key) =>
          preference !== null && key === "/__push-destino" ? { text: async () => preference } : undefined,
      }),
    },
  };
  vm.runInNewContext(source, { self, URL, encodeURIComponent });
  return {
    clientsList,
    opened,
    async click(alertId) {
      let pending;
      listeners.notificationclick({
        notification: { close() {}, data: alertId === undefined ? {} : { alertId } },
        waitUntil: (promise) => {
          pending = promise;
        },
      });
      await pending;
    },
  };
}

test("sem preferencia e sem app do dono aberto, nada muda para o painel", async () => {
  const semJanela = harness();
  await semJanela.click("al-1");
  assert.deepEqual(semJanela.opened, ["/app/alerts?alert=al-1"]);

  const comPainel = harness({ windows: ["https://app.exemplo/app/orders"] });
  await comPainel.click("al-1");
  assert.ok(comPainel.clientsList[0].focused === true);
  assert.ok(comPainel.clientsList[0].navigatedTo === "/app/alerts?alert=al-1");
  assert.deepEqual(comPainel.opened, []);

  const semId = harness();
  await semId.click(undefined);
  assert.deepEqual(semId.opened, ["/app/alerts"]);
});

test("com o app do dono aberto, o toque foca ELE e abre o aviso nele", async () => {
  const sw = harness({
    windows: ["https://app.exemplo/app/orders", "https://app.exemplo/dono?aba=lojas"],
  });
  await sw.click("al 2/x");
  const [painel, dono] = sw.clientsList;
  assert.ok(painel.focused === false, "o painel aberto nao e sequestrado");
  assert.ok(dono.focused === true);
  assert.ok(dono.navigatedTo === "/dono?aviso=al%202%2Fx");
  assert.deepEqual(sw.opened, []);
});

test("quem ligou o aviso pelo app do dono cai nele mesmo com o app fechado", async () => {
  const fechado = harness({ preference: "/dono" });
  await fechado.click("al-3");
  assert.deepEqual(fechado.opened, ["/dono?aviso=al-3"]);

  // Com so o painel aberto, o painel fica onde esta e o app do dono abre.
  const soPainel = harness({ windows: ["https://app.exemplo/app/alerts"], preference: "/dono\n" });
  await soPainel.click("al-3");
  assert.ok(soPainel.clientsList[0].navigatedTo === null);
  assert.deepEqual(soPainel.opened, ["/dono?aviso=al-3"]);

  const semId = harness({ preference: "/dono" });
  await semId.click(undefined);
  assert.deepEqual(semId.opened, ["/dono"]);
});

test("preferencia desconhecida ou cache quebrado caem no painel, nunca num destino inventado", async () => {
  const estranha = harness({ preference: "https://outro.site/roubo" });
  await estranha.click("al-4");
  assert.deepEqual(estranha.opened, ["/app/alerts?alert=al-4"]);

  const parecida = harness({ windows: ["https://app.exemplo/donos"] });
  await parecida.click("al-4");
  assert.ok(parecida.clientsList[0].navigatedTo === "/app/alerts?alert=al-4", "/donos nao e o app do dono");
});
