# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`. 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 7dce756e7ff64e0011a0aa998381dc4df4c4a435 (arvore com mudancas nao commitadas)
- **Node**: v22.22.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-26T12:09:42.501Z
- **Janela parada**: 10000 ms
- **Capturado em**: 2026-09-26T12:09:49.717Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pequeno | 10 / 3 | 88.5 KiB | 594 / 619 | 338 / 341 | 993 / 1018 | 93.10 / 96.60 |
| operacao | 60 / 17 | 474.1 KiB | 600 / 602 | 330 / 334 | 1085 / 1097 | 99.40 / 104 |
| pico | 250 / 83 | 2.0 MiB | 735 / 785 | 338 / 355 | 1378 / 1425 | 137 / 139 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 50.00 / 50.10 | 582 / 586 |
| operacao | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 16.80 | 33.30 / 33.30 | 598 / 599 |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.70 / 16.80 | 16.80 / 33.30 | 600 / 600 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 4 | 85.00 / 92.00 | 85.00 / 293 | 16.70 / 16.70 | 33.40 / 33.40 | 83.30 / 133 | 263 / 264 |
| operacao | 9 / 11 | 94.00 / 114 | 601 / 714 | 16.70 / 16.70 | 33.30 / 33.30 | 117 / 133 | 357 / 358 |
| pico | 27 / 27 | 254 / 283 | 3128 / 3251 | 16.70 / 16.70 | 84.22 / 99.90 | 300 / 317 | 292 / 300 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pequeno | 9.9 MiB / 9.9 MiB | 10.1 MiB / 10.1 MiB | 160.4 KiB / 181.6 KiB | abas Saidas/Na rua (alca so existe no celular) |
| operacao | 16.4 MiB / 16.5 MiB | 16.1 MiB / 16.1 MiB | -307.2 KiB / -245.1 KiB | abas Saidas/Na rua (alca so existe no celular) |
| pico | 36.8 MiB / 37.0 MiB | 35.9 MiB / 36.1 MiB | -1005.1 KiB / 90.7 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 / 1 | 0 / 0 | 1 / 1 | 1 / 1 | 14 / 14 | 3 / 3 | 996 / 1006 | 0 | 0 |
| operacao | 1 / 1 | 0 / 0 | 6 / 6 | 6 / 6 | 29 / 29 | 16 / 16 | 1544 / 1544 | 0 | 0 |
| pico | 1 / 1 | 0 / 0 | 43 / 43 | 43 / 43 | 84 / 84 | 71 / 71 | 4472 / 4472 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pequeno | 1 | 0 | 1 | 2 | 10 | 11 | 4 | 10 / 0 | full |
| operacao | 1 | 0 | 1 | 2 | 66 | 67 | 4 | 12 / 48 | full |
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

- `docs/reviews/entregas-v2-2026-09-26/bench/dock-pequeno.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/dock-operacao.json`
- `docs/reviews/entregas-v2-2026-09-26/bench/dock-pico.json`
