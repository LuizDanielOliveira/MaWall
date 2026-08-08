import assert from "node:assert/strict";
import test from "node:test";

import {
  BidiClient,
  BidiProtocolError,
} from "../../../../scripts/lib/webdriver-bidi-client.mjs";

/**
 * Socket falso com a superficie que o cliente usa (`addEventListener`, `send`,
 * `close`). E isto que torna o cliente de protocolo do smoke de Firefox
 * testavel sem instalar navegador nenhum: o unico jeito de exercitar
 * correlacao por `id`, erro de protocolo e queda de conexao de forma
 * DETERMINISTICA — um navegador real nunca reproduz "o socket caiu no meio do
 * terceiro comando" sob demanda.
 */
class FakeSocket {
  constructor() {
    this.sent = [];
    this.listeners = new Map();
    this.closed = false;
  }

  addEventListener(type, handler) {
    const existing = this.listeners.get(type) ?? [];
    existing.push(handler);
    this.listeners.set(type, existing);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.closed = true;
  }

  emit(type, event) {
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }

  /** Resposta de sucesso do navegador para o comando de indice `index`. */
  respond(index, result) {
    this.emit("message", {
      data: JSON.stringify({
        type: "success",
        id: this.sent[index].id,
        result,
      }),
    });
  }

  fail(index, error, message) {
    this.emit("message", {
      data: JSON.stringify({
        type: "error",
        id: this.sent[index].id,
        error,
        message,
      }),
    });
  }
}

test("cada comando sai enquadrado com id, metodo e params", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const promise = client.send("browsingContext.navigate", {
    context: "ctx-1",
    url: "http://127.0.0.1:1/login",
    wait: "complete",
  });
  socket.respond(0, { navigation: "nav-1" });

  assert.deepEqual(socket.sent[0], {
    id: 1,
    method: "browsingContext.navigate",
    params: {
      context: "ctx-1",
      url: "http://127.0.0.1:1/login",
      wait: "complete",
    },
  });
  assert.deepEqual(await promise, { navigation: "nav-1" });
});

test("respostas fora de ordem vao para o comando certo", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const first = client.send("script.evaluate", { expression: "1" });
  const second = client.send("script.evaluate", { expression: "2" });

  // O navegador responde o SEGUNDO antes do primeiro — legitimo em BiDi, e a
  // razao de a correlacao ser por `id` e nao por ordem de chegada.
  socket.respond(1, { result: { type: "string", value: "segundo" } });
  socket.respond(0, { result: { type: "string", value: "primeiro" } });

  assert.equal((await first).result.value, "primeiro");
  assert.equal((await second).result.value, "segundo");
});

test("erro de protocolo vira excecao nomeando comando e codigo", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const promise = client.send("browsingContext.setViewport", { context: "c" });
  socket.fail(0, "unknown command", "browsingContext.setViewport");

  const error = await promise.then(
    () => null,
    (caught) => caught,
  );

  assert.ok(error instanceof BidiProtocolError);
  assert.equal(error.method, "browsingContext.setViewport");
  assert.match(error.message, /unknown command/);
});

test("evento sem id nunca resolve um comando pendente", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  let settled = false;
  const promise = client.send("script.evaluate", {}).then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );

  socket.emit("message", {
    data: JSON.stringify({
      type: "event",
      method: "log.entryAdded",
      params: { level: "warn" },
    }),
  });
  await new Promise((resolvePromise) => setImmediate(resolvePromise));
  assert.equal(settled, false);

  socket.respond(0, { result: { type: "string", value: "ok" } });
  await promise;
  assert.equal(settled, true);
});

test("mensagem ilegivel nao derruba o cliente", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const promise = client.send("session.new", {});
  socket.emit("message", { data: "<html>proxy no meio do caminho</html>" });
  socket.respond(0, { sessionId: "s-1" });

  assert.deepEqual(await promise, { sessionId: "s-1" });
});

/**
 * O caso que motiva o listener de `close`: sem ele, um Firefox que morre no
 * meio da matriz deixa cada comando pendente esperando o proprio timeout, e o
 * gate leva minutos para dizer "o navegador caiu".
 */
test("queda do socket rejeita TODO comando pendente na hora", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const first = client.send("script.evaluate", {});
  const second = client.send("browsingContext.close", {});
  socket.emit("close", {});

  for (const [promise, method] of [
    [first, "script.evaluate"],
    [second, "browsingContext.close"],
  ]) {
    const error = await promise.then(
      () => null,
      (caught) => caught,
    );
    assert.match(error.message, new RegExp(`WEB_BIDI_SOCKET_CLOSED:${method}`));
  }
});

test("comando sem resposta estoura com o nome do comando", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const error = await client
    .send("browsingContext.create", { type: "tab" }, 20)
    .then(
      () => null,
      (caught) => caught,
    );

  assert.match(error.message, /WEB_BIDI_TIMEOUT:browsingContext\.create/);
});

test("resposta atrasada depois do timeout nao explode nem resolve nada", async () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  const promise = client.send("script.evaluate", {}, 20);
  await promise.catch(() => {});
  // O navegador responde tarde: o cliente ja desistiu. Isso nao pode lancar
  // dentro do handler de mensagem, senao vira um `unhandledrejection` que
  // derruba o gate por um comando que ja foi contabilizado.
  assert.doesNotThrow(() =>
    socket.respond(0, { result: { type: "string", value: "tarde" } }),
  );
});

test("close limpa os timers pendentes e fecha o socket", () => {
  const socket = new FakeSocket();
  const client = new BidiClient(socket);

  client.send("script.evaluate", {}, 50).catch(() => {});
  client.close();

  assert.equal(socket.closed, true);
  assert.equal(client.pending.size, 0);
});

test("close sobrevive a um socket que ja morreu com o navegador", () => {
  const socket = new FakeSocket();
  socket.close = () => {
    throw new Error("socket ja fechado pelo processo morto");
  };
  const client = new BidiClient(socket);

  assert.doesNotThrow(() => client.close());
});
