/*
 * TESTES ORFAOS DO FERRAMENTAL DE TESTE DA API (auditoria de testes, item 12,
 * fase 0).
 *
 * `services/api/test/atomic-jest-reporter.test.mjs` e
 * `services/api/test/db-suite-runtime.test.mjs` provam o reporter atomico do
 * Jest e o runner de banco descartavel (`run-db-suite.mjs`) — o caminho por
 * onde a suite de integracao do gate roda. Nenhum runner os executava: o Jest
 * da API so pega `*.spec.ts`, e `node --test` nunca apontou para
 * `services/api/test`. Eles resolvem `pg` e os modulos vizinhos relativos a
 * propria pasta, entao ficam onde estao e sao importados daqui, que ja esta no
 * glob `scripts/tests/*.test.mjs` do gate.
 */
import "../../services/api/test/atomic-jest-reporter.test.mjs";
import "../../services/api/test/db-suite-runtime.test.mjs";
