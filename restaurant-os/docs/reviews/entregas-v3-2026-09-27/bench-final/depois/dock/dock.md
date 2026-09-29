# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 6ccd8bc17f488879cfd248fbb2a0b1fec8c7cf67 (arvore com mudancas nao commitadas)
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
- **Capturado em**: 2026-09-28T22:44:16.252Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 89.8 KiB | 611 / 750 | 335 / 345 | 962 / 1106 | 104 / 160 |
| operacao | 60 / 17 | 481.8 KiB | 661 / 705 | 338 / 352 | 1065 / 1115 | 115 / 118 |
| pico | 250 / 83 | 2.0 MiB | 784 / 840 | 346 / 354 | 1253 / 1308 | 151 / 172 |
| estresse | 1000 / 318 | 8.0 MiB | 1162 / 1255 | 464 / 509 | 1883 / 1989 | 289 / 304 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.30 | 49.90 / 50.00 | 563 / 592 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 16.80 / 33.40 | 599 / 600 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.80 | 16.80 / 33.30 | 599 / 600 |
| estresse | 1 / 4 | 57.00 / 62.00 | 55.00 / 230 | 16.70 / 16.70 | 16.80 / 16.80 | 50.00 / 66.70 | 587 / 592 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.40 | 50.00 / 100 | 323 / 326 |
| operacao | 0 / 1 | 50.00 / 50.00 | 0.00 / 50.00 | 16.70 / 16.70 | 16.80 / 16.80 | 50.00 / 66.60 | 383 / 386 |
| pico | 3 / 6 | 119 / 179 | 234 / 507 | 16.70 / 16.70 | 33.40 / 33.40 | 133 / 133 | 359 / 366 |
| estresse | 22 / 26 | 306 / 311 | 1964 / 2538 | 16.70 / 16.70 | 83.30 / 100 | 300 / 367 | 293 / 296 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem as sondas do proprio benchmark (`Runtime.evaluate`), entao sao um teto. "Trabalho proprio por quadro" e a MEDIA de (script + layout + estilo) pelos quadros da janela; o p95 por quadro exige trace e nao e medido aqui.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | 564 / 593 | 0.00 / 0.00 | 132 / 142 | 35.14 / 35.97 | 405 / 421 | 0.29 / 0.33 |
| operacao | 4 / 4 | 600 / 601 | 0.27 / 0.37 | 191 / 264 | 73.08 / 93.73 | 563 / 662 | 0.44 / 0.57 |
| pico | 36 / 37 | 601 / 601 | 6.13 / 7.28 | 589 / 614 | 216 / 227 | 1656 / 1696 | 1.35 / 1.40 |
| estresse | 42 / 43 | 588 / 593 | 9.35 / 10.55 | 1623 / 1785 | 448 / 550 | 3712 / 4261 | 3.50 / 4.10 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 97 / 99 | 417 / 420 | 27.03 / 32.12 | 176 / 189 | 183 / 190 | 916 / 963 | 1.18 / 1.36 |
| operacao | 128 / 130 | 494 / 499 | 61.09 / 84.08 | 255 / 269 | 281 / 315 | 1392 / 1460 | 1.62 / 1.68 |
| pico | 145 / 150 | 457 / 465 | 195 / 247 | 638 / 771 | 474 / 582 | 2977 / 3452 | 3.60 / 4.42 |
| estresse | 139 / 142 | 387 / 393 | 295 / 315 | 1342 / 1428 | 1155 / 1320 | 6621 / 6964 | 9.54 / 10.33 |

## Tecla -> quadro pintado (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao primeiro callback depois da pintura seguinte (rAF + MessageChannel). Amostra: todas as teclas das execucoes medidas.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| pequeno | 40 | 17.85 | 29.65 | 35.10 |
| operacao | 40 | 18.95 | 23.71 | 24.70 |
| pico | 40 | 24.65 | 48.29 | 62.20 |
| estresse | 40 | 42.60 | 76.01 | 81.70 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.4 MiB / 9.6 MiB | 8.9 MiB / 9.0 MiB | -450.5 KiB / -387.9 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 15.9 MiB / 16.1 MiB | 13.4 MiB / 13.4 MiB | -2.5 MiB / -1.0 MiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 30.1 MiB / 30.9 MiB | 29.6 MiB / 30.6 MiB | -317.9 KiB / -91.3 KiB | abas Saidas/Na rua (alca so existe no celular) |
| estresse | 88.4 MiB / 89.6 MiB | 87.5 MiB / 90.4 MiB | -345.9 KiB / 1.0 MiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 13 / 13 | 2 / 2 | 700 / 700 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 26 / 26 | 13 / 13 | 1198 / 1198 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 69 / 69 | 56 / 56 | 3785 / 3785 | 0 | 0 |
| estresse | 1 / 1 | 0 / 0 | 127 / 127 | 127 / 127 | 191 / 191 | 178 / 178 | 11311 / 11314 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 7 | 7 | 5 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 59 | 48 | 6 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 216 | 269 | 6 | 12 / 238 | full |
| estresse | 1 | 0 | 1 | 2 | 799 | 959 | 6 | 12 / 988 | lite |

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

- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock/dock-pequeno.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock/dock-operacao.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock/dock-pico.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/depois/dock/dock-estresse.json`
