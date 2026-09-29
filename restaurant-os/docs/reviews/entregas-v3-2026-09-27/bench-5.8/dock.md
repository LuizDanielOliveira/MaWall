# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 89f409f2c31a7799703edc87a293804951715802 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.80GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-28T10:45:29.757Z
- **Janela parada**: 10000 ms
- **Capturado em**: 2026-09-28T11:00:12.125Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| operacao | 60 / 17 | 481.8 KiB | 825 / 859 | 348 / 354 | 1269 / 1295 | 148 / 167 |
| pico | 250 / 83 | 2.0 MiB | 976 / 1000 | 390 / 390 | 1539 / 1551 | 194 / 202 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 50.00 / 50.00 | 579 / 585 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.26 / 33.30 | 50.10 / 283 | 549 / 563 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.40 / 33.40 | 83.30 / 83.30 | 346 / 347 |
| pico | 10 / 10 | 175 / 223 | 812 / 887 | 16.70 / 33.20 | 50.10 / 66.61 | 167 / 350 | 301 / 305 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| operacao | 13.8 MiB / 15.9 MiB | 13.3 MiB / 13.4 MiB | -482.8 KiB / -393.6 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 30.1 MiB / 30.2 MiB | 30.8 MiB / 31.3 MiB | 722.9 KiB / 1.2 MiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 26 / 26 | 13 / 13 | 1197 / 1197 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 69 / 69 | 56 / 56 | 3785 / 3785 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| operacao | 1 | 0 | 1 | 2 | 59 | 48 | 6 | 12 / 48 | full |
| pico | 1 | 0 | 1 | 2 | 216 | 269 | 6 | 12 / 238 | full |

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

- `docs/reviews/entregas-v3-2026-09-27/bench-5.8/dock-operacao.json`
- `docs/reviews/entregas-v3-2026-09-27/bench-5.8/dock-pico.json`
