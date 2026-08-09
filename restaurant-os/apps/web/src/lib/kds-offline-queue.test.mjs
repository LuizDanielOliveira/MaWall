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
 *  2. o replay reenvia com a MESMA chave de idempotencia da tentativa original;
 *  3. a fila do KDS e SEPARADA da do garcom. O mesmo navegador abre as duas
 *     telas; chave compartilhada faria o flush de um posto reenviar o trabalho
 *     do outro, com a identidade de outro usuario;
 *  4. so as quatro transicoes do passe passam pela allowlist. Um item
 *     adulterado no localStorage nao vira um PATCH arbitrario com a sessao
 *     ativa.
 *
 * O QUE A CHAVE DE IDEMPOTENCIA NAO FAZ, e a primeira versao deste arquivo
 * afirmava que fazia: nas QUATRO rotas do passe ela nao protege nada, porque
 * elas carregam `@SkipHttpIdempotency` (kitchen.controller.ts / bar.controller.ts)
 * — o interceptor nem olha o cabecalho. Foi uma decisao deliberada: o 4xx do
 * passe e o resultado NORMAL de dois cozinheiros disputando o mesmo cartao, e
 * cada um deixava uma chave ambigua permanente contando para o teto de 10.000
 * que trava o registro de pagamento da conta inteira.
 *
 * Quem torna o replay seguro e o SERVIDOR: trava por ticket dentro da transacao
 * mais `jaCumprido` (kitchen.service.ts), que responde sucesso vazio quando o
 * ticket ja esta no estado pedido. A chave continua sendo reenviada porque e o
 * contrato do kernel e porque vale para qualquer rota que volte a honra-la —
 * mas ela nao e a protecao aqui, e chamar ela de protecao esconderia onde a
 * protecao realmente mora.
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
  let tentativas = 0;
  apiStub.setReplayImplementation(() => {
    tentativas += 1;
    if (tentativas === 1) throw new apiStub.ApiError("sem rede", 0, null);
    return {};
  });

  await kdsQueue.executeKdsMutation(
    "token-1",
    scope,
    "kds.offline.itemReady",
    passeItemPronto,
  );
  await kdsQueue.flushKdsQueue("token-1", scope);

  // A chave sai de `replayCalls()`, e NAO dos argumentos da implementacao.
  //
  // A primeira versao deste teste lia `(_token, _spec, idempotencyKey)` e
  // passava por engano: o stub chama a implementacao com UM UNICO argumento —
  // o objeto `{token, spec, idempotencyKey}` (offline-api-stub.mjs) — entao o
  // terceiro parametro era sempre `undefined`, e a assercao comparava
  // `undefined` com `undefined`. Ela teria passado ate se o adapter gerasse uma
  // chave nova a cada reenvio, que e exatamente o que ela existe para impedir.
  const chamadas = apiStub.replayCalls();
  assert.equal(chamadas.length, 2, "houve a tentativa e o replay");
  // Guarda contra a assercao vazia voltar: chave ausente reprova aqui.
  assert.ok(
    typeof chamadas[0].idempotencyKey === "string" &&
      chamadas[0].idempotencyKey.length > 0,
    "sem chave nao ha o que comparar — a assercao abaixo seria vazia",
  );
  assert.equal(
    chamadas[0].idempotencyKey,
    chamadas[1].idempotencyKey,
    "chave nova no replay quebraria o contrato do kernel e qualquer rota que ainda honre o cabecalho",
  );
});

test("a fila do KDS e SEPARADA da do garcom — mesmo navegador, duas telas", async () => {
  // AS DUAS FILAS SAO CARREGADAS DE VERDADE neste processo.
  //
  // A primeira versao deste teste so conferia que a chave `ros-waiter-*` estava
  // ausente — e ela estava ausente porque o modulo do garcom NUNCA era
  // importado. Provava que um modulo que nao roda nao escreve, o que e verdade
  // sobre qualquer modulo do repositorio e nada diz sobre separacao.
  const filaDoGarcom = await import("../waiter/offline-queue.ts");
  const { scope, queueKey } = escopo("separacao");
  const chaveDoGarcom = queueKey.replace("ros-kds-", "ros-waiter-");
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
  // O MESMO escopo — mesmo tenant, mesma filial, mesmo usuario — pelo garcom.
  await filaDoGarcom.executeOfflineMutation(
    "token-1",
    scope,
    "waiter.offline.tableStatus",
    {
      path: "/tables/mesa-1/status",
      method: "PATCH",
      // `reason` vai junto porque a allowlist do garcom exige texto seguro no
      // campo — omiti-lo faz `validateInput` recusar antes de enfileirar.
      body: { status: "DIRTY", reason: "mesa liberada" },
    },
  );

  const noKds = filaPersistida(queueKey);
  const noGarcom = filaPersistida(chaveDoGarcom);
  assert.equal(noKds.length, 1, "o toque do passe ficou na fila do KDS");
  assert.equal(noGarcom.length, 1, "a acao do garcom ficou na fila DELE");
  // O que importa nao e a contagem, e o CONTEUDO: cada fila guardou o seu.
  assert.match(noKds[0].spec.path, /^\/kitchen\/tickets\//);
  assert.match(noGarcom[0].spec.path, /^\/tables\//);

  // E o flush de um posto nao pode carregar o trabalho do outro: esvaziar a
  // fila do garcom deixa a do KDS intacta.
  apiStub.setReplayImplementation(() => ({}));
  await filaDoGarcom.flushOfflineQueue("token-1", scope);
  assert.equal(filaPersistida(chaveDoGarcom).length, 0, "o garcom esvaziou");
  assert.equal(
    filaPersistida(queueKey).length,
    1,
    "o passe da cozinha continua guardado — flush de um posto nao mexe no outro",
  );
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
