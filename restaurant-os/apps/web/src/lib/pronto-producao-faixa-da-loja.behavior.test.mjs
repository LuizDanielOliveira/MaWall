import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * CONFIGURACOES > PRODUCAO > PRONTO DO PEDIDO: A FAIXA DA LOJA (16/11/2026,
 * consertos da cacada H3b do pronto pelo tempo).
 *
 * H3b-4. O tempo de preparo mora na Loja, e a Producao so o le da consulta
 * ["branch-settings"]. Quem troca a faixa na Loja (PUT /v1/storefront/config)
 * faz o servidor soltar so `kitchen.ready_clock.updated`, nunca
 * `settings.updated`. O roteador do painel relia so ["ready-clock"]: a
 * Producao aberta em outro aparelho seguia com a faixa velha ate o F5 (ou o
 * poll de 150 s). Agora o mesmo evento rele tambem ["branch-settings"], e
 * continua sem reler pedidos, cozinha e bar.
 *
 * H3b-5. Na borda minimo = maximo (1/1 e 240/240, valores que a Loja aceita)
 * a tela dizia "1 a 1 min", "Pede confirmacao aos 1." e "o cliente ve 16 a 16
 * min". Agora: uma faixa de um valor so vira "1 min", o pedido de confirmacao
 * com 1 minuto diz "com 1 min" (plural do i18next, `count`), e quando o
 * "deve estar pronto" ja e o prazo a frase diz isso numa linha so.
 *
 * O componente e o pedaco preguicoso de verdade, com o texto de verdade dos
 * dois idiomas num i18next de verdade (plural incluido). Troca-se so o
 * `useTranslation` e a instancia padrao do i18next.
 */
const require = createRequire(import.meta.url);
const i18next = require("i18next");
const {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
  useQuery,
} = require("@tanstack/react-query");
const h = React.createElement;

const i18n = i18next.createInstance();
await i18n.init({
  resources: {},
  lng: "pt-BR",
  fallbackLng: "pt-BR",
  interpolation: { escapeValue: false },
  returnNull: false,
});
let locale = "pt-BR";
const BranchReadyExtras = loadComponent(
  "components/settings/branch-tabs/BranchReadyExtras.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({ t: i18n.getFixedT(locale) }),
    },
    i18next: {
      addResourceBundle: (...args) => i18n.addResourceBundle(...args),
    },
  },
).default;
const router = loadComponent("realtime/realtime-query-router.ts");

const clean = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
function read(element) {
  const q = (selector) => element.querySelector(selector);
  return {
    fact: clean(q(".gbr-ready-fact")),
    ranges: [...element.querySelectorAll(".gbr-ready-range b")].map(clean),
    note: clean(q(".gbr-ready-note")),
  };
}

async function timeOf(values, language = "pt-BR") {
  locale = language;
  const view = await mount(BranchReadyExtras, { slot: "time", values });
  try {
    return read(view.element);
  } finally {
    await view.unmount();
    locale = "pt-BR";
  }
}

const loja = (min, max, extra = 15) => ({
  publicStorePrepMinutesMin: min,
  publicStorePrepMinutesMax: max,
  publicDeliveryExtraMinutes: extra,
});

test("H3b-4: a faixa trocada na Loja por outro aparelho chega a Producao aberta sem F5, sem reler pedidos", async () => {
  let server = loja(20, 40);
  const reads = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 600_000 } },
  });
  // Os vizinhos que nao podem reler: pedidos, cozinha e bar.
  const others = [
    ["orders", "center"],
    ["kitchen", "tickets"],
    ["bar", "tickets"],
    ["ready-clock"],
  ].map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      queryFn: async () => {
        reads.push(queryKey[0]);
        return { ok: true };
      },
    }).subscribe(() => {}),
  );
  // A Producao: a mesma consulta que o motor de Configuracoes le.
  function Producao() {
    const query = useQuery({
      queryKey: ["branch-settings"],
      queryFn: async () => {
        reads.push("branch-settings");
        return { ...server };
      },
    });
    return query.data
      ? h(BranchReadyExtras, { slot: "time", values: query.data })
      : null;
  }
  const view = await mount(Producao, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(
      () => read(view.element).fact === "Tempo de preparo da loja: 20 a 40 min",
      "a Producao nao abriu com a faixa 20 a 40",
    );
    reads.length = 0;
    // Outro aparelho grava 30/50 na Loja; aqui so chega o evento.
    server = loja(30, 50);
    await act(async () => {
      router.invalidateOperationalQueries(
        "kitchen.ready_clock.updated",
        client,
      );
    });
    await waitFor(
      () => read(view.element).fact === "Tempo de preparo da loja: 30 a 50 min",
      `a Producao aberta nao acompanhou a Loja: ${read(view.element).fact}`,
    );
    assert.deepEqual(read(view.element), {
      fact: "Tempo de preparo da loja: 30 a 50 min",
      ranges: ["30 a 50 min", "45 a 65 min"],
      note: "Pede confirmação aos 30. O prazo da loja é 50. Na entrega o cliente vê 45 a 65 min: a loja soma 15 min de rua. A cozinha não soma.",
    });
    assert.deepEqual(
      [...new Set(reads)].sort(),
      ["branch-settings", "ready-clock"],
      "o evento do relogio rele a filial e o relogio, nunca pedidos, cozinha ou bar",
    );
  } finally {
    await view.unmount();
    others.forEach((unsubscribe) => unsubscribe());
    client.clear();
  }
});

test("H3b-4: o evento do relogio junto de uma comanda rele os dois lados uma vez so", async () => {
  const reads = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 600_000 } },
  });
  const observers = [
    ["branch-settings"],
    ["ready-clock"],
    ["orders", "center"],
    ["kitchen", "tickets"],
    ["bar", "tickets"],
  ].map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      queryFn: async () => {
        reads.push(queryKey[0]);
        return { ok: true };
      },
    }).subscribe(() => {}),
  );
  try {
    await new Promise((resolve) => setTimeout(resolve, 0));
    reads.length = 0;
    router.invalidateOperationalQueries(
      ["kitchen.ticket.ready", "kitchen.ready_clock.updated"],
      client,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(reads.slice().sort(), [
      "bar",
      "branch-settings",
      "kitchen",
      "orders",
      "ready-clock",
    ]);
  } finally {
    observers.forEach((unsubscribe) => unsubscribe());
    client.clear();
  }
});

test("H3b-5: a faixa de um valor so (1/1 e 240/240) nao diz '1 a 1', 'aos 1' nem '16 a 16'", async () => {
  assert.deepEqual(await timeOf(loja(1, 1)), {
    fact: "Tempo de preparo da loja: 1 min",
    ranges: ["1 min", "16 min"],
    note: "Pede confirmação com 1 min, que já é o prazo da loja. Na entrega o cliente vê 16 min: a loja soma 15 min de rua. A cozinha não soma.",
  });
  assert.deepEqual(await timeOf(loja(240, 240)), {
    fact: "Tempo de preparo da loja: 240 min",
    ranges: ["240 min", "255 min"],
    note: "Pede confirmação aos 240, que já é o prazo da loja. Na entrega o cliente vê 255 min: a loja soma 15 min de rua. A cozinha não soma.",
  });
  // 1 minuto com prazo maior: "com 1 min", e o resto como sempre.
  assert.deepEqual(await timeOf(loja(1, 30)), {
    fact: "Tempo de preparo da loja: 1 a 30 min",
    ranges: ["1 a 30 min", "16 a 45 min"],
    note: "Pede confirmação com 1 min. O prazo da loja é 30. Na entrega o cliente vê 16 a 45 min: a loja soma 15 min de rua. A cozinha não soma.",
  });
  // Sem a folga da entrega (API antiga): so a nota da cozinha.
  assert.deepEqual(await timeOf(loja(1, 1, null)), {
    fact: "Tempo de preparo da loja: 1 min",
    ranges: ["1 min"],
    note: "Pede confirmação com 1 min, que já é o prazo da loja.",
  });
});

test("H3b-5: a faixa de sempre continua com o texto da espec (40 a 60, 55 a 75)", async () => {
  assert.deepEqual(await timeOf(loja(40, 60)), {
    fact: "Tempo de preparo da loja: 40 a 60 min",
    ranges: ["40 a 60 min", "55 a 75 min"],
    note: "Pede confirmação aos 40. O prazo da loja é 60. Na entrega o cliente vê 55 a 75 min: a loja soma 15 min de rua. A cozinha não soma.",
  });
});

test("H3b-5: em ingles, a faixa de um valor so e o minuto unico tambem saem certos", async () => {
  assert.deepEqual(await timeOf(loja(1, 1), "en-US"), {
    fact: "Store prep time: 1 min",
    ranges: ["1 min", "16 min"],
    note: "Asks for confirmation at 1 min, which is already the store deadline. On delivery the customer sees 16 min: the store adds 15 min of road. The kitchen does not add it.",
  });
  assert.deepEqual(await timeOf(loja(40, 60), "en-US"), {
    fact: "Store prep time: 40 to 60 min",
    ranges: ["40 to 60 min", "55 to 75 min"],
    note: "Asks for confirmation at 40. The store deadline is 60. On delivery the customer sees 55 to 75 min: the store adds 15 min of road. The kitchen does not add it.",
  });
});

test("H3b-5: nenhuma faixa valida da Loja (1 a 240) escreve 'N a N', 'aos 1' ou chave crua", async () => {
  const bad = [];
  for (const [min, max] of [
    [1, 1],
    [1, 2],
    [2, 2],
    [20, 20],
    [239, 240],
    [240, 240],
  ]) {
    for (const language of ["pt-BR", "en-US"]) {
      const text = Object.values(await timeOf(loja(min, max), language))
        .flat()
        .join(" | ");
      if (/\b(\d+) (?:a|to) \1 min\b/.test(text)) bad.push(`${language} ${min}/${max}: N a N -> ${text}`);
      if (/\baos 1\b/.test(text)) bad.push(`${language} ${min}/${max}: aos 1 -> ${text}`);
      if (/settingsReady\.|\{\{|NaN|undefined/.test(text)) bad.push(`${language} ${min}/${max}: cru -> ${text}`);
    }
  }
  assert.deepEqual(bad, []);
});
