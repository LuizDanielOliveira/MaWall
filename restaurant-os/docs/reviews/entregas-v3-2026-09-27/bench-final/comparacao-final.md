# Antes das quatro frentes × final — comparação

Gerado de `depois/` (main 4149f50b, a medição de 28/09) e `final/` (branch 43a605de, com as frentes A a D, 29/09) pelo mesmo comparador, na mesma VM, com a máquina parada. Método, limites e leitura em [`../performance.md`](../performance.md), seção "Quatro frentes finais". Com 5 páginas por célula o p95 oscila cerca de ±50 ms entre rodadas: a repetição da célula de 3000 ms está em `final/comandos-3000-repeticao/`.

### Doca: prontidao e quadros (mediana das 5 execucoes; antes → depois)

| perfil | doca com cartoes (ms) | Na rua → 1o cartao (ms) | parado: rAF p95 (ms) | parado: long tasks (n) | gestos: rAF p95 (ms) | gestos: long tasks (n) | gestos: maior long task (ms) | gestos: long tasks total (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 611 → 618 | 335 → 345 | 33.3 → 33.3 | 0 → 0 | 33.3 → 33.4 | 0 → 0 | — → — | 0.0 → 0.0 |
| operacao | 661 → 647 | 338 → 334 | 16.8 → 16.7 | 0 → 0 | 16.8 → 16.7 | 0 → 0 | 50.0 → — | 0.0 → 0.0 |
| pico | 784 → 745 | 346 → 348 | 16.7 → 16.7 | 0 → 0 | 33.4 → 33.4 | 3 → 2 | 119 → 99.0 | 234 → 163 |
| estresse | 1162 → 1178 | 464 → 463 | 16.8 → 16.8 | 1 → 0 | 83.3 → 74.2 | 22 → 22 | 306 → 302 | 1964 → 2128 |

### Doca: thread principal, tecla e memoria (antes → depois)

| perfil | gestos: trabalho proprio por quadro, media (ms) | gestos: layouts | gestos: script (ms) | parado: trabalho proprio por quadro (ms) | tecla → quadro p50 (ms) | tecla → quadro p95 (ms) | tecla → quadro max (ms) | heap Δ em 3 ciclos (mediana) | nos DOM no fim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1.18 → 1.17 | 97 → 95 | 183 → 173 | 0.29 → 0.29 | 17.9 → 21.3 | 29.7 → 28.9 | 35.1 → 35.1 | -451 KiB → -581 KiB | 700 → 700 |
| operacao | 1.62 → 1.42 | 128 → 122 | 281 → 238 | 0.44 → 0.41 | 19.0 → 18.0 | 23.7 → 28.2 | 24.7 → 30.6 | -2524 KiB → -1216 KiB | 1198 → 1198 |
| pico | 3.60 → 3.17 | 145 → 142 | 474 → 331 | 1.35 → 1.12 | 24.6 → 24.0 | 48.3 → 70.5 | 62.2 → 84.1 | -318 KiB → -194 KiB | 3785 → 3785 |
| estresse | 9.54 → 8.41 | 139 → 141 | 1155 → 817 | 3.50 → 2.88 | 42.6 → 45.7 | 76.0 → 80.8 | 81.7 → 140 | -346 KiB → -530 KiB | 11311 → 11314 |

### Comandos no pico (mediana das 5 execucoes por celula; antes → depois)

| latencia | mapa | despachar: toque → quadro (ms) | despachar: 'Despachando' (ms) | despachar: concluido (ms) | recolher: toque → quadro (ms) | recolher: em andamento (ms) | recolher: concluido (ms) | abrir planejador: toque → quadro (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 86.6 → 93.4 | 103 → 65.5 | 154 → 163 | 47.0 → 75.2 | 36.7 → 42.7 | 60.3 → 89.9 | 95.8 → 97.1 |
| 0 ms | em movimento | 43.6 → 22.0 | 35.8 → 6.8 | 94.3 → 95.0 | 59.6 → 57.3 | 39.4 → 35.2 | 102 → 135 | 142 → 116 |
| 800 ms | parado | 90.8 → 80.8 | 81.5 → 70.3 | 903 → 921 | 60.4 → 47.5 | 47.3 → 31.4 | 853 → 858 | 104 → 89.9 |
| 800 ms | em movimento | 83.3 → 68.0 | 45.9 → 12.5 | 870 → 889 | 74.5 → 70.4 | 42.0 → 37.9 | 847 → 892 | 125 → 105 |
| 3000 ms | parado | 72.7 → 76.5 | 88.5 → 68.4 | 3101 → 3114 | 60.1 → 49.6 | 39.4 → 17.7 | 3047 → 3046 | 106 → 85.2 |
| 3000 ms | em movimento | 64.6 → 118 | 47.1 → 29.5 | 3055 → 3161 | 77.7 → 126 | 51.9 → 34.1 | 3057 → 3132 | 107 → 94.5 |

### Comandos: amostra agrupada das 6 celulas (30 toques por linha; p50 / p95 / max; antes → depois)

| toque | n | p50 (ms) | p95 (ms) | max (ms) | meta |
| --- | --- | --- | --- | --- | --- |
| confirmar o despacho: toque → quadro | 30 → 30 | 65.1 → 73.8 | 114 → 145 | 122 → 163 | feedback p95 ≤ 100 ms |
| confirmar o despacho: 'Despachando' na tela | 30 → 30 | 60.9 → 19.8 | 135 → 83.7 | 173 → 96.4 | feedback p95 ≤ 100 ms |
| abrir o planejador: toque → quadro | 30 → 30 | 108 → 96.3 | 158 → 141 | 171 → 162 | feedback p95 ≤ 100 ms |
| recolher: toque → quadro | 30 → 30 | 60.8 → 65.9 | 123 → 127 | 134 → 139 | feedback p95 ≤ 100 ms |
| recolher: botao em andamento | 30 → 30 | 43.1 → 33.9 | 65.1 → 63.1 | 75.1 → 94.1 | feedback p95 ≤ 100 ms |
| Event Timing do toque de confirmar (duracao) | 20 → 21 | 80.0 → 104 | 144 → 160 | 144 → 192 | interacao p95 ≤ 200 ms |
| Event Timing do toque de recolher (duracao) | 22 → 20 | 72.0 → 64.0 | 95.2 → 96.8 | 112 → 112 | interacao p95 ≤ 200 ms |

### Inspetor: 5 execucoes x 20 ciclos (antes → depois)

| medida | antes | depois |
| --- | --- | --- |
| abrir (ms, p50 / p95) | 28.6 / 58.3 | 28.2 / 86.9 |
| fechar (ms, p50 / p95) | 8.0 / 11.0 | 8.2 / 11.9 |
| layouts por ciclo (mediana das execucoes) | 2.8 | 2.5 |
| layout por ciclo (ms) | 4.28 | 4.31 |
| recalculos de estilo por ciclo | 47.3 | 47.3 |
| tela branca | 0/100 | 0/100 |
| foco de volta ao gatilho (dois quadros depois) | 100/100 | 100/100 |
| nos DOM: antes → depois dos 20 ciclos das abas (mediana) | 1876 → 2329 | 1876 → 2329 |
| ouvintes JS: antes → depois (mediana) | 688 → 744 | 688 → 713 |
| heap: antes → depois (mediana) | 12719 KiB → 14561 KiB | 13072 KiB → 14462 KiB |

