# Benchmark do geo-sim (montagem das corridas em Node)

Codigo medido: `apps/web/src/components/delivery/geo-sim.ts` (transpilado com `ts.transpileModule`, sem alteracao).
Fixtures: `apps/web/src/lib/testing/delivery-fixtures.mjs`, semente 1; 2 execucoes de aquecimento descartadas e 5 medidas por perfil.

## Ambiente

- **Commit**: 68c580d650d379af17e3fb07c4657f705bfd95ec
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Capturado em**: 2026-09-26T22:17:31.981Z

## Instantaneos

| perfil | entregas | na rua | retornadas | corridas (runs[]) | vertices | JSON | stringify (ms) | parse (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| vazio | 0 | 0 | 0 | 0 | 0 | 1.6 KiB | 0.01 | 0.04 |
| pequeno | 10 | 7 | 0 | 3 | 2985 | 88.5 KiB | 0.85 | 0.61 |
| operacao | 60 | 46 | 0 | 17 | 15797 | 474.1 KiB | 3.40 | 2.78 |
| pico | 250 | 192 | 0 | 83 | 68145 | 2.0 MiB | 16.17 | 33.77 |
| estresse | 1000 | 770 | 0 | 318 | 269560 | 7.9 MiB | 64.77 | 61.99 |
| historico | 10010 | 7 | 10000 | 3 | 2985 | 15.4 MiB | 112 | 60.44 |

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
| vazio | 0.00 | 0.08 | 0.10 | 5 |
| pequeno | 0.15 | 0.20 | 0.21 | 5 |
| operacao | 1.05 | 1.07 | 1.08 | 5 |
| pico | 10.51 | 10.72 | 10.76 | 5 |
| estresse | 19.91 | 25.08 | 26.26 | 5 |
| historico | 1.33 | 1.84 | 1.97 | 5 |

### planRuns (quente)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.01 | 0.01 | 5 |
| pequeno | 0.07 | 0.10 | 0.11 | 5 |
| operacao | 0.66 | 0.71 | 0.72 | 5 |
| pico | 2.30 | 9.14 | 10.83 | 5 |
| estresse | 12.91 | 15.39 | 15.66 | 5 |
| historico | 1.23 | 1.42 | 1.44 | 5 |

### indexRunStops

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.01 | 0.01 | 5 |
| pequeno | 0.01 | 0.01 | 0.01 | 5 |
| operacao | 0.06 | 0.08 | 0.08 | 5 |
| pico | 0.20 | 0.35 | 0.38 | 5 |
| estresse | 0.49 | 0.67 | 0.70 | 5 |
| historico | 0.43 | 0.67 | 0.73 | 5 |

### movementStart (todas)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.01 | 0.09 | 0.10 | 5 |
| operacao | 0.05 | 0.07 | 0.07 | 5 |
| pico | 0.15 | 0.22 | 0.23 | 5 |
| estresse | 0.51 | 0.63 | 0.64 | 5 |
| historico | 5.69 | 6.05 | 6.09 | 5 |

### assinatura (frio)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.03 | 0.06 | 0.06 | 5 |
| operacao | 0.32 | 0.34 | 0.34 | 5 |
| pico | 1.12 | 1.39 | 1.45 | 5 |
| estresse | 4.39 | 5.26 | 5.39 | 5 |
| historico | 0.75 | 0.88 | 0.89 | 5 |

### assinatura (quente)

| perfil | p50 (ms) | p95 (ms) | max (ms) | n |
| --- | --- | --- | --- | --- |
| vazio | 0.00 | 0.00 | 0.00 | 5 |
| pequeno | 0.00 | 0.00 | 0.00 | 5 |
| operacao | 0.01 | 0.02 | 0.02 | 5 |
| pico | 0.03 | 0.05 | 0.05 | 5 |
| estresse | 0.26 | 0.27 | 0.27 | 5 |
| historico | 0.44 | 0.59 | 0.62 | 5 |

## Limitacoes

- Mede JavaScript puro em Node: nao inclui React, DOM, Leaflet nem a serializacao pela rede.
- A geometria e sintetica (grade + ruido, 100-400 vertices por perna); ruas reais do OSRM podem ter mais vertices por perna e menos curvas.
- CPU compartilhada: p95 e max sofrem com contencao; compare p50 entre execucoes e trate um p95 isolado com cautela.
- O perfil `historico` mede sobretudo o filtro `onTheRoad` sobre 10.000 retornadas — e o caminho que precisa continuar barato quando o operador liga "Entregues".
