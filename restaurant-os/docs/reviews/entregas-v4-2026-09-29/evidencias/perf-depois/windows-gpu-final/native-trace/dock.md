# Benchmark da doca de entregas (Chromium headless real)

Rota `/app/delivery` do build de producao do painel, servido pelo preview comprimido do gate de navegador; instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 7, `now` = relogio real no inicio de cada perfil) injetado em `/api/delivery/map-snapshot`, `/overview`, `/summary`, `/couriers` e `/isochrone`; `/sinapse/departures` responde OBSERVE (sem cartao). 1 aquecimento descartado e 3 execucoes medidas por perfil; cada execucao e uma aba nova, cache HTTP desligado.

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
- **Capturado em**: 2026-09-29T16:36:58.355Z

## Prontidao (ms desde o inicio da navegacao; mediana / max)

| perfil | entregas / corridas | JSON | doca pronta (cartoes ou vazio) | aba Na rua -> 1o cartao de corrida | Leaflet pronto | load |
| --- | --- | --- | --- | --- | --- | --- |
| estresse | 1000 / 321 | 8.0 MiB | 903 / 917 | 341 / 345 | 1439 / 1447 | 295 / 305 |

"Doca pronta" inclui o carregamento do chunk `RoutesDeliveries` (lazy) e espera cartoes ou o estado vazio real. O perfil vazio registra zero cartoes, nenhuma selecao/rolagem e tempo de primeiro cartao nulo. "Aba Na rua" conta do clique na aba ate o primeiro `.rd-run-card` (MutationObserver na pagina).

## Parado (10 s sem interacao; mediana / max entre execucoes)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 0 / 0 | — / — | 0.00 / 0.00 | 5.60 / 5.60 | 5.70 / 5.70 | 11.20 / 16.70 | 1782 / 1782 |

## Roteiro de gestos (rolar a doca, 5 selecoes, 8 teclas a 120 ms, pan + zoom no mapa)

| perfil | long tasks (n) med / max | long task max (ms) | long tasks total (ms) | rAF p50 (ms) | rAF p95 (ms) | rAF max (ms) | quadros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 1 / 3 | 70.00 / 166 | 70.00 / 300 | 5.60 / 5.60 | 27.16 / 27.80 | 139 / 161 | 783 / 783 |

### Long tasks por gesto (a tarefa conta no gesto em que comecou; mediana / max)

| perfil | gesto | long tasks (n) | >= 50 ms | >= 100 ms | maior (ms) | total (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| estresse | rolar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | selecionar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | digitar | 0 / 0 | 0 / 0 | 0 / 0 | — / — | 0.00 / 0.00 |
| estresse | mapa | 1 / 3 | 1 / 3 | 0 / 1 | 70.00 / 166 | 70.00 / 300 |

### Modo do mapa por janela (ms no modo completo; mediana / max)

O medidor de qualidade troca o mapa para o modo leve quando o aparelho engasga (menos desenho: sem tracejado andando, sem blur). Uma janela passada mais tempo no modo completo desenha mais; compare as long tasks com esta coluna ao lado.

| perfil | parado | gestos |
| --- | --- | --- |
| estresse | 10012 / 10015 | 7546 / 7578 |

## Thread principal por janela (`Performance.getMetrics`; mediana / max entre execucoes)

Deltas dos contadores do renderer do inicio ao fim da janela. Incluem a aplicacao, SDK, scripts injetados e sondas do benchmark (`Runtime.evaluate`). A media de (script + layout + estilo) por callback de rAF nao e trabalho proprio p95 nem prova de frame apresentado. Atribuicao e percentis por frame exigem ensaio separado; campos raw ownPerFrameMs permanecem por compatibilidade.

### Parado

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | script+layout+estilo por rAF, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 10 / 10 | 1783 / 1784 | 11.12 / 11.18 | 939 / 944 | 187 / 187 | 2847 / 2867 | 0.64 / 0.64 |

### Gestos

| perfil | layouts | recalculos de estilo | layout (ms) | estilo (ms) | script (ms) | thread ocupado (ms) | script+layout+estilo por rAF, media (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 113 / 113 | 860 / 861 | 156 / 158 | 674 / 694 | 574 / 583 | 3994 / 4101 | 1.80 / 1.82 |

## Tecla -> proxy de feedback (busca da doca, 8 teclas por execucao)

Do `keydown` (ouvinte em captura) ao callback de rAF seguido da tarefa de MessageChannel. Esse proxy nao comprova rasterizacao/apresentacao, nem INP de campo. Event Timing e trace de DrawFrame/apresentacao ficam em ensaios separados. Amostra: todas as teclas das execucoes medidas; campos raw keyPaint mantidos por compatibilidade.

| perfil | teclas | p50 (ms) | p95 (ms) | max (ms) |
| --- | --- | --- | --- | --- |
| estresse | 24 | 23.15 | 72.88 | 79.40 |

## Heap JS (apos `collectGarbage`; 3 ciclos abrir/fechar)

| perfil | antes | depois | delta (med / max) | mecanismo |
| --- | --- | --- | --- | --- |
| estresse | 87.9 MiB / 90.0 MiB | 87.7 MiB / 90.0 MiB | -237.0 KiB / -98.7 KiB | abas Saidas/Na rua (alca so existe no celular) |

## Contagens no fim da execucao (mediana / max)

| perfil | .leaflet-container | .mapboxgl-canvas | cartoes de corrida | linhas da doca | marcadores Leaflet | veiculos | nos DOM | erros de runtime | endpoints fora da allowlist |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 1 / 1 | 0 / 0 | 25 / 25 | 25 / 25 | 196 / 196 | 183 / 183 | 7467 / 7468 | 0 | 0 |

## Diagnostico do mapa (`window.__mawallMapDiag`, ultima execucao)

| perfil | mapCreated | mapDestroyed | loopsAlive | listeners | setDataCalls | sourceGeometryRebuilds | reconciles | marcadores ricos / leves | lastQuality |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| estresse | 1 | 0 | 1 | 2 | 869 | 1043 | 1 | 12 / 988 | full |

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

- `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\windows-gpu-final\native-trace\dock-estresse.json`
