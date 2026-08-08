import assert from "node:assert/strict";
import test from "node:test";

import { createLocaleRegistry } from "../i18n/locale-registry.js";

/**
 * A CORRIDA, exercitada. O defeito real foi encontrado pelo smoke de jornada em
 * navegador (`scripts/check-web-journey-smoke.mjs`): com a filial em `en-US`, a
 * tela do garçom ficava PRESA misturada — núcleo em inglês, parte `waiter` em
 * português — porque a troca de idioma acontecia enquanto a parte ainda estava
 * em voo, e a parte em voo era registrada no idioma antigo.
 *
 * Aqui a corrida é reproduzida com carregadores controlados: `waiter` começa a
 * carregar, o idioma troca no meio, e só então a promessa resolve.
 *
 * A JANELA TEM DUAS PONTAS, e a primeira correção só fechou uma. A troca de
 * idioma é um INTERVALO — `setAppLanguage` prepara o catálogo e só depois chama
 * `changeLanguage` —, durante o qual `i18n.language` ainda é o idioma velho.
 * Uma rota lazy aberta nesse intervalo comparava com o idioma ATIVO, concluía
 * "nada mudou" e se registrava só no idioma velho: mesma tela presa misturada,
 * mesmo silêncio no console. Os testes marcados PONTA (B) abaixo cobrem isso.
 */

function harness() {
  const events = [];
  const pendings = new Map();
  let locale = "pt-BR";

  const registry = createLocaleRegistry({
    loadBundle: (target, part) => {
      const key = `${target}:${part ?? "core"}`;
      events.push(`load ${key}`);
      return new Promise((resolvePromise) => {
        pendings.set(key, () => resolvePromise({ key }));
      });
    },
    applyBundle: (target, bundle, part) => {
      events.push(`apply ${target}:${part ?? "core"}`);
      assert.equal(bundle.key, `${target}:${part ?? "core"}`);
    },
    activeLocale: () => locale,
  });

  return {
    registry,
    events,
    settle(key) {
      const resolvePending = pendings.get(key);
      assert.ok(
        resolvePending,
        `nada em voo para ${key} (em voo: ${[...pendings.keys()].join(", ")})`,
      );
      pendings.delete(key);
      resolvePending();
      return Promise.resolve();
    },
    pending: () => [...pendings.keys()].sort(),
    switchTo(next) {
      locale = next;
    },
  };
}

const flush = () =>
  new Promise((resolvePromise) => setTimeout(resolvePromise, 0));

test("parte pedida durante a troca de idioma chega nos DOIS idiomas", async () => {
  const world = harness();

  // 1. A rota do garçom pede a parte; ela fica em voo (chunk lento).
  const partPromise = world.registry.ensurePart("waiter");
  await flush();
  assert.deepEqual(world.pending(), ["pt-BR:waiter"]);

  // 2. As configurações da filial chegam e mandam trocar para en-US. A parte
  //    ainda NÃO carregou — era exatamente aqui que a versão anterior decidia
  //    "nenhuma parte aberta" e deixava o idioma novo sem a parte.
  //    O núcleo vem primeiro (ver `prepareLocale`), a parte logo atrás.
  const preparePromise = world.registry.prepareLocale("en-US");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:core", "pt-BR:waiter"]);

  await world.settle("en-US:core");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:waiter", "pt-BR:waiter"]);
  await world.settle("en-US:waiter");
  await preparePromise;

  // 3. A troca efetiva acontece e só então a parte em voo resolve.
  world.switchTo("en-US");
  await world.settle("pt-BR:waiter");
  await partPromise;

  const state = world.registry.state();
  assert.ok(
    state.loaded.includes("en-US:waiter"),
    `a parte do idioma ativo não foi carregada: ${JSON.stringify(state)}`,
  );
  assert.deepEqual(state.inFlight, []);
});

test("PONTA (B): parte pedida DEPOIS do prepare, e que resolve ANTES do changeLanguage, chega nos DOIS idiomas", async () => {
  const world = harness();

  // 1. A filial responde `en-US` e a troca começa. `requested` está VAZIO: não
  //    há retrato que possa incluir uma parte que ainda nem foi pedida.
  const preparePromise = world.registry.prepareLocale("en-US");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:core"]);
  await world.settle("en-US:core");
  await preparePromise;

  // 2. O usuário navega para Relatórios. O idioma ATIVO ainda é pt-BR — o
  //    `changeLanguage` roda depois do prepare, e ele ainda não rodou. Era aqui
  //    que a parte se registrava só em pt-BR e travava a tela misturada.
  const partPromise = world.registry.ensurePart("reports");
  await flush();
  assert.deepEqual(world.pending(), ["pt-BR:reports"]);

  // 3. A parte resolve — ainda antes da troca efetivar.
  await world.settle("pt-BR:reports");
  await flush();
  assert.deepEqual(
    world.pending(),
    ["en-US:reports"],
    "a parte precisa ter sido pedida também no idioma de DESTINO",
  );
  await world.settle("en-US:reports");
  await partPromise;

  // 4. Só agora a troca efetiva, como em `setAppLanguage`.
  world.switchTo("en-US");
  world.registry.commitLocale("en-US");

  const state = world.registry.state();
  assert.ok(
    state.loaded.includes("en-US:reports"),
    `a parte ficou presa no idioma antigo: ${JSON.stringify(state)}`,
  );
  assert.deepEqual(state.inFlight, []);
  assert.equal(state.targetLocale, null);
});

test("PONTA (B): parte pedida enquanto o prepare carrega as OUTRAS partes entra no mesmo lote", async () => {
  const world = harness();

  // O app do garçom já está aberto: `waiter` é uma parte pedida e carregada.
  const waiterPromise = world.registry.ensurePart("waiter");
  await flush();
  await world.settle("pt-BR:waiter");
  await waiterPromise;

  // A filial responde `en-US`. O núcleo vai primeiro; as partes vêm atrás.
  const preparePromise = world.registry.prepareLocale("en-US");
  let prepareDone = false;
  void preparePromise.then(() => {
    prepareDone = true;
  });
  await flush();
  assert.deepEqual(world.pending(), ["en-US:core"]);
  await world.settle("en-US:core");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:waiter"]);

  // AGORA a rota de Relatórios abre — depois do retrato que a versão anterior
  // tirava da lista de pedidas, e com o lote de partes ainda em voo.
  const reportsPromise = world.registry.ensurePart("reports");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:waiter", "pt-BR:reports"]);

  await world.settle("en-US:waiter");
  await flush();
  assert.equal(
    prepareDone,
    false,
    "trocar o idioma antes de a parte nova chegar é exatamente a tela misturada",
  );
  assert.deepEqual(
    world.pending(),
    ["en-US:reports", "pt-BR:reports"],
    "o laço do prepare precisa enxergar a parte que apareceu depois do retrato",
  );

  await world.settle("en-US:reports");
  await preparePromise;
  assert.equal(prepareDone, true);

  // Só então a troca efetiva, e a parte antiga em voo resolve depois dela.
  world.switchTo("en-US");
  world.registry.commitLocale("en-US");
  await world.settle("pt-BR:reports");
  await reportsPromise;

  const state = world.registry.state();
  assert.ok(state.loaded.includes("en-US:reports"), JSON.stringify(state));
  assert.ok(state.loaded.includes("en-US:waiter"), JSON.stringify(state));
  assert.deepEqual(state.inFlight, []);
});

test("commitLocale devolve a decisão ao idioma ativo, e trocas encavaladas não se derrubam", async () => {
  const world = harness();

  const first = world.registry.prepareLocale("en-US");
  await flush();
  await world.settle("en-US:core");
  await first;

  // Uma SEGUNDA troca começa antes de a primeira ser confirmada.
  const second = world.registry.prepareLocale("pt-BR");
  assert.equal(world.registry.state().targetLocale, "pt-BR");

  // O commit atrasado da PRIMEIRA não pode apagar o destino da segunda.
  world.registry.commitLocale("en-US");
  assert.equal(world.registry.state().targetLocale, "pt-BR");

  await flush();
  await world.settle("pt-BR:core");
  await second;
  world.registry.commitLocale("pt-BR");
  assert.equal(world.registry.state().targetLocale, null);

  // Sem troca em curso, uma parte nova carrega UMA vez só — o destino volta a
  // ser o idioma ativo, sem alvo fantasma sobrando de uma troca já encerrada.
  const partPromise = world.registry.ensurePart("brain");
  await flush();
  assert.deepEqual(world.pending(), ["pt-BR:brain"]);
  await world.settle("pt-BR:brain");
  await partPromise;
  assert.deepEqual(
    world.events.filter(
      (entry) => entry.startsWith("load ") && entry.endsWith(":brain"),
    ),
    ["load pt-BR:brain"],
  );
});

test("parte pedida ANTES da troca é recarregada no idioma novo", async () => {
  const world = harness();

  const first = world.registry.ensurePart("waiter");
  await flush();
  await world.settle("pt-BR:waiter");
  await first;

  const preparePromise = world.registry.prepareLocale("en-US");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:core"]);
  await world.settle("en-US:core");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:waiter"]);
  await world.settle("en-US:waiter");
  await preparePromise;

  assert.deepEqual(world.registry.state().loaded, [
    "en-US:core",
    "en-US:waiter",
    "pt-BR:waiter",
  ]);
});

test("se o idioma trocar DEPOIS do carregamento, a parte do idioma atual entra", async () => {
  const world = harness();

  const partPromise = world.registry.ensurePart("waiter");
  await flush();
  // A troca acontece enquanto a parte está em voo e ninguém chamou prepare.
  world.switchTo("en-US");
  await world.settle("pt-BR:waiter");
  await flush();
  assert.deepEqual(world.pending(), ["en-US:waiter"]);
  await world.settle("en-US:waiter");
  await partPromise;

  assert.ok(world.registry.state().loaded.includes("en-US:waiter"));
});

test("pedidos simultâneos da mesma parte carregam uma vez só", async () => {
  const world = harness();

  const both = Promise.all([
    world.registry.ensurePart("waiter"),
    world.registry.ensurePart("waiter"),
  ]);
  await flush();
  assert.deepEqual(
    world.events.filter((entry) => entry === "load pt-BR:waiter").length,
    1,
  );
  await world.settle("pt-BR:waiter");
  await both;
  assert.deepEqual(world.registry.state().loaded, ["pt-BR:waiter"]);
});

test("carregar de novo o que já está carregado não repete trabalho", async () => {
  const world = harness();

  const first = world.registry.ensureCore("pt-BR");
  await flush();
  await world.settle("pt-BR:core");
  await first;
  await world.registry.ensureCore("pt-BR");

  assert.equal(
    world.events.filter((entry) => entry === "load pt-BR:core").length,
    1,
  );
});

test("uma falha de carregamento não deixa a chave marcada como carregada", async () => {
  let shouldFail = true;
  const registry = createLocaleRegistry({
    loadBundle: () =>
      shouldFail
        ? Promise.reject(new Error("chunk indisponível"))
        : Promise.resolve({}),
    applyBundle: () => {},
    activeLocale: () => "pt-BR",
  });

  await assert.rejects(
    () => registry.ensureCore("pt-BR"),
    /chunk indisponível/,
  );
  assert.deepEqual(registry.state().loaded, []);
  assert.deepEqual(registry.state().inFlight, []);

  // Uma nova tentativa precisa CHAMAR o carregador de novo: se a falha ficasse
  // memoizada, um chunk que voltou a existir nunca mais seria pedido.
  shouldFail = false;
  await registry.ensureCore("pt-BR");
  assert.deepEqual(registry.state().loaded, ["pt-BR:core"]);
});
