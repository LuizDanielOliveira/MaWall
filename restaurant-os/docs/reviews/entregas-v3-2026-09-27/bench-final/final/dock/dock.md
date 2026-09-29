# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 0febb15581318d563d9ae5faf08d8c680dcf00ad
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T04:34:16.072Z
- **Janela parada**: 10000 ms
- **Diagnostico do mapa**: ligado (`mawall.mapDiag`)
- **Capturado em**: 2026-09-29T04:35:27.770Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 89.8 KiB | 618 / 645 | 345 / 372 | 973 / 990 | 104 / 113 |
| operacao | 60 / 17 | 481.8 KiB | 647 / 655 | 334 / 341 | 1041 / 1053 | 103 / 118 |
| pico | 250 / 83 | 2.0 MiB | 745 / 787 | 348 / 353 | 1225 / 1276 | 164 / 194 |
| estresse | 1000 / 318 | 8.0 MiB | 1178 / 1225 | 463 / 583 | 1841 / 1924 | 274 / 299 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.40 | 50.00 / 50.10 | 553 / 581 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.70 | 16.80 / 33.40 | 599 / 599 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.71 | 33.40 / 83.30 | 598 / 599 |
| estresse | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 50.10 / 66.60 | 588 / 594 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.40 / 33.40 | 50.00 / 50.10 | 320 / 330 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.80 | 50.00 / 50.00 | 382 / 391 |
| pico | 2 / 5 | 99.00 / 160 | 163 / 514 | 16.70 / 16.70 | 33.40 / 33.40 | 100 / 183 | 353 / 364 |
| estresse | 22 / 26 | 302 / 528 | 2128 / 2476 | 16.70 / 16.70 | 74.18 / 83.40 | 283 / 317 | 278 / 291 |

### Long tasks por gesto (a tarefa conta no gesto em que comecou; mediana / max)

| perfil | gesto | long tasks (n) | >= 50 ms | >= 100 ms | maior (ms) | total (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pequeno | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pequeno | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pequeno | mapa | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| operacao | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| operacao | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| operacao | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| operacao | mapa | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | mapa | 2 / 5 | 2 / 5 | 0 / 2 | 99.00 / 160 | 163 / 514 |
| estresse | rolar | 0 / 1 | 0 / 1 | 0 / 0 | 50.00 / 50.00 | 0.00 / 50.00 |
| estresse | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | mapa | 22 / 25 | 22 / 25 | 4 / 6 | 302 / 528 | 2128 / 2426 |

### Modo do mapa por janela (ms no modo completo; mediana / max)

O medidor de qualidade troca o mapa para o modo leve quando o aparelho engasga (menos desenho: sem tracejado andando, sem blur). Uma janela passada mais tempo no modo completo desenha mais; compare as long tasks com esta coluna ao lado.

| perfil | parado | gestos |
| --- | --- | --- |
| pequeno | 10005 / 10005 | 6099 / 6266 |
| operacao | 10005 / 10006 | 6559 / 6598 |
| pico | 10005 / 10025 | 6844 / 7115 |
| estresse | 10004 / 10006 | 9089 / 9579 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem as sondas do proprio benchmark (`Runtime.evaluate`), entao sao um teto. "Trabalho proprio por quadro" e a MEDIA de (script + layout + estilo) pelos quadros da janela; o p95 por quadro exige trace e nao e medido aqui.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | 555 / 582 | 0.00 / 0.00 | 128 / 139 | 28.52 / 31.63 | 391 / 417 | 0.29 / 0.31 |
| operacao | 4 / 4 | 601 / 601 | 0.27 / 0.28 | 201 / 202 | 45.98 / 49.84 | 535 / 543 | 0.41 / 0.42 |
| pico | 37 / 37 | 599 / 600 | 6.66 / 7.59 | 559 / 586 | 98.38 / 101 | 1457 / 1522 | 1.12 / 1.17 |
| estresse | 42 / 43 | 589 / 596 | 9.42 / 9.69 | 1520 / 1607 | 167 / 174 | 3375 / 3592 | 2.88 / 3.03 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 95 / 98 | 417 / 420 | 26.39 / 29.24 | 176 / 191 | 173 / 185 | 896 / 968 | 1.17 / 1.26 |
| operacao | 122 / 126 | 492 / 497 | 57.12 / 64.65 | 248 / 252 | 238 / 256 | 1319 / 1369 | 1.42 / 1.44 |
| pico | 142 / 144 | 444 / 459 | 201 / 242 | 601 / 716 | 331 / 341 | 2805 / 3183 | 3.17 / 3.73 |
| estresse | 141 / 149 | 373 / 389 | 319 / 332 | 1218 / 1315 | 817 / 880 | 6618 / 6894 | 8.41 / 9.02 |

## Tecla -> quadro pintado (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao primeiro callback depois da pintura seguinte (rAF + MessageChannel). Amostra: todas as teclas das execucoes medidas.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| pequeno | 40 | 21.30 | 28.85 | 35.10 |
| operacao | 40 | 18.00 | 28.25 | 30.60 |
| pico | 40 | 24.00 | 70.48 | 84.10 |
| estresse | 40 | 45.70 | 80.83 | 140 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.5 MiB / 9.6 MiB | 8.9 MiB / 8.9 MiB | -581.4 KiB / -385.4 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 14.7 MiB / 15.5 MiB | 13.4 MiB / 13.5 MiB | -1.2 MiB / -887.7 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 30.5 MiB / 30.8 MiB | 30.3 MiB / 30.4 MiB | -193.7 KiB / -81.2 KiB | abas Saidas/Na rua (alca so existe no celular) |
| estresse | 87.2 MiB / 88.0 MiB | 86.7 MiB / 87.0 MiB | -530.4 KiB / -159.2 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 13 / 13 | 2 / 2 | 700 / 700 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 26 / 26 | 13 / 13 | 1198 / 1198 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 69 / 69 | 56 / 56 | 3785 / 3785 | 0 | 0 |
| estresse | 1 / 1 | 0 / 0 | 127 / 127 | 127 / 127 | 191 / 191 | 178 / 178 | 11314 / 11314 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 7 | 7 | 1 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 59 | 48 | 1 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 216 | 269 | 1 | 12 / 238 | full |
| estresse | 1 | 0 | 1 | 2 | 799 | 959 | 1 | 12 / 988 | lite |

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

- `docs/reviews/entregas-v3-2026-09-27/bench-final/final/dock/dock-pequeno.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/final/dock/dock-operacao.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/final/dock/dock-pico.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-final/final/dock/dock-estresse.json`
