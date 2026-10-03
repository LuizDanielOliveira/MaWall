import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { t } from "./strings.ts";

/**
 * O PAGAMENTO CONFIRMADO PRECISA APARECER, e não só ser dito.
 *
 * O defeito que o dono flagrou: pagou o Pix pelo app do banco, voltou para a
 * aba e continuou vendo o QR e o relógio de expiração. A frase de confirmação
 * existia, mas nascia no MESMO lugar do código, entre o título e o relógio —
 * quem volta procurando "deu certo?" não acha uma linha de texto.
 *
 * Aqui se prova a corrente inteira por LEITURA DA FONTE, e não por render: o
 * `apps/menu` não tem DOM nos testes (ver o comentário do teste do estorno), e
 * o que decide este comportamento são três costuras de arquivo — a classe que
 * veste o bloco, o selo que só existe pago, e o ramo que troca o código pela
 * frase. Uma delas sozinha não entrega nada.
 */

const fonte = (caminho: string) =>
  readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), "utf8");

const tela = fonte("./screens/DoneScreen.tsx");
const folha = fonte("./shop-paridade.css");

test("o bloco de pagamento veste sucesso quando o dinheiro entra", () => {
  assert.match(
    tela,
    /paymentStatus === 'PAID' \? 'shop-pix is-paid' : 'shop-pix'/,
    "o bloco precisa trocar de classe com o pagamento confirmado",
  );
  assert.match(folha, /\.shop-pix\.is-paid \{/);
  assert.match(
    folha,
    /\.shop-pix\.is-paid \{[^}]*--store-success-soft/,
    "o cartão pago usa o campo de sucesso da loja, não uma cor inventada",
  );
});

test("o selo existe SO com o pagamento confirmado", () => {
  assert.match(
    tela,
    /paymentStatus === 'PAID' \? <PaidSeal \/> : null/,
    "o selo não pode aparecer com pagamento pendente, vencido ou estornado",
  );
  // Anel e traço são dois elementos: o gesto é "fechou, e então confirmou".
  assert.match(tela, /shop-paid__ring/);
  assert.match(tela, /shop-paid__tick/);
  // Grafismo puro: a frase logo abaixo é a versão falada e já existia.
  assert.match(tela, /<span className="shop-paid" aria-hidden="true">/);
});

test("a animação se desenha e respeita quem pediu menos movimento", () => {
  assert.match(folha, /@keyframes shop-paid-ring/);
  assert.match(folha, /@keyframes shop-paid-tick/);
  // O traço nasce escondido por dashoffset; sem a regra de reduced-motion
  // zerando o offset, quem desliga animação veria um selo pela METADE.
  const reduzido = folha.slice(folha.indexOf("prefers-reduced-motion: reduce"));
  assert.match(
    reduzido,
    /\.shop-paid__ring,\s*\n\s*\.shop-paid__tick \{[^}]*stroke-dashoffset: 0/,
    "com movimento reduzido o selo tem de aparecer PRONTO, não incompleto",
  );
});

test("confirmado troca o codigo pela frase — em qualquer trilho de Pix", () => {
  /*
   * O ramo do JSX que decide entre frase e copia-e-cola: `paymentNote !== null`
   * mostra a frase, e so o `null` abre o bloco do QR. Como `paymentNoteFor`
   * devolve frase para PAID em Pix e em cartao, o codigo some nos dois — e
   * tambem no Pix de pedido AGENDADO, que percorre o mesmo caminho (o
   * agendamento muda QUANDO a comida sai, nunca como o dinheiro entra).
   *
   * Desde a R3 (A1) o bloco do QR nao mora mais aqui: com codigo pagavel o
   * App abre a tela do Pix (`pixCode`). O cartao do pagamento so pinta a
   * frase — e o codigo continua sumindo quando ela existe.
   */
  assert.match(tela, /\{paymentNote !== null \? <div>\{paymentNote\}<\/div> : null\}/);
  assert.match(tela, /const pixCode = charge && paymentNote === null \?/);
  assert.equal(t.track.payPaid, "Pagamento confirmado. A loja já foi avisada.");
  assert.equal(
    t.track.payCardApproved,
    "Pagamento aprovado. A loja já foi avisada.",
  );
});
