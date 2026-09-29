import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { readFileSync } from "../../../../scripts/lib/read-contract-source.mjs";
import enUSDelivery from "../i18n/locales/parts/en-US.delivery.ts";
import ptBRDelivery from "../i18n/locales/parts/pt-BR.delivery.ts";
import { ApiError } from "./api-error.ts";
import { operatorErrorMessage } from "./operator-error.ts";

/**
 * O DESPACHO RECUSADO PELA CORRIDA ANTERIOR (Entregas V3, 5.1, V2-C07).
 *
 * O servidor passou a recusar a nova saida de quem ainda esta na rua (409
 * `DELIVERY_COURIER_RUN_ACTIVE`) e a de quem esta voltando sem a presenca
 * declarada (409 `DELIVERY_COURIER_PRESENCE_REQUIRED`). A confirmacao de
 * presenca na tela e do subpasso 5.6; ate la, o painel de hoje — que nunca
 * manda `courierPresent` — precisa DIZER o que aconteceu no toast do
 * despacho, e nao "Conflito" nem "Nao foi possivel despachar". Os dois
 * caminhos da traducao de erro sao cobrados: a tabela de codigos (a parte
 * `delivery` do catalogo, nos dois idiomas) e a frase do servidor, que ja e
 * de gente e cobre o painel que ainda nao tem a parte nova em cache.
 */

const CODIGOS = [
  "DELIVERY_COURIER_RUN_ACTIVE",
  "DELIVERY_COURIER_PRESENCE_REQUIRED",
];

const servico = readFileSync(
  fileURLToPath(
    new URL(
      "../../../../services/api/src/delivery/delivery.service.ts",
      import.meta.url,
    ),
  ),
);

/** A frase que o servidor manda com o codigo, lida da fonte do servico. */
function fraseDoServidor(codigo) {
  const achada = new RegExp(`code: '${codigo}',\\s*message:\\s*'([^']+)'`).exec(
    servico,
  );
  assert.ok(achada, `o servidor nao emite ${codigo} com frase`);
  return achada[1];
}

function recusa(codigo) {
  const message = fraseDoServidor(codigo);
  return new ApiError(message, 409, { code: codigo, message });
}

/** O `t` do painel com a parte `delivery` carregada (fusao deep). */
function traducao(parte) {
  return (chave) => {
    let no = parte;
    for (const pedaco of chave.split(".")) no = no?.[pedaco];
    return typeof no === "string" ? no : chave;
  };
}

test("as duas recusas tem frase na parte da Central, nos dois idiomas, e o toast mostra ela", () => {
  for (const codigo of CODIGOS) {
    for (const [idioma, parte] of [
      ["pt-BR", ptBRDelivery],
      ["en-US", enUSDelivery],
    ]) {
      const frase = parte.operatorErrors.codes[codigo];
      assert.equal(typeof frase, "string", `${idioma} perdeu ${codigo}`);
      assert.ok(
        frase.length >= 40 && frase.length <= 240,
        `${idioma} ${codigo}`,
      );
      assert.equal(
        operatorErrorMessage(recusa(codigo), traducao(parte), "Nao deu."),
        frase,
      );
    }
  }
});

test("sem a parte nova em cache, a frase do servidor chega inteira: 4xx, curta e sem cara de diagnostico", () => {
  const semTabela = (chave) => chave;
  for (const codigo of CODIGOS) {
    const erro = recusa(codigo);
    assert.equal(
      operatorErrorMessage(erro, semTabela, "Nao deu."),
      erro.payload.message,
    );
    // A tabela pt-BR e a frase do servidor dizem a MESMA coisa: trocar de
    // caminho nao pode trocar a instrucao que o operador le.
    assert.equal(
      ptBRDelivery.operatorErrors.codes[codigo],
      erro.payload.message,
    );
  }
});
