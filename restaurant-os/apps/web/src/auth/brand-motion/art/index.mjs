/**
 * Lote A — Salão + Cozinha (03-storyboard-final §9). Cada módulo exporta
 * { id, w, h, ESTADO, PARAMS, camadas: { chao, objetos, suspensos, pessoas,
 * porta }, render } com camadas (estado) => string SVG em coordenadas locais.
 * O renderizador desenha fundo (WINDOW_FILL), recorte, moldura e colchete.
 */
import S1 from "./S1.mjs";
import S2 from "./S2.mjs";
import S3 from "./S3.mjs";
import C1 from "./C1.mjs";
import C2 from "./C2.mjs";
import C3 from "./C3.mjs";

export { S1, S2, S3, C1, C2, C3 };
export { pessoa, person, cadeira, juntas, ELENCO, OBJETOS, POSES } from "./pessoa.mjs";
export { cuboChapado, mix, barras, tubo } from "./util.mjs";

export const LOTE_A = Object.freeze({ S1, S2, S3, C1, C2, C3 });

/** canto-memória de cada janela-estação (as outras são retas) */
export const CANTO = Object.freeze({ S1: "tl", C2: "tr", E1: "br", K1: "bl" });
