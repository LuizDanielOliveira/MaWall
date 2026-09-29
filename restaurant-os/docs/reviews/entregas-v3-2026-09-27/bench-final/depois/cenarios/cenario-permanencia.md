# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: fd090967a9846b6f6d3f6a698c60e2be1ee132ee (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T22:06:17.491Z
- **Execucao**: 2026-09-28T23:39:24.724Z -> 2026-09-29T00:09:28.114Z
- **Capturado em**: 2026-09-28T23:39:20.352Z

## 30 minutos de operacao (P05)

Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | nos DOM | ouvintes JS | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12.8 MiB | 2267 | 719 | — | — | — | 1 | 1 | 2 |
| 1 | 13.9 MiB | 2280 | 727 | 2 | 213 | 16.80 | 1 | 1 | 8 |
| 5 | 14.1 MiB | 2579 | 751 | 1 | 52.00 | 16.80 | 1 | 1 | 32 |
| 10 | 14.6 MiB | 2609 | 752 | 1 | 51.00 | 16.70 | 1 | 1 | 62 |
| 15 | 14.8 MiB | 2587 | 752 | 0 | 0.00 | 16.80 | 1 | 1 | 92 |
| 20 | 15.1 MiB | 2581 | 752 | 0 | 0.00 | 16.80 | 1 | 1 | 122 |
| 25 | 15.2 MiB | 2577 | 752 | 0 | 0.00 | 16.70 | 1 | 1 | 152 |
| 30 | 16.7 MiB | 2581 | 794 | 0 | 0.00 | 16.70 | 1 | 1 | 182 |

Heap: inicio 12.8 MiB, fim 16.7 MiB, minimo 13.9 MiB, maximo 17.5 MiB. Nos DOM 2267 -> 2581; ouvintes 719 -> 794. Erros de runtime: 0.

Leituras por endpoint nos 30 min (duble da central + duble do gate; 60 entregas, 17 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 121 | 4.03 |
| GET /api/kitchen/tickets | 121 | 4.03 |
| GET /api/bar/tickets | 121 | 4.03 |
| GET /api/delivery/summary | 91 | 3.03 |
| GET /api/delivery/map-snapshot | 91 | 3.03 |
| GET /api/auth/me | 61 | 2.03 |
| GET /api/feature-flags/effective | 61 | 2.03 |
| GET /api/v1/storefront/orders | 61 | 2.03 |
| GET /api/channel-orders/awaiting | 61 | 2.03 |
| GET /api/operational-alerts/summary | 61 | 2.03 |
| GET /api/brain/initiative | 31 | 1.03 |
| GET /api/settings/regionalization | 1 | 0.03 |
| GET /api/settings/branch | 1 | 0.03 |
| GET /api/shifts/current | 1 | 0.03 |
| GET /api/cash-registers/current | 1 | 0.03 |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/cenarios/cenario-permanencia.json`.
