/**
 * OS SCRIPTS DE `public/` SAEM MINIFICADOS NO `dist`.
 *
 * O Vite copia `public/` byte a byte: o que entra ali nao passa pelo bundler.
 * Para imagem e fonte isso e o certo. Para `3ds.js` (o unico script de la
 * hoje) significava publicar 7,5 kB em que quase tudo e o comentario que
 * explica a defesa contra a moldura de phishing: 2.920 B brotli, contra 520 B
 * do mesmo codigo minificado. E esse byte conta no orcamento de JS da loja
 * (`performance-budget.test.mjs` soma TODO `.js` do `dist`).
 *
 * O FONTE CONTINUA LEGIVEL E E ELE QUE SE TESTA. `public/3ds.js` segue com o
 * comentario inteiro (e com as linhas que `release-capabilities.ts` cita). O
 * build troca so a copia do `dist`, pela saida do mesmo minificador do bundle
 * (Oxc, via `vite`), e `3ds-challenge-origin.test.mjs` roda cada cenario nas
 * DUAS versoes e exige o mesmo desfecho — alem de conferir que o `dist`
 * contem exatamente o que esta funcao produz.
 *
 * SCRIPT CLASSICO, NAO MODULO: `3ds.html` carrega `<script src>` sem
 * `type="module"`. Por isso `module: false`, e o nivel de topo nao e
 * renomeado (num script classico ele seria global; o `3ds.js` vive inteiro
 * dentro de uma IIFE, mas a regra fica certa para o proximo arquivo).
 *
 * MORA NA RAIZ DO APP, como `html-head-hints.mjs`: e codigo de build, nao do
 * navegador, e `src/` e o grafo que vai para o navegador.
 */
import { minifySync } from "vite";

/**
 * O alvo de sintaxe: o mesmo `build.target` do bundle (`vite.config.ts`),
 * dentro da politica de navegadores do `package.json`. O minificador so pode
 * ENCURTAR usando sintaxe que esse alvo aceita.
 */
export const PUBLIC_SCRIPT_TARGET = "es2022";

/**
 * @param {string} fileName nome do arquivo, so para as mensagens de erro
 * @param {string} source o script como esta em `public/`
 * @returns {string} o mesmo script, minificado
 */
export function minifyPublicScript(fileName, source) {
  const result = minifySync(fileName, source, {
    module: false,
    compress: { target: PUBLIC_SCRIPT_TARGET },
    mangle: { toplevel: false },
  });
  if (result.errors.length > 0) {
    // Build que publica o script cru por causa de um erro de parse esconderia
    // o erro; build que falha mostra.
    throw new Error(
      `public/${fileName}: ${result.errors.map((error) => error.message).join("; ")}`,
    );
  }
  return result.code;
}
