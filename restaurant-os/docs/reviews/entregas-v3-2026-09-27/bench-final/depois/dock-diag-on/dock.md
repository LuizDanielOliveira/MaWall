# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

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
- **Janela parada**: 10000 ms
- **Diagnostico do mapa**: ligado (`mawall.mapDiag`)
- **Capturado em**: 2026-09-28T23:16:37.967Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| operacao | 60 / 17 | 481.8 KiB | 647 / 660 | 355 / 365 | 1062 / 1079 | 107 / 121 |
| pico | 250 / 83 | 2.0 MiB | 700 / 778 | 341 / 345 | 1192 / 1311 | 150 / 188 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 16.80 / 33.30 | 599 / 600 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.80 | 16.80 / 33.40 | 600 / 600 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 33.40 / 66.60 | 379 / 386 |
| pico | 4 / 4 | 86.00 / 194 | 293 / 390 | 16.70 / 16.70 | 33.30 / 33.40 | 117 / 133 | 357 / 366 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem as sondas do proprio benchmark (`Runtime.evaluate`), entao sao um teto. "Trabalho proprio por quadro" e a MEDIA de (script + layout + estilo) pelos quadros da janela; o p95 por quadro exige trace e nao e medido aqui.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 4 / 4 | 601 / 601 | 0.26 / 0.27 | 181 / 199 | 70.62 / 74.18 | 524 / 586 | 0.41 / 0.45 |
| pico | 36 / 37 | 601 / 601 | 5.87 / 7.12 | 582 / 597 | 217 / 245 | 1643 / 1670 | 1.36 / 1.40 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 125 / 131 | 490 / 494 | 60.36 / 62.79 | 244 / 258 | 294 / 307 | 1361 / 1397 | 1.57 / 1.64 |
| pico | 147 / 153 | 456 / 471 | 182 / 227 | 609 / 666 | 440 / 553 | 2868 / 3310 | 3.35 / 4.17 |

## Tecla -> quadro pintado (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao primeiro callback depois da pintura seguinte (rAF + MessageChannel). Amostra: todas as teclas das execucoes medidas.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| operacao | 40 | 17.55 | 23.03 | 30.80 |
| pico | 40 | 23.05 | 44.43 | 62.50 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| operacao | 15.9 MiB / 16.2 MiB | 13.4 MiB / 13.4 MiB | -2.5 MiB / -950.1 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 29.9 MiB / 30.2 MiB | 29.5 MiB / 30.1 MiB | -150.7 KiB / 76.7 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 26 / 26 | 13 / 13 | 1198 / 1198 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 69 / 69 | 56 / 56 | 3785 / 3795 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 1 | 0 | 1 | 2 | 59 | 48 | 6 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 269 | 322 | 6 | 12 / 238 | full |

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

- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock-diag-on/dock-operacao.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock-diag-on/dock-pico.json`
