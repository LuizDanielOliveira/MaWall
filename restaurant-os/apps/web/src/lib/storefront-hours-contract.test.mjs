import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import enUSSettings from "../i18n/locales/parts/en-US.settings.ts";

/**
 * HORARIO DE FUNCIONAMENTO DA LOJA PUBLICA (C1) — o contrato da tela.
 *
 * O backend desta frente ficou COMPLETO e sem nenhuma UI, e a consequencia
 * nao era neutra: sem faixa cadastrada a loja publica cai no fallback de
 * turno do PDV (`branch-opening-hours.ts`) — abre e fecha junto com o CAIXA.
 * Este contrato prende as tres coisas que fariam a tela regredir em silencio:
 *
 *  1. Cliente chamando rota/verbo que o servidor nao declara (a familia
 *     "rota que nunca existiu": invisivel para typecheck e para todo teste
 *     de unidade, porque cada lado esta certo sozinho).
 *  2. Limites client-side derivando dos DTOs e depois divergindo deles em
 *     silencio (21 faixas, 480 min, 140/120 chars, HH:MM).
 *  3. O aviso de grade vazia — a UNICA linha que conta ao dono que a loja
 *     esta abrindo junto com o turno do caixa — sumindo de um dos catalogos.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const api = read("./api.ts");
// Os tetos dos DTOs e os rascunhos moram em `storefront-hours-state.ts` desde
// a R2 Onda 1 (arquivo de componente nao exporta gancho: regra bloqueante do
// lint); o contrato le o bloco e o estado JUNTOS, as regras nao mudaram.
const block = [
  read("../components/settings/StorefrontHoursBlock.tsx"),
  read("../components/settings/storefront-hours-state.ts"),
].join("\n");
// Desde a R2 os dois blocos moram no painel Horarios da casa nova (abas
// Semana, Datas especiais e Pausa), e nao mais numa secao do painel antigo.
const panel = read(
  "../components/settings/storefront/panels/HorariosPanel.tsx",
);
// Desde a R2 Onda 1 (B) os blocos de horario pintam com as classes `sfx-` da
// casa nova: a folha do kit dos paineis (trecho B), a dos quadros e a da casca.
const css = [
  "../components/settings/storefront/storefront-panels.css",
  "../components/settings/storefront/storefront-cards.css",
  "../components/settings/storefront/storefront-shell.css",
]
  .map(read)
  .join("\n");
const timeline = read(
  "../components/settings/storefront/hours/WeekTimeline.tsx",
);

test("cada metodo novo do namespace storefront chama a rota e o VERBO que o controller declara", () => {
  // GET (sem `method`) — `storefront-admin.controller.ts` @Get('opening-hours')
  assert.match(
    api,
    /openingHours\(\s*token: string,\s*signal\?: AbortSignal,?\s*\) \{\s*return apiFetch<StorefrontOpeningHours>\(\s*"\/v1\/storefront\/config\/opening-hours",\s*\{ token, signal \},/,
    "o GET de opening-hours sumiu ou ganhou um method que o servidor nao espera",
  );

  // PUT da semana inteira, corpo `{ windows }` — @Put('opening-hours')
  assert.match(
    api,
    /"\/v1\/storefront\/config\/opening-hours",\s*\{ method: "PUT", token, body: \{ windows \}, signal \},/,
    "o PUT da grade precisa mandar a semana INTEIRA em `{ windows }`",
  );

  // PUT da excecao — @Put('opening-exceptions'), corpo e o proprio DTO
  assert.match(
    api,
    /"\/v1\/storefront\/config\/opening-exceptions",\s*\{ method: "PUT", token, body: exception, signal \},/,
    "o PUT de excecao sumiu ou trocou de forma",
  );

  // DELETE por data — @Delete('opening-exceptions/:date')
  assert.match(
    api,
    /`\/v1\/storefront\/config\/opening-exceptions\/\$\{date\}`,\s*\{ method: "DELETE", token, signal \},/,
    "o DELETE de excecao precisa levar a data na ROTA, nao no corpo",
  );

  // PUT da pausa — @Put('pause'); minutes: 0 despausa pelo MESMO endpoint
  assert.match(
    api,
    /"\/v1\/storefront\/config\/pause", \{\s*method: "PUT",\s*token,\s*body: reason \? \{ minutes, reason \} : \{ minutes \},/,
    "a pausa e um PUT unico: duas rotas dariam a tela a chance de chamar uma e esquecer a outra",
  );
});

test("o painel Horarios monta a semana, as datas e a pausa, cada uma na sua aba", () => {
  assert.match(
    panel,
    /<PanelTab tab="semana">[\s\S]*?<StorefrontHoursBlock[\s\S]*?part="week"[\s\S]*?<\/PanelTab>/,
    "a grade da semana precisa estar na aba Semana",
  );
  assert.match(
    panel,
    /<PanelTab tab="datas">[\s\S]*?<StorefrontHoursBlock[\s\S]*?part="exceptions"[\s\S]*?<\/PanelTab>/,
    "as excecoes precisam estar na aba Datas especiais",
  );
  assert.match(
    panel,
    /<PanelTab tab="pausa">[\s\S]*?<StorefrontPauseBlock[\s\S]*?<\/PanelTab>/,
    "a pausa precisa estar na aba Pausa",
  );
  // As tres recebem a sessao e a filial do MOTOR: trocar de filial aborta a
  // gravacao em voo, como sempre fez.
  assert.equal((panel.match(/token=\{engine\.token\}/g) ?? []).length, 3);
  assert.equal((panel.match(/branchId=\{engine\.branchId\}/g) ?? []).length, 3);
});

test("os limites client-side sao os MESMOS dos DTOs do servidor", () => {
  // `ReplaceOpeningHoursDto` — @ArrayMaxSize(21)
  assert.ok(
    block.includes("const MAX_WINDOWS = 21;"),
    "teto de faixas divergiu do ArrayMaxSize(21) do DTO",
  );
  // `PauseStorefrontDto.reason` — @MaxLength(140)
  assert.ok(
    block.includes("const PAUSE_REASON_MAX = 140;"),
    "teto do motivo divergiu do MaxLength(140) do DTO",
  );
  // `OpeningExceptionDto.note` — @MaxLength(120)
  assert.ok(
    block.includes("const EXCEPTION_NOTE_MAX = 120;"),
    "teto da anotacao divergiu do MaxLength(120) do DTO",
  );
  // O MESMO regex do DTO e do CHECK do banco, byte a byte.
  assert.ok(
    block.includes("/^([01][0-9]|2[0-3]):[0-5][0-9]$/"),
    "o HH:MM da tela precisa ser o MESMO do DTO — um regex mais frouxo vira 400 na cara do dono",
  );
  // Os teitos entram nos inputs, nao so em constantes decorativas.
  assert.ok(
    block.includes("maxLength={PAUSE_REASON_MAX}"),
    "o campo de motivo precisa cortar em 140 ANTES do servidor cortar em silencio",
  );
  assert.ok(
    block.includes("maxLength={EXCEPTION_NOTE_MAX}"),
    "o campo de anotacao precisa cortar em 120",
  );

  // `PauseStorefrontDto.minutes` — @Min(0) @Max(480): todo atalho cabe no teto
  const presets = /const PAUSE_PRESETS = \[([0-9, ]+)\] as const;/.exec(block);
  assert.ok(presets, "os atalhos de pausa precisam existir");
  for (const minutes of presets[1].split(",").map((raw) => Number(raw.trim()))) {
    assert.ok(
      Number.isInteger(minutes) && minutes > 0 && minutes <= 480,
      `atalho de ${minutes} min fora da faixa 1..480 do DTO`,
    );
  }
  // O reabrir explicito e `minutes: 0`, nunca uma segunda rota.
  assert.ok(
    block.includes("pause.mutate({ minutes: 0 })"),
    "o botao de reabrir precisa mandar minutes: 0 pelo MESMO comando",
  );
});

test("fechar antes de abrir NAO e recusado: e a faixa que atravessa a meia-noite", () => {
  // O servidor nao valida a ordem do par de proposito (bar que fecha as 02:00).
  // Se alguem "consertar" a tela comparando closesAt > opensAt, este teste e o
  // unico lugar que reclama antes do primeiro bar reclamar.
  assert.ok(
    !/closesAt\s*[<>]=?\s*(window\.)?opensAt/.test(block) &&
      !/opensAt\s*[<>]=?\s*(window\.)?closesAt/.test(block),
    "nao pode haver comparacao de ordem entre abre e fecha",
  );
});

test("carga que falhou aparece como falha, com retry — nunca como tela vazia", () => {
  // Os DOIS blocos exportados passam pela mesma guarda antes de ler `data`.
  const guards = block.match(
    /if \(query\.isLoading \|\| query\.isError \|\| !query\.data\) \{/g,
  );
  assert.ok(
    guards && guards.length >= 2,
    "cada bloco precisa da guarda de carga/falha antes de desenhar qualquer campo",
  );
  assert.ok(
    block.includes('role="alert"'),
    "a falha precisa ser anunciada como alerta",
  );
  assert.ok(
    block.includes("onClick={() => void query.refetch()}"),
    "sem botao de repetir, a falha e um beco sem saida",
  );
  assert.ok(
    block.includes('query.error ? operatorErrorMessage(query.error, t, "") : null'),
    "o motivo que o servidor deu precisa chegar a tela",
  );
});

test("o aviso de grade vazia existe e diz a consequencia REAL (fallback de turno do caixa)", () => {
  assert.ok(
    block.includes('t("settings.storefront.hours.emptyWarning")'),
    "o aviso de grade vazia e a unica linha que conta ao dono o fallback",
  );
  // E ele so pode olhar para o SERVIDOR: rascunho vazio ainda nao e fato.
  assert.ok(
    block.includes("data.windows.length === 0"),
    "o aviso decide pelo estado gravado, nao pelo rascunho em edicao",
  );
});

/** As folhas de um objeto de catalogo, como caminhos "a.b.c". */
function leafPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node)
    .sort()
    .flatMap((key) =>
      leafPaths(node[key], prefix ? `${prefix}.${key}` : key),
    );
}

test("pt-BR e en-US declaram exatamente as MESMAS chaves de hours e pause", () => {
  const pt = ptBRSettings.settings.storefront;
  const en = enUSSettings.settings.storefront;
  for (const namespace of ["hours", "pause"]) {
    assert.ok(pt[namespace], `pt-BR sem settings.storefront.${namespace}`);
    assert.ok(en[namespace], `en-US sem settings.storefront.${namespace}`);
    assert.deepEqual(
      leafPaths(pt[namespace]),
      leafPaths(en[namespace]),
      `os catalogos divergem em settings.storefront.${namespace} — o idioma trocado mostraria a chave crua`,
    );
  }
  // O fallback esta NOMEADO nos dois idiomas, nao parafraseado para fora.
  assert.ok(pt.hours.emptyWarning.includes("turno do caixa"));
  assert.ok(en.hours.emptyWarning.includes("cash register shift"));
  // O hint do motivo diz a verdade do servidor: o texto NAO chega ao cliente.
  assert.ok(pt.pause.reasonHint.includes("não aparece para ele"));
  assert.ok(en.pause.reasonHint.includes("not shown to them"));
});

test("toda classe sfx- usada nos blocos de horario tem regra na folha de estilo", () => {
  // A licao de "classe sem CSS": classe no JSX sem regra vira estilo padrao do
  // navegador, com teste verde em cima. A varredura le os literais do bloco e
  // da linha do tempo da semana (a casa nova da aba, R2 Onda 1).
  const used = new Set([
    ...(block.match(/sfx-[a-z0-9_-]+/g) ?? []),
    ...(timeline.match(/sfx-[a-z0-9_-]+/g) ?? []),
  ]);
  assert.ok(used.size > 0, "o bloco precisa usar as classes da casa nova");
  for (const className of used) {
    // `sfx-tone--*`, `sfx-pill--*` e afins existem como familia na casca.
    assert.ok(
      css.includes(`.${className}`),
      `"${className}" esta no JSX e nao tem regra nas folhas da aba`,
    );
  }
  // Nenhuma classe da folha velha sobrou no bloco: ela sai na Onda 2.
  assert.equal(/\bsfp__/.test(block), false, "classe sfp__ no bloco de horario");
});

test("horarios, datas e pausa nao disparam aviso flutuante (SPEC §6.2, §9.3)", () => {
  // O resultado mora no elemento: "Salvo as 19:41" no rodape, "Volta as 20:12"
  // no quadro da pausa, a data some da lista. Nenhum toast.
  assert.doesNotMatch(block, /\btoast\.|useToast/);
  // A semana inteira continua indo num PUT so, pelo botao "Salvar semana".
  assert.match(block, /api\.storefront\.saveOpeningHours\(/);
  assert.match(block, /t\("storefrontV5\.ops\.horarios\.saveWeek"\)/);
  // Ate 3 faixas por dia: a linha do tempo trava "Outra faixa" na terceira.
  assert.match(timeline, /list\.length >= 3/);
});
