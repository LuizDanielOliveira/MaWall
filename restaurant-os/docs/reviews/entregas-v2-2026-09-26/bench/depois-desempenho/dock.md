# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 3b96c7e8639d03cc09ae8e113d7073baa3b2b812 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T07:50:49.472Z
- **Janela parada**: 10000 ms
- **Capturado em**: 2026-09-27T08:08:16.794Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 88.5 KiB | 742 / 788 | 354 / 364 | 1123 / 1458 | 142 / 175 |
| operacao | 60 / 17 | 474.1 KiB | 764 / 823 | 342 / 378 | 1240 / 1312 | 134 / 150 |
| pico | 250 / 83 | 2.0 MiB | 998 / 1013 | 363 / 428 | 1610 / 1705 | 203 / 209 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 33.30 / 33.30 | 50.00 / 50.00 | 66.70 / 66.70 | 304 / 307 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 50.00 / 50.10 | 584 / 594 |
| pico | 0 / 1 | 52.00 / 52.00 | 0.00 / 52.00 | 16.70 / 16.70 | 33.30 / 33.30 | 50.00 / 66.60 | 560 / 575 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 3 / 3 | 108 / 146 | 199 / 263 | 33.40 / 33.40 | 66.70 / 83.30 | 117 / 133 | 169 / 180 |
| operacao | 1 / 2 | 65.00 / 73.00 | 57.00 / 127 | 16.70 / 16.70 | 33.40 / 43.30 | 83.30 / 183 | 324 / 330 |
| pico | 13 / 15 | 283 / 345 | 1239 / 1249 | 16.80 / 33.20 | 77.49 / 80.81 | 283 / 367 | 248 / 254 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.5 MiB / 9.5 MiB | 9.6 MiB / 9.6 MiB | 127.6 KiB / 152.9 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 14.0 MiB / 14.0 MiB | 14.6 MiB / 14.7 MiB | 679.5 KiB / 725.9 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 31.9 MiB / 32.0 MiB | 30.9 MiB / 33.4 MiB | -272.5 KiB / 1.5 MiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 14 / 14 | 3 / 3 | 999 / 999 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 29 / 29 | 16 / 16 | 1538 / 1538 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 84 / 84 | 71 / 71 | 4472 / 4472 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 12 | 11 | 4 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 82 | 67 | 4 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 332 | 414 | 5 | 12 / 238 | lite |

## Endpoints fora da allowlist (503 ou sem resposta)

- nenhum

## Erros de runtime

- nenhum

## Limitacoes

- **Sem Mapbox nem tiles**: o SDK do Mapbox e os tiles nao sao alcancaveis sem rede; a tela cai no Leaflet e os tiles falham. Os numeros medem o DOM, o JavaScript e os quadros da propria app — nao o custo de tiles nem de GPU do Mapbox.
- **Renderizacao por software** (`--disable-gpu`, sem GPU dedicada) numa CPU compartilhada de poucos nucleos: p95 e max sofrem contencao; compare medianas entre execucoes.
- **Relogio real**: o instantaneo e gerado com `now` real no inicio de cada perfil, entao a simulacao das motos anda durante a medicao (diferente do gate, que congela `Date`). Duas execucoes do mesmo perfil veem os mesmos dados com `now` distinto em segundos.
- **Abrir/fechar a doca**: no desktop a alca (`.rd-dock-handle`) nao existe; o ciclo de heap alterna as vistas "Saidas"/"Na rua", que desmonta e remonta os cartoes de corrida. Com a alca visivel (celular) o script a usa e o relatorio diz.
- **Busca**: digitos em vez de letras, para nao disparar a busca de endereco (`POST`), que o benchmark nao responde.
- **Prontidao** inclui o chunk lazy da rota servido do preview local com brotli; nao e o tempo de rede de producao.
- Cada execucao e uma aba nova no mesmo processo do Chromium: caches de compilacao do V8 podem aquecer entre execucoes (o aquecimento descartado existe por isso).

## Arquivos

- `docs/reviews/entregas-v2-2026-09-26/bench/depois-desempenho/dock-pequeno.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/depois-desempenho/dock-operacao.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/depois-desempenho/dock-pico.json`
