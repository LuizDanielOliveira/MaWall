import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * A MONTAGEM GUARDADA (Quadro de 11/11/2026; segue igual na folha da Comanda viva, 13/11/2026).
 *
 * Sair da montagem com algo feito (sabor, opcao, observacao ou quantidade) nao
 * perde a pizza: ela fica no rascunho como "Montando". O pedido nao sai com
 * montagem guardada. As respostas estao escritas em literal.
 */
const held = loadComponent("features/novo-pedido/model/held-build.ts");
const rules = loadComponent("features/novo-pedido/model/rules.ts");
const { newDraft, reduceDraft } = loadComponent("features/novo-pedido/model/draft.ts");
const B = loadComponent("features/novo-pedido/model/board-layout.ts");
const MENUS = JSON.parse(readFileSync(new URL("./test-support/quadro/cardapios.json", import.meta.url), "utf8"));

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const base = () => newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 1_000, key: "k1" });
const build = (over = {}) => ({
  productId: "pz",
  editKey: null,
  fromConferir: false,
  qty: 1,
  note: "",
  picks: {},
  pizza: null,
  sizeId: null,
  hint: null,
  tried: false,
  seeded: true,
  page: 0,
  flavorQuery: "",
  openedAt: 0,
  ...over,
});
const pizza = (flavors = [null, null]) => ({ half: "meio", flavors, active: 0 });

test("montagem comecada: sabor, opcao, observacao ou quantidade contam; o tamanho-base sozinho nao", () => {
  assert.equal(held.buildHasContent(null), false);
  assert.equal(held.buildHasContent(build()), false, "montagem vazia");
  assert.equal(held.buildHasContent(build({ pizza: pizza(), sizeId: "grande" })), false, "so o tamanho-base que veio sozinho");
  assert.equal(held.buildHasContent(build({ pizza: pizza([null, "calabresa"]) })), true, "metade 2");
  assert.equal(held.buildHasContent(build({ pizza: pizza(["calabresa", null]) })), true, "metade 1");
  assert.equal(held.buildHasContent(build({ note: "sem cebola" })), true, "(1).6a observacao antes do sabor");
  assert.equal(held.buildHasContent(build({ note: "   " })), false, "observacao em branco");
  assert.equal(held.buildHasContent(build({ qty: 2 })), true, "(1).6a quantidade antes do sabor");
  assert.equal(held.buildHasContent(build({ picks: { borda: { cheddar: 1 } } })), true, "opcao da faixa");
  assert.equal(held.buildHasContent(build({ picks: { borda: {} } })), false, "grupo sem nada");
});

test("guardar e retomar devolvem a montagem igual (ja semeada, sem edicao, busca limpa)", () => {
  const open = build({ qty: 2, note: "sem cebola", picks: { borda: { cheddar: 1 } }, pizza: pizza(["calabresa", "quatro"]), sizeId: "grande", flavorQuery: "cal", tried: true });
  const kept = held.heldOf(open, "Pizza Tradicional Grande", "h1");
  assert.deepEqual(kept, {
    key: "h1",
    productId: "pz",
    name: "Pizza Tradicional Grande",
    qty: 2,
    note: "sem cebola",
    picks: { borda: { cheddar: 1 } },
    pizza: pizza(["calabresa", "quatro"]),
    sizeId: "grande",
  });
  const back = held.buildOfHeld(kept, 42);
  // D2/R2: volta com a mesma chave (nao duplica ao guardar de novo); na
  // retomada o que foi guardado E conteudo (a quantidade tambem): qty0 = 1.
  assert.deepEqual(back, build({ qty: 2, qty0: 1, fromHeld: true, holdKey: "h1", note: "sem cebola", picks: { borda: { cheddar: 1 } }, pizza: pizza(["calabresa", "quatro"]), sizeId: "grande", openedAt: 42 }));
});

test("o rascunho guarda, devolve no lugar (Desfazer) e tira a montagem; congelado nao guarda", () => {
  const a = held.heldOf(build({ note: "a" }), "A", "a");
  const b = held.heldOf(build({ note: "b" }), "B", "b");
  const c = held.heldOf(build({ note: "c" }), "C", "c");
  let draft = reduceDraft(base(), { type: "hold", build: a });
  draft = reduceDraft(draft, { type: "hold", build: b });
  assert.deepEqual(draft.held.map((item) => item.key), ["a", "b"]);
  draft = reduceDraft(draft, { type: "hold", build: c, index: 0 });
  assert.deepEqual(draft.held.map((item) => item.key), ["c", "a", "b"], "o Desfazer volta no mesmo lugar");
  draft = reduceDraft(draft, { type: "hold", build: { ...a, note: "a2" } });
  // A mesma chave (a retomada que mudou, R2) nao duplica e fica no MESMO lugar.
  assert.deepEqual(draft.held.map((item) => `${item.key}:${item.note}`), ["c:c", "a:a2", "b:b"], "a mesma chave nao duplica nem muda de lugar");
  draft = reduceDraft(draft, { type: "unhold", key: "b" });
  assert.deepEqual(draft.held.map((item) => item.key), ["c", "a"]);
  assert.equal(reduceDraft(draft, { type: "unhold", key: "zz" }), draft, "chave que nao existe nao muda nada");
  const sent = { ...draft, submit: { ...draft.submit, state: "sending" } };
  assert.equal(reduceDraft(sent, { type: "hold", build: b }), sent, "enviando: o rascunho congelado nao muda");
});

test("com montagem guardada o pedido nao sai: 'terminar ou descartar'; e o rascunho tem conteudo", () => {
  const line = { key: "l1", productId: "coca", name: "Coca", qty: 1, modifiers: [], summary: "", note: "", unitCents: 1800, baseCents: 1800 };
  const one = { ...base(), lines: [line] };
  assert.equal(rules.missing(one, { canReceive: true }), null);
  const withHeld = reduceDraft(one, { type: "hold", build: held.heldOf(build({ note: "x" }), "Pizza", "h") });
  assert.deepEqual(rules.missing(withHeld, { canReceive: true }), { code: "finishHeld", count: 1, focus: "lines" });
  assert.equal(rules.hasContent(base()), false);
  assert.equal(rules.hasContent(reduceDraft(base(), { type: "hold", build: held.heldOf(build({ qty: 2 }), "Pizza", "h") })), true, "so a montagem guardada ja e conteudo (o X poe em espera)");
  // A montagem aberta continua vindo antes da guardada.
  assert.deepEqual(rules.missing(withHeld, { canReceive: true, building: "Pizza" }), { code: "finishBuild", name: "Pizza", focus: "build" });
});

test("(3).11 a busca do sabor: o nome que COMECA com o termo vem antes, mesmo depois no cadastro; descricao e mais fraca", () => {
  const { searchBoard } = B;
  const opts = [
    { id: "brocolis", name: "Brocolis com bacon", desc: "brocolis e alho", available: true },
    { id: "lombo", name: "Lombo", desc: "lombo e bacon", available: true },
    { id: "bacon", name: "Bacon", desc: "mussarela e bacon", available: true },
  ];
  const found = searchBoard(opts, "bacon", false);
  assert.equal(found.best, "bacon", "o Enter escolhe o que comeca com o nome");
  assert.deepEqual(found.name, ["brocolis", "bacon"]);
  assert.deepEqual(found.desc, ["lombo"]);
  assert.equal(searchBoard(opts, "alho", false).best, "brocolis", "so pela descricao tambem acha");
});

test("a linha 'Montando' tem a altura das outras (2 linhas, nunca encolhe) para a sacola guardar 4 linhas a vista", async () => {
  const { readFile } = await import("node:fs/promises");
  // Mora na casca (o modal sempre a carrega): a guardada acima de 1280 aparece tambem abaixo.
  const css = await readFile(new URL("../features/novo-pedido/novo-pedido-casca.css", import.meta.url), "utf8");
  const rule = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `sem a regra ${selector}`);
    return css.slice(at, css.indexOf("}", at));
  };
  assert.match(rule(".np-line.np-held-line"), /flex: none/);
  assert.match(rule(".np-line.np-held-line"), /min-height: 52px/);
  assert.match(rule(".np-held-nm"), /font: 650 0\.8125rem\/1\.2 /, "a linha Montando segue a fonte do sistema (rem)");
  assert.doesNotMatch(rule(".np-held-nm"), /ellipsis|line-clamp|nowrap/, "o nome inteiro, sem reticencia");
});

test("a barra de cima do desenho novo (>= 1280 px) tem 72 px, como o #np-head do prototipo", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../features/novo-pedido/novo-pedido-casca.css", import.meta.url), "utf8");
  const at = css.indexOf(".np-modal.ds-modal[data-novo] .np-head {");
  assert.ok(at >= 0, "sem a regra da barra de cima");
  assert.match(css.slice(at, css.indexOf("}", at)), /min-height: 72px[^}]*padding-top: 10px[^}]*padding-bottom: 10px/);
});

test("nem o cardapio nem a montagem medem texto no canvas (o button do painel re-declara -0,01em)", async () => {
  const { readFile } = await import("node:fs/promises");
  const sheet = async (path) => (await readFile(new URL(path, import.meta.url), "utf8")).replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");
  const styles = await sheet("../styles.css");
  // A causa: todo `button` (o ladrilho e a linha do quadro sao botoes) volta a -0,01em, por cima do que herdaria.
  assert.match(styles, /\nbutton,\ninput,\nselect,\ntextarea \{[^}]*letter-spacing: -0\.01em/);
  const ruleOf = (css, selector) => {
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    return blocks
      .filter(([, head]) => head.split(",").map((part) => part.trim()).includes(selector))
      .map(([, , body]) => body)
      .join("\n");
  };
  void ruleOf;
  // A folha da montagem (Comanda viva, 13/11/2026) nao mede texto no canvas:
  // o nome quebra pela folha. O Quadro, que media, saiu inteiro.
  const montagem = await readFile(new URL("../features/novo-pedido/ui/Montagem.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(montagem, /text-measure|textWidth|boardCandidates|faixaLayout/, "a folha voltou a medir texto no canvas");
  // O cardapio em cartoes (Comanda viva, 13/11/2026) nao mede texto no canvas: o
  // nome quebra pela folha (2 linhas). As regras do encaixe do cardapio sairam.
  const cardapio = await sheet("../features/novo-pedido/novo-pedido-cardapio.css");
  assert.doesNotMatch(cardapio, /\.np-qnm|\.np-qpr|\.np-qpz/, "o encaixe do cardapio voltou");
});

test("D2 a quantidade que veio da busca ('2 x-burger') nao e conteudo; mudar a quantidade NA montagem e", () => {
  assert.equal(held.buildHasContent(build({ qty: 2, qty0: 2 })), false, "so a quantidade da busca virou montagem guardada");
  assert.equal(held.buildHasContent(build({ qty: 3, qty0: 2 })), true, "o + na montagem nao contou");
  assert.equal(held.buildHasContent(build({ qty: 1, qty0: 2 })), true, "o - na montagem nao contou");
  const back = held.buildOfHeld(held.heldOf(build({ qty: 3, qty0: 1, note: "x" }), "P", "k"), 0);
  assert.equal(back.holdKey, "k", "retomada perdeu a chave (guardaria em dobro)");
  // Na retomada o que foi guardado E conteudo (R2/B7): a partida volta a 1.
  assert.equal(back.qty0, 1);
});

test("abaixo de 1280 px a casca e a da producao; a barra de 72 px e so do desenho novo (sem quebra morta)", async () => {
  const { readFile } = await import("node:fs/promises");
  const read = async (name) => (await readFile(new URL(`../features/novo-pedido/${name}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const casca = await read("novo-pedido-casca.css");
  const montagem = await read("novo-pedido-montagem.css");
  const base = await read("novo-pedido.css");
  const block = (css, head) => {
    const at = css.indexOf(`${head} {`);
    assert.ok(at >= 0, `sem ${head}`);
    return css.slice(at, css.indexOf("}", at));
  };
  // A casca de < 1280 da main 7848e4af (sacola 464, altura ate 680), pelo sinal.
  const old = block(base, '.np-modal.ds-modal[data-mode="wide"]:not([data-novo])');
  assert.match(old, /--np-cart-w: 464px;/);
  assert.match(old, /width: calc\(100vw - 32px\);/);
  assert.match(old, /height: min\(680px, calc\(100dvh - 32px\)\);/);
  // Nenhum segundo corte: nada de @media de largura no lugar do sinal.
  assert.doesNotMatch(base + casca + montagem, /@media \((?:max|min)-width: 12[78]\dpx\)/);
  // A barra de 72 px so com o sinal; a quebra em 2 linhas (900-1250) saiu.
  assert.match(block(casca, ".np-modal.ds-modal[data-novo] .np-head"), /min-height: 72px/);
  assert.doesNotMatch(casca + montagem, /\[data-mode="wide"\] \.np-head/);
  assert.doesNotMatch(block(montagem, "\n.npm-h"), /flex-wrap/);
});

test("A5 a montagem preguicosa (folha e Builder) tem barreira local com 'Tentar de novo' e 'Voltar'; o pre-carregamento fica", async () => {
  const { readFile } = await import("node:fs/promises");
  const modal = (await readFile(new URL("../features/novo-pedido/NovoPedidoModal.tsx", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  assert.match(modal, /const buildBarrier = \(child: ReactNode\) => \(\s*<AjustesBoundary[\s\S]*?onBack=\{np\.act\.cancelBuild\}[\s\S]*?retry: "novoPedido\.quadro\.retry"[\s\S]*?<Suspense fallback=\{building\}>\{child\}<\/Suspense>/);
  assert.equal((modal.match(/buildBarrier\(<Builder \/>\)/g) ?? []).length, 2, "o Builder fora da barreira");
  assert.equal((modal.match(/buildBarrier\(<Montagem \/>\)/g) ?? []).length, 1, "a folha fora da barreira");
  assert.ok(!/<Suspense fallback=\{building\}>\s*<(?:Builder|Montagem|Quadro) \/>/.test(modal), "sobrou montagem sem barreira");
  assert.match(modal, /void \(np\.desenhoNovo \? loadMontagem\(\) : loadBuilder\(\)\)/, "o pre-carregamento saiu");
});

// Migrados de novo-pedido-quadro-encaixe.test.mjs (o encaixe por canvas saiu com a folha,
// 13/11/2026): o texto e a busca do sabor seguem vivos em model/board-layout.ts.
test("preco curto, prefixo comum e hifen inquebravel", () => {
  assert.equal(B.shortPrice(4700), "47");
  assert.equal(B.shortPrice(2999), "29,99");
  assert.equal(B.shortPrice(650), "6,50");
  assert.equal(B.shortPrice(123400), "1.234");
  assert.equal(B.commonPrefix(MENUS.bordas.map((o) => o.name)), "Massa Tradicional + Borda");
  assert.equal(B.commonPrefix(["Grande"]), "");
  assert.equal(B.glue("Camarão com Alho-poró"), "Camarão com Alho‑poró");
  assert.equal(B.glue("Coca-Cola 2 litros"), "Coca‑Cola 2 litros");
});

test("a busca do sabor nos 56 sabores reais: nome forte, descricao fraca, pula o pausado", () => {
  const sabores = MENUS.sabores;
  const s = B.searchBoard(sabores, "bacon", false);
  const nm = (id) => sabores.find((o) => o.id === id).name;
  assert.equal(nm(s.best), "Bacon");
  assert.deepEqual(s.name.map(nm), ["Bacon", "Brócolis com bacon"]);
  assert.ok(s.desc.length >= 10, "a descricao acha os outros");
  assert.equal(nm(B.searchBoard(sabores, "calab", false).best), "Calabresa 1");
  const p = B.searchBoard(sabores, "beringela", false);
  assert.equal(p.best, null);
  assert.equal(nm(p.bestPaused), "Beringela");
  assert.equal(B.searchBoard(sabores, "xyz", false).best, null);
  assert.equal(B.searchBoard(sabores, "  ", false).best, null);
  // sem acento e sem caixa
  assert.equal(nm(B.searchBoard(sabores, "BROCOLIS", false).best), "Brócolis com bacon");
});

test("J: numero final nunca orfao; travessao fica no fim da linha", () => {
  assert.equal(B.glue("Calabresa 1"), "Calabresa 1");
  assert.equal(B.glue("Batatinha cozida 1,2,3"), "Batatinha cozida 1,2,3");
  assert.equal(B.wordsOf(B.glue("Portuguesa 3")).length, 1, "uma palavra so");
  assert.ok(B.glue("Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores").includes(" - "));
  assert.ok(B.glue("Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores").includes("8 pedaços"));
});
