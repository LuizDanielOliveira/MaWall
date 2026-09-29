# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 7b055cf70ba9e95189de224fa83ffd2563775a52
- **Node**: v22.23.2
- **Sistema**: linux 6.18.44-fc-v37 x64
- **CPU**: Intel(R) Xeon(R) Processor @ 2.10GHz × 4
- **Memoria**: 16095.7 MiB
- **Chromium**: Chrome/141.0.7390.37 (/opt/pw-browsers/chromium-1194/chrome-linux/chrome)
- **Viewport**: 1440×900, headless, `--disable-gpu`
- **Modo do mapa**: leaflet (sem token Mapbox; tiles indisponiveis sem rede)
- **Build (dist/index.html)**: 2026-09-29T01:20:51.327Z
- **Execucao**: 2026-09-29T03:13:08.877Z -> 2026-09-29T04:13:19.430Z
- **Capturado em**: 2026-09-29T03:13:05.839Z

## 60 minutos de operacao (P05)

Perfil **operacao**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | heap JS apos o censo | nos DOM | ouvintes JS | ouvintes JS apos o censo | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 13.0 MiB | — | 2247 | 719 | — | — | — | — | 1 | 1 | 2 |
| 1 | 13.9 MiB | 14.2 MiB | 2263 | 713 | 762 | 5 | 398 | 16.80 | 1 | 1 | 8 |
| 5 | 15.2 MiB | 15.4 MiB | 2594 | 751 | 800 | 3 | 252 | 16.80 | 1 | 1 | 32 |
| 10 | 14.3 MiB | 14.6 MiB | 2581 | 752 | 801 | 7 | 461 | 16.80 | 1 | 1 | 62 |
| 15 | 15.0 MiB | 15.3 MiB | 2588 | 752 | 801 | 14 | 1905 | 16.80 | 1 | 1 | 91 |
| 20 | 16.6 MiB | 16.3 MiB | 2572 | 803 | 754 | 19 | 1661 | 33.30 | 1 | 1 | 121 |
| 25 | 14.5 MiB | 14.8 MiB | 2577 | 752 | 801 | 7 | 662 | 16.80 | 1 | 1 | 151 |
| 30 | 16.2 MiB | 15.8 MiB | 2552 | 790 | 741 | 15 | 1311 | 33.30 | 1 | 1 | 181 |
| 35 | 16.0 MiB | 15.5 MiB | 2548 | 783 | 783 | 10 | 683 | 16.80 | 1 | 1 | 211 |
| 40 | 15.0 MiB | 14.5 MiB | 2592 | 805 | 809 | 2 | 108 | 16.80 | 1 | 1 | 241 |
| 45 | 14.6 MiB | 14.8 MiB | 2579 | 816 | 831 | 15 | 1312 | 16.80 | 1 | 1 | 271 |
| 50 | 15.5 MiB | 15.7 MiB | 2609 | 752 | 801 | 4 | 301 | 33.30 | 1 | 1 | 301 |
| 55 | 16.7 MiB | 16.3 MiB | 2553 | 787 | 787 | 15 | 1087 | 16.80 | 1 | 1 | 331 |
| 60 | 14.3 MiB | 14.6 MiB | 2620 | 760 | 809 | 0 | 0.00 | 16.70 | 1 | 1 | 361 |

"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").

Heap: inicio 13.0 MiB, fim 14.3 MiB, minimo 13.9 MiB, maximo 16.7 MiB. Nos DOM 2247 -> 2620; ouvintes 719 -> 760. Erros de runtime: 0.

Leituras por endpoint nos 60 min (duble da central + duble do gate; 60 entregas, 17 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 241 | 4.02 |
| GET /api/kitchen/tickets | 241 | 4.02 |
| GET /api/bar/tickets | 241 | 4.02 |
| GET /api/delivery/summary | 181 | 3.02 |
| GET /api/delivery/map-snapshot | 180 | 3.00 |
| GET /api/auth/me | 121 | 2.02 |
| GET /api/feature-flags/effective | 121 | 2.02 |
| GET /api/v1/storefront/orders | 121 | 2.02 |
| GET /api/channel-orders/awaiting | 121 | 2.02 |
| GET /api/operational-alerts/summary | 121 | 2.02 |
| GET /api/brain/initiative | 61 | 1.02 |
| GET /api/settings/regionalization | 1 | 0.02 |
| GET /api/settings/branch | 1 | 0.02 |
| GET /api/shifts/current | 1 | 0.02 |
| GET /api/cash-registers/current | 1 | 0.02 |

### Onde os ouvintes entram e saem

Censo de todo `EventTarget` vivo (`Runtime.queryObjects` + `getEventListeners`), depois do `collectGarbage` de cada minuto; alvo descrito por tag e classes. So os minutos em que algo mudou:

| minuto | ouvintes JS (contador) | censo | maiores mudancas (alvo :: evento) |
| --- | --- | --- | --- |
| 1 | −6 | −6 | `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4; `img.leaflet-tile :: error` −2; `img.leaflet-tile :: load` −2; `link :: error` +2 |
| 2 | +27 | +27 | `button.rd-runline-node (fora do documento) :: click` +18; `button.rd-btn.rd-run-more (fora do documento) :: click` +6; `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2; `document :: keydown` −1 |
| 3 | −7 | −7 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `document :: keydown` +1 |
| 4 | +18 | +18 | `img.leaflet-tile :: error` +5; `img.leaflet-tile :: load` +5; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 6 | −15 | −15 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4; `button.rd-btn.rd-band-new (fora do documento) :: click` +1 |
| 7 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 8 | +50 | +1 | `document :: keydown` +1 |
| 9 | −35 | +14 | `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4; `img.leaflet-tile :: error` +3; `img.leaflet-tile :: load` +3 |
| 11 | +35 | −14 | `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4; `img.leaflet-tile :: error` −3; `img.leaflet-tile :: load` −3 |
| 12 | +45 | +3 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2; `document :: keydown` −1 |
| 13 | −98 | −7 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `document :: keydown` +1 |
| 14 | +49 | 0 | — |
| 15 | −31 | +18 | `img.leaflet-tile :: error` +5; `img.leaflet-tile :: load` +5; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 16 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 17 | +1 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 18 | +4 | +4 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2 |
| 19 | +42 | −7 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `document :: keydown` +1 |
| 20 | +20 | +20 | `img.leaflet-tile :: error` +6; `img.leaflet-tile :: load` +6; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 21 | −51 | −2 | `img.leaflet-tile :: error` −1; `img.leaflet-tile :: load` −1 |
| 22 | +33 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 23 | +16 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 24 | −49 | 0 | — |
| 26 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 27 | +50 | +1 | `document :: keydown` −1; `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 28 | −48 | +1 | `document :: keydown` +1 |
| 30 | +52 | +3 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2; `document :: keydown` −1 |
| 31 | −52 | −3 | `img.leaflet-tile :: error` −2; `img.leaflet-tile :: load` −2; `document :: keydown` +1 |
| 32 | −3 | −3 | `document :: keydown` −1; `img.leaflet-tile :: error` −1; `img.leaflet-tile :: load` −1 |
| 34 | +53 | +4 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2 |
| 35 | −5 | −5 | `img.leaflet-tile :: error` −3; `img.leaflet-tile :: load` −3; `document :: keydown` +1 |
| 36 | −49 | 0 | — |
| 37 | +2 | +2 | `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 38 | +54 | +24 | `img.leaflet-tile :: error` +6; `img.leaflet-tile :: load` +6; `img.leaflet-tile :: mousemove` +6; `img.leaflet-tile :: selectstart` +6 |
| 39 | −22 | −22 | `img.leaflet-tile :: mousemove` −6; `img.leaflet-tile :: selectstart` −6; `img.leaflet-tile :: error` −5; `img.leaflet-tile :: load` −5 |
| 40 | +37 | +22 | `img.leaflet-tile :: mousemove` +6; `img.leaflet-tile :: selectstart` +6; `img.leaflet-tile :: error` +5; `img.leaflet-tile :: load` +5 |
| 41 | +7 | −8 | `img.leaflet-tile :: error` −2; `img.leaflet-tile :: load` −2; `img.leaflet-tile :: mousemove` −2; `img.leaflet-tile :: selectstart` −2 |
| 42 | −16 | −16 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 43 | +35 | +16 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 45 | −15 | 0 | — |
| 46 | −82 | −18 | `img.leaflet-tile :: error` −5; `img.leaflet-tile :: load` −5; `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4 |
| 47 | +56 | +7 | `img.leaflet-tile :: error` +4; `img.leaflet-tile :: load` +4; `document :: keydown` −1 |
| 48 | −7 | −7 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `document :: keydown` +1 |
| 49 | +18 | +18 | `img.leaflet-tile :: error` +5; `img.leaflet-tile :: load` +5; `img.leaflet-tile :: mousemove` +4; `img.leaflet-tile :: selectstart` +4 |
| 50 | −49 | 0 | — |
| 51 | −14 | −14 | `img.leaflet-tile :: mousemove` −4; `img.leaflet-tile :: selectstart` −4; `img.leaflet-tile :: error` −3; `img.leaflet-tile :: load` −3 |
| 52 | +3 | +3 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2; `document :: keydown` −1 |
| 53 | −7 | −7 | `img.leaflet-tile :: error` −4; `img.leaflet-tile :: load` −4; `document :: keydown` +1 |
| 55 | +53 | +4 | `img.leaflet-tile :: error` +2; `img.leaflet-tile :: load` +2 |
| 56 | −53 | −4 | `img.leaflet-tile :: error` −2; `img.leaflet-tile :: load` −2 |
| 57 | +2 | +2 | `img.leaflet-tile :: error` +1; `img.leaflet-tile :: load` +1 |
| 58 | +24 | +24 | `img.leaflet-tile :: error` +6; `img.leaflet-tile :: load` +6; `img.leaflet-tile :: mousemove` +6; `img.leaflet-tile :: selectstart` +6 |
| 59 | −22 | −22 | `img.leaflet-tile :: mousemove` −6; `img.leaflet-tile :: selectstart` −6; `img.leaflet-tile :: error` −5; `img.leaflet-tile :: load` −5 |
| 60 | +22 | +22 | `img.leaflet-tile :: mousemove` +6; `img.leaflet-tile :: selectstart` +6; `img.leaflet-tile :: error` +5; `img.leaflet-tile :: load` +5 |

### Instantaneos do heap (resumo por construtor)

A cada 5 min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e `jsEventListeners` depois do `collectGarbage` contra os `EventListener` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (`__mawallBench` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (`mawall.mapDiag`).

| minuto | zoom do mapa | heap no instantaneo | sem o instrumento | ouvintes: contador / alcancaveis | objetos | DOM destacado | instrumento | diag do mapa | maiores variacoes desde o ponto anterior (retido) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12 (centralizado) | 14.9 MiB | 14.9 MiB | 719 / 719 | 292203 | 14 | 11.8 KiB | 1.3 KiB | — |
| 5 | 12 (centralizado) | 17.7 MiB | 17.6 MiB | 750 / 750 | 352990 | 242 | 101.4 KiB | 4.4 KiB | system +1.4 MiB (+489); Object +1.4 MiB (+1754); (array) +1.3 MiB (+25739); Array +1.2 MiB (+25003) |
| 10 | 12 (centralizado) | 17.2 MiB | 17.1 MiB | 848 / 799 | 338901 | 243 | 88.0 KiB | 4.6 KiB | (array) −316.3 KiB (−7331); Map −313.1 KiB (0); Object −299.2 KiB (+140); Array −281.8 KiB (−7360) |
| 15 | 12 (centralizado) | 17.6 MiB | 17.5 MiB | 800 / 751 | 355377 | 245 | 121.7 KiB | 4.6 KiB | Array +340.7 KiB (+7486); Object +329.2 KiB (+403); (array) +316.4 KiB (+7436); Map +313.7 KiB (0) |
| 20 | 12 (centralizado) | 17.8 MiB | 17.7 MiB | 749 / 749 | 355704 | 243 | 104.8 KiB | 4.6 KiB | Object +175.8 KiB (+378); system +175.1 KiB (+18); (closure) +169.3 KiB (+6); (array) +144.4 KiB (+45) |
| 25 | 12 (centralizado) | 17.6 MiB | 17.5 MiB | 783 / 783 | 345872 | 243 | 106.9 KiB | 4.6 KiB | Object −198.7 KiB (−39); (array) −197.1 KiB (−4686); Map −195.8 KiB (0); Array −186.2 KiB (−4729) |
| 30 | 12 (centralizado) | 17.5 MiB | 17.4 MiB | 800 / 751 | 340369 | 246 | 137.4 KiB | 4.6 KiB | system −151.9 KiB (−2); Map −126.5 KiB (0); (array) −125.1 KiB (−2932); Array −122.4 KiB (−2897) |
| 35 | 12 (centralizado) | 17.9 MiB | 17.7 MiB | 798 / 749 | 356791 | 243 | 114.1 KiB | 4.6 KiB | system +362.8 KiB (+2); Map +359.7 KiB (0); (array) +358.1 KiB (+8469); Object +348.1 KiB (+15) |
| 40 | 12 (centralizado) | 17.3 MiB | 17.2 MiB | 773 / 761 | 329507 | 243 | 125.8 KiB | 4.6 KiB | Map −627.6 KiB (0); (array) −622.5 KiB (−14652); system −604.9 KiB (+40); Array −583.3 KiB (−14655) |
| 45 | 12 (centralizado) | 17.2 MiB | 17.1 MiB | 832 / 783 | 326112 | 243 | 126.0 KiB | 4.6 KiB | Map −83.6 KiB (0); (array) −82.1 KiB (−1897); Object −77.3 KiB (+286); Array −68.6 KiB (−1881) |
| 50 | 12 (centralizado) | 18.0 MiB | 17.8 MiB | 800 / 751 | 359186 | 248 | 156.3 KiB | 4.6 KiB | Array +708.0 KiB (+15831); Object +706.7 KiB (+305); (array) +678.7 KiB (+15798); Map +677.6 KiB (0) |
| 55 | 12 (centralizado) | 18.0 MiB | 17.8 MiB | 751 / 751 | 360896 | 245 | 161.7 KiB | 4.6 KiB | system +49.9 KiB (+12); Array +42.8 KiB (+850); Object +42.2 KiB (+207); (array) +34.3 KiB (+839) |
| 60 | 12 (centralizado) | 17.5 MiB | 17.4 MiB | 834 / 749 | 338976 | 243 | 152.0 KiB | 4.6 KiB | system −520.7 KiB (+54); Array −503.5 KiB (−11095); Map −479.4 KiB (+1); (array) −472.9 KiB (−11090) |

### Resumo da serie

- Censo de ouvintes: minimo 712, maximo 759; minuto 0: 718, minuto 60: 759; inclinacao 0.112 por minuto.
- Heap sem o instrumento nos pontos comparaveis: minimo 17.1 MiB, maximo 17.8 MiB; minuto 5: 17.6 MiB, minuto 60: 17.4 MiB; inclinacao 2.8 KiB/min.

### Do minuto 5 ao 60 (primeiro e ultimo ponto comparavel)

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| Map | +6 | +96 B | −439.7 KiB |
| (array) | −10001 | −125.4 KiB | −284.1 KiB |
| Array | −9945 | −155.4 KiB | −255.4 KiB |
| (closure) | +157 | +4.1 KiB | +202.6 KiB |
| system | +122 | +5.0 KiB | −198.0 KiB |
| Object | +2810 | +91.5 KiB | −120.9 KiB |
| (compiled code) | −137 | −132.0 KiB | −107.9 KiB |
| Performance | 0 | 0 B | +93.5 KiB |
| InternalNode | +109 | 0 B | +91.8 KiB |
| (string) | +1391 | +57.5 KiB | +60.0 KiB |
| vi | +3 | +312 B | +49.4 KiB |
| PerformanceLongTaskTiming | +160 | +17.7 KiB | +37.7 KiB |
| (system) | +222 | +35.3 KiB | +34.5 KiB |
| LayoutShift | +110 | +17.2 KiB | +33.5 KiB |
| (object shape) | +188 | +8.6 KiB | +32.5 KiB |
| TaskAttributionTiming | +160 | +20.0 KiB | +20.0 KiB |
| PerformanceLongAnimationFrameTiming | +87 | +12.2 KiB | +17.0 KiB |
| LayoutShiftAttribution | +110 | +4.3 KiB | +16.3 KiB |
| t | −3 | −60 B | +13.4 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| PerformanceEventTiming | +21 | +5.3 KiB | +5.3 KiB |
| PerformanceScriptTiming | +44 | +4.8 KiB | +4.8 KiB |
| O | 0 | 0 B | +4.1 KiB |
| DOMTimer | −9 | −1.8 KiB | −3.7 KiB |
| MouseEvent | 0 | 0 B | −3.6 KiB |

Por contagem de objetos:

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| (array) | −10001 | −125.4 KiB | −284.1 KiB |
| Array | −9945 | −155.4 KiB | −255.4 KiB |
| Object | +2810 | +91.5 KiB | −120.9 KiB |
| (string) | +1391 | +57.5 KiB | +60.0 KiB |
| (system) | +222 | +35.3 KiB | +34.5 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| (number) | +189 | +2.2 KiB | +2.2 KiB |
| (object shape) | +188 | +8.6 KiB | +32.5 KiB |
| PerformanceLongTaskTiming | +160 | +17.7 KiB | +37.7 KiB |
| TaskAttributionTiming | +160 | +20.0 KiB | +20.0 KiB |
| (closure) | +157 | +4.1 KiB | +202.6 KiB |
| (compiled code) | −137 | −132.0 KiB | −107.9 KiB |
| system | +122 | +5.0 KiB | −198.0 KiB |
| LayoutShift | +110 | +17.2 KiB | +33.5 KiB |
| LayoutShiftAttribution | +110 | +4.3 KiB | +16.3 KiB |
| InternalNode | +109 | 0 B | +91.8 KiB |
| PerformanceLongAnimationFrameTiming | +87 | +12.2 KiB | +17.0 KiB |
| PerformanceScriptTiming | +44 | +4.8 KiB | +4.8 KiB |
| PerformanceEventTiming | +21 | +5.3 KiB | +5.3 KiB |
| DOMTimer | −9 | −1.8 KiB | −3.7 KiB |
| ScheduledAction | −9 | −504 B | −1.9 KiB |
| V8Function | −9 | −288 B | −1.4 KiB |
| Map | +6 | +96 B | −439.7 KiB |
| Set | +5 | +80 B | +980 B |
| <div> | −3 | −360 B | −2.6 KiB |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Sem Mapbox nem tiles (sem rede): Leaflet com tiles falhando. Sem GPU (`--disable-gpu`), CPU compartilhada de 4 vCPUs: medianas valem mais que maximos.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `docs/reviews/entregas-v3-2026-09-27/bench-final/permanencia-60min/cenario-permanencia.json`.
