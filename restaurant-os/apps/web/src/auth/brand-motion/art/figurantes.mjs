/**
 * B7 — figurantes (H 13 ≈ 108 px de altura), no master 1440. Revisão 09/10 b
 * (painel: "três chãos em três alturas"; "no celular só um braço aparece sob a
 * marca"; "gerente com braço de tubo, cadeirante olhando reto"):
 *
 *   centro (y 786 = a base dos L, à ESQUERDA da marca; o motor desliza a dupla
 *           152 px para a esquerda com o canto do Caixa, até o lado do balcão K1)
 *     fg.gerente     camisa salvia800, rabo de cavalo, de pé atrás da cadeirante:
 *                    cotovelo dobrado, antebraço em diagonal para a marca, luva
 *                    aberta; tablet na outra mão; na batida o braço sobe mais
 *     fg.cadeirante  cliente em cadeira de rodas, lenço terracota, cabeça erguida
 *                    para a marca e a mão à altura do peito; acena na batida
 *     → os dois ESTÃO NO PÔSTER: as "pessoas olhando a marca" da capa da
 *       referência, e ficam o filme inteiro (nunca afundam).
 *   direita (y 986 = a base do mapa E1, no prolongamento da base do cacho)
 *     fg.cliente     black power, a sacola do pedido; no ENTREGUE ergue a sacola
 *     fg.crianca     de mãos dadas com a cliente; pula quando a sacola sobe
 *   (fg.clienteCaixa continua exportada, mas saiu do filme)
 *
 * Construtor: ./pessoa.mjs (o mesmo de todo bonequinho do filme). O motor
 * (film.js) faz a subida/descida atrás da linha de chão e desenha as linhas.
 */
import { pessoa, cadeiraRodas, ELENCO, OBJETOS, POSES } from "./pessoa.mjs";
import { P, n, DET, WIN, rect, path, clamp01, pid } from "./kit-b.mjs";

const H = 13;
/**
 * Revisão 09/10 b (painel: "três chãos em três alturas espalham o elenco"; "no celular só um
 * braço aparece sob a marca"): DUAS linhas de chão, cada uma presa ao desenho.
 *   centro  a dupla do pôster fica À ESQUERDA da marca, no chão da base dos L (y 786); com o
 *           cacho montado o motor a desliza 152 px para a esquerda junto com o canto do Caixa
 *           (fica ao lado do balcão K1). Inteira em qualquer recorte do celular.
 *   dir     a cliente com a criança, no prolongamento da base do cacho (y 986 = base do mapa E1),
 *           à direita da Entrega.
 * (esq, a cliente do Caixa, saiu: o cacho respira e a dupla fica ao lado do balcão.)
 */
export const CHAOS = Object.freeze({
  esq: { x0: 352, x1: 472, y: 890 },
  centro: { x0: 466, x1: 612, y: 786 },
  dir: { x0: 1250, x1: 1336, y: 986 },
});
export const POS = Object.freeze({ clienteCaixa: 410, gerente: 498, cadeirante: 562, cliente: 1284, crianca: 1316 });
const ALTURA = 8.3 * H;

export const ESTADO = Object.freeze({
  gerente: { ergue: 0 },
  cadeirante: { acena: 0 },
  cliente: { ergue: 0 },
  crianca: { pulo: 0 },
  clienteCaixa: { ergue: 0 },
});
export const PARAMS = Object.freeze({
  "gerente.ergue": "0 aponta a marca → 1 o braço sobe 14° (batida final)",
  "cadeirante.acena": "0 mão no colo → 1 acena (batida final)",
  "cliente.ergue": "0 sacola baixa → 1 erguida à cintura (ENTREGUE)",
  "crianca.pulo": "0..1 pulinho de 5 px (ENTREGUE)",
  "clienteCaixa.ergue": "0 celular no peito → 1 estendido ao Caixa (PAGO, Pix)",
  "*.sobe": "0 escondido atrás da linha de chão → 1 de pé",
});

/** sacola de entrega pendurada na luva: alça, corpo mostarda200, dobra e lacre terracota */
export const sacola = (m) => {
  const u = m.H;
  const bw = 1.1 * u;
  const bh = 1.2 * u;
  const x = m.x - bw / 2 + 0.04 * u;
  const y = m.y + 0.42 * u;
  return (
    path(`M${n(x + 0.27 * bw)} ${n(y + 0.5)} C${n(x + 0.27 * bw)} ${n(m.y - 0.12 * u)} ${n(x + 0.73 * bw)} ${n(m.y - 0.12 * u)} ${n(x + 0.73 * bw)} ${n(y + 0.5)}`, "none", DET) +
    rect(x, y, bw, bh, P.mostarda200, { r: 0.06 * u }) +
    path(`M${n(x)} ${n(y + 0.24 * u)} H${n(x + bw)}`, "none", DET) +
    rect(x + bw / 2 - 0.16 * u, y + 0.15 * u, 0.32 * u, 0.36 * u, P.terracota, { stroke: DET })
  );
};

const COR = Object.freeze({
  gerente: { ...ELENCO.gerente },
  cadeirante: { pele: P.terracota900, cabelo: P.terracota, camisa: P.mostarda, calca: P.salvia800, manga: "curta", gola: "camiseta", cabeloEstilo: "lenco" },
  cliente: { ...ELENCO.clienteFila, cabeloEstilo: "cachos", cabelo: P.terracota900 },
  crianca: { pele: P.terracota200, cabelo: P.mostarda, camisa: P.salvia, calca: P.carvao, manga: "curta", gola: "camiseta", cabeloEstilo: "rabo" },
  clienteCaixa: { ...ELENCO.clienteCaixa, chapeu: "bone", boneCor: P.mostarda },
});

function sobeDoChao(e, key, chao, s, body) {
  const k = clamp01(s);
  if (k <= 0) return "";
  if (k >= 1) return body;
  const c = CHAOS[chao];
  const clip = pid(e, `clip-fg-${key}`);
  const dy = (1 - k) * (ALTURA + 6);
  return `<clipPath id="${clip}"><rect x="${c.x0 - 80}" y="${c.y - ALTURA - 60}" width="${c.x1 - c.x0 + 160}" height="${ALTURA + 60}"/></clipPath><g clip-path="url(#${clip})"><g transform="translate(0 ${n(dy)})">${body}</g></g>`;
}

export function gerente(e = {}, st = {}) {
  const u = clamp01(st.ergue ?? 0);
  // de pé atrás da cadeirante, olha para a direita (a marca): cotovelo dobrado, antebraço
  // apontando em diagonal para a marca, luva aberta; na batida o braço sobe mais. Tablet na mão de trás.
  const body = pessoa({
    id: "fg.gerente",
    estado: e,
    x: POS.gerente,
    base: CHAOS.centro.y,
    H,
    lado: 1,
    cores: COR.gerente,
    pose: { tipo: "emPe", frente: { a1: 58 + 30 * u, a2: 84 - 14 * u }, tras: { a1: -6, a2: 34 }, inclina: -3, inclinaCabeca: -8 - 3 * u, passo: 0.55, maoAberta: true },
    segura: { tras: OBJETOS.tablet },
  });
  return sobeDoChao(e, "gerente", "centro", st.sobe ?? 1, body);
}

export function cadeirante(e = {}, st = {}) {
  const u = clamp01(st.acena ?? 0);
  const base = CHAOS.centro.y;
  const cad = cadeiraRodas({ x: POS.cadeirante, base, H, lado: 1 });
  // olha PARA CIMA, para a marca (cabeça 6° mais erguida), com a mão à altura do peito num gesto
  // de "olha só"; na batida acena (a mão sobe ao lado do rosto)
  const colo = { a1: 36, a2: 104 };
  const oi = { a1: 66, a2: 104 };
  const body = pessoa({
    id: "fg.cadeirante",
    estado: e,
    x: POS.cadeirante,
    base,
    H,
    lado: 1,
    cores: COR.cadeirante,
    pose: { tipo: "sentado", pesY: base - 0.4 * H, frente: { a1: colo.a1 + (oi.a1 - colo.a1) * u, a2: colo.a2 + (oi.a2 - colo.a2) * u }, tras: { a1: 26, a2: 58 }, inclinaCabeca: -15 + 6 * u, maoAberta: true },
  });
  return sobeDoChao(e, "cadeirante", "centro", st.sobe ?? 1, cad.atras + body + cad.frente);
}

/** mãos dadas: o ponto onde a mão de trás da cliente encontra a mão da criança */
const MAOS = Object.freeze({ x: 1300, y: CHAOS.dir.y - 53 });

export function cliente(e = {}, st = {}) {
  const u = clamp01(st.ergue ?? 0);
  const body = pessoa({
    id: "fg.cliente",
    estado: e,
    x: POS.cliente,
    base: CHAOS.dir.y,
    H,
    lado: -1,
    cores: COR.cliente,
    pose: { tipo: "emPe", frente: { a1: 10 + 20 * u, a2: 22 + 58 * u }, tras: { alvo: MAOS, dobra: -1 }, inclinaCabeca: -3, passo: 0.5 },
    segura: { frente: sacola },
  });
  return sobeDoChao(e, "cliente", "dir", st.sobe ?? 1, body);
}

export function crianca(e = {}, st = {}) {
  const hop = -5 * Math.sin(Math.PI * clamp01(st.pulo ?? 0));
  const Hc = 9.5;
  const body = pessoa({
    id: "fg.crianca",
    estado: e,
    x: POS.crianca,
    base: CHAOS.dir.y + hop,
    H: Hc,
    lado: -1,
    cores: COR.crianca,
    pose: { tipo: "emPe", frente: { alvo: { x: MAOS.x, y: MAOS.y + hop } }, inclinaCabeca: -10, passo: 0.5 },
  });
  return sobeDoChao(e, "crianca", "dir", st.sobe ?? 1, body);
}

export function clienteCaixa(e = {}, st = {}) {
  // ergue 0→1 (PAGO): estende o celular para o Caixa (Pix) — 75 % do ergueAlto = braço à frente
  const body = pessoa({
    id: "fg.clienteCaixa",
    estado: e,
    x: POS.clienteCaixa,
    base: CHAOS.esq.y,
    H,
    lado: 1,
    cores: COR.clienteCaixa,
    pose: { tipo: "emPe", seguraJuntoAoPeito: 1, ergueObjeto: 0.75 * clamp01(st.ergue ?? 0), inclina: 2, passo: 0.55 },
    segura: { frente: OBJETOS.celular },
  });
  return sobeDoChao(e, "clienteCaixa", "esq", st.sobe ?? 1, body);
}

/** linha de chão (o motor anima a revelação; aqui só a geometria). */
export function chao(e = {}, which, p = 1) {
  const c = CHAOS[which];
  const k = clamp01(p);
  if (k <= 0) return "";
  const d = `M${c.x0} ${c.y} H${n(c.x0 + (c.x1 - c.x0) * k)}`;
  return `<path id="${pid(e, `fg.chao.${which}`)}" d="${d}" fill="none" ${WIN}/>`;
}

export const IDS = Object.freeze(["gerente", "cadeirante", "cliente", "crianca"]);
export const CHAO_DE = Object.freeze({ clienteCaixa: "esq", cadeirante: "centro", gerente: "centro", cliente: "dir", crianca: "dir" });

/** todos + as linhas, na ordem de pintura (prancha/teste; o filme chama cada um). */
export function figurantes(e = {}) {
  const s = { ...ESTADO, ...e };
  return `<g id="${pid(e, "fg")}">${["centro", "dir"].map((k) => chao(e, k, 1)).join("")}${IDS.map((id) => ({ clienteCaixa, cadeirante, gerente, cliente, crianca })[id](e, s[id])).join("")}</g>`;
}

export const render = figurantes;
export default { ESTADO, PARAMS, CHAOS, POS, IDS, CHAO_DE, gerente, cadeirante, cliente, crianca, clienteCaixa, chao, figurantes, render, sacola };
