# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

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
- **Janela parada**: 10000 ms
- **Diagnostico do mapa**: ligado (`mawall.mapDiag`)
- **Capturado em**: 2026-09-28T22:32:03.357Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 88.5 KiB | 585 / 658 | 348 / 365 | 967 / 1222 | 98.80 / 105 |
| operacao | 60 / 17 | 474.1 KiB | 628 / 651 | 332 / 334 | 1054 / 1060 | 98.30 / 118 |
| pico | 250 / 83 | 2.0 MiB | 779 / 846 | 354 / 360 | 1308 / 1387 | 147 / 165 |
| estresse | 1000 / 318 | 7.9 MiB | 1095 / 1121 | 440 / 492 | 2099 / 2141 | 274 / 300 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.40 | 50.00 / 66.70 | 548 / 576 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.70 | 16.80 / 16.80 | 599 / 600 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.71 / 16.80 | 16.80 / 50.10 | 599 / 600 |
| estresse | 3 / 6 | 57.00 / 280 | 163 / 582 | 16.70 / 16.70 | 33.40 / 50.00 | 66.70 / 283 | 511 / 522 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.40 / 33.40 | 50.00 / 50.10 | 317 / 321 |
| operacao | 1 / 3 | 67.00 / 68.00 | 55.00 / 181 | 16.70 / 16.70 | 16.80 / 33.30 | 66.70 / 83.40 | 383 / 390 |
| pico | 5 / 8 | 148 / 320 | 531 / 649 | 16.70 / 16.70 | 33.40 / 49.90 | 183 / 200 | 339 / 350 |
| estresse | 37 / 40 | 508 / 678 | 4889 / 5601 | 33.30 / 33.40 | 117 / 170 | 533 / 600 | 223 / 229 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem as sondas do proprio benchmark (`Runtime.evaluate`), entao sao um teto. "Trabalho proprio por quadro" e a MEDIA de (script + layout + estilo) pelos quadros da janela; o p95 por quadro exige trace e nao e medido aqui.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | 549 / 577 | 0.00 / 0.00 | 141 / 142 | 36.08 / 37.51 | 419 / 424 | 0.32 / 0.33 |
| operacao | 4 / 4 | 600 / 601 | 0.28 / 0.39 | 244 / 252 | 72.18 / 75.10 | 653 / 676 | 0.52 / 0.54 |
| pico | 36 / 37 | 600 / 601 | 6.36 / 8.08 | 761 / 794 | 208 / 218 | 1866 / 1884 | 1.64 / 1.70 |
| estresse | 40 / 42 | 513 / 523 | 13.06 / 14.38 | 2569 / 2713 | 479 / 584 | 5863 / 6417 | 5.99 / 7.37 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 100 / 102 | 411 / 415 | 27.13 / 30.67 | 178 / 198 | 180 / 191 | 915 / 980 | 1.25 / 1.31 |
| operacao | 123 / 126 | 489 / 501 | 73.89 / 114 | 305 / 331 | 326 / 374 | 1584 / 1672 | 1.94 / 2.01 |
| pico | 151 / 152 | 440 / 454 | 192 / 220 | 797 / 813 | 589 / 646 | 3474 / 3789 | 4.64 / 4.99 |
| estresse | 133 / 137 | 319 / 326 | 319 / 355 | 1829 / 2296 | 1903 / 2044 | 9799 / 10585 | 17.90 / 21.94 |

## Tecla -> quadro pintado (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao primeiro callback depois da pintura seguinte (rAF + MessageChannel). Amostra: todas as teclas das execucoes medidas.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| pequeno | 40 | 18.50 | 40.98 | 50.10 |
| operacao | 40 | 19.25 | 26.73 | 34.90 |
| pico | 40 | 24.95 | 54.02 | 77.50 |
| estresse | 40 | 71.10 | 270 | 370 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.6 MiB / 9.6 MiB | 9.0 MiB / 9.1 MiB | -480.6 KiB / -326.6 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 16.1 MiB / 16.4 MiB | 13.7 MiB / 13.8 MiB | -2.4 MiB / -1.8 MiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 31.7 MiB / 32.2 MiB | 31.1 MiB / 32.2 MiB | -450.2 KiB / -57.3 KiB | abas Saidas/Na rua (alca so existe no celular) |
| estresse | 93.6 MiB / 93.9 MiB | 93.2 MiB / 94.1 MiB | -501.1 KiB / 475.4 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 14 / 14 | 3 / 3 | 712 / 712 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 29 / 29 | 16 / 16 | 1252 / 1252 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 84 / 84 | 71 / 71 | 4077 / 4087 | 0 | 0 |
| estresse | 1 / 1 | 0 / 0 | 127 / 127 | 127 / 127 | 269 / 269 | 256 / 256 | 12881 / 12881 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 12 | 11 | 5 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 84 | 68 | 6 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 414 | 496 | 6 | 12 / 238 | full |
| estresse | 1 | 0 | 1 | 2 | 1589 | 1907 | 6 | 12 / 988 | lite |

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

- `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/dock/dock-pequeno.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/dock/dock-operacao.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/dock/dock-pico.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/antes/dock/dock-estresse.json`
