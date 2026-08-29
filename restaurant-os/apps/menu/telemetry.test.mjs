import assert from "node:assert/strict";
import test from "node:test";

import {
  FUNNEL_RUNGS,
  TRAFFIC_ORIGINS,
  createStorefrontTelemetry,
  trafficOriginOf,
} from "./src/telemetry.ts";
import { reportClientError } from "./src/client-error-telemetry.ts";

/**
 * O CONTRATO DE PRIVACIDADE DO QUE SAI DO CELULAR DO CLIENTE.
 *
 * Este arquivo existe para uma pergunta só: alguem consegue, lendo o que esta
 * loja envia, descobrir alguma coisa sobre a pessoa que estava com fome? Os
 * testes abaixo montam o caso mais hostil possivel — telefone na mensagem do
 * erro, e-mail no stack, slug da loja e bearer do acompanhamento no caminho,
 * CPF na query, termo de busca no referrer — e conferem que NADA disso
 * atravessa.
 *
 * A doutrina e a mesma do `SafeStructuredLogger` do servidor: string livre vira
 * fingerprint, e o resto e vocabulario fechado.
 */

/**
 * Um `window` de mentira, porque `node --test` nao tem um.
 *
 * `EventTarget` do Node ja implementa `addEventListener`/`dispatchEvent`, que e
 * exatamente a superficie que a telemetria usa. `location` entra a mao porque
 * `reportClientError` le `pathname` para classificar a rota.
 */
function withFakeWindow(pathname, body) {
  const janela = new EventTarget();
  janela.location = { pathname };
  const anterior = globalThis.window;
  const erroAnterior = console.error;
  globalThis.window = janela;
  // `reportClientError` sempre escreve no console; silenciar mantem a saida do
  // teste legivel sem mexer no arquivo medido.
  console.error = () => {};
  try {
    return body(janela);
  } finally {
    globalThis.window = anterior;
    console.error = erroAnterior;
  }
}

function coletor() {
  const enviados = [];
  return {
    enviados,
    telemetria: createStorefrontTelemetry({
      send: (beacon) => enviados.push(beacon),
    }),
  };
}

test("o erro que sai nao carrega telefone, e-mail, slug, bearer nem query", () => {
  const enviados = withFakeWindow(
    "/pedir/restaurante-secreto/p/bearer-secreto?cpf=12345678900",
    () => {
      const { enviados, telemetria } = coletor();
      telemetria.attach();
      const erro = new Error("cliente Joana, telefone 11999999999");
      erro.stack = "at joana@example.invalid (/home/joana/app.js:1:1)";
      reportClientError(erro, "checkout");
      return enviados;
    },
  );

  assert.equal(enviados.length, 1);
  const serializado = JSON.stringify(enviados[0]);
  for (const segredo of [
    "11999999999",
    "Joana",
    "joana@example.invalid",
    "restaurante-secreto",
    "bearer-secreto",
    "12345678900",
    "cpf",
    "app.js",
  ]) {
    assert.equal(
      serializado.includes(segredo),
      false,
      `vazou "${segredo}" em ${serializado}`,
    );
  }
});

test("o erro que sai tem exatamente os campos declarados, e nenhum a mais", () => {
  const enviados = withFakeWindow("/pedir/loja/p/token", () => {
    const { enviados, telemetria } = coletor();
    telemetria.attach();
    reportClientError(new TypeError("qualquer coisa"), "menu");
    return enviados;
  });

  /*
   * A LISTA FECHADA. Um campo novo aqui e uma decisao de privacidade, e por
   * isso precisa quebrar um teste antes de chegar na rua — foi assim que o
   * `stack` (que carrega caminho de arquivo e as vezes nome de usuario) nunca
   * entrou.
   */
  assert.deepEqual(Object.keys(enviados[0]).sort(), [
    "failureType",
    "fingerprint",
    "kind",
    "releaseSha",
    "routeClass",
    "surface",
    "version",
  ]);
  assert.equal(enviados[0].kind, "error");
  assert.equal(enviados[0].routeClass, "/pedir/:slug/p/:token");
  assert.match(enviados[0].fingerprint, /^[0-9a-f]{8}$/);
});

test("a mesma falha em laco nao vira canhao: deduplica e para no teto", () => {
  const enviados = withFakeWindow("/pedir/loja", () => {
    const { enviados, telemetria } = coletor();
    telemetria.attach();
    // O caso real: um efeito que lanca a cada render, cem vezes.
    for (let i = 0; i < 100; i += 1) {
      reportClientError(new Error("mesma falha"), "menu");
    }
    return enviados;
  });
  assert.equal(enviados.length, 1);
});

test("falhas DISTINTAS param em quatro, e o teto da sessao em oito", () => {
  const enviados = withFakeWindow("/pedir/loja", () => {
    const { enviados, telemetria } = coletor();
    telemetria.attach();
    for (let i = 0; i < 50; i += 1) {
      // `name` distinto = fingerprint distinto: sao classes de falha diferentes.
      const erro = new Error("falha");
      erro.name = `Falha${i}`;
      reportClientError(erro, "menu");
    }
    for (const degrau of FUNNEL_RUNGS) telemetria.reachedFunnelRung(degrau);
    return enviados;
  });
  assert.equal(enviados.filter((b) => b.kind === "error").length, 4);
  assert.ok(enviados.length <= 8, `teto de sessao estourou: ${enviados.length}`);
});

test("cada degrau do funil sai no maximo uma vez, e so os tres do meio", () => {
  const { enviados, telemetria } = coletor();
  for (let i = 0; i < 5; i += 1) {
    telemetria.reachedFunnelRung("cart");
    telemetria.reachedFunnelRung("checkout");
    telemetria.reachedFunnelRung("address");
  }
  // Vocabulario fechado: o que nao e degrau nao vira sinal.
  telemetria.reachedFunnelRung("menu");
  telemetria.reachedFunnelRung("done");
  telemetria.reachedFunnelRung("__proto__");

  assert.deepEqual(
    enviados.map((b) => b.rung),
    ["cart", "checkout", "address"],
  );
  assert.deepEqual(FUNNEL_RUNGS, ["cart", "checkout", "address"]);
});

test("envio que explode nao derruba a loja", () => {
  const telemetria = createStorefrontTelemetry({
    send: () => {
      throw new Error("rede morreu");
    },
  });
  assert.doesNotThrow(() => telemetria.reachedFunnelRung("cart"));
});

test("a origem do trafego e uma das seis palavras, nunca a URL", () => {
  const casos = [
    ["", "direct"],
    [null, "direct"],
    ["https://pedir.mawall.com.br/pedir/loja", "internal"],
    ["https://www.pedir.mawall.com.br/x", "internal"],
    ["https://www.google.com/search?q=pizza+perto+de+mim", "search"],
    ["https://www.google.com.br/", "search"],
    ["https://duckduckgo.com/", "search"],
    ["https://l.instagram.com/?u=algo", "social"],
    ["https://www.facebook.com/", "social"],
    ["https://t.co/abc", "social"],
    ["https://x.com/perfil", "social"],
    ["https://t.me/grupo", "messaging"],
    ["https://web.whatsapp.com/", "messaging"],
    ["https://blog-de-comida.example/post", "other"],
    ["nao-e-url", "other"],
    // Nao existe consulta a prototipo: o rotulo vem de fora e a tabela e Map.
    ["https://constructor.example/", "other"],
    ["https://toString.example/", "other"],
  ];
  for (const [referrer, esperado] of casos) {
    const origem = trafficOriginOf(referrer, "pedir.mawall.com.br");
    assert.equal(origem, esperado, `${referrer} deveria ser ${esperado}`);
    assert.ok(
      TRAFFIC_ORIGINS.includes(origem),
      `origem fora do vocabulario: ${origem}`,
    );
  }
});

test("o termo buscado NUNCA sobrevive a classificacao", () => {
  /*
   * O pior vazamento possivel desta frente. `document.referrer` do Google traz
   * a busca inteira em alguns navegadores — "farmacia de plantao perto de mim"
   * diz mais sobre a pessoa que o pedido dela. O que sai e a palavra `search`.
   */
  const origem = trafficOriginOf(
    "https://www.google.com/search?q=remedio+para+depressao&hl=pt-BR",
    "pedir.mawall.com.br",
  );
  assert.equal(origem, "search");
  assert.equal(JSON.stringify(origem).includes("depressao"), false);
});
