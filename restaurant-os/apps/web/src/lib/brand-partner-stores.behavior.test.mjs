import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * DESLIGAR A MARCA E FECHAR O IFOOD, COM O CODIGO REAL.
 *
 * A chave, as notas, o comando com o mapa de tentativas e o cliente da API sao
 * os de verdade; so o `apiFetch` e a sessao sao dublês. E isso que permite
 * medir o que importa: a ordem das duas chamadas, a nota quando a segunda se
 * perde, o botao de repetir e, principalmente, a `Idempotency-Key` que sai.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const LOJA = {
  publicId: "pub-a",
  displayName: "Dom Vitorio Centro",
  provider: "ifood",
};
const MARCA = {
  id: "b1",
  name: "Dom Vitorio",
  slug: "dom-vitorio",
  isActive: true,
  partnerStores: [LOJA],
};
const PATCH = "PATCH /v1/storefront/brands/b1";
const FECHAR = "POST /v1/storefront/brands/b1/partner-stores/close";
const REABRIR = "POST /v1/storefront/brands/b1/partner-stores/reopen";

/** O "servidor": cada rota responde pela fila; sem fila, a resposta padrao. */
const servidor = { chamadas: [], filas: new Map() };

function responde(rota, ...respostas) {
  servidor.filas.set(rota, respostas);
}

const linha = (extra = {}) => ({
  ...LOJA,
  done: true,
  until: null,
  pausedByOther: false,
  error: null,
  ...extra,
});

async function apiFetch(path, options = {}) {
  const rota = `${options.method ?? "GET"} ${path}`;
  servidor.chamadas.push({
    rota,
    chave: options.idempotencyKey,
    corpo: options.body,
  });
  const resposta = servidor.filas.get(rota)?.shift();
  if (resposta instanceof Error) throw resposta;
  if (resposta !== undefined) return resposta;
  if (rota === PATCH) return { ...MARCA };
  return { partnerStores: [linha()] };
}

const t = (key, values) =>
  values ? `${key} ${JSON.stringify(values)}` : key;

const lente = { activeBrand: MARCA, brands: [MARCA] };
const motor = {
  token: "tok",
  canManage: true,
  update: { isPending: false, mutate() {} },
  data: { enabled: true },
  mainData: { enabled: true },
};
const sessao = {
  user: { id: "u1" },
  sessionVersion: 1,
  authorizationIdentity: "x",
};
const stubs = {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./api": { apiFetch },
  "../../../../lib/brand-lens": {
    MAIN_STORE_ID: "none",
    useBrandLens: () => lente,
  },
  "../engine-context": { useStorefrontEngine: () => motor },
  "../signals": { hasStoreAddress: () => true },
  "../../../../ui/formatters": { formatMonthDay: (value) => `dia(${value})` },
  "../../auth/use-auth": { useAuth: () => sessao },
  "../../lib/authorization-session": { authorizationFingerprint: () => "fp" },
  "../../lib/operator-error": {
    operatorErrorMessage: (_cause, _t, fallback) => fallback,
  },
  "../../lib/authentication-transition": {
    authenticationContextReady: () => true,
    onAuthenticationTransition: () => () => undefined,
  },
};

const { useAirSwitch, partnerOutcomeKey } = loadComponent(
  "components/settings/storefront/home/use-air-switch.ts",
  stubs,
);
const { AirNotes, BrandPartnerNotes } = loadComponent(
  "components/settings/storefront/home/AirSwitch.tsx",
  stubs,
);

/*
 * `gcTime: Infinity`: o padrao guardaria a nota num timer de 5 min que prende o
 * processo do teste, e `0` a apagaria antes de a nota ler.
 */
function novoCliente(t2) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  t2.after(() => client.clear());
  return client;
}

/** A chave de verdade, com as notas embaixo: o que Inicio e jornada montam. */
async function montarChave(t2) {
  servidor.chamadas = [];
  servidor.filas = new Map();
  const client = novoCliente(t2);
  const estado = { air: null };
  function Painel() {
    estado.air = useAirSwitch();
    return React.createElement(AirNotes, { air: estado.air });
  }
  const tela = await mount(Painel, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t2.after(() => tela.unmount());
  async function gesto(fn) {
    await act(async () => {
      fn(estado.air);
    });
    await flush();
    await flush();
  }
  return {
    client,
    tela,
    desligar: (closeIfood = true) =>
      gesto((air) => air.confirmOff({ closeIfood })),
    religar: () => gesto((air) => air.onToggle(true)),
    get air() {
      return estado.air;
    },
  };
}

const rotas = () => servidor.chamadas.map((chamada) => chamada.rota);
const chaves = (rota) =>
  servidor.chamadas
    .filter((chamada) => chamada.rota === rota)
    .map((chamada) => chamada.chave);
const botao = (tela) => tela.element.querySelector("button.sfx-field__retry");

test("desligar com a caixa grava a marca primeiro, e so depois chama a rota de fechar", async (t2) => {
  const h = await montarChave(t2);
  responde(FECHAR, {
    partnerStores: [linha({ until: "2026-11-12T12:00:00.000Z" })],
  });

  await h.desligar();

  assert.deepEqual(rotas(), [PATCH, FECHAR]);
  // O PATCH leva so a marca: nada de fechar dentro da transacao do recibo.
  assert.deepEqual(servidor.chamadas[0].corpo, { isActive: false });
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodClosedUntil/);
  assert.match(h.tela.element.textContent, /dia\(2026-11-12/);
  assert.equal(botao(h.tela), null);
});

test("desligar sem a caixa nao fala com o iFood e nao deixa nota", async (t2) => {
  const h = await montarChave(t2);

  await h.desligar(false);

  assert.deepEqual(rotas(), [PATCH]);
  assert.equal(h.tela.element.textContent, "");
});

test("religar reabre sem perguntar, pela rota de reabrir", async (t2) => {
  const h = await montarChave(t2);

  await h.religar();

  assert.deepEqual(rotas(), [PATCH, REABRIR]);
  assert.deepEqual(servidor.chamadas[0].corpo, { isActive: true });
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodReopened/);
});

test("marca que nao gravou nao chama o iFood: a recusa aparece e nao ha nota dele", async (t2) => {
  const h = await montarChave(t2);
  responde(PATCH, new Error("recusado"));

  await h.desligar();

  assert.deepEqual(rotas(), [PATCH]);
  assert.match(h.tela.element.textContent, /storefrontV5\.admin\.failed/);
  assert.doesNotMatch(h.tela.element.textContent, /ifood/i);
});

test("marca gravada e fechamento perdido na rede: a nota diz que nao fechou, e repetir chama so a rota de fechar", async (t2) => {
  const h = await montarChave(t2);
  responde(FECHAR, new Error("socket hang up"));

  await h.desligar();

  // Nunca some em silencio, e o aviso generico nao esconde a nota.
  assert.deepEqual(rotas(), [PATCH, FECHAR]);
  assert.equal(h.air.error, null);
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodNotClosed/);
  assert.match(h.tela.element.textContent, /Dom Vitorio Centro/);
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodNoAnswer/);
  assert.doesNotMatch(h.tela.element.textContent, /storefrontV5\.admin\.failed/);
  assert.equal(botao(h.tela)?.textContent, "shell.brand.ifoodRetryClose");

  servidor.chamadas = [];
  responde(FECHAR, {
    partnerStores: [linha({ until: "2026-11-12T12:00:00.000Z" })],
  });
  await click(botao(h.tela));
  await flush();

  assert.deepEqual(rotas(), [FECHAR]);
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodClosedUntil/);
  assert.equal(botao(h.tela), null);
});

test("a lista so atualiza depois das duas chamadas: atualizar desmontaria a tela com o iFood em voo", async (t2) => {
  const h = await montarChave(t2);
  const invalidadas = [];
  const original = h.client.invalidateQueries.bind(h.client);
  h.client.invalidateQueries = (filtro) => {
    invalidadas.push(filtro.queryKey[0]);
    return original(filtro);
  };
  const fechamento = deferred();
  responde(FECHAR, fechamento.promise);

  await h.desligar();

  // A marca ja gravou e o iFood ainda nao respondeu.
  assert.deepEqual(rotas(), [PATCH, FECHAR]);
  assert.deepEqual(invalidadas, []);

  await act(async () => {
    fechamento.resolve({ partnerStores: [linha()] });
  });
  await flush();
  assert.deepEqual(invalidadas, ["storefront-brands"]);
});

test("tela desmontada com o fechamento em voo: a nota fica no cache dizendo que nao fechou", async (t2) => {
  const h = await montarChave(t2);
  const fechamento = deferred();
  responde(FECHAR, fechamento.promise);

  await h.desligar();
  await h.tela.unmount();
  await act(async () => {
    fechamento.resolve({ partnerStores: [linha()] });
  });
  await flush();

  // A resposta nao vale mais para esta tela; quem monta depois le a nota.
  const nota = h.client.getQueryData(partnerOutcomeKey("b1"));
  assert.equal(nota.closing, true);
  assert.deepEqual(
    nota.stores.map((store) => [store.publicId, store.done, store.error]),
    [["pub-a", false, null]],
  );
});

test("repetir so o que falhou nao desfaz a linha da loja que ja tinha fechado", async (t2) => {
  const OUTRA = { ...LOJA, publicId: "pub-b", displayName: "Dom Vitorio Norte" };
  const h = await montarChave(t2);
  responde(FECHAR, {
    partnerStores: [
      linha({ until: "2026-11-12T12:00:00.000Z" }),
      { ...linha(), ...OUTRA, done: false, error: "o iFood recusou" },
    ],
  });
  await h.desligar();

  responde(FECHAR, new Error("sem rede"));
  await click(botao(h.tela));
  await flush();

  const nota = h.client.getQueryData(partnerOutcomeKey("b1"));
  assert.deepEqual(
    nota.stores.map((store) => [store.publicId, store.done]),
    [
      ["pub-a", true],
      ["pub-b", false],
    ],
  );
});

test("religar em ~70 s da 409: a nota traz Tentar de novo, e ele chama so a rota de reabrir", async (t2) => {
  const h = await montarChave(t2);
  responde(REABRIR, {
    partnerStores: [
      linha({
        done: false,
        error: "pausa recém-criada; tente em instantes",
      }),
    ],
  });

  await h.religar();

  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodNotReopened/);
  assert.match(h.tela.element.textContent, /pausa recém-criada/);
  assert.equal(botao(h.tela)?.textContent, "shell.brand.ifoodRetryReopen");

  servidor.chamadas = [];
  await click(botao(h.tela));
  await flush();

  assert.deepEqual(rotas(), [REABRIR]);
  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodReopened/);
  assert.equal(botao(h.tela), null);
});

test("repetir que falha de novo continua avisando, e o botao segue la", async (t2) => {
  const h = await montarChave(t2);
  responde(REABRIR, new Error("sem rede"), new Error("sem rede"));

  await h.religar();
  await click(botao(h.tela));
  await flush();

  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodNotReopened/);
  assert.equal(botao(h.tela)?.disabled, false);
});

test('pausa que nao e nossa: diz ate quando, e nunca "reaberto"', async (t2) => {
  const h = await montarChave(t2);
  responde(REABRIR, {
    partnerStores: [
      linha({ until: "2026-11-06T22:00:00.000Z", pausedByOther: true }),
    ],
  });

  await h.religar();

  assert.match(h.tela.element.textContent, /shell\.brand\.ifoodStillPaused /);
  assert.match(h.tela.element.textContent, /dia\(2026-11-06/);
  assert.doesNotMatch(h.tela.element.textContent, /ifoodReopened/);
  assert.equal(botao(h.tela), null);
});

test('pausa que nao e nossa, sem fim legivel: sem data, e nunca "reaberto"', async (t2) => {
  const h = await montarChave(t2);
  responde(REABRIR, {
    partnerStores: [linha({ until: null, pausedByOther: true })],
  });

  await h.religar();

  assert.match(h.tela.element.textContent, /ifoodStillPausedOpen/);
  assert.doesNotMatch(h.tela.element.textContent, /ifoodReopened/);
});

test("em Marcas a mesma nota repete pela mesma rota", async (t2) => {
  servidor.chamadas = [];
  servidor.filas = new Map();
  const client = novoCliente(t2);
  client.setQueryData(partnerOutcomeKey("b1"), {
    closing: true,
    stores: [linha({ done: false, error: "o iFood recusou; veja Integrações" })],
  });
  const tela = await mount(BrandPartnerNotes, { brandId: "b1" }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  t2.after(() => tela.unmount());

  assert.equal(botao(tela)?.textContent, "shell.brand.ifoodRetryClose");
  responde(FECHAR, {
    partnerStores: [linha({ until: "2026-11-12T12:00:00.000Z" })],
  });
  await click(botao(tela));
  await flush();

  assert.deepEqual(rotas(), [FECHAR]);
  assert.match(tela.element.textContent, /shell\.brand\.ifoodClosedUntil/);
});

/*
 * O CICLO. O recibo do PATCH e por chave: reaproveitar a chave de um desligar
 * antigo faz o servidor devolver o recibo velho sem gravar nada, com a marca no
 * ar e a tela achando que ela saiu.
 */
test("fechar, religar e fechar de novo nunca reaproveita chave", async (t2) => {
  const h = await montarChave(t2);

  await h.desligar();
  await h.religar();
  await h.desligar();

  const patches = chaves(PATCH);
  const fechamentos = chaves(FECHAR);
  assert.equal(patches.length, 3);
  assert.equal(new Set(patches).size, 3);
  assert.equal(fechamentos.length, 2);
  assert.equal(new Set(fechamentos).size, 2);
  for (const chave of [...patches, ...fechamentos]) {
    assert.match(chave, /^[0-9a-f-]{36}$/);
  }
});

test("desligar perdido na rede, religar e desligar: o UUID velho nao volta", async (t2) => {
  const h = await montarChave(t2);
  // A resposta se perdeu: o servidor pode ter gravado e guardado o recibo.
  responde(PATCH, new Error("socket hang up"));

  await h.desligar();
  await h.religar();
  await h.desligar();

  const [perdida, religar, novaTentativa] = chaves(PATCH);
  assert.notEqual(novaTentativa, perdida);
  assert.notEqual(novaTentativa, religar);
});

test("fechamento perdido na rede, religar e fechar: a chave tambem muda", async (t2) => {
  const h = await montarChave(t2);
  responde(FECHAR, new Error("socket hang up"));

  await h.desligar();
  await h.religar();
  await h.desligar();

  const [perdida, novaTentativa] = chaves(FECHAR);
  assert.notEqual(novaTentativa, perdida);
});

test("repetir o MESMO gesto depois de perder a resposta mantem a chave: e para isso que ela existe", async (t2) => {
  const h = await montarChave(t2);
  responde(PATCH, new Error("socket hang up"));

  await h.desligar();
  await h.desligar();

  const [primeira, repetida] = chaves(PATCH);
  assert.equal(repetida, primeira);
});
