import assert from "node:assert/strict";
import { brotliCompressSync, constants } from "node:zlib";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const DIST = fileURLToPath(new URL("./dist/", import.meta.url));

/**
 * DOIS ORÇAMENTOS DE JS, E NÃO UM.
 *
 * Até 17/08/2026 havia um só, `js: 90 KiB`, somando TODOS os `.js` do `dist`.
 * Isso estava certo enquanto a loja era um pacote único: total e entrada eram o
 * mesmo número. Deixou de estar no dia em que as três telas de depois da escolha
 * (`CheckoutScreen` 970 linhas, `AddressStep` 982, `DoneScreen` 822 — 2.774 no
 * total) passaram a ser carregadas sob demanda.
 *
 * A partir daí, somar tudo mede a coisa errada. Medido na divisão:
 *
 *   antes (pacote único) ..... entrada 91.907 B  ·  total 91.907 B
 *   depois (dividido) ........ entrada 84.647 B  ·  total 96.207 B
 *
 * A ENTRADA — o que alguém que abriu o link no Instagram espera para ver o
 * primeiro produto — caiu 7.260 B (7,9%). O TOTAL subiu 4.300 B, que é o custo
 * de ter três pedaços em vez de um. Com um orçamento só de soma, essa troca
 * REPROVA: o gate puniria exatamente a mudança que deixou a loja mais rápida
 * para a maioria, que abre, olha o preço e fecha a aba sem nunca pedir.
 *
 * Por isso agora são dois números com propósitos diferentes:
 *
 *   `entry`  o que decide o LCP. É o número que importa, e o teto dele é MAIS
 *            APERTADO que os 90 KiB de antes — 88 KiB. O gate ficou mais rígido
 *            onde dói, não mais frouxo.
 *   `total`  a proteção antiga contra crescimento sem freio, agora aplicada à
 *            soma dos pedaços. Sem ele, dividir viraria uma desculpa para
 *            empurrar peso para fora da entrada sem ninguém contar.
 *
 * A entrada é identificada pelo prefixo `index-`, que é como o Vite nomeia o
 * chunk do `entryFileNames` padrão. Se esse nome mudar, o teste falha em vez de
 * medir zero — ver a asserção logo abaixo.
 */
/*
 * TETOS REVISADOS EM 27/08/2026, POR DECISÃO DO DONO, para a repaginada v3.
 *
 * A regra "split or remove code before raising a budget" continua valendo
 * para crescimento acidental; o que mudou é o PRODUTO: a loja ganhou um
 * sistema de movimento, telas com mais estrutura e (nas ondas seguintes)
 * agendamento e multi-pedido. O dono escolheu pagar esse peso — por escrito,
 * na sessão de 27/08 — e os números abaixo são o tamanho da escolha, não um
 * "subiu porque estourou":
 *
 *   entry  88 → 112 KiB   (+24 KiB para orquestração de UI; ainda ~1s de
 *                          parse num Android mediano em 4G)
 *   total 104 → 152 KiB   (folga para os chunks lazy crescerem junto)
 *   css    40 →  72 KiB   (a repaginada é CSS-primeiro de propósito — é o
 *                          byte mais barato: comprime ~6:1)
 *   fonts        mantido  (as duas famílias self-hosted bastam; terceira
 *                          família continua proibida)
 */
/*
 * TETO DE DESENVOLVIMENTO DA CAMPANHA "LOJA APP v5" (29/09/2026, POR DECISAO
 * DO DONO — plano 09-plan-v1 §5 D1).
 *
 * A loja ganha onze telas novas (produto, montador, sacola, cartao, avaliar,
 * pedidos, cupons, conta, entrar, etapas do checkout, acompanhamento
 * redesenhado) e em 29/09 sobravam 167 bytes de folga no orcamento de
 * entrada. Medido: ~3,2–3,5 B Brotli por linha de fonte, ou ~30–35 KB de JS
 * para as 9–10 mil linhas previstas. Nao ha como pagar isso com o teto de
 * 27/08 e nao ha nada para tirar da entrada sem tocar o trilho congelado de
 * pagamento (`serve.mjs`, `vite.config.ts`).
 *
 * Por isso os numeros abaixo sao um TETO DE DESENVOLVIMENTO, e nao o tamanho
 * final da loja — a frase da decisao: "teto de desenvolvimento; a PR final
 * reaperta para medido + 8 KiB". Depois da onda 2a a medicao e refeita e o
 * numero rediscutido; a ULTIMA PR da campanha baixa `totalJs` para o medido
 * mais 8 KiB, para a catraca voltar a morder.
 *
 *   entry 112 → 128 KiB   a ENTRADA continua sendo o numero que importa
 *   total 152 → 256 KiB   folga para as telas novas, TODAS em chunk proprio
 *   css    72 →  96 KiB   a v5 e CSS-primeiro como a v3 foi
 *   fonts        mantido  terceira familia continua proibida
 *
 * DUAS REGRAS acompanham o teto, e as duas sao cobradas em revisao de PR:
 *
 *   1. TODA TELA MENOS A HOME E UM CHUNK PROPRIO (lazy), e o nome do chunk e
 *      afirmado NESTE arquivo na MESMA PR que cria a tela — nao antes (um
 *      nome pre-registrado e uma asserçao que passa sem provar nada) e nao
 *      depois (a PR seguinte herdaria uma tela que ja viaja na entrada). O
 *      teste "as telas de depois da escolha nao viajam no chunk de entrada"
 *      abaixo e o modelo: cada onda acrescenta os seus nomes la.
 *   2. A ENTRADA (Home) CRESCE NO MAXIMO 12 KiB Brotli ao longo da campanha
 *      inteira — de 81.427 B (onda 0) para no maximo 93.715 B. O teto de 128 e a
 *      margem de erro da medicao, nao licenca para chegar la.
 */
// Reparação e conclusão de escopo v5 (30/09/2026), revisão do coordenador.
// O fechamento anterior mediu 212.970 B e limitou total a 221.162 (+8 KiB).
// Depois dele o dono exigiu conta real telefone+senha/email, agenda CRUD,
// carteira PSP e Clube completo; estas funções estavam ausentes/incompletas.
// O candidato mede 238.333 B Brotli Q11, incluindo courier inalterado 34.828 B.
// Agrupar dicionários lazy conta/pedido reduziu 2.789 para 2.527 B (-262), sem
// levar telas à Home ou retirar verificações. Total agora medido +8 KiB =246.525.
// Home continua 92.065 <=93.715 B, entrada+preloads 117.054 B; os testes lazy
// e de folhas referenciadas seguem obrigatórios. Decisão e provas em
// DESIGN-PARITY-REPAIR.md; esta revisão não aumenta o limite inicial da campanha.
// Delta final (ordem dos chips e recusa de salvamento): total238.499, Home91.839,
// entrada+preloads116.828 B. O teto aprovado246.525 permanece, com8.026 B de margem.
//
// REAPERTO DE 02/10/2026 (decisao D7 do dono: "reapertar", no lugar de aceitar
// o teto folgado). A main medida (6a7196bd, dist hermetico) ja estourava os
// dois numeros: Home 94.503 > 93.715 e total 246.907 > 246.525. Este reparo:
//   - Home: a captura da mesa e as regras do fechamento sairam da entrada
//     (`table-lifecycle` virou `import()` de verdade; os modulos congelados e
//     a mesa do boot foram para o `store-core` pre-carregado) — 92.909 B;
//   - total: entrou o cupom que atravessa login/cadastro/modalidade (estado
//     conferindo/recusado/aplicado na sacola e no checkout, saida do 422 e a
//     lista de cupons com a elegibilidade da conta, ~+3,3 KB) e sairam 38
//     chaves de dicionario sem uso (-422 B). Medido: 250.455 B (entrada +
//     preloads 121.146 B, contra 120.220 na main).
// O TOTAL NAO SOBE AQUI (integracao da onda R0, 02/10/2026). O agente da loja
// propos "medido + 1 KiB" (251.479), mas isso e SUBIR o teto aprovado em 4.954
// B, e a decisao D7 do dono foi REAPERTAR, nao aceitar teto novo — regra da
// casa: teto nao sobe para passar. Fica o aprovado (246.525) e este teste
// REPROVA ate o dono decidir, por escrito, entre (a) pagar os ~3,9 KB do cupom
// que atravessa o cadastro (entao: 250.455 + 1024, com a decisao citada aqui)
// ou (b) uma onda de corte que traga o total para baixo de 246.525. Relatorio:
// auditoria/loja-app-v5/correcoes-20261002/r0-gate.md.
//
// DECISAO DO ORQUESTRADOR, 02/10/2026, sob a autorizacao geral do dono no
// mesmo dia ("te dou autorizacao para fazer tudo isso e o que precisar"):
// opcao (a), TEMPORARIA. O cupom do cliente novo sumia no cadastro e a loja
// cobrava cheio em silencio — segurar essa correcao por uma onda de corte de
// ~16 KB minificados deixaria os clientes reais sem o cupom por mais horas.
// Medido no fim da R0 (com as correcoes das tres revisoes): 251.401 B; teto =
// medido + 1 KiB. A DIVIDA TEM DONO E PRAZO: a onda R3 (loja vs design: codigo
// e CSS mortos m19, App.tsx m18, entrada m16) devolve >= 4.876 B e este numero
// VOLTA para 238_333 + 8 * 1024 (246.525) na mesma PR.
//
// ONDA R3, 03/10/2026 — A CATRACA DESCE PARA O MEDIDO, SEM MARGEM. Decisao do
// dono de 02/10/2026 (adendo do plano r3-plan.md, item 3): "se, com os cortes,
// o total ficar acima de 246.525 B, a R3 entra BAIXANDO o teto para o medido
// (+0, nunca sobe) e o restante do corte vai para uma R3b". Medido na arvore
// da R3 (os tres agentes, build hermetico, Brotli 11): 252.333 B no merge da
// R1+R2 (8a4c7355) -> 248.612 B (-3.721): agendamento fora da loja (C9),
// entrada por SMS (C3), rotulos dos schemas (C4), "Pedidos anteriores" da
// gaveta (C5), espaco reservado da onda 0 (C6), miudos (C8) e a varredura de
// cobertura (A1: copia-e-cola antigo do DoneScreen, `openingHours` sem
// leitor). Faltam 2.087 B para o 246.525: ficam para a R3b, com o portal do
// motoboy (34,7 KB no total, fora da varredura desta onda) como primeiro alvo.
// O numero e o medido EXATO; o integrador o substitui pelo da etapa 47 no SHA
// final (o Brotli dos nomes de pedaco varia ~+-200 B de um SHA para outro),
// sempre para baixo do anterior (251_401 + 1024).
//
// INTEGRACAO DA R3 (03/10/2026): a arvore final (A+B+C mais o polimento das
// "duas linhas", que encurtou as frases da loja) mede 247.975 B no SHA atual.
// Mas o build hermetico GRAVA o commit no bundle (`VITE_APP_COMMIT`) e os nomes
// dos pedacos carregam hash: a MESMA arvore, construida com 12 SHAs diferentes,
// mediu de 247.902 a 248.097 B (amplitude 195 B; recibo
// auditoria/loja-app-v5/correcoes-20261002/r3-gate-js-budget.txt). Um teto no
// valor de UM SHA reprovaria por sorteio o SHA do merge, e "teto nao sobe"
// deixaria o merge preso por ruido. Por isso o teto e o PIOR medido desses 12
// SHAs — o medido desta arvore, sem margem inventada, e 515 B abaixo do teto da
// R3 (248.612). A volta a 246.525 segue na R3b (faltam ~1,5 KB), e la cabe
// tirar o ruido da propria medida (normalizar commit e hashes antes do Brotli).
//
// CORRETOR DA R3 (03/10/2026, revisao de engenharia E1): o teto DESCE de novo,
// para o medido da arvore final, pelo mesmo metodo. As correcoes das tres
// revisoes somam -9 B no SHA atual (247.975 -> 247.966: sai a prop
// `rejectedTransaction` do fechamento; entram o foco do cupom vencido, as
// condicoes sem quebra do boas-vindas, `doneViewFor` e frases). A mesma arvore,
// construida com 12 SHAs diferentes, mediu de 247.752 a 247.983 B (amplitude
// 231 B; recibo auditoria/loja-app-v5/correcoes-20261002/r3-final-js-budget.txt).
// O teto e o PIOR medido: 247.983, 114 B abaixo do anterior. Nao e margem: e o
// ruido do SHA, medido. Se o SHA do merge cair acima dele (~7% das vezes, com
// media 247.876 e desvio ~73 B), a saida e refazer o commit (outro SHA) —
// NUNCA subir esta linha. O ruido passa para a proxima PR ate a R3b
// normalizar o commit e os hashes antes do Brotli.
const LIMITS = {
  entryJs: 128 * 1024,
  totalJs: 247_983,
  css: 96 * 1024,
  fonts: 120 * 1024,
};
const HOME_BASELINE_BROTLI = 81_427;

function filesUnder(path) {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const child = join(path, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

const brotli = (file) =>
  brotliCompressSync(readFileSync(file), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
  }).byteLength;

test("bundle publico respeita budgets de JS, CSS e fontes", (context) => {
  if (!existsSync(DIST)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const files = filesUnder(DIST);
  const scripts = files.filter((file) => extname(file) === ".js");

  const entryFiles = scripts.filter((file) =>
    basename(file).startsWith("index-"),
  );
  // Sem esta guarda, uma troca de `entryFileNames` faria a entrada medir 0 e o
  // orcamento mais importante passaria a aprovar qualquer coisa em silencio.
  assert.equal(
    entryFiles.length,
    1,
    `esperava exatamente um chunk de entrada "index-*.js", achei ${entryFiles.length}`,
  );

  const entryJs = brotli(entryFiles[0]);
  const html = readFileSync(join(DIST, "index.html"), "utf8");
  const preloads = [...html.matchAll(/<link\s+rel="modulepreload"[^>]+href="\/assets\/([^"]+)"/g)]
    .map((match) => join(DIST, "assets", match[1]));
  const startupJs = entryJs + preloads.reduce((sum, file) => sum + brotli(file), 0);
  const totalJs = scripts.reduce((sum, file) => sum + brotli(file), 0);
  context.diagnostic(`Brotli Q11: entrada ${entryJs} B; entrada + preloads ${startupJs} B; JS total ${totalJs} B`);
  const css = files
    .filter((file) => extname(file) === ".css")
    .reduce((sum, file) => sum + brotli(file), 0);
  const fontBytes = files
    .filter((file) => /\.(?:woff2?|ttf|otf)$/i.test(file))
    .reduce((sum, file) => sum + readFileSync(file).byteLength, 0);

  assert.ok(
    entryJs <= LIMITS.entryJs,
    `JS de ENTRADA Brotli ${entryJs} > ${LIMITS.entryJs} — e o que o cliente espera para ver o cardapio`,
  );
  assert.ok(entryJs <= HOME_BASELINE_BROTLI + 12 * 1024,
    `entrada ${entryJs} > ${HOME_BASELINE_BROTLI + 12 * 1024} — Home cresceu além dos 12 KiB da campanha`);
  assert.ok(
    totalJs <= LIMITS.totalJs,
    `JS TOTAL Brotli ${totalJs} > ${LIMITS.totalJs}`,
  );
  assert.ok(css <= LIMITS.css, `CSS Brotli ${css} > ${LIMITS.css}`);
  assert.ok(fontBytes <= LIMITS.fonts, `fontes ${fontBytes} > ${LIMITS.fonts}`);
});

test("as telas de depois da escolha nao viajam no chunk de entrada", (context) => {
  /*
   * A DIVISAO PRECISA CONTINUAR EXISTINDO.
   *
   * Um `import` estatico acidental em qualquer lugar da arvore do cardapio
   * desfaz tudo: o Rollup funde o modulo de volta na entrada, os pedidos
   * continuam funcionando, nenhum teste reclama, e a loja volta a pesar 92 KB
   * sem que ninguem perceba. Ja aconteceu uma vez com `EMPTY_ADDRESS_FORM`, que
   * e um VALOR e por isso arrastava as 982 linhas do `AddressStep` junto.
   *
   * Contar os pedacos e o jeito barato de garantir que a divisao sobreviveu.
   */
  if (!existsSync(DIST)) {
    assert.notEqual(process.env.MENU_ARTIFACT_REQUIRED, "1", "dist obrigatorio ausente");
    context.skip("dist ausente; rode o perfil obrigatorio para validar o build");
    return;
  }
  const names = filesUnder(DIST)
    .filter((file) => extname(file) === ".js")
    .map((file) => basename(file));

  for (const screen of [
    "ProductScreen", "BuilderScreen", "CartScreen", "CheckoutScreen",
    "AddressStep", "CardPaymentForm", "DoneScreen", "PixScreen",
    "TrackingScreen", "RateScreen", "OrdersScreen", "CouponsScreen",
    "AccountScreen", "LoginScreen", "TableCheckoutScreen",
    "StoreInfoDrawer", "CaptchaDialog",
    // Onda R1 (02/10/2026): o aviso de privacidade 2026-10-02 (texto longo,
    // so nas folhas de conta, entrada e fechamento) e um pedaco proprio; o
    // `BagDrawer` saiu (gaveta que nada abria desde a sacola v5).
    "PrivacyNotice",
  ]) {
    assert.ok(
      names.some((name) => name.startsWith(`${screen}-`)),
      `${screen} deixou de ter chunk proprio — algum import estatico o puxou de volta para a entrada`,
    );
  }
});

/*
 * DIVIDIR CSS NAO PODE VIRAR FOUC.
 *
 * `cssCodeSplit` passou a `true` em 02/09/2026 (PERF-003). Com ele ligado, o
 * Vite emite uma folha por chunk — e o modo de falhar e mudo: uma folha
 * emitida que NINGUEM carrega nao quebra teste nenhum, nao aparece no
 * orcamento (ela conta bytes de arquivo, nao de rede) e so se manifesta como
 * meio segundo de tela sem estilo na cara do cliente.
 *
 * A regra: toda folha do `dist` tem de ser referenciada por alguem — pelo
 * `<link>` do HTML (a da entrada) ou pelo nome dentro de um chunk de JS (as
 * das telas lazy, que o `__vitePreload` do Vite carrega junto do chunk).
 */
test("toda folha emitida tem quem a carregue", (context) => {
  if (!existsSync(DIST)) {
    if (process.env.MENU_ARTIFACT_REQUIRED === "1") {
      assert.fail("dist ausente depois da fase build-storefront");
    }
    context.skip("dist ausente; o gate de build mede o artefato gerado");
    return;
  }
  const files = filesUnder(DIST);
  const sheets = files.filter((file) => extname(file) === ".css");
  assert.ok(sheets.length > 0, "nenhuma folha no dist — o build mudou de forma");

  // Os documentos: `index.html` (a loja) e `courier.html` (o Portal do
  // Motoboy, construido a parte — ver `vite.courier.config.ts`). Cada um
  // liga a propria folha; um HTML novo sem folha ligada apareceria aqui como
  // folha orfa, que e o defeito que este teste existe para pegar.
  const carriers = files
    .filter((file) => extname(file) === ".js" || extname(file) === ".html")
    .map((file) => readFileSync(file, "utf8"));

  for (const sheet of sheets) {
    const name = basename(sheet);
    assert.ok(
      carriers.some((source) => source.includes(name)),
      `${name} nao e carregada por HTML nem por chunk — meio segundo de tela sem estilo`,
    );
  }
});
