import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";
import enUS from "../i18n/locales/en-US.ts";
import ptBR from "../i18n/locales/pt-BR.ts";

/*
 * "PRONTO" TEM COR PROPRIA, E E UMA SO NO SALAO INTEIRO (tarefa 127).
 *
 * Prato pronto esperando o garcom era o unico estado de mesa sem token na
 * paleta do salao. Cada tela resolvia do seu jeito: o mapa 2D e a maquete 3D
 * emprestavam `--ros-success` (no escuro, #55d39a, a 1,24:1 e 7,7 de deltaE do
 * "livre" #4cbe85 — um salao tranquilo e um salao com pratos esfriando
 * desenhavam o mesmo verde); a fila de Mesas emprestava `--ros-gold` (no
 * escuro, a 2,2 de deltaE da mesa ocupada); o garcom pintava a fila de
 * prioridades com o verde de sucesso e a lista de mesas com o azul de
 * "Em preparo".
 *
 * Em 24/09/2026 o dono escolheu o oitavo token, `--ros-table-ready`: Lima,
 * #a6db43 no escuro e #62891a no claro. Este contrato prende as quatro coisas
 * que fazem a escolha valer, e nenhuma delas quebra em compilacao:
 *
 *   1. O TOKEN EXISTE nos dois temas, ao lado dos outros sete.
 *   2. ELE E COR DE ESTADO LEGIVEL: >= 3:1 sobre canvas e superficies (o piso
 *      de componente nao textual da WCAG 1.4.11), nos dois temas.
 *   3. ELE SE SEPARA DO LIVRE, e de todo outro estado, pela regua da propria
 *      paleta: o pior par com "pronto" nao pode ficar mais perto que o par
 *      mais apertado que a casa ja aceita sem ele.
 *   4. TODA TELA DO SALAO LE O MESMO TOKEN — mapa, maquete, feed, fila de
 *      Mesas, faixa da operacao de mesa e garcom — e o texto no tom de pronto
 *      usa a tinta da casa (80 % de tom + 20 % de texto), porque o Lima claro
 *      cru nao passa AA como texto.
 *
 * As contas sao a aritmetica da WCAG e o Lab da CIE, reimplementadas aqui de
 * proposito (as mesmas de `salao-pronto-nao-e-livre.test.mjs`).
 */

const ler = (caminho) =>
  readFileSync(new URL(caminho, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const semComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const tokens = semComentarios(ler("../design-system/v2/tokens.css"));
const inicioClaro = tokens.indexOf('[data-ui-version="2"] {');
const inicioEscuro = tokens.indexOf('[data-theme="dark"]');
assert.ok(
  inicioClaro > 0 && inicioEscuro > inicioClaro,
  "tokens.css perdeu o bloco claro ou o escuro",
);
const BLOCOS = {
  claro: tokens.slice(inicioClaro, inicioEscuro),
  escuro: tokens.slice(inicioEscuro),
};

/**
 * Le `--nome` no tema, seguindo `var(--outro)` ate um hex. O escuro so
 * redefine parte dos tokens; o resto ele herda do bloco claro.
 */
function token(tema, nome) {
  const achar = (bloco) =>
    new RegExp(`--${nome}:\\s*([^;]+);`).exec(bloco)?.[1]?.trim();
  const bruto =
    achar(BLOCOS[tema]) ??
    (tema === "escuro" ? achar(BLOCOS.claro) : undefined);
  assert.ok(bruto, `--${nome} nao existe no tema ${tema} de tokens.css`);
  const ref = /^var\(--([a-z0-9-]+)\)$/.exec(bruto);
  if (ref) return token(tema, ref[1]);
  assert.match(
    bruto,
    /^#[0-9a-fA-F]{6}$/,
    `--${nome} no tema ${tema} nao chegou num hex: ${bruto}`,
  );
  return bruto.toLowerCase();
}

/* --- WCAG, Lab e a mistura em sRGB que `color-mix(in srgb, ...)` faz --- */
const rgb = (hex) =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const hexDe = (canais) =>
  `#${canais.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
const canal = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const linear = (hex) => rgb(hex).map((c) => canal(c / 255));
const luminancia = (hex) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a, b) => {
  const [la, lb] = [luminancia(a), luminancia(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
const lab = (hex) => {
  const [r, g, b] = linear(hex);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const distancia = (a, b) => {
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
};
/** `color-mix(in srgb, a p%, b)`: interpolacao nos canais sRGB codificados. */
const mistura = (a, b, p) =>
  hexDe(rgb(a).map((c, i) => c * p + rgb(b)[i] * (1 - p)));

const TEMAS = ["claro", "escuro"];
const SUPERFICIES = [
  "ros-canvas",
  "ros-surface",
  "ros-surface-raised",
  "ros-surface-soft",
];
/** O token do sistema por tras de cada estado do salao (mesma tabela do anel 3D). */
const TOKEN_DE_ESTADO = {
  free: "ros-table-available",
  occupied: "ros-table-occupied",
  waiting: "ros-table-service",
  producing: "ros-table-progress",
  ready: "ros-table-ready",
  payment: "ros-table-payment",
  cleaning: "ros-table-dirty",
  blocked: "ros-table-blocked",
  attention: "ros-danger",
};
const PALETA_DE_MESA = [
  "available",
  "occupied",
  "service",
  "progress",
  "payment",
  "dirty",
  "blocked",
  "ready",
];
/** A tinta da casa para texto no tom: 80 % de tom + 20 % de `--ros-text`. */
const tinta = (tema) =>
  mistura(token(tema, "ros-table-ready"), token(tema, "ros-text"), 0.8);
const TINTA_CSS =
  "color-mix(in srgb, var(--ros-table-ready) 80%, var(--ros-text))";

test("o oitavo token da paleta de mesa existe nos dois temas, com o Lima que o dono escolheu", () => {
  // A decisao do dono (24/09/2026), byte a byte: trocar este hex e trocar a
  // decisao, e isso tem de passar por aqui de proposito.
  assert.equal(token("claro", "ros-table-ready"), "#62891a");
  assert.equal(token("escuro", "ros-table-ready"), "#a6db43");

  for (const tema of TEMAS) {
    const nomes = [...BLOCOS[tema].matchAll(/--ros-table-([a-z]+):/g)].map(
      (m) => m[1],
    );
    assert.deepEqual(
      [...new Set(nomes)].sort(),
      [...PALETA_DE_MESA].sort(),
      `a paleta de mesa do tema ${tema} tem de ter os mesmos oito estados`,
    );
  }
});

test("pronto e cor de estado legivel: >= 3:1 sobre canvas e superficies nos dois temas", () => {
  for (const tema of TEMAS) {
    const pronto = token(tema, "ros-table-ready");
    for (const superficie of SUPERFICIES) {
      const fundo = token(tema, superficie);
      const medida = contraste(pronto, fundo);
      assert.ok(
        medida >= 3,
        `${tema}: --ros-table-ready ${pronto} sobre --${superficie} ${fundo} mede ${medida.toFixed(2)}:1, abaixo de 3:1`,
      );
    }
  }
});

test("pronto se separa do livre, e de todo outro estado, pela regua da propria paleta", () => {
  for (const tema of TEMAS) {
    const hex = Object.fromEntries(
      Object.entries(TOKEN_DE_ESTADO).map(([estado, nome]) => [
        estado,
        token(tema, nome),
      ]),
    );
    const estados = Object.keys(hex);
    const pares = [];
    for (let i = 0; i < estados.length; i += 1) {
      for (let j = i + 1; j < estados.length; j += 1) {
        pares.push({
          a: estados[i],
          b: estados[j],
          de: distancia(hex[estados[i]], hex[estados[j]]),
        });
      }
    }
    const comPronto = pares.filter((p) => p.a === "ready" || p.b === "ready");
    const semPronto = pares.filter((p) => p.a !== "ready" && p.b !== "ready");
    const regua = semPronto.reduce((menor, p) => (p.de < menor.de ? p : menor));
    const pior = comPronto.reduce((menor, p) => (p.de < menor.de ? p : menor));
    const livre = distancia(hex.ready, hex.free);

    assert.ok(
      livre >= regua.de,
      `${tema}: pronto ${hex.ready} fica a ${livre.toFixed(1)} de deltaE do livre ${hex.free}, ` +
        `mais perto que a regua da paleta (${regua.a}/${regua.b}, ${regua.de.toFixed(1)})`,
    );
    assert.ok(
      pior.de >= regua.de,
      `${tema}: o pior par com pronto (${pior.a}/${pior.b}, ${pior.de.toFixed(1)}) fica mais perto ` +
        `que a regua da paleta (${regua.a}/${regua.b}, ${regua.de.toFixed(1)})`,
    );
  }
});

test("texto no tom de pronto usa a tinta da casa, e ela passa AA onde a tela a poe", () => {
  for (const tema of TEMAS) {
    const pronto = token(tema, "ros-table-ready");
    const texto = tinta(tema);
    for (const superficie of ["ros-surface", "ros-surface-raised"]) {
      const fundo = token(tema, superficie);
      // Onde a tela escreve no tom de pronto: direto na superficie (posicao da
      // fila do garcom), sobre o veu de 7 % (faixa "agora" da fila de Mesas,
      // acao do garcom), de 10 % (faixa de itens prontos da operacao de mesa)
      // e de 11 % (selo do garcom).
      for (const veu of [0, 0.07, 0.1, 0.11]) {
        const sob = mistura(pronto, fundo, veu);
        const medida = contraste(texto, sob);
        assert.ok(
          medida >= 4.5,
          `${tema}: tinta ${texto} sobre --${superficie} com ${veu * 100} % de pronto mede ${medida.toFixed(2)}:1`,
        );
      }
    }
    // O botao cheio da faixa "agora" da fila: texto invertido sobre a tinta.
    const invertido = token(tema, "ros-text-inverse");
    const cheio = contraste(texto, invertido);
    assert.ok(
      cheio >= 4.5,
      `${tema}: texto invertido sobre o preenchimento de pronto mede ${cheio.toFixed(2)}:1`,
    );
  }
});

test("o mapa 2D e o feed do salao leem --ros-table-ready, pela ponte da planta", async () => {
  const modelo = await loadCompiledFixture(
    new URL("../components/floor-map/salon-view-model.ts", import.meta.url),
  );
  const ponte = semComentarios(ler("../features/floor/floor-v2.css"));
  const pelaPonte = (valor) => {
    const status = /^var\(--(status-[a-z]+)\)$/.exec(valor)?.[1];
    if (!status) return valor;
    const alvo = new RegExp(`--${status}:\\s*([^;]+);`)
      .exec(ponte)?.[1]
      ?.trim();
    assert.ok(alvo, `a ponte --${status} nao existe em floor-v2.css`);
    return alvo;
  };
  assert.equal(
    pelaPonte(modelo.stateToneVar.ready),
    "var(--ros-table-ready)",
    `stateToneVar.ready (${modelo.stateToneVar.ready}) nao chega em --ros-table-ready`,
  );
  // Nenhum outro estado do mapa pode cair no Lima: pronto e so de pronto. E
  // cada estado chega, pela ponte, no token que o anel 3D tambem le.
  assert.deepEqual(
    Object.keys(modelo.stateToneVar).sort(),
    Object.keys(TOKEN_DE_ESTADO).sort(),
  );
  for (const [estado, valor] of Object.entries(modelo.stateToneVar)) {
    assert.equal(
      pelaPonte(valor),
      `var(--${TOKEN_DE_ESTADO[estado]})`,
      `${estado} (${valor}) nao chega em --${TOKEN_DE_ESTADO[estado]}`,
    );
  }

  // O comentario de `stateToneVar` lista o token de cada estado; ele tem de
  // dizer a verdade da ponte (a lista de matizes que morava ali ja mentia).
  const fonteModelo = ler("../components/floor-map/salon-view-model.ts");
  const doc =
    /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*export const stateToneVar/.exec(
      fonteModelo,
    )?.[1];
  assert.ok(doc, "stateToneVar perdeu o comentario que explica a paleta");
  const declarados = Object.fromEntries(
    [...doc.matchAll(/\b([a-z]+)\s+->\s+--([a-z-]+)/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  assert.deepEqual(
    declarados,
    TOKEN_DE_ESTADO,
    "o comentario de stateToneVar nao bate com a ponte",
  );
  assert.doesNotMatch(
    doc,
    /ocupada=azul|aguardando=amarelo|producao=laranja/,
    "a lista velha de matizes voltou ao comentario",
  );

  const atividade = ler("../components/floor-map/salon-activity.ts");
  const cores = /export const salonActivityColor[^=]*=\s*\{([\s\S]*?)\};/.exec(
    atividade,
  )?.[1];
  assert.ok(cores, "salonActivityColor sumiu de salon-activity.ts");
  assert.match(
    cores,
    /ready:\s*"var\(--ros-table-ready\)"/,
    "o evento de prato pronto no feed tem de ser Lima",
  );

  const salao = ler("../components/floor-map/SalonView.tsx");
  assert.match(
    salao,
    /<LegendDot\s+tone="var\(--ros-table-ready\)"\s+label=\{t\("floor\.legend\.ready"\)\}/,
    "a legenda do salao precisa explicar o Lima de pronto",
  );
  assert.equal(ptBR.floor.legend.ready, "Pronto");
  assert.equal(enUS.floor.legend.ready, "Ready");
});

test("a maquete 3D le o mesmo Lima, byte a byte, do tema escuro", () => {
  const marcador = JSON.parse(
    ler("../components/floor-map/studio-materials/operational-marker.json"),
  );
  assert.equal(marcador.stateHexReady, token("escuro", "ros-table-ready"));
});

test("a fila de Mesas pinta pronto com o Lima e escreve com a tinta da casa", () => {
  const fila = semComentarios(ler("../features/operations/tables-v2.css"));
  const pronto = /\.tbl-row\[data-reason="ready"\] \{([^}]*)\}/.exec(fila)?.[1];
  assert.ok(pronto, "o motivo ready sumiu de tables-v2.css");
  assert.match(pronto, /--tbl-tone: var\(--ros-table-ready\);/);
  assert.ok(
    pronto.includes(`--tbl-ink: ${TINTA_CSS};`),
    "o texto e o preenchimento de pronto precisam da tinta da casa",
  );
  assert.doesNotMatch(
    pronto,
    /--ros-gold|--ros-success/,
    "pronto voltou a emprestar ouro ou verde de sucesso",
  );
});

test("a operacao de mesa anuncia itens prontos com o mesmo Lima, na faixa e no ponto do pedido", () => {
  const operacao = semComentarios(
    ler("../components/table-action/table-operation-v2.css"),
  );
  const faixa = /\.table-operation-v2 \.salon-ready-strip \{([^}]*)\}/g;
  const blocos = [...operacao.matchAll(faixa)]
    .map((m) => m[1])
    .filter((b) => /color:/.test(b));
  assert.equal(
    blocos.length,
    1,
    "a faixa de itens prontos precisa de exatamente um bloco que a pinta",
  );
  const [bloco] = blocos;
  assert.match(
    bloco,
    /border: 1px solid color-mix\(in srgb, var\(--ros-table-ready\) 30%, transparent\);/,
  );
  assert.match(
    bloco,
    /background: color-mix\(in srgb, var\(--ros-table-ready\) 10%, var\(--to-paper\)\);/,
  );
  assert.ok(
    bloco.includes(`color: ${TINTA_CSS};`),
    "o texto da faixa usa a tinta da casa",
  );
  assert.doesNotMatch(bloco, /--ros-success/);

  // O mesmo modal lista os pedidos enviados com um ponto de estado. "Pronto,
  // aguardando entrega" era o vermelho da marca — marca e acao, nao estado.
  const pad = semComentarios(ler("../components/table-action/order-pad.css"));
  const ponto = /\.pad-sent-dot\.is-ready \{([^}]*)\}/.exec(pad)?.[1];
  assert.ok(ponto, "o ponto de pedido pronto sumiu de order-pad.css");
  assert.match(ponto, /background: var\(--ros-table-ready\);/);
  assert.doesNotMatch(
    ponto,
    /--ros-brand/,
    "pedido pronto voltou a usar a cor da marca",
  );
  // Nenhum outro estado do bloco de pedidos enviados pode pintar com a marca.
  for (const [, estado, corpo] of pad.matchAll(
    /\.pad-sent-dot\.is-([a-z]+) \{([^}]*)\}/g,
  )) {
    assert.doesNotMatch(
      corpo,
      /--ros-brand/,
      `o ponto ${estado} usa a cor da marca`,
    );
  }
  // E ponto, nao texto: o piso e o de componente grafico, sobre a linha.
  for (const tema of TEMAS) {
    const medida = contraste(
      token(tema, "ros-table-ready"),
      token(tema, "ros-surface"),
    );
    assert.ok(
      medida >= 3,
      `${tema}: o ponto pronto mede ${medida.toFixed(2)}:1`,
    );
  }
});

test("o codigo da mesa na visao rapida escreve com a tinta da casa e passa AA em todo estado", () => {
  /*
   * `.salon-live-inspector-code` escreve no tom do estado (`--table-tone`,
   * que e o `stateToneVar` da telemetria). Ate 24/09/2026 misturava o tom com
   * um verde-escuro fixo sobre um quase-branco fixo: no escuro, onde os tons
   * clareiam, TODO estado caia entre 2,4:1 e 4,0:1 — pronto em 2,40:1.
   */
  const planta = semComentarios(ler("../features/floor/floor-v2.css"));
  const blocos = [
    ...planta.matchAll(
      /\.ros-floor-v3 \.salon-live-inspector-code \{([^}]*)\}/g,
    ),
  ].map((m) => m[1].replace(/\s+/g, " "));
  assert.equal(blocos.length, 1, "o codigo da visao rapida tem um bloco so");
  const [codigo] = blocos;
  assert.match(
    codigo,
    /color: color-mix\(in srgb, var\(--table-tone\) 80%, var\(--ros-text\)\);/,
    "o texto usa a tinta da casa",
  );
  assert.match(
    codigo,
    /background: color-mix\( ?in srgb, var\(--table-tone\) 7%, var\(--ros-surface-raised\) ?\);/,
    "o fundo segue o tema, nunca um branco fixo",
  );
  assert.doesNotMatch(
    codigo,
    /#[0-9a-fA-F]{3,8}\b/,
    "hex fixo nao segue o tema",
  );

  for (const tema of TEMAS) {
    const texto = token(tema, "ros-text");
    const fundo = token(tema, "ros-surface-raised");
    for (const [estado, nome] of Object.entries(TOKEN_DE_ESTADO)) {
      const tom = token(tema, nome);
      const medida = contraste(
        mistura(tom, texto, 0.8),
        mistura(tom, fundo, 0.07),
      );
      assert.ok(
        medida >= 4.5,
        `${tema}: codigo da mesa ${estado} (--${nome} ${tom}) mede ${medida.toFixed(2)}:1`,
      );
    }
  }
});

test("o garcom pinta pronto com o Lima na fila de prioridades, na lista de mesas e na acao da mesa", () => {
  const garcom = semComentarios(ler("../waiter/waiter-v3.css"));
  assert.match(
    garcom,
    /--wt-ready: var\(--ros-table-ready, var\(--wt-success\)\);/,
  );
  assert.match(
    garcom,
    /--wt-ready-ink: color-mix\(in srgb, var\(--wt-ready\) 80%, var\(--wt-text\)\);/,
  );

  for (const seletor of [
    ".wt-priority-row.is-ready",
    ".wt-table-row.is-ready",
    ".wt-st-ready",
    'section.wt-now-action[data-state="ready"]',
  ]) {
    const inicio = garcom.indexOf(`${seletor} {`);
    assert.notEqual(inicio, -1, `seletor sumiu: ${seletor}`);
    const bloco = garcom.slice(inicio, garcom.indexOf("}", inicio));
    assert.match(
      bloco,
      /--wt-state: var\(--wt-ready\);/,
      `${seletor} tem de pintar o estado com o Lima`,
    );
    assert.match(
      bloco,
      /--wt-state-ink: var\(--wt-ready-ink\);/,
      `${seletor} tem de escrever com a tinta`,
    );
  }
  // Onde o garcom ESCREVE no tom do estado, a tinta vence quando existe. Os
  // icones (alerta e relogio da fila) ficam no tom: sao componente grafico, e
  // o Lima passa os 3:1 deles.
  for (const seletor of [
    ".wt-badge",
    ".wt-table-row-action,\n.wt-priority-action",
    ".wt-priority-position",
    ".wt-now-action-copy > span",
  ]) {
    const inicio = garcom.indexOf(`${seletor} {`);
    assert.notEqual(inicio, -1, `seletor sumiu: ${seletor}`);
    const bloco = garcom.slice(inicio, garcom.indexOf("}", inicio));
    assert.match(
      bloco,
      /\bcolor: var\(--wt-state-ink, var\(--wt-state\)\);/,
      `${seletor} e texto: no tom cru do estado ele reprova AA quando o estado e pronto`,
    );
  }

  const dados = ler("../waiter/waiter-data.ts");
  assert.match(dados, /\|\s*"ready"/, "WaiterTone precisa do tom ready");
  assert.match(
    dados,
    /build\(\s*"ready",\s*"ready",\s*"ready",/,
    "a mesa com prato pronto usa o tom ready, nao o de producao",
  );

  // O contador "Prontos" do turno tambem e pronto, nao sucesso generico.
  const mesas = ler("../waiter/routes/WaiterTables.tsx");
  assert.match(
    mesas,
    /value=\{summary\.ready\}\s*tone=\{summary\.ready > 0 \? "ready" : undefined\}/,
    "o contador de prontos do turno precisa do tom ready",
  );
  assert.match(
    garcom,
    /\.wt-shift-summary \.is-ready \{\s*color: var\(--wt-ready-ink\);/,
    "o numero de prontos escreve com a tinta de pronto",
  );
});
