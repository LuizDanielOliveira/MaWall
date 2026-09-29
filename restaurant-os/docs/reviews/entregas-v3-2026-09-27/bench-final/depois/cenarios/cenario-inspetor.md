# Cenario `inspetor` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: fd090967a9846b6f6d3f6a698c60e2be1ee132ee
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:06:17.491Z
- **Execucao**: 2026-09-28T23:26:18.849Z -> 2026-09-28T23:28:58.624Z
- **Capturado em**: 2026-09-28T23:26:16.179Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 17 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 30.55 / 336 | 7.90 / 11.00 | 20/20 | 12.4 MiB -> 14.1 MiB -> 14.3 MiB | 1876 -> 1878 -> 2329 | 688 -> 719 -> 744 | 1 -> 1 | 0 |
| 2 | 20/20 | 27.50 / 345 | 8.50 / 11.70 | 20/20 | 12.4 MiB -> 14.1 MiB -> 14.2 MiB | 1876 -> 1891 -> 2329 | 688 -> 719 -> 744 | 1 -> 1 | 0 |
| 3 | 20/20 | 30.70 / 333 | 7.70 / 11.00 | 20/20 | 12.4 MiB -> 13.5 MiB -> 14.2 MiB | 2033 -> 1907 -> 2329 | 689 -> 688 -> 744 | 1 -> 1 | 0 |
| 4 | 20/20 | 26.05 / 335 | 9.30 / 14.40 | 20/20 | 12.4 MiB -> 13.5 MiB -> 13.6 MiB | 2033 -> 1907 -> 2333 | 689 -> 688 -> 713 | 1 -> 1 | 0 |
| 5 | 20/20 | 26.35 / 354 | 8.05 / 11.10 | 20/20 | 12.4 MiB -> 13.4 MiB -> 14.2 MiB | 1876 -> 1907 -> 2329 | 688 -> 688 -> 744 | 1 -> 1 | 0 |

Thread principal nos 20 ciclos do inspetor (`Performance.getMetrics`, do primeiro toque ao ultimo Escape; inclui as sondas do benchmark, entao e um teto). Layout thrashing apareceria como dezenas de layouts por ciclo; "tela branca" e a pagina ou os cartoes sumirem depois de fechar.

| execucao | layouts (por ciclo) | recalculos de estilo (por ciclo) | layout (ms) | estilo (ms) | script (ms) | tela branca | foco fora do gatilho | gatilho trocado (o mesmo cartao) / cartao saiu |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 67 (3.4) | 946 (47.3) | 87.52 | 527 | 641 | 0/20 | — | 0 / 0 |
| 2 | 58 (2.9) | 946 (47.3) | 84.15 | 515 | 641 | 0/20 | — | 0 / 0 |
| 3 | 53 (2.6) | 947 (47.4) | 85.64 | 496 | 618 | 0/20 | — | 0 / 0 |
| 4 | 56 (2.8) | 948 (47.4) | 84.11 | 492 | 599 | 0/20 | — | 0 / 0 |
| 5 | 51 (2.5) | 941 (47.0) | 89.83 | 499 | 608 | 0/20 | — | 0 / 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/cenarios/cenario-inspetor.json`.
