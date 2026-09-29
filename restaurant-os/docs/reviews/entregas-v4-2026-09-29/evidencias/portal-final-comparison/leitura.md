# Comparação final do portal

Predeclared exclusion of run1 in each command cell; run2..6 are all five measured samples. Surface warmups are stored separately. No outlier deletion.

Median and nearest-rank p95. Five samples per cell imply p95 equals maximum. Missing Event Timing is null, not zero and not a latency approval.

DOM e rAF/MessageChannel são observações intermediárias; somente Event Timing é apresentado como duração de interação que inclui apresentação. Atraso por requisição não é trabalho de interface. Nas linhas de conclusão, cada rodada usa o maior tempo entre seus gestos humanos (dois antes, um depois), sem somá-los; não é o tempo total até concluir com rede.

| Artefato / gesto | Atraso por requisição | DOM mediana / p95 (ms) | Event Timing mediana / p95 (ms) | Maior long task (ms) |
| --- | ---: | ---: | ---: | ---: |
| before / maior gesto da conclusão | 0 | 6.9 / 7.3 (5/5) | 16.0 / 16.0 (4/5) | 0.0 |
| before / maior gesto da conclusão | 800 | 7.1 / 8.8 (5/5) | 28.0 / 32.0 (4/5) | 0.0 |
| before / maior gesto da conclusão | 3000 | 6.6 / 6.9 (5/5) | 16.0 / 16.0 (1/5) | 0.0 |
| after / maior gesto da conclusão | 0 | 7.5 / 7.9 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| after / maior gesto da conclusão | 800 | 7.4 / 8.5 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| after / maior gesto da conclusão | 3000 | 7.1 / 7.4 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / navegar | 0 | 3.4 / 4.1 (5/5) | 20.0 / 24.0 (2/5) | 0.0 |
| depois / problema | 0 | 3.3 / 3.5 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / ajuda | 0 | 4.7 / 5.2 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / navegar | 800 | 3.3 / 5.1 (5/5) | sem amostra | 0.0 |
| depois / problema | 800 | 3.6 / 3.6 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / ajuda | 800 | 4.1 / 4.2 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / navegar | 3000 | 3.0 / 3.1 (5/5) | 16.0 / 16.0 (3/5) | 0.0 |
| depois / problema | 3000 | 3.0 / 3.2 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |
| depois / ajuda | 3000 | 3.8 / 4.1 (5/5) | 24.0 / 24.0 (5/5) | 0.0 |

As amostras brutas, inclusive aquecimentos, identidades dos artefatos, tempos com rede e limites ficam em `resumo.json` e nos três subdiretórios. Esta tabela não aprova os demais critérios de retenção, aparelhos físicos ou parceiros externos.
