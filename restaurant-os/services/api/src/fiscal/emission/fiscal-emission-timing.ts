/**
 * O RELOGIO DA EMISSAO (nota fiscal, passo F3): quando a nota que ficou no
 * meio volta a ser olhada, e quando a nota foi autorizada de verdade.
 *
 * Funcoes puras: o servico de emissao e a passada leem daqui, e o spec prova
 * sem banco nem relogio.
 */

/** O respiro minimo da nota no meio (a passada roda a cada 30 s). */
export const FISCAL_RESUME_MIN_MS = 60_000;
/** O respiro maximo: a nota parada ha horas e olhada uma vez por hora. */
export const FISCAL_RESUME_MAX_MS = 60 * 60_000;

/**
 * O RESPIRO QUE CRESCE: metade do tempo que a nota ja esta no meio, entre 1
 * min e 1 h. `episodeStart` e a primeira ida ao provedor desta nota;
 * `lastTouch` e a ultima vez que alguem a olhou (o `updatedAt`).
 *
 * Em vez de um respiro fixo, que numa queda longa da Focus ou da SEFAZ
 * gastaria as tentativas da conta em poucas horas, a nota volta aos 1, 2, 3,
 * 4,5 e 6,75 min (cada respiro uma vez e meia o anterior), e depois de 2 h no
 * meio, uma vez por hora. Sem contador no banco: o tempo no meio ja e o
 * contador.
 */
export function fiscalResumeIntervalMs(
  episodeStart: Date,
  lastTouch: Date,
): number {
  const elapsed = lastTouch.getTime() - episodeStart.getTime();
  const half = Number.isFinite(elapsed) ? Math.floor(elapsed / 2) : 0;
  return Math.min(Math.max(half, FISCAL_RESUME_MIN_MS), FISCAL_RESUME_MAX_MS);
}

/** A nota no meio ja pode ser olhada de novo? */
export function fiscalResumeDue(
  input: { episodeStart: Date; lastTouch: Date },
  now: Date,
): boolean {
  return (
    now.getTime() - input.lastTouch.getTime() >=
    fiscalResumeIntervalMs(input.episodeStart, input.lastTouch)
  );
}

const PROTOCOL_RECEIVED_AT =
  /<protNFe\b[\s\S]*?<infProt\b[\s\S]*?<dhRecbto>([^<]{19,40})<\/dhRecbto>/u;
const ISO_WITH_OFFSET =
  /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/u;

/**
 * A HORA DA AUTORIZACAO pelo XML autorizado: `protNFe/infProt/dhRecbto`, a
 * hora em que a SEFAZ recebeu e autorizou. A resposta da Focus nao traz essa
 * hora (focus-nfce-contrato.md), entao o servico grava um piso seguro (o
 * comeco do envio que autorizou) e o XML, quando chega, corrige. `null`
 * quando o XML nao tem o protocolo ou a hora esta fora da forma.
 */
export function authorizationTimeFromXml(xml: Uint8Array): Date | null {
  // O XML guardado tem no maximo 1 MiB (FISCAL_XML_MAX_BYTES).
  const match = PROTOCOL_RECEIVED_AT.exec(Buffer.from(xml).toString('utf8'));
  if (!match) return null;
  const value = match[1].trim();
  if (!ISO_WITH_OFFSET.test(value)) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}
