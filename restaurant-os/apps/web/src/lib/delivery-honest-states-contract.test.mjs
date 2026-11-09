import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createCourierLinkAttempts } from "../components/delivery/courier-link-attempt.js";
import {
  courierReportRollup,
  courierReportState,
} from "../components/delivery/courier-report.js";

/**
 * ESTADO HONESTO NAS TELAS DE ENTREGA.
 *
 * Quatro achados da auditoria de superficie viviam na mesma familia: uma
 * consulta rejeita e a tela ESCONDE a rejeicao — vira "carregando" eterno,
 * vira "nenhum produto", vira uma equipe de zero pessoas — ou uma escrita de
 * dinheiro falha e a tela nao diz nada. Este contrato trava a correcao dos
 * quatro. Ele le o codigo-fonte porque o apps/web nao tem harness de render
 * (`pnpm --filter @restaurant-os/web test` = `node --test ./src/lib/*.test.mjs`);
 * a unidade que da para exercitar de verdade — o parser de percentual — e
 * exercitada como funcao, nao como texto.
 */

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const readCatalogWithDelivery = async (locale) =>
  (
    await Promise.all([
      read(`../i18n/locales/${locale}.ts`),
      read(`../i18n/locales/parts/${locale}.delivery.ts`),
      read(`../i18n/locales/parts/${locale}.deliveryOnDemand.ts`),
    ])
  ).join("\n");

const [
  courier,
  location,
  newDelivery,
  ptBr,
  enUs,
  deliveryCss,
  routes,
  report,
  reportTypes,
  linkSender,
  linkActions,
  apiClient,
] = await Promise.all([
  read("../components/delivery/CourierOperationsModal.tsx"),
  read("../components/delivery/DeliveryLocationCard.tsx"),
  read("../components/delivery/NewDeliveryModal.tsx"),
  // Core + delivery + deliveryOnDemand: registration validation arrives with
  // CourierOperationsModal, which waits for its existing locale boundary.
  readCatalogWithDelivery("pt-BR"),
  readCatalogWithDelivery("en-US"),
  read("../components/delivery/delivery-v2.css"),
  read("../components/delivery/RoutesDeliveries.tsx"),
  read("../components/delivery/courier-report.js"),
  read("../components/delivery/courier-report.d.ts"),
  read("../components/delivery/courier-link.ts"),
  read("../components/delivery/CourierLinkActions.tsx"),
  read("./api.ts"),
]);

/**
 * Reproducao fiel de `parsePercentInput` (CourierOperationsModal.tsx). O
 * componente e TSX e nao pode ser importado por `node --test`; a copia abaixo
 * e mantida honesta pela assercao de texto em "o ramo PERCENT_OF_FEE ...".
 */
function parsePercentInput(texto) {
  const limpo = texto.trim().replace(",", ".");
  if (limpo === "") return { ok: false, code: "EMPTY" };
  const valor = Number(limpo);
  if (!Number.isFinite(valor)) return { ok: false, code: "FORMAT" };
  if (valor < 0 || valor > 100) return { ok: false, code: "RANGE" };
  return { ok: true, bps: Math.round(valor * 100) };
}

test("percentual invalido tem MOTIVO, nunca um undefined mudo", () => {
  // O defeito: 150, "12x" e "" devolviam o mesmo `undefined`, o campo era
  // omitido do PATCH, o servidor revalidava o valor VELHO e a tela dizia
  // "atualizado" com o entregador ganhando o percentual de antes.
  assert.deepEqual(parsePercentInput("150"), { ok: false, code: "RANGE" });
  assert.deepEqual(parsePercentInput("-1"), { ok: false, code: "RANGE" });
  assert.deepEqual(parsePercentInput("12x"), { ok: false, code: "FORMAT" });
  assert.deepEqual(parsePercentInput("   "), { ok: false, code: "EMPTY" });
  assert.deepEqual(parsePercentInput(""), { ok: false, code: "EMPTY" });

  // Os validos continuam validos, com virgula ou ponto, e 0% segue sendo uma
  // escolha legitima (o entregador ganha por outro criterio).
  assert.deepEqual(parsePercentInput("12,5"), { ok: true, bps: 1250 });
  assert.deepEqual(parsePercentInput("12.5"), { ok: true, bps: 1250 });
  assert.deepEqual(parsePercentInput("0"), { ok: true, bps: 0 });
  assert.deepEqual(parsePercentInput("100"), { ok: true, bps: 10_000 });
});

test("o ramo PERCENT_OF_FEE aborta o submit em vez de omitir o campo", () => {
  assert.doesNotMatch(
    courier,
    /paraPontosBase/,
    "o parser mudo nao pode voltar a existir",
  );
  assert.match(
    courier,
    /function parsePercentInput\(texto: string\): PercentParse \{[\s\S]*?if \(limpo === ""\) return \{ ok: false, code: "EMPTY" \};[\s\S]*?if \(!Number\.isFinite\(valor\)\) return \{ ok: false, code: "FORMAT" \};[\s\S]*?if \(valor < 0 \|\| valor > 100\) return \{ ok: false, code: "RANGE" \};/,
    "a copia exercitada acima precisa espelhar o parser do componente",
  );
  /*
   * `setMessage` virou `aviso` em 18/09/2026: toda mensagem passa pelo mesmo
   * ponto porque a faixa de aviso ganhou uma ACAO opcional ("definir
   * pagamento"), e uma acao sobrevivendo a mensagem seguinte apontaria para a
   * pendencia errada. A assercao continua sendo a mesma — o early-return — so
   * que escrita com o nome novo.
   */
  assert.match(
    courier,
    /form\.payModel === "PERCENT_OF_FEE"\) \{\s*if \(!percentResult\.ok\) \{\s*aviso\(t\(percentErrorKey\(percentResult\.code\)\)\);\s*return;\s*\}\s*pagamento\.payPercentBps = percentResult\.bps;/,
    "sem o early-return o submit segue e o servidor confirma o valor velho",
  );
  // Espelha os ramos FIXED/PER_KM: erro visivel no proprio campo.
  assert.match(courier, /aria-invalid=\{!percentResult\.ok\}/);
  assert.match(
    courier,
    /\{!percentResult\.ok && \(\s*<small role="alert">\s*\{t\(percentErrorKey\(percentResult\.code\)\)\}/,
  );
});

test("resumo de entregadores nao fica preso em 'carregando' quando a query falha", () => {
  assert.match(
    courier,
    /: summaryQuery\.isError\s*\?\s*t\("delivery\.couriers\.summary\.periodUnavailable"\)\s*:\s*t\("delivery\.couriers\.summary\.loadingPeriod"\)/,
    "falha e carga precisam de rotulos diferentes no periodo",
  );
  assert.match(
    courier,
    /\{summaryQuery\.isError && \(\s*<div className="rd-load-alert" role="alert">[\s\S]*?loadFailureText\(\s*t,\s*summaryQuery\.error,\s*t\("delivery\.couriers\.summary\.loadError"\),\s*\)[\s\S]*?onClick=\{\(\) => void summaryQuery\.refetch\(\)\}/,
    "a falha precisa de motivo real + retry, nao de painel vazio",
  );
});

test("equipe de entregadores nunca vira 'zero pessoas' por falha de carga", () => {
  assert.match(
    courier,
    /couriersQuery\.data\s*\?\s*t\("delivery\.couriers\.team\.people", \{\s*count: couriersQuery\.data\.length,\s*\}\)\s*:\s*t\("delivery\.couriers\.team\.countUnknown"\)/,
  );
  assert.match(
    courier,
    /\{couriersQuery\.isError && \(\s*<div className="rd-load-alert" role="alert">[\s\S]*?onClick=\{\(\) => void couriersQuery\.refetch\(\)\}/,
  );
});

test("salvar zonas de entrega falha em voz alta e nunca sobre um estado nao lido", () => {
  assert.match(
    location,
    /\{saveZones\.isError && \(\s*<p className="dloc-err" role="alert">\s*\{operatorErrorMessage\(\s*saveZones\.error,\s*t,\s*t\("delivery\.location\.zonesSaveError"\),\s*\)\}/,
    "config de dinheiro que falha em silencio faz a filial cobrar a tabela velha",
  );
  // A trava do POST cego: sem GET /delivery/config resolvido, `zones` e null e
  // o corpo enviado seria `{ maxKm: 10, zones: [] }` — o padrao do componente
  // apagando a tabela real da filial.
  assert.match(location, /const zonesLoaded = zones !== null;/);
  assert.match(
    location,
    /disabled=\{\s*saveZones\.isPending\s*\|\|\s*!zonesLoaded\s*\|\|\s*invalidFeeIndexes\.size > 0\s*\}/,
  );
  assert.match(
    location,
    /\{configQuery\.isError && \(\s*<p className="dloc-err" role="alert">\s*\{t\("delivery\.location\.zonesLoadError"\)\}[\s\S]*?onClick=\{\(\) => void configQuery\.refetch\(\)\}/,
    "sem retry a falha de carga tranca a tela de faixas sem saida",
  );
  // Endereco: o motivo do servidor vence o "nao encontrado" fixo (403/500
  // mandavam reescrever um endereco que estava certo).
  assert.match(
    location,
    /\{save\.isError && \(\s*<p className="dloc-err" role="alert">\s*\{operatorErrorMessage\(\s*save\.error,\s*t,\s*t\("delivery\.location\.notFound"\),?\s*\)\}/,
  );
});

test("erro de cardapio no NewDeliveryModal nao se disfarca de catalogo vazio", () => {
  assert.match(
    newDelivery,
    /\{productsQuery\.isError && \(\s*<div className="ndl-quote is-out" role="alert">[\s\S]*?t\("delivery\.new\.menuLoadError"\)[\s\S]*?onClick=\{\(\) => void productsQuery\.refetch\(\)\}/,
  );
  assert.match(
    newDelivery,
    /!productsQuery\.isLoading &&\s*!productsQuery\.isError &&\s*filtered\.length === 0/,
    "a mensagem de lista vazia so pode aparecer quando a carga deu certo",
  );
  assert.match(
    newDelivery,
    /search\.trim\(\)\s*\?\s*t\("delivery\.new\.noSearchResults"\)\s*:\s*t\("delivery\.new\.noProducts"\)/,
    "busca sem resultado e catalogo vazio sao diagnosticos diferentes",
  );
});

test("erro de cardapio no Novo pedido nao se disfarca de catalogo vazio", async () => {
  // O mesmo diagnostico do NewDeliveryModal, na grade do "Novo pedido"
  // (08/11/2026): falha de carga e alerta com "Tentar novamente"; vazio so
  // depois de carregar; busca sem resultado e categoria vazia sao outra frase.
  const catalog = (await read("../features/novo-pedido/ui/Catalog.tsx")).replace(/\r\n/g, "\n");
  const controller = (await read("../features/novo-pedido/hooks/use-novo-pedido.ts")).replace(/\r\n/g, "\n");
  assert.match(
    catalog,
    /if \(np\.productsState === "error"\) \{\s*body = \(\s*<div className="np-empty" role="alert">[\s\S]*?t\("novoPedido\.catalog\.error"\)[\s\S]*?onClick=\{np\.retryProducts\}/,
  );
  assert.match(catalog, /\} else if \(np\.productsState === "loading"\) \{/);
  assert.match(
    catalog,
    /result\.term\s*\?\s*t\("novoPedido\.catalog\.empty"[\s\S]*?: mine\s*\?\s*t\("novoPedido\.catalog\.emptyCategory"\)\s*: t\("novoPedido\.catalog\.emptyMenu"\)/,
  );
  assert.match(
    controller,
    /productsQuery\.isError && !productsQuery\.data\s*\?\s*"error"/,
  );
});

test("toda chave nova de entrega existe nos DOIS catalogos", () => {
  const novas = [
    "percentEmpty:",
    "percentFormat:",
    "percentRange:",
    "zonesHint:",
    "periodUnavailable:",
    "countUnknown:",
    "zonesLoadError:",
    "zonesSaveError:",
    "menuLoadError:",
    "noSearchResults:",
  ];
  for (const chave of novas) {
    assert.ok(ptBr.includes(chave), `pt-BR sem ${chave}`);
    assert.ok(enUs.includes(chave), `en-US sem ${chave}`);
  }
  // `loadError` ja existe em outros blocos: ancoro nos blocos de entrega.
  for (const [nome, catalogo] of [
    ["pt-BR", ptBr],
    ["en-US", enUs],
  ]) {
    assert.match(
      catalogo,
      /loadingPeriod: "[^"]*",\s*periodUnavailable: "[^"]*",\s*loadError: "[^"]*",/,
      `${nome}: resumo de entregadores sem loadError`,
    );
    assert.match(
      catalogo,
      /loadError: "[^"]*",\s*countUnknown: "[^"]*",/,
      `${nome}: equipe de entregadores sem loadError`,
    );
  }
});

/* ==========================================================================
 * O RELATO DO MOTOBOY PELO LINK (18/09/2026)
 *
 * O portal do entregador deixa ele dizer "entreguei" e "voltei". Isso e
 * RELATO, e relato nao e baixa: a tela pode MOSTRAR o que ele disse, nunca
 * fechar dinheiro por ele. E o link e credencial: nao aparece na tela sem ter
 * sido emitido, e nao e revogado sem pergunta.
 * ======================================================================== */

test("o relato do motoboy nunca substitui a baixa que registra dinheiro", () => {
  /*
   * "Entregue pelo motoboy · confirmar" e uma FRASE DE ESTADO, e ela mora na
   * LINHA DE ESTADO do cartao — uma vez so. A acao logo abaixo continua sendo
   * `onDeliver`, que abre o acerto e chama `api.deliveryDeliver` — a baixa que
   * exige conta e registra o dinheiro. Se um dia a frase virar atalho, esta
   * assercao cai.
   */
  assert.match(
    routes,
    /<span className="rd-row-report" data-tone=\{report\?\.tone\}>\s*\{reportText\}/,
    "a frase do relato saiu da linha de estado do cartao",
  );
  const botaoBaixa = routes.slice(
    // A ANCORA MUDOU DE FORMA, NAO DE SENTIDO: o guarda da baixa virou
    // `podeBaixar`, uma expressao com nome proprio, porque passou a perguntar
    // pelo dinheiro e nao mais so pelo status. O que este teste prende — que o
    // botao existe e chama `onDeliver` — e o mesmo.
    routes.indexOf("{podeBaixar && ("),
    routes.indexOf("{canConfirmReturn &&"),
  );
  assert.ok(botaoBaixa.length > 0, "o botao da baixa sumiu do cartao");
  assert.match(botaoBaixa, /onClick=\{\(\) => onDeliver\(d\.id\)\}/);
  /*
   * O QUE A ANCORA ANTIGA AFIRMAVA DE GRACA, e agora e dito em voz alta.
   *
   * Enquanto a condicao morava no `&&` do JSX, apontar para ela ja provava
   * qual era. Agora que ela tem nome, o nome sozinho nao prova nada: um
   * `podeBaixar` que esquecesse `!d.settledAt` deixaria o botao da baixa
   * aparecer numa entrega ja paga, e este arquivo continuaria verde.
   *
   * Desde o 4.8 (Entregas V3) o guarda tambem pergunta pela TENTATIVA: a
   * parada que a loja mandou voltar (`attemptEndedAt`) nao se baixa — o
   * servidor recusa com 409 DELIVERY_ATTEMPT_ENDED, e o Recolher recebe a
   * mercadoria.
   */
  assert.match(
    routes,
    /const podeBaixar =\s*canDeliver &&\s*\(d\.status === "DISPATCHED" \|\| d\.status === "DELIVERED"\) &&\s*!d\.attemptEndedAt &&\s*!d\.settledAt;/,
    "o guarda da baixa deixou de exigir permissao, os dois estados ou o dinheiro em aberto",
  );
  assert.match(
    routes,
    /api\.deliveryDeliver\(token as string, value\.id, value\.body\)/,
  );
  assert.doesNotMatch(
    routes,
    /courierReportedDeliveredAt[\s\S]{0,400}?deliveryDeliver/,
    "o relato do motoboy nao pode disparar a baixa",
  );
  // E a confirmacao do retorno continua sendo a rota de sempre.
  assert.match(routes, /api\.deliveryConfirmReturn\(token as string, id\)/);
});

test("o botao de acao do cartao tem VERBO FIXO: a frase do relato nunca e rotulo dele", () => {
  /*
   * A FRASE APARECIA DUAS VEZES NO MESMO CARTAO, e a segunda vez estragava o
   * botao. Um cartao despachado com relato lia "Entregue pelo motoboy ·
   * confirmar" na linha de estado E no botao logo abaixo. No ramo da volta era
   * pior: o botao que CONFIRMA O RETORNO passava a se chamar "Voltando ·
   * previsto 14:32" — um ESTADO, nao uma acao, ao lado de uma operacao que
   * registra dinheiro. Quem le um botao le o que ele FAZ.
   *
   * O estado fica na linha de estado; o botao volta ao verbo fixo que ja
   * existia — `delivery.routes.deliver` e `delivery.routes.confirmReturn`.
   */
  const inicioBaixa = routes.indexOf("{podeBaixar && (");
  const inicioRetorno = routes.indexOf("{canConfirmReturn &&");
  const fimRetorno = routes.indexOf("{canReassign && (", inicioRetorno);
  assert.ok(inicioBaixa > 0 && inicioRetorno > inicioBaixa);
  assert.ok(fimRetorno > inicioRetorno, "o ramo do retorno mudou de forma");
  const botoes = [
    ["baixa", routes.slice(inicioBaixa, inicioRetorno), "deliver"],
    ["retorno", routes.slice(inicioRetorno, fimRetorno), "confirmReturn"],
  ];
  for (const [nome, trecho, chave] of botoes) {
    assert.match(
      trecho,
      new RegExp(`\\{t\\("delivery\\.routes\\.${chave}"\\)\\}`),
      `o botao da ${nome} perdeu o verbo fixo delivery.routes.${chave}`,
    );
    assert.doesNotMatch(
      trecho,
      /reportText/,
      `o botao da ${nome} usa a frase do relato como rotulo`,
    );
    assert.doesNotMatch(
      trecho,
      /report\?\.kind/,
      `o rotulo do botao da ${nome} depende do relato`,
    );
    for (const frase of [
      "courierReportedDelivered",
      "courierReportedReturn",
      "returnLate",
      "returningDue",
    ]) {
      assert.ok(
        !trecho.includes(frase),
        `o botao da ${nome} usa ${frase} como rotulo`,
      );
    }
  }
});

test("'atrasado' so existe quando o servidor diz, nunca por conta do relogio", () => {
  /*
   * `returnLate` chega decidido (`now > returnDueAt + 10 min && !returnedAt`,
   * relogio do servidor) e `awaitingReturnLate` ja vem contado. O tablet do
   * balcao pode estar com a hora errada; a fila de retornos vencidos nao pode
   * depender disso. `returnDueAt` so vira hora prevista.
   */
  assert.match(report, /delivery\.returnLate === true/);
  assert.match(report, /kind: "returnLate", tone: "danger"/);
  /* Sem os comentarios: o arquivo EXPLICA `Date.now()` para dizer por que nao
     o usa, e a explicacao nao pode reprovar a regra que ela descreve. */
  const codigoDoRelato = report
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");
  assert.doesNotMatch(
    codigoDoRelato,
    /Date\.parse\([a-zA-Z]+\.returnDueAt\)/,
    "comparar returnDueAt com o relogio local inventa o atraso",
  );
  assert.doesNotMatch(
    codigoDoRelato,
    /Date\.now\(\)/,
    "o modulo do relato nao tem relogio proprio",
  );
  assert.match(
    routes,
    /counts\.awaitingReturnLate > 0 && \(/,
    "a faixa conta o atraso do servidor, nao o da pagina",
  );
  assert.doesNotMatch(
    routes,
    /returnDueAt[^\n]*Date\.(now|parse)/,
    "a tela nao subtrai datas para decidir atraso",
  );
  // O rotulo previsto usa a hora do carimbo, e so.
  assert.match(
    routes,
    /t\("delivery\.routes\.returningDue", \{ time: formatTime\(report\.at\) \}\)/,
  );
});

test("o link do entregador nao aparece na tela sem ter sido emitido", () => {
  /*
   * O token cru sai de UMA resposta so: a de mandar. O estado do link (`GET`)
   * e a revogacao nunca o carregam — entao "Copiar link" so pode existir com
   * um `issue` desta sessao na mao, e a tela nunca monta uma URL de portal.
   */
  assert.match(linkActions, /\{issue && \(/, "copiar link sem issue na mao");
  assert.match(linkActions, /navigator\.clipboard\.writeText\(issue\.href\)/);
  assert.match(linkActions, /if \(!issue\) return;/);
  for (const [nome, fonte] of [
    ["RoutesDeliveries", routes],
    ["CourierLinkActions", linkActions],
    ["courier-link", linkSender],
    ["CourierOperationsModal", courier],
  ]) {
    assert.doesNotMatch(
      fonte,
      /\/pedir\/e\//,
      `${nome} monta o caminho do portal em vez de usar o href emitido`,
    );
  }
  // A mensagem do WhatsApp e a do SERVIDOR, verbatim.
  assert.match(linkSender, /message: data\.message/);
  assert.match(linkSender, /whatsAppNoticeHref\(\{\s*phone: target\.phone,/);
});

test("revogar o link do entregador pergunta antes", () => {
  /*
   * Revogar invalida o link que esta no celular do motoboy AGORA: ele para de
   * relatar no meio da rota ate receber outro. Um toque sem pergunta faria
   * isso em silencio.
   */
  assert.match(linkActions, /const \[asking, setAsking\] = useState\(false\)/);
  assert.match(
    linkActions,
    /onClick=\{\(\) => \{\s*setNote\(null\);\s*setAsking\(true\);/,
  );
  assert.match(
    linkActions,
    /\{t\("delivery\.courierLink\.revokeAsk", \{ name: courier\.name \}\)\}/,
  );
  assert.match(linkActions, /onClick=\{\(\) => revokeMut\.mutate\(\)\}/);
  assert.match(linkActions, /t\("delivery\.courierLink\.revokeCancel"\)/);
  assert.doesNotMatch(
    linkActions,
    /t\("delivery\.courierLink\.revoke"\)\}\s*<\/button>[\s\S]{0,200}?revokeMut\.mutate/,
    "o botao que abre a pergunta nao pode revogar direto",
  );
  // E o token da sessao e esquecido junto: ele deixou de valer.
  assert.match(linkActions, /sender\.forget\(courier\.id\)/);
});

/* ==========================================================================
 * A CHAVE DE IDEMPOTENCIA DAS DUAS ACOES DO LINK
 *
 * O inventario de idempotencia promete que "o duplo clique do operador nao
 * pode contar dois envios nem revogar duas vezes — e a resposta do envio
 * carrega o link, que uma retentativa perdida de rede precisa receber IGUAL,
 * nao um segundo". O cliente nao entregava: `apiFetch` carimba chave ALEATORIA
 * quando quem chama nao traz a sua, e as duas chamadas do link nao traziam.
 * ======================================================================== */

test("a mesma tentativa do operador carrega a MESMA chave, e so o sucesso a troca", () => {
  let n = 0;
  const attempts = createCourierLinkAttempts(() => `n${++n}`);
  const bruno = "11111111-2222-3333-4444-555555555555";

  // Duplo clique e retentativa depois do timeout: uma intencao, uma chave.
  const primeiro = attempts.key("issue", bruno);
  assert.equal(attempts.key("issue", bruno), primeiro);
  assert.equal(attempts.key("issue", bruno), primeiro);
  assert.equal(n, 1, "a tentativa aberta sorteou chave de novo");
  assert.equal(primeiro, `courier.link.issue.${bruno}.n1`);

  // Mandar DE NOVO, de proposito, e outra intencao — e o reenvio conta:
  // o servidor renova o link por 30 dias e incrementa `sentCount`.
  attempts.settle("issue", bruno);
  const segundo = attempts.key("issue", bruno);
  assert.notEqual(segundo, primeiro);

  // Revogar e outra acao, com tentativa propria, e revogar DE NOVO depois de
  // emitir outro link precisa revogar de verdade.
  const revoga = attempts.key("revoke", bruno);
  assert.equal(revoga, `courier.link.revoke.${bruno}.n3`);
  assert.notEqual(revoga, segundo);
  attempts.settle("revoke", bruno);
  assert.notEqual(attempts.key("revoke", bruno), revoga);

  // Entregadores diferentes nunca compartilham tentativa.
  const sandra = "99999999-8888-7777-6666-555555555555";
  assert.notEqual(attempts.key("issue", sandra), attempts.key("issue", bruno));

  // E a chave cabe no alfabeto do kernel (^[A-Za-z0-9._:-]{8,200}$), mesmo
  // com um id sujo ou gigante: trocar caractere mantem a chave ESTAVEL.
  for (const chave of [
    attempts.key("issue", "del/10 42#x"),
    attempts.key("revoke", "d".repeat(400)),
  ]) {
    assert.match(chave, /^[A-Za-z0-9._:-]{8,200}$/);
  }
  assert.equal(
    attempts.key("issue", "del/10 42#x"),
    "courier.link.issue.del-10-42-x.n6",
  );
  assert.throws(() => attempts.key("issue", ""), /without_courier/);
  assert.throws(() => attempts.key("send", bruno), /unknown_action/);
});

test("as duas chamadas do link levam a chave da tentativa, nao o sorteio do apiFetch", () => {
  /*
   * `apiFetch` so sorteia quando quem chama NAO traz chave (api.ts): sem chave
   * propria, uma retentativa depois de timeout produzia outro recibo, outro
   * `sentCount++` e outro `expiresAt` — dois envios contados para um toque.
   */
  assert.match(
    apiClient,
    /!options\.idempotencyKey\s*\)\s*\{[\s\S]{0,400}?idempotencyKey: randomRequestKey\(\)/,
    "o sorteio de apiFetch mudou de forma; a justificativa deste contrato caiu",
  );
  // Emitir e revogar passam a sua.
  assert.match(
    apiClient,
    /deliveryCourierLinkIssue\([\s\S]{0,400}?idempotencyKey,/,
  );
  assert.match(
    apiClient,
    /deliveryCourierLinkRevoke\([\s\S]{0,300}?idempotencyKey,/,
  );
  // E quem chama e a tela, com o registro de tentativas.
  assert.match(linkSender, /createCourierLinkAttempts\(\)/);
  assert.match(linkSender, /attempts\.key\("issue", target\.id\)/);
  assert.match(linkSender, /attempts\.settle\("issue", target\.id\)/);
  assert.match(linkActions, /attempts\.key\("revoke", courier\.id\)/);
  assert.match(linkActions, /attempts\.settle\("revoke", courier\.id\)/);
  // A tentativa so fecha no SUCESSO: no erro a chave fica, e a retentativa
  // reexecuta o comando (FAILED e re-executavel no kernel) em vez de virar um
  // segundo envio.
  for (const [nome, fonte] of [
    ["sender", linkSender],
    ["ficha", linkActions],
  ]) {
    assert.doesNotMatch(
      fonte,
      /onError:[\s\S]{0,200}?attempts\.settle/,
      `${nome}: o erro nao pode fechar a tentativa`,
    );
  }
});

test("a posicao ao vivo do mapa vem do servidor, e cala a simulacao dela", async () => {
  assert.match(report, /export function couriersWithLivePosition/);
  assert.match(reportTypes, /export function couriersWithLivePosition/);
  const motores = await Promise.all([
    read("../components/delivery/MapboxDeliveryMap.tsx"),
    read("../components/delivery/LeafletDeliveryMap.tsx"),
  ]);
  for (const fonte of motores) {
    /*
     * A simulacao daquela pessoa continua calando com posicao real — mas so o
     * MARCADOR. A entrada do veiculo fica, e com ela a rota: ela e o tracado
     * do OSRM, dado real, e nada nela depende da simulacao. Tirar a entrada
     * (era o que o `!` desta condicao fazia) apagava a linha inteira daquela
     * entrega — e como a frescura da posicao e reavaliada a cada snapshot,
     * sinal instavel destruia e recriava source e layer em ciclo.
     */
    assert.match(
      fonte,
      /const live = Boolean\(d\.courierId && liveCourierIds\.has\(d\.courierId\)\);/,
      "um motor nao sabe mais quem ja manda posicao real",
    );
    assert.doesNotMatch(
      fonte,
      /!\(d\.courierId && liveCourierIds\.has\(d\.courierId\)\)/,
      "a rota real nao pode sair do mapa junto com o marcador simulado",
    );
    assert.match(fonte, /courierLiveMarkerHtml\(/, "motor sem marcador vivo");
  }
  /* Sem posicao fresca nada acende: a ficha diz a IDADE da ultima. Desde
     20/09/2026 quem escolhe a unidade e `lastPositionText` (minutos, horas ou
     dias) — a ficha dizia "ha 387 min", que e verdade e nao informa. O que
     este contrato guarda continua sendo que a idade SEJA DITA, e nao a
     formatacao dela, que tem teste proprio. */
  assert.match(routes, /lastPositionText\(position\.minutes, t\)/);
  assert.match(
    routes,
    /from "\.\/courier-position-text"/,
    "a ficha perdeu a fonte da idade",
  );
  assert.match(routes, /data-live=\{position\?\.live \? "" : undefined\}/);
});

test("toda chave nova do relato e do link existe nos DOIS catalogos", () => {
  const novas = [
    "courierReportedDelivered:",
    "courierReportedReturn:",
    "returnLate:",
    "returningDue:",
    "bandReturnLate_one:",
    "courierLive:",
    "courierLastPosition_one:",
    "tagLive:",
    "courierLiveAria:",
    "revokeAsk:",
    "revokeConfirm:",
    "revokeCancel:",
    "neverSent:",
    "neverSeen:",
    /*
     * Os tres rotulos do cracha da moto PARADA por relato do motoboy. Eles
     * nao viajam como texto: geo-sim.ts devolve a CHAVE em
     * MOVEMENT_HALT_TAG_KEY e os dois motores chamam t() com ela. Uma chave
     * que nao exista no catalogo nao deixa nada vermelho — ela simplesmente
     * aparece crua no mapa do dono, e foi assim que as tres nasceram
     * faltando: a frente que escreveu o motor nao era dona do catalogo.
     * Este contrato e o que impede a proxima chave de chegar sozinha.
     */
    "tagArrived:",
    "tagReportedDelivered:",
    "tagReportedReturn:",
  ];
  for (const chave of novas) {
    assert.ok(ptBr.includes(chave), `pt-BR sem ${chave}`);
    assert.ok(enUs.includes(chave), `en-US sem ${chave}`);
  }
  /*
   * A simulacao deixou de escolher palavra: as duas chaves que so ela usava
   * sairam dos catalogos em vez de ficarem como texto orfao. "Confirmar
   * chegada" e "Voltando a loja" eram decididas por `simulationArrived`, e o
   * entregador simulado chega sempre na hora.
   */
  for (const [nome, catalogo] of [
    ["pt-BR", ptBr],
    ["en-US", enUs],
  ]) {
    assert.ok(
      !catalogo.includes("confirmArrival:"),
      `${nome}: "confirmar chegada" era decidido pela simulacao`,
    );
    assert.ok(
      !catalogo.includes("returningToStore:"),
      `${nome}: "voltando a loja" era decidido pela simulacao`,
    );
  }
});

test("o aviso de falha de carga tem estilo proprio (nao herda o do iFood)", () => {
  assert.match(deliveryCss, /\.rd-load-alert \{/);
  assert.match(deliveryCss, /\.rd-load-alert > button \{/);
  // Area components/delivery tem legacyVarRefs = 0 na catraca de tokens: so
  // --ros-* pode entrar aqui.
  const bloco = deliveryCss.slice(
    deliveryCss.indexOf(".rd-load-alert {"),
    deliveryCss.indexOf(".rd-ifood-cancel {"),
  );
  const vars = [...bloco.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
  assert.ok(vars.length > 0);
  for (const nome of vars) {
    assert.ok(nome.startsWith("--ros-"), `token legado no bloco: ${nome}`);
  }
});

/* -------------------------------------------------------------------------- */
/* O "CHEGUEI" DO MOTOBOY (18/09/2026): o servidor gravava, a tela jogava fora. */
/* -------------------------------------------------------------------------- */

/** So o cartao EM ROTA, onde o cronometro e o selo de chegada moram. */
const cartaoAtivo = routes.slice(routes.indexOf("const ActiveRow = memo("));

/** Uma entrega em rota sem nenhum carimbo de relato: o cartao mudo. */
const emRota = {
  status: "DISPATCHED",
  arrivedAt: null,
  returnedAt: null,
  returnLate: false,
  courierReportedDeliveredAt: null,
  courierReportedReturnAt: null,
  returnDueAt: null,
};

test('o "Cheguei" do motoboy vira estado: `arrivedAt` fala, e perde para "entreguei"', () => {
  /*
   * O DONO TOCOU "CHEGUEI" E A TELA NAO DISSE NADA. O servidor grava
   * `arrivedAt` com `arrivedLatitude`/`arrivedLongitude`, emite
   * `delivery.updated` pos-commit e o painel refaz a consulta — o campo
   * chegava no DTO e MORRIA ali: `courierReportState` nao o aceitava nem no
   * `Pick`, e nenhuma tela de entrega o lia uma vez sequer. Byte certo, pixel
   * nenhum.
   *
   * Agora ele tem estado proprio. Vence o silencio e PERDE para "entreguei":
   * com os dois carimbos, o que o operador precisa ler e o que ainda falta, e
   * o que falta e a BAIXA (dinheiro, conta) — que continua sendo do operador.
   */
  assert.equal(courierReportState(emRota), null, "sem carimbo o cartao e mudo");

  const chegou = courierReportState({
    ...emRota,
    arrivedAt: "2026-09-18T17:42:00.000Z",
  });
  assert.deepEqual(
    chegou,
    {
      kind: "reportedArrived",
      tone: "report",
      at: "2026-09-18T17:42:00.000Z",
    },
    '"Cheguei" sozinho precisa virar reportedArrived',
  );

  assert.deepEqual(
    courierReportState({
      ...emRota,
      arrivedAt: "2026-09-18T17:42:00.000Z",
      courierReportedDeliveredAt: "2026-09-18T17:45:00.000Z",
    }),
    { kind: "reportedDelivered", tone: "report", at: null },
    '"entreguei" tem de vencer "cheguei" no mesmo cartao',
  );

  // A ficha do entregador tambem enxerga: fora do ROLLUP_ORDER o estado some.
  assert.deepEqual(
    courierReportRollup(
      [{ ...emRota, courierId: "c1", arrivedAt: "2026-09-18T17:42:00.000Z" }],
      "c1",
    ),
    {
      kind: "reportedArrived",
      tone: "report",
      at: "2026-09-18T17:42:00.000Z",
    },
  );

  // O tipo acompanha: sem `arrivedAt` no `Pick` o campo nem chega ao modulo.
  assert.match(reportTypes, /\| "arrivedAt"/, "o Pick nao aceita arrivedAt");
  assert.match(reportTypes, /\| "reportedArrived"/);

  /* O MODULO CONTINUA PURO: `at` sobe como CARIMBO CRU e quem formata a hora
     e a tela. Um `toLocaleTimeString` aqui dentro seria um relogio novo. */
  assert.doesNotMatch(report, /toLocaleTimeString|Intl\.DateTimeFormat/);
  assert.match(
    routes,
    /t\("delivery\.routes\.courierReportedArrived", \{\s*time: formatTime\(report\.at\),\s*\}\)/,
    "a tela precisa montar a frase com a hora formatada por ela",
  );
  assert.ok(ptBr.includes("courierReportedArrived:"), "pt-BR sem a frase");
  assert.ok(enUs.includes("courierReportedArrived:"), "en-US sem a frase");
});

/**
 * Reproducao fiel do cronometro do cartao em rota (`ActiveRow`,
 * RoutesDeliveries.tsx). O TSX nao pode ser importado por `node --test`; a
 * copia e mantida honesta pelas assercoes de texto do teste abaixo.
 */
function cronometroDoCartao(d, { etaSpent, remMin }) {
  const arrived = Boolean(d.arrivedAt);
  if (arrived) return { text: "delivery.routes.timerArrived", tone: "arrived" };
  if (etaSpent || remMin <= 0.2)
    return { text: "delivery.routes.timerEtaSpent", tone: "warn" };
  if (remMin < 3) return { text: "delivery.routes.timerEta", tone: "warn" };
  return { text: "delivery.routes.timerEta", tone: "ok" };
}

test("o selo verde de chegada nasce do carimbo do servidor, nunca do cronometro", () => {
  /*
   * ERA ESTE SELO QUE MENTIA. "chegou ao destino" e o cartao verde nasciam de
   * `simulationArrived` — relogio puro sobre `dispatchedAt + routeDurationSec`
   * — e o entregador SIMULADO chega sempre na hora: bastava o ETA vencer para
   * a tela afirmar uma chegada que ninguem tinha medido, com a moto ainda no
   * transito ou sem o motoboy ter aberto o link. Foi ele que fez o dono
   * acreditar que o "Cheguei" de verdade tinha funcionado.
   *
   * O contrato ja estava escrito 50 linhas acima, no mesmo arquivo: quem fala
   * e o carimbo do servidor, ou ninguem fala. Faltava o selo obedecer.
   */
  const etaVencido = { etaSpent: true, remMin: -2 };
  assert.deepEqual(
    cronometroDoCartao(emRota, etaVencido),
    { text: "delivery.routes.timerEtaSpent", tone: "warn" },
    "ETA vencido sem carimbo nao pode escrever chegada",
  );
  assert.deepEqual(
    cronometroDoCartao(
      { ...emRota, arrivedAt: "2026-09-18T17:42:00.000Z" },
      etaVencido,
    ),
    { text: "delivery.routes.timerArrived", tone: "arrived" },
  );
  // E sem carimbo, com tempo de sobra, continua sendo o ETA de sempre.
  assert.deepEqual(cronometroDoCartao(emRota, { etaSpent: false, remMin: 7 }), {
    text: "delivery.routes.timerEta",
    tone: "ok",
  });

  // A copia acima e o cartao de verdade: o selo le o CARIMBO.
  assert.match(cartaoAtivo, /const arrived = Boolean\(d\.arrivedAt\);/);
  assert.doesNotMatch(
    cartaoAtivo,
    /const arrived = simulationArrived\(/,
    "o selo voltou a nascer do relogio simulado",
  );
  assert.match(
    cartaoAtivo,
    /if \(arrived\)\s*timer = \{ text: t\("delivery\.routes\.timerArrived"\), tone: "arrived" \};/,
  );
  assert.match(
    cartaoAtivo,
    /else if \(etaSpent \|\| remMin <= 0\.2\)\s*timer = \{ text: t\("delivery\.routes\.timerEtaSpent"\), tone: "warn" \};/,
    "o ETA vencido tinge o cronometro, mas nao escreve chegada",
  );
  // O cartao verde (`is-arrived`) e o mesmo fato, nao um segundo.
  assert.match(cartaoAtivo, /\$\{arrived \? " is-arrived" : ""\}/);
  // E a simulacao segue existindo, so que sem direito a palavra.
  assert.match(
    cartaoAtivo,
    /const etaSpent = simulationArrived\(d, nowMs, simSpeed\);/,
  );
  assert.ok(ptBr.includes("timerEtaSpent:"), "pt-BR sem timerEtaSpent");
  assert.ok(enUs.includes("timerEtaSpent:"), "en-US sem timerEtaSpent");
});
