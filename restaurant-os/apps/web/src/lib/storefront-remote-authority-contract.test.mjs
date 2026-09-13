import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { deriveRemoteDataState } from "./remote-data-state.ts";
import { readCatalogSource } from "./locale-catalog.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * CONTRATO P0-08 — FALSO VAZIO NA FILA DO LINK PUBLICO.
 *
 * A caixa de entrada (`StorefrontInbox`) e a campainha (`StorefrontAlert`)
 * leem a fila de pedidos JA PAGOS pelo link publico. As duas desestruturavam
 * so `{ data }` do useQuery: uma falha de rede virava `data ?? []`, a caixa
 * imprimia "Nenhum pedido aguardando" com autoridade, e a campainha devolvia
 * `null` — fila invisivel identica a fila vazia. Isso cegou o dono durante um
 * incidente real.
 *
 * O que este contrato prende:
 *  1. A afirmacao "Nenhum pedido aguardando" so sai de um sucesso FRESCO do
 *     kernel da casa (`ready-empty`); nenhuma familia de falha alcanca esse
 *     estado.
 *  2. A falha aparece COMO falha: bloco role="alert", retry ligado ao
 *     refetch, hora da ultima sincronizacao boa.
 *  3. A campainha em falha aparece degradada em vez de sumir, com autoridade
 *     POR FONTE: link e canais falham separados, e um nao silencia o outro.
 *  4. Toda string nova existe nos DOIS catalogos.
 *
 * Assercoes tolerantes a fim de linha: a arvore no Windows e CRLF e no CI e
 * LF; um `\n` cravado transformaria isto num teste de plataforma.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const inbox = read("../features/commerce/StorefrontInbox.tsx");
const inboxCss = read("../features/commerce/storefront-inbox.css");
const alert = read("../features/commerce/StorefrontAlert.tsx");
const alertCss = read("../features/commerce/storefront-alert.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** Compara ignorando fim de linha. */
const has = (source, needle) =>
  source.replace(/\r\n/g, "\n").includes(needle.replace(/\r\n/g, "\n"));

// Os MESMOS parametros que a caixa de entrada passa ao kernel.
const inboxDerive = (signal, { hasData, isEmpty }) =>
  deriveRemoteDataState({
    signals: [signal],
    hasData,
    isEmpty,
    online: true,
    staleAfterMs: 45_000,
    now: 46_000,
  });

test("nenhuma familia de falha alcanca 'ready-empty' com os parametros da caixa", () => {
  const failures = [
    ["rede", { kind: "network", status: 0 }],
    ["timeout", { kind: "timeout", status: 0 }],
    ["500", { kind: "unavailable", status: 500 }],
    ["HTML 502", { kind: "malformed", status: 502 }],
    ["403", { kind: "permission", status: 403 }],
    ["404", { kind: "validation", status: 404 }],
  ];
  for (const [name, error] of failures) {
    const state = inboxDerive(
      { isError: true, error },
      { hasData: false, isEmpty: true },
    );
    assert.notEqual(state, "ready-empty", name);
    assert.ok(
      state === "failed" || state === "unavailable" || state === "forbidden",
      `${name}: falha sem cache precisa terminar em failed/unavailable/forbidden, veio ${state}`,
    );
  }

  // E o unico caminho para o vazio com autoridade e o sucesso fresco.
  assert.equal(
    inboxDerive(
      { isSuccess: true, dataUpdatedAt: 45_000 },
      { hasData: true, isEmpty: true },
    ),
    "ready-empty",
  );

  // Sucesso VELHO (alem da janela de 45s) tambem nao sustenta a afirmacao.
  assert.notEqual(
    inboxDerive(
      { isSuccess: true, isFetching: true, dataUpdatedAt: 500 },
      { hasData: true, isEmpty: true },
    ),
    "ready-empty",
  );
});

test("a caixa de entrada usa o kernel e so imprime o vazio em 'ready-empty'", () => {
  assert.ok(has(inbox, "deriveRemoteDataState({"), "caixa fora do kernel");
  assert.ok(has(inbox, "signals: [inbox],"));
  assert.ok(has(inbox, "staleAfterMs: 45_000,"));

  // A condicao dishonesta morreu...
  assert.ok(
    !has(inbox, "!isLoading && tickets.length === 0"),
    "a condicao antiga (falha vira vazio) nao pode voltar",
  );
  // ...e o texto do vazio vem DEPOIS do gate de sucesso fresco.
  //
  // O texto saiu do TSX para o catalogo em 12/09/2026, quando a fila vazia
  // virou uma linha com a frase curta: a MESMA afirmacao, agora pelas chaves
  // `empty` (cartao aberto) e `emptyShort` (linha quieta). A PRIMEIRA
  // aparicao de cada uma precisa estar atras do gate, e as duas precisam
  // dizer o vazio no catalogo.
  const gate = inbox.indexOf('remoteState === "ready-empty"');
  assert.ok(gate > -1, "falta o gate ready-empty");
  for (const key of ["empty", "emptyShort"]) {
    const copy = inbox.indexOf(`t("orders.storefrontInbox.${key}")`);
    assert.ok(copy > -1, `falta o texto do vazio (${key})`);
    assert.ok(gate < copy, `o vazio (${key}) precisa estar atras do gate ready-empty`);
  }
  assert.match(ptBR, /\n\s+empty:\s+"Nenhum pedido aguardando\. /);
  assert.match(ptBR, /\n\s+emptyShort: "Nenhum pedido aguardando\."/);

  // E a falha dura vem ANTES do vazio: erro nunca cai no caminho feliz.
  const hard = inbox.indexOf("if (failedHard)");
  assert.ok(hard > -1 && hard < gate, "falha dura decide antes do vazio");
});

test("a falha aparece como falha: role=alert, retry no refetch, ultima sincronizacao", () => {
  assert.ok(has(inbox, '<div className="sfi__load-failed" role="alert">'));
  assert.ok(has(inbox, 't("orders.storefrontInbox.loadFailed")'));
  assert.ok(has(inbox, 't("orders.storefrontInbox.retry")'));
  assert.ok(has(inbox, "onClick={() => void inbox.refetch()}"));
  assert.ok(
    has(inbox, 't("orders.storefrontInbox.lastSync", {'),
    "a hora da ultima lista boa precisa aparecer",
  );
  assert.ok(
    has(inbox, "const lastSyncAt = inbox.dataUpdatedAt;"),
    "a hora vem do dataUpdatedAt do proprio query",
  );

  // Visualmente distinto, na paleta de perigo/aviso — nunca o cinza do vazio.
  assert.match(inboxCss, /\.sfi__load-failed\s*\{[^}]*--ros-danger/s);
  assert.match(inboxCss, /\.sfi__degraded\s*\{[^}]*--ros-warning/s);
});

test("cache vivo sobrevive a falha de disponibilidade como degradado, nunca como fresco", () => {
  // Kernel: lista carregada + refetch falhando = stale, nao failed nem vazio.
  assert.equal(
    inboxDerive(
      {
        isError: true,
        dataUpdatedAt: 1_000,
        error: { kind: "unavailable", status: 503 },
      },
      { hasData: true, isEmpty: false },
    ),
    "stale-refetch",
  );
  // Tela: a faixa degradada existe, avisa e oferece o retry.
  assert.ok(has(inbox, '<div className="sfi__degraded" role="alert">'));
  assert.ok(has(inbox, 't("orders.storefrontInbox.staleWarn")'));
});

test("a campainha nao devolve null em falha: estado degradado por fonte", () => {
  // As duas fontes expoem a falha e o refetch, separadamente.
  assert.ok(has(alert, "isError: linkQueryFailed,"));
  assert.ok(has(alert, "refetch: refetchLink,"));
  assert.ok(has(alert, "isError: channelQueryFailed,"));
  assert.ok(has(alert, "refetch: refetchChannel,"));

  // Autoridade POR FONTE, com o mesmo gate de permissao da consulta.
  assert.ok(has(alert, "const linkSourceDown = canReview && linkQueryFailed;"));
  assert.ok(
    has(
      alert,
      "const channelSourceDown = canReview && canAcceptChannel && channelQueryFailed;",
    ),
  );

  // O `return null` sem chamada agora e condicionado a NAO haver falha.
  assert.ok(
    has(alert, "if (degradedMessages.length === 0) return null;"),
    "sumir so e permitido quando nenhuma fonte esta fora do ar",
  );
  assert.ok(
    !has(alert, "if (!canReview || !current) return null;"),
    "o retorno antigo (falha some da tela) nao pode voltar",
  );

  // O selo degradado: role=alert, sino, tooltip e retry das fontes falhas.
  assert.ok(has(alert, 'className="sfr-degraded"'));
  assert.ok(has(alert, "title={degradedLabel}"));
  assert.ok(has(alert, "<BellOff size={18} />"));
  assert.ok(has(alert, "if (linkSourceDown) void refetchLink();"));
  assert.ok(has(alert, "if (channelSourceDown) void refetchChannel();"));

  // Tom de aviso da paleta, sem linha de empilhamento (contrato do dialog).
  assert.match(alertCss, /\.sfr-degraded\s*\{[^}]*--ros-warning/s);
  assert.doesNotMatch(alertCss, /^\s*z-index/m);
});

test("uma fonte falhando nao silencia a outra", () => {
  // A fila normalizada continua nascendo das DUAS leituras independentes:
  // com o link fora do ar, `data ?? []` degrada para vazio e os pedidos de
  // canal seguem tocando (e vice-versa).
  assert.ok(has(alert, "const storefrontTickets = canReview ? (data ?? []) : []"));
  assert.ok(
    has(alert, "canReview && canAcceptChannel ? (channelData?.items ?? []) : []"),
  );
  // E com uma chamada TOCANDO, a cegueira da outra fonte aparece na propria
  // chamada, em vez de esperar o operador desligar.
  assert.ok(has(alert, 'className="sfr__degraded-note" role="status"'));
  assert.match(alertCss, /\.sfr__degraded-note\s*\{[^}]*--ros-warning/s);
});

test("toda string nova existe nos DOIS catalogos", () => {
  const keys = [
    "loadFailed:",
    "loadFailedBody:",
    "lastSync:",
    "staleWarn:",
    "storefrontAlert: {",
    "linkDown:",
    "channelDown:",
  ];
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of keys) {
      assert.ok(has(catalogue, key), `${name} sem a chave ${key}`);
    }
  }
});
