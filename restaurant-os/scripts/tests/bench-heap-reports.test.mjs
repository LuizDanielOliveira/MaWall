/*
 * TESTES ORFAOS DOS RELATORIOS DE BENCH E DE HEAP (auditoria de testes, item
 * 12, fase 0).
 *
 * `scripts/lib/bench-report.test.mjs` e
 * `scripts/lib/heap-snapshot-summary.test.mjs` moram ao lado dos modulos que
 * provam, fora do glob `scripts/tests/*.test.mjs` do gate — passavam, mas nada
 * os executava. Importa-los daqui os poe na suite sem mexer nos imports
 * relativos deles.
 */
import "../lib/bench-report.test.mjs";
import "../lib/heap-snapshot-summary.test.mjs";
