# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: a725741434dc92427312aae195472bee74fffca0 (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T11:40:00.143Z
- **Execucao**: 2026-09-29T11:42:16.789Z -> 2026-09-29T12:42:31.917Z
- **Capturado em**: 2026-09-29T11:42:13.864Z

## 60 minutos de operacao (P05)

Perfil **pico**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | heap JS apos o censo | nos DOM | ouvintes JS | ouvintes JS apos o censo | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 28.9 MiB | — | 4668 | 1074 | — | — | — | — | 1 | 1 | 2 |
| 1 | 28.7 MiB | 28.9 MiB | 4842 | 1113 | 1203 | 3 | 271 | 5.70 | 1 | 1 | 8 |
| 5 | 33.5 MiB | 33.7 MiB | 5916 | 1159 | 1249 | 3 | 354 | 5.70 | 1 | 1 | 32 |
| 10 | 31.7 MiB | 31.8 MiB | 5805 | 1156 | 1251 | 5 | 398 | 5.70 | 1 | 1 | 62 |
| 15 | 31.3 MiB | 31.4 MiB | 5928 | 1172 | 1267 | 5 | 508 | 5.70 | 1 | 1 | 92 |
| 20 | 31.9 MiB | 32.0 MiB | 5882 | 1156 | 1251 | 2 | 199 | 5.70 | 1 | 1 | 120 |
| 25 | 33.5 MiB | 33.6 MiB | 5919 | 1156 | 1256 | 3 | 352 | 5.70 | 1 | 1 | 150 |
| 30 | 31.1 MiB | 31.3 MiB | 5829 | 1156 | 1251 | 6 | 898 | 5.70 | 1 | 1 | 180 |
| 35 | 32.3 MiB | 32.4 MiB | 5929 | 1156 | 1251 | 4 | 492 | 5.70 | 1 | 1 | 210 |
| 40 | 34.3 MiB | 34.3 MiB | 5911 | 1156 | 1251 | 3 | 261 | 5.70 | 1 | 1 | 240 |
| 45 | 31.7 MiB | 31.5 MiB | 5942 | 1256 | 1256 | 10 | 1259 | 11.00 | 1 | 1 | 270 |
| 50 | 35.3 MiB | 35.5 MiB | 5969 | 1172 | 1270 | 4 | 505 | 5.70 | 1 | 1 | 300 |
| 55 | 35.1 MiB | 34.5 MiB | 5857 | 1201 | 1251 | 3 | 396 | 5.70 | 1 | 1 | 330 |
| 60 | 34.4 MiB | 35.9 MiB | 5881 | 1156 | 1281 | 6 | 554 | 5.70 | 1 | 1 | 360 |

"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").

Heap: inicio 28.9 MiB, fim 34.4 MiB, minimo 28.7 MiB, maximo 35.9 MiB. Nos DOM 4668 -> 5881; ouvintes 1074 -> 1156. Erros de runtime: 0.

Leituras por endpoint nos 60 min (duble da central + duble do gate; 250 entregas, 73 corridas na tela):

| endpoint | leituras | por minuto |
| --- | --- | --- |
| GET /api/tables | 241 | 4.02 |
| GET /api/kitchen/tickets | 241 | 4.02 |
| GET /api/bar/tickets | 241 | 4.02 |
| GET /api/delivery/map-snapshot | 181 | 3.02 |
| GET /api/delivery/summary | 181 | 3.02 |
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
| 1 | +39 | +34 | `img.leaflet-tile.leaflet-tile-loaded :: error` +7; `img.leaflet-tile.leaflet-tile-loaded :: load` +7; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +7; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +7; `link :: error` +2 |
| 2 | +46 | +46 | `button.rd-runline-node (fora do documento) :: click` +62; `button.rd-btn.rd-run-more (fora do documento) :: click` +25; `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11 |
| 3 | +48 | +48 | `img.leaflet-tile.leaflet-tile-loaded :: error` +13; `img.leaflet-tile.leaflet-tile-loaded :: load` +13; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11 |
| 4 | −44 | −44 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11 |
| 5 | −4 | −4 | `img.leaflet-tile.leaflet-tile-loaded :: error` −2; `img.leaflet-tile.leaflet-tile-loaded :: load` −2 |
| 6 | +40 | +45 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `button.rd-btn.rd-band-new (fora do documento) :: click` +1 |
| 7 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 8 | +48 | +48 | `img.leaflet-tile.leaflet-tile-loaded :: error` +13; `img.leaflet-tile.leaflet-tile-loaded :: load` +13; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11 |
| 9 | −48 | −48 | `img.leaflet-tile.leaflet-tile-loaded :: error` −13; `img.leaflet-tile.leaflet-tile-loaded :: load` −13; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11 |
| 11 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 12 | −38 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 13 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 14 | −30 | −25 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` −1 |
| 15 | +17 | +17 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4; `document :: keydown` +1 |
| 16 | +32 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +7; `img.leaflet-tile.leaflet-tile-loaded :: load` +7; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +7; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +7; `document :: keydown` −1 |
| 17 | +18 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 18 | +13 | +44 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11 |
| 19 | −79 | −44 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11 |
| 21 | +27 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 22 | −27 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 23 | +5 | 0 | — |
| 25 | −5 | 0 | — |
| 26 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 27 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 28 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 29 | +120 | +25 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +5; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +5; `document :: keydown` −1 |
| 30 | −144 | −49 | `img.leaflet-tile.leaflet-tile-loaded :: error` −14; `img.leaflet-tile.leaflet-tile-loaded :: load` −14; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 31 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 32 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 33 | +4 | +4 | `img.leaflet-tile.leaflet-tile-loaded :: error` +2; `img.leaflet-tile.leaflet-tile-loaded :: load` +2 |
| 34 | −4 | −4 | `img.leaflet-tile.leaflet-tile-loaded :: error` −2; `img.leaflet-tile.leaflet-tile-loaded :: load` −2 |
| 36 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 37 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 38 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 39 | +25 | +25 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +5; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +5; `document :: keydown` −1 |
| 40 | −49 | −49 | `img.leaflet-tile.leaflet-tile-loaded :: error` −14; `img.leaflet-tile.leaflet-tile-loaded :: load` −14; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 41 | +23 | +23 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 42 | −23 | −23 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 44 | +95 | 0 | — |
| 45 | +5 | 0 | — |
| 46 | −73 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 47 | −22 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 49 | −5 | 0 | — |
| 50 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 51 | +11 | +11 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +2; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +2; `document :: keydown` −1 |
| 52 | +7 | −23 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 53 | −4 | −4 | `img.leaflet-tile.leaflet-tile-loaded :: error` −2; `img.leaflet-tile.leaflet-tile-loaded :: load` −2 |
| 54 | +31 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 55 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 56 | +14 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 57 | −25 | −23 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 58 | −4 | −4 | `img.leaflet-tile.leaflet-tile-loaded :: error` −2; `img.leaflet-tile.leaflet-tile-loaded :: load` −2 |
| 60 | −30 | 0 | — |

### Instantaneos do heap (resumo por construtor)

A cada 5 min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e `jsEventListeners` depois do `collectGarbage` contra os `EventListener` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (`__mawallBench` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (`mawall.mapDiag`).

| minuto | zoom do mapa | heap no instantaneo | sem o instrumento | ouvintes: contador / alcancaveis | objetos | DOM destacado | instrumento | diag do mapa | maiores variacoes desde o ponto anterior (retido) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12 (centralizado) | 44.3 MiB | 44.3 MiB | 1077 / 1084 | 862495 | 46 | 10.8 KiB | 1.3 KiB | — |
| 5 | 12 (centralizado) | 47.9 MiB | 47.8 MiB | 1264 / 1169 | 897740 | 1024 | 155.5 KiB | 3.7 KiB | (GC roots) +3.7 MiB (0); (compiled code) +1.2 MiB (−2933); (array) +1.1 MiB (+8008); Array +694.0 KiB (+6428) |
| 10 | 12 (centralizado) | 47.7 MiB | 47.6 MiB | 1171 / 1171 | 900065 | 1033 | 164.8 KiB | 4.6 KiB | Object +607.1 KiB (+829); system +589.2 KiB (+530); (array) +426.3 KiB (+1170); blink::ComputedStyle −290.1 KiB (−594) |
| 15 | 12 (centralizado) | 49.1 MiB | 48.9 MiB | 1248 / 1243 | 914898 | 1033 | 162.9 KiB | 4.6 KiB | (GC roots) +1.3 MiB (0); blink::LayoutResult +279.0 KiB (+352); blink::ComputedStyle +271.4 KiB (+636); blink::LayoutGrid +210.0 KiB (+20) |
| 20 | 12 (centralizado) | 48.3 MiB | 48.2 MiB | 1171 / 1171 | 912347 | 1033 | 125.3 KiB | 4.6 KiB | (GC roots) −775.2 KiB (0); blink::HeapHashTableBacking +331.2 KiB (−59); blink::CSSAnimations::RunningTransition +307.5 KiB (+50); <div> +302.0 KiB (0) |
| 25 | 12 (centralizado) | 48.9 MiB | 48.8 MiB | 1271 / 1171 | 917091 | 1033 | 162.2 KiB | 4.6 KiB | (GC roots) +630.8 KiB (0); system −464.3 KiB (−289); (array) −416.1 KiB (−1175); Object −364.0 KiB (−566) |
| 30 | 12 (centralizado) | 48.1 MiB | 48.0 MiB | 1171 / 1171 | 914400 | 1033 | 129.4 KiB | 4.6 KiB | (GC roots) −830.7 KiB (0); blink::HeapHashTableBacking +386.3 KiB (−15); blink::CSSAnimations::RunningTransition +299.3 KiB (+48); <div> +283.6 KiB (0) |
| 35 | 12 (centralizado) | 49.0 MiB | 48.8 MiB | 1171 / 1171 | 919438 | 1034 | 166.1 KiB | 4.6 KiB | (GC roots) +881.0 KiB (0); blink::CSSAnimations::RunningTransition −299.3 KiB (−48); <div> −286.3 KiB (0); blink::ElementAnimations −284.4 KiB (+8) |
| 40 | 12 (centralizado) | 48.3 MiB | 48.1 MiB | 1171 / 1171 | 916662 | 1033 | 167.0 KiB | 4.6 KiB | system +749.9 KiB (+375); (GC roots) −705.3 KiB (0); Object +581.5 KiB (+1012); blink::ComputedStyle −551.3 KiB (−813) |
| 45 | 12 (centralizado) | 49.1 MiB | 49.0 MiB | 1171 / 1171 | 923261 | 1033 | 121.8 KiB | 4.6 KiB | (GC roots) +840.8 KiB (0); system −660.2 KiB (−324); blink::ComputedStyle +642.6 KiB (+869); Object −554.2 KiB (−805) |
| 50 | 12 (centralizado) | 48.8 MiB | 48.6 MiB | 1266 / 1171 | 930425 | 1033 | 170.5 KiB | 4.6 KiB | (array) +841.9 KiB (+6364); Object +817.7 KiB (+1460); blink::ComputedStyle −641.5 KiB (−961); Array +511.3 KiB (+6155) |
| 55 | 12 (centralizado) | 50.5 MiB | 50.4 MiB | 1266 / 1171 | 949295 | 1034 | 168.0 KiB | 4.6 KiB | (GC roots) +1.8 MiB (0); system +1.0 MiB (+344); Object +569.4 KiB (+538); (closure) +497.1 KiB (+9) |
| 60 | 12 (centralizado) | 49.2 MiB | 49.0 MiB | 1266 / 1171 | 943781 | 1033 | 128.8 KiB | 4.6 KiB | (GC roots) −1.4 MiB (0); (synthetic) −400.5 KiB (0); blink::MemoryCache −369.3 KiB (0); blink::ScriptResource −338.9 KiB (−109) |

### Resumo da serie

- Censo de ouvintes: minimo 1073, maximo 1204; minuto 0: 1073, minuto 60: 1155; inclinacao 0.068 por minuto.
- Heap sem o instrumento nos pontos comparaveis: minimo 47.6 MiB, maximo 50.4 MiB; minuto 5: 47.8 MiB, minuto 60: 49.0 MiB; inclinacao 28.4 KiB/min.

### Do minuto 5 ao 60 (primeiro e ultimo ponto comparavel)

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| Object | +3684 | +140.3 KiB | +1.9 MiB |
| system | +1081 | +108.7 KiB | +1.8 MiB |
| (GC roots) | 0 | 0 B | +1.2 MiB |
| (array) | +9030 | +1.1 MiB | +1.1 MiB |
| (closure) | +19 | +532 B | +983.6 KiB |
| Array | +8671 | +135.5 KiB | +923.2 KiB |
| (string) | +24958 | +699.9 KiB | +700.8 KiB |
| (synthetic) | 0 | 0 B | −407.8 KiB |
| blink::MemoryCache | 0 | 0 B | −376.8 KiB |
| blink::ScriptResource | −109 | −318.5 KiB | −338.9 KiB |
| blink::ComputedStyle | −576 | −40.5 KiB | −285.0 KiB |
| blink::LayoutResult | −333 | −26.0 KiB | −277.5 KiB |
| (compiled code) | +1491 | +224.1 KiB | +245.1 KiB |
| blink::LayoutGrid | −20 | −8.0 KiB | −210.0 KiB |
| blink::LayoutResult::RareData | −74 | −9.8 KiB | −196.7 KiB |
| blink::MeasureCache | −140 | −4.4 KiB | −191.7 KiB |
| blink::GridLayoutData | −54 | −3.0 KiB | −186.9 KiB |
| blink::GridSizingTrackCollection | −108 | −183.9 KiB | −183.9 KiB |
| Performance | 0 | 0 B | +174.9 KiB |
| t | 0 | 0 B | +150.3 KiB |
| blink::LayoutBlockFlow | −99 | −16.2 KiB | −150.2 KiB |
| Map | +9 | +144 B | +139.0 KiB |
| blink::HeapVectorBacking | −667 | +28.1 KiB | +132.7 KiB |
| CSSStyleSheet | 0 | 0 B | +131.2 KiB |
| blink::ComputedStyleBase::StyleMiscData | −283 | −24.3 KiB | −122.4 KiB |

Por contagem de objetos:

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| (string) | +24958 | +699.9 KiB | +700.8 KiB |
| (array) | +9030 | +1.1 MiB | +1.1 MiB |
| Array | +8671 | +135.5 KiB | +923.2 KiB |
| (number) | +4568 | +53.0 KiB | +53.0 KiB |
| Object | +3684 | +140.3 KiB | +1.9 MiB |
| (compiled code) | +1491 | +224.1 KiB | +245.1 KiB |
| system | +1081 | +108.7 KiB | +1.8 MiB |
| blink::HeapVectorBacking | −667 | +28.1 KiB | +132.7 KiB |
| blink::ComputedStyle | −576 | −40.5 KiB | −285.0 KiB |
| blink::FragmentDataList | −389 | −9.1 KiB | −59.0 KiB |
| blink::LayoutResult | −333 | −26.0 KiB | −277.5 KiB |
| blink::PhysicalBoxFragment | −333 | −31.5 KiB | −96.8 KiB |
| blink::ComputedStyleBase::StyleInheritedData | −313 | −41.6 KiB | −55.7 KiB |
| blink::ComputedStyleBase::StyleMiscData | −283 | −24.3 KiB | −122.4 KiB |
| blink::ComputedStyleBase::StyleHighlightDataData | −277 | −15.1 KiB | −15.5 KiB |
| blink::HeapHashTableBacking | −263 | −81.8 KiB | −31.6 KiB |
| blink::ShapeResultView | −230 | −16.2 KiB | −16.2 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| blink::NodeRareData | −218 | −7.3 KiB | −80 B |
| blink::ComputedStyleBase::StyleMiscInherited1Data | −217 | −44.1 KiB | −57.6 KiB |
| blink::ComputedStyleBase::StyleMiscInheritedData | −217 | −6.8 KiB | −62.5 KiB |
| blink::CSSNumericLiteralValue | +217 | +5.1 KiB | +5.1 KiB |
| blink::StyleScrollbarColor | −217 | −13.6 KiB | −13.6 KiB |
| (object shape) | +206 | +8.6 KiB | +29.2 KiB |
| PerformanceLongTaskTiming | +180 | +18.9 KiB | +44.2 KiB |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> quadro pintado` e medido na pagina (ouvinte em captura + rAF + MessageChannel); nao e o INP de campo de um aparelho de loja.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\permanencia-pool25-final\cenario-permanencia.json`.
