import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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
 * Medido em 02/09/2026, com o painel construido: a folha do entry tinha
 * 437.331 bytes crus / 73.501 em gzip, e ela desce em TODA rota — quem abre a
 * cozinha paga o CSS do caixa, do estoque e das entregas antes do primeiro
 * quadro. As folhas de rota ja saem separadas (`FloorSection-*.css`,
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
});

/**
 * Teto do CSS do entry em gzip. Medido, nao arbitrado: 73.823 bytes em
 * 02/09/2026 (a conversao para rem custou 322 bytes sobre os 73.501 de antes).
 * A META do plano e 40 KiB — este teto e a catraca que impede a volta, nao a
 * meta. So desce.
 */
const TETO_ENTRY_CSS_GZIP = 76 * 1024;

function folhasDoGrafoEstatico() {
  const alcancados = new Set();
  const folhas = new Set();
  const fila = [join(src, "main.tsx")];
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
     * repositorio importa componente. Medido em 03/09/2026: sem o segundo
     * padrao o caminhador via 55 modulos e 16 folhas; com ele ve 79 e 17.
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
              relative(app, resolve(dirname(modulo), especificador)).replaceAll(
                "\\",
                "/",
              ),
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
  const gzip = gzipSync(readFileSync(join(assets, entrada[0]))).length;
  assert.ok(
    gzip <= TETO_ENTRY_CSS_GZIP,
    `CSS do entry em ${gzip} bytes gzip, acima do teto de ${TETO_ENTRY_CSS_GZIP}. Tire folha do grafo estatico do main.tsx — nunca suba o teto.`,
  );
});
