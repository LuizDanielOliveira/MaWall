/**
 * O TECLADO DE PRECO do app do dono, em regra pura (a folha "Novo preco").
 *
 * O dono muda preco de verdade aqui, entao cada regra mora num lugar testavel:
 *  - o teclado digita em CENTAVOS ("5", "1", "9", "0" = R$ 51,90);
 *  - o primeiro digito depois de abrir (ou depois de um atalho) RECOMECA o
 *    valor, como no prototipo aprovado;
 *  - teto de R$ 9.999,99 (o digito que passaria disso e ignorado);
 *  - atalhos: - R$ 1, + R$ 1, + 5% e + 10% (percentual arredonda para R$ 0,10);
 *  - A PROVA DE ERRO: mudanca de 30% ou mais, para cima ou para baixo, exige
 *    DOIS toques no botao (o primeiro arma, o segundo salva); qualquer tecla
 *    ou atalho desarma.
 *
 * Toda conta e em centavos inteiros: nada de ponto flutuante decidindo se um
 * preco passou da trava.
 */

/** R$ 9.999,99: o maior preco que o teclado aceita. */
export const OWNER_PRICE_MAX_CENTS = 999_999;

/** A trava: |novo - antigo| >= 30% do antigo pede confirmacao. */
export const OWNER_PRICE_BIG_PERCENT = 30;

/** As teclas, na ordem da grade 3 x 4. */
export const OWNER_PRICE_KEYS = Object.freeze(["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "del"]);

/** Os quatro atalhos, na ordem da tela. */
export const OWNER_PRICE_SHORTCUTS = Object.freeze(["minus1", "plus1", "plus5", "plus10"]);

const whole = (value) => {
  const number = Math.round(Number(value));
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const clamp = (cents) => Math.min(OWNER_PRICE_MAX_CENTS, Math.max(0, whole(cents)));

/**
 * O estado do teclado ao abrir a folha: o valor de hoje, "fresco" (o primeiro
 * digito recomeca) e desarmado.
 *
 * @param {number} currentCents
 */
export function priceStart(currentCents) {
  return { cents: clamp(currentCents), fresh: true, armed: false };
}

/**
 * Uma tecla. Desarma sempre (a pessoa mexeu no valor, a confirmacao vale para
 * o valor que estava na tela).
 *
 * @param {{ cents: number, fresh: boolean, armed: boolean }} state
 * @param {string} key "0".."9", "00" ou "del"
 */
export function pressKey(state, key) {
  const cents = whole(state?.cents);
  if (key === "del") return { cents: Math.floor(cents / 10), fresh: false, armed: false };
  if (!/^(\d|00)$/.test(String(key))) return { cents, fresh: Boolean(state?.fresh), armed: false };
  const base = state?.fresh ? 0 : cents;
  const next = Number(`${base}${key}`);
  return { cents: next <= OWNER_PRICE_MAX_CENTS ? next : base, fresh: false, armed: false };
}

/**
 * Um atalho. O valor que sai fica "fresco": o digito seguinte recomeca, como
 * no prototipo (o atalho e um valor pronto, nao o comeco de uma digitacao).
 *
 * @param {{ cents: number }} state
 * @param {"minus1" | "plus1" | "plus5" | "plus10"} shortcut
 */
export function applyShortcut(state, shortcut) {
  const cents = whole(state?.cents);
  let next = cents;
  if (shortcut === "minus1") next = cents - 100;
  else if (shortcut === "plus1") next = cents + 100;
  else if (shortcut === "plus5") next = Math.round((cents * 105) / 1000) * 10;
  else if (shortcut === "plus10") next = Math.round((cents * 110) / 1000) * 10;
  return { cents: clamp(next), fresh: true, armed: false };
}

/**
 * A diferenca entre o preco de hoje e o digitado.
 *
 * `big` usa so inteiros: |d| * 100 >= antigo * 30. Preco de hoje zero e
 * qualquer valor novo e sempre "grande" (nao ha percentual que caiba).
 *
 * @param {number} oldCents
 * @param {number} newCents
 * @returns {{ diffCents: number, direction: "up" | "down" | "same", ratio: number | null, big: boolean }}
 */
export function priceDelta(oldCents, newCents) {
  const before = whole(oldCents);
  const after = whole(newCents);
  const diff = after - before;
  if (diff === 0) return { diffCents: 0, direction: "same", ratio: 0, big: false };
  const direction = diff > 0 ? "up" : "down";
  if (before === 0) return { diffCents: Math.abs(diff), direction, ratio: null, big: true };
  return {
    diffCents: Math.abs(diff),
    direction,
    ratio: Math.abs(diff) / before,
    big: Math.abs(diff) * 100 >= before * OWNER_PRICE_BIG_PERCENT,
  };
}

/** Da para salvar? So com mudanca e com valor acima de zero. */
export function canSavePrice(oldCents, newCents) {
  return whole(newCents) > 0 && whole(newCents) !== whole(oldCents) && whole(newCents) <= OWNER_PRICE_MAX_CENTS;
}

/**
 * Quanto tempo o botao ARMADO recusa o segundo toque. Sem isto, um toque
 * duplo (ou o Android entregando o mesmo toque duas vezes) arma e salva de uma
 * vez, e a confirmacao dos 30% nao pega o erro que existe para pegar.
 */
export const OWNER_PRICE_CONFIRM_MS = 700;

/**
 * O toque no botao de salvar.
 *  - sem mudanca ou zero: nada;
 *  - mudanca grande ainda desarmada: ARMA (o botao vira "Confirmar R$ X") e
 *    guarda QUANDO armou (`armedAt`);
 *  - armada ha menos de `OWNER_PRICE_CONFIRM_MS`: ESPERA (nao salva; o botao
 *    mostra que ainda nao aceita). Armada sem saber quando (estado velho):
 *    arma de novo agora, nunca salva;
 *  - senao: salva.
 * Qualquer tecla ou atalho desarma (`pressKey`, `applyShortcut`).
 *
 * @param {{ cents: number, fresh: boolean, armed: boolean, armedAt?: number | null }} state
 * @param {number} oldCents
 * @param {number} now o relogio (ms), passado por quem chama
 * @returns {{ action: "none" | "arm" | "wait" | "save", state: { cents: number, fresh: boolean, armed: boolean, armedAt: number | null } }}
 */
export function pressSave(state, oldCents, now) {
  const cents = whole(state?.cents);
  const armedAt = typeof state?.armedAt === "number" && Number.isFinite(state.armedAt) ? state.armedAt : null;
  const current = { cents, fresh: Boolean(state?.fresh), armed: Boolean(state?.armed), armedAt: state?.armed ? armedAt : null };
  if (!canSavePrice(oldCents, cents)) return { action: "none", state: { ...current, armed: false, armedAt: null } };
  if (priceDelta(oldCents, cents).big) {
    const clock = typeof now === "number" && Number.isFinite(now) ? now : null;
    if (!current.armed || current.armedAt === null || clock === null) {
      return { action: "arm", state: { ...current, armed: true, armedAt: clock } };
    }
    if (clock - current.armedAt < OWNER_PRICE_CONFIRM_MS) return { action: "wait", state: current };
  }
  return { action: "save", state: current };
}

/** Quanto falta (ms) para o botao armado aceitar o segundo toque; 0 = ja aceita. */
export function confirmWaitMs(state, now) {
  if (!state?.armed || typeof state.armedAt !== "number" || typeof now !== "number") return 0;
  return Math.max(0, OWNER_PRICE_CONFIRM_MS - (now - state.armedAt));
}

/**
 * Percentual para a tela: uma casa decimal quando precisa ("6,3%", "98,6%"),
 * nenhuma quando e redondo ("10%"). `null` quando nao ha percentual.
 *
 * @param {number | null} ratio
 * @param {string} locale
 */
export function formatPercent(ratio, locale) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  return new Intl.NumberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(ratio);
}

/**
 * O DESFAZER PELO JEITO ANTIGO (servidor sem `expectedPriceCents`) rele o
 * servidor antes de gravar:
 *  - ainda e o que foi salvo: desfaz (`undo`);
 *  - ja e o preco ANTIGO, o que o Desfazer queria: ja foi desfeito (a
 *    resposta de uma tentativa anterior se perdeu na rede): `done`, e a tela
 *    diz "Pronto: voltou", nao "outra pessoa mudou";
 *  - outro valor: alguem mudou no meio; NAO desfaz em silencio (`changed`).
 *
 * @param {{ savedCents: number, oldCents?: number, currentCents: number | null | undefined }} input
 * @returns {"undo" | "done" | "changed" | "unknown"}
 */
export function undoDecision({ savedCents, oldCents, currentCents }) {
  if (currentCents === null || currentCents === undefined || !Number.isFinite(Number(currentCents))) return "unknown";
  if (whole(currentCents) === whole(savedCents)) return "undo";
  if (oldCents !== undefined && whole(currentCents) === whole(oldCents)) return "done";
  return "changed";
}

/**
 * O 400 diz que o servidor nao aceita `expectedPriceCents`? E a recusa do
 * `ValidationPipe` global (`api.bootstrap.ts`: `forbidNonWhitelisted`, sem
 * filtro que reescreva o corpo): `{ message: ["property expectedPriceCents
 * should not exist"], error: "Bad Request", statusCode: 400 }`. A `message`
 * vem como lista; aceita tambem texto (outra montagem do mesmo erro).
 */
function rejectsExpectedField(body) {
  const messages = Array.isArray(body.message) ? body.message : [body.message];
  return messages.some(
    (message) => typeof message === "string" && /\bproperty\s+expectedPriceCents\s+should\s+not\s+exist\b/i.test(message),
  );
}

/** O codigo do 409 do Desfazer que chegou tarde (`products/channel-outcome.ts`). */
export const OWNER_PRICE_CHANGED = "PRICE_CHANGED";

/**
 * A RESPOSTA RECUSADA do Desfazer SEGURO (`PATCH ... {priceCents, expectedPriceCents}`):
 *  - 409 `PRICE_CHANGED` com `currentPriceCents`: o preco ja nao e o que esta
 *    tela gravou; NADA foi gravado; a tela mostra o atual (`changed`);
 *  - 400 que diz que o campo `expectedPriceCents` nao existe: servidor
 *    ANTIGO (`forbidNonWhitelisted`); volte ao jeito antigo (ler o preco e so
 *    entao gravar) com chave NOVA (`legacy`). Qualquer OUTRO 400 e falha
 *    comum: trocar de caminho reabriria a corrida que o campo fecha;
 *  - o resto e falha comum (`failed`), inclusive o 409 generico ("o produto
 *    mudou enquanto...") e o `PRICE_CHANGED` sem o preco de agora.
 *
 * @param {number} status 0 = sem resposta (rede)
 * @param {unknown} payload o corpo da resposta
 * @returns {{ kind: "changed", currentCents: number } | { kind: "legacy" } | { kind: "failed", reason: string }}
 */
export function undoRefusal(status, payload) {
  const body = payload && typeof payload === "object" ? payload : {};
  if (status === 409 && body.code === OWNER_PRICE_CHANGED) {
    const current = Number(body.currentPriceCents);
    if (typeof body.currentPriceCents === "number" && Number.isFinite(current) && current >= 0) {
      return { kind: "changed", currentCents: Math.round(current) };
    }
  }
  if (status === 400 && rejectsExpectedField(body)) return { kind: "legacy" };
  return { kind: "failed", reason: writeFailure(status) };
}

/**
 * A falha de uma escrita de preco ou de chave, pela resposta do servidor.
 *
 * @param {number} status 0 = sem resposta (rede)
 * @returns {"forbidden" | "conflict" | "invalid" | "missing" | "network" | "server"}
 */
export function writeFailure(status) {
  if (status === 403) return "forbidden";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "invalid";
  if (status === 404) return "missing";
  if (!status) return "network";
  return "server";
}
