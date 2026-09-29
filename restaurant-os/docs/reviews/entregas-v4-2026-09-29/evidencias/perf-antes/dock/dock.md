# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 7, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: ccd7f6d10762b8fa447a485fa88ac2891c94b6f4 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T09:07:31.572Z
- **Janela parada**: 10000 ms
- **Diagnostico do mapa**: ligado (`mawall.mapDiag`)
- **Capturado em**: 2026-09-29T09:11:05.520Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca com cartoes | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pico | 250 / 73 | 2.0 MiB | 721 / 761 | 343 / 348 | 1176 / 1230 | 163 / 172 |
| estresse | 1000 / 321 | 8.0 MiB | 1128 / 1181 | 459 / 490 | 1771 / 2045 | 328 / 382 |

"Doca com cartoes" inclui o carregamento do chunk `RoutesDeliveries` (lazy) a partir do preview local. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 16.80 / 33.40 | 50.10 / 50.10 | 587 / 593 |
| estresse | 0 / 0 | — / — | 0.00 / 0.00 | 16.70 / 16.70 | 33.40 / 36.78 | 50.10 / 50.10 | 473 / 509 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 / 2 | 66.50 / 79.00 | 65.00 / 132 | 16.70 / 33.30 | 50.00 / 50.10 | 83.40 / 150 | 323 / 333 |
| estresse | 9 / 14 | 877 / 1020 | 1427 / 2060 | 33.30 / 33.35 | 66.70 / 83.40 | 900 / 1067 | 247 / 281 |

### Long tasks por gesto (a tarefa conta no gesto em que comecou; mediana / max)

| perfil | gesto | long tasks (n) | >= 50 ms | >= 100 ms | maior (ms) | total (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| pico | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | digitar | 1 / 1 | 1 / 1 | 0 / 0 | 66.50 / 79.00 | 65.00 / 79.00 |
| pico | mapa | 0 / 1 | 0 / 1 | 0 / 0 | 52.50 / 53.00 | 0.00 / 53.00 |
| estresse | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | digitar | 1 / 4 | 1 / 4 | 1 / 1 | 877 / 1020 | 877 / 1205 |
| estresse | mapa | 7 / 10 | 7 / 10 | 1 / 2 | 120 / 203 | 535 / 855 |

### Modo do mapa por janela (ms no modo completo; mediana / max)

O medidor de qualidade troca o mapa para o modo leve quando o aparelho engasga (menos desenho: sem tracejado andando, sem blur). Uma janela passada mais tempo no modo completo desenha mais; compare as long tasks com esta coluna ao lado.

| perfil | parado | gestos |
| --- | --- | --- |
| pico | 10010 / 10013 | 7359 / 7756 |
| estresse | 10007 / 10007 | 9746 / 10213 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem as sondas do proprio benchmark (`Runtime.evaluate`), entao sao um teto. "Trabalho proprio por quadro" e a MEDIA de (script + layout + estilo) pelos quadros da janela; o p95 por quadro exige trace e nao e medido aqui.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 34 / 37 | 588 / 595 | 8.60 / 10.19 | 446 / 470 | 81.81 / 83.70 | 1331 / 1355 | 0.91 / 1.06 |
| estresse | 42 / 44 | 474 / 510 | 12.81 / 13.78 | 1278 / 1325 | 164 / 178 | 3559 / 3679 | 3.15 / 3.34 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | trabalho proprio por quadro, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 142 / 145 | 425 / 429 | 226 / 313 | 511 / 524 | 341 / 385 | 2424 / 2700 | 3.31 / 4.51 |
| estresse | 242 / 246 | 446 / 475 | 933 / 1036 | 1260 / 1322 | 764 / 794 | 5944 / 6404 | 12.51 / 12.81 |

## Tecla -> quadro pintado (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao primeiro callback depois da pintura seguinte (rAF + MessageChannel). Amostra: todas as teclas das execucoes medidas.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| pico | 40 | 23.90 | 82.27 | 103 |
| estresse | 40 | 49.85 | 958 | 1096 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pico | 28.4 MiB / 28.5 MiB | 28.2 MiB / 28.2 MiB | -252.1 KiB / 147.0 KiB | abas Saidas/Na rua (alca so existe no celular) |
| estresse | 89.5 MiB / 91.2 MiB | 88.8 MiB / 90.7 MiB | -272.8 KiB / 28.4 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 / 1 | 0 / 0 | 26 / 26 | 26 / 26 | 60 / 60 | 47 / 47 | 3138 / 3139 | 0 | 0 |
| estresse | 1 / 1 | 0 / 0 | 128 / 128 | 128 / 128 | 196 / 196 | 183 / 183 | 11492 / 11493 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 | 0 | 1 | 2 | 199 | 238 | 1 | 12 / 238 | full |
| estresse | 1 | 0 | 1 | 2 | 869 | 1043 | 1 | 12 / 988 | lite |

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

- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-antes\dock\dock-pico.json`
- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-antes\dock\dock-estresse.json`
