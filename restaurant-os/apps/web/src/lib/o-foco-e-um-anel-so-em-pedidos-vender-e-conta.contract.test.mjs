import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O FOCO E UM ANEL SO — AGORA EM PEDIDOS, VENDER E CONTA.
 *
 * Irmao de `o-foco-e-um-anel-so.contract.test.mjs`, que so le a folha de
 * Entregas. A regra e a mesma: no foco aparece UM anel, na cor do foco, no
 * elemento que o olho le como o controle — nem dois concentricos (borda
 * vermelha + anel), nem o "de dentro" (no <input> de uma pilula em vez da
 * pilula), e nenhum controle focavel sem anel visivel.
 *
 * O QUE MUDA E A TECNICA. Entregas marca foco com `outline`; estas tres telas
 * marcam com `box-shadow: var(--ros-focus-ring)` (2 px de folga na cor da
 * superficie e 3 px de anel). As exigencias do irmao valem aqui adaptadas a
 * essa familia — PARTE A, uma folha por vez, texto das regras.
 *
 * E HA UMA PARTE B, porque a PARTE A sozinha mente. Medido num Chromium de
 * verdade (24/09/2026), o que a tela pinta sai de ONZE folhas somadas:
 *
 *   - `design-system.css` da a todo `button/input/select:focus-visible`
 *     `box-shadow: var(--ring)` (0,1,1), SEM camada — e ele, nao o anel de
 *     `foundations.css` (que mora em `@layer ros-base` e perde de tudo), que o
 *     campo de dentro de uma pilula desenha;
 *   - `operations-shell-v2.css` da a TODO botao do painel
 *     `outline: 2px solid var(--ros-focus-color) !important` com 3 px de
 *     folga. Nenhuma folha de tela tira esse contorno de um botao. Por isso o
 *     "Receber" da Conta, cujo `box-shadow` de elevacao vence o do anel, NAO
 *     fica sem anel: fica com esse contorno. E por isso a linha aberta de
 *     Pedidos tinha DOIS: o anel interno da selecao e esse contorno em volta;
 *   - `operation-workspace.css` da a todo campo de Pedidos um `outline`
 *     (0,2,0) que so uma regra mais pesada apaga.
 *
 * Nenhuma dessas folhas parece errada sozinha. Entao a PARTE B monta a cascata
 * — seletor, especificidade, camada, `!important`, ordem de carga e
 * `@media` — sobre a arvore que o TSX de cada tela realmente desenha, e conta
 * aneis. O motor e pequeno e se testa antes de testar as telas.
 */

const ler = (caminho) =>
  readFileSync(new URL(`../${caminho}`, import.meta.url), "utf8");

/* ==========================================================================
   O MOTOR: ler folha, casar seletor, somar a cascata
   ========================================================================== */

const semComentarios = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function fimDaString(texto, i) {
  const aspa = texto[i];
  let j = i + 1;
  while (j < texto.length && texto[j] !== aspa) j += texto[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** Indice logo depois da `}` que fecha a `{` em `i`. */
function fimDoBloco(texto, i) {
  let fundo = 0;
  for (let j = i; j < texto.length; j++) {
    const c = texto[j];
    if (c === '"' || c === "'") {
      j = fimDaString(texto, j) - 1;
    } else if (c === "{") {
      fundo++;
    } else if (c === "}" && --fundo === 0) {
      return j + 1;
    }
  }
  return texto.length;
}

/** Divide no separador que estiver no nivel zero de () [] e aspas. */
function dividirNoTopo(texto, separador) {
  const partes = [];
  let fundo = 0;
  let de = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'") {
      i = fimDaString(texto, i) - 1;
    } else if (c === "(" || c === "[") {
      fundo++;
    } else if (c === ")" || c === "]") {
      fundo--;
    } else if (c === separador && fundo === 0) {
      partes.push(texto.slice(de, i));
      de = i + 1;
    }
  }
  partes.push(texto.slice(de));
  return partes.map((p) => p.trim()).filter(Boolean);
}

function lerDeclaracoes(corpo) {
  return dividirNoTopo(corpo, ";").flatMap((linha) => {
    const doisPontos = linha.indexOf(":");
    if (doisPontos < 1) return [];
    let valor = linha.slice(doisPontos + 1).trim();
    const importante = /!\s*important$/i.test(valor);
    if (importante) valor = valor.replace(/!\s*important$/i, "").trim();
    return [
      {
        prop: linha.slice(0, doisPontos).trim().toLowerCase(),
        valor: valor.replace(/\s+/g, " "),
        importante,
      },
    ];
  });
}

/**
 * As regras de estilo de uma folha, com o contexto de cada uma: as `@media`,
 * `@supports`, `@container` e `@layer` que a envolvem. `@keyframes`,
 * `@font-face` e afins sao pulados inteiros — o que mora la nao e regra.
 */
function lerFolha(texto, nome, ordemDasCamadas) {
  const css = semComentarios(texto);
  const regras = [];
  const pilha = [];
  let de = 0;
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") {
      i = fimDaString(css, i);
    } else if (c === ";") {
      const instrucao = css.slice(de, i).trim();
      if (instrucao.startsWith("@layer")) {
        for (const camada of instrucao.slice(6).split(","))
          if (!ordemDasCamadas.includes(camada.trim()))
            ordemDasCamadas.push(camada.trim());
      }
      de = ++i;
    } else if (c === "{") {
      const preludio = css.slice(de, i).trim();
      if (preludio.startsWith("@")) {
        const regra = /^@([\w-]+)\s*([\s\S]*)$/.exec(preludio);
        if (["media", "supports", "container", "layer"].includes(regra[1])) {
          if (regra[1] === "layer" && !ordemDasCamadas.includes(regra[2]))
            ordemDasCamadas.push(regra[2]);
          pilha.push({ tipo: regra[1], condicao: regra[2] });
          de = ++i;
        } else {
          de = i = fimDoBloco(css, i);
        }
      } else {
        const fim = fimDoBloco(css, i);
        regras.push({
          folha: nome,
          texto: preludio.replace(/\s+/g, " "),
          seletores: dividirNoTopo(preludio, ",").map(lerComplexo),
          declaracoes: lerDeclaracoes(css.slice(i + 1, fim - 1)),
          contexto: [...pilha],
        });
        de = i = fim;
      }
    } else if (c === "}") {
      pilha.pop();
      de = ++i;
    } else {
      i++;
    }
  }
  return regras;
}

/* ---- seletores -------------------------------------------------------- */

/** `a > b c` -> [{comb: null, comp: a}, {comb: ">", comp: b}, {comb: " ", comp: c}] */
function lerComplexo(texto) {
  const partes = [];
  let atual = "";
  let comb = null;
  let fundo = 0;
  const fecha = () => {
    if (atual.trim()) {
      partes.push({
        comb: partes.length ? (comb ?? " ") : null,
        comp: lerComposto(atual.trim()),
      });
      comb = null;
    }
    atual = "";
  };
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"' || c === "'") {
      const fim = fimDaString(texto, i);
      atual += texto.slice(i, fim);
      i = fim - 1;
    } else if (c === "(" || c === "[") {
      fundo++;
      atual += c;
    } else if (c === ")" || c === "]") {
      fundo--;
      atual += c;
    } else if (fundo === 0 && /[\s>+~]/.test(c)) {
      fecha();
      if (c !== " " && !/\s/.test(c)) comb = c;
    } else {
      atual += c;
    }
  }
  fecha();
  return { partes, especificidade: especificidadeDoComplexo(partes) };
}

function lerComposto(texto) {
  const comp = {
    tag: null,
    classes: [],
    ids: [],
    atributos: [],
    pseudos: [],
    pseudoElemento: false,
  };
  let i = 0;
  const ident = () => {
    const m = /^-?[\w-]+/.exec(texto.slice(i));
    i += m ? m[0].length : 0;
    return m ? m[0] : "";
  };
  const ateFechar = (abre, fecha) => {
    let fundo = 0;
    const de = i;
    for (; i < texto.length; i++) {
      if (texto[i] === '"' || texto[i] === "'") i = fimDaString(texto, i) - 1;
      else if (texto[i] === abre) fundo++;
      else if (texto[i] === fecha && --fundo === 0) break;
    }
    i++;
    return texto.slice(de + 1, i - 1);
  };
  while (i < texto.length) {
    const c = texto[i];
    if (c === "*") {
      i++;
    } else if (c === ".") {
      i++;
      comp.classes.push(ident());
    } else if (c === "#") {
      i++;
      comp.ids.push(ident());
    } else if (c === "[") {
      const dentro = ateFechar("[", "]");
      const m =
        /^\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*(?:[is])?)?\s*$/.exec(
          dentro,
        );
      comp.atributos.push(
        m
          ? {
              nome: m[1],
              op: m[2] ?? null,
              valor: m[3] ?? m[4] ?? m[5] ?? null,
            }
          : { nome: dentro.trim(), op: null, valor: null },
      );
    } else if (c === ":") {
      const duplo = texto[i + 1] === ":";
      i += duplo ? 2 : 1;
      const nome = ident().toLowerCase();
      const arg = texto[i] === "(" ? ateFechar("(", ")") : null;
      if (
        duplo ||
        ["before", "after", "first-line", "first-letter"].includes(nome)
      ) {
        comp.pseudoElemento = true;
      } else {
        comp.pseudos.push({
          nome,
          arg,
          lista:
            arg !== null &&
            ["is", "where", "not", "has", "matches", "-webkit-any"].includes(
              nome,
            )
              ? dividirNoTopo(arg, ",").map(lerComplexo)
              : null,
        });
      }
    } else {
      comp.tag = ident().toLowerCase() || (i++, null);
    }
  }
  return comp;
}

const somar = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const comparar = (a, b) => {
  for (let k = 0; k < Math.max(a.length, b.length); k++) {
    if ((a[k] ?? 0) !== (b[k] ?? 0)) return (a[k] ?? 0) - (b[k] ?? 0);
  }
  return 0;
};
const maior = (lista) =>
  lista
    .map((s) => s.especificidade)
    .reduce((m, e) => (comparar(e, m) > 0 ? e : m), [0, 0, 0]);

function especificidadeDoComposto(comp) {
  let e = [
    comp.ids.length,
    comp.classes.length + comp.atributos.length,
    comp.tag ? 1 : 0,
  ];
  if (comp.pseudoElemento) e = somar(e, [0, 0, 1]);
  for (const p of comp.pseudos) {
    if (p.nome === "where") continue;
    e = somar(e, p.lista ? maior(p.lista) : [0, 1, 0]);
  }
  return e;
}

function especificidadeDoComplexo(partes) {
  return partes.reduce(
    (e, p) => somar(e, especificidadeDoComposto(p.comp)),
    [0, 0, 0],
  );
}

/* ---- a arvore modelada ------------------------------------------------ */

/**
 * `'button.bil-btn.is-primary[aria-pressed=true]!checked'` vira um elemento.
 * O que vem depois de `!` e estado (`checked`, `disabled`).
 */
function elemento(dsl) {
  const tag = /^[a-z][a-z0-9]*/.exec(dsl)?.[0] ?? "div";
  const atributos = new Map(
    [...dsl.matchAll(/\[([\w-]+)(?:=([^\]]*))?\]/g)].map((m) => [
      m[1],
      m[2] ?? "",
    ]),
  );
  const semAtributos = dsl.replace(/\[[^\]]*\]/g, "");
  return {
    tag,
    classes: new Set(
      [...semAtributos.matchAll(/\.([\w-]+)/g)].map((m) => m[1]),
    ),
    atributos,
    estado: Object.fromEntries(
      [...semAtributos.matchAll(/!([\w-]+)/g)].map((m) => [m[1], true]),
    ),
    filhos: [],
  };
}

function casaComposto(comp, cadeia, i) {
  const el = cadeia[i];
  if (comp.pseudoElemento) return false;
  if (comp.tag && comp.tag !== el.tag) return false;
  if (comp.ids.length) return false;
  for (const c of comp.classes) if (!el.classes.has(c)) return false;
  for (const a of comp.atributos) {
    if (!el.atributos.has(a.nome)) return false;
    const v = el.atributos.get(a.nome);
    if (a.op === "=" && v !== a.valor) return false;
    if (a.op === "*=" && !v.includes(a.valor)) return false;
    if (a.op === "^=" && !v.startsWith(a.valor)) return false;
    if (a.op === "~=" && !v.split(/\s+/).includes(a.valor)) return false;
  }
  for (const p of comp.pseudos) if (!casaPseudo(p, cadeia, i)) return false;
  return true;
}

function casaPseudo(p, cadeia, i) {
  const el = cadeia[i];
  const e = el.estado;
  switch (p.nome) {
    case "focus-visible":
      return Boolean(e.focado);
    case "focus":
      return Boolean(e.focado);
    case "focus-within":
      return Boolean(e.focado || e.focoDentro);
    case "checked":
    case "disabled":
    case "hover":
    case "active":
      return Boolean(e[p.nome]);
    case "enabled":
      return !e.disabled;
    case "is":
    case "where":
    case "matches":
    case "-webkit-any":
      return p.lista.some((s) => casaComplexo(s, cadeia, i));
    case "not":
      return !p.lista.some((s) => casaComplexo(s, cadeia, i));
    case "has":
      // So DESCENDENTES: o proprio elemento nao conta para o seu `:has()`.
      return el.filhos.some((ramo) => {
        const galho = [...cadeia.slice(0, i + 1), ...ramo];
        return p.lista.some((s) =>
          galho.some(
            (_, j) => j > i && casaComplexo(s, galho.slice(0, j + 1), j),
          ),
        );
      });
    default:
      // Estrutural (`:first-child`...), `:placeholder-shown`, `:empty` e o
      // resto: a arvore modelada nao os tem. Nao casar e o lado seguro — a
      // regra que depende deles nao pinta nada no modelo.
      return false;
  }
}

function casaComplexo(sel, cadeia, i) {
  const casaDaqui = (k, j) => {
    if (!casaComposto(sel.partes[k].comp, cadeia, j)) return false;
    if (k === 0) return true;
    const comb = sel.partes[k].comb;
    if (comb === ">") return j > 0 && casaDaqui(k - 1, j - 1);
    if (comb === " ") {
      for (let a = j - 1; a >= 0; a--) if (casaDaqui(k - 1, a)) return true;
      return false;
    }
    return false; // `+` e `~`: a arvore modelada nao tem irmaos
  };
  return casaDaqui(sel.partes.length - 1, i);
}

/* ---- @media ----------------------------------------------------------- */

const AMBIENTES = {
  balcao: { largura: 1280, altura: 800, hover: true, ponteiro: "fine" },
  celular: { largura: 390, altura: 844, hover: false, ponteiro: "coarse" },
};

/*
 * CORES FORCADAS (Alto Contraste do Windows). O navegador ZERA `box-shadow` —
 * o anel do sistema inteiro some — e troca toda cor por cor do sistema. O que
 * sobra de foco e `outline`. E um ambiente a parte porque a regra dele e outra:
 * o anel desta casa nao existe la, e cada controle precisa de um contorno.
 */
const CORES_FORCADAS = {
  largura: 1280,
  altura: 800,
  hover: true,
  ponteiro: "fine",
  coresForcadas: true,
};

const emPx = (v) => {
  const m = /^([\d.]+)(px|rem|em)?$/.exec(v.trim());
  return m ? Number(m[1]) * (m[2] === "rem" || m[2] === "em" ? 16 : 1) : NaN;
};

function valeMedia(condicao, amb) {
  return dividirNoTopo(condicao, ",").some((alternativa) => {
    let texto = alternativa.trim().replace(/^only\s+/, "");
    const negada = /^not\s+/.test(texto);
    texto = texto.replace(/^not\s+/, "");
    const ok = texto.split(/\s+and\s+/).every((termo) => {
      const t = termo.trim();
      if (t === "screen" || t === "all") return true;
      if (t === "print") return false;
      const m = /^\(\s*([\w-]+)\s*(?::\s*([^)]+))?\)$/.exec(t);
      if (!m) return false; // sintaxe de faixa e o que mais vier: fora do modelo
      const [, f, v = ""] = m;
      switch (f) {
        case "min-width":
          return amb.largura >= emPx(v);
        case "max-width":
          return amb.largura <= emPx(v);
        case "min-height":
          return amb.altura >= emPx(v);
        case "max-height":
          return amb.altura <= emPx(v);
        case "hover":
          return (v.trim() === "hover") === amb.hover;
        case "pointer":
          return v.trim() === amb.ponteiro;
        case "forced-colors":
          return (v.trim() === "active") === Boolean(amb.coresForcadas);
        default:
          return false; // movimento reduzido, escuro: nao nesta medida
      }
    });
    return negada ? !ok : ok;
  });
}

const valeContexto = (contexto, amb) =>
  contexto.every((c) =>
    c.tipo === "media"
      ? valeMedia(c.condicao, amb)
      : c.tipo === "container"
        ? false
        : true,
  );

/* ---- a cascata -------------------------------------------------------- */

const ESTILOS_DA_BORDA =
  /^(none|hidden|dotted|dashed|solid|double|groove|ridge|inset|outset|auto)$/;
const LARGURA = /^(\d*\.?\d+(px|rem|em)?|thin|medium|thick)$/;

/** Os longos que interessam a um anel, a partir de qualquer abreviado. */
function expandir(prop, valor) {
  if (prop === "outline" || prop === "border") {
    const partes = dividirNoTopo(valor, " ");
    const estilo = partes.find((p) => ESTILOS_DA_BORDA.test(p)) ?? "none";
    const largura =
      partes.find((p) => LARGURA.test(p)) ??
      (valor.trim() === "0" ? "0" : "medium");
    const cor =
      partes.filter((p) => p !== estilo && p !== largura).join(" ") ||
      "currentcolor";
    return [
      [`${prop}-style`, estilo],
      [`${prop}-width`, largura],
      [`${prop}-color`, cor],
    ];
  }
  if (
    [
      "outline-style",
      "outline-width",
      "outline-color",
      "outline-offset",
      "border-color",
      "border-style",
      "border-width",
      "box-shadow",
      "background-color",
    ].includes(prop)
  ) {
    return [[prop, valor]];
  }
  if (prop === "background") return [["background-color", valor]];
  return [];
}

function montarCascata(folhas) {
  const camadas = [];
  const regras = folhas.flatMap((f) => lerFolha(ler(f), f, camadas));
  return { regras, camadas };
}

/**
 * O valor que vence para cada propriedade no ultimo elemento da cadeia. A
 * chave de desempate e a da especificacao: `!important` (e, entre os
 * importantes, a camada mais CEDO vence), camada (sem camada vence todas),
 * especificidade, ordem de carga.
 */
function estiloEfetivo({ regras, camadas }, cadeia, amb) {
  const i = cadeia.length - 1;
  const vence = new Map();
  regras.forEach((regra, ordem) => {
    if (!valeContexto(regra.contexto, amb)) return;
    const casados = regra.seletores.filter((s) => casaComplexo(s, cadeia, i));
    if (!casados.length) return;
    const espec = maior(casados);
    const camada = regra.contexto.filter((c) => c.tipo === "layer").at(-1);
    const posicao = camada ? camadas.indexOf(camada.condicao) : camadas.length;
    for (const d of regra.declaracoes) {
      for (const [prop, valor] of expandir(d.prop, d.valor)) {
        const chave = [
          d.importante ? 1 : 0,
          d.importante ? camadas.length - posicao : posicao,
          ...espec,
          ordem,
        ];
        const atual = vence.get(prop);
        if (!atual || comparar(chave, atual.chave) >= 0)
          vence.set(prop, {
            valor,
            chave,
            de: `${regra.folha}: ${regra.texto}`,
          });
      }
    }
  });
  const valor = (prop, inicial) => vence.get(prop)?.valor ?? inicial;
  return { valor, de: (prop) => vence.get(prop)?.de ?? "(inicial)" };
}

/* ---- contar aneis ----------------------------------------------------- */

const ANEL_DO_SISTEMA = /var\(--(ros-focus-ring|ros-focus-ring-inverse|ring)\)/;
const VERMELHO_DA_CASA =
  /var\(--(ros-brand(-action|-strong)?|ros-focus-color|ros-highlight|accent|op-accent)\b/;

/** Linha de sombra = anel desenhado a mao: sem deslocamento, sem desfoque, com espalhamento. */
const linhasDeSombra = (sombra) =>
  sombra === "none"
    ? []
    : dividirNoTopo(sombra, ",").filter(
        (s) =>
          !ANEL_DO_SISTEMA.test(s) &&
          /^(inset\s+)?0(px)?\s+0(px)?\s+0(px)?\s+(?!0(px|rem)?(\s|$))\d*\.?\d+/.test(
            s,
          ),
      );

function lerAnel(estilo, amb = AMBIENTES.balcao) {
  // Em cores forcadas o navegador pinta `box-shadow: none`, venha de onde vier.
  const sombra = amb.coresForcadas
    ? "none"
    : estilo.valor("box-shadow", "none");
  const contorno =
    !/^(none|hidden)$/.test(estilo.valor("outline-style", "none")) &&
    !/^0(px|rem)?$/.test(estilo.valor("outline-width", "medium"));
  const noSistema = ANEL_DO_SISTEMA.test(sombra);
  const folga = emPx(estilo.valor("outline-offset", "0"));
  const corDaBorda = estilo.valor("border-color", "currentcolor");
  const bordaVermelha =
    VERMELHO_DA_CASA.test(corDaBorda) &&
    !/^(none|hidden)$/.test(estilo.valor("border-style", "none")) &&
    !/^0(px|rem)?$/.test(estilo.valor("border-width", "medium")) &&
    // borda na cor do proprio fundo (um botao cheio) e a aresta do botao, nao um anel
    !estilo.valor("background-color", "").includes(corDaBorda);
  return {
    // `outline` e anel do sistema no MESMO elemento, com a folga do painel
    // (3 px), desenham a mesma faixa: contam como um anel so.
    aneis:
      contorno && noSistema && folga > 3 ? 2 : contorno || noSistema ? 1 : 0,
    extras: [
      ...linhasDeSombra(sombra).map((l) => `linha de sombra \`${l}\``),
      ...(bordaVermelha
        ? [`borda \`${corDaBorda}\` (${estilo.de("border-color")})`]
        : []),
    ],
    sombra,
    contorno: contorno
      ? `${estilo.valor("outline-width")} ${estilo.valor("outline-style")} ${estilo.valor("outline-color")}`
      : "none",
  };
}

/* ==========================================================================
   O MOTOR SE PROVA ANTES DE PROVAR AS TELAS
   ========================================================================== */

test("o motor da cascata calcula especificidade como o navegador", () => {
  const e = (sel) => lerComplexo(sel).especificidade;
  assert.deepEqual(
    e(".commerce-v2 :where(.orders-toolbar) select:focus-visible"),
    [0, 2, 1],
  );
  assert.deepEqual(
    e(
      '.orders-center .orders-origin-option[data-origin="ifood"][aria-pressed="true"]',
    ),
    [0, 4, 0],
  );
  assert.deepEqual(
    e(".ros-operations-shell :where(button, a, [tabindex]):focus-visible"),
    [0, 2, 0],
  );
  assert.deepEqual(e("button:focus-visible"), [0, 1, 1]);
  assert.deepEqual(e(".a:is(.b, #c) > .d::after"), [1, 2, 1]);
  assert.deepEqual(
    e(".commerce-v2 .orders-autoprint:has(input:checked)"),
    [0, 3, 1],
  );
  assert.deepEqual(e("button:not(:disabled)"), [0, 1, 1]);
});

test("o motor da cascata casa seletor, pesa importante e camada, e le @media", () => {
  const cadeia = [
    elemento("div.raiz"),
    elemento("label.pilula"),
    {
      ...elemento("input[type=checkbox]!checked"),
      estado: { checked: true, focado: true },
    },
  ];
  cadeia[1].estado.focoDentro = true;
  cadeia[1].filhos = [[cadeia[2]]];
  const casa = (sel, i = cadeia.length - 1) =>
    casaComplexo(lerComplexo(sel), cadeia, i);
  assert.equal(casa(".raiz input:focus-visible"), true);
  assert.equal(casa(".raiz > input"), false, "`>` exige o pai imediato");
  assert.equal(casa(".pilula:focus-within", 1), true);
  assert.equal(casa(".pilula:has(input:checked)", 1), true);
  assert.equal(casa("input:not(:disabled)"), true);
  assert.equal(
    casa(".pilula::after", 1),
    false,
    "pseudo-elemento nao e o elemento",
  );
  assert.equal(casa(".raiz :where(label) input:hover"), false);

  const folha = (css) => {
    const camadas = [];
    return { regras: lerFolha(css, "x", camadas), camadas };
  };
  const sombra = (css) =>
    estiloEfetivo(folha(css), cadeia, AMBIENTES.balcao).valor(
      "box-shadow",
      "none",
    );
  assert.equal(
    sombra(".raiz input { box-shadow: a } input { box-shadow: b }"),
    "a",
    "especificidade vence a ordem",
  );
  assert.equal(
    sombra("input { box-shadow: a !important } .raiz input { box-shadow: b }"),
    "a",
    "importante vence especificidade",
  );
  assert.equal(
    sombra(
      "@layer l { .raiz .pilula input { box-shadow: a } } input { box-shadow: b }",
    ),
    "b",
    "sem camada vence camada",
  );
  assert.equal(
    sombra(
      "input { box-shadow: a } @media (max-width: 40rem) { input { box-shadow: b } }",
    ),
    "a",
  );
  assert.equal(
    estiloEfetivo(
      folha(
        "input { box-shadow: a } @media (max-width: 40rem) { input { box-shadow: b } }",
      ),
      cadeia,
      AMBIENTES.celular,
    ).valor("box-shadow", "none"),
    "b",
  );
  assert.equal(
    sombra("@keyframes k { from { box-shadow: z } } input { box-shadow: a }"),
    "a",
    "quadro-chave nao e regra",
  );
  const contorno = (css, amb) =>
    estiloEfetivo(folha(css), cadeia, amb).valor("outline-style", "none");
  const forcada =
    "input { outline: none } @media (forced-colors: active) { input { outline: 2px solid Highlight } }";
  assert.equal(contorno(forcada, AMBIENTES.balcao), "none");
  assert.equal(
    contorno(forcada, CORES_FORCADAS),
    "solid",
    "@media (forced-colors: active) vale so no ambiente de cores forcadas",
  );
});

test("o contador de aneis sabe o que e um anel", () => {
  const estilo = (props) => ({
    valor: (p, inicial) => props[p] ?? inicial,
    de: () => "teste",
  });
  assert.equal(
    lerAnel(estilo({ "box-shadow": "var(--ros-focus-ring)" })).aneis,
    1,
  );
  assert.equal(
    lerAnel(
      estilo({
        "box-shadow": "var(--ros-focus-ring)",
        "outline-style": "solid",
        "outline-width": "2px",
        "outline-offset": "3px",
      }),
    ).aneis,
    1,
    "contorno e anel do sistema na mesma faixa sao um anel",
  );
  assert.equal(
    lerAnel(estilo({ "box-shadow": "var(--ros-shadow-md)" })).aneis,
    0,
    "elevacao nao e anel",
  );
  assert.deepEqual(
    lerAnel(estilo({ "box-shadow": "0 0 0 0.2rem var(--ros-highlight)" }))
      .extras.length,
    1,
    "halo caseiro e linha",
  );
  assert.equal(
    lerAnel(estilo({ "box-shadow": "inset 3px 0 0 var(--ros-danger)" })).extras
      .length,
    0,
    "coluna de estado nao e anel",
  );
  assert.equal(
    lerAnel(
      estilo({
        "border-color": "var(--ros-brand)",
        "border-style": "solid",
        "border-width": "1px",
      }),
    ).extras.length,
    1,
    "borda na marca e o segundo anel",
  );
  assert.equal(
    lerAnel(
      estilo({
        "border-color": "var(--ros-brand-strong)",
        "border-style": "solid",
        "border-width": "1px",
        "background-color": "var(--ros-brand-strong)",
      }),
    ).extras.length,
    0,
    "borda da cor do proprio fundo e a aresta de um botao cheio",
  );
  assert.equal(
    lerAnel(estilo({ "box-shadow": "var(--ros-focus-ring)" }), CORES_FORCADAS)
      .aneis,
    0,
    "em cores forcadas o navegador zera o box-shadow: o anel do sistema some",
  );
  assert.equal(
    lerAnel(
      estilo({ "outline-style": "solid", "outline-width": "2px" }),
      CORES_FORCADAS,
    ).aneis,
    1,
    "o contorno sobrevive as cores forcadas",
  );
});

/* ==========================================================================
   PARTE A — CADA FOLHA, TEXTO DAS REGRAS
   ========================================================================== */

/*
 * `orders-workbench.css` nao esta aqui porque nao tem regra de foco nenhuma
 * (so geometria); ela entra na PARTE B, na ordem de carga de Pedidos. O piso
 * de cada folha e o numero de regras de foco que ela tem hoje: menos que isso
 * e o leitor que parou de achar, e um contrato que nao acha nada passa verde
 * sem olhar nada.
 */
const FOLHAS = [
  { tela: "Conta", arquivo: "components/billing/billing-v2.css", piso: 11 },
  {
    tela: "Pedidos e Conta",
    arquivo: "features/commerce/commerce-v2.css",
    piso: 6,
  },
  { tela: "Pedidos", arquivo: "components/orders/orders-v3.css", piso: 10 },
  { tela: "Pedidos", arquivo: "ui/operation-workspace.css", piso: 1 },
  { tela: "Vender", arquivo: "components/sell/sell.css", piso: 3 },
];

function regrasDeFoco(texto) {
  const camadas = [];
  return lerFolha(texto, "", camadas)
    .filter((r) => /:focus-(visible|within)/.test(r.texto))
    .map((r) => ({
      seletor: r.texto,
      partes: dividirNoTopo(r.texto, ","),
      corpo: r.declaracoes.map((d) => `${d.prop}: ${d.valor}`).join("; "),
      declaracoes: r.declaracoes,
      // Dentro de `@media (forced-colors: active)` o anel de sombra nao existe
      // (o navegador zera `box-shadow`): la, marcar o foco e dar um contorno.
      forcada: r.contexto.some(
        (c) => c.tipo === "media" && /forced-colors:\s*active/.test(c.condicao),
      ),
    }));
}

/** Mesma ideia do irmao: a pseudo-classe no ULTIMO composto, sem combinador depois. */
function marcaOProprioFoco(parte) {
  const partes = lerComplexo(parte).partes;
  return partes
    .at(-1)
    .comp.pseudos.some(
      (p) => p.nome === "focus-visible" || p.nome === "focus-within",
    );
}

const valorDe = (regra, prop) =>
  regra.declaracoes.findLast((d) => d.prop === prop)?.valor;
const desenhaOAnel = (regra) =>
  (regra.forcada &&
    /^\d+px solid (Highlight|CanvasText)$/.test(
      valorDe(regra, "outline") ?? "",
    )) ||
  ANEL_DO_SISTEMA.test(valorDe(regra, "box-shadow") ?? "") ||
  /^\d+px solid var\(--ros-focus-color\)$/.test(
    valorDe(regra, "outline") ?? "",
  );
const apagaOAnel = (regra) =>
  valorDe(regra, "box-shadow") === "none" &&
  /^(none|0)$/.test(valorDe(regra, "outline") ?? "");

/** As classes que um `:focus-within` acende: `.x:focus-within` ou `:where(.x, .y):focus-within`. */
function pilulasDe(parte) {
  const ultimo = lerComplexo(parte).partes.at(-1).comp;
  if (!ultimo.pseudos.some((p) => p.nome === "focus-within")) return [];
  const daLista = ultimo.pseudos
    .filter((p) => p.nome === "where" || p.nome === "is")
    .flatMap((p) => p.lista.flatMap((s) => [...s.partes.at(-1).comp.classes]));
  return [...ultimo.classes, ...daLista];
}

for (const { tela, arquivo, piso } of FOLHAS) {
  const texto = ler(arquivo);
  const regras = regrasDeFoco(texto);
  const marcam = regras.filter((r) => r.partes.some(marcaOProprioFoco));

  test(`${arquivo} (${tela}): tem regras de foco de sobra para o contrato valer`, () => {
    assert.ok(
      regras.length >= piso,
      `esperava ao menos ${piso} regras de foco, achei ${regras.length}`,
    );
  });

  test(`${arquivo} (${tela}): nenhuma regra de foco pinta o vermelho da casa na borda`, () => {
    /* `--ros-brand`, `--ros-brand-action` e `--ros-focus-color` sao o MESMO
       #c63817 (tokens.css e design-100.css). Borda nessa cor mais o anel sao
       os dois aneis da foto do dono. */
    const culpadas = regras
      .filter((r) =>
        r.declaracoes.some(
          (d) => /^border/.test(d.prop) && VERMELHO_DA_CASA.test(d.valor),
        ),
      )
      .map((r) => r.seletor);
    assert.deepEqual(
      culpadas,
      [],
      `foco na borda e o segundo anel:\n${culpadas.join("\n")}`,
    );
  });

  test(`${arquivo} (${tela}): a unica sombra de uma regra de foco e o anel do sistema`, () => {
    /* A familia destas telas e `box-shadow: var(--ros-focus-ring)`. Um halo a
       mao (`0 0 0 0.2rem var(--ros-highlight)`, vermelho a 14 %) e outro anel,
       e nem chega a contraste de anel. Elevacao (`--ros-shadow-*`) pode vir
       junto; `none` e o campo de dentro apagando o seu. */
    const culpadas = regras
      .filter((r) => {
        const sombra = valorDe(r, "box-shadow");
        if (sombra === undefined || sombra === "none") return false;
        return dividirNoTopo(sombra, ",").some(
          (s) => !/^var\(--ros-(focus-ring|shadow-[a-z]+)\)$/.test(s),
        );
      })
      .map((r) => `${r.seletor} { box-shadow: ${valorDe(r, "box-shadow")} }`);
    assert.deepEqual(
      culpadas,
      [],
      `anel desenhado a mao:\n${culpadas.join("\n")}`,
    );
  });

  test(`${arquivo} (${tela}): toda regra que marca o proprio foco desenha o anel, ou apaga o do campo de dentro de uma pilula`, () => {
    const pilulasComAnel = new Set(
      regras.filter(desenhaOAnel).flatMap((r) => r.partes.flatMap(pilulasDe)),
    );
    const mudas = marcam
      .filter((r) => {
        if (desenhaOAnel(r)) return false;
        if (!apagaOAnel(r)) return true;
        // Quem apaga precisa ser o campo de DENTRO de uma pilula que acende.
        return !r.partes.every((parte) => {
          const cadeia = lerComplexo(parte).partes;
          const campo = cadeia.at(-1).comp;
          if (!["input", "select", "textarea"].includes(campo.tag))
            return false;
          return cadeia
            .slice(0, -1)
            .some(({ comp }) =>
              [
                ...comp.classes,
                ...comp.pseudos
                  .filter((p) => p.lista)
                  .flatMap((p) =>
                    p.lista.flatMap((s) => [...s.partes.at(-1).comp.classes]),
                  ),
              ].some((c) => pilulasComAnel.has(c)),
            );
        });
      })
      .map((r) => `${r.seletor} { ${r.corpo} }`);
    assert.deepEqual(
      mudas,
      [],
      `regra de foco que nao desenha o anel da casa (ou apaga sem pilula que acenda):\n${mudas.join("\n")}`,
    );
  });

  test(`${arquivo} (${tela}): o par CRUZADO nao volta — pilula que acende apaga o anel do proprio campo`, () => {
    /* O par que o irmao documenta: `design-system.css` da anel a todo campo
       focado, e em Pedidos `operation-workspace.css` da tambem um `outline`.
       A pilula que acende no `:focus-within` e dona de apagar OS DOIS no
       campo de dentro: `box-shadow: none` E `outline: none`. */
    const pilulas = [
      ...new Set(
        regras.filter(desenhaOAnel).flatMap((r) => r.partes.flatMap(pilulasDe)),
      ),
    ];
    const semApagador = pilulas.filter((pilula) => {
      return !regras.some(
        (r) =>
          apagaOAnel(r) &&
          r.partes.some(
            (parte) =>
              parte.includes(`.${pilula}`) &&
              /\b(input|select|textarea)\b[^,]*:focus-visible$/.test(parte),
          ),
      );
    });
    assert.deepEqual(
      semApagador,
      [],
      `pilula que acende sem apagar o anel do campo de dentro — dois aneis:\n${semApagador.join("\n")}`,
    );
  });
}

test("o proprio contrato sabe separar marcar de revelar, e acha as pilulas de uma lista", () => {
  assert.equal(marcaOProprioFoco(".bil-search:focus-within"), true);
  assert.equal(
    marcaOProprioFoco(".commerce-v2 :where(.a, .b):focus-visible"),
    true,
  );
  assert.equal(marcaOProprioFoco(".x:focus-visible .tip"), false);
  assert.equal(marcaOProprioFoco(".x:has(input:checked):focus-within"), true);
  assert.deepEqual(
    pilulasDe(
      ".commerce-v2 :where(.orders-toolbar) :where(select, .orders-search, .orders-late-toggle):focus-within",
    ),
    ["orders-search", "orders-late-toggle"],
  );
  assert.deepEqual(
    pilulasDe(".commerce-v2 .orders-autoprint:has(input:checked):focus-within"),
    ["orders-autoprint"],
  );
});

/* ==========================================================================
   PARTE B — A CASCATA INTEIRA, SOBRE A ARVORE QUE O TSX DESENHA
   ========================================================================== */

/* A ordem de carga: o que `main.tsx` importa, na ordem dele; depois o que
   vem com o painel (`AppShell.tsx`); depois a tela preguicosa, na ordem dos
   imports dela. Folhas de outros componentes das telas sao escopadas a eles
   e nao tocam estes controles. */
const PRINCIPAL = [
  "design-system/v2/tokens.css",
  "design-system/v2/foundations.css",
  "design-system/v2/theme-transition.css",
  "styles.css",
  "theme-ember.css",
  "theme-command.css",
  "design-system.css",
  "ui/components.css",
  "design-system/v2/design-100.css",
  "features/shell/operations-shell-v2.css",
];

const TELAS = {
  Conta: {
    folhas: [
      "features/commerce/commerce-v2.css",
      "components/billing/billing-v2.css",
    ],
    importa: [
      "components/billing/BillingCenter.tsx",
      /import "\.\.\/\.\.\/features\/commerce\/commerce-v2\.css";\s*[\s\S]*import "\.\/billing-v2\.css";/,
    ],
    raiz: ["section.commerce-v2.commerce-v2--billing.billing-center"],
  },
  Pedidos: {
    folhas: [
      "features/commerce/commerce-v2.css",
      "components/orders/orders-v3.css",
      "ui/operation-workspace.css",
      "components/orders/orders-workbench.css",
    ],
    importa: [
      "components/orders/OrdersCenter.tsx",
      /import "\.\.\/\.\.\/features\/commerce\/commerce-v2\.css";[\s\S]*import "\.\/orders-v3\.css";\s*import "\.\.\/\.\.\/ui\/operation-workspace\.css";\s*import "\.\/orders-workbench\.css";/,
    ],
    raiz: [
      "section.commerce-v2.commerce-v2--orders.orders-center.operation-workspace.orders-workbench",
    ],
  },
  Vender: {
    folhas: ["components/sell/sell.css"],
    importa: ["components/sell/SellCenter.tsx", /import "\.\/sell\.css";/],
    raiz: ["div.sell-page.ros-cascade"],
  },
};

const PAINEL = [
  "html",
  "body",
  "div.app-shell.app-shell-refined.ros-operations-shell.ros-nav-v3[data-ui-version=2][data-density=comfortable]",
  "main.app-main",
  "div.app-content",
  "div.app-section-swap",
];

/**
 * Cada controle: o caminho do TSX ate ele (`>` entre pai e filho; os
 * intermediarios que nenhuma regra destas folhas nomeia ficam de fora), a
 * pilula que o envolve quando ha uma, e a prova, no TSX, de que a arvore e
 * aquela — se o markup mudar, o modelo para de valer e o teste diz.
 */
const CONTROLES = [
  // ---------------------------------------------------------------- Conta
  {
    tela: "Conta",
    nome: "busca do livro",
    caminho: ["label.bil-search", "input"],
    pilula: 0,
    prova: [
      "components/billing/BillingHero.tsx",
      /<label className="bil-search">\s*<Search[^>]*\/>\s*<input/,
    ],
  },
  {
    tela: "Conta",
    nome: "chip de estado",
    caminho: [
      "div.bil-filters",
      "div.bil-chip-group",
      "button.bil-chip[data-tone=open][aria-pressed=true]",
    ],
    prova: ["components/billing/BillingHero.tsx", /className="bil-chip"/],
  },
  {
    tela: "Conta",
    nome: "tiquete selecionado",
    caminho: [
      "ul.bil-rows",
      "li.bil-row[data-reason=open][data-selected=true]",
      "button.bil-row-btn.press-ember[aria-pressed=true]",
    ],
    prova: [
      "components/billing/BillCard.tsx",
      /data-selected=\{selected \? "true" : undefined\}[\s\S]*className="bil-row-btn press-ember"/,
    ],
  },
  {
    tela: "Conta",
    nome: "Receber (primario do recibo)",
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "footer.bil-rc-foot",
      "div.bil-rc-actions",
      "button.bil-btn.is-primary.bil-primary",
    ],
    prova: [
      "components/billing/BillDetailPanel.tsx",
      /<div className="bil-rc-actions">[\s\S]*className="bil-btn is-primary bil-primary"/,
    ],
  },
  {
    tela: "Conta",
    nome: "pilula do rodape",
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "footer.bil-rc-foot",
      "div.bil-rc-actions",
      "button.bil-btn",
    ],
    prova: [
      "components/billing/BillDetailPanel.tsx",
      /<div className="bil-rc-actions">[\s\S]*className="bil-btn"/,
    ],
  },
  ...[
    ["metodo", ["div.payment-form-fields", "label", "select"]],
    ["valor", ["div.payment-form-fields", "label", "input"]],
    ["observacao", ["label", "textarea"]],
  ].map(([nome, resto]) => ({
    tela: "Conta",
    nome: `campo de receber (${nome})`,
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "div.bil-sheet[tabindex=-1]",
      "div.bil-sheet-body",
      "div.register-payment-form",
      ...resto,
    ],
    prova: [
      "components/billing/RegisterPaymentForm.tsx",
      /<div className="register-payment-form">[\s\S]*<div className="payment-form-fields">\s*<label>[\s\S]*<select[\s\S]*<input[\s\S]*<textarea/,
    ],
  })),
  ...[
    ["Registrar pagamento", "button.is-primary"],
    ["Usar restante", "button"],
  ].map(([nome, botao]) => ({
    tela: "Conta",
    nome: `folha de receber: ${nome}`,
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "div.bil-sheet[tabindex=-1]",
      "div.bil-sheet-body",
      "div.register-payment-form",
      "div.payment-form-actions",
      botao,
    ],
    prova: [
      "components/billing/RegisterPaymentForm.tsx",
      /<div className="payment-form-actions">\s*<button[\s\S]*className="is-primary"/,
    ],
  })),
  {
    tela: "Conta",
    nome: "motivo da confirmacao",
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "div.bil-sheet[tabindex=-1]",
      "div.bil-sheet-body",
      "div.billing-confirmation.bil-confirm[data-tone=danger]",
      "label.bil-confirm-reason",
      "input",
    ],
    prova: [
      "components/billing/BillDetailPanel.tsx",
      /className="billing-confirmation bil-confirm"[\s\S]*<label className="bil-confirm-reason">\s*<span>[\s\S]*?<\/span>\s*<input/,
    ],
  },
  {
    tela: "Conta",
    nome: "Confirmar (fechar conta)",
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "div.bil-sheet[tabindex=-1]",
      "div.bil-sheet-body",
      "div.billing-confirmation.bil-confirm",
      "div",
      "button.bil-btn.is-primary",
    ],
    prova: [
      "components/billing/BillDetailPanel.tsx",
      /className="billing-confirmation bil-confirm"[\s\S]*: "bil-btn is-primary"/,
    ],
  },
  {
    tela: "Conta",
    nome: "select de mesa e ordem",
    caminho: ["div.bil-book-head", "div.bil-tools", "select.bil-select"],
    prova: [
      "components/billing/BillingHero.tsx",
      /<div className="bil-tools" id=\{toolsId\}>[\s\S]*<select\s+className="bil-select"/,
    ],
  },
  {
    tela: "Conta",
    nome: "gatilho da linha do tempo",
    caminho: [
      "aside.bil-detail.bil-rc[data-reason=open]",
      "div.bil-sheet[tabindex=-1]",
      "div.bil-sheet-body",
      "details.bil-timeline[open]",
      "summary",
    ],
    prova: [
      "components/billing/BillTimeline.tsx",
      /<details className="bil-timeline">\s*<summary>/,
    ],
  },

  // -------------------------------------------------------------- Pedidos
  {
    tela: "Pedidos",
    nome: "busca da barra",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "label.orders-search",
      "input",
    ],
    pilula: 2,
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /<label className="orders-search">\s*<Search[^>]*\/>\s*<input/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "select dos filtros",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-filters",
      "div.orders-filters-popover",
      "select",
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /<div className="orders-filters-popover" id=\{filtersId\}>\s*<select/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "chave So atrasados",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-filters",
      "div.orders-filters-popover",
      "label.orders-late-toggle",
      "input[type=checkbox]",
    ],
    pilula: 4,
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /<label className="orders-late-toggle">\s*<input\s+type="checkbox"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "origem Todos",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-origin-seg",
      "button.orders-origin-option[aria-pressed=true]",
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /className="orders-origin-option"\s*data-origin=\{origin\.tone\}\s*aria-pressed=/,
    ],
  },
  ...["ifood", "link", "house"].map((canal) => ({
    tela: "Pedidos",
    nome: `origem ${canal} em vigor`,
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-origin-seg",
      `button.orders-origin-option[data-origin=${canal}][aria-pressed=true]`,
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /className="orders-origin-option"\s*data-origin=\{origin\.tone\}/,
    ],
  })),
  {
    tela: "Pedidos",
    nome: "botao Filtros",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-filters",
      "button.orders-filters-button",
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /className="orders-filters-button"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "botao da busca (faixa unica)",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "button.orders-search-toggle",
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /className="orders-search-toggle"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "Novo pedido",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-toolbar-actions",
      "button.orders-new-delivery",
    ],
    prova: [
      "components/orders/OrdersCenter.tsx",
      /<button\s+className="orders-new-delivery"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "Retomar rascunho em espera",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-toolbar-actions",
      "button.orders-new-delivery.orders-resume-held",
    ],
    prova: [
      "components/orders/OrdersCenter.tsx",
      /<button\s+className="orders-new-delivery orders-resume-held"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "aba da fila",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-tabs",
      "button.orders-tab[aria-pressed=true]",
    ],
    prova: [
      "components/orders/OrdersToolbar.tsx",
      /className="orders-tab"\s*aria-pressed=/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "pilula da loja",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-toolbar-actions",
      "details.orders-store[open]",
      "summary",
    ],
    prova: [
      "features/commerce/StoreStatusPill.tsx",
      /<OrdersDisclosure\s+className="orders-store"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "gatilho das ferramentas",
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-toolbar-tools",
      "details.orders-tools[open]",
      "summary",
    ],
    prova: [
      "components/orders/OrdersDisclosure.tsx",
      /<details[\s\S]*className=\{className\}[\s\S]*<summary/,
    ],
  },
  ...[
    ["desligada", "input[type=checkbox]"],
    ["ligada", "input[type=checkbox]!checked"],
  ].map(([nome, caixa]) => ({
    tela: "Pedidos",
    nome: `impressao automatica ${nome}`,
    caminho: [
      "header.orders-center-header",
      "div.orders-toolbar",
      "div.orders-toolbar-tools",
      "details.orders-tools[open]",
      "div.orders-tools-popover",
      "label.orders-autoprint",
      caixa,
    ],
    pilula: 5,
    prova: [
      "components/orders/OrdersCenter.tsx",
      /<label\s+className="orders-autoprint"[\s\S]*?>\s*<input\s+type="checkbox"/,
    ],
  })),
  ...[
    ["fechada", "false", "new"],
    ["aberta", "true", "prep"],
  ].map(([nome, sel, estado]) => ({
    tela: "Pedidos",
    nome: `linha ${nome}`,
    caminho: [
      "div.orders-list",
      "section.orders-group",
      "div.orders-group-rows",
      `button.order-card.order-row${sel === "true" ? ".is-selected" : ""}[data-state=${estado}][data-selected=${sel}]`,
    ],
    prova: [
      "components/orders/OrderCard.tsx",
      /<button[\s\S]*"order-card",\s*"order-row",\s*selected \? "is-selected" : ""[\s\S]*data-selected=\{selected\}/,
    ],
  })),
  {
    tela: "Pedidos",
    nome: "gatilho da historia do pedido",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "section.order-action",
      "div.order-detail-body",
      "details.order-timeline[open]",
      "summary",
    ],
    provas: [
      [
        "components/orders/OrderDetailPanel.tsx",
        /<div className="order-detail-body"[\s\S]*<OrderTimeline order=\{order\} \/>\s*<\/div>/,
      ],
      [
        "components/orders/OrderTimeline.tsx",
        /<details className="order-timeline">\s*<summary>/,
      ],
    ],
  },
  {
    tela: "Pedidos",
    nome: "gatilho dos eventos da entrega",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "section.order-action",
      "div.order-detail-body",
      "section.channel-live-strip",
      "details.channel-events",
      "summary",
    ],
    prova: [
      "components/orders/OrderDetailPanel.tsx",
      /<details className="channel-events">\s*<summary>/,
    ],
  },
  // Os controles que o passe de acabamento (11/11/2026) trouxe para a folha:
  // o fechar no canto da acao, o "+N itens" da comanda e os links do pe.
  {
    tela: "Pedidos",
    nome: "fechar o pedido",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "section.order-action",
      "button.order-detail-close",
    ],
    prova: [
      "components/orders/OrderDetailPanel.tsx",
      /<button\s+type="button"\s+className="order-detail-close"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "mais itens da comanda",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "article.order-comanda",
      "div.order-paper",
      "section.order-detail-section.order-items-card",
      "button.order-items-toggle",
    ],
    prova: [
      "components/orders/OrderDetailPanel.tsx",
      /<button\s+type="button"\s+className="order-items-toggle"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "atalho do pe da acao",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "section.order-action",
      "div.order-action-foot",
      "nav.order-detail-links",
      "button",
    ],
    prova: [
      "components/orders/OrderDetailPanel.tsx",
      /<div className="order-action-foot">\s*\{hasLinks && \(\s*<nav\s+className="order-detail-links"/,
    ],
  },
  {
    tela: "Pedidos",
    nome: "comando quieto do pe da acao",
    caminho: [
      "aside.order-detail-panel",
      "div.order-sheet",
      "section.order-action",
      "div.order-action-foot",
      "footer.order-detail-actions",
      "button.is-danger",
    ],
    prova: [
      "components/orders/OrderDetailPanel.tsx",
      /<footer className="order-detail-actions">[\s\S]*?className="is-danger"/,
    ],
  },

  // --------------------------------------------------------------- Vender
  {
    tela: "Vender",
    nome: "busca do catalogo",
    caminho: [
      "div.sell-catalog",
      "div.sell-toolbar",
      "label.sell-search",
      "input[type=search]",
    ],
    pilula: 2,
    prova: [
      "components/sell/SellCenter.tsx",
      /<div className="sell-toolbar">\s*<label className="sell-search">\s*<Search[^>]*\/>\s*<input/,
    ],
  },
  {
    tela: "Vender",
    nome: "chip de categoria",
    caminho: [
      "div.sell-catalog",
      "div.sell-categories",
      "button.sell-chip[aria-pressed=true]",
    ],
    prova: [
      "components/sell/SellCenter.tsx",
      /className="sell-categories"[\s\S]*className="sell-chip"/,
    ],
  },
  {
    tela: "Vender",
    nome: "ladrilho do produto",
    caminho: ["div.sell-catalog", "ul.sell-grid", "li", "button.sell-product"],
    prova: ["components/sell/SellCenter.tsx", /className=\{`sell-product\$\{/],
  },
  {
    tela: "Vender",
    nome: "nome do cliente",
    caminho: ["section", "label.sell-customer", "input"],
    prova: [
      "components/sell/SellCenter.tsx",
      /<label className="sell-customer">\s*<span>[\s\S]*?<\/span>\s*<input/,
    ],
  },
  {
    tela: "Vender",
    nome: "campo do recebimento",
    caminho: [
      "section.sell-receive",
      "div.register-payment-form",
      "div.payment-form-fields",
      "label",
      "input",
    ],
    provas: [
      [
        "components/sell/SellCenter.tsx",
        /className="sell-receive"[\s\S]*<RegisterPaymentForm/,
      ],
      [
        "components/billing/RegisterPaymentForm.tsx",
        /<div className="payment-form-fields">\s*<label>[\s\S]*<input/,
      ],
    ],
  },
];

const cascatas = Object.fromEntries(
  Object.entries(TELAS).map(([tela, { folhas }]) => [
    tela,
    montarCascata([...PRINCIPAL, ...folhas]),
  ]),
);

/** A cadeia do painel ate o controle, com o foco no fim e `:focus-within` nos ancestrais. */
function cadeiaDo(controle, { focado = true } = {}) {
  const cadeia = [
    ...PAINEL,
    ...TELAS[controle.tela].raiz,
    ...controle.caminho,
  ].map(elemento);
  const alvo = cadeia.at(-1);
  if (focado) {
    alvo.estado.focado = true;
    for (const el of cadeia.slice(0, -1)) el.estado.focoDentro = true;
  }
  // `:has()` olha para dentro: cada ancestral enxerga o caminho ate o alvo.
  cadeia.forEach((el, i) => {
    el.filhos = i < cadeia.length - 1 ? [cadeia.slice(i + 1)] : [];
  });
  return cadeia;
}

test("a premissa da PARTE B: o painel da a todo botao um contorno que nenhuma tela tira", () => {
  /* Se esta regra sair do painel, os botoes cujo `box-shadow` vence o anel
     (o "Receber" da Conta, o "Registrar pagamento" da folha, o "Confirmar")
     ficam SEM anel — e os casos abaixo passam a reprovar por isso. Este caso
     so diz em voz alta de onde vem o anel deles hoje. */
  assert.match(
    ler("features/shell/operations-shell-v2.css"),
    /\.ros-operations-shell :where\(button, a, \[tabindex\]\):focus-visible \{\s*outline: 2px solid var\(--ros-focus-color\) !important;\s*outline-offset: 3px;/,
  );
  assert.match(ler("components/layout/AppShell.tsx"), /ros-operations-shell/);
  assert.match(
    ler("components/layout/AppShell.tsx"),
    /import "\.\.\/\.\.\/features\/shell\/operations-shell-v2\.css";/,
  );
});

test("o modelo nao mente: cada tela carrega as folhas na ordem modelada", () => {
  for (const [
    tela,
    {
      importa: [arquivo, ordem],
    },
  ] of Object.entries(TELAS)) {
    assert.match(
      ler(arquivo),
      ordem,
      `${tela}: a ordem dos imports de folha mudou; a PARTE B precisa acompanhar`,
    );
  }
  const main = ler("main.tsx");
  const posicoes = [
    "./design-system/v2",
    "./styles.css",
    "./theme-ember.css",
    "./theme-command.css",
    "./design-system.css",
    "./ui/components.css",
    "./design-system/v2/design-100.css",
  ].map((f) => main.indexOf(`import "${f}";`));
  assert.ok(
    posicoes.every((p) => p >= 0),
    "main.tsx deixou de importar uma das folhas da PARTE B",
  );
  assert.deepEqual(
    [...posicoes].sort((a, b) => a - b),
    posicoes,
    "main.tsx mudou a ordem das folhas globais",
  );
});

test("o modelo nao mente: a arvore de cada controle e a que o TSX desenha", () => {
  for (const { tela, nome, prova, provas = [prova] } of CONTROLES) {
    for (const [arquivo, padrao] of provas) {
      assert.match(
        ler(arquivo),
        padrao,
        `${tela} / ${nome}: o markup mudou e o modelo deste controle ficou velho`,
      );
    }
  }
});

/** O que o navegador pinta no controle focado e na pilula que o envolve. */
function medir(controle, amb) {
  const { tela, pilula } = controle;
  const cadeia = cadeiaDo(controle);
  const cascata = cascatas[tela];
  const noCampo = lerAnel(estiloEfetivo(cascata, cadeia, amb), amb);
  const indicePilula = PAINEL.length + TELAS[tela].raiz.length + (pilula ?? 0);
  const naPilula =
    pilula === undefined
      ? { aneis: 0, extras: [] }
      : lerAnel(
          estiloEfetivo(cascata, cadeia.slice(0, indicePilula + 1), amb),
          amb,
        );
  const retrato =
    `campo: sombra \`${noCampo.sombra}\`, contorno \`${noCampo.contorno}\`` +
    (pilula === undefined
      ? ""
      : ` | pilula: sombra \`${naPilula.sombra}\`, contorno \`${naPilula.contorno}\``);
  return { noCampo, naPilula, retrato };
}

for (const [ambiente, amb] of Object.entries(AMBIENTES)) {
  for (const controle of CONTROLES) {
    const { tela, nome, pilula } = controle;
    test(`${tela} / ${nome} (${ambiente}): no foco, UM anel, no lugar certo e sem linha vermelha junto`, () => {
      const { noCampo, naPilula, retrato } = medir(controle, amb);

      assert.equal(
        noCampo.aneis + naPilula.aneis,
        1,
        `esperava UM anel, contei ${noCampo.aneis + naPilula.aneis} — ${retrato}`,
      );
      if (pilula !== undefined) {
        assert.equal(
          naPilula.aneis,
          1,
          `o anel esta no campo de DENTRO, nao na pilula — ${retrato}`,
        );
      }
      assert.deepEqual(
        [...noCampo.extras, ...naPilula.extras],
        [],
        `alem do anel, uma segunda linha em volta do controle — ${retrato}`,
      );
    });
  }
}

/*
 * CORES FORCADAS. `foundations.css` e `operations-shell-v2.css` dao, sob
 * `@media (forced-colors: active)`, `outline: 2px solid Highlight` a campo e
 * botao — mas so ate uma folha de tela pesar mais com `outline: none`. Toda
 * regra que apaga o contorno para desenhar o anel de sombra (a pilula, o
 * select, o campo, o gatilho) tem de devolver um contorno neste modo, ou o
 * controle fica sem foco nenhum: o navegador zera o `box-shadow`. E continua
 * UM: dois contornos (pilula e campo de dentro) seriam os dois aneis de novo.
 */
for (const controle of CONTROLES) {
  const { tela, nome } = controle;
  test(`${tela} / ${nome} (cores forcadas): o foco continua visivel, num contorno so`, () => {
    const { noCampo, naPilula, retrato } = medir(controle, CORES_FORCADAS);
    const total = noCampo.aneis + naPilula.aneis;
    assert.ok(
      total >= 1,
      `sem indicador de foco no Alto Contraste: o anel de sombra some e nao ha contorno — ${retrato}`,
    );
    assert.equal(total, 1, `dois contornos no Alto Contraste — ${retrato}`);
  });
}

test("a fileira que rola na Conta deixa o anel da busca inteiro, sem sair do lugar", () => {
  /* O anel sai 5 px do controle (2 de folga + 3 de anel). `.bil-filters` rola
     de lado (`overflow-x: auto`), e quem rola recorta tambem em cima e embaixo:
     com 2 px de padding em cima, o topo do anel da busca era cortado — e sem
     a borda vermelha de antes, o corte ficou a vista. O ar vem de padding, e a
     margem negativa devolve a diferenca: a linha continua a 2 px de onde a
     caixa comecava, como antes. */
  const regra = lerFolha(ler("components/billing/billing-v2.css"), "", []).find(
    (r) => r.texto === ".bil-filters",
  );
  assert.ok(regra, "a fileira de filtros sumiu da folha");
  const valor = (prop) =>
    regra.declaracoes.findLast((d) => d.prop === prop)?.valor;
  assert.equal(
    valor("overflow-x"),
    "auto",
    "a premissa mudou: a fileira nao rola mais",
  );
  const [cima, baixo = cima] = (valor("padding-block") ?? "0")
    .split(" ")
    .map(emPx);
  const margem =
    emPx((valor("margin-block-start") ?? "0").replace(/^-/, "")) *
    (valor("margin-block-start")?.startsWith("-") ? -1 : 1);
  assert.ok(cima >= 5, `so ${cima} px em cima: o topo do anel e cortado`);
  assert.ok(baixo >= 5, `so ${baixo} px embaixo: o pe do anel e cortado`);
  assert.equal(
    cima + margem,
    2,
    "o ar do anel empurrou a fileira: fora do foco ela tem de ficar onde estava",
  );
});

test("em repouso, toda pilula tem UMA aresta, e ela e neutra", () => {
  /* O irmao cobra isto da busca de Entregas: a borda transparente de reserva
     sumia o campo no vidro, e a cor da marca fica para o foco. Aqui vale para
     toda pilula que acende no foco, no estado de repouso dela. A impressao
     automatica LIGADA fica de fora de proposito: a aresta dela na marca e o
     "ligada" (um estado, que esta tarefa nao redesenha); o que este contrato
     cobra dela e que, NO FOCO, essa aresta ceda ao anel — caso acima. */
  for (const controle of CONTROLES.filter(
    (c) => c.pilula !== undefined && !c.caminho.at(-1).includes("!checked"),
  )) {
    const cadeia = cadeiaDo(controle, { focado: false });
    const pilula = cadeia.slice(
      0,
      PAINEL.length + TELAS[controle.tela].raiz.length + controle.pilula + 1,
    );
    const estilo = estiloEfetivo(
      cascatas[controle.tela],
      pilula,
      AMBIENTES.balcao,
    );
    const cor = estilo.valor("border-color", "currentcolor");
    assert.match(
      cor,
      /var\(--(ros-border|op-line|border)/,
      `${controle.tela} / ${controle.nome}: a aresta em repouso e \`${cor}\` (${estilo.de("border-color")})`,
    );
    assert.doesNotMatch(
      estilo.valor("border-style", "none"),
      /^(none|hidden)$/,
      `${controle.tela} / ${controle.nome}: pilula sem aresta`,
    );
  }
});
