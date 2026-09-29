# Antes da V3 × depois — comparação

Gerado de `antes/` (93616ec7) e `depois/` (main 4149f50b) pelo comparador da medição final (28/09/2026). Método, limites e leitura em [`../performance.md`](../performance.md), seção "Medição final de tempo".

### Doca: prontidao e quadros (mediana das 5 execucoes; antes → depois)

| perfil | doca com cartoes (ms) | Na rua → 1o cartao (ms) | parado: rAF p95 (ms) | parado: long tasks (n) | gestos: rAF p95 (ms) | gestos: long tasks (n) | gestos: maior long task (ms) | gestos: long tasks total (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 585 → 611 | 348 → 335 | 33.3 → 33.3 | 0 → 0 | 33.4 → 33.3 | 0 → 0 | — → — | 0.0 → 0.0 |
| operacao | 628 → 661 | 332 → 338 | 16.7 → 16.8 | 0 → 0 | 16.8 → 16.8 | 1 → 0 | 67.0 → 50.0 | 55.0 → 0.0 |
| pico | 779 → 784 | 354 → 346 | 16.7 → 16.7 | 0 → 0 | 33.4 → 33.4 | 5 → 3 | 148 → 119 | 531 → 234 |
| estresse | 1095 → 1162 | 440 → 464 | 33.4 → 16.8 | 3 → 1 | 117 → 83.3 | 37 → 22 | 508 → 306 | 4889 → 1964 |

### Doca: thread principal, tecla e memoria (antes → depois)

| perfil | gestos: trabalho proprio por quadro, media (ms) | gestos: layouts | gestos: script (ms) | parado: trabalho proprio por quadro (ms) | tecla → quadro p50 (ms) | tecla → quadro p95 (ms) | tecla → quadro max (ms) | heap Δ em 3 ciclos (mediana) | nos DOM no fim |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1.25 → 1.18 | 100 → 97 | 180 → 183 | 0.32 → 0.29 | 18.5 → 17.9 | 41.0 → 29.7 | 50.1 → 35.1 | -481 KiB → -451 KiB | 712 → 700 |
| operacao | 1.94 → 1.62 | 123 → 128 | 326 → 281 | 0.52 → 0.44 | 19.3 → 19.0 | 26.7 → 23.7 | 34.9 → 24.7 | -2464 KiB → -2524 KiB | 1252 → 1198 |
| pico | 4.64 → 3.60 | 151 → 145 | 589 → 474 | 1.64 → 1.35 | 25.0 → 24.6 | 54.0 → 48.3 | 77.5 → 62.2 | -450 KiB → -318 KiB | 4077 → 3785 |
| estresse | 17.90 → 9.54 | 133 → 139 | 1903 → 1155 | 5.99 → 3.50 | 71.1 → 42.6 | 270 → 76.0 | 370 → 81.7 | -501 KiB → -346 KiB | 12881 → 11311 |

### V2-P39: diagnostico do mapa ligado x desligado (depois; mediana das 5 execucoes)

| perfil | medida | ligado (1a rodada) | desligado | ligado (2a rodada) |
| --- | --- | --- | --- | --- |
| operacao | parado: script (ms) | 73.1 | 73.9 | 70.6 |
| operacao | parado: thread ocupado (ms) | 563 | 555 | 524 |
| operacao | gestos: script (ms) | 281 | 288 | 294 |
| operacao | gestos: thread ocupado (ms) | 1392 | 1355 | 1361 |
| operacao | gestos: rAF p95 (ms) | 16.8 | 16.8 | 16.8 |
| operacao | gestos: long tasks total (ms) | 0.0 | 0.0 | 0.0 |
| operacao | heap no inicio dos ciclos | 16267 KiB | 16220 KiB | 16235 KiB |
| pico | parado: script (ms) | 216 | 214 | 217 |
| pico | parado: thread ocupado (ms) | 1656 | 1629 | 1643 |
| pico | gestos: script (ms) | 474 | 475 | 440 |
| pico | gestos: thread ocupado (ms) | 2977 | 3021 | 2868 |
| pico | gestos: rAF p95 (ms) | 33.4 | 33.4 | 33.3 |
| pico | gestos: long tasks total (ms) | 234 | 248 | 293 |
| pico | heap no inicio dos ciclos | 30804 KiB | 30734 KiB | 30646 KiB |

### Comandos no pico (mediana das 5 execucoes por celula; antes → depois)

| latencia | mapa | despachar: toque → quadro (ms) | despachar: 'Despachando' (ms) | despachar: concluido (ms) | recolher: toque → quadro (ms) | recolher: em andamento (ms) | recolher: concluido (ms) | abrir planejador: toque → quadro (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 ms | parado | 135 → 86.6 | 134 → 103 | 207 → 154 | 99.9 → 47.0 | 72.6 → 36.7 | 140 → 60.3 | 128 → 95.8 |
| 0 ms | em movimento | 73.3 → 43.6 | 59.1 → 35.8 | 127 → 94.3 | 84.0 → 59.6 | 56.2 → 39.4 | 143 → 102 | 101 → 142 |
| 800 ms | parado | 179 → 90.8 | 201 → 81.5 | 950 → 903 | 87.6 → 60.4 | 57.9 → 47.3 | 866 → 853 | 108 → 104 |
| 800 ms | em movimento | 49.4 → 83.3 | 68.5 → 45.9 | 892 → 870 | 61.0 → 74.5 | 41.0 → 42.0 | 851 → 847 | 131 → 125 |
| 3000 ms | parado | 127 → 72.7 | 127 → 88.5 | 3105 → 3101 | 60.4 → 60.1 | 47.2 → 39.4 | 3053 → 3047 | 102 → 106 |
| 3000 ms | em movimento | 88.5 → 64.6 | 96.9 → 47.1 | 3065 → 3055 | 59.8 → 77.7 | 45.2 → 51.9 | 3053 → 3057 | 156 → 107 |

### Comandos: amostra agrupada das 6 celulas (30 toques por linha; p50 / p95 / max; antes → depois)

| toque | n | p50 (ms) | p95 (ms) | max (ms) | meta |
| --- | --- | --- | --- | --- | --- |
| confirmar o despacho: toque → quadro | 30 → 30 | 107 → 65.1 | 246 → 114 | 540 → 122 | feedback p95 ≤ 100 ms |
| confirmar o despacho: 'Despachando' na tela | 30 → 30 | 126 → 60.9 | 255 → 135 | 563 → 173 | feedback p95 ≤ 100 ms |
| abrir o planejador: toque → quadro | 30 → 30 | 121 → 108 | 181 → 158 | 195 → 171 | feedback p95 ≤ 100 ms |
| recolher: toque → quadro | 30 → 30 | 85.1 → 60.8 | 129 → 123 | 135 → 134 | feedback p95 ≤ 100 ms |
| recolher: botao em andamento | 30 → 30 | 48.4 → 43.1 | 82.8 → 65.1 | 84.8 → 75.1 | feedback p95 ≤ 100 ms |
| Event Timing do toque de confirmar (duracao) | 24 → 20 | 136 → 80.0 | 274 → 144 | 576 → 144 | interacao p95 ≤ 200 ms |
| Event Timing do toque de recolher (duracao) | 21 → 22 | 88.0 → 72.0 | 112 → 95.2 | 112 → 112 | interacao p95 ≤ 200 ms |

### Inspetor: 5 execucoes x 20 ciclos (antes → depois)

| medida | antes | depois |
| --- | --- | --- |
| abrir (ms, p50 / p95) | 27.5 / 58.7 | 28.6 / 58.3 |
| fechar (ms, p50 / p95) | 7.9 / 11.4 | 8.0 / 11.0 |
| layouts por ciclo (mediana das execucoes) | 2.9 | 2.8 |
| layout por ciclo (ms) | 4.22 | 4.28 |
| recalculos de estilo por ciclo | 47.4 | 47.3 |
| tela branca | 0/100 | 0/100 |
| foco de volta ao gatilho (dois quadros depois) | 100/100 | 100/100 |
| nos DOM: antes → depois dos 20 ciclos das abas (mediana) | 1964 → 2415 | 1876 → 2329 |
| ouvintes JS: antes → depois (mediana) | 684 → 709 | 688 → 744 |
| heap: antes → depois (mediana) | 12865 KiB → 14071 KiB | 12719 KiB → 14561 KiB |

