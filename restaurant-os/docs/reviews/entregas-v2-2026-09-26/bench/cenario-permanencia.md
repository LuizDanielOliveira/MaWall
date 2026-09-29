# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 47d3e93c15ce945eedf02842c122951cad5c61d9 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T07:50:49.472Z
- **Execucao**: 2026-09-27T08:13:34.130Z -> 2026-09-27T08:43:37.452Z
- **Capturado em**: 2026-09-27T08:13:30.130Z

## 30 minutos de operacao (P05)

Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | nos DOM | ouvintes JS | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12.9 MiB | 2357 | 718 | — | — | — | 1 | 1 | 3 |
| 1 | 14.3 MiB | 2369 | 722 | 4 | 394 | 33.40 | 1 | 1 | 12 |
| 5 | 14.4 MiB | 2668 | 746 | 3 | 211 | 33.40 | 1 | 1 | 48 |
| 10 | 14.9 MiB | 2692 | 747 | 1 | 54.00 | 33.40 | 1 | 1 | 93 |
| 15 | 15.0 MiB | 2674 | 747 | 2 | 150 | 33.40 | 1 | 1 | 138 |
| 20 | 15.2 MiB | 2674 | 749 | 1 | 59.00 | 33.40 | 1 | 1 | 183 |
| 25 | 15.3 MiB | 2671 | 747 | 2 | 121 | 33.40 | 1 | 1 | 226 |
| 30 | 15.6 MiB | 2696 | 747 | 1 | 59.00 | 49.90 | 1 | 1 | 271 |

Heap: inicio 12.9 MiB, fim 15.6 MiB, minimo 14.3 MiB, maximo 17.1 MiB. Nos DOM 2357 -> 2696; ouvintes 718 -> 747. Erros de runtime: 0.

Leituras por endpoint nos 30 min (duble da central + duble do gate; 60 entregas, 17 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 121 | 4.03 |
| GET /api/kitchen/tickets | 121 | 4.03 |
| GET /api/bar/tickets | 121 | 4.03 |
| GET /api/delivery/summary | 91 | 3.03 |
| GET /api/delivery/map-snapshot | 90 | 3.00 |
| GET /api/delivery/sinapse/departures | 90 | 3.00 |
| GET /api/auth/me | 61 | 2.03 |
| GET /api/feature-flags/effective | 61 | 2.03 |
| GET /api/v1/storefront/orders | 61 | 2.03 |
| GET /api/channel-orders/awaiting | 61 | 2.03 |
| GET /api/operational-alerts/summary | 61 | 2.03 |
| GET /api/brain/initiative | 31 | 1.03 |
| GET /api/settings/regionalization | 1 | 0.03 |
| GET /api/settings/branch | 1 | 0.03 |
| GET /api/shifts/current | 1 | 0.03 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v2-2026-09-26/bench/cenario-permanencia.json`.
