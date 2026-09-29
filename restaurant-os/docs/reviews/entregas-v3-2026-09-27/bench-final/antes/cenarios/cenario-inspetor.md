# Cenario `inspetor` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 93616ec7 (copia por `git archive`, sem `.git`; conferida arquivo por arquivo)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:05:08.644Z
- **Execucao**: 2026-09-28T22:18:53.978Z -> 2026-09-28T22:21:34.842Z
- **Capturado em**: 2026-09-28T22:18:51.003Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 17 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 28.50 / 340 | 8.15 / 14.60 | 20/20 | 12.6 MiB -> 14.1 MiB -> 13.7 MiB | 2121 -> 1965 -> 2415 | 685 -> 715 -> 709 | 1 -> 1 | 0 |
| 2 | 20/20 | 26.45 / 337 | 8.75 / 12.00 | 20/20 | 12.6 MiB -> 14.1 MiB -> 13.7 MiB | 1964 -> 1967 -> 2415 | 684 -> 715 -> 709 | 1 -> 1 | 0 |
| 3 | 20/20 | 28.00 / 336 | 7.80 / 11.60 | 20/20 | 12.5 MiB -> 14.1 MiB -> 13.7 MiB | 1964 -> 1965 -> 2415 | 684 -> 715 -> 709 | 1 -> 1 | 0 |
| 4 | 20/20 | 27.15 / 339 | 7.65 / 12.80 | 20/20 | 12.6 MiB -> 13.5 MiB -> 13.8 MiB | 2121 -> 1973 -> 2415 | 685 -> 684 -> 709 | 1 -> 1 | 0 |
| 5 | 20/20 | 26.25 / 331 | 7.60 / 11.50 | 20/20 | 12.6 MiB -> 14.1 MiB -> 14.3 MiB | 1964 -> 1993 -> 2415 | 684 -> 715 -> 740 | 1 -> 1 | 0 |

Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.

| execucao | layouts (por ciclo) | recalculos de estilo (por ciclo) | layout (ms) | estilo (ms) | script (ms) | tela branca | foco fora do gatilho | gatilho trocado (o mesmo cartao) / cartao saiu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 65 (3.3) | 945 (47.3) | 96.70 | 584 | 630 | 0/20 | — | 0 / 0 |
| 2 | 58 (2.9) | 946 (47.3) | 84.21 | 559 | 596 | 0/20 | — | 0 / 0 |
| 3 | 59 (3.0) | 947 (47.4) | 84.38 | 530 | 597 | 0/20 | — | 0 / 0 |
| 4 | 54 (2.7) | 947 (47.4) | 82.65 | 522 | 579 | 0/20 | — | 0 / 0 |
| 5 | 54 (2.7) | 947 (47.4) | 84.31 | 554 | 569 | 0/20 | — | 0 / 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/cenarios/cenario-inspetor.json`.
