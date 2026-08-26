import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * O QUE A LIQUIDACAO PRODUZ TAMBEM APARECE NA MESA — COM O NOME CERTO.
 *
 * A comanda recebe dois tipos de lancamento. Uns o operador digita: dinheiro,
 * Pix externo, as duas maquininhas da casa, voucher, cortesia. Outros nascem da
 * LIQUIDACAO, depois de o provedor confirmar: `PIX_ONLINE`, `CARD_ONLINE` e as
 * duas maquininhas cobradas pelo sistema. O proprio tipo `PaymentMethod` diz o
 * que se espera deles: "aparece nos rotulos e nos relatorios, e em nenhuma
 * lista de registrar pagamento".
 *
 * ATE 26/08/2026 A METADE DE CIMA DESSA FRASE NAO VALIA NA MESA. `methodMeta`
 * procurava o metodo na lista do que se pode ESCOLHER e, nao achando, devolvia
 * `methodPending` — "Pendente" — para todos os outros. Era a palavra oposta ao
 * que tinha acontecido: sao exatamente os metodos em que o dinheiro ja entrou.
 *
 * Foi visto em producao no primeiro Pix online de verdade: R$ 1,10 pagos, conta
 * quitada no resumo, e o lancamento ao lado escrito "Pendente". Um operador que
 * le pendencia onde ha pagamento cobra de novo, ou segura a mesa esperando algo
 * que ja chegou — e nada fica vermelho para desmenti-lo.
 *
 * O catalogo canonico (`paymentMethodLabel`) sempre existiu e ja era usado pelos
 * relatorios e pela gaveta. O defeito era a mesa nao consultar.
 */

const raiz = fileURLToPath(new URL("..", import.meta.url));
const ler = (caminho) =>
  readFileSync(new URL(caminho, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

/** Os metodos que nascem da liquidacao, nunca de um toque do operador. */
const NASCEM_DA_LIQUIDACAO = [
  "PIX_ONLINE",
  "CARD_ONLINE",
  "CARD_TERMINAL_CREDIT",
  "CARD_TERMINAL_DEBIT",
];

test("a mesa nomeia o que liquidou, em vez de chamar tudo de pendente", () => {
  const painel = ler("../components/table-action/PaymentPanel.tsx");

  // O fallback passa pelo catalogo canonico...
  assert.match(painel, /label: paymentMethodLabel\(t, value\)/);
  assert.match(
    painel,
    /import \{ paymentMethodLabel \} from "\.\.\/billing\/billing\.utils"/,
  );

  /*
   * ...e "Pendente" deixa de ser o destino de quem nao foi escolhido. A chave
   * `methodPending` continua existindo no catalogo para o proprio `PENDING`;
   * o que nao pode voltar e ela ser o desfecho de `methodMeta`.
   */
  const corpoDoMeta = painel.slice(
    painel.indexOf("function methodMeta("),
    painel.indexOf("function errorMessage("),
  );
  assert.ok(
    corpoDoMeta.length > 0,
    "methodMeta sumiu ou foi renomeada: reveja este contrato",
  );
  assert.doesNotMatch(
    corpoDoMeta,
    /methodPending/,
    'methodMeta voltou a rotular como "Pendente" o que a liquidacao produziu',
  );
});

test("todo metodo do tipo tem rotulo no catalogo canonico, nos dois idiomas", () => {
  /*
   * A checagem que o TypeScript ja faz (`Record<PaymentMethod, string>`) pega a
   * chave faltando. O que ele NAO pega e a chave existir apontando para uma
   * traducao que ninguem escreveu — o i18next devolveria o proprio caminho, e a
   * mesa mostraria "billing.paymentMethod.pixOnline" para o operador.
   */
  const tipos = ler("./api.ts");
  const uniao = tipos.slice(
    tipos.indexOf("export type PaymentMethod ="),
    tipos.indexOf(";", tipos.indexOf("export type PaymentMethod =")),
  );
  const metodos = [...uniao.matchAll(/"([A-Z_]+)"/g)].map((m) => m[1]);
  assert.ok(metodos.length >= 11, `uniao lida com ${metodos.length} metodos`);

  const utils = ler("../components/billing/billing.utils.ts");
  for (const metodo of metodos) {
    assert.match(
      utils,
      new RegExp(`${metodo}:\\s*'billing\\.paymentMethod\\.`),
      `${metodo} nao tem rotulo em paymentMethodKey`,
    );
  }

  for (const [idioma, arquivo] of [
    ["pt-BR", "../i18n/locales/pt-BR.ts"],
    ["en-US", "../i18n/locales/en-US.ts"],
  ]) {
    const catalogo = ler(arquivo);
    for (const metodo of metodos) {
      const chave = metodo
        .toLowerCase()
        .replace(/_([a-z])/g, (_, c) => c.toUpperCase());
      assert.match(
        catalogo,
        new RegExp(`\\b${chave}:\\s*"`),
        `${idioma}: falta a frase de billing.paymentMethod.${chave}`,
      );
    }
  }
});

test("os trilhos que liquidam continuam FORA da lista de registrar a mao", () => {
  /*
   * O outro lado da mesma regra, e o mais caro se cair: se `PIX_ONLINE` virasse
   * botao, o operador marcaria "pago por Pix online" numa conta que ninguem
   * cobrou — dinheiro declarado sem nunca ter entrado.
   */
  const painel = ler("../components/table-action/PaymentPanel.tsx");
  const opcoes = painel.slice(
    painel.indexOf("const methodOptions:"),
    painel.indexOf(
      "const visibleMethods",
      painel.indexOf("const methodOptions:"),
    ) || painel.indexOf("function methodMeta("),
  );
  for (const metodo of NASCEM_DA_LIQUIDACAO) {
    assert.doesNotMatch(
      opcoes,
      new RegExp(`value: "${metodo}"`),
      `${metodo} virou opcao de registro manual: o operador declararia dinheiro que ninguem cobrou`,
    );
  }
});
