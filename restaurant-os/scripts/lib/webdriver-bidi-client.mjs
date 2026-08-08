/**
 * Cliente WebDriver BiDi minimo — o protocolo que o Firefox realmente fala
 * hoje, e o gemeo do cliente CDP cru que o gate de Chromium usa.
 *
 * POR QUE NAO PLAYWRIGHT/PUPPETEER. O gate de Chromium
 * (`check-web-browser-quality.mjs`) ja fala CDP direto sobre o `WebSocket`
 * nativo do Node, sem nenhuma dependencia. Trazer um driver completo para o
 * workspace custaria um download de navegador por run de CI e uma arvore de
 * dependencia inteira para substituir estas ~90 linhas — num repositorio onde
 * `pnpm audit` bloqueia moderate-or-higher e cada dependencia nova e uma
 * superficie a mais.
 *
 * O SOCKET E INJETAVEL de proposito: e isso que permite provar o
 * enquadramento, a correlacao por `id`, a propagacao de erro de protocolo e o
 * comportamento no fechamento SEM subir um navegador — ver
 * `apps/web/src/lib/webdriver-bidi-client.test.mjs`. Um cliente de protocolo
 * que so pode ser exercitado com o binario instalado e um cliente que ninguem
 * testa.
 *
 * O que ele NAO faz, porque o smoke nao precisa: nao assina eventos
 * (`session.subscribe`), nao mantem fila por realm e nao desserializa o grafo
 * de objetos do BiDi. As avaliacoes devolvem STRING JSON e o chamador faz o
 * `JSON.parse` — deliberado: `script.evaluate` com `resultOwnership: "none"`
 * devolve `{type: "string", value}` para texto, que e o unico formato de
 * resultado sem ambiguidade entre versoes.
 */

/** Erro de PROTOCOLO (o navegador respondeu `type: "error"`). */
export class BidiProtocolError extends Error {
  constructor(method, error, detail) {
    super(`WEB_BIDI_ERROR:${method}:${error}:${detail ?? ""}`);
    this.name = "BidiProtocolError";
    this.method = method;
    this.error = error;
  }
}

export class BidiClient {
  /**
   * @param {{ addEventListener: Function, send: Function, close: Function }} socket
   */
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];

    socket.addEventListener("message", (event) => {
      let payload;
      try {
        payload = JSON.parse(String(event.data));
      } catch {
        return;
      }
      // Eventos nao tem `id` e nunca podem resolver um comando pendente.
      if (payload.type === "event" || payload.id === undefined) {
        this.events.push(payload);
        if (this.events.length > 200) this.events.shift();
        return;
      }
      const entry = this.pending.get(payload.id);
      if (!entry) return;
      this.pending.delete(payload.id);
      clearTimeout(entry.timer);
      if (payload.type === "error") {
        entry.reject(
          new BidiProtocolError(entry.method, payload.error, payload.message),
        );
        return;
      }
      entry.resolve(payload.result ?? {});
    });

    socket.addEventListener("close", () => {
      // Sem isto, um navegador que morre no meio deixa TODOS os comandos
      // pendentes esperando o timeout individual — o gate levaria minutos para
      // reportar "o Firefox caiu".
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`WEB_BIDI_SOCKET_CLOSED:${entry.method}`));
      }
      this.pending.clear();
    });
  }

  static async connect(url, timeoutMs = 30_000) {
    const socket = new WebSocket(url);
    await new Promise((resolvePromise, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`WEB_BIDI_CONNECT_TIMEOUT:${url}`)),
        timeoutMs,
      );
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolvePromise();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error(`WEB_BIDI_CONNECT_FAILED:${url}`));
        },
        { once: true },
      );
    });
    return new BidiClient(socket);
  }

  send(method, params = {}, timeoutMs = 30_000) {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`WEB_BIDI_TIMEOUT:${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolvePromise, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    for (const [, entry] of this.pending) clearTimeout(entry.timer);
    this.pending.clear();
    try {
      this.socket.close();
    } catch {
      /* o socket ja pode ter caido junto com o navegador */
    }
  }
}
