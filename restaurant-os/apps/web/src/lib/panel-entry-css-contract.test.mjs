import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const app = join(src, "..");

/**
 * O QUE O PAINEL BAIXA ANTES DE PINTAR O PRIMEIRO PIXEL.
 *
 * Medido em 03/09/2026, com o painel construido: a folha do entry tem 395.159
 * bytes crus / 66.690 em gzip (era 440.567 / 75.059 antes de as telas de
 * identidade e a Ajuda sairem do grafo estatico), e ela desce em TODA rota —
 * quem abre a cozinha paga o CSS do caixa, do estoque e das entregas antes do
 * primeiro quadro. As folhas de rota ja saem separadas (`FloorSection-*.css`,
 * `RoutesDeliveries-*.css`...), porque `cssCodeSplit` e `true` — o peso do
 * entry nao vem do split, vem de QUEM O GRAFO ESTATICO DO `main.tsx` alcanca.
 *
 * Este contrato fixa as duas metades dessa frase:
 *  1. `cssCodeSplit` continua ligado e declarado no vite do painel;
 *  2. o grafo estatico do entry alcanca EXATAMENTE as folhas desta lista, cada
 *     uma com o motivo escrito de por que ela e do aplicativo inteiro.
 *
 * A lista e o mecanismo. Um `import "./alguma-rota.css"` num modulo que o
 * shell ja carrega e invisivel na revisao — nao aparece em orcamento de rota,
 * nao quebra teste nenhum — e devolve a folha inteira para dentro do entry.
 * Aqui ele reprova, com o caminho na mensagem.
 */
export const FOLHAS_DO_ENTRY = Object.freeze({
  "src/design-system/v2/tokens.css":
    "tokens do design system V2: cor, escala tipografica, raio e sombra de todo o produto",
  "src/design-system/v2/foundations.css":
    "reset e elementos base do V2 (html, body, tipografia de elemento)",
  "src/design-system/v2/theme-transition.css":
    "transicao de tema; roda na troca claro/escuro em qualquer rota",
  "src/design-system/v2/design-100.css":
    "acabamento V2 sobre o substrato legado; nivela superficies em todas as telas",
  "src/design-system.css":
    "ponte de acabamento legado aplicada a paineis e cartoes do produto inteiro",
  "src/ui/components.css":
    "componentes do design system (ds-btn, ds-badge, ds-table, ds-tab) usados em toda rota",
  "src/styles.css":
    "substrato legado do painel: shell, trilho, topbar, tabelas e as telas que ainda nao migraram",
  "src/theme-ember.css": "pele Studio aplicada por cima do substrato, global",
  "src/theme-command.css":
    "pele do centro de comando e do mapa vivo, carregada com o shell",
  "src/auth/mfa-step-up.css":
    "modal de step-up: MfaStepUpProvider e montado em app/providers.tsx e abre sem clique anterior em qualquer rota autenticada, entao a folha nao pode viajar num chunk",
  "src/ui/components/toast.css":
    "ToastProvider e montado no shell (app/providers.tsx) e qualquer rota dispara aviso; sem a folha no entry o primeiro toast pintaria cru",
  "src/components/boot/restaurant-boot-screen.css":
    "tela de boot: e o que aparece ENQUANTO o resto carrega, logo nao pode depender de um chunk",
  "src/components/errors/safe-error-boundary.css":
    "fronteira de erro do aplicativo; precisa pintar quando o chunk da rota falhou",
  "src/components/layout/small-screen-gate.css":
    "aviso de tela pequena, avaliado no shell antes de escolher rota",
  "src/design-system/power-lite.css":
    "modo leve do Mac Intel (lib/power-mode.js): tira movimento infinito e desfoque de superficies de TODAS as telas, inclusive do shell e da topbar, e so casa com html[data-ros-power=lite] — num chunk de rota ele chegaria depois da animacao que existe para parar",
});

/**
 * Teto do CSS do entry em gzip. Medido, nao arbitrado, e apertado de 76 para
 * 68 KiB em 03/09/2026: o valor medido caiu de 75.059 para 66.690 bytes quando
 * as telas de identidade e a Ajuda sairam do grafo estatico. Deixar o teto
 * antigo devolveria 11 KiB de folga para uma folha que desce em TODA rota — o
 * mesmo erro que este contrato existe para impedir.
 *
 * O numero e o do `gzipSync` do Node (nivel padrao), que e o que este teste
 * mede; `gzip -9` da 65.398 no mesmo arquivo. O gate de bundle
 * (`scripts/check-web-bundle-budget.mjs`) tem o seu proprio teto, mais frouxo,
 * para o mesmo arquivo — este aqui e a catraca fina.
 *
 * Apertado de novo de 68 para 61 KiB em 19/10/2026: o substrato de cinco telas
 * (estoque, caixa, cardapio, adicionais e Sinapse) saiu do styles.css para
 * `components/<tela>/substrate.css`, e o medido caiu de 66.032 para 61.693
 * bytes. Entregas ficou na folha global: a folha dela e importada por 17
 * chunks, e com `strictExecutionOrder` o Rolldown a embrulha num chunk JS
 * proprio que entra no fecho estatico de `/app/delivery` e estourava o teto de
 * 400 KiB da rota (400,01 KiB medidos).
 *
 * Cada `substrate.css` so tem regras cujas classes existem apenas nos
 * componentes daquele dominio, todos fora do grafo estatico do main.tsx; cada
 * componente que cita uma delas importa a folha como PRIMEIRO import, para ela
 * continuar antes das folhas proprias da tela, como era na global. A ordem
 * interna foi preservada. Regras que empatam em especificidade com uma regra
 * que vinha depois delas (as peles, o resto do styles.css e as folhas das
 * telas) ficaram no styles.css: mudar de folha inverteria quem vence.
 *
 * A META do plano e 40 KiB. Este teto impede a volta, nao e a meta. So desce.
 */
const TETO_ENTRY_CSS_GZIP = 61 * 1024;

/**
 * O caminhador aceita entrada e raiz por parametro para que o teste de fixture
 * abaixo possa prova-lo num grafo minusculo e controlado. Em producao os dois
 * padroes sao o `main.tsx` do painel e a pasta do app.
 */
function folhasDoGrafoEstatico(entrada = join(src, "main.tsx"), raiz = app) {
  const alcancados = new Set();
  const folhas = new Set();
  const fila = [entrada];
  const resolver = (origem, especificador) => {
    if (!especificador.startsWith(".")) return null;
    const base = resolve(dirname(origem), especificador);
    for (const candidato of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ]) {
      if (existsSync(candidato) && statSync(candidato).isFile())
        return candidato;
    }
    return null;
  };

  while (fila.length > 0) {
    const modulo = fila.pop();
    if (alcancados.has(modulo)) continue;
    alcancados.add(modulo);
    // `import(...)` dinamico e a fronteira do chunk: neutralizamos o texto
    // para que o caminhador NAO o siga — e exatamente o que o Rollup faz.
    const fonte = readFileSync(modulo, "utf8").replace(
      /\bimport\s*\(/g,
      "IMPORT_DINAMICO(",
    );
    /*
     * DUAS ARESTAS, NAO UMA. `import ... from` e a obvia; `export ... from`
     * (o barril) e a que faltava — e o barril e exatamente como este
     * repositorio importa componente. Medido em 03/09/2026, no grafo de ENTAO
     * (telas de identidade ainda estaticas): sem o segundo padrao o caminhador
     * via 55 modulos e 16 folhas; com ele, 79 e 17. Na arvore de hoje, com as
     * telas de identidade e a Ajuda ja em chunk, os mesmos dois numeros sao 44
     * modulos / 13 folhas contra 65 / 14 — a folha de diferenca e a mesma, e e
     * uma so.
     * A folha que faltava era `ui/components/toast.css`, alcancada por
     * `ui/components/index.ts:15` (`export { ToastProvider } from "./Toast"`)
     * + `Toast.tsx:5` (`import "./toast.css"`) — a classe `ros-toast` ESTAVA
     * no `dist/assets/index-*.css` construido, sem chunk proprio, e mesmo
     * assim fora desta lista, com o contrato verde. Pior: um
     * `import "./kds/kds.css"` posto atras do barril (em `Badge.tsx`) tambem
     * passava, enquanto o MESMO import no `main.tsx` reprovava. O Rollup
     * segue re-export; o caminhador tem de seguir tambem, senao a garantia
     * so vale para o que nao entra por barril.
     */
    for (const padrao of [
      /(?:^|\n)\s*import\s+(?:[^'"]*?from\s*)?["']([^"']+)["']/g,
      /(?:^|\n)\s*export\s+(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/g,
    ]) {
      for (const achado of fonte.matchAll(padrao)) {
        const especificador = achado[1];
        if (especificador.endsWith(".css")) {
          if (especificador.startsWith(".")) {
            folhas.add(
              relative(
                raiz,
                resolve(dirname(modulo), especificador),
              ).replaceAll("\\", "/"),
            );
          }
          continue;
        }
        const alvo = resolver(modulo, especificador);
        if (alvo) fila.push(alvo);
      }
    }
  }
  return { folhas, modulos: alcancados.size };
}

test("o caminhador segue folha que so chega por re-export de barril", (t) => {
  /*
   * O DEFEITO QUE ESTE TESTE FIXA (03/09/2026). O caminhador seguia apenas
   * `import ... from`. Folha alcancada por `export ... from` — um barril
   * `index.ts` que re-exporta o componente — ficava invisivel para ele, e o
   * contrato passava VERDE com a folha dentro do entry construido. Foi o que
   * aconteceu com `ui/components/toast.css`.
   *
   * A fixture reproduz exatamente essa forma, e nada mais: a entrada nao cita
   * a folha, so o barril; o barril nao importa nada, so RE-EXPORTA. Com o
   * caminhador antigo o resultado e uma lista vazia.
   */
  const raiz = mkdtempSync(join(tmpdir(), "contrato-entry-css-"));
  t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "barril"));
  mkdirSync(join(raiz, "caixa"));
  writeFileSync(
    join(raiz, "entrada.tsx"),
    'import { Aviso } from "./barril";\nexport const raiz = Aviso;\n',
  );
  writeFileSync(
    join(raiz, "barril", "index.ts"),
    'export { Aviso } from "../caixa/Aviso";\nexport * from "../caixa/cores";\n',
  );
  writeFileSync(
    join(raiz, "caixa", "Aviso.tsx"),
    'import "./aviso.css";\nexport const Aviso = () => null;\n',
  );
  writeFileSync(
    join(raiz, "caixa", "cores.ts"),
    'import "./cores.css";\nexport const cores = 1;\n',
  );
  writeFileSync(
    join(raiz, "caixa", "aviso.css"),
    ".aviso {\n  color: red;\n}\n",
  );
  writeFileSync(
    join(raiz, "caixa", "cores.css"),
    ".cores {\n  color: blue;\n}\n",
  );

  const { folhas } = folhasDoGrafoEstatico(join(raiz, "entrada.tsx"), raiz);
  assert.deepEqual(
    [...folhas].sort(),
    ["caixa/aviso.css", "caixa/cores.css"],
    "o caminhador tem de seguir `export { x } from` e `export * from` — sem isso qualquer folha atras de um barril escapa deste contrato inteiro",
  );
});

test("a folha do toast chega ao entry, e o contrato a ve", () => {
  // Ate 12/11/2026 esta era a prova viva do defeito acima: `toast.css` so
  // entrava por `ui/components/index.ts` (`export { ToastProvider } from
  // "./Toast"`). Desde entao `app/providers.tsx` importa `../ui/components/Toast`
  // direto (o barril prendia componentes de rota na entrada; ver
  // panel-entry-barrel-contract.test.mjs) e nenhuma folha do entry depende
  // mais de re-export: a prova de que o caminhador segue barril e a fixture
  // acima. Aqui fica a folha que o shell monta em toda rota.
  const { folhas } = folhasDoGrafoEstatico();
  assert.ok(
    folhas.has("src/ui/components/toast.css"),
    "o caminhador parou de seguir re-export: `toast.css` esta no CSS do entry construido e sumiu da medicao",
  );
});

test("o vite do painel declara cssCodeSplit ligado", () => {
  // Sem os comentarios: o proprio bloco explicativo cita o `cssCodeSplit:
  // false` da loja publica, e casar com a prosa faria o contrato reprovar a
  // documentacao em vez da configuracao.
  const vite = readFileSync(join(app, "vite.config.ts"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  const declaracao = vite.match(/cssCodeSplit\s*:\s*(true|false)/);
  assert.ok(
    declaracao,
    "vite.config.ts do painel precisa declarar `cssCodeSplit` — herdar o padrao deixa a decisao invisivel na revisao",
  );
  assert.equal(
    declaracao[1],
    "true",
    "desligar cssCodeSplit devolve TODA folha de rota para a folha unica do entry",
  );
});

test("so as folhas da lista chegam ao entry pelo grafo estatico", () => {
  const { folhas } = folhasDoGrafoEstatico();
  const permitidas = new Set(Object.keys(FOLHAS_DO_ENTRY));
  const intrusas = [...folhas].filter((f) => !permitidas.has(f)).sort();
  assert.deepEqual(
    intrusas,
    [],
    "folha de rota alcancada por import ESTATICO do entry — ela passa a pesar em toda rota:\n" +
      intrusas.join("\n"),
  );
  const sumidas = [...permitidas].filter((f) => !folhas.has(f)).sort();
  assert.deepEqual(
    sumidas,
    [],
    "a lista guarda folha que o entry nao alcanca mais; apague a entrada:\n" +
      sumidas.join("\n"),
  );
});

test("cada folha do entry tem motivo escrito de ser do aplicativo inteiro", () => {
  for (const [folha, motivo] of Object.entries(FOLHAS_DO_ENTRY)) {
    assert.ok(
      existsSync(join(app, folha)),
      `a lista aponta para folha inexistente: ${folha}`,
    );
    assert.ok(
      motivo.length > 40,
      `folha do entry sem motivo escrito: ${folha}`,
    );
  }
});

test("o CSS do entry construido cabe no teto medido", (t) => {
  const assets = join(app, "dist", "assets");
  if (!existsSync(assets)) {
    // Sem `pnpm --filter @restaurant-os/web build` nao ha o que medir. O gate
    // de bundle (scripts/check-web-bundle-budget.mjs) cobre o caso construido
    // no CI; aqui o teste nao inventa um numero.
    t.diagnostic("dist ausente: medicao do entry pulada");
    return;
  }
  const entrada = readdirSync(assets).filter((nome) =>
    /^index-[^.]+\.css$/.test(nome),
  );
  assert.equal(
    entrada.length,
    1,
    `esperava uma folha de entry, achei ${entrada.length}`,
  );
  /*
   * Com a segunda entrada (app do dono, 24/11/2026) o que as duas importam
   * (os tokens do design system) sai numa folha compartilhada que o
   * `index.html` declara ao lado da `index-*.css`. Ela continua sendo CSS de
   * entrada do painel: soma aqui, senao o teto afrouxaria sem decisao.
   */
  const declaradas = (documento) => {
    const caminho = join(app, "dist", documento);
    if (!existsSync(caminho)) return [];
    return [...readFileSync(caminho, "utf8").matchAll(/rel="stylesheet"[^>]*\bhref="\/assets\/([^"]+\.css)"/g)].map(
      (match) => match[1],
    );
  };
  const doDono = new Set(declaradas("dono.html"));
  const compartilhadas = declaradas("index.html").filter(
    (nome) => nome !== entrada[0] && doDono.has(nome),
  );
  const gzip = [entrada[0], ...compartilhadas].reduce(
    (soma, nome) => soma + gzipSync(readFileSync(join(assets, nome))).length,
    0,
  );
  assert.ok(
    gzip <= TETO_ENTRY_CSS_GZIP,
    `CSS do entry em ${gzip} bytes gzip, acima do teto de ${TETO_ENTRY_CSS_GZIP}. Tire folha do grafo estatico do main.tsx — nunca suba o teto.`,
  );
});
