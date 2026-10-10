/*
 * TESTE ORFAO TRAZIDO PARA A SUITE (auditoria de testes, item 12, fase 0).
 *
 * O teste de `normalizeLegacyCursorPage` mora ao lado do modulo, em
 * `components/integrations/legacy-cursor-page.test.mjs` — fora do glob
 * `./src/lib/*.test.mjs` que o `pnpm --filter web test` e o gate rodam. Ele
 * passava, mas nada o executava. Mover o arquivo quebraria o import relativo
 * `./legacy-cursor-page.js`; importa-lo daqui registra os casos na suite sem
 * tocar nele.
 */
import "../components/integrations/legacy-cursor-page.test.mjs";
