# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 9ad00a02bb0734b1a8d9c59dcff02bb612f3b50e (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-26T22:17:27.287Z
- **Janela parada**: 10000 ms
- **Capturado em**: 2026-09-26T22:25:44.803Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 88.5 KiB | 584 / 624 | 336 / 353 | 1042 / 1280 | 99.70 / 111 |
| operacao | 60 / 17 | 474.1 KiB | 626 / 635 | 325 / 333 | 1119 / 1169 | 104 / 118 |
| pico | 250 / 83 | 2.0 MiB | 736 / 777 | 345 / 345 | 1387 / 1393 | 143 / 155 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.30 | 50.00 / 50.10 | 547 / 567 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.80 | 16.80 / 33.20 | 599 / 600 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.71 / 16.80 | 16.80 / 16.80 | 600 / 600 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 2 | 67.00 / 76.00 | 76.00 / 119 | 16.70 / 16.80 | 33.48 / 49.90 | 83.40 / 83.40 | 257 / 265 |
| operacao | 13 / 16 | 106 / 123 | 863 / 1109 | 16.70 / 16.70 | 33.30 / 33.30 | 167 / 167 | 355 / 358 |
| pico | 27 / 28 | 216 / 285 | 2836 / 3104 | 16.70 / 16.70 | 83.40 / 83.40 | 267 / 333 | 302 / 302 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.4 MiB / 9.8 MiB | 9.3 MiB / 9.6 MiB | -68.4 KiB / 216.5 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 14.4 MiB / 14.5 MiB | 14.9 MiB / 14.9 MiB | 379.6 KiB / 513.0 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 31.1 MiB / 31.7 MiB | 30.5 MiB / 31.1 MiB | -614.7 KiB / 60.3 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 14 / 14 | 3 / 3 | 997 / 997 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 29 / 29 | 16 / 16 | 1544 / 1545 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 84 / 84 | 71 / 71 | 4473 / 4473 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 10 | 11 | 4 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 66 | 67 | 4 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 250 | 332 | 5 | 12 / 238 | lite |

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

- `docs/reviews/entregas-v2-2026-09-26/bench/dock-pequeno.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/dock-operacao.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/dock-pico.json`
