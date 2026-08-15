import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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

const [courier, location, newDelivery, ptBr, enUs, deliveryCss] =
  await Promise.all([
    read("../components/delivery/CourierOperationsModal.tsx"),
    read("../components/delivery/DeliveryLocationCard.tsx"),
    read("../components/delivery/NewDeliveryModal.tsx"),
    read("../i18n/locales/pt-BR.ts"),
    read("../i18n/locales/en-US.ts"),
    read("../components/delivery/delivery-v2.css"),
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
  assert.match(
    courier,
    /form\.payModel === "PERCENT_OF_FEE"\) \{\s*if \(!percentResult\.ok\) \{\s*setMessage\(t\(percentErrorKey\(percentResult\.code\)\)\);\s*return;\s*\}\s*pagamento\.payPercentBps = percentResult\.bps;/,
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
    /\{summaryQuery\.isError && \(\s*<div className="rd-load-alert" role="alert">[\s\S]*?loadFailureText\(\s*summaryQuery\.error,\s*t\("delivery\.couriers\.summary\.loadError"\),\s*\)[\s\S]*?onClick=\{\(\) => void summaryQuery\.refetch\(\)\}/,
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
    /\{saveZones\.isError && \(\s*<p className="dloc-err" role="alert">\s*\{saveZones\.error instanceof Error && saveZones\.error\.message\s*\?\s*saveZones\.error\.message\s*:\s*t\("delivery\.location\.zonesSaveError"\)\}/,
    "config de dinheiro que falha em silencio faz a filial cobrar a tabela velha",
  );
  // A trava do POST cego: sem GET /delivery/config resolvido, `zones` e null e
  // o corpo enviado seria `{ maxKm: 10, zones: [] }` — o padrao do componente
  // apagando a tabela real da filial.
  assert.match(location, /const zonesLoaded = zones !== null;/);
  assert.match(
    location,
    /disabled=\{saveZones\.isPending \|\| !zonesLoaded \|\| invalidFeeIndexes\.size > 0\}/,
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
    /\{save\.isError && \(\s*<p className="dloc-err" role="alert">\s*\{save\.error instanceof Error && save\.error\.message\s*\?\s*save\.error\.message\s*:\s*t\("delivery\.location\.notFound"\)\}/,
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

test("toda chave nova de entrega existe nos DOIS catalogos", () => {
  const novas = [
    "percentEmpty:",
    "percentFormat:",
    "percentRange:",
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
