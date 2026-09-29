# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 7, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 5 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

## Ambiente

- **Commit**: 3d8f30f6dbf6788fe1e0ac3aa01471fc6e207453 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; tiles dependem da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T15:28:28.093Z
- **Janela parada**: 10000 ms
- **Diagnostico do mapa**: ligado (`mawall.mapDiag`)
- **Capturado em**: 2026-09-29T16:07:07.250Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca pronta (cartoes ou vazio) | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| pico | 250 / 73 | 2.0 MiB | 707 / 724 | 328 / 331 | 1108 / 1130 | 157 / 165 |

"Doca pronta" inclui o carregamento do chunk `RoutesDeliveries` (lazy) e espera cartoes ou o estado vazio real. O perfil vazio registra zero cartoes, nenhuma selecao/rolagem e tempo de primeiro cartao nulo. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 0 / 0 | — / — | 0.00 / 0.00 | 5.60 / 5.60 | 5.70 / 5.70 | 5.80 / 6.00 | 1800 / 1801 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 0 / 1 | 59.50 / 62.00 | 0.00 / 62.00 | 5.60 / 5.60 | 11.10 / 11.10 | 61.10 / 83.30 | 1021 / 1031 |

### Long tasks por gesto (a tarefa conta no gesto em que comecou; mediana / max)

| perfil | gesto | long tasks (n) | >= 50 ms | >= 100 ms | maior (ms) | total (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| pico | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| pico | mapa | 0 / 1 | 0 / 1 | 0 / 0 | 59.50 / 62.00 | 0.00 / 62.00 |

### Modo do mapa por janela (ms no modo completo; mediana / max)

O medidor de qualidade troca o mapa para o modo leve quando o aparelho engasga (menos desenho: sem tracejado andando, sem blur). Uma janela passada mais tempo no modo completo desenha mais; compare as long tasks com esta coluna ao lado.

| perfil | parado | gestos |
| --- | --- | --- |
| pico | 10005 / 10012 | 6576 / 6689 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem a aplicacao, SDK, scripts injetados e sondas do benchmark (`Runtime.evaluate`). A media de (script + layout + estilo) por callback de rAF nao e trabalho proprio p95 nem prova de frame apresentado. Atribuicao e percentis por frame exigem ensaio separado; campos raw ownPerFrameMs permanecem por compatibilidade.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | script+layout+estilo por rAF, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 / 1 | 1802 / 1803 | 3.05 / 3.29 | 556 / 607 | 102 / 107 | 1662 / 1791 | 0.37 / 0.40 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | script+layout+estilo por rAF, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 155 / 159 | 1100 / 1123 | 129 / 137 | 621 / 674 | 347 / 357 | 2836 / 2986 | 1.08 / 1.12 |

## Tecla -> proxy de feedback (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao callback de rAF seguido da tarefa de MessageChannel. Esse proxy nao comprova rasterizacao/apresentacao, nem INP de campo. Event Timing e trace de DrawFrame/apresentacao ficam em ensaios separados. Amostra: todas as teclas das execucoes medidas; campos raw keyPaint mantidos por compatibilidade.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| pico | 40 | 13.10 | 36.32 | 36.70 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| pico | 28.7 MiB / 31.0 MiB | 28.3 MiB / 29.0 MiB | -473.1 KiB / 70.6 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 / 1 | 0 / 0 | 25 / 25 | 25 / 25 | 60 / 60 | 47 / 47 | 2952 / 2952 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| pico | 1 | 0 | 1 | 2 | 160 | 199 | 1 | 12 / 238 | full |

## Endpoints fora da allowlist (503 ou sem resposta)

- nenhum

## Erros de runtime

- nenhum

## Limitacoes

- **Rede e mapa**: fixture sem token Mapbox. Imagens/tiles nativos nao sao interceptados pelo mock HTTP; registre o bloqueio de rede do ambiente quando existir. A carga externa real participa dos numeros quando a rede esta disponivel.
- O padrao usa `--disable-gpu`; `--gpu=hardware` solicita aceleracao. O JSON registra `SystemInfo.getInfo`, pois a flag ou a presenca de um adaptador nao comprovam o renderer ativo. CPU/RAM reais estao em Ambiente; contencao externa nao e controlada pelo harness.
- **Relogio real**: o instantaneo e gerado com `now` real no inicio de cada perfil, entao a simulacao das motos anda durante a medicao (diferente do gate, que congela `Date`). Duas execucoes do mesmo perfil veem os mesmos dados com `now` distinto em segundos.
- **Abrir/fechar a doca**: no desktop a alca (`.rd-dock-handle`) nao existe; o ciclo de heap alterna as vistas "Saidas"/"Na rua", que desmonta e remonta os cartoes de corrida. Com a alca visivel (celular) o script a usa e o relatorio diz.
- **Busca**: digitos em vez de letras, para nao disparar a busca de endereco (`POST`), que o benchmark nao responde.
- **Prontidao** inclui o chunk lazy da rota servido do preview local com brotli; nao e o tempo de rede de producao.
- Cada execucao e uma aba nova no mesmo processo do Chromium: caches de compilacao do V8 podem aquecer entre execucoes (o aquecimento descartado existe por isso).

## Arquivos

- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\windows-gpu-final\dock\dock-pico.json`
