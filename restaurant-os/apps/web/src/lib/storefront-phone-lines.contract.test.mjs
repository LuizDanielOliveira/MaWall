import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { loadComponent, mount, React } from "./test-support/component-harness.mjs";

/*
 * A LINHA "NO CELULAR" DA ABA LOJA PUBLICA (R4, E12).
 *
 * O dono escreve textos que a loja mostra (aviso do dia, banner, story,
 * cupom, banner do Clube) e a regra dele e "no maximo duas linhas no
 * celular". A aba mede o texto, ao vivo, com a metrica da loja a 360 px
 * (`components/settings/storefront/phone-lines.ts`). Este contrato prende:
 *
 *  1. que TODO campo de texto do dono que aparece na loja tem a linha;
 *  2. que a linha avisa no proprio campo e nunca vira toast nem trava salvar;
 *  3. que a metrica medida continua sendo a da loja: as regras de CSS da loja
 *     nos lugares medidos (e os tokens de fonte) tem uma impressao digital
 *     presa aqui. Mudou a loja, este teste reprova e manda MEDIR DE NOVO com
 *     `apps/web/scripts/measure-storefront-phone-lines.mjs` — o numero da
 *     tabela nunca e ajustado no olho.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const t = (key, options) =>
  options && "count" in options ? `${key}:${options.count}` : key;

test("every owner-written storefront text in the tab carries the phone line", () => {
  const vitrine = read("../components/settings/StorefrontVitrineBlock.tsx");
  assert.match(
    vitrine,
    /field="notice"[\s\S]{0,200}phone="notice"/,
    "Aviso do dia: o campo do painel mede o aviso como a loja o mostra",
  );
  const strip = read("../components/settings/storefront/home/NoticeStrip.tsx");
  assert.match(strip, /usePhoneLines\(value, "notice"\)/, "a faixa do Inicio (o mesmo aviso) tambem mede");

  const campaigns = read("../components/settings/StorefrontCampaignsBlock.tsx");
  assert.match(campaigns, /phone="storyLabel"/, "rotulo do story");
  for (const part of ["Eyebrow", "Title", "Subtitle"])
    assert.match(
      campaigns,
      new RegExp(`phone=\\{promo \\? "promo${part}" : "banner${part}"\\}`),
      `banner: ${part} mede na largura da entrada escolhida (Capa ou Promocoes)`,
    );
  assert.match(
    read("../components/settings/storefront/panels/BannersPanel.tsx"),
    /homeVariant=\{engine\.view\.homeVariant\}/,
  );

  const coupons = read("../components/settings/CouponsBlock.tsx");
  assert.match(coupons, /field="headline"[\s\S]{0,200}phone="couponHeadline"/);
  assert.match(coupons, /field="description"[\s\S]{0,200}phone="couponDescription"/);

  const club = read("../components/settings/StorefrontClubTeaserEditor.tsx");
  assert.match(club, /phone=\{teaserSurface\(key, Boolean\(design\.imageUrl\)\)\}/);
  for (const key of ["eyebrow", "title", "description", "buttonLabel"])
    assert.match(club, new RegExp(`text\\("${key}", \\d+\\)`), `o Clube edita ${key} pelo campo que mede`);
});

test("the phone line warns in place and never blocks saving nor becomes a toast", async () => {
  // O codigo, sem os comentarios (que explicam justamente por que nao ha toast).
  const view = read("../components/settings/storefront/PhoneLines.tsx").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(view, /toast|role=/i, "sem toast e sem regiao viva a cada tecla");
  // Nenhuma regra de gravacao le a contagem: o aviso e so aviso.
  for (const path of [
    "../components/settings/CouponsBlock.tsx",
    "../components/settings/StorefrontCampaignsBlock.tsx",
    "../components/settings/StorefrontClubTeaserEditor.tsx",
    "../components/settings/storefront-v5-fields.tsx",
  ])
    assert.doesNotMatch(read(path), /disabled=\{[^}]*(?:phone|lines)/i, `${path}: a contagem nao trava salvar`);

  const { PhoneLinesChip, PhoneLinesNote } = loadComponent(
    "components/settings/storefront/PhoneLines.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "./phone-lines": { PHONE_MAX_LINES: 2 },
    },
  );
  // A medida chega como `{ lines, edge }` (R4, m7: "no limite").
  const Field = ({ lines, edge = false }) => {
    const fit = lines === null ? null : { lines, edge };
    return React.createElement(
      "div",
      null,
      React.createElement(PhoneLinesChip, { fit, surface: "notice" }),
      React.createElement(PhoneLinesNote, { id: "x-phone", fit, surface: "notice" }),
    );
  };
  const app = await mount(Field, { lines: 2 });
  try {
    // Cabe: o numero no rotulo (visual) e a frase so para o leitor de tela.
    const chip = app.element.querySelector(".sfx-lines-chip");
    assert.equal(chip.getAttribute("aria-hidden"), "true");
    assert.equal(chip.textContent, "storefrontV5.phoneLines.chip:2");
    assert.equal(chip.classList.contains("is-over"), false);
    const quiet = app.element.querySelector("#x-phone");
    assert.equal(quiet.className, "sr-only");
    assert.equal(quiet.textContent, "storefrontV5.phoneLines.fits:2");
    assert.equal(app.element.querySelector(".sfx-lines"), null, "cabendo, nenhuma linha a mais no campo");
    // No limite (R4, m7): 2 linhas com a ultima quase cheia. O chip diz, e a
    // frase do leitor de tela tambem; nada vira aviso visivel nem bloqueia.
    await app.render({ lines: 2, edge: true });
    const edge = app.element.querySelector(".sfx-lines-chip");
    assert.equal(edge.textContent, "storefrontV5.phoneLines.chipEdge:2");
    assert.equal(edge.dataset.phoneEdge, "true");
    assert.equal(edge.classList.contains("is-over"), false);
    assert.equal(app.element.querySelector("#x-phone").textContent, "storefrontV5.phoneLines.fitsEdge:2");
    assert.equal(app.element.querySelector(".sfx-lines"), null, "no limite ainda cabe: nenhuma linha a mais no campo");
    // Passou: o chip fica de aviso e a frase aparece, com o que fazer.
    await app.render({ lines: 3 });
    assert.equal(app.element.querySelector(".sfx-lines-chip").classList.contains("is-over"), true);
    const over = app.element.querySelector("#x-phone");
    assert.equal(over.className, "sfx-lines is-over");
    assert.equal(over.textContent, "storefrontV5.phoneLines.over:3");
    assert.equal(over.dataset.phoneLines, "3");
    // Sem medida (texto vazio, fonte carregando, DOM sem motor de desenho):
    // nenhum numero inventado.
    await app.render({ lines: null });
    assert.equal(app.element.querySelector(".sfx-lines-chip"), null);
    assert.equal(app.element.querySelector("#x-phone"), null);
  } finally {
    await app.unmount();
  }
});

test("the line counter groups line boxes like the storefront gate and refuses to guess without layout", () => {
  const phone = loadComponent("components/settings/storefront/phone-lines.ts");
  // Sem motor de desenho (jsdom) nao ha caixa de linha: a resposta e "nao sei".
  assert.equal(phone.measurePhoneLines("Hoje tem peixe frito", "notice"), null);
  assert.equal(phone.measurePhoneLines("   ", "notice"), null);
  assert.equal(document.querySelector("[data-phone-measure]"), null, "o bloco de medida nao fica no documento");

  // Caixas por no de texto: duas na mesma linha (um <strong> no meio) e uma
  // embaixo dao DUAS linhas, como na conta do portao da loja.
  const element = document.createElement("p");
  element.append("Hoje ", Object.assign(document.createElement("strong"), { textContent: "peixe" }), " frito");
  const rects = [
    [{ top: 0, bottom: 21, width: 40, height: 21 }],
    [{ top: 0.5, bottom: 20.5, width: 30, height: 20 }],
    [{ top: 0, bottom: 21, width: 10, height: 21 }, { top: 21, bottom: 42, width: 50, height: 21 }],
  ];
  let call = 0;
  const original = document.createRange;
  document.createRange = () => ({ selectNodeContents() {}, getClientRects: () => rects[call++] ?? [] });
  try {
    assert.equal(phone.countLineBoxes(element), 2);
  } finally {
    document.createRange = original;
  }

  // A tabela cobre todo lugar que os campos usam, com a largura de 360 px.
  for (const id of [
    "notice", "bannerEyebrow", "bannerTitle", "bannerSubtitle", "promoEyebrow", "promoTitle", "promoSubtitle",
    "storyLabel", "couponHeadline", "couponDescription", "clubEyebrow", "clubTitle", "clubDescription",
    "clubArtEyebrow", "clubArtTitle", "clubArtDescription", "clubButton",
  ]) {
    const surface = phone.PHONE_SURFACES[id];
    assert.ok(surface, id);
    assert.ok(surface.widthPx > 0 && surface.widthPx < phone.PHONE_WIDTH_PX, `${id}: largura do texto dentro do celular`);
  }
  assert.equal(phone.PHONE_WIDTH_PX, 360);
  assert.equal(phone.PHONE_MAX_LINES, 2);
});

/*
 * A IMPRESSAO DIGITAL DA LOJA NOS LUGARES MEDIDOS.
 *
 * Toda regra das folhas da loja cujo seletor toca um dos lugares medidos
 * (com o @media/@layer que a envolve), os tokens de fonte e tamanho que eles
 * usam e a entreletra do corpo. Uma mudanca qualquer ali pode mudar a quebra;
 * por isso reprova e manda medir. Se a medida passar com a tabela atual, basta
 * trocar o pino pelo valor impresso; se nao, `--print-table` da a tabela nova.
 */
const MEASURED_SELECTORS = [
  ".shop-home-aviso",
  ".shop-banner",
  ".shop-stories",
  ".shop-story",
  ".shop-coupons__card",
  ".shop-coupons__face",
  ".shop-coupons__body",
  ".shop-coupons__details",
  ".shop-club-teaser",
];
const MEASURED_TOKENS = [
  "--store-font-display",
  "--store-font-ui",
  "--store-text-title",
  "--store-text-body",
  "--store-text-support",
  "--store-text-label",
  "--store-track-label",
  "--store-lh-body",
];

function styleRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const preludes = [];
  let buffer = "";
  for (const character of text) {
    if (character === "{") {
      preludes.push(buffer.trim().replace(/\s+/g, " "));
      buffer = "";
    } else if (character === "}") {
      const prelude = preludes.pop();
      if (prelude && !prelude.startsWith("@") && buffer.trim())
        rules.push({
          at: preludes.filter((entry) => entry.startsWith("@")).join(" "),
          selector: prelude,
          body: buffer.trim().replace(/\s+/g, " ").replace(/\s*([:;,])\s*/g, "$1"),
        });
      buffer = "";
    } else {
      buffer += character;
    }
  }
  return rules;
}

function storefrontFingerprint() {
  // As folhas sao lidas pela PASTA da loja, nunca por caminho literal: o
  // contrato de folha morta (`dead-stylesheet-contract`) cobra que toda folha
  // citada por um contrato daqui seja importada pelo painel, e estas sao da
  // loja, outro app — de proposito.
  const menu = new URL("../../../menu/src/", import.meta.url);
  const lines = [];
  let bodyLetterSpacing = "?";
  for (const name of readdirSync(menu).filter((file) => file.endsWith(".css")).sort()) {
    const source = readFileSync(new URL(name, menu), "utf8");
    if (name === "shop.css") {
      const body = styleRules(source).find((rule) => rule.selector === "body");
      bodyLetterSpacing = /letter-spacing:([^;]+)/.exec(body?.body ?? "")?.[1] ?? "?";
    }
    for (const rule of styleRules(source)) {
      if (MEASURED_SELECTORS.some((selector) => rule.selector.includes(selector)))
        lines.push(`${name}|${rule.at}|${rule.selector}|${rule.body}`);
    }
    for (const token of MEASURED_TOKENS) {
      for (const match of source.matchAll(new RegExp(`${token}:\\s*([^;]+);`, "g")))
        lines.push(`${name}|token|${token}|${match[1].replace(/\s+/g, " ").trim()}`);
    }
  }
  lines.push(`shop.css|body|letter-spacing|${bodyLetterSpacing}`);
  return { count: lines.length, sha256: createHash("sha256").update(lines.join("\n")).digest("hex") };
}

test("the storefront CSS at the measured places is the one the table was measured from", () => {
  const fingerprint = storefrontFingerprint();
  assert.deepEqual(
    fingerprint,
    // Medido em 03/10/2026 sobre c5dbbc63 + R5: a R5 mexeu num lugar medido
    // (o botao do codigo do cupom, `.shop-coupons__details-toggle`, foi de 4
    // para 8 px de folga — achado A4). A medida refeita na loja construida deu
    // 1.424 frases, 0 divergencia entre a loja e o painel, 0 falha
    // (`r5-gate-phone-lines.json`): a tabela `PHONE_SURFACES` nao muda, so o
    // pino. Antes: 357854a4… (R4, `r4-final-phone-lines.json`), 69009a87…
    // (r4-admin, 1.414 frases).
    // Medido de novo em 04/10/2026 (fixer da R5, revisao de UX M1): o cupom
    // empilha com o texto ampliado (`@container shop-coupons`, so abaixo de
    // 14em — a 360 px e 100% a lista mede 20,5em, entao nada muda ali) e o
    // botao do codigo deixou de encolher (`flex: none`). 148 linhas na
    // impressao (eram 143: as 5 regras do @container). Medida na loja
    // construida com essas folhas: 1.424 frases, 0 divergencia, 0 falha
    // (`r5-final-phone-lines.json`). Antes desta: 1d3e3dee… (R5, integrador).
    { count: 148, sha256: "f6ba2814b4866c6de088d224060dba2b048b22a48f26e7af95b3570b1da592d7" },
    `A loja mudou uma regra dos lugares medidos (impressao ${JSON.stringify(fingerprint)}). ` +
      "Rode `node apps/web/scripts/measure-storefront-phone-lines.mjs` (PowerShell, com o semaforo do navegador): " +
      "se passar, troque o pino por esta impressao; se reprovar, atualize PHONE_SURFACES com `--print-table`.",
  );
});

test("the tab and the storefront load the same font files", () => {
  const webPackage = JSON.parse(read("../../package.json"));
  const menuPackage = JSON.parse(read("../../../menu/package.json"));
  for (const font of ["@fontsource-variable/space-grotesk", "@fontsource-variable/hanken-grotesk"]) {
    assert.ok(webPackage.dependencies[font], `${font} no painel`);
    assert.equal(webPackage.dependencies[font], menuPackage.dependencies[font], `${font}: mesma versao na loja e no painel`);
  }
  const main = read("../main.tsx");
  assert.match(main, /import "@fontsource-variable\/space-grotesk";/);
  assert.match(main, /import "@fontsource-variable\/hanken-grotesk";/);
});

void React;
