import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ShopError } from "./api.ts";

/**
 * A FAIXA QUE PARAVA DE PERGUNTAR PARA SEMPRE.
 *
 * A faixa de pedido ativo consulta o acompanhamento UMA vez por montagem e
 * marca o token em `asked`. Só o abort da própria remontagem devolvia a marca:
 * qualquer outra rejeição — rede oscilando, 500, resposta fora do schema —
 * deixava o token marcado até o cliente RECARREGAR a página. O estado real
 * existia no servidor, a faixa ficava congelada na frase neutra ("Pedido em
 * andamento") e nada na tela dizia que ela tinha desistido.
 *
 * A decisão virou função pura (`stripFailureFor`) justamente para poder ser
 * executada aqui: o efeito que a usa só roda com DOM, e a diferença entre
 * "desiste" e "pergunta de novo" é invisível numa leitura do arquivo.
 *
 * Estratégia de ambiente: a mesma dos vizinhos comportamentais — `node --test`
 * puro, sem DOM, e um hook de módulo que transpila `.tsx` com o esbuild que o
 * Vite já traz.
 */

const requireFromApp = createRequire(import.meta.url);
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))(
  "esbuild",
);

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (specifier.startsWith("./") || specifier.startsWith("../")) {
        for (const extension of [".ts", ".tsx"]) {
          try {
            return nextResolve(`${specifier}${extension}`, context);
          } catch {
            // tenta a próxima extensão
          }
        }
      }
      throw error;
    }
  },
  load(url, context, nextLoad) {
    if (url.endsWith(".tsx")) {
      const file = fileURLToPath(url);
      const { code } = esbuild.transformSync(readFileSync(file, "utf8"), {
        loader: "tsx",
        format: "esm",
        jsx: "automatic",
        sourcefile: file,
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { stripFailureFor } = await import("./components/ActiveOrders.tsx");

test("so o 404 da baixa: ele e o unico que diz que o pedido nao volta", () => {
  // O 404 uniforme do servidor: este token nao existe mais. Insistir nele
  // prometeria um acompanhamento que nao reabre.
  assert.equal(
    stripFailureFor(new ShopError(404, "nao encontrado")),
    "settle",
  );
});

test("toda outra rejeicao devolve a marca — e era isto que congelava a faixa", () => {
  const congelavam: unknown[] = [
    // O caso do defeito: rede caiu no meio da consulta.
    new ShopError(0, "sem rede", null, "network", "network_failure"),
    // Servidor com problema: o pedido continua existindo do outro lado.
    new ShopError(503, "indisponivel", null, "unavailable", "http_503"),
    new ShopError(500, "erro"),
    // Resposta que nao passou pelo schema — foi assim que o estorno em
    // andamento derrubou a faixa junto com a tela de acompanhamento.
    new ShopError(200, "corpo invalido", null, "malformed", "schema_mismatch"),
    // E o que ja funcionava antes desta cura: o abort da remontagem.
    new ShopError(0, "abortado", null, "network", "request_aborted"),
    // Rejeicao que nem e um erro nosso.
    new TypeError("Failed to fetch"),
    undefined,
  ];
  for (const caught of congelavam) {
    assert.equal(stripFailureFor(caught), "ask-again", String(caught));
  }
});

test("CONTRATO: a faixa limpa a marca em TODA falha que nao e baixa", () => {
  /*
   * A funcao pura decide, mas quem apaga a marca e o efeito — e ele so roda
   * com DOM. Sem esta leitura, um `return` antes do `delete` traria o defeito
   * de volta com os testes acima verdes.
   */
  const fonte = readFileSync(
    fileURLToPath(new URL("./components/ActiveOrders.tsx", import.meta.url)),
    "utf8",
  );
  assert.match(
    fonte,
    /stripFailureFor\(caught\) === "settle"[\s\S]*retire\(token\)[\s\S]*asked\.current\.delete\(token\)/,
  );
});
