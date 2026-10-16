/**
 * HOSPEDEIRO DE FILMES — o que as ferramentas desta pasta (palco, captura,
 * validação, revisão) precisam saber de um módulo de filme, e o renderizador de
 * quadro inteiro para qualquer master.
 *
 * O filme do login (restaurant-os/apps/web/src/auth/brand-motion/film.js) é o
 * padrão e continua sendo renderizado pelo `createRenderer` do motor, tal e qual
 * (master quadrado 1440 × 1440, fundo de papel): os mesmos bytes de antes. Um
 * filme de seção do site (art/site-motions/<filme>/film.js) declara o próprio
 * master e o próprio fundo, e aqui ganha um renderizador com o mesmo contrato
 * (render, renderLayers, frameAt, frames, duration) e o viewBox certo.
 *
 * O que um módulo de filme exporta (o do login já cumpre; os campos com "?" são
 * opcionais e só os filmes novos usam):
 *   buildFilm(opts)   → { duration, frames, draw(f, ctx), layers(f, ctxFor), LAYER_KEYS, errors? }
 *   TOTAL, DURATION   quadros do laço (480) e segundos (16); q TOTAL ≡ q 0
 *   CUES              deixas; `poster: [0, a]` e `still: b` dizem que q b..TOTAL e q 0..a são o
 *                     pôster parado (a validação prova sem o atalho, com buildFilm({ raw: true }))
 *   SCENES            [[q, rótulo], …] para a prévia e a folha de quadros-chave
 *   MASTER?           { w, h } em px (padrão 1440 × 1440)
 *   BACKGROUND?       cor do fundo do quadro (padrão PALETTE.papel); é o fundo real da seção
 *   POSTER?           quadro do pôster vetorial e do modo parado (padrão 0)
 *   START_FRAME?      quadro de abertura do ao vivo (padrão POSTER_CLIMAX do login, ou POSTER)
 *   CALM_ZONES?       { id: { x, y, w, h, texto? } } retângulos do master onde o HTML da seção
 *                     fica por cima (só fundo, sem movimento); texto = cor do texto ali
 *   ALWAYS_VISIBLE?   { x, y, w, h } a faixa do master que aparece em todo tamanho da seção
 *                     (00-secoes.md): a ação principal mora nela (o palco a desenha)
 *   TEXT_COLOR?       cor do texto da seção (contraste conferido nas zonas)
 *   KEYFRAMES?        [[q, rótulo], …] da folha de quadros-chave (padrão SCENES)
 *   SECTION?          id da seção do site (#jornada, #visao, #sinapse, #canais)
 *   USES_ART_LOADER?  true se o filme quer a arte do login por `loadArt` em opts.art
 *
 * Neutro de ambiente (Node e navegador), sem dependências.
 */
import { createRenderer, createContext, FPS, SIZE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { PALETTE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

/** O filme do login, relativo a art/login-motion-flat (o padrão de todas as ferramentas). */
export const LOGIN_FILM_REL = "../../restaurant-os/apps/web/src/auth/brand-motion/film.js";

/** Metadados normalizados de um módulo de filme (ver o cabeçalho). */
export function describeFilm(mod, { isDefault = false, name = isDefault ? "login" : "filme" } = {}) {
  const master = mod.MASTER || { w: SIZE, h: SIZE };
  const total = mod.TOTAL ?? Math.round((mod.DURATION ?? 16) * FPS);
  return Object.freeze({
    name,
    isDefault,
    w: master.w,
    h: master.h,
    background: mod.BACKGROUND || PALETTE.papel,
    total,
    duration: mod.DURATION ?? total / FPS,
    fps: FPS,
    cues: mod.CUES || {},
    scenes: mod.SCENES || [[0, "q 0"]],
    poster: mod.POSTER ?? 0,
    start: mod.START_FRAME ?? mod.POSTER_CLIMAX ?? mod.POSTER ?? 0,
    calmZones: mod.CALM_ZONES || null,
    band: mod.ALWAYS_VISIBLE || null,
    textColor: mod.TEXT_COLOR || null,
    keyframes: mod.KEYFRAMES || mod.SCENES || [[0, "q 0"]],
    section: mod.SECTION || null,
    usesArtLoader: isDefault || mod.USES_ART_LOADER === true,
  });
}

/** O master e o fundo são os do login? Então o renderizador é o do motor, sem mudar um byte. */
export const isLoginFrame = (meta) => meta.w === SIZE && meta.h === SIZE && meta.background === PALETTE.papel;

/** Tamanho de saída em px para uma largura `res` (altura proporcional ao master). */
export const outSize = (meta, res = meta.w) => ({ w: res, h: Math.round((res * meta.h) / meta.w) });

/**
 * Renderizador de quadro inteiro. `size` = largura de saída em px (o viewBox é o master).
 * Login → engine.createRenderer (idêntico). Outros → mesmo contrato com viewBox W × H e o fundo do filme.
 */
export function createFilmRenderer(film, meta, { size } = {}) {
  if (isLoginFrame(meta)) return createRenderer(film, { size });
  const W = meta.w;
  const H = meta.h;
  const out = outSize(meta, size ?? W);
  const frames = Math.round(film.duration * FPS);
  return {
    duration: film.duration,
    frames,
    fps: FPS,
    width: W,
    height: H,
    background: meta.background,
    frameAt(t, wrap = false) {
      let f = Math.round(t * FPS * 1e4) / 1e4;
      if (wrap) f = ((f % frames) + frames) % frames;
      return f;
    },
    render(t, { wrap = false } = {}) {
      const f = this.frameAt(t, wrap);
      const ctx = createContext();
      const body = film.draw(f, ctx);
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${out.w}" height="${out.h}">` +
        (ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>` : "") +
        `<rect width="${W}" height="${H}" fill="${meta.background}"/>` +
        body +
        `</svg>`
      );
    },
    /** O mesmo de engine.renderLayers: uma string por LAYER_KEYS, recortes na frente, ids `${ns}${i}-`. */
    renderLayers(t, { wrap = false, ns = "lm" } = {}) {
      const f = this.frameAt(t, wrap);
      const ctxs = [];
      const parts = film.layers(f, (i) => (ctxs[i] ??= createContext(`${ns}${i}-`)));
      return parts.map((s, i) => (ctxs[i]?.defs.length ? ctxs[i].defs.join("") + s : s));
    },
  };
}

/** Constrói o filme com as opções das ferramentas (arte do login só se o filme a usa). */
export function buildFrom(mod, meta, { art, raw = false, isolate = null } = {}) {
  const opts = { raw };
  if (isolate) opts.isolate = isolate;
  if (meta.usesArtLoader) opts.art = art;
  return mod.buildFilm(opts);
}
