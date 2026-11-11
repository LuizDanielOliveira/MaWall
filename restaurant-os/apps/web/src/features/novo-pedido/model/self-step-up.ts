import type { Approval } from "./adjust";

/*
 * O PROPRIO LOGADO CONFIRMA COM O SEGUNDO FATOR DO PAINEL (11/11/2026).
 *
 * Na conta de um login so (o dono opera com o proprio usuario), o codigo e a
 * unica prova de que e ele em pessoa. Em vez de um comprovante por ajuste, o
 * painel usa o step-up que ja tem para acoes financeiras (`POST
 * /auth/mfa/step-up`, o mesmo do estorno): um codigo vale 300 s no cookie de
 * acesso. Aqui mora so a lembranca de QUANDO ele confirmou (memoria da aba,
 * nunca o localStorage), com uma margem de 20 s para o servidor nao recusar
 * no limite. O "comprovante" do proprio logado tem token vazio: o corpo vai
 * sem `approvalToken` e o servidor confere o step-up.
 * Comentario sem acento (catraca de i18n).
 */
export const SELF_STEP_UP_MS = 300_000;
const MARGIN_MS = 20_000;

let lastSelf: { userId: string; until: number } | null = null;

export function markSelfStepUp(userId: string, name: string, amountCents: number, now: number = Date.now()): Approval {
  lastSelf = { userId, until: now + SELF_STEP_UP_MS - MARGIN_MS };
  return { token: "", byId: userId, byName: name, upToCents: amountCents, at: now, expiresAt: lastSelf.until };
}

/** O step-up proprio ainda vale: o "comprovante" para este valor, sem perguntar. */
export function reuseSelfStepUp(userId: string | null, name: string, amountCents: number, now: number = Date.now()): Approval | null {
  if (!userId || !lastSelf || lastSelf.userId !== userId || now >= lastSelf.until) return null;
  return { token: "", byId: userId, byName: name, upToCents: amountCents, at: now, expiresAt: lastSelf.until };
}

/** O step-up proprio de `userId` ainda vale? */
export function selfStepUpLive(userId: string, now: number = Date.now()): boolean {
  return Boolean(lastSelf && lastSelf.userId === userId && now < lastSelf.until);
}

/** Para os testes: esquece o step-up. */
export function forgetSelfStepUp() {
  lastSelf = null;
}
