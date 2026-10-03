import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  adviseImage,
  estimateSlow4gSeconds,
  formatImageBytes,
  SLOW_4G_BYTES_PER_SECOND,
} from "./image-weight.ts";
import ptBR from "../i18n/locales/pt-BR.ts";
import enUS from "../i18n/locales/en-US.ts";

/**
 * O AVISO DE FOTO PESADA — o contrato das duas telas que colam endereço.
 *
 * POR QUE ELE EXISTE. Nenhum ponto deste sistema tem upload: o admin cola uma
 * URL e o servidor entrega ao cliente aquele arquivo, cru, do tamanho que
 * tiver (`media-storage.ts` não gera variante, `public-menu.service.ts`
 * devolve `imageUrl` como está). Uma foto de celular de 4 MB entra num card de
 * 160 px e o telefone do cliente baixa os 4 MB assim mesmo. Até agora ninguém
 * no sistema sabia disso na hora do cadastro — descobria-se pelo cliente
 * dizendo que a loja não abre.
 *
 * O QUE ESTE ARQUIVO PRENDE, e que regrediria em silêncio:
 *
 *  1. A RÉGUA. Os limites saem das larguras que a vitrine realmente pede. Se
 *     alguém frouxar um número, o aviso continua aparecendo — só que tarde
 *     demais para servir de aviso.
 *  2. A HONESTIDADE DO PESO. Peso ilegível (o normal em endereço de outro
 *     domínio, sem `Timing-Allow-Origin`) tem de virar silêncio, nunca "0 kB".
 *  3. O PESO SÓ AGRAVA. Uma foto enorme cujo peso não pôde ser lido continua
 *     enorme; o silêncio do servidor sobre os bytes não a absolve.
 *  4. A CHAVE POR TEMPLATE. `t(\`imageAdvice.${level}\`)` é invisível para
 *     qualquer varredura textual — se um dos três níveis sumir de um catálogo,
 *     o i18next imprime a chave crua na tela do dono.
 *  5. A MEDIÇÃO NO NAVEGADOR. Buscar a URL colada no servidor seria SSRF: o
 *     backend passaria a alcançar endereço arbitrário a mando de quem
 *     preenche o formulário. Aqui a medida é um `<img>` no navegador de quem
 *     cadastra — a mesma requisição que a prévia já fazia.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const probe = read("./image-probe.ts");
const productForm = read("../components/menu/ProductForm.tsx");
const menuCss = read("../components/menu/menu-workspace.css");
const identityBlock = read("../components/settings/StorefrontIdentityBlock.tsx");
// A folha da aba Loja publica desde a Onda 2 (SPEC §9.2/§9.3): a antiga
// `storefront-panel.css` saiu, e o aviso de peso mora na folha dos paineis.
const storefrontCss = read("../components/settings/storefront/storefront-panels.css");

/** Medida completa, para os testes que só querem mexer numa variável. */
const measure = (overrides) => ({
  width: 1000,
  height: 750,
  bytes: null,
  ...overrides,
});

test("a régua do produto vem das larguras que a loja realmente pede", () => {
  // O card pede 160 px e a tela de detalhe 900 px (`sizes` em ProductCard e
  // ProductConfigurator). 1200 cobre o maior uso com folga para tela densa.
  assert.equal(adviseImage("product", measure({ width: 1200 })).level, "ok");
  assert.equal(adviseImage("product", measure({ width: 1600 })).level, "ok");
  assert.equal(adviseImage("product", measure({ width: 1601 })).level, "heavy");
  assert.equal(adviseImage("product", measure({ width: 2500 })).level, "heavy");
  // Acima de 2500 já é arquivo saído da câmera, sem ninguém ter tocado.
  assert.equal(adviseImage("product", measure({ width: 2501 })).level, "raw");
  assert.equal(adviseImage("product", measure({ width: 4032 })).level, "raw");

  const advice = adviseImage("product", measure({ width: 4032 }));
  assert.equal(advice.shownWidth, 900, "o conselho cita a maior largura usada");
  assert.equal(advice.idealWidth, 1200, "e o alvo para o qual reduzir");
});

test("capa e logo têm réguas próprias — não é a mesma foto nem o mesmo custo", () => {
  // A capa é declarada 1200x630 e carrega em `eager`/`fetchPriority=high`:
  // ela disputa a rede ANTES do primeiro prato. 2000 px ali ainda é aceitável.
  assert.equal(adviseImage("cover", measure({ width: 2000 })).level, "ok");
  assert.equal(adviseImage("cover", measure({ width: 2401 })).level, "heavy");
  assert.equal(adviseImage("cover", measure({ width: 3501 })).level, "raw");

  // A marca mede 52 px na loja (88 px no cartão de identidade). O MESMO
  // arquivo de 2000 px que passa como capa é desperdício puro como logo —
  // e é por isso que uma régua única não serviria.
  assert.equal(adviseImage("logo", measure({ width: 2000 })).level, "raw");
  assert.equal(adviseImage("logo", measure({ width: 256 })).level, "ok");
  assert.equal(adviseImage("logo", measure({ width: 601 })).level, "heavy");

  assert.equal(adviseImage("cover", measure({})).shownWidth, 1200);
  assert.equal(adviseImage("logo", measure({})).shownWidth, 88);
});

test("peso ilegível vira silêncio, nunca um número inventado", () => {
  // `bytes: null` é o caso NORMAL: hospedagem de imagem raramente manda
  // `Timing-Allow-Origin`, e sem ele o navegador zera `transferSize`. A tela
  // precisa poder omitir a linha do peso — e para isso ela recebe `null`, não
  // um zero que ela imprimiria como "0 kB" sobre uma foto de 6 MB.
  const advice = adviseImage("product", measure({ width: 800, bytes: null }));
  assert.equal(advice.slow4gSeconds, null);
  assert.equal(advice.level, "ok");
});

test("o peso só pode AGRAVAR o veredito, nunca aliviá-lo", () => {
  // Uma foto pequena em pixels e gigante em bytes (PNG sem compressão, por
  // exemplo) continua sendo um problema de rede para o cliente.
  assert.equal(
    adviseImage("product", measure({ width: 800, bytes: 400_000 })).level,
    "heavy",
  );
  assert.equal(
    adviseImage("product", measure({ width: 800, bytes: 2_000_000 })).level,
    "raw",
  );

  // E o contrário NÃO vale: 4000 px continuam 4000 px mesmo com poucos bytes.
  assert.equal(
    adviseImage("product", measure({ width: 4000, bytes: 40_000 })).level,
    "raw",
  );
});

test("o peso é traduzido em espera, que é a unidade que o dono entende", () => {
  // 1,6 Mb/s é a referência de 4G lenta do Lighthouse: 200 mil bytes por s.
  assert.equal(SLOW_4G_BYTES_PER_SECOND, 200_000);
  assert.equal(estimateSlow4gSeconds(200_000), 1);
  // Abaixo de 10 s o décimo ainda informa; acima dele, só o tamanho do buraco.
  assert.equal(estimateSlow4gSeconds(300_000), 1.5);
  assert.equal(estimateSlow4gSeconds(6_000_000), 30);
  assert.equal(adviseImage("cover", measure({ bytes: 6_000_000 })).slow4gSeconds, 30);
});

test("o peso aparece em MB/kB decimais — os mesmos que o celular do dono mostra", () => {
  assert.equal(formatImageBytes(6_000_000, "pt-BR"), "6 MB");
  assert.equal(formatImageBytes(2_450_000, "pt-BR"), "2,5 MB");
  assert.equal(formatImageBytes(2_450_000, "en-US"), "2.5 MB");
  assert.equal(formatImageBytes(180_000, "pt-BR"), "180 kB");
});

test("os três níveis do veredito existem nos DOIS catálogos", () => {
  // A chave é montada por template no JSX, então nenhuma varredura textual
  // acha os níveis um a um. Se um deles faltar, o i18next (com `returnNull:
  // false` e sem fallback) imprime `imageAdvice.raw` na tela do dono.
  const chaves = ["measuring", "broken", "size", "weight", "ok", "heavy", "raw"];
  for (const [nome, catalogo] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.ok(catalogo.imageAdvice, `${nome} não declara imageAdvice`);
    for (const chave of chaves) {
      assert.equal(
        typeof catalogo.imageAdvice[chave],
        "string",
        `${nome} não tem imageAdvice.${chave}`,
      );
    }
  }

  assert.deepEqual(
    Object.keys(ptBR.imageAdvice).sort(),
    Object.keys(enUS.imageAdvice).sort(),
    "trocar de idioma passaria a mostrar chave crua no aviso de foto",
  );
});

test("os conselhos citam os dois números que decidem a ação", () => {
  // Sem `{{ideal}}` o aviso vira reclamação: o dono fica sabendo que está
  // ruim e não para quanto reduzir. `{{shown}}` é o que torna o número
  // convincente — é a largura que a loja de fato usa.
  for (const catalogo of [ptBR, enUS]) {
    for (const nivel of ["heavy", "raw"]) {
      assert.match(catalogo.imageAdvice[nivel], /\{\{ideal\}\}/);
      assert.match(catalogo.imageAdvice[nivel], /\{\{shown\}\}/);
    }
    assert.match(catalogo.imageAdvice.size, /\{\{width\}\}.*\{\{height\}\}/);
    assert.match(catalogo.imageAdvice.weight, /\{\{size\}\}/);
    assert.match(catalogo.imageAdvice.weight, /\{\{seconds\}\}/);
  }
});

test("as duas telas medem a foto e traduzem o veredito pelo namespace comum", () => {
  for (const [nome, fonte] of [
    ["ProductForm", productForm],
    ["StorefrontIdentityBlock", identityBlock],
  ]) {
    assert.match(fonte, /useImageProbe\(/, `${nome} não mede a imagem colada`);
    assert.match(fonte, /adviseImage\(/, `${nome} não aplica a régua`);
    assert.match(
      fonte,
      /t\(`imageAdvice\.\$\{advice\.level\}`/,
      `${nome} precisa traduzir o veredito pelo catálogo compartilhado`,
    );
    // O peso só é impresso depois de conferir que ele foi realmente medido.
    assert.match(
      fonte,
      /measurement\.bytes === null \? null : \(/,
      `${nome} imprimiria um peso que não mediu`,
    );
  }

  // Cada tela pede a régua do próprio lugar: produto num lado, capa e logo no
  // outro. Um `usage` trocado julgaria a capa pela régua do card.
  assert.match(productForm, /adviseImage\(["']product["'],\s*measurement\)/);
  assert.match(identityBlock, /usage="logo"/);
  assert.match(identityBlock, /usage="cover"/);
});

test("a medição acontece no navegador, e nunca vira uma busca do servidor", () => {
  // SSRF: uma rota que buscasse a URL colada faria o backend alcançar
  // endereço arbitrário a mando de quem preenche o formulário — incluindo o
  // que só a rede interna enxerga. Por isso a sonda é um `<img>` local.
  assert.match(probe, /new Image\(\)/);
  assert.doesNotMatch(
    probe,
    /\bfetch\(|XMLHttpRequest/,
    "a sonda não pode buscar a URL por rede fora do <img>",
  );
  for (const fonte of [productForm, identityBlock]) {
    assert.doesNotMatch(fonte, /media\/uploads|\/v1\/media/);
  }

  // Zero em `transferSize` significa "o navegador não contou" (falta
  // `Timing-Allow-Origin`), e precisa virar `null` antes de sair daqui.
  assert.match(probe, /bytes > 0 \? bytes : null/);
  // Sem referer: medir não pode contar ao dono da foto de qual tela
  // administrativa o endereço está sendo cadastrado.
  assert.match(probe, /referrerPolicy = 'no-referrer'/);

  // E nenhum cronômetro. A prévia da mesma imagem esquenta o cache antes da
  // sonda na tela de identidade, então um tempo medido aqui seria muito menor
  // que o do cliente — e anunciaria "carregou num instante" sobre a capa de
  // 6 MB. Medida que só vale numa das duas telas não vira número na tela.
  assert.doesNotMatch(probe, /performance\.now|elapsedMs/);
});

test("o aviso não bloqueia o salvamento em nenhuma das duas telas", () => {
  // Pode ser a única foto que a loja tem hoje. Trocar "loja lenta" por "loja
  // sem foto" não é progresso — o aviso informa e o dono decide.
  assert.doesNotMatch(
    productForm,
    /disabled=\{[^}]*advice/,
    "o veredito da foto não pode desabilitar nada no formulário",
  );
  const submit = productForm.slice(
    productForm.indexOf("async function submit"),
    productForm.indexOf("const needsStation"),
  );
  assert.ok(submit.includes("onSave("), "a fatia lida precisa ser o envio");
  assert.doesNotMatch(
    submit,
    /imageAdvice|adviseImage|probe\b/,
    "o envio do produto não pode consultar o veredito da foto",
  );
});

test("toda classe nova tem regra na folha irmã da própria tela", () => {
  // A lição de "classe sem CSS": classe no JSX sem regra vira estilo padrão do
  // navegador, com teste verde por cima. As duas telas têm folhas diferentes,
  // e cada uma responde pela sua.
  for (const className of ["menu-image-note", "menu-image-note__thumb", "menu-image-note__text"]) {
    assert.ok(
      menuCss.includes(`.${className}`),
      `"${className}" está no ProductForm e não tem regra em menu-workspace.css`,
    );
  }
  // Os dois níveis que pedem ação ganham campo de cor. `is-ok` NÃO tem regra
  // de propósito: "está bom" é o estado base e não pode competir com o alarme.
  assert.ok(menuCss.includes(".menu-image-note.is-heavy"));
  assert.ok(menuCss.includes(".menu-image-note.is-raw"));

  assert.ok(storefrontCss.includes(".sfx-weight {"), "a base do aviso de peso tem regra");
  assert.ok(identityBlock.includes("sfx-weight sfp__weight--"), "o JSX usa a base com regra e o nivel");
  assert.ok(storefrontCss.includes(".sfx-weight.sfp__weight--heavy"));
  assert.ok(storefrontCss.includes(".sfx-weight.sfp__weight--raw"));
});
