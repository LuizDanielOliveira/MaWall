# Cenario `permanencia` da Central de Entregas (Chromium headless real)

Gerado por `scripts/bench-delivery-scenarios.mjs` (ver o cabecalho do script: o que mede e o que nao mede).

## Ambiente

- **Commit**: 1b0f1c5380e1258e742b2ba1dcd53e02373a358a (arvore com mudancas nao commitadas)
- **Node**: v22.23.2
- **Sistema**: win32 10.0.26200 x64
- **CPU**: AMD Ryzen 7 5700G with Radeon Graphics × 16
- **Memoria**: 15760.3 MiB
- **Chromium**: Chrome/154.0.8037.58 (C:\Program Files\Google\Chrome\Application\chrome.exe)
- **Viewport**: 1440×900, headless, GPU solicitada: hardware (CDP no JSON)
- **Modo do mapa**: leaflet (fixture sem token Mapbox; acesso a tiles depende da rede do ambiente)
- **Build (dist/index.html)**: 2026-09-29T13:22:55.009Z
- **Execucao**: 2026-09-29T13:24:09.987Z -> 2026-09-29T14:24:23.293Z
- **Capturado em**: 2026-09-29T13:24:07.571Z

## 60 minutos de operacao (P05)

Perfil **pico**. A cada minuto: rolar a doca, 2 selecoes, alternar Na rua/Recolher (abrindo e fechando o inspetor na vista Na rua), voltar a Saidas, pan + zoom; o resto do minuto parado (a tela continua lendo o instantaneo no intervalo dela). Instantaneo renovado nos minutos 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60 (mesma semente, `now` novo). Contadores apos `collectGarbage`.

| minuto | heap JS | heap JS apos o censo | nos DOM | ouvintes JS | ouvintes JS apos o censo | long tasks no minuto | long tasks total (ms) | rAF p95 (ms) | loops do mapa | mapas criados | leituras acumuladas |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 28.9 MiB | — | 4662 | 1074 | — | — | — | — | 1 | 1 | 2 |
| 1 | 29.2 MiB | 29.4 MiB | 4723 | 1097 | 1187 | 1 | 76.00 | 7.10 | 1 | 1 | 8 |
| 5 | 33.4 MiB | 33.6 MiB | 5918 | 1170 | 1270 | 3 | 289 | 7.10 | 1 | 1 | 32 |
| 10 | 34.6 MiB | 34.7 MiB | 5895 | 1172 | 1267 | 4 | 313 | 7.10 | 1 | 1 | 62 |
| 15 | 31.6 MiB | 31.6 MiB | 5959 | 1156 | 1251 | 2 | 171 | 7.10 | 1 | 1 | 92 |
| 20 | 31.0 MiB | 31.1 MiB | 5806 | 1172 | 1267 | 3 | 188 | 7.10 | 1 | 1 | 121 |
| 25 | 34.1 MiB | 36.5 MiB | 5930 | 1160 | 1326 | 3 | 248 | 7.00 | 1 | 1 | 150 |
| 30 | 30.6 MiB | 30.7 MiB | 5860 | 1156 | 1251 | 3 | 249 | 7.10 | 1 | 1 | 180 |
| 35 | 33.0 MiB | 33.1 MiB | 5964 | 1156 | 1251 | 4 | 456 | 7.10 | 1 | 1 | 210 |
| 40 | 31.8 MiB | 31.9 MiB | 5864 | 1156 | 1251 | 4 | 423 | 7.10 | 1 | 1 | 240 |
| 45 | 33.0 MiB | 33.2 MiB | 5845 | 1165 | 1255 | 4 | 357 | 7.10 | 1 | 1 | 270 |
| 50 | 30.8 MiB | 30.7 MiB | 5926 | 1172 | 1267 | 2 | 118 | 7.10 | 1 | 1 | 300 |
| 55 | 33.9 MiB | 34.0 MiB | 5863 | 1156 | 1251 | 5 | 485 | 7.10 | 1 | 1 | 330 |
| 60 | 30.6 MiB | 30.7 MiB | 5920 | 1172 | 1267 | 5 | 348 | 7.10 | 1 | 1 | 360 |

"Apos o censo": o mesmo contador lido de novo segundos depois, logo apos o censo de ouvintes. `jsEventListeners` conta tambem ouvinte que nenhum objeto vivo segura e que o Blink ainda nao finalizou, e por isso oscila de uma leitura para a outra; a retencao e o censo (secao "Onde os ouvintes entram e saem").

Heap: inicio 28.9 MiB, fim 30.6 MiB, minimo 29.2 MiB, maximo 35.5 MiB. Nos DOM 4662 -> 5920; ouvintes 1074 -> 1172. Erros de runtime: 0.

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
| 1 | +23 | +18 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +2; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +2; `link :: error` +2 |
| 2 | +57 | +62 | `button.rd-runline-node (fora do documento) :: click` +62; `button.rd-btn.rd-run-more (fora do documento) :: click` +25; `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6 |
| 5 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 6 | +13 | +13 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +2; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +2; `button.rd-btn.rd-band-new (fora do documento) :: click` +1 |
| 7 | −23 | −23 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 8 | −4 | −4 | `img.leaflet-tile.leaflet-tile-loaded :: error` −2; `img.leaflet-tile.leaflet-tile-loaded :: load` −2 |
| 10 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 11 | +27 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +7; `img.leaflet-tile.leaflet-tile-loaded :: load` +7; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +7; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +7; `document :: keydown` −1 |
| 12 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 13 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 14 | +25 | +25 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +5; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +5; `document :: keydown` −1 |
| 15 | −49 | −49 | `img.leaflet-tile.leaflet-tile-loaded :: error` −14; `img.leaflet-tile.leaflet-tile-loaded :: load` −14; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 16 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 17 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 18 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 19 | −25 | −25 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` −1 |
| 20 | +17 | +17 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4; `document :: keydown` +1 |
| 21 | +27 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +7; `img.leaflet-tile.leaflet-tile-loaded :: load` +7; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +7; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +7; `document :: keydown` −1 |
| 22 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 23 | +114 | +48 | `img.leaflet-tile.leaflet-tile-loaded :: error` +13; `img.leaflet-tile.leaflet-tile-loaded :: load` +13; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11 |
| 24 | −80 | −48 | `img.leaflet-tile.leaflet-tile-loaded :: error` −13; `img.leaflet-tile.leaflet-tile-loaded :: load` −13; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11 |
| 25 | −30 | +4 | `img.leaflet-tile.leaflet-tile-loaded :: error` +2; `img.leaflet-tile.leaflet-tile-loaded :: load` +2 |
| 26 | +23 | +23 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 27 | −27 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 31 | +43 | +43 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `document :: keydown` −1 |
| 32 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 33 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 34 | +25 | +25 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +5; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +5; `document :: keydown` −1 |
| 35 | −49 | −49 | `img.leaflet-tile.leaflet-tile-loaded :: error` −14; `img.leaflet-tile.leaflet-tile-loaded :: load` −14; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 36 | +27 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 37 | −27 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 39 | +16 | +16 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4 |
| 40 | −16 | −16 | `img.leaflet-tile.leaflet-tile-loaded :: error` −4; `img.leaflet-tile.leaflet-tile-loaded :: load` −4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −4 |
| 41 | +27 | +27 | `img.leaflet-tile.leaflet-tile-loaded :: error` +8; `img.leaflet-tile.leaflet-tile-loaded :: load` +8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6; `document :: keydown` −1 |
| 42 | −27 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 43 | +5 | 0 | — |
| 45 | +4 | +4 | `img.leaflet-tile.leaflet-tile-loaded :: error` +2; `img.leaflet-tile.leaflet-tile-loaded :: load` +2 |
| 46 | +34 | +39 | `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `img.leaflet-tile.leaflet-tile-loaded :: error` +9; `img.leaflet-tile.leaflet-tile-loaded :: load` +9; `document :: keydown` −1 |
| 47 | −43 | −43 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `document :: keydown` +1 |
| 48 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 49 | −25 | −25 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` −1 |
| 50 | +17 | +17 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4; `document :: keydown` +1 |
| 51 | +13 | +11 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +2; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +2; `document :: keydown` −1 |
| 52 | −29 | −27 | `img.leaflet-tile.leaflet-tile-loaded :: error` −8; `img.leaflet-tile.leaflet-tile-loaded :: load` −8; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` +1 |
| 56 | +43 | +45 | `img.leaflet-tile.leaflet-tile-loaded :: error` +11; `img.leaflet-tile.leaflet-tile-loaded :: load` +11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +11; `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` +1 |
| 57 | −43 | −45 | `img.leaflet-tile.leaflet-tile-loaded :: error` −11; `img.leaflet-tile.leaflet-tile-loaded :: load` −11; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −11; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −11; `div.leaflet-marker-icon.rd-vehicle-marker :: animationcancel` −1 |
| 58 | +24 | +24 | `img.leaflet-tile.leaflet-tile-loaded :: error` +6; `img.leaflet-tile.leaflet-tile-loaded :: load` +6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +6 |
| 59 | −25 | −25 | `img.leaflet-tile.leaflet-tile-loaded :: error` −6; `img.leaflet-tile.leaflet-tile-loaded :: load` −6; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` −6; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` −6; `document :: keydown` −1 |
| 60 | +17 | +17 | `img.leaflet-tile.leaflet-tile-loaded :: error` +4; `img.leaflet-tile.leaflet-tile-loaded :: load` +4; `img.leaflet-tile.leaflet-tile-loaded :: mousemove` +4; `img.leaflet-tile.leaflet-tile-loaded :: selectstart` +4; `document :: keydown` +1 |

### Instantaneos do heap (resumo por construtor)

A cada 5 min, no fim do minuto de renovacao do instantaneo (vista Saidas, depois do roteiro e de "Centralizar" o mapa: mesmo enquadramento em todo ponto). "Ouvintes: contador / alcancaveis" e `jsEventListeners` depois do `collectGarbage` contra os `EventListener` que o instantaneo acha alcancaveis logo em seguida. "Instrumento" e o que o proprio benchmark guarda na pagina (`__mawallBench` + duble do gate); "diag do mapa" e o diagnostico que o benchmark liga (`mawall.mapDiag`).

| minuto | zoom do mapa | heap no instantaneo | sem o instrumento | ouvintes: contador / alcancaveis | objetos | DOM destacado | instrumento | diag do mapa | maiores variacoes desde o ponto anterior (retido) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 12 (centralizado) | 44.4 MiB | 44.4 MiB | 1074 / 1087 | 862859 | 46 | 10.8 KiB | 1.3 KiB | — |
| 5 | 12 (centralizado) | 47.7 MiB | 47.6 MiB | 1174 / 1169 | 895837 | 1024 | 117.7 KiB | 3.8 KiB | (GC roots) +3.3 MiB (0); (compiled code) +1.2 MiB (−2990); (array) +1.1 MiB (+7973); Array +649.9 KiB (+6409) |
| 10 | 12 (centralizado) | 47.6 MiB | 47.5 MiB | 1171 / 1171 | 902419 | 1033 | 128.8 KiB | 4.6 KiB | system +749.9 KiB (+463); Object +706.6 KiB (+838); (array) +605.7 KiB (+4821); blink::LayoutResult −277.6 KiB (−334) |
| 15 | 12 (centralizado) | 48.8 MiB | 48.7 MiB | 1171 / 1171 | 906888 | 1033 | 121.5 KiB | 4.6 KiB | (GC roots) +1.2 MiB (0); blink::ComputedStyle +454.5 KiB (+816); blink::NodeRareData +326.6 KiB (+126); <div> +324.0 KiB (+1) |
| 20 | 12 (centralizado) | 47.8 MiB | 47.7 MiB | 1243 / 1243 | 897636 | 1033 | 126.8 KiB | 4.6 KiB | (GC roots) −1.0 MiB (0); blink::ComputedStyle −384.1 KiB (−669); <div> −325.8 KiB (0); blink::NodeRareData −305.9 KiB (−184) |
| 25 | 12 (centralizado) | 48.9 MiB | 48.8 MiB | 1176 / 1171 | 912788 | 1033 | 125.0 KiB | 4.6 KiB | (GC roots) +1.1 MiB (0); blink::LayoutResult +276.2 KiB (+316); blink::ComputedStyle +273.7 KiB (+592); blink::LayoutGrid +210.0 KiB (+20) |
| 30 | 12 (centralizado) | 47.4 MiB | 47.3 MiB | 1171 / 1171 | 894473 | 1033 | 128.4 KiB | 4.6 KiB | (GC roots) −1.4 MiB (0); system −739.0 KiB (−398); Object −671.5 KiB (−731); (array) −622.4 KiB (−3991) |
| 35 | 12 (centralizado) | 48.7 MiB | 48.5 MiB | 1171 / 1171 | 903877 | 1033 | 124.8 KiB | 4.6 KiB | (GC roots) +1.2 MiB (0); blink::ComputedStyle +401.1 KiB (+615); blink::LayoutResult +277.6 KiB (+334); blink::LayoutGrid +210.0 KiB (+20) |
| 40 | 12 (centralizado) | 47.3 MiB | 47.2 MiB | 1176 / 1171 | 892180 | 1034 | 127.4 KiB | 4.6 KiB | (GC roots) −1.4 MiB (0); blink::ComputedStyle −444.5 KiB (−743); blink::NodeRareData −331.8 KiB (−200); blink::ElementAnimations −319.3 KiB (−12) |
| 45 | 12 (centralizado) | 48.6 MiB | 48.5 MiB | 1171 / 1171 | 902433 | 1033 | 122.1 KiB | 4.6 KiB | (GC roots) +1.3 MiB (0); blink::ComputedStyle +409.6 KiB (+713); blink::NodeRareData +334.4 KiB (+191); blink::ElementAnimations +321.8 KiB (+18) |
| 50 | 12 (centralizado) | 47.8 MiB | 47.7 MiB | 1243 / 1243 | 896508 | 1033 | 128.3 KiB | 4.6 KiB | (GC roots) −848.0 KiB (0); blink::ComputedStyle −588.0 KiB (−843); system +527.8 KiB (+462); blink::HeapHashTableBacking −509.7 KiB (−34) |
| 55 | 12 (centralizado) | 49.1 MiB | 48.9 MiB | 1171 / 1171 | 907661 | 1033 | 123.0 KiB | 4.6 KiB | (GC roots) +1.3 MiB (0); blink::ComputedStyle +438.0 KiB (+705); blink::HeapHashTableBacking +362.1 KiB (+27); <div> +322.9 KiB (0) |
| 60 | 12 (centralizado) | 47.4 MiB | 47.3 MiB | 1243 / 1243 | 896517 | 1033 | 130.2 KiB | 4.6 KiB | (GC roots) −1.6 MiB (0); blink::ComputedStyle −424.0 KiB (−652); blink::HeapHashTableBacking −378.9 KiB (−261); (synthetic) −376.7 KiB (0) |

### Resumo da serie

- Censo de ouvintes: minimo 1073, maximo 1204; minuto 0: 1073, minuto 60: 1171; inclinacao 0.234 por minuto.
- Heap sem o instrumento nos pontos comparaveis: minimo 47.2 MiB, maximo 48.9 MiB; minuto 5: 47.6 MiB, minuto 60: 47.3 MiB; inclinacao 2.4 KiB/min.

### Do minuto 5 ao 60 (primeiro e ultimo ponto comparavel)

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| system | +631 | +44.0 KiB | +579.3 KiB |
| Object | +684 | +20.9 KiB | +455.8 KiB |
| (array) | +383 | +331.2 KiB | +377.7 KiB |
| blink::MemoryCache | 0 | 0 B | −364.5 KiB |
| (synthetic) | 0 | 0 B | −349.8 KiB |
| blink::ScriptResource | −109 | −318.5 KiB | −338.9 KiB |
| blink::LayoutResult | −315 | −24.6 KiB | −276.1 KiB |
| (GC roots) | 0 | 0 B | −264.2 KiB |
| blink::ComputedStyle | −416 | −29.3 KiB | −223.9 KiB |
| (compiled code) | +704 | +215.1 KiB | +218.3 KiB |
| blink::LayoutGrid | −20 | −8.0 KiB | −210.0 KiB |
| blink::LayoutResult::RareData | −74 | −9.8 KiB | −196.7 KiB |
| blink::MeasureCache | −140 | −4.4 KiB | −191.7 KiB |
| blink::GridLayoutData | −54 | −3.0 KiB | −186.9 KiB |
| blink::GridSizingTrackCollection | −108 | −183.9 KiB | −183.9 KiB |
| Performance | 0 | 0 B | +177.4 KiB |
| blink::LayoutBlockFlow | −99 | −16.2 KiB | −131.3 KiB |
| CSSStyleSheet | 0 | 0 B | +131.2 KiB |
| blink::ComputedStyleBase::StyleMiscData | −225 | −19.3 KiB | −104.7 KiB |
| (closure) | +91 | +2.4 KiB | +101.6 KiB |
| (string) | +3038 | +98.1 KiB | +97.0 KiB |
| blink::PhysicalBoxFragment | −315 | −30.1 KiB | −95.2 KiB |
| blink::HeapVectorBacking | −548 | −33.1 KiB | +75.1 KiB |
| blink::TransformPaintPropertyNode | −72 | −18.0 KiB | −72.3 KiB |
| <img> | +18 | +4.1 KiB | +62.0 KiB |

Por contagem de objetos:

| construtor | objetos | bytes proprios | bytes retidos |
| --- | --- | --- | --- |
| (string) | +3038 | +98.1 KiB | +97.0 KiB |
| (compiled code) | +704 | +215.1 KiB | +218.3 KiB |
| Object | +684 | +20.9 KiB | +455.8 KiB |
| (number) | +647 | +6.8 KiB | +6.8 KiB |
| system | +631 | +44.0 KiB | +579.3 KiB |
| blink::HeapVectorBacking | −548 | −33.1 KiB | +75.1 KiB |
| blink::ComputedStyle | −416 | −29.3 KiB | −223.9 KiB |
| blink::CSSNumericLiteralValue | +395 | +9.3 KiB | +9.3 KiB |
| (array) | +383 | +331.2 KiB | +377.7 KiB |
| blink::FragmentDataList | −371 | −8.7 KiB | −55.8 KiB |
| blink::LayoutResult | −315 | −24.6 KiB | −276.1 KiB |
| blink::PhysicalBoxFragment | −315 | −30.1 KiB | −95.2 KiB |
| blink::NodeRareData | −269 | −8.3 KiB | +30.2 KiB |
| blink::ComputedStyleBase::StyleInheritedData | −252 | −33.5 KiB | −61.4 KiB |
| blink::ShapeResultView | −230 | −16.2 KiB | −16.2 KiB |
| blink::ComputedStyleBase::StyleMiscData | −225 | −19.3 KiB | −104.7 KiB |
| DOMRectReadOnly | +220 | +12.0 KiB | +12.0 KiB |
| blink::ComputedStyleBase::StyleHighlightDataData | −187 | −10.2 KiB | −7.9 KiB |
| blink::ComputedStyleBase::StyleMiscInherited1Data | −185 | −37.6 KiB | −49.1 KiB |
| blink::ComputedStyleBase::StyleMiscInheritedData | −185 | −5.8 KiB | −52.8 KiB |
| blink::StyleScrollbarColor | −185 | −11.6 KiB | −11.6 KiB |
| Array | +180 | +2.8 KiB | −34.7 KiB |
| blink::PhysicalFragmentRareData | −174 | −12.2 KiB | −12.2 KiB |
| blink::HeapHashTableBacking | −172 | −20.2 KiB | +7.0 KiB |
| PerformanceLongTaskTiming | +169 | +18.0 KiB | +41.8 KiB |

## Limitacoes

- Servidor SIMULADO: despachar e recolher respondem 200 na forma de `api.ts`, mas o instantaneo nao muda depois do comando; a coerencia do servidor e das corridas e provada pelas suites de integracao da API, nao aqui.
- Fixture sem token Mapbox; imagens/tiles nativos nao sao interceptados pelo mock HTTP. Informe se a rede externa foi bloqueada no ambiente. Software e o padrao; hardware e opt-in. GPU efetiva, CPU e RAM estao no JSON; a flag sozinha nao comprova aceleracao.
- `toque -> proxy de feedback (rAF + canal)` e medido na pagina (ouvinte em captura + rAF + MessageChannel). E um proxy, nao uma prova de rasterizacao/apresentacao, nem INP de campo. Aceite visual exige Event Timing valido junto do estado ocupado observado e/ou trace de DrawFrame/apresentacao em ensaio separado. Campos raw afterPaintMs permanecem por compatibilidade.

Dados brutos: `C:\Users\Luiz\Documents\GitHub\MaWall\restaurant-os\docs\reviews\entregas-v4-2026-09-29\evidencias\perf-depois\permanencia-retention-fixed\cenario-permanencia.json`.
