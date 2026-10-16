/**
 * MODELO NOTURNO — o mesmo filme de ../_modelo, na paleta da noite (../style-noturno.js),
 * no master e no fundo da seção #sinapse (00-secoes.md: 1440 × 900, 16:10, #171719).
 * Prova que a paleta noturna passa pelo mesmo caminho (palco, captura, validação, contrato
 * do ao vivo, compostos): `node validate.mjs --film _modelo-noite` em art/login-motion-flat.
 *
 * Tudo o que não está aqui vem do modelo (export * não reexporta o que este módulo declara).
 */
import { buildFilm as buildDia } from "../_modelo/film.js";
import { PALETTE as N } from "../style-noturno.js";

export * from "../_modelo/film.js";

/** #sinapse: 1440 × 900 (16:10), cover no desktop, faixa sempre visível x 120–1320. */
export const MASTER = Object.freeze({ w: 1440, h: 900 });
/** O fundo real de #sinapse (--night). */
export const BACKGROUND = N.papel;
/** O texto da seção (--night-ink): o contraste das zonas calmas é conferido com ele. */
export const TEXT_COLOR = N.carvao;
export const SECTION = "#sinapse";
export const ALWAYS_VISIBLE = Object.freeze({ x: 120, y: 0, w: 1200, h: 900 });
/** As laterais que o celular (4:3) corta: só fundo. */
export const CALM_ZONES = Object.freeze({
  "fora.esq": Object.freeze({ x: 0, y: 0, w: 120, h: 900 }),
  "fora.dir": Object.freeze({ x: 1320, y: 0, w: 120, h: 900 }),
});

export function buildFilm(opts = {}) {
  return buildDia({ ...opts, noite: true });
}
