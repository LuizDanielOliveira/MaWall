# Cenario `inspetor` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: c01b78923a6e7ab2bf9c09d9acb0b1a1e2c01476
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T07:50:49.472Z
- **Execucao**: 2026-09-27T07:55:09.123Z -> 2026-09-27T07:56:51.483Z
- **Capturado em**: 2026-09-27T07:51:37.643Z

## Inspetor e doca abertos repetidamente (P21)

Perfil **operacao** (60 entregas, 17 corridas), vista "Na rua". Por execucao: 20 ciclos abrir (botao "..." do cartao, alternando cartoes) / fechar (Escape) do inspetor, depois 20 ciclos Saidas <-> Na rua (desmonta e remonta os cartoes). Contadores apos `HeapProfiler.collectGarbage`: antes -> depois do inspetor -> depois das abas.

| execucao | ciclos ok | abrir (ms, med / max) | fechar (ms, med / max) | foco volta ao gatilho | heap JS | nos DOM | ouvintes JS | documentos | erros |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 20/20 | 41.30 / 383 | 11.75 / 19.10 | 10/20 | 12.6 MiB -> 13.7 MiB -> 14.3 MiB | 2175 -> 2457 -> 2470 | 688 -> 702 -> 741 | 1 -> 1 | 0 |
| 2 | 20/20 | 69.45 / 374 | 19.55 / 53.50 | 17/20 | 12.6 MiB -> 14.3 MiB -> 13.8 MiB | 2178 -> 6913 -> 2468 | 686 -> 952 -> 710 | 1 -> 1 | 0 |
| 3 | 20/20 | 44.50 / 355 | 11.40 / 44.10 | 16/20 | 12.6 MiB -> 14.0 MiB -> 13.8 MiB | 2174 -> 5539 -> 2469 | 688 -> 874 -> 710 | 1 -> 1 | 0 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v2-2026-09-26/bench/cenario-inspetor.json`.
