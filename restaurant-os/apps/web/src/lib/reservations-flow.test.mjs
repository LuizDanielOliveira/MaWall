/**
 * Contrato da tela de Pessoas (Reservas + Fila + Clientes).
 *
 * Os tres defeitos que este arquivo tranca sao da mesma familia: a tela
 * respondia ao operador com NADA — clique sem efeito, botao que so falha,
 * salvamento que fracassa em silencio.
 *
 *  1. Trocar de aba apagava a selecao que a propria acao definiu.
 *  2. "Sentar e abrir mesa" acendia sem mesa, e o servidor devolvia 400.
 *  3. Falha ao salvar nota do cliente virava unhandled rejection.
 */

import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";

import {
  canSubmitSeat,
  dialogBelongsToTab,
  seatBlockReason,
  selectionBelongsToTab,
} from "./reservations-flow.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [reservations, customers, flowModule, reservationsService, ptBr, enUs] =
  await Promise.all([
    read("../components/reservations/ReservationsCenter.tsx"),
    read("../components/customers/CustomersCenter.tsx"),
    read("./reservations-flow.js"),
    read("../../../../services/api/src/reservations/reservations.service.ts"),
    read("../i18n/locales/parts/pt-BR.reservations.ts"),
    read("../i18n/locales/parts/en-US.reservations.ts"),
  ]);

// ── 1. Selecao sobrevive a troca de aba ────────────────────────────────────

test("a selecao definida junto com a aba sobrevive a troca", () => {
  // Card de "Prioridades reais" com alvo na fila: setSelection + setTab no
  // mesmo commit. Era exatamente este par que o efeito antigo anulava.
  assert.equal(selectionBelongsToTab("waitlist", "waitlist"), true);
  assert.equal(selectionBelongsToTab("reservation", "reservations"), true);
});

test("selecao da outra aba nao continua selecionada", () => {
  assert.equal(selectionBelongsToTab("waitlist", "reservations"), false);
  assert.equal(selectionBelongsToTab("reservation", "waitlist"), false);
});

test("cada dialogo pertence a exatamente uma aba, e tipo desconhecido fecha", () => {
  for (const kind of [
    "new-reservation",
    "edit-reservation",
    "seat-reservation",
  ]) {
    assert.equal(dialogBelongsToTab(kind, "reservations"), true, kind);
    assert.equal(dialogBelongsToTab(kind, "waitlist"), false, kind);
  }
  for (const kind of ["new-waitlist", "edit-waitlist", "seat-waitlist"]) {
    assert.equal(dialogBelongsToTab(kind, "waitlist"), true, kind);
    assert.equal(dialogBelongsToTab(kind, "reservations"), false, kind);
  }
  // Fail-closed: um `kind` novo que ninguem mapear fecha na troca de aba em vez
  // de sobreviver invisivel sobre a aba errada.
  assert.equal(dialogBelongsToTab("nova-coisa", "reservations"), false);
  assert.equal(dialogBelongsToTab("nova-coisa", "waitlist"), false);
});

test("todo kind da uniao Dialog da tela esta mapeado no modulo", () => {
  const union = reservations.match(/type Dialog =[\s\S]*?\n\s*\| null;/);
  assert.ok(union, "uniao Dialog nao encontrada em ReservationsCenter.tsx");
  const kinds = [...union[0].matchAll(/kind: "([a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(kinds.length >= 6, `poucos kinds lidos: ${kinds.join(",")}`);
  for (const kind of kinds) {
    assert.equal(
      dialogBelongsToTab(kind, "reservations") ||
        dialogBelongsToTab(kind, "waitlist"),
      true,
      `dialogo "${kind}" sem aba dona em reservations-flow.js`,
    );
  }
});

test("o efeito de permissao nao apaga mais selecao nem dialogo", () => {
  const permissionEffect = reservations.match(
    /if \(tab === "reservations" && !canManageReservations[\s\S]*?\}, \[canManageReservations, canManageWaitlist, tab\]\);/,
  );
  assert.ok(permissionEffect, "efeito de permissao nao encontrado");
  assert.doesNotMatch(permissionEffect[0], /setSelection\(/);
  assert.doesNotMatch(permissionEffect[0], /setDialog\(/);
});

test("a limpeza por troca de aba passa pelas regras do modulo", () => {
  const tabEffect = reservations.match(
    /useEffect\(\(\) => \{\s*setSelection\(\(current\)[\s\S]*?\}, \[tab\]\);/,
  );
  assert.ok(tabEffect, "efeito de troca de aba nao encontrado");
  assert.match(tabEffect[0], /!selectionBelongsToTab\(current\.kind, tab\)/);
  assert.match(tabEffect[0], /!dialogBelongsToTab\(current\.kind, tab\)/);
});

// ── 2. Sentar exige mesa ───────────────────────────────────────────────────

test("o servidor recusa sentar sem mesa — a razao de o CTA exigir uma", () => {
  assert.match(
    reservationsService,
    /const tableId = dto\.tableId \?\? reservation\.tableId;[\s\S]{0,120}Informe a mesa para sentar o cliente\./,
  );
});

test("sem mesa escolhida o comando de sentar fica bloqueado", () => {
  assert.equal(canSubmitSeat({ selectedTableId: null, saving: false }), false);
  assert.equal(canSubmitSeat({ selectedTableId: "", saving: false }), false);
  assert.equal(
    canSubmitSeat({ selectedTableId: undefined, saving: false }),
    false,
  );
  assert.equal(
    seatBlockReason({ authorityKnown: true, selectedTableId: null }),
    "table",
  );
});

test("reserva que ja tem mesa vinculada continua podendo sentar", () => {
  // `selected` nasce com preselectTableId, entao o caminho feliz nao regride.
  assert.equal(canSubmitSeat({ selectedTableId: "mesa-7", saving: false }), true);
  assert.equal(
    seatBlockReason({ authorityKnown: true, selectedTableId: "mesa-7" }),
    null,
  );
});

test("lista de mesas nao autoritativa vence a mesa ja escolhida", () => {
  assert.equal(
    seatBlockReason({ authorityKnown: false, selectedTableId: "mesa-7" }),
    "authority",
  );
});

test("salvando em curso nao aceita um segundo envio", () => {
  assert.equal(canSubmitSeat({ selectedTableId: "mesa-7", saving: true }), false);
});

test("o CTA de sentar usa a regra do modulo e perdeu o requireTable opcional", () => {
  assert.match(
    reservations,
    /disabled=\{!canSubmitSeat\(\{ selectedTableId: selected, saving \}\)\}/,
  );
  // `requireTable` era opcional e o dialogo de reserva nunca o recebia: o botao
  // ficava aceso para um 400 garantido. A regra agora e unica para os dois.
  assert.doesNotMatch(reservations, /requireTable/);
  assert.match(reservations, /onSeat: \(tableId: string\) => Promise<void>/);
});

test("botao desabilitado explica o motivo ao lado da lista", () => {
  assert.match(
    reservations,
    /\{!selected && \([\s\S]{0,320}reservations\.seatDialog\.pickTableHint/,
  );
  assert.match(
    reservations,
    /\{!selected && \([\s\S]{0,320}reservations\.seatDialog\.pickTableBlocked/,
  );
});

test("lista vazia distingue filial sem mesa de mesa ocupada", () => {
  assert.match(
    reservations,
    /tablesKnownEmpty[\s\S]{0,80}reservations\.seatDialog\.noTablesRegistered[\s\S]{0,80}reservations\.seatDialog\.noCompatibleTable/,
  );
  // So afirmamos "nao ha mesa cadastrada" com a lista de mesas autoritativa.
  assert.match(
    reservations,
    /tablesKnownEmpty =[\s\S]{0,140}isRemoteAuthorityKnown\(tablesState\) && tables\.length === 0/,
  );
});

// ── 3. Nota de cliente que falha nao pode parecer salva ────────────────────

test("submitNote trata a falha e preserva o rascunho", () => {
  const submitNote = customers.match(
    /async function submitNote\(event: FormEvent\) \{[\s\S]*?\n  \}\n/,
  );
  assert.ok(submitNote, "submitNote nao encontrada em CustomersCenter.tsx");
  assert.match(submitNote[0], /\} catch \(error\) \{/);
  assert.match(submitNote[0], /setNoteError\(/);
  // Motivo real do servidor (por codigo/frase, via tradutor unico); nunca so
  // um generico — e nunca "Erro HTTP ... em /path".
  assert.match(submitNote[0], /operatorErrorMessage\(error, t,/);

  const catchBlock = submitNote[0].match(
    /\} catch \(error\) \{([\s\S]*?)\n    \} finally \{/,
  );
  assert.ok(catchBlock, "bloco catch nao encontrado");
  // O rascunho e limpo SO no caminho de sucesso: falhou, o texto continua no
  // campo para reenvio.
  assert.doesNotMatch(catchBlock[1], /setNoteDraft\(/);
  assert.doesNotMatch(catchBlock[1], /setImportant\(/);
});

test("o erro da nota aparece na tela", () => {
  assert.match(customers, /\{noteError && \([\s\S]{0,160}role="alert"/);
  assert.match(customers, /setNoteError\(null\)/);
});

// ── Catalogos ──────────────────────────────────────────────────────────────

test("as frases novas existem nos DOIS catalogos", () => {
  for (const [name, catalog] of [
    ["pt-BR", ptBr],
    ["en-US", enUs],
  ]) {
    for (const key of [
      "authorityRequired",
      "pickTable",
      "pickTableHint",
      "pickTableBlocked",
      "noCompatibleTable",
      "noTablesRegistered",
    ]) {
      assert.match(catalog, new RegExp(`\\b${key}:\\s*\\n?\\s*"`), `${name}/${key}`);
    }
  }
});

test("erro ao salvar nota existe na parte de clientes nos dois idiomas", async () => {
  for (const name of ["pt-BR", "en-US"]) {
    const catalog = await read(`../i18n/locales/parts/${name}.customers.ts`);
    assert.match(catalog, /saveError:\s*\n?\s*"/, `${name}/customers.notes.saveError`);
  }
});

test("o modulo de regras explica por que existe", () => {
  assert.match(flowModule, /Prioridades reais/);
  assert.match(flowModule, /Informe a mesa para sentar o cliente/);
});
