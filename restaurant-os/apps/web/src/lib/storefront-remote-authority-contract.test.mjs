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

/*
 * A caixa "Pedidos do link" saiu da tela na Onda 2: o pedido do link que
 * espera aceite e uma linha da fila de Pedidos. O P0-08 mudou de dono junto:
 * a leitura com autoridade e `use-storefront-tickets.ts`, o numero que so
 * existe com resposta boa e fresca e `orders-queue-tickets.ts`, e a falha
 * dita como falha e a faixa da propria fila (`OrdersCenter.tsx`).
 */
const tickets = read("../components/orders/use-storefront-tickets.ts");
const queueTickets = read("../components/orders/orders-queue-tickets.ts");
const ordersCenter = read("../components/orders/OrdersCenter.tsx");
const stripCss = read("../components/layout/brand-switcher.css");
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

test("a fila le os pedidos do link pelo kernel e so conta o vazio com sucesso fresco", () => {
  assert.ok(has(tickets, "deriveRemoteDataState({"), "a leitura saiu do kernel");
  assert.ok(has(tickets, "signals: [nowQuery],"));
  assert.ok(has(tickets, "staleAfterMs: NOW_STALE_AFTER_MS,"));
  assert.ok(has(tickets, "const NOW_STALE_AFTER_MS = 45_000;"), "a janela da fila de agora mudou");

  // A condicao dishonesta (falha vira vazio) nao volta: o ticket so entra no
  // numero da aba com a leitura com autoridade (`ready`/`ready-empty`), e
  // "nenhum pedido" so aparece com o numero exato em zero.
  assert.ok(has(queueTickets, "if (!input.authorityKnown) return null;"));
  assert.ok(has(ordersCenter, "authorityKnown: isRemoteAuthorityKnown(ticketsRead.nowState),"));
  assert.ok(has(ordersCenter, "queueCount !== 0\n                    ? null"));
});

test("a falha aparece como falha: role=alert, retry no refetch, ultima sincronizacao", () => {
  assert.ok(has(ordersCenter, '<p className="orders-brand-strip is-urgent" role="alert">'));
  assert.ok(has(ordersCenter, 't("orders.storefrontInbox.loadFailed")'));
  assert.ok(has(ordersCenter, 't("orders.storefrontInbox.retry")'));
  assert.ok(has(ordersCenter, "onClick={() => ticketsRead.refetch()}"));
  assert.ok(
    has(ordersCenter, 't("orders.storefrontInbox.lastSync", {'),
    "a hora da ultima lista boa precisa aparecer",
  );
  assert.ok(
    has(tickets, "nowUpdatedAt: nowQuery.dataUpdatedAt,"),
    "a hora vem do dataUpdatedAt do proprio query",
  );
  // A falha dura decide antes do dado velho.
  assert.ok(has(ordersCenter, 'state === "failed" || state === "unavailable" || state === "forbidden",'));

  // Visualmente distinto, na paleta de aviso — nunca o cinza do vazio.
  assert.match(stripCss, /\.orders-brand-strip\.is-urgent\s*\{[^}]*--ros-warning/s);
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
  // Tela: a faixa da fila avisa que e passado e oferece o retry.
  assert.ok(has(ordersCenter, "{ticketsFailedHard || ticketsDegraded ? ("));
  assert.ok(has(ordersCenter, 't("orders.storefrontInbox.staleWarn")'));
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
