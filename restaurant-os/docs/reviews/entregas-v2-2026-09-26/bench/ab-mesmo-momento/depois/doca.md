# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: bd159c0a1ac23b996e58a5abf2d6eac627e76b37 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-27T07:50:49.472Z
- **Janela parada**: 10000 ms
- **Capturado em**: 2026-09-27T08:43:41.075Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 88.5 KiB | 777 / 832 | 380 / 380 | 1229 / 1387 | 146 / 166 |
| pico | 250 / 83 | 2.0 MiB | 956 / 960 | 378 / 380 | 1565 / 1619 | 187 / 211 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 33.30 / 33.40 | 50.00 / 50.00 | 66.70 / 83.40 | 281 / 299 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.30 / 33.30 | 50.10 / 50.10 | 560 / 571 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 58.00 / 87.00 | 58.00 / 87.00 | 49.90 / 49.90 | 66.70 / 66.70 | 100 / 133 | 164 / 165 |
| pico | 11 / 16 | 343 / 363 | 1241 / 1884 | 33.20 / 33.30 | 66.70 / 83.30 | 333 / 367 | 248 / 260 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.5 MiB / 9.8 MiB | 9.4 MiB / 9.6 MiB | -40.0 KiB / 129.4 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 31.3 MiB / 31.9 MiB | 31.3 MiB / 32.9 MiB | 39.6 KiB / 1.1 MiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 14 / 14 | 3 / 3 | 999 / 999 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 84 / 84 | 71 / 71 | 4472 / 4472 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 12 | 11 | 4 | 10 / 0 | full |
| pico | 1 | 0 | 1 | 2 | 414 | 496 | 5 | 12 / 238 | lite |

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

- `/tmp/claude-0/-home-user-MaWall/11f326f0-c4d3-53ac-92eb-34a14ac27c4f/scratchpad/ab/depois/doca/dock-pequeno.json`
- `/tmp/claude-0/-home-user-MaWall/11f326f0-c4d3-53ac-92eb-34a14ac27c4f/scratchpad/ab/depois/doca/dock-pico.json`
