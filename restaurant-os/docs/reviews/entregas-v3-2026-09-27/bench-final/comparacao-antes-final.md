# Antes da V3 × final — comparação

Gerado de `antes/` (93616ec7) e `final/` (branch 43a605de, 29/09) pelo mesmo comparador. Método e leitura em [`../performance.md`](../performance.md).

### Doca: prontidao e quadros (mediana das 5 execucoes; antes → depois)

| perfil | doca com cartoes (ms) | Na rua → 1o cartao (ms) | parado: rAF p95 (ms) | parado: long tasks (n) | gestos: rAF p95 (ms) | gestos: long tasks (n) | gestos: maior long task (ms) | gestos: long tasks total (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 585 → 618 | 348 → 345 | 33.3 → 33.3 | 0 → 0 | 33.4 → 33.4 | 0 → 0 | — → — | 0.0 → 0.0 |
| operacao | 628 → 647 | 332 → 334 | 16.7 → 16.7 | 0 → 0 | 16.8 → 16.7 | 1 → 0 | 67.0 → — | 55.0 → 0.0 |
| pico | 779 → 745 | 354 → 348 | 16.7 → 16.7 | 0 → 0 | 33.4 → 33.4 | 5 → 2 | 148 → 99.0 | 531 → 163 |
| estresse | 1095 → 1178 | 440 → 463 | 33.4 → 16.8 | 3 → 0 | 117 → 74.2 | 37 → 22 | 508 → 302 | 4889 → 2128 |

### Doca: thread principal, tecla e memoria (antes → depois)

| perfil | gestos: trabalho proprio por quadro, media (ms) | gestos: layouts | gestos: script (ms) | parado: trabalho proprio por quadro (ms) | tecla → quadro p50 (ms) | tecla → quadro p95 (ms) | tecla → quadro max (ms) | heap Δ em 3 ciclos (mediana) | nos DOM no fim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1.25 → 1.17 | 100 → 95 | 180 → 173 | 0.32 → 0.29 | 18.5 → 21.3 | 41.0 → 28.9 | 50.1 → 35.1 | -481 KiB → -581 KiB | 712 → 700 |
| operacao | 1.94 → 1.42 | 123 → 122 | 326 → 238 | 0.52 → 0.41 | 19.3 → 18.0 | 26.7 → 28.2 | 34.9 → 30.6 | -2464 KiB → -1216 KiB | 1252 → 1198 |
| pico | 4.64 → 3.17 | 151 → 142 | 589 → 331 | 1.64 → 1.12 | 25.0 → 24.0 | 54.0 → 70.5 | 77.5 → 84.1 | -450 KiB → -194 KiB | 4077 → 3785 |
| estresse | 17.90 → 8.41 | 133 → 141 | 1903 → 817 | 5.99 → 2.88 | 71.1 → 45.7 | 270 → 80.8 | 370 → 140 | -501 KiB → -530 KiB | 12881 → 11314 |

### Comandos no pico (mediana das 5 execucoes por celula; antes → depois)

| latencia | mapa | despachar: toque → quadro (ms) | despachar: 'Despachando' (ms) | despachar: concluido (ms) | recolher: toque → quadro (ms) | recolher: em andamento (ms) | recolher: concluido (ms) | abrir planejador: toque → quadro (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 135 → 93.4 | 134 → 65.5 | 207 → 163 | 99.9 → 75.2 | 72.6 → 42.7 | 140 → 89.9 | 128 → 97.1 |
| 0 ms | em movimento | 73.3 → 22.0 | 59.1 → 6.8 | 127 → 95.0 | 84.0 → 57.3 | 56.2 → 35.2 | 143 → 135 | 101 → 116 |
| 800 ms | parado | 179 → 80.8 | 201 → 70.3 | 950 → 921 | 87.6 → 47.5 | 57.9 → 31.4 | 866 → 858 | 108 → 89.9 |
| 800 ms | em movimento | 49.4 → 68.0 | 68.5 → 12.5 | 892 → 889 | 61.0 → 70.4 | 41.0 → 37.9 | 851 → 892 | 131 → 105 |
| 3000 ms | parado | 127 → 76.5 | 127 → 68.4 | 3105 → 3114 | 60.4 → 49.6 | 47.2 → 17.7 | 3053 → 3046 | 102 → 85.2 |
| 3000 ms | em movimento | 88.5 → 118 | 96.9 → 29.5 | 3065 → 3161 | 59.8 → 126 | 45.2 → 34.1 | 3053 → 3132 | 156 → 94.5 |

### Comandos: amostra agrupada das 6 celulas (30 toques por linha; p50 / p95 / max; antes → depois)

| toque | n | p50 (ms) | p95 (ms) | max (ms) | meta |
| --- | --- | --- | --- | --- | --- |
| confirmar o despacho: toque → quadro | 30 → 30 | 107 → 73.8 | 246 → 145 | 540 → 163 | feedback p95 ≤ 100 ms |
| confirmar o despacho: 'Despachando' na tela | 30 → 30 | 126 → 19.8 | 255 → 83.7 | 563 → 96.4 | feedback p95 ≤ 100 ms |
| abrir o planejador: toque → quadro | 30 → 30 | 121 → 96.3 | 181 → 141 | 195 → 162 | feedback p95 ≤ 100 ms |
| recolher: toque → quadro | 30 → 30 | 85.1 → 65.9 | 129 → 127 | 135 → 139 | feedback p95 ≤ 100 ms |
| recolher: botao em andamento | 30 → 30 | 48.4 → 33.9 | 82.8 → 63.1 | 84.8 → 94.1 | feedback p95 ≤ 100 ms |
| Event Timing do toque de confirmar (duracao) | 24 → 21 | 136 → 104 | 274 → 160 | 576 → 192 | interacao p95 ≤ 200 ms |
| Event Timing do toque de recolher (duracao) | 21 → 20 | 88.0 → 64.0 | 112 → 96.8 | 112 → 112 | interacao p95 ≤ 200 ms |

### Inspetor: 5 execucoes x 20 ciclos (antes → depois)

| medida | antes | depois |
| --- | --- | --- |
| abrir (ms, p50 / p95) | 27.5 / 58.7 | 28.2 / 86.9 |
| fechar (ms, p50 / p95) | 7.9 / 11.4 | 8.2 / 11.9 |
| layouts por ciclo (mediana das execucoes) | 2.9 | 2.5 |
| layout por ciclo (ms) | 4.22 | 4.31 |
| recalculos de estilo por ciclo | 47.4 | 47.3 |
| tela branca | 0/100 | 0/100 |
| foco de volta ao gatilho (dois quadros depois) | 100/100 | 100/100 |
| nos DOM: antes → depois dos 20 ciclos das abas (mediana) | 1964 → 2415 | 1876 → 2329 |
| ouvintes JS: antes → depois (mediana) | 684 → 709 | 688 → 713 |
| heap: antes → depois (mediana) | 12865 KiB → 14071 KiB | 13072 KiB → 14462 KiB |

