import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo, readdirSync } from "node:fs";
import test from "node:test";
import { ROLAGEM_LIVRE, rolagensProibidas } from "./test-support/novo-pedido-rolagem.mjs";

/*
 * O CONTRATO DO MODAL "NOVO PEDIDO" (W1/W2, 08/11/2026).
 *
 * O que nao se mede no jsdom e nao pode voltar atras sem alguem ver:
 * - material da Tela de Tudo (os mesmos valores de `tudo.css`);
 * - so tokens da casa (a cor de destaque e da filial: nada de teal ou
 *   terracota escritos a mao), sem gradiente;
 * - o botao que ainda nao pode nao acende no hover (A3);
 * - alvos de 44 px, letra de 12 px para cima, movimento reduzido so com fade;
 * - o chip da quantidade pela geometria (coluna de 116 px) e a sacola larga
 *   (>= 464 px) para o nome caber em 2 linhas (A4);
 * - nada rola por dentro, fora da lista branca da Comanda viva (13/11/2026);
 * - mensagens operacionais curtas (cabem em 2 linhas a 360 px);
 * - arquivos novos sem acento (a catraca de i18n conta ate comentario);
 * - W3: o passo nunca muda sozinho (ir para os itens e sempre um gesto);
 * - W4: a mesa chega sob demanda, pelas rotas de verdade, sem a nota padrao
 *   de `api.sendOrder` e sem marca.
 */
const read = (path) =>
  bytesDoArquivo(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const css = read("../features/novo-pedido/novo-pedido.css");
const tudo = read("../features/tudo/tudo.css");
const modal = read("../features/novo-pedido/NovoPedidoModal.tsx");
const controller = read("../features/novo-pedido/hooks/use-novo-pedido.ts");
const door = read("../features/novo-pedido/novo-pedido-door.ts");
const ptBR = read("../i18n/locales/parts/pt-BR.novoPedido.ts");
const enUS = read("../i18n/locales/parts/en-US.novoPedido.ts");

const NEW_SOURCES = [
  "../features/novo-pedido/NovoPedidoModal.tsx",
  "../features/novo-pedido/novo-pedido-door.ts",
  "../features/novo-pedido/novo-pedido-locale.ts",
  "../features/novo-pedido/np-context.ts",
  "../features/novo-pedido/api/novo-pedido-client.ts",
  "../features/novo-pedido/hooks/use-novo-pedido.ts",
  "../features/novo-pedido/hooks/use-modal-keys.ts",
  "../features/novo-pedido/hooks/use-box.ts",
  "../features/novo-pedido/model/draft.ts",
  "../features/novo-pedido/model/rules.ts",
  "../features/novo-pedido/model/draft-store.ts",
  "../features/novo-pedido/model/catalog-model.ts",
  "../features/novo-pedido/model/builder-model.ts",
  "../features/novo-pedido/model/payload.ts",
  "../features/novo-pedido/model/refusal.ts",
  "../features/novo-pedido/model/abilities.ts",
  "../features/novo-pedido/model/phone.ts",
  "../features/novo-pedido/ui/Catalog.tsx",
  // Comanda viva (13/11/2026): as pecas do desenho novo entram na catraca.
  "../features/novo-pedido/ui/CatalogBar.tsx",
  "../features/novo-pedido/ui/CategoryRail.tsx",
  // As pecas que nao sao componentes (react-refresh) moram ao lado deles.
  "../features/novo-pedido/ui/category-rail-model.ts",
  "../features/novo-pedido/ui/sacola-parts.tsx",
  "../features/novo-pedido/ui/SacolaLinha.tsx",
  "../features/novo-pedido/ui/Montando.tsx",
  "../features/novo-pedido/ui/Montagem.tsx",
  "../features/novo-pedido/model/held-build.ts",
  "../features/novo-pedido/model/catalog-board.ts",
  "../features/novo-pedido/ui/Builder.tsx",
  "../features/novo-pedido/ui/Sacola.tsx",
  "../features/novo-pedido/ui/Comanda.tsx",
  "../features/novo-pedido/ui/Folha.tsx",
  "../features/novo-pedido/ui/PedidoCriado.tsx",
  "../features/novo-pedido/ui/Conferir.tsx",
  "../features/novo-pedido/ui/bits.tsx",
  "../features/novo-pedido/ui/rove.ts",
  "../features/novo-pedido/ui/text-measure.ts",
  "../features/novo-pedido/ui/pop-place.ts",
  "../features/novo-pedido/ui/pay-text.ts",
  "../features/novo-pedido/ui/phone-keys.ts",
  "../features/novo-pedido/ui/Ajustes.tsx",
  "../features/novo-pedido/model/adjust.ts",
  "../features/novo-pedido/model/adjust-payload.ts",
  "../features/novo-pedido/model/payment-outcome.ts",
  "../features/novo-pedido/novo-pedido-hop.ts",
  "../features/novo-pedido/novo-pedido-lazy.ts",
  "../features/novo-pedido/model/held-signal.ts",
  "../features/novo-pedido/model/entrega.ts",
  "../features/novo-pedido/model/recent-places.ts",
  "../features/novo-pedido/entrega/ClienteEntrega.tsx",
  "../features/novo-pedido/model/mesa.ts",
  "../features/novo-pedido/mesa/MesaPanel.tsx",
  // A caixa do gerente, compartilhada com a Conta (11/11/2026).
  "../components/manager-approval/ManagerApprovalBox.tsx",
  "../components/manager-approval/RadioGroup.tsx",
  "../components/manager-approval/approval-codes.ts",
  "../components/manager-approval/approval-api.ts",
  "../components/manager-approval/manager-approval-locale.ts",
  "../components/billing/BillDiscountForm.tsx",
  "../components/billing/bill-discount.ts",
];

const rule = (sheet, selector) => {
  const at = sheet.indexOf(`${selector} {`);
  assert.ok(at >= 0, `sem a regra ${selector}`);
  return sheet.slice(sheet.indexOf("{", at) + 1, sheet.indexOf("}", at));
};

test("o dialogo usa a fiacao da casa: portal da secao, ciclo de vida, origem do toque", () => {
  assert.match(modal, /useSectionPortalTarget\(\)/);
  assert.match(modal, /useDialogLifecycle\(dialogRef, escapeLayer\)/);
  assert.match(modal, /applyPressOrigin\(dialogRef\.current\)/);
  assert.match(modal, /className="ds-modal np-modal"/);
  assert.match(modal, /className="ds-modal-backdrop np-scrim"/);
  // Fechar pelo veu, pelo X ou pelo ultimo Esc poe em espera (nunca apaga).
  assert.match(modal, /if \(event\.target === event\.currentTarget\) np\.act\.close\(\)/);
  // Sem espaco no aparelho o primeiro fechar avisa e so o segundo sai.
  assert.match(
    controller,
    // B3: a montagem aberta vai junto para a espera (fechar pelo X ou pelo veu).
    /if \(hasContent\(withOpenBuild\(current\)\)\) \{[^}]*const kept = withOpenBuild\(current\);[^}]*if \(!holdDraft\(kept\) && !uiRef\.current\.holdFailed\) \{\s*setUi\(\{ holdFailed: true \}\);\s*return;\s*\}\s*finish\(\{ kind: "held" \}\);/,
  );
});

test("a porta e leve: o modal e o texto chegam sob demanda, em dois saltos", () => {
  const hop = read("../features/novo-pedido/novo-pedido-hop.ts");
  // A porta so conhece o salto; a lista de dependencias do modal mora nele.
  assert.match(door, /import\("\.\/novo-pedido-hop"\)/);
  assert.match(hop, /import\("\.\/novo-pedido-lazy"\), ensureNovoPedidoLocale\(\)/);
  for (const heavy of ["NovoPedidoModal", "novo-pedido-lazy", "draft-store", "abilities", "novo-pedido-locale"]) {
    assert.doesNotMatch(door, new RegExp(`^import [^;]* from "[^"]*${heavy}"`, "m"), heavy);
  }
  assert.doesNotMatch(door, /\.css"/);
});

test("material da Tela de Tudo: os mesmos valores do botao, do cartao e do nome", () => {
  const tudoBtn = rule(tudo, ".tudo-btn");
  const npBtn = rule(css, ".np-btn");
  for (const property of ["border-radius", "font-weight", "gap"]) {
    const value = (body) => body.match(new RegExp(`${property}:\\s*([^;]+);`))?.[1];
    assert.equal(value(npBtn), value(tudoBtn), `botao: ${property}`);
  }
  const card = rule(tudo, ".tudo-card");
  const tile = rule(css, ".np-tile");
  assert.match(card, /padding: 10px 12px 11px 14px/);
  assert.match(tile, /padding: 10px 12px 11px 14px/);
  assert.match(tudo, /--tudo-card-radius: var\(--ros-radius-sm, 0\.75rem\)/);
  assert.match(tile, /border-radius: var\(--ros-radius-sm\)/);
  assert.match(rule(tudo, ".tudo-card::before"), /width: 3px/);
  assert.match(rule(css, ".np-tile::before"), /width: 3px/);
  assert.match(rule(css, ".np-tile .np-nm"), /font-family: var\(--ros-font-display\);[\s\S]*font-weight: 750/);
  assert.match(rule(css, ".np-modal.ds-modal"), /border-radius: var\(--ros-radius-lg\)/);
});

test("so tokens da casa: nenhuma cor escrita a mao, nenhum gradiente", () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /\brgba?\(|\bhsla?\(/);
  assert.doesNotMatch(css, /gradient\(/);
  for (const path of NEW_SOURCES) {
    assert.doesNotMatch(read(path), /#[0-9a-fA-F]{6}\b/, path);
  }
});

test("A3: o botao que ainda nao pode nao acende no hover", () => {
  for (const [, selector] of css.matchAll(/^([^{}\n]*:hover[^{}\n]*)\{/gm)) {
    if (/\.np-btn|\.np-chip|\.np-tile|\.np-icon-btn|\.np-step/.test(selector)) {
      assert.match(selector, /:not\(\[aria-disabled="true"\]\)/, selector);
    }
  }
});

test("alvos de 44 px e letra de 12 px para cima", () => {
  for (const selector of [".np-btn", ".np-chip", ".np-link", ".np-icon-btn", ".np-x", ".np-espera", ".np-brand", ".np-input", ".np-xbtn", ".np-pop-item", ".np-more"]) {
    const body = rule(css, selector);
    const size = body.match(/(?:min-height|height|--np-btn-h):\s*(\d+)px/);
    assert.ok(size && Number(size[1]) >= 44, `${selector} abaixo de 44 px`);
  }
  assert.doesNotMatch(css, /font-size:\s*(?:[0-9]|1[01])px/);
  assert.doesNotMatch(css, /var\(--ros-text-2xs\)/);
});

test("o chip da quantidade pela geometria: coluna de 116 px, - em 0-44, + em 72-116, sem atraso", () => {
  assert.match(rule(css, ".np-line"), /grid-template-columns: 116px minmax\(0, 1fr\)/);
  assert.match(rule(css, ".np-qbox"), /width: 116px/);
  assert.match(rule(css, ".np-qbox .np-qty"), /width: 28px/);
  const sides = rule(css, ".np-qbox > .np-qm,\n.np-qbox > .np-qp");
  assert.match(sides, /width: 44px/);
  assert.match(sides, /visibility: hidden/);
  assert.match(sides, /pointer-events: none/);
  assert.match(css, /\n\.np-qbox > \.np-qm \{\s*left: 0;/);
  assert.match(css, /\n\.np-qbox > \.np-qp \{\s*right: 0;/);
  // Mouse abre no hover (so onde ha hover de verdade); teclado abre no foco.
  assert.match(css, /@media \(hover: hover\) \{\s*\.np-line:hover \.np-qbox:not\(\.np-ro\) \.np-qty/);
  assert.match(css, /\.np-line:has\(\.np-qbox :focus-visible\) \.np-qbox > \.np-qm/);
  assert.doesNotMatch(css, /transition-delay|setTimeout/);
});

test("A4: a sacola tem de 400 a 470 px (Quadro, 11/11/2026: 400 ate 1366, cresce ate 470); o nome cabe em 2 linhas", () => {
  // O prototipo v4 aprovado (3a-a2.css): a moldura ocupa a janela e o quadro
  // ganha a largura; a sacola fica com 400 px ate 1366 e chega a 470 em ~1520.
  assert.match(rule(css, ".np-modal.ds-modal"), /--np-cart-w: clamp\(400px, calc\(400px \+ \(100vw - 1366px\) \* 0\.45\), 470px\)/);
  assert.doesNotMatch(css, /@media \(max-width: 1279px\)/);
  assert.doesNotMatch(rule(css, ".np-line-main .np-nm"), /line-clamp|ellipsis/);
});

test("nada rola por dentro do modal, fora da lista branca da Comanda viva (so na vertical)", () => {
  // Decisao 1 do dono (13/11/2026): rolam so o cardapio, o trilho, os sabores e as linhas da comanda;
  // a revisao da Comanda viva juntou os grupos menores da montagem (3 ou mais abertos cortavam).
  assert.deepEqual([...ROLAGEM_LIVRE], [".npc-work", ".npc-rail", ".npm-flav", ".npm-xtra", ".npk-lines", ".npk-pay"]);
  const root = new URL("../features/novo-pedido/", import.meta.url);
  const sheets = readdirSync(root, { recursive: true }).filter((name) => String(name).endsWith(".css"));
  assert.ok(sheets.length >= 5, `as folhas do modal: ${sheets.join(", ")}`);
  for (const sheet of sheets) {
    const name = String(sheet).replaceAll("\\", "/");
    assert.deepEqual(rolagensProibidas(read(`../features/novo-pedido/${name}`)), [], name);
  }
  // A lista branca reprova o que deve reprovar.
  assert.equal(rolagensProibidas(".np-col { overflow: auto; }").length, 1);
  assert.equal(rolagensProibidas(".npc-work { overflow: auto; }").length, 1, "overflow sem eixo rola na horizontal");
  assert.equal(rolagensProibidas(".npc-work { overflow-x: auto; }").length, 1);
  assert.equal(rolagensProibidas(".npc-work, .np-col { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".npc-work-x { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".npc-work .np-tile { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".npc-work { overflow-y: scroll; }").length, 1);
  // A Sacola abaixo de 1280 px tambem e `.np-lines`: so a classe da Comanda viva rola.
  assert.equal(rolagensProibidas(".np-lines { overflow-y: auto; }").length, 1, "a Sacola abaixo de 1280 px rolaria");
  // Os grupos menores so rolam depois de 60% da coluna (os sabores cedem; a borda aberta cabe inteira).
  const xtra = rule(read("../features/novo-pedido/novo-pedido-montagem.css"), ".npm-xtra");
  assert.match(xtra, /max-height: 60%/);
  assert.match(xtra, /min-height: 0/);
  assert.match(xtra, /overflow-y: auto/);
  assert.doesNotMatch(xtra, /flex: none/, "os grupos menores voltaram a nao encolher (cortam as opcoes)");
  assert.equal(rolagensProibidas(".np-cart .np-lines.npk-lines { overflow-y: auto; }").length, 0);
  // O pagamento da comanda so rola no ultimo caso: o total e o botao final ficam fora dele, a doca
  // inteira nunca rola e as linhas guardam duas inteiras (bancada de 13/11/2026).
  const comandaCss = read("../features/novo-pedido/novo-pedido-comanda.css");
  assert.match(rule(comandaCss, ".npk-pay"), /overflow-y: auto/);
  assert.match(rule(comandaCss, ".npk-pay"), /overflow-x: hidden/);
  assert.match(rule(comandaCss, ".np-cart .np-lines.npk-lines:has(.npk-ln)"), /min-height: 8rem/);
  assert.doesNotMatch(rule(comandaCss, ".npk-dock"), /overflow/, "a doca inteira rola (o botao final sairia)");
  assert.equal(rolagensProibidas(".npk-dock { overflow-y: auto; }").length, 1, "a doca inteira rolaria");
  assert.equal(rolagensProibidas("@media (min-width: 1280px) { .np-modal[data-novo] .npc-rail { overflow-y: auto; } }").length, 0);
});

test("movimento reduzido: so fade (e o modo leve do Mac tambem)", () => {
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /animation-name: np-fade !important/);
  assert.match(css, /html\[data-ros-power="lite"\] \.np-modal\.ds-modal/);
  assert.match(css, /@keyframes np-fade \{\s*from \{\s*opacity: 0;\s*\}\s*\}/);
});

test("abas atras das capacidades: entrega e mesa so aparecem para quem pode", () => {
  assert.match(controller, /\.\.\.\(abilities\.delivery \? \(\["entrega"\] as const\) : \[\]\)/);
  assert.match(controller, /\.\.\.\(abilities\.table \? \(\["mesa"\] as const\) : \[\]\)/);
  assert.match(controller, /const canReceive = abilities\.receive;/);
});

test("mensagens operacionais curtas (proxy de 2 linhas a 360 px)", () => {
  const LIMIT = 110;
  // Toda secao do arquivo e medida (uma secao nova entra sozinha), os dois
  // idiomas tem as mesmas, e as que a regra do dono vigia nao podem sumir:
  // uma secao renomeada, reindentada ou sem fim nunca passa calada (52).
  const sectionsOf = (source) => [...source.matchAll(/\n {4}([a-zA-Z]+): \{/g)].map((match) => match[1]);
  const watched = ["missing", "submit", "receive", "pay", "banner", "entrega", "mesa", "cart", "landed", "held", "notice"];
  assert.deepEqual(sectionsOf(enUS), sectionsOf(ptBR), "pt-BR e en-US com secoes diferentes");
  for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
    const sections = sectionsOf(source);
    for (const section of watched) assert.ok(sections.includes(section), `${name}: secao ${section} ausente`);
    for (const section of sections) {
      const at = source.indexOf(`\n    ${section}: {`);
      assert.ok(at >= 0, `${name}: secao ${section} ausente`);
      const end = source.indexOf("\n    },", at);
      assert.ok(end > at, `${name}: secao ${section} sem fim`);
      let counted = 0;
      for (const [, text] of source.slice(at, end).matchAll(/:\s*"([^"]+)"/g)) {
        counted += 1;
        assert.ok(text.length <= LIMIT, `${name} ${section}: "${text}" tem ${text.length}`);
      }
      assert.ok(counted > 0, `${name} ${section}: nenhuma mensagem medida`);
    }
  }
});

test("arquivos novos sem acento (nem em comentario) e sem texto cru no JSX", () => {
  for (const path of NEW_SOURCES) {
    const source = read(path);
    assert.doesNotMatch(source, /[áâãàéêíóôõúçÁÂÃÀÉÊÍÓÔÕÚÇ]/, path);
    if (path.endsWith(".tsx")) {
      for (const [, text] of source.matchAll(/>\s*([^<>{}\n]*?)\s*</g)) {
        assert.doesNotMatch(text, /[A-Za-z]{2,}\s+[A-Za-z]{2,}/, `${path}: "${text}"`);
      }
    }
  }
});

test("ladrilho estreito: o valor desce para baixo do nome na pagina toda (nunca corta palavra)", () => {
  const catalog = read("../features/novo-pedido/ui/Catalog.tsx");
  const model = read("../features/novo-pedido/model/catalog-model.ts");
  // Pela largura do texto: a primeira palavra ao lado do valor, e o nome lado a lado em ate 3 linhas.
  assert.match(model, /if \(measure\.name\(words\[0\]\) > beside - 1\) return true;/);
  assert.match(model, /return lineCount\(words, measure\.name, beside, inner\) > TILE\.lines;/);
  // Decidido junto com a divisao da pagina (N7: nunca misturado na pagina).
  assert.match(catalog, /const below = current\.below;/);
  assert.match(catalog, /data-below=\{below \? "" : undefined\}/);
  // Lado a lado o nome contorna o valor (so a 1a linha estreita), como no prototipo.
  assert.match(rule(css, ".np-tile .np-nm"), /display: inline;/);
  assert.match(rule(css, ".np-grid[data-below] .np-tile .np-nm"), /-webkit-line-clamp: 3/);
  assert.match(rule(css, ".np-tile .np-r2-below .np-amt"), /float: none/);
});

test("18 (M9): o ladrilho tem a altura do conteudo; a conta da pagina usa os numeros da folha", () => {
  // A linha da grade cresce com o maior ladrilho; so a pagina cheia estica.
  assert.match(rule(css, ".np-grid"), /grid-auto-rows: auto;\s*align-content: start;/);
  assert.match(rule(css, ".np-grid[data-full]"), /height: 100%;\s*align-content: stretch;/);
  assert.doesNotMatch(css, /--np-tile-h/);
  // TILE (catalog-model): respiro 10/11 + borda = 23, nome 16 x 1,2, linha de baixo 22 + 4, minimo 52.
  const model = read("../features/novo-pedido/model/catalog-model.ts");
  assert.match(model, /pad: 23,\s*side: 28,\s*line: 19\.2,\s*meta: 26,\s*lines: 3,\s*min: 52,/);
  assert.match(rule(css, ".np-tile"), /min-height: 52px;\s*padding: 10px 12px 11px 14px;/);
  assert.match(rule(css, ".np-tile .np-r1"), /font-size: 1rem;\s*line-height: 1\.2;/);
  assert.match(rule(css, ".np-tile .np-r2"), /min-height: 22px;/);
  assert.match(rule(css, ".np-tile .np-tx"), /gap: 4px;/);
  assert.match(rule(css, ".np-tile.np-row"), /min-height: 48px;\s*padding: 6px 10px 6px 14px;/);
});

test("dicas de tecla so no modo teclado (como o prototipo)", () => {
  assert.match(rule(css, ".np-kbd"), /display: none/);
  assert.match(rule(css, ".np-modal[data-kbd] .np-kbd"), /display: inline-grid/);
  const keys = read("../features/novo-pedido/hooks/use-modal-keys.ts");
  assert.match(keys, /if \(!MODIFIER_KEYS\.has\(event\.key\)\) dialog\.setAttribute\("data-kbd", ""\)/);
  assert.match(keys, /document\.addEventListener\("pointerdown", onPointer, true\)/);
});

test("pizza: sabores em linhas de 44 px ou mais (o nome inteiro, M7), tamanho numa linha e borda em colunas", () => {
  const builder = read("../features/novo-pedido/ui/Builder.tsx");
  assert.match(rule(css, ".np-flavors"), /grid-auto-rows: minmax\(44px, auto\);\s*gap: 5px;/);
  assert.match(builder, /const FLAVOR_ROW = 44;\s*const FLAVOR_GAP = 5;/);
  // O nome do sabor escolhido nunca sai cortado em 1 linha com reticencia.
  assert.doesNotMatch(css, /\.np-flavor\[data-half\] \.np-fx b/);
  assert.doesNotMatch(rule(css, ".np-fx b"), /line-clamp|ellipsis|overflow/);
  assert.match(rule(css, ".np-fx"), /line-height: 1\.2;/);
  assert.match(rule(css, ".np-pz .np-pzsize"), /flex-direction: row;/);
  // As opcoes vao na grade medida (option-layout), e nao na de 92 px fixos.
  assert.match(rule(css, ".np-opts.np-optgrid"), /grid-template-columns: repeat\(var\(--np-opt-cols, 1\), minmax\(0, 1fr\)\);/);
  assert.match(rule(css, ".np-split button"), /min-height: 44px;/);
});

/* --------------------------------- W3 ----------------------------------- */

const entregaCss = read("../features/novo-pedido/entrega/novo-pedido-entrega.css");
const step = read("../features/novo-pedido/entrega/ClienteEntrega.tsx");

test("W3: o passo da entrega e o mapa chegam sob demanda, so com o canal Entrega", () => {
  assert.match(modal, /const ClienteEntrega = retryableLazyComponent\(\(\) => import\("\.\/entrega\/ClienteEntrega"\)\);/);
  assert.doesNotMatch(modal, /^import [^;]* from "\.\/entrega\//m);
  assert.match(step, /import "\.\/novo-pedido-entrega\.css";/);
  assert.match(step, /import \{ AddressMiniMap \} from "\.\.\/\.\.\/\.\.\/components\/delivery\/AddressMiniMap";/);
});

test("W3: a folha do passo e da casa: tokens, 44 px, sem rolagem, movimento reduzido", () => {
  assert.doesNotMatch(entregaCss, /#[0-9a-fA-F]{3,8}/);
  assert.doesNotMatch(entregaCss, /rgba?\(|hsla?\(|gradient\(/);
  assert.doesNotMatch(entregaCss, /overflow(?:-[xy])?:\s*(?:auto|scroll)/);
  assert.doesNotMatch(entregaCss, /font-size:\s*\d+px/);
  for (const selector of [".np-check", ".np-recent-i"]) {
    assert.match(rule(entregaCss, selector), /min-height: 44px/, selector);
  }
  assert.match(rule(css, ".np-prog-back"), /min-height: 44px/);
  assert.match(rule(css, ".np-who-sum"), /min-height: 48px/);
  const reduced = entregaCss.slice(entregaCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /animation-name: np-fade !important/);
});

test("W3: A1/A2: cada ramo e um elemento so, com chave estavel", () => {
  // A busca e o cartao do endereco nunca convivem; o numero e um ramo proprio.
  assert.match(step, /\{place \? <AddressCard key=\{`card:\$\{place\.id\}`\} address=\{address\} frozen=\{frozen\} \/> : <AddressSearch key="search" frozen=\{frozen\} \/>\}/);
  assert.match(step, /<NumberRow key="num"/);
  assert.match(step, /<ApproxBox key="apx"/);
  // A linha de etapas troca de forma com chave propria.
  assert.match(modal, /key=\{`prog-\$\{onClient \? "client" : "items"\}`\}/);
});

test("W3: M2: o resumo do cliente mora so na sacola", () => {
  // A barra de passos (abaixo de 1280 px). A folha da Comanda viva
  // (`ClientSheet`) segue o prototipo aprovado: o rodape dela diz "Nome · rua".
  const progress = modal.slice(modal.indexOf("function Progress()"), modal.indexOf("function ClientSheet("));
  assert.doesNotMatch(progress, /customer\./, "a linha de etapas repete o cliente");
  const sacola = read("../features/novo-pedido/ui/Sacola.tsx");
  // Entrega, mesa e (no largo) retirada: o resumo; o lugar de editar e o passo 1.
  assert.match(
    sacola,
    /draft\.channel === "entrega" \? \(\s*<QuemPede \/>\s*\) : draft\.channel === "mesa" \? \(\s*<QuemMesa \/>\s*\) : draft\.channel === "retirada" && np\.mode === "wide" \? \(\s*<QuemRetira \/>\s*\) : \(\s*<Who \/>\s*\)/,
  );
});

test("W3: fora da area: liberar so com a permissao; sem ela, o aviso de gerente", () => {
  assert.match(step, /\{np\.outOfRangeAllowed \? \(\s*<button type="button" className="np-btn" data-v="ghost" onClick=\{np\.act\.forceOut\}>/);
  assert.match(step, /t\(np\.ui\.outForbidden \? "novoPedido\.entrega\.outForbidden" : "novoPedido\.entrega\.managerOnly"\)/);
  assert.match(step, /id="np-out-first"[^>]*onClick=\{np\.act\.toPickup\}/);
  // S3: com o recurso anunciado vale a chave do servidor; sem ele, a de antes.
  assert.match(
    controller,
    /const outOfRangeAllowed = \(outOfRangeServer \? abilities\.outOfRangeServer : abilities\.outOfRange\) && !ui\.outForbidden;/,
  );
});

test("W3: R5: a rua encolhe sem cortar palavra e o numero fica", () => {
  const bits = read("../features/novo-pedido/ui/bits.tsx");
  assert.match(bits, /const options = streetCandidates\(street\);/);
  assert.match(bits, /<span ref=\{streetRef\}>\{pick\}<\/span>\s*\{tail\}/);
});

test("W3: observacao do item e da entrega so com o servidor que as guarda", () => {
  // So o servidor CONHECIDO decide (sem contato o envio com nota espera).
  assert.match(controller, /const deliveryNote = intakeState === "known" && intake\.features\.includes\(INTAKE_FEATURE\.deliveryNote\);/);
  assert.match(controller, /const itemNotes = intakeState === "known" && intake\.features\.includes\(INTAKE_FEATURE\.itemNotes\);/);
  const payload = read("../features/novo-pedido/model/payload.ts");
  // A3: o corte da nota e por ponto de codigo, no teto da porta (200); o Falta
  // ja barrou o que nao cabe na nota da comanda (`deliveryNoteRoom`).
  assert.match(payload, /\.\.\.\(ctx\.deliveryNote && note \? \{ note: Array\.from\(note\)\.slice\(0, DELIVERY_NOTE_MAX\)\.join\(""\) \} : \{\}\)/);
  assert.match(payload, /if \(ctx\.itemNotes && itemNote\) item\.notes = itemNote\.slice\(0, 140\);/);
});

/* --------------------------------- W3 (ajuste) --------------------------- */

test("W3: a cotacao pronta nunca troca o passo; so o foco anda, e nunca tira o foco de um campo", () => {
  const after = controller.slice(controller.indexOf("const afterQuote = useCallback("), controller.indexOf("const runQuote = useCallback("));
  // So o Enter de quem pediu para seguir com a taxa calculando leva aos itens
  // quando ela chega (revisao da Mesa, 19); a resposta sozinha, nunca.
  const gesture = /if \(asked && named\) \{\s*setUi\(\{ tab: "menu", view: "menu" \}\);\s*focus\("#np-search"\);\s*return;\s*\}/;
  assert.match(after, gesture, "o pedido de seguir do Enter mudou de forma");
  assert.doesNotMatch(after.replace(gesture, ""), /setUi\(/, "a cotacao pronta troca o passo sozinha");
  assert.match(after, /active\.matches\("input, textarea, select, \[contenteditable\]"\)\) return;/);
});

/* --------------------------------- W4 ----------------------------------- */

const mesaCss = read("../features/novo-pedido/mesa/novo-pedido-mesa.css");
const mesaPanel = read("../features/novo-pedido/mesa/MesaPanel.tsx");
const client = read("../features/novo-pedido/api/novo-pedido-client.ts");

test("W4: a mesa chega sob demanda, so com o canal Mesa; o salao nao e mais destino", () => {
  assert.match(modal, /const MesaPanel = retryableLazyComponent\(\(\) => import\("\.\/mesa\/MesaPanel"\)\);/);
  assert.doesNotMatch(modal, /^import [^;]* from "\.\/mesa\//m);
  assert.match(mesaPanel, /import "\.\/novo-pedido-mesa\.css";/);
  assert.doesNotMatch(controller, /kind: "handoff"/);
  assert.doesNotMatch(controller, /holdDraft\(current\);\s*else dropDraft\(ownerRef\.current, current\.key\);\s*finish\(\{ kind: "handoff"/);
});

test("W4: a folha da mesa e da casa: tokens, 44 px, sem rolagem, movimento reduzido", () => {
  assert.doesNotMatch(mesaCss, /#[0-9a-fA-F]{3,8}/);
  assert.doesNotMatch(mesaCss, /rgba?\(|hsla?\(|gradient\(/);
  assert.doesNotMatch(mesaCss, /overflow(?:-[xy])?:\s*(?:auto|scroll)/);
  assert.doesNotMatch(mesaCss, /font-size:\s*\d+px/);
  assert.match(rule(mesaCss, ".np-table"), /min-height: 44px/);
  // Sem faixa vazia (M1): no lado, o cartao ocupa a coluna inteira, como no
  // prototipo (`.np-s1-mesa .np-s1-side .np-tdetail`), na proporcao 3:2.
  assert.match(rule(mesaCss, ".np-mesa"), /grid-template-columns: minmax\(0, 3fr\) minmax\(0, 2fr\);/);
  // Em 1024 (largo ate 1100 px), metade a metade como no prototipo
  // (2d-modal.css: "a conta da mesa um pouco mais larga").
  assert.match(
    mesaCss,
    /@media \(max-width: 1100px\) \{\s*\.np-modal\[data-mode="wide"\] \.np-mesa \{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/,
  );
  assert.match(rule(mesaCss, ".np-mesa-side .np-tdetail"), /flex: 1 1 auto;/);
  // Em pe, a grade e o lado dividem a altura do passo ao meio, so pela altura
  // (nunca pelo conteudo): escolher a mesa nao reorganiza a grade, e uma faixa
  // em cima tira das duas metades (a altura fixa em vh deixava a grade com 16 px).
  const portrait = rule(mesaCss, ".np-mesa.np-mesa-one");
  assert.match(portrait, /grid-template-rows: minmax\(0, 1fr\) minmax\(0, 1fr\);/);
  assert.doesNotMatch(portrait, /vh|auto/);
  assert.doesNotMatch(mesaCss, /\.np-mesa-one \.np-mesa-side \{/, "o lado em pe nao tem altura propria");
  // A gramatica do cartao da Tela de Tudo: borda de 1 px e a barra de 3 px recuada.
  assert.match(rule(mesaCss, ".np-tdetail"), /border: 1px solid var\(--ros-border\);/);
  assert.doesNotMatch(rule(mesaCss, ".np-tdetail"), /border-left: 4px/);
  assert.match(rule(mesaCss, ".np-tdetail::before"), /inset: 8px auto 8px 0;\s*width: 3px;/);
  // A4: o nome quebra em ate 2 linhas, sem reticencias; o item alheio sai inteiro.
  const name = rule(mesaCss, ".np-tlines li > span");
  assert.match(name, /-webkit-line-clamp: 2;/);
  assert.doesNotMatch(name, /nowrap|ellipsis/);
  assert.match(rule(mesaCss, ".np-tlines-full li > span"), /-webkit-line-clamp: none;/);
  // Contraste: o subtexto do ladrilho tingido usa a cor forte do tom; a
  // escolhida com o foco do teclado ganha o anel inteiro.
  assert.match(rule(mesaCss, '.np-table[data-tone="kitchen"] small'), /color: var\(--ros-info-strong\);/);
  assert.match(rule(mesaCss, '.np-table[data-tone="call"] small'), /color: var\(--ros-warning-strong\);/);
  assert.match(rule(mesaCss, '.np-table[aria-checked="true"]:focus-visible'), /box-shadow: var\(--ros-focus-ring\);/);
  const reduced = mesaCss.slice(mesaCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /animation-name: np-fade !important/);
  // O modo leve espelha o reduzido: todo seletor do bloco reduzido aparece no leve.
  const reducedBlock = reduced.slice(0, reduced.indexOf("\n}\n"));
  const reducedSelectors = [...reducedBlock.matchAll(/^\s+(\.[^,{]+?)\s*[,{]/gm)].map((match) => match[1].trim());
  assert.ok(reducedSelectors.length >= 3, "o bloco reduzido mudou de forma");
  for (const selector of reducedSelectors) {
    assert.ok(mesaCss.includes(`html[data-ros-power="lite"] ${selector}`), `o modo leve nao cobre ${selector}`);
  }
});

test("W4: as rotas de verdade, uma chave por passo; o envio nunca usa api.sendOrder", () => {
  assert.match(client, /apiFetch<\{ id: string \}>\(`\/table-sessions\/open`, \{ method: "POST", token, body, idempotencyKey \}\)/);
  assert.match(client, /apiFetch<Order>\(`\/orders`, \{ method: "POST", token, body: \{ tableSessionId \}, idempotencyKey \}\)/);
  assert.match(client, /apiFetch<Order>\(`\/orders\/\$\{orderId\}\/items`, \{ method: "POST", token, body, idempotencyKey \}\)/);
  assert.match(client, /apiFetch<Order>\(`\/orders\/\$\{orderId\}\/send`, \{ method: "PATCH", token, body, idempotencyKey \}\)/);
  // 64: a reabertura tambem leva a chave (o servidor exige em toda escrita).
  assert.match(client, /apiFetch<\{ id: string; status: string \}>\(`\/bills\/\$\{billId\}\/resume`, \{ method: "PATCH", token, idempotencyKey \}\)/);
  // M2-1/M2-2: a conta vem de `GET /bills/session/:id` (com o pago e as
  // cobrancas) e a chave dela esta no roteador do tempo real.
  assert.match(client, /apiFetch<SessionBill>\(`\/bills\/session\/\$\{tableSessionId\}`, \{ token \}\)/);
  const router = read("../realtime/realtime-query-router.ts");
  const tableKeys = router.slice(router.indexOf("const tableKeys = ["), router.indexOf("];", router.indexOf("const tableKeys = [")));
  assert.match(tableKeys, /"table-session-bill"/, "a conta da mesa do novo pedido saiu do tempo real");
  assert.match(controller, /queryKey: \["table-session-bill", sessionId\]/);
  const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const source of [controller, client, mesaPanel].map(code)) {
    assert.doesNotMatch(source, /api\.sendOrder|api\.createOrder|api\.addOrderItem|api\.openTableSession|api\.resumeBill/);
  }
  const mesaModel = read("../features/novo-pedido/model/mesa.ts");
  assert.match(mesaModel, /return note \? \{ note \} : \{\};/);
  assert.doesNotMatch(code(mesaModel), /brandId/);
  for (const step of ["open", "resume", "order", "item", "send"]) {
    assert.match(controller, new RegExp(`mesaIdentity\\("${step}", start,`), step);
  }
});

test("W4: conta pedida trava (M3) e reabrir e so intencao; sem a permissao, o aviso de quem reabre", () => {
  assert.match(mesaPanel, /id="np-reopen" onClick=\{np\.act\.reopenBill\}/);
  assert.match(mesaPanel, /t\("novoPedido\.mesa\.managerOnly"\)/);
  assert.match(modal, /aria-disabled=\{blocked \? "true" : undefined\}/);
  const reopen = controller.slice(controller.indexOf("reopenBill: () => {"), controller.indexOf("keepBill: () => {"));
  assert.doesNotMatch(reopen, /resumeTableBill/, "reabrir saiu na hora, nao ao lancar");
  assert.match(ptBR, /resumeFailed: "Não deu para reabrir a conta\. Nada foi lançado\."/);
  assert.match(ptBR, /reopenedNoItems: "A conta da mesa \{\{code\}\} continua reaberta, mas os itens não entraram\."/);
});

/* --------------------- revisao W0-W3: o pouso nos hosts -------------------- */

test("revisao 25/28: as duas telas pousam o novo pedido sem relogio (o comportamento mora em landing-line e orders-landing)", () => {
  const tudo = read("../features/tudo/TudoScreen.tsx");
  const close = tudo.slice(tudo.indexOf("<NovoPedidoModal"), tudo.indexOf("</DialogPresence>", tudo.indexOf("<NovoPedidoModal")));
  assert.match(close, /actions\.land\(`order:\$\{outcome\.orderId\}`, outcome\.tone, outcome\.feedback\)/);
  assert.doesNotMatch(close, /actions\.say\(/, "o pouso da Tela de Tudo voltou para o relogio do say");
  assert.match(tudo, /useLandingSeen\(actions\.landed, sheet\?\.kind === "detail" \? sheet\.key : null, actions\.clearLanding\)/);
  // "Pedido criado" (Comanda viva): o onCreated pousa o mesmo pouso na hora e NAO fecha o modal.
  const created = close.slice(close.indexOf("onCreated={"));
  assert.ok(created.startsWith("onCreated={"), "a Tela de Tudo nao passou o onCreated");
  assert.match(created, /actions\.land\(`order:\$\{outcome\.orderId\}`, outcome\.tone, outcome\.feedback\)/);
  assert.doesNotMatch(created, /setNovoPedido\(null\)/, "o onCreated da Tela de Tudo fecha o modal");
});

/* ------------- revisao da Comanda viva: alvo e movimento da comanda ------------- */

test("Comanda viva: o -/+ da linha tem 44 px de alvo; o acender do Falta e as transicoes tem par de movimento reduzido e lite", () => {
  const comandaCss = read("../features/novo-pedido/novo-pedido-comanda.css");
  assert.match(rule(comandaCss, ".npk-sb"), /height: 44px/, "o -/+ da linha abaixo de 44 px");
  assert.match(rule(comandaCss, ".npk-st"), /height: 46px/, "a moldura do -/+ espreme o botao (44 + a borda)");
  const reduced = comandaCss.slice(comandaCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.npk-flash \{\s*animation: none;/, "o acender do Falta sem par de movimento reduzido");
  assert.match(comandaCss, /html\[data-ros-power="lite"\] \.npk-flash \{\s*animation: none;/, "o acender do Falta sem par lite");
  assert.match(reduced, /\.npk \.np-payopt \{\s*transition: none;/);
  assert.match(comandaCss, /html\[data-ros-power="lite"\] \.npk \.np-payopt \{\s*transition: none;/);
});
