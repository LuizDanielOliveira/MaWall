# Jornadas complementares — medidas locais

One excluded warmup per cell. p95 uses nearest rank: with five repetitions it is the maximum. Missing Event Timing remains null and is never assigned zero. Initial navigation/server instruction/history return are not input interactions. DOM/ARIA/proxy and network-inclusive total are separate.

A aprovação funcional do runner não transforma todo tempo total em latência local nem prova INP de campo, paint ou aplicativos físicos. Interações sem entrada Event Timing permanecem ausentes. Os cenários de falha são provas separadas, sem mistura nos percentis.

| Jornada / gesto | API ms | n | DOM med/p95 | Corpo→DOM med/p95 | Event Timing med/p95 (n; ausentes) | Maior long task |
|---|---:|---:|---:|---:|---:|---:|
| task / open-task-navigation | 0 | 5 | 87.8/111.6 | 16.2/20.8 | —/— (0; 5) | 0.0 |
| task / open-agora | 0 | 5 | 16.7/17.8 | —/— | 16.0/16.0 (5; 0) | 0.0 |
| code / code-digit-1 | 0 | 5 | 7.8/8.1 | —/— | 16.0/24.0 (5; 0) | 0.0 |
| code / code-digit-2 | 0 | 5 | 0.9/1.0 | —/— | 16.0/16.0 (1; 4) | 0.0 |
| code / code-digit-3 | 0 | 5 | 0.7/0.9 | —/— | 20.0/24.0 (2; 3) | 0.0 |
| code / code-digit-4 | 0 | 5 | 0.9/1.1 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-5 | 0 | 5 | 0.7/1.1 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-6 | 0 | 5 | 0.7/1.3 | —/— | —/— (0; 5) | 0.0 |
| method / change-method | 0 | 5 | 9.0/11.3 | —/— | 24.0/24.0 (5; 0) | 0.0 |
| split / select-split | 0 | 5 | 8.4/9.1 | —/— | 24.0/32.0 (5; 0) | 0.0 |
| split / split-digit-1 | 0 | 5 | 5.5/5.7 | —/— | 16.0/32.0 (5; 0) | 0.0 |
| split / split-digit-2 | 0 | 5 | 0.7/0.9 | —/— | 16.0/16.0 (3; 2) | 0.0 |
| instruction / receive-server-instruction | 0 | 5 | 198.5/214.7 | 3.7/4.0 | —/— (0; 5) | 0.0 |
| return / report-return | 0 | 5 | 32.1/35.1 | 5.1/5.4 | 16.0/16.0 (5; 0) | 0.0 |
| receipt / open-run-receipt | 0 | 5 | 22.9/27.7 | 3.4/3.7 | 16.0/24.0 (5; 0) | 0.0 |
| navigation-back / navigation-back | 0 | 5 | 27.7/32.2 | 5.7/7.8 | —/— (0; 5) | 0.0 |
| task / open-task-navigation | 800 | 5 | 890.7/899.7 | 15.7/17.9 | —/— (0; 5) | 0.0 |
| task / open-agora | 800 | 5 | 17.3/18.3 | —/— | 32.0/40.0 (5; 0) | 0.0 |
| code / code-digit-1 | 800 | 5 | 6.8/8.2 | —/— | 16.0/16.0 (5; 0) | 0.0 |
| code / code-digit-2 | 800 | 5 | 0.9/0.9 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-3 | 800 | 5 | 0.7/0.7 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-4 | 800 | 5 | 0.9/1.1 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-5 | 800 | 5 | 0.8/0.9 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-6 | 800 | 5 | 0.8/1.1 | —/— | —/— (0; 5) | 0.0 |
| method / change-method | 800 | 5 | 8.4/8.9 | —/— | 16.0/24.0 (5; 0) | 0.0 |
| split / select-split | 800 | 5 | 8.8/10.0 | —/— | 16.0/24.0 (5; 0) | 0.0 |
| split / split-digit-1 | 800 | 5 | 5.0/5.8 | —/— | 16.0/16.0 (5; 0) | 0.0 |
| split / split-digit-2 | 800 | 5 | 0.7/1.1 | —/— | 16.0/16.0 (2; 3) | 0.0 |
| instruction / receive-server-instruction | 800 | 5 | 1602.1/1607.9 | 3.6/3.8 | —/— (0; 5) | 0.0 |
| return / report-return | 800 | 5 | 836.3/842.9 | 4.8/5.4 | 16.0/24.0 (5; 0) | 0.0 |
| receipt / open-run-receipt | 800 | 5 | 824.3/826.2 | 3.3/3.5 | 16.0/16.0 (5; 0) | 0.0 |
| navigation-back / navigation-back | 800 | 5 | 832.9/834.4 | 3.1/3.1 | —/— (0; 5) | 0.0 |
| task / open-task-navigation | 3000 | 5 | 3089.0/3102.5 | 14.8/16.7 | —/— (0; 5) | 0.0 |
| task / open-agora | 3000 | 5 | 17.8/19.1 | —/— | 32.0/40.0 (5; 0) | 0.0 |
| code / code-digit-1 | 3000 | 5 | 6.4/6.8 | —/— | 16.0/32.0 (5; 0) | 0.0 |
| code / code-digit-2 | 3000 | 5 | 0.8/0.9 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-3 | 3000 | 5 | 0.7/0.7 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-4 | 3000 | 5 | 0.8/0.8 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-5 | 3000 | 5 | 0.7/0.9 | —/— | —/— (0; 5) | 0.0 |
| code / code-digit-6 | 3000 | 5 | 0.7/0.8 | —/— | —/— (0; 5) | 0.0 |
| method / change-method | 3000 | 5 | 8.3/8.5 | —/— | 16.0/24.0 (5; 0) | 0.0 |
| split / select-split | 3000 | 5 | 8.1/9.0 | —/— | 24.0/24.0 (5; 0) | 0.0 |
| split / split-digit-1 | 3000 | 5 | 5.2/6.0 | —/— | 16.0/16.0 (5; 0) | 0.0 |
| split / split-digit-2 | 3000 | 5 | 0.8/0.9 | —/— | —/— (0; 5) | 0.0 |
| instruction / receive-server-instruction | 3000 | 5 | 5997.8/6017.2 | 3.9/4.1 | —/— (0; 5) | 0.0 |
| return / report-return | 3000 | 5 | 3030.7/3038.0 | 4.2/5.1 | 16.0/16.0 (5; 0) | 0.0 |
| receipt / open-run-receipt | 3000 | 5 | 3021.5/3027.2 | 3.2/3.3 | 16.0/16.0 (5; 0) | 0.0 |
| navigation-back / navigation-back | 3000 | 5 | 3034.1/3040.3 | 2.8/4.3 | —/— (0; 5) | 0.0 |

Feedback visual de carregamento e seu proxy, atributo aria-busy, todas as amostras, revisões, contagens, efeitos e limpeza estão em resumo.json/resultados.json. Ausência de long task relatada é observação desta janela, não prova universal.
