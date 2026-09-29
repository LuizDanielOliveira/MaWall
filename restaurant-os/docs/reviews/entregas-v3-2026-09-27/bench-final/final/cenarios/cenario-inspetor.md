# Cenario `inspetor` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 43a605de5a71d93b39c25cd379a1ea6db0d98702
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T04:34:16.072Z
- **Execucao**: 2026-09-29T04:50:34.687Z -> 2026-09-29T04:53:16.686Z
- **Capturado em**: 2026-09-29T04:50:31.504Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 17 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 33.65 / 347 | 8.45 / 12.30 | 20/20 | 12.8 MiB -> 13.9 MiB -> 14.0 MiB | 1876 -> 1879 -> 2329 | 688 -> 688 -> 713 | 1 -> 1 | 0 |
| 2 | 20/20 | 29.60 / 332 | 8.70 / 13.70 | 20/20 | 12.8 MiB -> 14.0 MiB -> 14.0 MiB | 1876 -> 1907 -> 2329 | 688 -> 695 -> 713 | 1 -> 1 | 0 |
| 3 | 20/20 | 26.70 / 336 | 7.85 / 12.50 | 20/20 | 12.8 MiB -> 13.9 MiB -> 14.1 MiB | 1876 -> 1907 -> 2329 | 688 -> 688 -> 713 | 1 -> 1 | 0 |
| 4 | 20/20 | 27.40 / 335 | 8.20 / 12.20 | 20/20 | 12.8 MiB -> 14.0 MiB -> 14.3 MiB | 1876 -> 1905 -> 2329 | 688 -> 688 -> 725 | 1 -> 1 | 0 |
| 5 | 20/20 | 28.15 / 337 | 8.05 / 17.40 | 20/20 | 12.8 MiB -> 13.9 MiB -> 14.3 MiB | 1876 -> 1907 -> 2329 | 688 -> 688 -> 725 | 1 -> 1 | 0 |

Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.

| execucao | layouts (por ciclo) | recalculos de estilo (por ciclo) | layout (ms) | estilo (ms) | script (ms) | tela branca | foco fora do gatilho | gatilho trocado (o mesmo cartao) / cartao saiu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 52 (2.6) | 944 (47.2) | 112 | 583 | 676 | 0/20 | — | 0 / 0 |
| 2 | 51 (2.5) | 944 (47.2) | 97.57 | 571 | 609 | 0/20 | — | 0 / 0 |
| 3 | 51 (2.5) | 948 (47.4) | 81.93 | 510 | 562 | 0/20 | — | 0 / 0 |
| 4 | 51 (2.5) | 945 (47.3) | 86.28 | 521 | 587 | 0/20 | — | 0 / 0 |
| 5 | 51 (2.5) | 947 (47.4) | 75.91 | 511 | 592 | 0/20 | — | 0 / 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/final/cenarios/cenario-inspetor.json`.
