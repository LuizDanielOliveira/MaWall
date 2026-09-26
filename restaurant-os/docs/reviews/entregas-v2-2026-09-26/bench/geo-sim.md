# Benchmark do geo-sim (montagem das corridas em Node)

Codigo medido: `apps/web/src/components/delivery/geo-sim.ts` (transpilado com `ts.transpileModule`, sem alteracao).
Fixtures: `apps/web/src/lib/testing/delivery-fixtures.mjs`, semente 1; 2 execucoes de aquecimento descartadas e 5 medidas por perfil.

## Ambiente

- **Commit**: af01ef8ba8295c3e6e992a4eb15e6852f7548a5f (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Capturado em**: 2026-09-26T11:26:56.288Z

## Instantaneos

| perfil | entregas | na rua | retornadas | corridas (runs[]) | vertices | JSON | stringify (ms) | parse (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| vazio | 0 | 0 | 0 | 0 | 0 | 1.6 KiB | 0.01 | 0.04 |
| pequeno | 10 | 7 | 0 | 3 | 2985 | 88.5 KiB | 0.82 | 0.99 |
| operacao | 60 | 46 | 0 | 17 | 15797 | 474.1 KiB | 3.54 | 2.86 |
| pico | 250 | 192 | 0 | 83 | 68145 | 2.0 MiB | 18.00 | 16.47 |
| estresse | 1000 | 770 | 0 | 318 | 269560 | 7.9 MiB | 65.82 | 64.94 |
| historico | 10010 | 7 | 10000 | 3 | 2985 | 15.4 MiB | 102 | 106 |

## O que o geo-sim montou

| perfil | corridas (planRuns) | vertices do traco | postos (indexRunStops) | motos (movementStart != null) |
| --- | --- | --- | --- | --- |
| vazio | 0 | 0 | 0 | 0 |
| pequeno | 3 | 2636 | 7 | 3 |
| operacao | 17 | 14056 | 46 | 17 |
| pico | 83 | 58080 | 192 | 83 |
| estresse | 318 | 237262 | 770 | 318 |
| historico | 3 | 2636 | 7 | 3 |

## Tempos

`planRuns (frio)` e o instantaneo recem-chegado (assinaturas de geometria ainda nao calculadas); `quente` e a remontagem sobre as mesmas referencias, como acontece ao trocar filtro ou selecao. `assinatura` e `routeGeometrySignature` de todas as paradas.

### planRuns (frio)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.01 | 0.10 | 0.13 | 5 |
| pequeno | 0.59 | 0.73 | 0.76 | 5 |
| operacao | 8.58 | 9.23 | 9.37 | 5 |
| pico | 40.98 | 48.48 | 49.54 | 5 |
| estresse | 144 | 293 | 307 | 5 |
| historico | 1.84 | 5.52 | 6.42 | 5 |

### planRuns (quente)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.01 | 0.01 | 5 |
| pequeno | 0.12 | 0.84 | 1.02 | 5 |
| operacao | 0.72 | 0.89 | 0.93 | 5 |
| pico | 6.61 | 9.13 | 9.60 | 5 |
| estresse | 34.86 | 73.75 | 82.31 | 5 |
| historico | 1.21 | 1.22 | 1.22 | 5 |

### indexRunStops

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.01 | 0.02 | 0.02 | 5 |
| operacao | 0.05 | 0.07 | 0.07 | 5 |
| pico | 0.19 | 0.24 | 0.25 | 5 |
| estresse | 0.58 | 3.97 | 4.72 | 5 |
| historico | 0.49 | 0.79 | 0.85 | 5 |

### movementStart (todas)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.01 | 0.10 | 0.12 | 5 |
| operacao | 0.04 | 0.05 | 0.05 | 5 |
| pico | 0.17 | 0.17 | 0.17 | 5 |
| estresse | 0.59 | 0.67 | 0.68 | 5 |
| historico | 1.13 | 1.43 | 1.49 | 5 |

### assinatura (frio)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.51 | 0.64 | 0.66 | 5 |
| operacao | 4.92 | 6.44 | 6.65 | 5 |
| pico | 23.62 | 31.37 | 32.20 | 5 |
| estresse | 95.16 | 267 | 286 | 5 |
| historico | 1.20 | 1.40 | 1.44 | 5 |

### assinatura (quente)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.00 | 0.00 | 0.00 | 5 |
| operacao | 0.01 | 0.02 | 0.03 | 5 |
| pico | 0.06 | 0.07 | 0.07 | 5 |
| estresse | 0.35 | 0.43 | 0.45 | 5 |
| historico | 0.40 | 0.48 | 0.50 | 5 |

## Limitacoes

- Mede JavaScript puro em Node: nao inclui React, DOM, Leaflet nem a serializacao pela rede.
- A geometria e sintetica (grade + ruido, 100-400 vertices por perna); ruas reais do OSRM podem ter mais vertices por perna e menos curvas.
- CPU compartilhada: p95 e max sofrem com contencao; compare p50 entre execucoes e trate um p95 isolado com cautela.
- O perfil `historico` mede sobretudo o filtro `onTheRoad` sobre 10.000 retornadas — e o caminho que precisa continuar barato quando o operador liga "Entregues".
