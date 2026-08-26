import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ptBRReports from "../i18n/locales/parts/pt-BR.reports.ts";
import enUSReports from "../i18n/locales/parts/en-US.reports.ts";

/**
 * O GRAFICO DE METODOS PRECISA FECHAR COM O TOTAL IMPRESSO AO LADO DELE.
 *
 * O servidor calcula `totalCents` somando TODOS os grupos que nao sao
 * `PENDING`. A tela nao usa esse numero para desenhar as barras: ela monta cada
 * barra a mao, a partir de uma linha nomeada do payload. As duas coisas so
 * concordam enquanto alguem lembrar de acrescentar a barra junto com a linha.
 *
 * No dia em que um metodo novo entra no razao — foi o caso de
 * `CARD_TERMINAL_CREDIT` e `CARD_TERMINAL_DEBIT` — a primeira venda por ele
 * aparece dentro de `totalCents` e em barra nenhuma. O dono le um grafico que
 * discorda de si mesmo, e NAO HA NADA VERMELHO: nenhum erro, nenhum aviso, uma
 * diferenca silenciosa que so aparece se ele somar as barras na calculadora.
 *
 * Este contrato le os TRES lados no mesmo comando — o servidor, o tipo do
 * cliente e o componente que desenha — porque a divergencia so existe entre
 * eles: cada um, sozinho, esta correto.
 */

const raizWeb = fileURLToPath(new URL("..", import.meta.url));
const raizServidor = fileURLToPath(
  new URL("../../../../services/api/src", import.meta.url),
);

const leia = (caminho) =>
  readFileSync(caminho, "utf8").replace(/\r\n/g, "\n");

const semComentarios = (fonte) =>
  fonte.replaceAll(/\/\*[\s\S]*?\*\//g, "").replaceAll(/\/\/[^\n]*/g, "");

const centro = leia(`${raizWeb}components/reports/ReportsCenter.tsx`);
const clienteTipos = leia(`${raizWeb}lib/api.ts`);
const servico = leia(`${raizServidor}/reports/reports.service.ts`);

/** As linhas nomeadas que o servidor devolve, e o metodo de cada uma. */
function linhasDoServidor() {
  const inicio = servico.indexOf("private paymentTotals(");
  assert.notEqual(inicio, -1, "`paymentTotals` sumiu do servidor");
  const fim = servico.indexOf("totalCents:", inicio);
  assert.notEqual(fim, -1, "`totalCents` sumiu de `paymentTotals`");
  const corpo = semComentarios(servico.slice(inicio, fim));
  const linhas = new Map();
  for (const achado of corpo.matchAll(
    /(\w+Cents):\s*get\(PaymentMethod\.(\w+)\)/g,
  )) {
    linhas.set(achado[1], achado[2]);
  }
  assert.ok(
    linhas.size > 5,
    `a varredura do servidor achou so ${linhas.size} linhas — provavelmente quebrou`,
  );
  return linhas;
}

/** Os campos que o TIPO do cliente declara dentro de `ReportOverview.payments`. */
function camposDoCliente() {
  const inicio = clienteTipos.indexOf("export type ReportOverview = {");
  assert.notEqual(inicio, -1, "`ReportOverview` sumiu de api.ts");
  const recorte = clienteTipos.slice(inicio, inicio + 4_000);
  const abrePagamentos = recorte.indexOf("payments: {");
  assert.notEqual(abrePagamentos, -1, "`payments` sumiu de `ReportOverview`");
  const fecha = recorte.indexOf("\n  };", abrePagamentos);
  const corpo = semComentarios(recorte.slice(abrePagamentos, fecha));
  const campos = [...corpo.matchAll(/(\w+Cents): number;/g)].map((m) => m[1]);
  assert.ok(
    campos.length > 5,
    `a varredura do tipo achou so ${campos.length} campos — provavelmente quebrou`,
  );
  return campos;
}

/** Os campos que o componente de fato DESENHA como barra. */
function camposDesenhados() {
  const inicio = centro.indexOf('t("reports.overview.sections.paymentsByMethod")');
  assert.notEqual(inicio, -1, "a secao de metodos sumiu do ReportsCenter");
  const abre = centro.indexOf("rows={[", inicio);
  assert.notEqual(abre, -1, "as linhas do grafico sumiram");
  const fecha = centro.indexOf("]}", abre);
  const corpo = semComentarios(centro.slice(abre, fecha));
  const campos = [...corpo.matchAll(/d\.payments\.(\w+Cents)/g)].map((m) => m[1]);
  assert.ok(
    campos.length > 5,
    `a varredura do grafico achou so ${campos.length} barras — provavelmente quebrou`,
  );
  return campos;
}

/*
 * `pendingCents` fica FORA das barras porque fica fora do total: pendencia nao
 * e dinheiro recebido, e desenha-la ao lado das outras diria que e. Este
 * contrato so afirma sobre o que o servidor SOMA.
 */
const FORA_DO_TOTAL = new Set(["pendingCents", "totalCents"]);

test("toda linha que o servidor soma no total tem uma barra no grafico", () => {
  const doServidor = linhasDoServidor();
  const doTipo = new Set(camposDoCliente());
  const desenhados = camposDesenhados();

  /*
   * O TIPO PRIMEIRO: sem o campo declarado, o componente nem compila a barra —
   * e foi assim que as duas linhas de maquininha do sistema chegaram ao
   * payload sem chegar a tela.
   */
  for (const [campo, metodo] of doServidor) {
    if (FORA_DO_TOTAL.has(campo)) continue;
    assert.ok(
      doTipo.has(campo),
      `o servidor devolve "${campo}" (${metodo}) e o tipo do cliente nao o declara`,
    );
  }

  for (const campo of doTipo) {
    if (FORA_DO_TOTAL.has(campo)) continue;
    assert.ok(
      desenhados.includes(campo),
      `"${campo}" entra em totalCents e nao vira barra: a soma do grafico fica menor que o total impresso ao lado, sem nada avisando`,
    );
  }

  // E o contrario: uma barra que le campo inexistente desenha `undefined`.
  for (const campo of desenhados) {
    assert.ok(doTipo.has(campo), `a barra le "${campo}", que o tipo nao declara`);
  }

  // Nenhuma barra repetida: contar o mesmo dinheiro duas vezes estoura o total.
  assert.equal(
    new Set(desenhados).size,
    desenhados.length,
    `barra duplicada no grafico: ${desenhados.join(", ")}`,
  );
});

test("a soma das barras fecha, ao centavo, com o totalCents do payload", () => {
  const desenhados = camposDesenhados();

  /*
   * Valores distintos por campo de proposito: com todos iguais, um campo
   * trocado por outro passaria despercebido. E primos para que nenhuma soma
   * parcial coincida com outra por acaso.
   */
  const primos = [
    1301, 1303, 1307, 1319, 1321, 1327, 1361, 1367, 1373, 1381, 1399, 1409,
  ];
  const pagamentos = {};
  camposDoCliente().forEach((campo, indice) => {
    if (FORA_DO_TOTAL.has(campo)) return;
    pagamentos[campo] = primos[indice % primos.length] * (indice + 1);
  });
  /*
   * `totalCents` montado como o SERVIDOR o monta: tudo o que nao e `PENDING`.
   * `pendingCents` recebe valor justamente para provar que ele NAO entra.
   */
  pagamentos.pendingCents = 999_999;
  pagamentos.totalCents = Object.entries(pagamentos)
    .filter(([campo]) => !FORA_DO_TOTAL.has(campo))
    .reduce((total, [, valor]) => total + valor, 0);

  const somaDasBarras = desenhados.reduce(
    (total, campo) => total + pagamentos[campo],
    0,
  );

  assert.equal(
    somaDasBarras,
    pagamentos.totalCents,
    `a soma das barras (${somaDasBarras}) nao fecha com o total exibido (${pagamentos.totalCents}). A diferenca e ${pagamentos.totalCents - somaDasBarras} centavos de dinheiro real que o grafico nao mostra em lugar nenhum`,
  );
});

test("as duas linhas da maquininha do sistema existem, separadas, nos dois catalogos", () => {
  const doServidor = linhasDoServidor();

  /*
   * DUAS e nao uma: debito liquida em D+1 e credito em D+30 (ou por parcela).
   * Uma barra so somaria dinheiro que ja esta na conta com dinheiro que o
   * provedor ainda deve — que e a pergunta que estas linhas existem para
   * responder.
   */
  assert.equal(doServidor.get("cardTerminalCreditCents"), "CARD_TERMINAL_CREDIT");
  assert.equal(doServidor.get("cardTerminalDebitCents"), "CARD_TERMINAL_DEBIT");

  const desenhados = camposDesenhados();
  assert.ok(desenhados.includes("cardTerminalCreditCents"));
  assert.ok(desenhados.includes("cardTerminalDebitCents"));

  /*
   * Separadas das barras de maquininha (outra adquirente, digitada a mao) e da
   * de cartao online (link, sem aparelho): tres origens de dinheiro, tres
   * conferencias. Rotulos iguais fariam o dono conferir contra um extrato o
   * total de outro.
   */
  for (const [idioma, catalogo] of [
    ["pt-BR", ptBRReports],
    ["en-US", enUSReports],
  ]) {
    const metodos = catalogo.reports.methods;
    for (const chave of ["cardTerminalCredit", "cardTerminalDebit"]) {
      assert.equal(
        typeof metodos[chave],
        "string",
        `${idioma} nao tem "reports.methods.${chave}" — a barra sairia com a chave crua no eixo`,
      );
    }
    const rotulos = [
      metodos.credit,
      metodos.debit,
      metodos.cardOnline,
      metodos.cardTerminalCredit,
      metodos.cardTerminalDebit,
    ];
    assert.equal(
      new Set(rotulos).size,
      rotulos.length,
      `${idioma}: duas origens de cartao com o mesmo rotulo — o dono nao tem como saber qual extrato conferir`,
    );
  }
});
