import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O TRILHO DE PAGAMENTO TEM UM NOME SÓ, E A TELA TEM DE DIZER ESSE NOME.
 *
 * O provedor vivo é o Mercado Pago, uma conta por filial, sem alternativa
 * (`payments/mercadopago-provider.registry.ts`). Em 17/09/2026 uma auditoria
 * encontrou o aviso do Pix integrado mandando o dono "configurar o PagSeguro
 * nas credenciais do servidor", nos DOIS catálogos.
 *
 * Isso não é texto velho inofensivo: é uma instrução. O dono que a seguir vai
 * procurar credenciais de um provedor que este sistema não usa, não vai achar
 * onde colocá-las, e vai concluir que o Pix está quebrado — quando o que está
 * errado é a frase.
 *
 * Nome de provedor em texto de tela é uma promessa operacional. Este contrato
 * existe para que a próxima menção a um provedor que não é o trilho reprove
 * aqui, e não no balcão.
 */

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const catalogos = {
  "pt-BR": read("../i18n/locales/pt-BR.ts"),
  "en-US": read("../i18n/locales/en-US.ts"),
};

/*
 * Só o que o usuário LÊ. Comentário de código pode e deve citar o provedor
 * antigo para contar a história (existem comentários assim em
 * `payments.controller.ts`, e eles são memória, não instrução).
 */
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

test("nenhum catálogo manda o dono configurar um provedor que não é o trilho", () => {
  for (const [idioma, bruto] of Object.entries(catalogos)) {
    const texto = semComentarios(bruto);
    const achados = texto.match(/PagSeguro|PagBank|Pagar\.?me|Stone|Cielo/gi);
    assert.equal(
      achados,
      null,
      `${idioma}: o texto visível cita ${achados?.join(", ")} — o trilho é Mercado Pago`,
    );
  }
});

test("o aviso do Pix desligado nomeia o Mercado Pago nos dois idiomas", () => {
  assert.match(
    catalogos["pt-BR"],
    /Pix integrado desligado — configure o Mercado Pago/,
  );
  assert.match(
    catalogos["en-US"],
    /Integrated Pix is off — configure Mercado Pago/,
  );
});
