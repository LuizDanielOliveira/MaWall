import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

/**
 * Prova RUNTIME da fila offline do KDS — o passe da cozinha e do bar.
 *
 * O QUE ESTA FILA EXISTE PARA IMPEDIR. Ate 09/08/2026 cada toque do passe era
 * um `fetch` direto: sem rede, morria num toast e o trabalho sumia. A cozinha e
 * o pior lugar de rede do sistema (aparelho fixo perto do forno, wifi
 * disputado) e o gesto e por prato — perder um toque significa prato que a
 * expedicao nunca ve.
 *
 * O QUE ESTES TESTES TRAVAM, e cada um ja e um jeito conhecido de a fila virar
 * um problema pior que o que resolve:
 *  1. recusa do DOMINIO nao entra na fila. "Apenas tickets OPEN podem iniciar
 *     preparo" e uma decisao do servidor; enfileirar isso faria a tela reenviar
 *     para sempre um comando ja recusado;
 *  2. o replay usa a MESMA chave de idempotencia da tentativa original — e o
 *     que faz o servidor responder o resultado em vez de repetir o efeito;
 *  3. a fila do KDS e SEPARADA da do garcom. O mesmo navegador abre as duas
 *     telas; chave compartilhada faria o flush de um posto reenviar o trabalho
 *     do outro, com a identidade de outro usuario;
 *  4. so as quatro transicoes do passe passam pela allowlist. Um item
 *     adulterado no localStorage nao vira um PATCH arbitrario com a sessao
 *     ativa.
 */

function createLocalStorageFake() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

const localStorageFake = createLocalStorageFake();
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageFake,
  configurable: true,
});

register("./testing/offline-loader-hooks.mjs", import.meta.url);

const apiStub = await import("./testing/offline-api-stub.mjs");
// Este import so resolve porque o hook do loader passou a cobrir `/src/kds/`.
// Antes de 09/08/2026 ele redirecionava apenas `/src/waiter/`, e um adapter do
// KDS recebia o modulo REAL de api — que le `import.meta.env` no topo e explode
// em Node puro, com um erro que parece bug do teste e e ausencia de dublê.
const kdsQueue = await import("../kds/offline-queue.ts");

const passeItemPronto = {
  path: "/kitchen/tickets/ticket-1/items/item-1/ready",
  method: "PATCH",
  body: {},
};

function escopo(nome) {
  const scope = {
    tenantId: `tenant-${nome}`,
    branchId: "branch-1",
    userId: `cozinheiro-${nome}`,
  };
  const scopeId = `v1:tenant=tenant-${nome}:branch=branch-1:user=cozinheiro-${nome}`;
  return {
    scope,
    queueKey: `ros-kds-offline-queue:${scopeId}`,
    deadLetterKey: `ros-kds-offline-dead-letter:${scopeId}`,
  };
}

const filaPersistida = (key) =>
  JSON.parse(localStorageFake.getItem(key) ?? "[]");

test("sem rede, o toque do passe FICA na fila em vez de sumir num toast", async () => {
  const { scope, queueKey } = escopo("sem-rede");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    // `status 0` e como `apiFetch` normaliza a rejeicao do fetch — a assinatura
    // de "nao houve resposta", que e o unico caso que vira item de fila.
    throw new apiStub.ApiError("sem rede", 0, null);
  });

  const resultado = await kdsQueue.executeKdsMutation(
    "token-1",
    scope,
    "kds.offline.itemReady",
    passeItemPronto,
  );

  assert.equal(resultado.queued, true);
  assert.equal(filaPersistida(queueKey).length, 1);
});

test("recusa do DOMINIO nao entra na fila — ela nao mascara regra de negocio", async () => {
  const { scope, queueKey } = escopo("recusa");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError(
      "Apenas tickets OPEN podem iniciar preparo",
      400,
      null,
    );
  });

  await assert.rejects(
    kdsQueue.executeKdsMutation("token-1", scope, "kds.offline.ticketStart", {
      path: "/kitchen/tickets/ticket-1/start",
      method: "PATCH",
      body: {},
    }),
  );

  assert.equal(
    filaPersistida(queueKey).length,
    0,
    "400 do dominio na fila faria a tela reenviar para sempre o que o servidor ja recusou",
  );
});

test("o replay reenvia com a MESMA chave de idempotencia da primeira tentativa", async () => {
  const { scope } = escopo("chave");
  apiStub.resetReplayCalls();
  let chaves = [];
  apiStub.setReplayImplementation((_token, _spec, idempotencyKey) => {
    chaves.push(idempotencyKey);
    if (chaves.length === 1) throw new apiStub.ApiError("sem rede", 0, null);
    return {};
  });

  await kdsQueue.executeKdsMutation(
    "token-1",
    scope,
    "kds.offline.itemReady",
    passeItemPronto,
  );
  await kdsQueue.flushKdsQueue("token-1", scope);

  assert.equal(chaves.length, 2, "houve a tentativa e o replay");
  assert.equal(
    chaves[0],
    chaves[1],
    "chave diferente no replay faria o servidor tratar como comando NOVO e repetir o efeito",
  );
});

test("a fila do KDS e SEPARADA da do garcom — mesmo navegador, duas telas", async () => {
  const { scope, queueKey } = escopo("separacao");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("sem rede", 0, null);
  });

  await kdsQueue.executeKdsMutation(
    "token-1",
    scope,
    "kds.offline.itemReady",
    passeItemPronto,
  );

  assert.equal(filaPersistida(queueKey).length, 1);
  // A chave do garcom para o MESMO escopo nao pode ter sido tocada: um flush
  // do garcom reenviaria o passe da cozinha, com outra identidade.
  const chaveDoGarcom = queueKey.replace("ros-kds-", "ros-waiter-");
  assert.equal(localStorageFake.getItem(chaveDoGarcom), null);
});

test("rota fora da allowlist NAO e enfileirada, mesmo pedindo bonito", async () => {
  const { scope, queueKey } = escopo("allowlist");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("sem rede", 0, null);
  });

  // Fechar conta e dinheiro: o passe nunca pode carregar isso para dentro da
  // fila do KDS, nem por engano de chamada.
  await assert.rejects(
    kdsQueue.executeKdsMutation("token-1", scope, "kds.offline.itemReady", {
      path: "/bills/bill-1/close",
      method: "PATCH",
      body: {},
    }),
  );

  assert.equal(filaPersistida(queueKey).length, 0);
});

test("o caminho que a TELA monta e aceito pela allowlist — nas 8 combinacoes", async () => {
  // Esta e a divergencia mais provavel desta fila: o board monta o caminho num
  // lugar e a allowlist descreve o caminho em outro. Enquanto ha rede ninguem
  // percebe — a chamada direta funciona. So sem rede o item entra na fila e e
  // recusado, e ai o trabalho ja foi feito e perdido.
  const kdsApi = await import("../kds/kds-api.ts");
  const { scope, queueKey } = escopo("wiring");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("sem rede", 0, null);
  });

  const acoes = ["start", "ready", "deliver", "itemReady"];
  let esperado = 0;
  for (const kind of ["kitchen", "bar"]) {
    for (const action of acoes) {
      const { labelKey, spec } = kdsApi.kdsPassMutation(
        kind,
        action,
        "ticket-7",
        "item-3",
      );
      await kdsQueue.executeKdsMutation("token-1", scope, labelKey, spec);
      esperado += 1;
      assert.equal(
        filaPersistida(queueKey).length,
        esperado,
        `a allowlist recusou o que a tela monta: ${kind}/${action} → ${spec.path}`,
      );
    }
  }
});

test("o passe do BAR usa a mesma fila e a mesma allowlist", async () => {
  const { scope, queueKey } = escopo("bar");
  apiStub.resetReplayCalls();
  apiStub.setReplayImplementation(() => {
    throw new apiStub.ApiError("sem rede", 0, null);
  });

  await kdsQueue.executeKdsMutation("token-1", scope, "kds.offline.ticketReady", {
    path: "/bar/tickets/ticket-9/ready",
    method: "PATCH",
    body: {},
  });

  assert.equal(filaPersistida(queueKey).length, 1);
});
