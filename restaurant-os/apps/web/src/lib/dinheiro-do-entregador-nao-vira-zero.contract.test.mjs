import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  COURIER_PAY_REASON_KEYS,
  courierPayFixable,
  courierPayReady,
  courierPayReasonKey,
  courierPayView,
} from "../components/delivery/courier-pay-view.js";

/*
 * "NAO TA CALCULANDO VALOR DO MOTOBOY DA ENTREGA!!" (18/09/2026).
 *
 * O dono cadastrou um entregador, despachou tres entregas e foi ver quanto
 * pagar. O painel imprimiu "A PAGAR R$ 0,00 - 2 entregas sem valor".
 *
 * O SERVIDOR NUNCA DISSE ZERO. Com o modelo de pagamento nao definido,
 * `courier-pay.ts` devolve um total no estado `nada`, que nem sequer TEM campo
 * de centavos — a decisao esta escrita por extenso no cabecalho daquele
 * arquivo, porque devolver zero "parece um valor". A celula leu `pay.cents` de
 * um objeto sem essa chave, recebeu `undefined`, e o formatador de moeda das
 * vendas imprimiu R$ 0,00 sem uma unica condicional. Na MESMA linha da tabela,
 * "R$ 0,00 diferenca" quer dizer "tudo bateu".
 *
 * E o motivo existia: viajava num atributo `title`, balaozinho de mouse que
 * nao abre no toque. O motoboy, que nao pode consertar nada, lia a explicacao
 * inteira; o dono, o unico que pode resolver, nao lia.
 *
 * ESTE ARQUIVO E TESTE DE FIACAO. Provar que `courierPayView` devolve
 * `cents: null` nao prova nada sobre a tela: ja aconteceu neste projeto uma
 * funcao pura escrita, testada e nunca chamada. Por isso metade das assercoes
 * abaixo le o TSX e cobra a CHAMADA — e cobra a ausencia do caminho antigo.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const raiz = join(lib, "..", "..", "..", "..");
const ler = (...partes) =>
  readFileSync(join(...partes), "utf8").replace(/\r\n/g, "\n");

const modal = ler(
  lib,
  "..",
  "components",
  "delivery",
  "CourierOperationsModal.tsx",
);
const rotas = ler(lib, "..", "components", "delivery", "RoutesDeliveries.tsx");
const linkActions = ler(
  lib,
  "..",
  "components",
  "delivery",
  "CourierLinkActions.tsx",
);
const folha = ler(lib, "..", "components", "delivery", "delivery-v2.css");
const clienteApi = ler(lib, "api.ts");
// Nucleo + partes da Central: o cadastro exclusivo chega com o modal,
// enquanto pagamento e rotulos compartilhados continuam em delivery.
const ptBR = [
  ler(lib, "..", "i18n", "locales", "pt-BR.ts"),
  ler(lib, "..", "i18n", "locales", "parts", "pt-BR.delivery.ts"),
  ler(lib, "..", "i18n", "locales", "parts", "pt-BR.deliveryOnDemand.ts"),
].join("\n");
const enUS = [
  ler(lib, "..", "i18n", "locales", "en-US.ts"),
  ler(lib, "..", "i18n", "locales", "parts", "en-US.delivery.ts"),
  ler(lib, "..", "i18n", "locales", "parts", "en-US.deliveryOnDemand.ts"),
].join("\n");
const courierPayServidor = ler(
  raiz,
  "services",
  "api",
  "src",
  "delivery",
  "courier-pay.ts",
);

const CODIGOS = [
  "PAY_MODEL_UNSET",
  "MISSING_FIXED_AMOUNT",
  "MISSING_PER_KM_AMOUNT",
  "MISSING_ZONE_AMOUNTS",
  "MISSING_PERCENT",
  "DISTANCE_NOT_MEASURED",
  "BRANCH_ZONES_MISSING",
  "ZONE_WITHOUT_AMOUNT",
  "DELIVERY_WITHOUT_FEE",
];

const motivo = (codigo, faixa) => ({
  codigo,
  motivo: `frase do servidor para ${codigo}`,
  ...(faixa == null ? {} : { faixa }),
});

/* --------------------------------------------------------------------- */
/* 1. A leitura do total: nada, parcial e completo                       */
/* --------------------------------------------------------------------- */

test("com NADA calculado nao existe numero a imprimir", () => {
  const view = courierPayView({
    estado: "nada",
    calculadas: 0,
    pendentes: 3,
    motivos: [motivo("PAY_MODEL_UNSET")],
  });
  // `cents: null` e a peca inteira: quem consome nao consegue chamar o
  // formatador de moeda sem antes tratar este caso.
  assert.equal(view.cents, null);
  assert.equal(view.estado, "nada");
  assert.equal(view.pendentes, 3);
  assert.equal(view.motivos.length, 1);
});

test("parcial devolve o que ja foi calculado, marcado como parcial", () => {
  const view = courierPayView({
    estado: "parcial",
    centsCalculados: 8400,
    calculadas: 7,
    pendentes: 2,
    motivos: [motivo("DISTANCE_NOT_MEASURED")],
  });
  assert.equal(view.cents, 8400);
  assert.equal(view.estado, "parcial");
  assert.equal(view.calculadas, 7);
  assert.equal(view.pendentes, 2);
});

test("completo e o unico total do periodo — e o zero dele e verdade", () => {
  const cheio = courierPayView({
    estado: "completo",
    cents: 12000,
    calculadas: 5,
    pendentes: 0,
    motivos: [],
  });
  assert.equal(cheio.cents, 12000);
  assert.equal(cheio.estado, "completo");
  // Turno com ZERO entrega: zero entrega vale zero de verdade, e o sistema
  // sabe disso. Este e o unico zero que a celula tem direito de imprimir.
  const vazio = courierPayView({
    estado: "completo",
    cents: 0,
    calculadas: 0,
    pendentes: 0,
    motivos: [],
  });
  assert.equal(vazio.cents, 0);
  assert.equal(vazio.estado, "completo");
});

test("forma que a tela nao reconhece cai em 'nada', nunca em centavos", () => {
  /*
   * O objeto VELHO — `{ cents, calculadas, pendentes, motivos }`, sem `estado`
   * — e exatamente o que existia quando o defeito aconteceu. Se ele voltar, a
   * tela nao pode voltar a ler centavos: deixar de mostrar um numero e o lado
   * seguro de errar; mostrar um numero que ninguem conferiu nao e.
   */
  const antigo = courierPayView({
    cents: 0,
    calculadas: 0,
    pendentes: 2,
    motivos: [motivo("PAY_MODEL_UNSET")],
  });
  assert.equal(antigo.cents, null);
  assert.equal(antigo.estado, "nada");
  // `completo` sem o campo de centavos tambem nao vira numero.
  assert.equal(
    courierPayView({
      estado: "completo",
      calculadas: 1,
      pendentes: 0,
      motivos: [],
    }).cents,
    null,
  );
  assert.equal(courierPayView(null), null);
  assert.equal(courierPayView(undefined), null);
});

/* --------------------------------------------------------------------- */
/* 2. Os motivos: codigo -> catalogo, e a acao que so alguns motivos tem  */
/* --------------------------------------------------------------------- */

test("os nove codigos do servidor tem chave de catalogo no painel", () => {
  // A lista vem do PROPRIO servidor: se o modulo puro ganhar um codigo novo e
  // o painel nao ganhar a frase, este teste reprova antes de alguem ver a
  // chave crua na tela.
  const uniao = courierPayServidor.slice(
    courierPayServidor.indexOf("export type CourierPayReasonCode ="),
  );
  const corpo = uniao.slice(0, uniao.indexOf(";"));
  const doServidor = [...corpo.matchAll(/'([A-Z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(doServidor.slice().sort(), CODIGOS.slice().sort());
  for (const codigo of doServidor) {
    assert.equal(
      courierPayReasonKey(codigo),
      `delivery.couriers.pay.reasons.${codigo}`,
      `codigo ${codigo} sem frase no painel`,
    );
  }
  assert.equal(Object.keys(COURIER_PAY_REASON_KEYS).length, doServidor.length);
});

test("codigo que o painel nao conhece cai na frase do servidor, nunca na chave", () => {
  // `null` e o sinal para a tela repetir `motivo.motivo`, que o servidor manda
  // pronto em portugues. Devolver a chave imprimiria "delivery.couriers..." no
  // lugar do valor a pagar.
  assert.equal(courierPayReasonKey("CODIGO_QUE_AINDA_NAO_EXISTE"), null);
});

test("so ganha botao o motivo que a ficha do entregador resolve", () => {
  assert.equal(courierPayFixable([motivo("PAY_MODEL_UNSET")]), true);
  assert.equal(courierPayFixable([motivo("ZONE_WITHOUT_AMOUNT", 3)]), true);
  assert.equal(courierPayFixable([motivo("MISSING_PERCENT")]), true);
  // A rota nao medida e a filial sem faixas NAO se resolvem no cadastro da
  // pessoa: um botao que abre um formulario que nao muda nada e pior que
  // nenhum botao.
  assert.equal(courierPayFixable([motivo("DISTANCE_NOT_MEASURED")]), false);
  assert.equal(courierPayFixable([motivo("BRANCH_ZONES_MISSING")]), false);
  assert.equal(courierPayFixable([motivo("DELIVERY_WITHOUT_FEE")]), false);
  assert.equal(courierPayFixable([]), false);
  assert.equal(courierPayFixable(undefined), false);
});

/* --------------------------------------------------------------------- */
/* 3. "Da para pagar esta pessoa?" — e a regua nao pode divergir do servidor */
/* --------------------------------------------------------------------- */

test("o booleano do servidor vence, e ausencia de campo continua 'nao sei'", () => {
  assert.equal(
    courierPayReady({ payConfigured: true, payModel: "UNSET" }),
    true,
  );
  assert.equal(courierPayReady({ payConfigured: false }), false);
  // Sem `payModel` e sem `payConfigured` a resposta e `null`. Marcar a pessoa
  // como pendente por ausencia de campo seria inventar dado que o servidor
  // nao deu.
  assert.equal(courierPayReady({ id: "c1", name: "Ana" }), null);
  assert.equal(courierPayReady(null), null);
});

test("a regua do painel e a MESMA de courierPayConfigured no servidor", () => {
  /*
   * `/delivery/couriers` (a lista crua que a aba Equipe usa) nao manda
   * `payConfigured`, mas manda a configuracao inteira. O painel espelha a
   * regra — e duas reguas que divergem na primeira mudanca sao exatamente o
   * tipo de defeito que aparece como "o chip some sem motivo".
   */
  const bloco = courierPayServidor.slice(
    courierPayServidor.indexOf("export function courierPayConfigured"),
  );
  const casos = [
    ["UNSET", "return false;", { payModel: "UNSET" }, false],
    [
      "FIXED_PER_DELIVERY",
      "return courier.payFixedCents != null;",
      { payModel: "FIXED_PER_DELIVERY", payFixedCents: 700 },
      true,
    ],
    [
      "PER_KM",
      "return courier.payPerKmCents != null;",
      { payModel: "PER_KM", payPerKmCents: null },
      false,
    ],
    [
      "PER_ZONE",
      "return courier.payZoneCents.length > 0;",
      { payModel: "PER_ZONE", payZoneCents: [] },
      false,
    ],
    [
      "PERCENT_OF_FEE",
      "return courier.payPercentBps != null;",
      { payModel: "PERCENT_OF_FEE", payPercentBps: 1250 },
      true,
    ],
  ];
  for (const [modelo, linhaDoServidor, entrada, esperado] of casos) {
    const caso = bloco.slice(bloco.indexOf(`case CourierPayModel.${modelo}:`));
    assert.ok(
      caso.slice(0, 120).includes(linhaDoServidor),
      `o servidor mudou a regra de ${modelo}; o espelho do painel ficou para tras`,
    );
    assert.equal(
      courierPayReady(entrada),
      esperado,
      `espelho errado em ${modelo}`,
    );
  }
  // Modelo escolhido com o valor em branco NAO paga entrega nenhuma — e e
  // exatamente o estado em que o cadastro fica quando alguem sai do
  // formulario no meio.
  assert.equal(
    courierPayReady({ payModel: "FIXED_PER_DELIVERY", payFixedCents: null }),
    false,
  );
  assert.equal(
    courierPayReady({ payModel: "PER_ZONE", payZoneCents: [900, 1200] }),
    true,
  );
});

/* --------------------------------------------------------------------- */
/* 4. FIACAO: a tela chama, e o caminho antigo nao existe mais            */
/* --------------------------------------------------------------------- */

test("a celula 'A pagar' nao tem mais como imprimir moeda com nada calculado", () => {
  assert.ok(
    modal.includes('from "./courier-pay-view.js"'),
    "o modal nao importa a unica porta que trata o estado 'nada'",
  );
  assert.match(modal, /const view = courierPayView\(pay\);/);
  // O CAMINHO ANTIGO, por extenso: nenhuma leitura de centavos direto do
  // objeto do servidor, em lugar nenhum da tela.
  assert.doesNotMatch(
    modal,
    /\.pay\.cents/,
    "a tela voltou a ler centavos de um objeto que pode nao ter esse campo",
  );
  assert.doesNotMatch(modal, /\.pay\.centsCalculados/);
  assert.doesNotMatch(
    modal,
    /money\((?:row|summary\.totals)\.pay/,
    "o formatador de moeda voltou a receber o total sem passar pela porta",
  );
  // E a GUARDA vem ANTES do formatador dentro do componente do valor.
  const guarda = modal.indexOf("view.cents == null");
  const moeda = modal.indexOf("money(view.cents)");
  assert.ok(guarda > 0, "sumiu a guarda do estado sem numero");
  assert.ok(moeda > 0, "sumiu a impressao do valor calculado");
  assert.ok(
    guarda < moeda,
    "o formatador de moeda passou a vir antes da guarda de 'nada calculado'",
  );
});

test("o motivo virou texto na tela, e nao balaozinho de mouse", () => {
  /*
   * `title` nao abre no toque, e o painel do dono roda em tablet. Pior: o
   * motoboy, que nao pode consertar nada, ja lia a explicacao inteira no
   * portal dele.
   */
  assert.doesNotMatch(
    modal,
    /title=\{row\.pay\.motivos\.join/,
    "o motivo voltou para dentro de um atributo title",
  );
  assert.match(modal, /className="rd-pay-reasons"/);
  assert.match(modal, /courierPayReasonKey\(/);
  // A frase pt-BR do servidor e o ULTIMO recurso, para codigo que o catalogo
  // ainda nao conhece: nunca a primeira escolha, senao o painel nunca traduz.
  assert.match(
    modal,
    /\?\s*t\(chave, \{ faixa: motivo\.faixa \}\)\s*:\s*motivo\.motivo/,
  );
});

test("o total a pagar do periodo chega ao painel pelo campo novo", () => {
  // C2: `totals.pay`. Sem esta assercao o cartao podia nascer somando as
  // linhas na tela — duas contas que divergem na primeira mudanca, e a que o
  // dono le seria a errada.
  assert.match(
    clienteApi,
    /totals: \{[\s\S]{0,900}?\n\s*pay: CourierPayTotal;/,
  );
  assert.match(modal, /pay=\{summary\.totals\.pay\}/);
  assert.match(modal, /className="rd-summary-pay"/);
  // E a linha da tabela consome o MESMO componente, pelo mesmo caminho.
  assert.match(modal, /pay=\{row\.pay\}/);
});

test("o tipo do cliente nao deixa mais ler centavos sem tratar o caso 'nada'", () => {
  assert.match(clienteApi, /export type CourierPayReasonCode =/);
  assert.match(clienteApi, /export type CourierPayTotal =/);
  assert.match(clienteApi, /estado: "nada";\s*calculadas: 0;/);
  assert.match(clienteApi, /estado: "parcial";\s*centsCalculados: number;/);
  assert.match(clienteApi, /estado: "completo";\s*cents: number;/);
  // O estado `nada` NAO tem campo de centavos: e isso que faz o compilador
  // recusar a terceira tela que repetiria o erro.
  const nada = clienteApi.slice(clienteApi.indexOf('estado: "nada";'));
  assert.doesNotMatch(nada.slice(0, nada.indexOf("}")), /cents/);
  // `motivos` sao OBJETOS agora; `string[]` era o que fazia `.join()` parecer
  // funcionar e imprimiria "[object Object]".
  assert.doesNotMatch(clienteApi, /motivos: string\[\]/);
});

/* --------------------------------------------------------------------- */
/* 5. O sistema avisa ANTES — quatro pontos                              */
/* --------------------------------------------------------------------- */

test("cadastrar sem regua de pagamento continua permitido, e passa a avisar", () => {
  // A permissao e decisao legitima do dono. O que nao pode e a MESMA mensagem
  // de sucesso de um cadastro completo.
  assert.match(modal, /delivery\.couriers\.messages\.savedNoPay/);
  // Quem responde "tem regua?" e o SERVIDOR, pelo cadastro que ele acabou de
  // gravar — nao o formulario que ainda esta na tela, que pode ter campo
  // digitado e nao aceito.
  assert.match(modal, /const semRegua = courierPayReady\(saved\) === false;/);
  // E a mensagem leva de volta ao campo, em vez de so reclamar.
  assert.match(modal, /className="rd-modal-message-fix"/);
});

test("o cartao da equipe marca quem esta sem regua, na borda de CIMA", () => {
  assert.match(modal, /courierPayReady\(courier\) === false/);
  assert.match(modal, /delivery\.couriers\.pay\.missing/);
  assert.match(modal, /className="rd-pay-chip"/);
});

test("o seletor de despacho nao manda mais a pessoa para a rua em silencio", () => {
  // C5: `payConfigured` no overview/map-snapshot. Nenhum valor de dinheiro
  // viaja junto — para marcar um aviso ninguem precisa da configuracao de
  // dinheiro de ninguem.
  assert.match(clienteApi, /payConfigured\?: boolean;/);
  assert.match(rotas, /courierPayReady\(c\) === false/);
  assert.match(rotas, /className="rd-pay-chip"/);
  assert.match(rotas, /delivery\.couriers\.pay\.missing/);
});

test("o cartao do link repete a pendencia, no precedente do 'sem telefone'", () => {
  assert.match(linkActions, /courierPayReady\(courier\) === false/);
  assert.match(linkActions, /delivery\.couriers\.pay\.missing/);
  assert.match(linkActions, /onRegisterPay/);
});

/* --------------------------------------------------------------------- */
/* 6. Texto e desenho                                                    */
/* --------------------------------------------------------------------- */

test("nenhuma frase nova nasce so em um catalogo", () => {
  const chaves = [
    "missing:",
    "fixAction:",
    "partial:",
    "reasons:",
    "savedNoPay:",
    ...CODIGOS.map((codigo) => `${codigo}:`),
  ];
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const chave of chaves) {
      assert.ok(catalogo.includes(chave), `${idioma} sem a chave ${chave}`);
    }
  }
  // `ZONE_WITHOUT_AMOUNT` precisa do numero da faixa, que viaja SEPARADO do
  // texto justamente para a frase poder trocar de idioma.
  assert.match(ptBR, /ZONE_WITHOUT_AMOUNT: "[^"]*\{\{faixa\}\}/);
  assert.match(enUS, /ZONE_WITHOUT_AMOUNT: "[^"]*\{\{faixa\}\}/);
});

test("as telas novas nao carregam texto pt-BR fora do catalogo", () => {
  for (const [nome, fonte] of [
    ["CourierOperationsModal.tsx", modal],
    ["CourierLinkActions.tsx", linkActions],
    ["RoutesDeliveries.tsx", rotas],
  ]) {
    const acentos = fonte.match(/[áâãàéêíóôõúçÁÂÃÀÉÊÍÓÔÕÚÇ]/g) ?? [];
    assert.equal(acentos.length, 0, `${nome} tem texto pt-BR fora de t()`);
  }
});

test("a pendencia e CATEGORIA: borda de cima, por token, sem !important", () => {
  const bloco = folha.slice(
    folha.indexOf('[data-ui-version="2"] .rd-pay-chip {'),
  );
  const regra = bloco.slice(0, bloco.indexOf("}"));
  assert.ok(regra.length > 0, "a folha nao tem regra para o chip de pendencia");
  // Borda de CIMA porque e categoria; a borda esquerda ja e estado nesta tela.
  assert.match(regra, /border-block-start: [^;]*var\(--ros-warning\)/);
  assert.doesNotMatch(regra, /border-inline-start|border-left/);
  assert.doesNotMatch(regra, /#[0-9a-fA-F]{3}/);
  assert.doesNotMatch(regra, /!important/);
  // O valor sem numero tem o tom do aviso, tambem por token.
  const aviso = folha.slice(
    folha.indexOf('[data-ui-version="2"] .rd-pay-unknown {'),
  );
  assert.match(aviso.slice(0, aviso.indexOf("}")), /var\(--ros-warning\)/);
});
